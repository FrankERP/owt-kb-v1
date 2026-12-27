package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// «Tu perfil» (N-PF1), the iPhone's ProfileStore.swift and Profile.swift ported: one read (`/me/settings`) feeds the
// whole sheet, and every write is a POST that answers saved, «vuelve a entrar», a refusal with the server's line, or
// nothing usable. Read leniently, as the iPhone does: a missing or odd field never fails the profile.

/** The web's three themes, in its order. */
enum class ThemePref(val wire: String, val label: String) {
    System("system", "Dispositivo"),
    Dark("dark", "Oscuro"),
    Light("light", "Claro");

    companion object {
        fun from(raw: String?): ThemePref = entries.firstOrNull { it.wire == raw } ?: System
    }
}

/** The member's private calendar addresses (ADR-0057). Held in memory only, never written to disk. */
data class FeedUrls(
    val all: String,
    val mine: String,
    val webcalAll: String,
    val webcalMine: String,
    val googleAll: String,
    val googleMine: String,
)

sealed interface CalendarFeed {
    /** [intro]: what this person's calendar carries, worded by the server; null from one that does not say it. */
    data class Ready(val urls: FeedUrls, val preview: Boolean, val intro: String? = null) : CalendarFeed
    data class Unavailable(val message: String) : CalendarFeed

    companion object {
        fun from(element: JsonElement?): CalendarFeed? {
            val obj = element as? JsonObject ?: return null
            return when (obj.string("kind")) {
                "ready" -> {
                    val urls = obj["urls"] as? JsonObject ?: return null
                    fun url(key: String) = urls.string(key)
                    FeedUrls(
                        all = url("all") ?: return null,
                        mine = url("mine") ?: return null,
                        webcalAll = url("webcalAll") ?: return null,
                        webcalMine = url("webcalMine") ?: return null,
                        googleAll = url("googleAll") ?: return null,
                        googleMine = url("googleMine") ?: return null,
                    ).let { Ready(it, obj.bool("preview") ?: false, obj.string("intro")) }
                }
                null -> null
                else -> Unavailable(obj.string("message") ?: ProfileCopy.CALENDAR_UNAVAILABLE)
            }
        }
    }
}

/** One app session the person has open somewhere («Dispositivos conectados»). */
data class ConnectedDevice(
    val id: String,
    val platform: String?,
    val createdAt: String?,
    val lastUsedAt: String?,
    val current: Boolean,
) {
    /** The web's line: «Desde el 2 de noviembre de 2026 · último uso el 9 de diciembre de 2026». */
    val dates: String
        get() {
            val since = ProfileDates.day(createdAt)?.let { "Desde el $it" } ?: "Fecha desconocida"
            val used = ProfileDates.day(lastUsedAt) ?: return since
            return "$since · último uso el $used"
        }

    /** «App Backstage en Android» for another device; the sheet names this one itself. */
    val platformLabel: String
        get() = when (platform) {
            "ios" -> "iPhone, iPad o Mac"
            "android" -> "Android"
            else -> "dispositivo"
        }
}

/** `GET /api/app/v1/me/settings`. */
data class ProfileSettings(
    val name: String? = null,
    val alias: String? = null,
    val email: String? = null,
    val photoUrl: String? = null,
    val hasPassword: Boolean = false,
    val themePref: ThemePref = ThemePref.System,
    val emailPrefs: Map<String, Boolean> = emptyMap(),
    /** As the server's `optedIn` reads them: a key it did not send reads as on ([pushPref]). */
    val pushPrefs: Map<String, Boolean> = emptyMap(),
    val calendar: CalendarFeed? = null,
    /** Null: the list could not be read («no se pudo cargar»), never «no devices». */
    val devices: List<ConnectedDevice>? = null,
    val recentSignIn: Boolean = false,
    val recentUntil: String? = null,
) {
    fun emailPref(field: String): Boolean = emailPrefs[field] ?: true

    fun pushPref(field: String): Boolean = pushPrefs[field] ?: true

    /** Until when the server counts the last sign-in as recent, as epoch millis. */
    val recentUntilMillis: Long? get() = if (recentSignIn) recentUntil?.let(ProfileDates::millis) else null

    companion object {
        /** Lenient: only a body that is not an object fails; each field falls back on its own. */
        fun from(element: JsonElement): ProfileSettings? {
            val obj = element as? JsonObject ?: return null
            return ProfileSettings(
                name = obj.string("name"),
                alias = obj.string("alias"),
                email = obj.string("email"),
                photoUrl = obj.string("photoUrl"),
                hasPassword = obj.bool("hasPassword") ?: false,
                themePref = ThemePref.from(obj.string("themePref")),
                emailPrefs = booleans(obj["emailPrefs"]),
                pushPrefs = booleans(obj["pushPrefs"]),
                calendar = CalendarFeed.from(obj["calendar"]),
                devices = devices(obj["devices"]),
                recentSignIn = obj.bool("recentSignIn") ?: false,
                recentUntil = obj.string("recentUntil"),
            )
        }

        /** An object of switches; anything that is not a boolean is left out (so it reads as on). */
        fun booleans(element: JsonElement?): Map<String, Boolean> =
            (element as? JsonObject)?.mapNotNull { (key, value) -> (value as? JsonPrimitive)?.booleanOrNull?.let { key to it } }?.toMap()
                ?: emptyMap()

        private fun devices(element: JsonElement?): List<ConnectedDevice>? {
            val list = element as? kotlinx.serialization.json.JsonArray ?: return null
            return list.mapNotNull { item ->
                val obj = item as? JsonObject ?: return@mapNotNull null
                ConnectedDevice(
                    id = obj.string("id") ?: return@mapNotNull null,
                    platform = obj.string("platform"),
                    createdAt = obj.string("createdAt"),
                    lastUsedAt = obj.string("lastUsedAt"),
                    current = obj.bool("current") ?: false,
                )
            }
        }
    }
}

/** One switch of the profile (an email or a push category): the field the server stores and its words. */
data class PrefRow(val field: String, val label: String, val hint: String, val adminOnly: Boolean = false)

/** A group of switches with its ministry's name, shown only when the person has more than one group. */
data class PrefSection(val title: String?, val rows: List<PrefRow>)

/** The web's email switches (`EmailPrefToggles`), in its order. «Propuestas» only for admins and super-admins. */
object EmailPrefRows {
    val all = listOf(
        PrefRow(
            "emailAssigned",
            "Nuevas asignaciones",
            "Cuando te asignan a un servicio o a una reunión de Jóvenes, el recordatorio un día antes de servir y los recordatorios de las reuniones.",
        ),
        PrefRow("emailRemoved", "Avisos de baja", "Cuando ya no participas en un servicio."),
        PrefRow("emailRoleChanged", "Cambios de rol", "Cuando cambia tu rol dentro de un servicio."),
        PrefRow("emailSetlist", "Setlist", "Cuando el setlist queda listo o cambia."),
        PrefRow("emailProposals", "Propuestas", "Mensajes de la propuesta y propuestas nuevas.", adminOnly = true),
    )

    fun visible(role: String): List<PrefRow> {
        val admin = role == "admin" || role == "super-admin"
        return all.filter { admin || !it.adminOnly }
    }
}

/**
 * The push switches (N-N1 D9, N-N2), the iPhone's `PushPrefRow` word for word: the categories the server's `sendPush`
 * filters by. A new category is one row here and one line in [sections].
 */
object PushPrefRows {
    val assignments = PrefRow(
        "assignments",
        "Asignaciones y mensajes",
        "Cuando te asignan, se publica tu servicio o cambia tu participación. También el mensaje para el equipo y el del pastor si no diriges.",
    )
    val setlist = PrefRow("setlist", "Setlist", "Cuando el setlist queda listo o cambia.")
    val proposals = PrefRow(
        "proposals",
        "Propuestas y conversaciones",
        "Mensajes de tu propuesta o de tu servicio, cuando la revisan, y el mensaje del pastor si diriges.",
    )

    /** The same switch for an admin, who also gets new proposals, team changes and availability conflicts. */
    val proposalsAdmin = PrefRow(
        "proposals",
        "Propuestas y conversaciones",
        "Propuestas y mensajes nuevos, revisiones, cambios en el equipo, conflictos de disponibilidad y el mensaje del pastor si diriges.",
    )
    val reminders = PrefRow("reminders", "Recordatorios", "Un día antes de servir y, si diriges, cuando tu setlist sigue pendiente.")

    val jovenesAssigned = PrefRow("jovenesAssigned", "Te toca en Jóvenes", "Cuando te asignan una parte o un lugar en una reunión.")
    val jovenesDates = PrefRow("jovenesDates", "Cambios de fecha", "Cuando una reunión en la que tienes algo cambia de día.")
    val jovenesClasses = PrefRow("jovenesClasses", "Clases de tu grupo", "Cuando te dan, te quitan o te mueven una clase.")
    val jovenesReminders = PrefRow(
        "jovenesReminders",
        "Recordatorios de Jóvenes",
        "Dos semanas y una antes de una reunión si te falta llenar algo, y antes de tu clase.",
    )
    val jovenesMusic = PrefRow("jovenesMusic", "Piden música", "Cuando una parte pide que alguien de alabanza toque.")

    val kidsAssigned = PrefRow("kidsAssigned", "Te toca en Kids", "Cuando publican tu domingo o cambia tu lugar.")

    /** Alabanza's four, for everyone asked for push there; only the proposals hint changes for an admin. */
    fun worship(role: String): List<PrefRow> {
        val admin = role == "admin" || role == "super-admin"
        return listOf(assignments, setlist, if (admin) proposalsAdmin else proposals, reminders)
    }

    /**
     * The rows a person sees, grouped by ministry: Alabanza's for Alabanza's people and super-admins, Jóvenes' for its
     * members (the music request reaches only super-admins, so only they see it), Kids' for Kids'.
     */
    fun sections(role: String, ministries: List<String>): List<PrefSection> {
        val superAdmin = role == "super-admin"
        val worship = "worship" in ministries || superAdmin
        val jovenes = "jovenes" in ministries
        val out = mutableListOf<PrefSection>()
        if (worship) out += PrefSection(if (jovenes || superAdmin) "Alabanza" else null, worship(role))
        if (jovenes || superAdmin) {
            val rows = (if (jovenes) listOf(jovenesAssigned, jovenesDates, jovenesClasses, jovenesReminders) else emptyList()) +
                (if (superAdmin) listOf(jovenesMusic) else emptyList())
            if (rows.isNotEmpty()) out += PrefSection(if (worship) "Jóvenes" else null, rows)
        }
        if ("kids" in ministries) out += PrefSection(if (out.isEmpty()) null else "Oasis Kids", listOf(kidsAssigned))
        return out
    }
}

/**
 * One write of the profile's doors. Never retried by itself: each is the same for the person if repeated (the same
 * alias, the same switch, the same theme).
 */
sealed interface ProfileWrite<out A> {
    data class Saved<A>(val answer: A) : ProfileWrite<A>

    /** 403 `reauth_required`: nothing was written; «Volver a entrar». */
    data object ReauthRequired : ProfileWrite<Nothing>

    /** A refusal with the server's own line. */
    data class Refused(val line: String) : ProfileWrite<Nothing>

    /** No answer, a server error, or an answer this build cannot read. */
    data object Failed : ProfileWrite<Nothing>

    companion object {
        fun <A> from(status: Int, body: ByteArray, decode: (JsonElement) -> A?): ProfileWrite<A> {
            val element = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull()
            if (status in 200..299) return element?.let(decode)?.let { Saved(it) } ?: Failed
            val obj = element as? JsonObject
            if (status == 403 && obj?.string("code") == "reauth_required") return ReauthRequired
            val line = obj?.string("error")?.trim()
            if (!line.isNullOrEmpty() && (status < 500 || status == 503)) return Refused(line)
            return Failed
        }
    }
}

/** Alias and email as the server stored them. */
data class ProfileAnswer(val alias: String?, val email: String?)

object ProfileCopy {
    const val TITLE = "Tu perfil"
    const val LOAD_FAILED = "No se pudo cargar tu perfil."
    const val RETRY = "Intentar de nuevo"
    const val NOT_SAVED = "No se guardó. Intenta de nuevo."
    const val CALENDAR_UNAVAILABLE = "El calendario no está disponible en este momento."
    /** The calendar's first line when the server sent no `intro`. */
    const val CALENDAR_INTRO = "Suscríbete y tus servicios aparecen en el calendario de tu teléfono. Se actualiza solo; donde te toca servir lleva una ⭐."
    const val ICS_NAME = "mis-servicios.ics"
    const val ICS_SAVED = "Listo, se guardó. Abre el archivo para agregarlo a tu calendario."
    const val ICS_EMPTY = "Por ahora no tienes servicios próximos."
    const val ICS_FAILED = "No se pudo descargar. Intenta de nuevo."
    const val THEME_FOOTNOTE = "También cambia en la web."
    const val FEED_ROTATED = "Listo. Suscríbete otra vez con el enlace nuevo."
    const val FEED_ROTATE_FAILED = "No se pudo generar el enlace nuevo. Intenta otra vez."
    const val FEED_COPIED = "Enlace copiado"
    const val DEVICE_CLOSED = "Sesión cerrada en ese dispositivo."
    const val DEVICE_FAILED = "No se pudo cerrar la sesión. Intenta de nuevo."
    const val DEVICES_UNAVAILABLE = "No se pudo cargar la lista de dispositivos."
    const val ALIAS_SAVED = "Alias guardado."
    const val PUSH_TITLE = "Push"
    const val PUSH_SUBTITLE = "Elige qué avisos hacen sonar tu celular."
    const val PUSH_FOOTNOTE = "Si apagas uno, tu celular no suena, pero el aviso queda en Avisos."
    const val EMAIL_TITLE = "Correos"
    const val EMAIL_SUBTITLE = "Elige qué avisos quieres recibir por correo."
    const val PRIVACY = "Aviso de privacidad"
    const val PRIVACY_DETAIL = "Qué datos guardamos, quién los ve y cómo borrarlos."
    const val SUPPORT = "Ayuda y soporte"
    const val SUPPORT_DETAIL = "Preguntas frecuentes y cómo escribirnos."
    const val LEGAL_SECTION = "Privacidad y ayuda"
    const val REAUTH_NEEDED = "Por seguridad, vuelve a entrar para hacer este cambio."
    const val REAUTH_EMAIL = "Por seguridad, vuelve a entrar para cambiar tu correo."
    const val REAUTH_PASSWORD = "Por seguridad, vuelve a entrar para cambiar tu contraseña."
    const val REAUTH_ACTION = "Volver a entrar"
    const val REAUTH_DONE = "Listo. Ya puedes guardar."
    const val REAUTH_OTHER_ACCOUNT = "Entraste con otra cuenta. Para cambiar de cuenta, cierra sesión primero."
    const val REAUTH_NOT_COMPLETED = "No se completó. Tu sesión sigue igual."
    const val EMAIL_SAVED = "Correo actualizado."
    const val PHOTO_FAILED = "No se pudo subir la foto. Intenta de nuevo."
    const val PHOTO_CHANGE = "Cambiar foto"
    const val PASSWORD_CHANGED = "Contraseña actualizada."
    const val PASSWORD_MISMATCH = "Las contraseñas no coinciden."
    const val PASSWORD_TOO_SHORT = "Mínimo 8 caracteres."
    const val PASSWORD_MIN = 8
}

/** What «Volver a entrar» ended in. Never a change of screen: the sheet and its form stay. */
enum class ReauthOutcome(val line: String, val good: Boolean) {
    /** The same person signed in again: the session now holds the new grant. */
    Renewed(ProfileCopy.REAUTH_DONE, true),
    /** Someone else signed in: nothing stored, the old session stays. */
    OtherAccount(ProfileCopy.REAUTH_OTHER_ACCOUNT, false),
    /** Cancelled, refused, offline: nothing changed. */
    NotCompleted(ProfileCopy.REAUTH_NOT_COMPLETED, false),
    ;

    /** The same words when the card that asked is gone. */
    val toast: AppToast get() = if (good) AppToast.good(line) else AppToast.bad(line)
}

object AccountDeletionCopy {
    const val ROW = "Eliminar mi cuenta"
    const val TITLE = "Eliminar mi cuenta"
    const val EXPLANATION = "Se borran tu nombre, correo, foto, contraseña, tu lista de fechas en que no puedes y tus notas, tus preferencias y lecturas de avisos y tu actividad, y se cierran tus sesiones. Se quedan, con tu nombre cambiado a «Exmiembro»: los servicios en los que participaste o en los que estás asignado, los mensajes y propuestas que escribiste en ellos, y los registros de turnos del equipo (los meses pasados, este mes y los ya planeados), con los días que marcaste que no podías. Los avisos que ya se enviaron pueden seguir mostrando tu nombre hasta que se borren solos. Si tienes servicios próximos, avísale a tu líder. Esto no se puede deshacer."
    const val BUTTON = "Eliminar mi cuenta"
    const val RETRY = "Reintentar"
    const val ALERT_TITLE = "¿Eliminar tu cuenta?"
    const val ALERT_MESSAGE = "No se puede deshacer."
    const val ALERT_CONFIRM = "Eliminar"
    const val ALERT_CANCEL = "Cancelar"
    const val REAUTH = "Por seguridad, vuelve a entrar para eliminar tu cuenta."
    /** The sign-in screen's one line once the account is gone. */
    const val SIGNED_OUT = "Tu cuenta se eliminó."
    const val NOT_DELETED = "No se eliminó tu cuenta. Intenta de nuevo."
    const val UNAVAILABLE = "Backstage no responde en este momento. Intenta de nuevo en un rato."
    const val NO_ANSWER = "No hubo respuesta. Revisa tu conexión e intenta de nuevo."
}

/** The answer of `POST /api/app/v1/me/delete-account`. */
sealed interface AccountDeletion {
    /** 2xx: the account is anonymized and disabled. The app signs out with «Tu cuenta se eliminó.». */
    data object Deleted : AccountDeletion
    /** 403 `reauth_required`: nothing was written. «Volver a entrar», then the question again. */
    data object ReauthRequired : AccountDeletion
    /** Any other 4xx (400, 403 `super_admin`, 409 `changed`): the server's own line. Nothing was written. */
    data class Refused(val line: String) : AccountDeletion
    /** 503: the server's line, with «Reintentar». Nothing was written. */
    data class Unavailable(val line: String) : AccountDeletion
    /** No answer, or a server error: it may have landed. */
    data object Failed : AccountDeletion

    companion object {
        fun from(status: Int, body: ByteArray): AccountDeletion {
            if (status in 200..299) return Deleted
            val obj = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject
            val line = obj?.string("error")?.trim()?.takeIf { it.isNotEmpty() }
            if (status == 403 && obj?.string("code") == "reauth_required") return ReauthRequired
            if (status == 503) return Unavailable(line ?: AccountDeletionCopy.UNAVAILABLE)
            if (status in 400..499) return Refused(line ?: AccountDeletionCopy.NOT_DELETED)
            return Failed
        }
    }
}

/** «Eliminar mi cuenta»'s screen: the question, the POST on its way, «Volver a entrar», the line. */
data class DeletionState(
    val confirming: Boolean = false,
    val sending: Boolean = false,
    val needsReauth: Boolean = false,
    val line: String? = null,
    /** 503 or no answer: the button reads «Reintentar» and asks again. */
    val offersRetry: Boolean = false,
)

object ProfileDates {
    private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
    private val DAY = DateTimeFormatter.ofPattern("d 'de' MMMM 'de' y", Locale.forLanguageTag("es-MX"))

    fun millis(iso: String): Long? = runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()

    /** «10 de diciembre de 2026», in CDMX, as the web's «Apps conectadas». */
    fun day(iso: String?): String? = iso?.let(::millis)?.let { DAY.format(Instant.ofEpochMilli(it).atZone(CDMX)) }
}

/** What «Tu perfil» shows. */
data class ProfileState(
    val phase: Phase = Phase.Idle,
    val settings: ProfileSettings? = null,
    /** The theme the app paints with: the kept copy at launch, then the server's. */
    val theme: ThemePref = ThemePref.System,
    /** Email and push switches waiting for their answer (the keys never collide: `setlist` vs `emailSetlist`). */
    val savingPrefs: Set<String> = emptySet(),
    val emailLine: String? = null,
    val pushLine: String? = null,
    val themeLine: String? = null,
    val feedBusy: Boolean = false,
    val feedLine: String? = null,
    /** «Descargar mis servicios (.ics)»: reading it, and how it went. */
    val icsBusy: Boolean = false,
    val icsLine: String? = null,
    val closingDevice: String? = null,
    val deviceLine: String? = null,
    val photoBusy: Boolean = false,
    val photoLine: String? = null,
    val deletion: DeletionState = DeletionState(),
) {
    sealed interface Phase {
        data object Idle : Phase
        data object Loading : Phase
        data class Failed(val line: String) : Phase
        data object Ready : Phase
    }
}

/**
 * «Tu perfil»'s state: one store, owned by the application, so the sheet and the app's theme read one truth. Every
 * switch is optimistic, as on the web and the iPhone: it moves at once and goes back if its save fails.
 */
class ProfileStore(private val calls: Calls, private val memory: KeyValueStore) {
    class Calls(
        val settings: suspend () -> ProfileSettings?,
        val saveProfile: suspend (alias: String?, email: String?) -> ProfileWrite<ProfileAnswer>,
        val saveEmailPrefs: suspend (Map<String, Boolean>) -> ProfileWrite<Map<String, Boolean>>,
        val savePushPrefs: suspend (Map<String, Boolean>) -> ProfileWrite<Map<String, Boolean>>,
        val saveTheme: suspend (ThemePref) -> ProfileWrite<ThemePref>,
        val rotateFeed: suspend () -> ProfileWrite<CalendarFeed>,
        val revokeDevice: suspend (String) -> ProfileWrite<Unit>,
        /** A new alias landed: the signed-in `Me` follows (the name everywhere). */
        val aliasLanded: (String?) -> Unit,
        val changePassword: suspend (current: String?, next: String) -> ProfileWrite<Unit> = { _, _ -> ProfileWrite.Failed },
        val uploadPhoto: suspend (ByteArray) -> ProfileWrite<String> = { ProfileWrite.Failed },
        /** A new photo landed: the face everywhere follows. */
        val photoLanded: (String) -> Unit = {},
        /** The `.ics` of the person's own places; null on any failure. */
        val calendarIcs: suspend () -> ByteArray? = { null },
        /** The one POST. On [AccountDeletion.Deleted] the app has already signed out. */
        val deleteAccount: suspend () -> AccountDeletion = { AccountDeletion.Failed },
    ) {
        companion object {
            /** The server's calls through [api]; a session that ended goes to sign-in as on every call. */
            fun live(api: ApiClient, app: AppController, aliasLanded: (String?) -> Unit, photoLanded: (String) -> Unit = {}): Calls = Calls(
                settings = { guarded(app, null) { api.profileSettings() } },
                saveProfile = { alias, email -> guarded(app, ProfileWrite.Failed) { api.saveProfile(alias, email) } },
                saveEmailPrefs = { guarded(app, ProfileWrite.Failed) { api.saveEmailPrefs(it) } },
                savePushPrefs = { guarded(app, ProfileWrite.Failed) { api.savePushPrefs(it) } },
                saveTheme = { guarded(app, ProfileWrite.Failed) { api.saveTheme(it) } },
                rotateFeed = { guarded(app, ProfileWrite.Failed) { api.rotateCalendarFeed() } },
                revokeDevice = { guarded(app, ProfileWrite.Failed) { api.revokeDevice(it) } },
                aliasLanded = aliasLanded,
                changePassword = { current, next -> guarded(app, ProfileWrite.Failed) { api.changePassword(current, next) } },
                uploadPhoto = { guarded(app, ProfileWrite.Failed) { api.uploadPhoto(it) } },
                photoLanded = photoLanded,
                calendarIcs = { guarded(app, null) { api.calendarIcs() } },
                deleteAccount = {
                    val outcome = guarded(app, AccountDeletion.Failed) { app.deleting { api.deleteAccount() } }
                    when (outcome) {
                        AccountDeletion.Deleted -> app.accountDeleted()
                        AccountDeletion.Failed -> Unit
                        else -> app.deletionRefused()
                    }
                    outcome
                },
            )

            private suspend fun <T> guarded(app: AppController, failed: T, call: suspend () -> T): T = try {
                call()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.endIfSessionGone(e)
                failed
            }

            val inert = Calls(
                settings = { null },
                saveProfile = { _, _ -> ProfileWrite.Failed },
                saveEmailPrefs = { ProfileWrite.Failed },
                savePushPrefs = { ProfileWrite.Failed },
                saveTheme = { ProfileWrite.Failed },
                rotateFeed = { ProfileWrite.Failed },
                revokeDevice = { ProfileWrite.Failed },
                aliasLanded = {},
            )
        }
    }

    private val _state = MutableStateFlow(ProfileState(theme = ThemePref.from(memory[THEME_KEY])))
    val state: StateFlow<ProfileState> = _state.asStateFlow()

    /** Bumped by every read, so only the newest answer lands. */
    private var readTicket = 0
    /** Bumped by every theme choice, so a slow answer never undoes a later choice. */
    private var themeTicket = 0
    private var savingTheme = false
    /** Bumped by [reset]: an answer that lands after «Cerrar sesión» belongs to nobody here. */
    private var session = 0

    private fun settings(change: (ProfileSettings) -> ProfileSettings) =
        _state.update { s -> s.settings?.let { s.copy(settings = change(it)) } ?: s }

    // Read

    /** `/settings`. A failure after a good read keeps what is on screen. */
    suspend fun load() {
        val ticket = ++readTicket
        if (_state.value.settings == null) _state.update { it.copy(phase = ProfileState.Phase.Loading) }
        val fresh = calls.settings()
        if (ticket != readTicket) return
        if (fresh == null) {
            if (_state.value.settings == null) _state.update { it.copy(phase = ProfileState.Phase.Failed(ProfileCopy.LOAD_FAILED)) }
            return
        }
        _state.update { it.copy(settings = fresh, phase = ProfileState.Phase.Ready) }
        // A theme choice still on its way wins over what this read saw.
        if (!savingTheme) adoptTheme(fresh.themePref)
    }

    /** Whether the last read said the person signed in recently. The server judges every save; this only decides
     *  whether the sheet offers «Volver a entrar» up front. */
    fun signedInRecently(now: Long): Boolean = (_state.value.settings?.recentUntilMillis ?: return false) > now

    // Perfil

    suspend fun saveAlias(alias: String): ProfileWrite<ProfileAnswer> {
        val started = session
        val outcome = calls.saveProfile(alias, null)
        if (started != session) return ProfileWrite.Failed
        if (outcome is ProfileWrite.Saved) {
            settings { it.copy(alias = outcome.answer.alias, email = outcome.answer.email) }
            calls.aliasLanded(outcome.answer.alias)
        }
        return outcome
    }

    suspend fun saveEmail(email: String): ProfileWrite<ProfileAnswer> {
        val started = session
        val outcome = calls.saveProfile(null, email)
        if (started != session) return ProfileWrite.Failed
        if (outcome is ProfileWrite.Saved) settings { it.copy(alias = outcome.answer.alias, email = outcome.answer.email) }
        return outcome
    }

    suspend fun changePassword(current: String?, next: String): ProfileWrite<Unit> {
        val started = session
        val outcome = calls.changePassword(current, next)
        if (started != session) return ProfileWrite.Failed
        if (outcome is ProfileWrite.Saved) settings { it.copy(hasPassword = true) }
        return outcome
    }

    suspend fun uploadPhoto(jpeg: ByteArray) {
        if (_state.value.photoBusy) return
        _state.update { it.copy(photoBusy = true, photoLine = null) }
        val started = session
        val outcome = calls.uploadPhoto(jpeg)
        if (started != session) return
        _state.update { it.copy(photoBusy = false) }
        when (outcome) {
            is ProfileWrite.Saved -> {
                settings { it.copy(photoUrl = outcome.answer) }
                calls.photoLanded(outcome.answer)
            }
            is ProfileWrite.Refused -> _state.update { it.copy(photoLine = outcome.line) }
            else -> _state.update { it.copy(photoLine = ProfileCopy.PHOTO_FAILED) }
        }
    }

    /** The photo could not be read or made smaller on the phone: nothing was sent. */
    fun photoUnreadable() {
        _state.update { it.copy(photoLine = ProfileCopy.PHOTO_FAILED) }
    }

    // Eliminar mi cuenta: the screen sends nothing; only the question's «Eliminar» sends the one POST.

    private fun deletion(change: (DeletionState) -> DeletionState) = _state.update { it.copy(deletion = change(it.deletion)) }

    fun askToDelete() {
        val d = _state.value.deletion
        if (d.sending || d.needsReauth) return
        deletion { it.copy(confirming = true) }
    }

    fun cancelDelete() = deletion { it.copy(confirming = false) }

    suspend fun confirmDelete() {
        deletion { it.copy(confirming = false) }
        if (_state.value.deletion.sending) return
        deletion { it.copy(sending = true, line = null, offersRetry = false) }
        val started = session
        val outcome = calls.deleteAccount()
        // Deleted: the app signed out, and reset() already started this screen over.
        if (started != session) return
        deletion { it.copy(sending = false) }
        when (outcome) {
            AccountDeletion.Deleted -> Unit
            AccountDeletion.ReauthRequired -> deletion { it.copy(needsReauth = true) }
            is AccountDeletion.Refused -> deletion { it.copy(line = outcome.line) }
            is AccountDeletion.Unavailable -> deletion { it.copy(line = outcome.line, offersRetry = true) }
            AccountDeletion.Failed -> deletion { it.copy(line = AccountDeletionCopy.NO_ANSWER, offersRetry = true) }
        }
    }

    /** «Volver a entrar» worked: the question comes back, and only its «Eliminar» sends. */
    fun deleteReauthRenewed() {
        deletion { it.copy(needsReauth = false, line = null) }
        askToDelete()
    }

    /** The screen closed: it opens fresh next time. A POST on its way keeps its state until it lands. */
    fun deletionClosed() {
        if (_state.value.deletion.sending) return
        deletion { DeletionState() }
    }

    // Switches

    suspend fun setEmailPref(field: String, on: Boolean) = setPref(field, on, push = false)

    suspend fun setPushPref(field: String, on: Boolean) = setPref(field, on, push = true)

    /** Optimistic, one save at a time per switch, only the changed key sent; back with the block's line on failure. */
    private suspend fun setPref(field: String, on: Boolean, push: Boolean) {
        val current = _state.value
        val settings = current.settings ?: return
        if (field in current.savingPrefs) return
        val before = (if (push) settings.pushPrefs else settings.emailPrefs)[field]
        fun put(value: Boolean?) = settings { s ->
            val map = (if (push) s.pushPrefs else s.emailPrefs).toMutableMap().apply { if (value == null) remove(field) else put(field, value) }
            if (push) s.copy(pushPrefs = map) else s.copy(emailPrefs = map)
        }
        put(on)
        _state.update { s -> s.copy(savingPrefs = s.savingPrefs + field).let { if (push) it.copy(pushLine = null) else it.copy(emailLine = null) } }
        val started = session
        val outcome = if (push) calls.savePushPrefs(mapOf(field to on)) else calls.saveEmailPrefs(mapOf(field to on))
        if (started != session) return
        _state.update { it.copy(savingPrefs = it.savingPrefs - field) }
        when (outcome) {
            // Only this switch: another one still on its way must not be put back by this answer.
            is ProfileWrite.Saved -> outcome.answer[field]?.let { put(it) }
            else -> {
                put(before)
                _state.update { if (push) it.copy(pushLine = ProfileCopy.NOT_SAVED) else it.copy(emailLine = ProfileCopy.NOT_SAVED) }
            }
        }
    }

    // Apariencia

    suspend fun chooseTheme(choice: ThemePref) {
        if (choice == _state.value.theme) return
        // A failure goes back to what the server last confirmed, never to an earlier unconfirmed choice.
        val before = _state.value.settings?.themePref ?: _state.value.theme
        val ticket = ++themeTicket
        adoptTheme(choice)
        _state.update { it.copy(themeLine = null) }
        savingTheme = true
        val outcome = calls.saveTheme(choice)
        if (ticket != themeTicket) return
        savingTheme = false
        if (outcome is ProfileWrite.Saved) {
            adoptTheme(outcome.answer)
            settings { it.copy(themePref = outcome.answer) }
        } else {
            adoptTheme(before)
            _state.update { it.copy(themeLine = ProfileCopy.NOT_SAVED) }
        }
    }

    private fun adoptTheme(value: ThemePref) {
        memory[THEME_KEY] = value.wire
        _state.update { it.copy(theme = value) }
    }

    // Calendario

    /** «Generar un enlace nuevo»: every calendar subscribed with the old link stops updating. */
    suspend fun rotateFeed() {
        if (_state.value.feedBusy) return
        _state.update { it.copy(feedBusy = true, feedLine = null) }
        val started = session
        val outcome = calls.rotateFeed()
        if (started != session) return
        _state.update { it.copy(feedBusy = false) }
        when (outcome) {
            is ProfileWrite.Saved -> {
                settings { it.copy(calendar = outcome.answer) }
                _state.update { it.copy(feedLine = ProfileCopy.FEED_ROTATED) }
            }
            is ProfileWrite.Refused -> _state.update { it.copy(feedLine = outcome.line) }
            else -> _state.update { it.copy(feedLine = ProfileCopy.FEED_ROTATE_FAILED) }
        }
    }

    /** The file waiting for the place the person picks. Held here and not on the screen: the phone's own
     *  «save as» may outlive the activity. In memory only, and gone with the session. */
    private var ics: ByteArray? = null

    /** «Descargar mis servicios (.ics)»: true when there is a file to save ([takeIcs]). */
    suspend fun downloadIcs(): Boolean {
        if (_state.value.icsBusy) return false
        _state.update { it.copy(icsBusy = true, icsLine = null) }
        val started = session
        val file = calls.calendarIcs()
        if (started != session) return false
        val events = file?.decodeToString()?.contains("BEGIN:VEVENT") == true
        ics = file.takeIf { events }
        _state.update {
            it.copy(icsBusy = false, icsLine = if (file == null) ProfileCopy.ICS_FAILED else if (!events) ProfileCopy.ICS_EMPTY else null)
        }
        return events
    }

    /** The downloaded file, once. */
    fun takeIcs(): ByteArray? = ics.also { ics = null }

    /** How writing it where the person chose went. Said only to somebody whose profile is open. */
    fun icsSaved(ok: Boolean) {
        if (_state.value.settings == null) return
        _state.update { it.copy(icsLine = if (ok) ProfileCopy.ICS_SAVED else ProfileCopy.ICS_FAILED) }
    }

    // Dispositivos

    /** «Cerrar sesión ahí» on another device. Removed from the list only once the server says so. */
    suspend fun closeDevice(id: String): Boolean {
        val current = _state.value
        if (current.closingDevice != null) return false
        if (current.settings?.devices?.firstOrNull { it.id == id }?.current != false) return false
        _state.update { it.copy(closingDevice = id, deviceLine = null) }
        val started = session
        val outcome = calls.revokeDevice(id)
        if (started != session) return false
        _state.update { it.copy(closingDevice = null) }
        return when (outcome) {
            is ProfileWrite.Saved -> {
                settings { s -> s.copy(devices = s.devices?.filterNot { it.id == id }) }
                true
            }
            is ProfileWrite.Refused -> {
                _state.update { it.copy(deviceLine = outcome.line) }
                false
            }
            else -> {
                _state.update { it.copy(deviceLine = ProfileCopy.DEVICE_FAILED) }
                false
            }
        }
    }

    // Sign-out

    /** «Cerrar sesión»: nothing of this person stays, and the next one starts from «Dispositivo». */
    fun reset() {
        session++
        readTicket++
        themeTicket++
        savingTheme = false
        ics = null
        memory[THEME_KEY] = null
        _state.value = ProfileState()
    }

    companion object {
        const val THEME_KEY = "profile.themePref"

        fun fixture(state: ProfileState): ProfileStore =
            ProfileStore(Calls.inert, MemoryKeyValueStore()).also { it._state.value = state }
    }
}

// Small readers for the lenient decoding above.
private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
