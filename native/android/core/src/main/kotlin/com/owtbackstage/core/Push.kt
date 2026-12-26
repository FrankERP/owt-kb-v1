package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * The phone's answer for this app's notifications. On Android 13 and later «never asked» is its own state (the
 * permission prompt has not run); before 13 notifications start allowed, so it is only allowed or turned off.
 */
enum class PushAuthorization { NotDetermined, Denied, Authorized }

/** «Probar notificación»: what the server said (the iPhone's `PushTestOutcome`). */
sealed interface PushTestOutcome {
    /** Handed to FCM for this many of the person's devices. */
    data class Sent(val count: Int) : PushTestOutcome

    /** Nothing went out: the server's reason (`no_device`, `not_configured`…), or the FCM codes. */
    data class NotSent(val problem: String?, val codes: List<String>) : PushTestOutcome

    /** Handed over, but the phone has this one's channel turned off ([name], as its settings list it): nothing shows. */
    data class Silenced(val name: String) : PushTestOutcome

    /** No answer (no network, or the server failed). */
    data object Failed : PushTestOutcome

    val delivered: Boolean get() = this is Sent && count > 0

    /** The line the profile shows. */
    val line: String
        get() = when (this) {
            is Sent -> if (count > 0) PushCopy.SENT else PushCopy.NOT_SENT
            is NotSent -> when (problem) {
                "no_device" -> PushCopy.NO_DEVICE
                "not_configured" -> PushCopy.NOT_CONFIGURED
                else -> PushCopy.NOT_SENT
            }
            is Silenced -> PushCopy.silenced(name)
            Failed -> PushCopy.NOT_SENT
        }

    /** The small print under it, for Frank: the FCM codes or the server's reason. */
    val detail: String?
        get() = when (this) {
            is NotSent -> when (problem) {
                "no_device", "not_configured" -> null
                else -> if (codes.isEmpty()) problem else codes.joinToString(", ")
            }
            else -> null
        }

    companion object {
        /** The server's answer to `POST /api/app/v1/me/push-test`: `{ ok, sent?, failures?, problem? }`. */
        fun from(status: Int, body: ByteArray): PushTestOutcome {
            if (status !in 200..299) return Failed
            val answer = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject
                ?: return Failed
            val ok = (answer["ok"] as? JsonPrimitive)?.booleanOrNull ?: return Failed
            if (ok) {
                val sent = (answer["sent"] as? JsonPrimitive)?.intOrNull ?: 0
                if (sent > 0) return Sent(sent)
                val codes = (answer["failures"] as? JsonObject)?.keys?.sorted().orEmpty()
                return NotSent(null, codes)
            }
            val problem = (answer["problem"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            return NotSent(problem, emptyList())
        }
    }
}

/** The words of the push (the iPhone's `PushCopy`, with the phone's own settings named as Android names them). */
object PushCopy {
    const val INVITE_TITLE = "Activa las notificaciones"
    const val INVITE_BODY = "Te avisamos cuando te asignen, cuando el setlist esté listo y un día antes de servir."
    const val ENABLE = "Activar"
    const val NOT_NOW = "Ahora no"
    const val ENABLE_NOTIFICATIONS = "Activar notificaciones"
    const val OFF_TITLE = "Notificaciones apagadas"
    const val OFF_BODY = "Actívalas en los ajustes del teléfono para enterarte de tus servicios."
    const val OPEN_SETTINGS = "Abrir ajustes"
    const val TEST = "Probar notificación"
    const val SENT = "Enviada: revisa tu pantalla"
    const val NO_DEVICE = "Este teléfono aún no está registrado"
    const val NOT_CONFIGURED = "El servidor aún no tiene las notificaciones configuradas"
    const val NOT_SENT = "No se pudo enviar"
    fun silenced(channel: String) = "Se envió, pero «$channel» está apagado en los ajustes del teléfono"
}

/**
 * A notification channel: what the phone's own settings let a person silence apart from the rest. One per ministry, so
 * turning off Jóvenes does not take the notice of their own service with it. The server names the channel by the push's
 * ministry (`push.ts`); a phone that does not have it draws the push on [MAIN], the manifest's.
 */
data class PushChannel(val id: String, val name: String, val description: String) {
    companion object {
        /** The app's first and only channel until the ministries got their own: its id stays, and with it what the person chose. */
        const val MAIN = "avisos"
        /** Where «Probar notificación» lands: the server sends it with no category (`push.ts`). */
        const val TEST = MAIN
        const val KIDS = "avisos_kids"
        const val JOVENES = "avisos_jovenes"
        val IDS = listOf(MAIN, KIDS, JOVENES)

        /**
         * How loud a channel starts, in Android's numbers. While [MAIN] was the only one, turning it down turned down Kids and
         * Jóvenes too: theirs start where the person left it, and never louder than any other ([usual]). [main] null: no
         * [MAIN] yet.
         */
        fun startsAt(main: Int?, usual: Int): Int = minOf(main ?: usual, usual)

        /** [MAIN] before anyone is known, and for someone outside Alabanza: there it holds only what no ministry sends. */
        val Plain = PushChannel(MAIN, "Avisos", "Lo que no es de un ministerio.")

        /** The channels of [me]'s ministries, and always [MAIN]. */
        fun of(me: Me): List<PushChannel> {
            val mine = MainDestinations.ministries(me)
            return listOfNotNull(
                if (AppMinistry.Worship in mine) {
                    PushChannel(MAIN, "Alabanza", "Cuando te asignan, cuando el setlist está listo y un día antes de servir.")
                } else {
                    Plain
                },
                PushChannel(KIDS, "Kids", "Cuando te toca un domingo o cambia tu lugar.").takeIf { AppMinistry.Kids in mine },
                PushChannel(JOVENES, "Jóvenes", "Cuando te toca una parte, cambia una fecha o la música, y un día antes.").takeIf { AppMinistry.Jovenes in mine },
            )
        }
    }
}

/** Firebase is not set up in this build (no `google-services.json` when it was built), or not yet started. */
class PushUnavailable : Exception("push unavailable")

/** A few strings kept across launches (the app backs it with SharedPreferences, the tests with a map). */
interface KeyValueStore {
    operator fun get(key: String): String?
    operator fun set(key: String, value: String?)
}

class MemoryKeyValueStore : KeyValueStore {
    private val values = mutableMapOf<String, String>()
    override fun get(key: String): String? = values[key]
    override fun set(key: String, value: String?) {
        if (value == null) values.remove(key) else values[key] = value
    }
}

/** What the invite row and the profile's rows draw. `authorization` is null until first read: nothing shows yet. */
data class PushState(
    /** False when this build has no Firebase: no push row shows at all. */
    val available: Boolean = false,
    val authorization: PushAuthorization? = null,
    val testOutcome: PushTestOutcome? = null,
    val testing: Boolean = false,
    /** «Ahora no»'s end, in epoch millis. */
    val snoozedUntil: Long? = null,
) {
    /** Inicio's «Activa las notificaciones»: never asked yet, and not snoozed. */
    fun showsInvite(now: Long): Boolean =
        available && authorization == PushAuthorization.NotDetermined && (snoozedUntil == null || now >= snoozedUntil)
}

/**
 * One install's notification registration: the iPhone's `PushRegistrar` (N-P1 spec D7) without the APNs step,
 * which Android does not have. It asks for this install's FCM token only while someone is signed in and
 * notifications are allowed, tells the server under the signed-in member, and undoes all of it when the session
 * ends, so a signed-out phone gets nothing and the next person never inherits the last one's token.
 *
 * Runs on the app's one worker, so its fields need no lock; only its suspensions can interleave, as on the
 * iPhone's main actor.
 */
class PushRegistrar(
    private val calls: Calls,
    private val memory: KeyValueStore,
    available: Boolean,
) {
    class Calls(
        val authorization: suspend () -> PushAuthorization,
        /** This install's FCM token; throws [PushUnavailable] when Firebase is not set up. */
        val fcmToken: suspend () -> String,
        val deleteFcmToken: suspend () -> Unit,
        /** `POST /api/app/v1/me/push-device`: true when the server answered 2xx. */
        val post: suspend (String) -> Boolean,
        /** `DELETE /api/app/v1/me/push-device` with the still-usable session (bounded, result ignored). */
        val delete: suspend (String) -> Unit,
        val test: suspend () -> PushTestOutcome,
        val now: () -> Long,
        /** The name of [PushChannel.TEST] when the phone has it turned off, else null. */
        val testSilenced: () -> String? = { null },
    ) {
        companion object {
            /**
             * The server's three calls through [api]; the phone's three (permission, Firebase) from the app. A session
             * that ended goes to sign-in as on every call; any other failure is «not sent».
             */
            fun live(
                api: ApiClient,
                app: AppController,
                authorization: suspend () -> PushAuthorization,
                fcmToken: suspend () -> String,
                deleteFcmToken: suspend () -> Unit,
                testSilenced: () -> String?,
            ): Calls = Calls(
                authorization = authorization,
                fcmToken = fcmToken,
                deleteFcmToken = deleteFcmToken,
                post = { token -> guarded(app, false) { api.registerPushDevice(token) } },
                // Before «Cerrar sesión» revokes the session: never sends anyone to sign-in, whatever it answers.
                delete = { token -> runCatching { api.unregisterPushDevice(token) }.exceptionOrNull()?.let { if (it is CancellationException) throw it } },
                test = { guarded(app, PushTestOutcome.Failed) { api.pushTest() } },
                now = { System.currentTimeMillis() },
                testSilenced = testSilenced,
            )

            private suspend fun <T> guarded(app: AppController, failed: T, call: suspend () -> T): T = try {
                call()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.endIfSessionGone(e)
                failed
            }

            /** Calls that touch nothing: a build without Firebase, and the tests' starting point. */
            val inert = Calls(
                authorization = { PushAuthorization.NotDetermined },
                fcmToken = { throw PushUnavailable() },
                deleteFcmToken = {},
                post = { false },
                delete = {},
                test = { PushTestOutcome.Failed },
                now = { System.currentTimeMillis() },
            )
        }
    }

    private val _state = MutableStateFlow(PushState(available = available, snoozedUntil = memory[SNOOZE_KEY]?.toLongOrNull()))
    val state: StateFlow<PushState> = _state.asStateFlow()

    /** The member the session belongs to; null when signed out. */
    private var member: String? = null
    /** The FCM token this run learned (asked for, or handed over by the messaging service). */
    private var token: String? = null
    /** The session-end steps ran since the last session started (so a second call does nothing). */
    private var cleaned = false
    /** One fetch-and-post at a time. */
    private var posting = false

    val pendingTokenDelete: Boolean get() = memory[PENDING_DELETE_KEY] == "true"

    // Moments

    /**
     * A session is in use for [memberId] (after sign-in, at launch, or as another person). [freshSignIn] posts the
     * token whatever was posted before: the server's claim is what binds the phone to the new session.
     */
    suspend fun sessionStarted(memberId: String, freshSignIn: Boolean = false) {
        member = memberId
        cleaned = false
        if (freshSignIn) forgetLastPost()
        retryPendingDelete()
        refreshAuthorization()
        fetchAndPost(force = freshSignIn)
    }

    /** The app came to the foreground (the person may have changed the setting meanwhile). */
    suspend fun becameActive() {
        retryPendingDelete()
        refreshAuthorization()
        // «Está apagado» goes once it is no longer true.
        if (_state.value.testOutcome is PushTestOutcome.Silenced && calls.testSilenced() == null) _state.update { it.copy(testOutcome = null) }
        if (member == null) return
        fetchAndPost(force = false)
    }

    /** The permission prompt answered (or the person came back from the phone's settings). */
    suspend fun permissionAnswered() {
        refreshAuthorization()
        fetchAndPost(force = false)
    }

    /** «Ahora no»: Inicio's row goes for 30 days; the profile keeps its own way in. */
    fun snoozeInvite() {
        val until = calls.now() + SNOOZE_MILLIS
        memory[SNOOZE_KEY] = until.toString()
        _state.update { it.copy(snoozedUntil = until) }
    }

    /** The messaging service: a token arrived or changed. */
    suspend fun tokenRefreshed(fresh: String?) {
        if (fresh.isNullOrEmpty() || member == null || pendingTokenDelete) return
        if (_state.value.authorization != PushAuthorization.Authorized) return
        if (fresh == token) return
        token = fresh
        post(fresh)
    }

    /** «Probar notificación». */
    suspend fun test() {
        if (_state.value.testing) return
        _state.update { it.copy(testing = true, testOutcome = null) }
        val outcome = try {
            val answer = calls.test()
            calls.testSilenced()?.takeIf { answer.delivered }?.let { PushTestOutcome.Silenced(it) } ?: answer
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            PushTestOutcome.Failed
        }
        _state.update { it.copy(testing = false, testOutcome = outcome) }
    }

    // Session end (D7)

    /**
     * Step 1 alone: the server forgets this install's token, with the session that still works. «Cerrar sesión»
     * waits only for this before it revokes the session; the rest follows the sign-out.
     */
    suspend fun forgetOnServer() {
        val known = token ?: return
        calls.delete(known)
    }

    /**
     * Signed out for any reason: delete the FCM token (or remember to) and forget. Does nothing a second time until
     * the next session starts.
     */
    suspend fun signedOut() {
        member = null
        if (cleaned) return
        cleaned = true
        // Forgotten BEFORE the await: a session started while Firebase answers keeps what it learns.
        token = null
        _state.update { it.copy(testOutcome = null, testing = false) }
        forgetLastPost()
        try {
            calls.deleteFcmToken()
            memory[PENDING_DELETE_KEY] = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Kept even if someone signs in meanwhile: the old token must die before the phone registers again.
            memory[PENDING_DELETE_KEY] = "true"
        }
    }

    // Internals

    private suspend fun refreshAuthorization() {
        val answer = try {
            calls.authorization()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return
        }
        _state.update { it.copy(authorization = answer) }
    }

    /** A token delete that failed offline is retried BEFORE anything registers. */
    private suspend fun retryPendingDelete() {
        if (!pendingTokenDelete) return
        try {
            calls.deleteFcmToken()
            memory[PENDING_DELETE_KEY] = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Still offline: nothing registers until it succeeds.
        }
    }

    /**
     * Ask Firebase for the token and send it when due. A forced post (a fresh sign-in) never yields to one in
     * flight: it waits for it (at most [FORCED_WAIT_MILLIS]), because the device must be bound to the new session.
     */
    private suspend fun fetchAndPost(force: Boolean) {
        if (force) {
            var waited = 0L
            while (posting && waited < FORCED_WAIT_MILLIS) {
                delay(50)
                waited += 50
            }
        }
        if (member == null || _state.value.authorization != PushAuthorization.Authorized || pendingTokenDelete || posting) return
        posting = true
        try {
            val fresh = try {
                calls.fcmToken()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                return
            }
            if (fresh.isEmpty()) return
            token = fresh
            if (force || postDue(fresh)) post(fresh)
        } finally {
            posting = false
        }
    }

    private fun postDue(fresh: String): Boolean {
        if (memory[LAST_POST_MEMBER_KEY] != member || memory[LAST_POST_TOKEN_KEY] != fresh) return true
        val at = memory[LAST_POST_AT_KEY]?.toLongOrNull() ?: return true
        return calls.now() - at > REPOST_MILLIS
    }

    private suspend fun post(fresh: String) {
        val sentFor = member ?: return
        val ok = try {
            calls.post(fresh)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            false
        }
        // A session that ended meanwhile does not record a post for the next person.
        if (!ok || member != sentFor) return
        memory[LAST_POST_MEMBER_KEY] = sentFor
        memory[LAST_POST_TOKEN_KEY] = fresh
        memory[LAST_POST_AT_KEY] = calls.now().toString()
    }

    private fun forgetLastPost() {
        memory[LAST_POST_MEMBER_KEY] = null
        memory[LAST_POST_TOKEN_KEY] = null
        memory[LAST_POST_AT_KEY] = null
    }

    companion object {
        const val SNOOZE_KEY = "push.snoozedUntil"
        const val PENDING_DELETE_KEY = "push.pendingTokenDelete"
        const val LAST_POST_MEMBER_KEY = "push.lastPost.member"
        const val LAST_POST_TOKEN_KEY = "push.lastPost.token"
        const val LAST_POST_AT_KEY = "push.lastPost.at"

        /** «Ahora no» hides Inicio's row this long. */
        const val SNOOZE_MILLIS = 30L * 24 * 3600 * 1000
        /** Coming back to the app re-sends a token last sent longer ago than this. */
        const val REPOST_MILLIS = 24L * 3600 * 1000
        /** The longest a forced post waits for one already in flight. */
        const val FORCED_WAIT_MILLIS = 15_000L
    }
}

/** The push-device door's bodies: `{token, platform}` to register, `{token}` alone to forget. */
object PushDeviceBody {
    fun register(token: String): ByteArray =
        JsonObject(mapOf("token" to JsonPrimitive(token), "platform" to JsonPrimitive("android"))).toString().encodeToByteArray()

    fun forget(token: String): ByteArray = JsonObject(mapOf("token" to JsonPrimitive(token))).toString().encodeToByteArray()
}

/** Who is ever asked for notifications (as on the iPhone, N-N2): anyone in a ministry, or a super-admin. Until
 *  N-N2 only Alabanza's people were asked, so someone only in Jóvenes or Kids never got a push. */
val Me.asksForNotifications: Boolean get() = role == "super-admin" || ministries.isNotEmpty()
