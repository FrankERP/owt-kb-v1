package com.owtbackstage.core

import kotlinx.coroutines.delay
import java.io.IOException
import java.net.URI

/** Answers requests from a script, per path, and records what was sent. With nothing queued, the "network" fails. */
class ScriptedTransport : HttpTransport {
    data class Reply(val status: Int, val json: String, val headers: Map<String, String> = emptyMap(), val delayMillis: Long = 0)

    private val replies = mutableMapOf<String, ArrayDeque<Reply>>()
    private val sent = mutableListOf<HttpRequest>()

    @Synchronized fun enqueue(path: String, reply: Reply) {
        replies.getOrPut(path) { ArrayDeque() }.addLast(reply)
    }

    @Synchronized fun requests(path: String): List<HttpRequest> = sent.filter { URI(it.url).path == path }

    override suspend fun send(request: HttpRequest): HttpResponse {
        val reply = synchronized(this) {
            sent.add(request)
            replies[URI(request.url).path]?.removeFirstOrNull()
        } ?: throw IOException("not connected")
        if (reply.delayMillis > 0) delay(reply.delayMillis)
        return HttpResponse(reply.status, reply.headers, reply.json.toByteArray())
    }
}

/** Decodes a form body the way the server reads it. */
fun formFields(request: HttpRequest): Map<String, String> =
    request.bodyText.orEmpty().split('&').filter { it.isNotEmpty() }.associate { pair ->
        val parts = pair.split('=', limit = 2).map { java.net.URLDecoder.decode(it, Charsets.UTF_8) }
        parts[0] to parts.getOrElse(1) { "" }
    }
