package com.owtbackstage.core

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** PKCE (RFC 7636, S256 only: the server refuses any other method) and the `state` value. */
object Pkce {
    private val random = SecureRandom()

    /** 32 random bytes as base64url: 43 characters from the unreserved set RFC 7636 allows. */
    fun makeVerifier(): String = randomToken(32)

    /** `BASE64URL(SHA256(ASCII(verifier)))`, no padding. */
    fun challenge(verifier: String): String =
        base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))

    /** The `state` round-tripped through the browser: 43 visible ASCII characters (server allows 16–256). */
    fun makeState(): String = randomToken(32)

    fun randomToken(byteCount: Int): String = ByteArray(byteCount).also(random::nextBytes).let(::base64Url)

    private fun base64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}
