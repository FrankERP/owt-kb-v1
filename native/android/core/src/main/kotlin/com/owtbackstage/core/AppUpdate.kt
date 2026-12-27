package com.owtbackstage.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

// «Hay una versión nueva de Backstage» (ADR-0105). The APK is not in a store: the release workflow puts each one on
// the repository's GitHub Releases and the web's /android page hands it out. The page's /android/latest.json says
// which build that is, and this compares it with the one running. It only ever suggests: the hard stop is still the
// server's 426 (`AppUpgrade`), which asks for the minimum build and nothing else.

/** The build the /android page hands out right now. */
data class AppRelease(val versionCode: Int, val versionName: String)

object AppUpdateCopy {
    const val TITLE = "Hay una versión nueva de Backstage"
    const val DETAIL = "Descárgala para tener lo último."
    const val DOWNLOAD = "Descargar"
    const val LATER = "Ahora no"

    /** «Hay una versión nueva de Backstage (1.1.1). Descárgala para tener lo último.», one line for the strip. */
    fun line(release: AppRelease): String = "$TITLE (${release.versionName}). $DETAIL"

    /** «Versión 1.1.0 (12)» at the foot of Perfil: what to say when someone asks which one you have. */
    fun version(name: String, code: Int): String = "Versión $name ($code)"
}

object AppUpdate {
    /** The page with the button, on the app's own origin. */
    const val PAGE_PATH = "/android"
    const val LATEST_PATH = "/android/latest.json"

    /** At most one look a day: a release is a handful a month, and the strip is a nudge, not an alarm. */
    const val EVERY_MILLIS = 24L * 60 * 60 * 1000

    /** The longest the look may take; it runs beside everything and nothing waits for it. */
    const val TIMEOUT_MILLIS = 10_000L

    /**
     * `{versionCode, versionName}` (the route also sends `url`, which the app does not use: it opens its own origin's
     * page, so an answer can never send anyone elsewhere). Anything else, an empty body (the route's 204 before the
     * first release) included, is null.
     */
    fun parse(body: ByteArray): AppRelease? = runCatching {
        val obj = BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject ?: return null
        val code = (obj["versionCode"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: return null
        val name = (obj["versionName"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.trim() ?: return null
        if (code <= 0 || name.isEmpty() || name.length > 32) return null
        AppRelease(code, name)
    }.getOrNull()

    /** Newer means a higher versionCode: that is also what Android checks before it installs over the old one. */
    fun isNewer(release: AppRelease?, currentCode: Int): Boolean = release != null && release.versionCode > currentCode

    /** A day since the last look, or never looked, or the clock went back (a look «tomorrow» would never come). */
    fun due(lastLook: Long?, now: Long): Boolean = lastLook == null || now < lastLook || now - lastLook >= EVERY_MILLIS
}

/**
 * Looks at /android/latest.json at most once a day and says which release to offer, if any. It keeps three things in
 * [store]: when it last looked, what it saw, and the release someone answered «Ahora no» to, so the strip stays away
 * until a newer one comes out. It never throws and never blocks: a failed look is the same as nothing new.
 */
class AppUpdateChecker(
    private val config: AppConfig,
    private val transport: HttpTransport,
    private val store: KeyValueStore,
    private val currentCode: Int,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /** Where «Descargar» goes: the page on the app's own origin, never a link from the answer. */
    val pageUrl: String get() = config.url(AppUpdate.PAGE_PATH)

    /** The release to offer now: newer than this build and not put off. Looks first when a day has passed. */
    suspend fun check(): AppRelease? {
        // A debug build talks to `next dev` and is always build 1: it would be told about every release.
        if (config.isLocal) return null
        val now = clock()
        if (AppUpdate.due(store[LOOKED]?.toLongOrNull(), now)) {
            // Counted before the answer: a look that fails (no signal) waits for tomorrow like one that worked.
            store[LOOKED] = now.toString()
            look()
        }
        return offer()
    }

    /** What the last look saw, if it is still worth a strip. No network. */
    fun offer(): AppRelease? {
        val seen = decode(store[SEEN]) ?: return null
        if (!AppUpdate.isNewer(seen, currentCode)) return null
        if (store[PUT_OFF]?.toIntOrNull() == seen.versionCode) return null
        return seen
    }

    /** «Ahora no»: this release stops asking; the next one asks again. */
    fun putOff(release: AppRelease) {
        store[PUT_OFF] = release.versionCode.toString()
    }

    private suspend fun look() {
        val response = runCatching {
            transport.send(
                HttpRequest(
                    config.url(AppUpdate.LATEST_PATH),
                    headers = mapOf("Accept" to "application/json"),
                    timeoutMillis = AppUpdate.TIMEOUT_MILLIS,
                ),
            )
        }.getOrNull() ?: return
        when (response.status) {
            200 -> AppUpdate.parse(response.body)?.let { store[SEEN] = encode(it) }
            // The page knows of no release (none yet, or GitHub did not answer): forget the old one.
            204 -> store[SEEN] = null
            else -> Unit
        }
    }

    private fun encode(release: AppRelease) = "${release.versionCode}|${release.versionName}"

    private fun decode(raw: String?): AppRelease? {
        val parts = raw?.split('|', limit = 2) ?: return null
        val code = parts.getOrNull(0)?.toIntOrNull() ?: return null
        val name = parts.getOrNull(1)?.takeIf { it.isNotEmpty() } ?: return null
        return AppRelease(code, name)
    }

    companion object {
        const val LOOKED = "appUpdate.lookedAt"
        const val SEEN = "appUpdate.seen"
        const val PUT_OFF = "appUpdate.putOff"
    }
}
