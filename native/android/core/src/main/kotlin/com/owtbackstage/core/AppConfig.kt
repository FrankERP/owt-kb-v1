package com.owtbackstage.core

import java.net.URLEncoder

/**
 * Where the app signs in and which redirect it presents (ADR-0091, `app/appAuth/clients.ts`).
 *
 * The server accepts exactly ONE redirect per client on a deployed origin, the verified `https`
 * callback `<origin>/app/callback/android` (an App Link), and the private-use scheme only on the
 * local origin (`next dev`). Debug builds talk to localhost, release builds to production.
 */
class AppConfig(origin: String) {
    /** The origin without a trailing slash, exactly as the server spells its own. */
    val origin: String = origin.trimEnd('/')

    val isLocal: Boolean get() = origin == LOCAL_ORIGIN

    /** The exact string the server compares, both at `/app/authorize` and at the token exchange. */
    val redirectUri: String
        get() = if (isLocal) "$LOCAL_SCHEME:/oauth/callback/android" else "$origin$CALLBACK_PATH"

    /** The `iss` the server puts on every authorization response (RFC 9207): its own origin. */
    val issuer: String get() = origin

    /** The host of the verified callback (release), or null on the local origin. */
    val callbackHost: String? get() = if (isLocal) null else java.net.URI(origin).host

    fun url(path: String): String = origin + path

    val tokenUrl: String get() = url("/api/app/v1/auth/token")
    val revokeUrl: String get() = url("/api/app/v1/auth/revoke")

    /** `/app/authorize` for one sign-in: PKCE S256 and the state the callback must echo. */
    fun authorizeUrl(challenge: String, state: String): String {
        val query = linkedMapOf(
            "response_type" to "code",
            "client_id" to CLIENT_ID,
            "redirect_uri" to redirectUri,
            "code_challenge" to challenge,
            "code_challenge_method" to "S256",
            "state" to state,
        ).entries.joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, Charsets.UTF_8)}" }
        return url("/app/authorize") + "?" + query
    }

    override fun equals(other: Any?): Boolean = other is AppConfig && other.origin == origin
    override fun hashCode(): Int = origin.hashCode()
    override fun toString(): String = "AppConfig($origin)"

    companion object {
        const val CLIENT_ID = "backstage-android"
        const val CALLBACK_PATH = "/app/callback/android"
        const val LOCAL_SCHEME = "app.vercel.owt-backstage"
        const val LOCAL_ORIGIN = "http://localhost:3000"
        const val PRODUCTION_ORIGIN = "https://owt-backstage.vercel.app"
    }
}
