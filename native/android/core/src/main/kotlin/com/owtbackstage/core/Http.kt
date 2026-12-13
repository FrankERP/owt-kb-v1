package com.owtbackstage.core

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Headers.Companion.toHeaders
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class HttpRequest(
    val url: String,
    val method: String = "GET",
    val headers: Map<String, String> = emptyMap(),
    val body: ByteArray? = null,
    /** Whole-call timeout in milliseconds; null keeps the client's. */
    val timeoutMillis: Long? = null,
) {
    val bodyText: String? get() = body?.decodeToString()
}

class HttpResponse(val status: Int, val headers: Map<String, String>, val body: ByteArray) {
    fun header(name: String): String? = headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
}

/** Sends one HTTP request. An interface so tests can answer without a network. */
fun interface HttpTransport {
    /** Throws [IOException] when no answer came back. */
    suspend fun send(request: HttpRequest): HttpResponse
}

/**
 * The real transport. `retryOnConnectionFailure` is OFF: OkHttp would otherwise resend a request
 * whose connection dropped, and a token POST sent twice is a refresh-token reuse that revokes the
 * grant (MOBILE.md: never auto-retry the token POST). No cache, no cookies.
 */
class OkHttpTransport(client: OkHttpClient? = null) : HttpTransport {
    private val client: OkHttpClient = client ?: OkHttpClient.Builder()
        .retryOnConnectionFailure(false)
        .followRedirects(false)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    override suspend fun send(request: HttpRequest): HttpResponse {
        val contentType = request.headers.entries.firstOrNull { it.key.equals("Content-Type", true) }?.value
        val body = request.body?.toRequestBody(contentType?.toMediaTypeOrNull())
        val okRequest = Request.Builder()
            .url(request.url)
            .headers(request.headers.toHeaders())
            .method(request.method, body ?: if (request.method == "POST" || request.method == "PUT" || request.method == "PATCH") ByteArray(0).toRequestBody() else null)
            .build()
        val call = client.newCall(okRequest)
        request.timeoutMillis?.let { call.timeout().timeout(it, TimeUnit.MILLISECONDS) }
        return suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    continuation.resumeWithException(e)
                }

                override fun onResponse(call: Call, response: Response) {
                    val result = runCatching {
                        response.use { r ->
                            HttpResponse(r.code, r.headers.associate { (k, v) -> k to v }, r.body.bytes())
                        }
                    }
                    result.fold(continuation::resume) { continuation.resumeWithException(IOException(it)) }
                }
            })
        }
    }
}

/** `application/x-www-form-urlencoded`, keys sorted so a request is reproducible in tests. */
fun formBody(fields: Map<String, String>): ByteArray {
    fun enc(s: String): String = buildString {
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xff
            val ch = c.toChar()
            if (ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' || ch == '-' || ch == '.' || ch == '_' || ch == '~') append(ch)
            else append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 0xf])
        }
    }
    return fields.keys.sorted().joinToString("&") { "${enc(it)}=${enc(fields.getValue(it))}" }.toByteArray(Charsets.UTF_8)
}
