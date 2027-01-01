package com.owtbackstage.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// «Avisos» on Android, as on the iPhone (N-N1, docs/superpowers/specs/2026-12-11-member-notices-design.md D6, D8):
// what a member was pushed, kept for 60 days, and how much of it is unread per ministry. The three doors under
// `/api/app/v1/me/notices` are pinned by `native/contract/notices-bodies.json`. Every word and rule the sheet shows
// lives here, the same as the iPhone's `Notices.swift`.

/** The three ministries an aviso can belong to (the iPhone's `AppMinistry`). */
enum class AppMinistry(val wire: String, val label: String) {
    Worship("worship", "Alabanza"),
    Jovenes("jovenes", "Jóvenes"),
    Kids("kids", "Oasis Kids");

    companion object {
        fun of(wire: String?): AppMinistry? = entries.firstOrNull { it.wire == wire }
    }
}

/** One aviso. Read leniently: a field the phone does not know, or a bad one, never loses the rest of the list. */
data class MemberNotice(
    val id: String,
    val ministry: AppMinistry?,
    val kind: String,
    val title: String,
    val body: String,
    val path: String?,
    val createdAt: String,
    val unread: Boolean,
) {
    companion object {
        /** Null when the aviso lacks what a row needs (id, title, time): that one row is left out. */
        fun from(element: JsonElement): MemberNotice? {
            val o = element as? JsonObject ?: return null
            val id = o.text("id") ?: return null
            val title = o.text("title") ?: return null
            val createdAt = o.text("createdAt") ?: return null
            return MemberNotice(
                id = id,
                ministry = AppMinistry.of(o.text("ministry")),
                kind = o.text("kind").orEmpty(),
                title = title,
                body = o.text("body").orEmpty(),
                path = o.text("path"),
                createdAt = createdAt,
                unread = (o["unread"] as? JsonPrimitive)?.booleanOrNull ?: false,
            )
        }
    }
}

/** Unread avisos per ministry. Zeros are not kept, so two equal counts compare equal. */
class NoticeUnread(counts: Map<AppMinistry, Int> = emptyMap()) {
    val counts: Map<AppMinistry, Int> = counts.filterValues { it > 0 }

    operator fun get(ministry: AppMinistry): Int = counts[ministry] ?: 0

    /** A copy with [ministry] set to [value] (none below zero). */
    fun with(ministry: AppMinistry, value: Int): NoticeUnread = NoticeUnread(counts + (ministry to value))

    val total: Int get() = counts.values.sum()

    override fun equals(other: Any?): Boolean = other is NoticeUnread && other.counts == counts
    override fun hashCode(): Int = counts.hashCode()
    override fun toString(): String = "NoticeUnread($counts)"

    companion object {
        /** `{ "worship": 1, "jovenes": 0, "kids": 0 }`; a ministry missing or unreadable counts 0. */
        fun from(element: JsonElement?): NoticeUnread {
            val o = element as? JsonObject ?: return NoticeUnread()
            return NoticeUnread(AppMinistry.entries.associateWith { (o[it.wire] as? JsonPrimitive)?.intOrNull ?: 0 })
        }
    }
}

/** `GET /api/app/v1/me/notices`: newest first, with the counts. */
data class NoticesList(val items: List<MemberNotice>, val unread: NoticeUnread) {
    companion object {
        /** Null when the answer is not a list at all (a decoding error, as on the iPhone). */
        fun from(element: JsonElement): NoticesList? {
            val o = element as? JsonObject ?: return null
            val items = o["items"] as? JsonArray ?: return null
            return NoticesList(items.mapNotNull { MemberNotice.from(it) }, NoticeUnread.from(o["unread"]))
        }
    }
}

/** `POST /api/app/v1/me/notices/read`: some avisos by id (50 at most), or everything up to a time. */
sealed interface NoticesReadBody {
    data class Ids(val ids: List<String>) : NoticesReadBody
    data class All(val through: String) : NoticesReadBody

    fun encoded(): ByteArray = when (this) {
        is Ids -> buildJsonObject { put("ids", buildJsonArray { ids.take(50).forEach { add(JsonPrimitive(it)) } }) }
        is All -> buildJsonObject {
            put("all", true)
            put("through", through)
        }
    }.toString().encodeToByteArray()
}

sealed interface NoticesListOutcome {
    data class Loaded(val list: NoticesList) : NoticesListOutcome
    data object Failed : NoticesListOutcome
}

/** The server's times: `2026-12-13T17:00:00.000Z`, or with an offset. Null when unreadable. */
fun parseInstant(iso: String?): Instant? {
    if (iso.isNullOrEmpty()) return null
    return runCatching { Instant.parse(iso) }.getOrNull() ?: runCatching { OffsetDateTime.parse(iso).toInstant() }.getOrNull()
}

/**
 * The row's time (D8): «Ahora», «Hace 12 min», «Hace 2 h» for six hours, then by calendar day as «Actividad» does:
 * «Hoy 9:14», «Ayer», «Hace 3 días», «12 nov 2026».
 */
class NoticesClock(private val now: () -> Instant = Instant::now, private val zone: () -> ZoneId = ZoneId::systemDefault) {
    fun label(iso: String): String {
        val date = parseInstant(iso) ?: return ""
        val seconds = ChronoUnit.SECONDS.between(date, now())
        // A server clock a little ahead of the phone's still reads «Ahora».
        if (seconds < 60) return "Ahora"
        if (seconds < 3600) return "Hace ${seconds / 60} min"
        if (seconds < RELATIVE_HOURS * 3600L) return "Hace ${seconds / 3600} h"
        return short(date)
    }

    /** The hour as a row shows it under its day's header, where [label]'s «Ayer» would say the header again: «Hace 2 h», «9:14». */
    fun time(iso: String): String {
        val date = parseInstant(iso) ?: return ""
        if (ChronoUnit.SECONDS.between(date, now()) < RELATIVE_HOURS * 3600L) return label(iso)
        return date.atZone(zone()).format(DateTimeFormatter.ofPattern("H:mm", SPANISH))
    }

    /** The list by calendar day, newest first as the server sends it: «Hoy», «Ayer», «Viernes 12 de diciembre». */
    fun days(items: List<MemberNotice>): List<NoticeDay> {
        val z = zone()
        val today = now().atZone(z).toLocalDate()
        return items.groupBy { notice ->
            val day = parseInstant(notice.createdAt)?.atZone(z)?.toLocalDate()
            when {
                day == null -> NoticesCopy.NO_DATE
                // A server clock a little ahead of the phone's is still today.
                !day.isBefore(today) -> NoticesCopy.TODAY
                day == today.minusDays(1) -> NoticesCopy.YESTERDAY
                // They are kept sixty days, so the weekday says more than a year would.
                else -> DayMath.dayLabel(day.toString())
            }
        }.map { (title, notices) -> NoticeDay(title, notices) }
    }

    private fun short(date: Instant): String {
        val z = zone()
        val then = date.atZone(z)
        val days = ChronoUnit.DAYS.between(then.toLocalDate(), now().atZone(z).toLocalDate())
        return when (days) {
            0L -> "Hoy " + then.format(DateTimeFormatter.ofPattern("H:mm", SPANISH))
            1L -> "Ayer"
            in 2L..6L -> "Hace $days días"
            else -> then.format(DateTimeFormatter.ofPattern("d MMM yyyy", SPANISH)).replace(".", "")
        }
    }

    companion object {
        const val RELATIVE_HOURS = 6
        private val SPANISH: Locale = Locale.forLanguageTag("es-MX")
    }
}

/** One day of the sheet's list. */
data class NoticeDay(val title: String, val items: List<MemberNotice>)

/** What an aviso is about, for its icon. */
enum class NoticeGlyph { Person, Setlist, Proposal, Clock, Calendar, Lesson, Kids, Bell }

/** What it means for the reader: [Attention] is something lost, moved or asked for, and never wears a check. */
enum class NoticeTone { Plain, Good, Attention }

/**
 * An aviso's icon and colour (package «Los momentos», I). The icon follows the kind the server files it under
 * (`app/utils/pushPrefs.ts`); the colour follows what it says, since one kind carries good and bad news.
 */
data class NoticeLook(val glyph: NoticeGlyph, val tone: NoticeTone) {
    companion object {
        fun of(notice: MemberNotice): NoticeLook {
            val tone = when {
                notice.title in ATTENTION || notice.title.startsWith("Cambió") || "Ya no " in notice.title || "Ya no " in notice.body -> NoticeTone.Attention
                notice.title == "Propuesta aprobada" -> NoticeTone.Good
                else -> NoticeTone.Plain
            }
            val glyph = when (notice.kind) {
                "assignments", "jovenesAssigned" -> NoticeGlyph.Person
                "setlist", "jovenesMusic" -> NoticeGlyph.Setlist
                "proposals" -> NoticeGlyph.Proposal
                "reminders", "jovenesReminders" -> NoticeGlyph.Clock
                "jovenesDates" -> NoticeGlyph.Calendar
                "jovenesClasses" -> NoticeGlyph.Lesson
                "kidsAssigned" -> NoticeGlyph.Kids
                else -> NoticeGlyph.Bell
            }
            return NoticeLook(glyph, tone)
        }

        /** The titles the server writes for something that waits on the reader. */
        private val ATTENTION = setOf("Cambios solicitados", "Propuesta reabierta", "Conflicto de disponibilidad", "Un lugar quedó libre")
    }
}

/** Every word of the bell and the sheet. */
object NoticesCopy {
    const val TITLE = "Avisos"
    const val BELL = "Avisos"
    const val MARK_ALL = "Marcar todo como leído"
    const val EMPTY = "No tienes avisos"
    const val LOAD_FAILED = "No se pudieron cargar los avisos"
    const val MARK_FAILED = "No se pudo marcar como leído. Intenta de nuevo."
    const val RETRY = "Intentar de nuevo"
    const val UNREAD_PREFIX = "Sin leer"
    const val TODAY = "Hoy"
    const val YESTERDAY = "Ayer"
    const val NO_DATE = "Sin fecha"

    /** The bell's badge: none at 0, «9+» past 9. */
    fun badge(total: Int): String? = when {
        total <= 0 -> null
        total <= 9 -> "$total"
        else -> "9+"
    }

    /** What TalkBack says after «Avisos». */
    fun bellValue(total: Int): String = when {
        total <= 0 -> "Ninguno sin leer"
        total == 1 -> "1 sin leer"
        else -> "$total sin leer"
    }

    /** On a tablet, beside the list: an aviso to read there is chosen first. */
    const val CHOOSE = "Elige un aviso para leerlo aquí."

    /** The button under an aviso read whole on a tablet, by where its path leads (the iPhone's `NoticesCopy.open`). */
    fun open(path: String?): String = when (NoticeRoute.from(path)) {
        is NoticeRoute.Service, is NoticeRoute.Song -> "Abrir el servicio"
        is NoticeRoute.Proposal -> "Abrir la propuesta"
        is NoticeRoute.JovenesMeeting -> "Abrir la reunión"
        NoticeRoute.Admin, NoticeRoute.AdminAvailability -> "Abrir en Admin"
        // Jóvenes' and Kids' pages are Inicio's on the iPhone (`PushRoute.home`): the same word.
        NoticeRoute.Home, NoticeRoute.Jovenes, NoticeRoute.Kids -> "Abrir"
    }

    /** What TalkBack reads for a row: «Sin leer. Alabanza. Title. Body. Hace 2 h». */
    fun spoken(notice: MemberNotice, time: String): String = listOfNotNull(
        if (notice.unread) UNREAD_PREFIX else null,
        notice.ministry?.label,
        notice.title,
        notice.body.ifEmpty { null },
        time.ifEmpty { null },
    ).joinToString(". ")
}

/**
 * Where an aviso (or, later, a tapped push) leads: the same paths the web uses, read as the iPhone's `PushRoute`. A
 * proposal (`/me/propose/{roleId}`) opens «Proponer setlist» when the caller may still propose there
 * ([proposalService]), else that service's page ([serviceId]), else Inicio.
 */
sealed interface NoticeRoute {
    data object Home : NoticeRoute
    data object Admin : NoticeRoute
    /**
     * `/admin?panel=disponibilidad`: A-M5's «Disponibilidad del equipo» (`AvailabilityController`) on the Admin tab, for
     * someone who has it; anyone else lands on Inicio, as for [Admin].
     */
    data object AdminAvailability : NoticeRoute
    data class Proposal(val roleId: String) : NoticeRoute
    data class Service(val roleId: String) : NoticeRoute
    /**
     * `/?service={roleId}&song={slug}&place={n}`: a song of that service, on its page (a tap on the home screen's «Setlist»).
     * [place] is its row, from 0, for a set that sings a song twice.
     */
    data class Song(val roleId: String, val slug: String, val place: Int?) : NoticeRoute
    /** Jóvenes' page (`/jovenes`, `/jovenes/calendario`). */
    data object Jovenes : NoticeRoute
    /** One Jóvenes meeting (`/jovenes/reunion/{token}`): its page when the reader still sees it, else Jóvenes. */
    data class JovenesMeeting(val token: String) : NoticeRoute
    /** Oasis Kids' page (`/kids`). */
    data object Kids : NoticeRoute

    /** The ministry whose screens open; null: the push or aviso's own ministry decides (Alabanza by default). */
    val ministry: AppMinistry?
        get() = when (this) {
            Jovenes, is JovenesMeeting -> AppMinistry.Jovenes
            Kids -> AppMinistry.Kids
            is Service, is Song, is Proposal, Admin, AdminAvailability -> AppMinistry.Worship
            Home -> null
        }

    /** The service's page when it is among [services]; else Inicio. */
    fun serviceId(services: List<AppService>): String? = when (this) {
        is Service -> roleId.takeIf { id -> services.any { it.id == id } }
        is Song -> roleId.takeIf { id -> services.any { it.id == id } }
        is Proposal -> roleId.takeIf { id -> services.any { it.id == id } }
        else -> null
    }

    /** A proposal's service when it is listed and the caller may propose there (the iPhone's `PushTarget.proposal`). */
    fun proposalService(services: List<AppService>): AppService? =
        (this as? Proposal)?.let { route -> services.firstOrNull { it.id == route.roleId }?.takeIf { it.mayPropose } }

    /**
     * The song's page, as a tap on its row opens it. The set may have changed since the widget was drawn: the row while it
     * still is that song, else the song wherever it stands now; null when it is gone, and the service is what opens.
     */
    fun song(services: List<AppService>): SongSeed? {
        val route = this as? Song ?: return null
        val songs = services.firstOrNull { it.id == route.roleId }?.songs ?: return null
        val row = route.place?.takeIf { songs.getOrNull(it)?.slug == route.slug } ?: songs.indexOfFirst { it.slug == route.slug }
        return songs.getOrNull(row)?.let { SongSeed.of(it, songs, row) }
    }

    companion object {
        fun from(path: String?): NoticeRoute {
            if (path.isNullOrEmpty()) return Home
            val uri = runCatching { java.net.URI(path) }.getOrNull() ?: return Home
            val segments = uri.path.orEmpty().split("/").filter { it.isNotEmpty() }
            val query = uri.rawQuery.orEmpty().split("&").mapNotNull { pair ->
                val parts = pair.split("=", limit = 2)
                if (parts.size != 2 || parts[1].isEmpty()) null else parts[0] to java.net.URLDecoder.decode(parts[1], Charsets.UTF_8)
            }.toMap()
            return when {
                segments == listOf("admin") -> if (query["panel"] == "disponibilidad") AdminAvailability else Admin
                segments.size == 3 && segments[0] == "me" && segments[1] == "propose" -> Proposal(segments[2])
                segments.isEmpty() && query["service"] != null && query["song"] != null ->
                    Song(query.getValue("service"), query.getValue("song"), query["place"]?.toIntOrNull())
                segments.isEmpty() && query["service"] != null -> Service(query.getValue("service"))
                segments.size == 3 && segments[0] == "jovenes" && segments[1] == "reunion" -> JovenesMeeting(segments[2])
                segments.firstOrNull() == "jovenes" -> Jovenes
                segments.firstOrNull() == "kids" -> Kids
                else -> Home
            }
        }
    }
}

/**
 * What a tapped push carries to the app: where it opens, and what it is about: its category and its title, both in the
 * push's `data`, which is all the system's own notification hands over.
 */
data class PushOpen(val path: String, val kind: String? = null, val title: String? = null)

/** The part of a service's page a push or an aviso is about: the page opens there and outlines it once. */
enum class ServicePart {
    /** The date, the time or the name. */
    Head,
    /** The pastor's message and the team's. */
    Messages,
    Setlist,
    /** What the reviewer asked for, on the proposal's own page. */
    Review,
    ;

    companion object {
        /**
         * Null when it does not say: the page then opens from its top. The kind (`pushPrefs.ts`) is enough for the setlist.
         * «assignments» holds the day's changes and the messages alike, so there the title decides (`serviceMutationSideEffects.ts`, `serviceThreadNotify.ts`).
         */
        fun of(kind: String?, title: String?): ServicePart? = when {
            kind == "setlist" -> Setlist
            title == "Cambios solicitados" || title == "Propuesta reabierta" -> Review
            title == "Cambió tu servicio" -> Head
            title == "Mensaje del pastor" || title == "Mensaje para el equipo" -> Messages
            else -> null
        }
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
