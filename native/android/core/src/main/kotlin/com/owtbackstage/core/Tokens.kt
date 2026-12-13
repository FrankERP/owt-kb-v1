package com.owtbackstage.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive

/** The tokens one sign-in holds. The refresh token rotates on EVERY use; the access token lives one hour. */
@Serializable
data class TokenSet(
    val accessToken: String,
    val refreshToken: String,
    /** Milliseconds since the epoch. */
    val accessExpiresAt: Long,
) {
    /** Refresh a minute early so a request never leaves with a token about to lapse in flight. */
    fun accessIsFresh(nowMillis: Long): Boolean = accessExpiresAt - nowMillis > 60_000
}

/**
 * Every answer of `POST /api/app/v1/auth/token`, sorted into what the app must DO about it
 * (MOBILE.md «Answers the apps must handle»).
 */
sealed interface TokenEndpointOutcome {
    data class Tokens(val tokens: TokenSet) : TokenEndpointOutcome
    /** The member is no longer active: sign out AND say «Tu acceso está desactivado». */
    data object AccountDisabled : TokenEndpointOutcome
    /** The grant is gone (revoked, reused, expired, or a code that failed): sign in again. */
    data object InvalidGrant : TokenEndpointOutcome
    /**
     * A concurrent refresh of the SAME token won the rotation. Never resend this token (that is a
     * reuse and revokes the grant); re-read the stored tokens instead.
     */
    data object RefreshInProgress : TokenEndpointOutcome
    /** A Sanity outage or a missing server token: keep the tokens, retry later. */
    data class Unavailable(val retryAfterSeconds: Double?) : TokenEndpointOutcome
    /** A request we built wrong, or a server error: keep the tokens, report it. */
    data class Failure(val status: Int) : TokenEndpointOutcome
}

internal val lenientJson = Json { ignoreUnknownKeys = true; isLenient = false; explicitNulls = false }

object TokenEndpoint {
    fun classify(status: Int, body: ByteArray, retryAfter: String?, nowMillis: Long): TokenEndpointOutcome {
        val obj = runCatching { lenientJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
        fun str(key: String): String? = runCatching { obj?.get(key)?.jsonPrimitive?.takeIf { it.isString }?.contentOrNull }.getOrNull()
        if (status == 200) {
            val access = str("access_token")
            val refresh = str("refresh_token")
            val type = str("token_type")
            val expiresIn = runCatching { obj?.get("expires_in")?.jsonPrimitive?.takeIf { !it.isString }?.doubleOrNull }.getOrNull()
            if (access.isNullOrEmpty() || refresh.isNullOrEmpty() || !type.equals("Bearer", ignoreCase = true) ||
                expiresIn == null || expiresIn <= 0
            ) {
                return TokenEndpointOutcome.Failure(status)
            }
            return TokenEndpointOutcome.Tokens(TokenSet(access, refresh, nowMillis + (expiresIn * 1000).toLong()))
        }
        val error = str("error")
        val description = str("error_description")
        return when {
            status == 400 && error == "invalid_grant" && description == "account_disabled" -> TokenEndpointOutcome.AccountDisabled
            status == 400 && error == "invalid_grant" -> TokenEndpointOutcome.InvalidGrant
            status == 503 && error == "temporarily_unavailable" && description == "refresh_in_progress" ->
                TokenEndpointOutcome.RefreshInProgress
            status == 503 -> TokenEndpointOutcome.Unavailable(retryAfter?.trim()?.toDoubleOrNull())
            else -> TokenEndpointOutcome.Failure(status)
        }
    }
}

/** The `401` of a `/api/app/v1/...` endpoint (`appUnauthorizedResponse` on the server). */
enum class ApiUnauthorized {
    /** Expired, malformed or revoked access token: refresh once, then sign in again. */
    InvalidToken,
    /** The member is no longer active: sign out and say so. */
    AccountDisabled;

    companion object {
        fun classify(body: ByteArray): ApiUnauthorized {
            val error = runCatching {
                (lenientJson.parseToJsonElement(body.decodeToString()) as? JsonObject)?.get("error")?.jsonPrimitive?.contentOrNull
            }.getOrNull()
            return if (error == "account_disabled") AccountDisabled else InvalidToken
        }
    }
}

/**
 * Where the tokens live between launches. On the phone: encrypted with a key that never leaves
 * the Android Keystore, in no-backup storage. Never plain preferences, never a cloud backup.
 */
interface TokenStore {
    /** null when there is no session; throws when the store cannot answer right now. */
    fun load(): TokenSet?
    fun save(tokens: TokenSet)
    fun clear()
}

/** In-memory store for tests and previews. */
class MemoryTokenStore(initial: TokenSet? = null) : TokenStore {
    @Volatile private var tokens: TokenSet? = initial
    /** Test hooks: make the next loads or saves fail like a locked store. */
    @Volatile var failLoads = false
    @Volatile var failSaves = false

    @Synchronized override fun load(): TokenSet? {
        if (failLoads) throw IllegalStateException("store unavailable")
        return tokens
    }

    @Synchronized override fun save(tokens: TokenSet) {
        if (failSaves) throw IllegalStateException("store unavailable")
        this.tokens = tokens
    }

    @Synchronized override fun clear() { tokens = null }
}
