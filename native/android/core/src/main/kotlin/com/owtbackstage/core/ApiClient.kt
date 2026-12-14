package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.serializer
import java.io.IOException

sealed class ApiException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    class Session(val error: SessionError) : ApiException(error.toString())
    /** `403`: the person lacks the level this endpoint needs. */
    class Forbidden : ApiException("forbidden")
    /** `404`: nothing at that address. */
    class NotFound : ApiException("not found")
    class Decoding(cause: Throwable? = null) : ApiException("decoding", cause)
}

/** Calls `/api/app/v1/...` with the bearer token: one refresh on `401 invalid_token`, then sign-in. */
class ApiClient(
    private val config: AppConfig,
    private val authority: SessionAuthority,
    private val transport: HttpTransport,
) {
    suspend fun me(): Me = get("/api/app/v1/me")

    suspend fun services(): ServicesResponse = get("/api/app/v1/services")

    /** The launch's reads, with the exact bytes, so the phone can keep them for a launch with no signal. */
    suspend fun meForLaunch(): Pair<Me, ByteArray> = getKeepingBytes(serializer(), "/api/app/v1/me", LAUNCH_TIMEOUT_MILLIS)

    suspend fun servicesForLaunch(): Pair<ServicesResponse, ByteArray> =
        getKeepingBytes(serializer(), "/api/app/v1/services", LAUNCH_TIMEOUT_MILLIS)

    suspend inline fun <reified T> get(path: String): T = getKeepingBytes(serializer<T>(), path).first

    /** `get`, answering the decoded value and the exact bytes it came from. */
    suspend fun <T> getKeepingBytes(deserializer: KSerializer<T>, path: String, timeoutMillis: Long? = null): Pair<T, ByteArray> {
        var token = sessionCall { authority.accessToken() }
        repeat(2) { attempt ->
            val response = try {
                transport.send(
                    HttpRequest(
                        url = config.url(path),
                        headers = mapOf("Authorization" to "Bearer $token", "Accept" to "application/json"),
                        timeoutMillis = timeoutMillis,
                    ),
                )
            } catch (e: IOException) {
                throw ApiException.Session(SessionError.Network)
            }
            when (response.status) {
                in 200..299 -> return try {
                    BackstageJson.decodeFromString(deserializer, response.body.decodeToString()) to response.body
                } catch (e: SerializationException) {
                    throw ApiException.Decoding(e)
                } catch (e: IllegalArgumentException) {
                    throw ApiException.Decoding(e)
                }
                401 -> {
                    if (ApiUnauthorized.classify(response.body) == ApiUnauthorized.AccountDisabled) {
                        authority.end()
                        throw ApiException.Session(SessionError.AccountDisabled)
                    }
                    if (attempt != 0) {
                        authority.end()
                        throw ApiException.Session(SessionError.SignedOut)
                    }
                    val rejected = token
                    token = sessionCall { authority.accessTokenReplacing(rejected) }
                }
                403 -> throw ApiException.Forbidden()
                404 -> throw ApiException.NotFound()
                503 -> throw ApiException.Session(SessionError.Unavailable)
                else -> throw ApiException.Session(SessionError.Server(response.status))
            }
        }
        throw ApiException.Session(SessionError.SignedOut)
    }

    private suspend fun sessionCall(body: suspend () -> String): String = try {
        body()
    } catch (e: SessionException) {
        throw ApiException.Session(e.error)
    }

    companion object {
        /** Thirty seconds, not the system's sixty: plain GETs, and with poor signal the saved copy is already on screen. */
        const val LAUNCH_TIMEOUT_MILLIS = 30_000L
    }
}
