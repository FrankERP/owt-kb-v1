package com.owtbackstage.core

import java.net.URI
import java.net.URLDecoder

/** What the browser handed back on the redirect (`/app/authorize/submit` → 303). */
sealed interface AuthCallbackResult {
    /** The person tapped «Entrar a la app»: exchange this code now (it lives 60 s). */
    data class Code(val code: String) : AuthCallbackResult
    /** The person tapped «Cancelar» (`error=access_denied`). */
    data object Denied : AuthCallbackResult
    /**
     * Anything else. Never exchanged: a callback we did not start, a state or issuer mismatch,
     * or a server-side refusal (`invalid_request`, …).
     */
    data object Invalid : AuthCallbackResult
}

object AuthCallback {
    /**
     * Reads the redirect against the ONE pending sign-in (MOBILE.md: «ignore any callback without
     * a matching pending state and verifier»). The issuer is checked too (RFC 9207), so a response
     * minted by another origin is never redeemed here. Every parameter must appear exactly once.
     */
    fun parse(uri: String, expectedState: String, expectedIssuer: String): AuthCallbackResult {
        val rawQuery = runCatching { URI(uri).rawQuery }.getOrNull() ?: return AuthCallbackResult.Invalid
        val pairs = rawQuery.split('&').filter { it.isNotEmpty() }.map { part ->
            val eq = part.indexOf('=')
            val name = if (eq < 0) part else part.substring(0, eq)
            val value = if (eq < 0) "" else part.substring(eq + 1)
            decode(name) to decode(value)
        }
        fun single(name: String): String? = pairs.filter { it.first == name }.let { if (it.size == 1) it[0].second else null }
        if (single("state") != expectedState || single("iss") != expectedIssuer) return AuthCallbackResult.Invalid
        single("error")?.let { return if (it == "access_denied") AuthCallbackResult.Denied else AuthCallbackResult.Invalid }
        if (pairs.any { it.first == "error" }) return AuthCallbackResult.Invalid
        val code = single("code")
        return if (code.isNullOrEmpty()) AuthCallbackResult.Invalid else AuthCallbackResult.Code(code)
    }

    private fun decode(value: String): String = runCatching { URLDecoder.decode(value, Charsets.UTF_8) }.getOrDefault("\u0000")
}
