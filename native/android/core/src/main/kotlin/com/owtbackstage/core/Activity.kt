package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// «Actividad» (ADR-0091 N-A1; spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`), as the iPhone's
// API/Activity.swift plus the logic of Views/ActivityViews.swift: who has come in, and when. The read is
// `GET /api/app/v1/admin/activity` (D2, D4): names, times and the stored provider, keyed by digests (no member id,
// email, grant id or event id). Every word and rule the screen shows lives here (D5): the status, the counts and
// «Hoy/Ayer» by CALENDAR day in the device's time zone (the viewer's clock, as the web's: these are instants, not
// service dates). MA1 adds «Actividad detallada», MA2 the person's «Avisos»; every new field is optional, so an older
// server's body still reads.

// MARK: The wire

@Serializable
data class ActivityEvent(
    val key: String,
    val at: String,
    /** The stored provider (`google`, `credentials`, `azure`, `google-native`, …). */
    val via: String = "",
) {
    val id: String get() = key
}

@Serializable
data class ActivityPerson(
    val key: String,
    /** The alias when there is one, else the full name. */
    val name: String,
    /** The full name, only when [name] is an alias. */
    val fullName: String? = null,
    val photoUrl: String? = null,
    val lastSeen: String? = null,
    val lastLogin: String? = null,
    val lastAppUse: String? = null,
    val lastActive: String? = null,
    val loginCount: Int = 0,
    val events: List<ActivityEvent> = emptyList(),
    // «Actividad detallada» (MA1 D5): null = the server did not send it.
    /** Days with any use in the last 30 CDMX days, today included: on the web, on the phone, and either. */
    val webDays30: Int? = null,
    val appDays30: Int? = null,
    val activeDays30: Int? = null,
    /** When the server started counting for this person (null with no record yet). */
    val countingSince: String? = null,
    /** The newest change of their own availability (null: none since [countingSince]). */
    val availabilityChangedAt: String? = null,
    /** «Movimientos», newest first, the Spanish line already built on the server. */
    val history: List<ActivityHistoryItem>? = null,
    /** MA2 D3: the person's Alabanza avisos. Absent outside Alabanza and from an older server; null when unread. */
    val notices: ActivityNotices? = null,
    /** True when «Movimientos» lacks the avisos lines (the avisos read failed). */
    val historyMissesNotices: Boolean? = null,
) {
    val id: String get() = key

    /** The «Avisos» section to draw: none, the failure, no app, or the counts and items. */
    val noticesState: ActivityNoticesState
        get() {
            notices?.let { return if (it.app) ActivityNoticesState.Shown(it) else ActivityNoticesState.NoApp }
            return if (historyMissesNotices == true) ActivityNoticesState.Failed else ActivityNoticesState.Hidden
        }

    /** The row opens only when there is something to show (the web's `hasDetail`, D5b). */
    val hasDetail: Boolean
        get() = loginCount > 0 || lastSeen != null || lastAppUse != null || !history.isNullOrEmpty() ||
            availabilityChangedAt != null || (activeDays30 ?: 0) > 0 || noticesState.hasDetail

    /** The detail shows the days line only for a server that sends them. */
    val hasDays: Boolean get() = activeDays30 != null
}

/** A person's avisos (MA2 D3): `{ app: false }`, or the counts over the last 60 days and the newest 20 items. */
@Serializable
data class ActivityNotices(
    val app: Boolean = false,
    val total: Int? = null,
    val read: Int? = null,
    val byKind: List<ActivityNoticeKind>? = null,
    val items: List<ActivityNoticeItem>? = null,
)

@Serializable
data class ActivityNoticeKind(val kind: String, val total: Int = 0, val read: Int = 0)

@Serializable
data class ActivityNoticeItem(
    /** A digest of the aviso's id, never the stored id. */
    val id: String,
    val kind: String = "",
    val title: String = "",
    val body: String = "",
    val createdAt: String = "",
    val read: Boolean = false,
    val readAt: String? = null,
    /** `tap` (opened one by one), `mark` («Marcar todo como leído»: read by then), or null. */
    val readBy: String? = null,
)

sealed interface ActivityNoticesState {
    data object Hidden : ActivityNoticesState
    data object Failed : ActivityNoticesState
    data object NoApp : ActivityNoticesState
    data class Shown(val notices: ActivityNotices) : ActivityNoticesState

    val hasDetail: Boolean
        get() = when (this) {
            Hidden -> false
            Failed, NoApp -> true
            is Shown -> (notices.total ?: 0) > 0
        }
}

/**
 * One «Movimientos» line (MA1 D5). [kind] is a string on the wire (`login`, `service`, `availability`, `message`,
 * `proposal`, `notice`), so a kind this build does not know never fails the whole read; the screen picks the icon.
 */
@Serializable
data class ActivityHistoryItem(val id: String, val kind: String = "", val at: String = "", val text: String = "")

@Serializable
data class ActivityRead(val people: List<ActivityPerson>)

sealed interface ActivityLoad {
    data class Loaded(val read: ActivityRead) : ActivityLoad
    data object Forbidden : ActivityLoad
    /** 503, offline, or an answer the app cannot read: never «Sin actividad» for everyone. */
    data object Failed : ActivityLoad

    companion object {
        fun from(status: Int, body: ByteArray): ActivityLoad = when (status) {
            200 -> runCatching { BackstageJson.decodeFromString(ActivityRead.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            else -> Failed
        }
    }
}

// MARK: The rules (D5)

enum class ActivityStatus { Active, Recent, Inactive, Never }

enum class ActivityScope { All, Active, Inactive }

/** Calendar days and labels against one clock ([now], [zone]: the device's), so a test pins both. */
data class ActivityClock(val now: Instant = Instant.now(), val zone: ZoneId = ZoneId.systemDefault()) {
    /** Whole calendar days from the instant's day to today's (0 = today, 1 = yesterday). Null when absent or unreadable. */
    fun daysAgo(iso: String?): Int? {
        val date = parse(iso) ?: return null
        val then = date.atZone(zone).toLocalDate()
        val today = now.atZone(zone).toLocalDate()
        return ChronoUnit.DAYS.between(then, today).toInt()
    }

    fun status(person: ActivityPerson): ActivityStatus {
        val days = daysAgo(person.lastActive) ?: return ActivityStatus.Never
        return when {
            days <= 7 -> ActivityStatus.Active
            days <= 30 -> ActivityStatus.Recent
            else -> ActivityStatus.Inactive
        }
    }

    private fun format(pattern: String, instant: Instant): String =
        DateTimeFormatter.ofPattern(pattern, SPANISH).withZone(zone).format(instant).replace(".", "")

    /** The row's line: «Hoy 9:14», «Ayer», «Hace 3 días», then «12 nov 2026». */
    fun short(iso: String): String {
        val date = parse(iso) ?: return iso
        val days = daysAgo(iso) ?: return iso
        return when (days) {
            0 -> "Hoy ${format("H:mm", date)}"
            1 -> "Ayer"
            in 2..6 -> "Hace $days días"
            else -> format("d MMM yyyy", date)
        }
    }

    /** A detail field or an access: «12 nov 2026, 09:14». */
    fun long(iso: String?): String {
        val date = parse(iso) ?: return "—"
        return format("d MMM yyyy, HH:mm", date)
    }

    /** A day alone, for «desde el 13 dic». Null when absent or unreadable. */
    fun day(iso: String?): String? = parse(iso)?.let { format("d MMM", it) }

    /** The counts started inside the 30-day window, so they are not yet a month's (MA1 D5): «desde …» beside them. */
    fun countingIsRecent(person: ActivityPerson): Boolean {
        val days = daysAgo(person.countingSince) ?: return false
        return days < ActivityCopy.DAY_WINDOW
    }

    companion object {
        private val SPANISH: Locale = Locale.forLanguageTag("es-MX")
        private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
        private val NOTICE_STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM, HH:mm", SPANISH).withZone(CDMX)

        fun parse(iso: String?): Instant? {
            if (iso.isNullOrEmpty()) return null
            return runCatching { Instant.parse(iso) }.getOrNull()
                ?: runCatching { OffsetDateTime.parse(iso).toInstant() }.getOrNull()
        }

        /** An aviso's time, «14 dic, 10:02», always in Mexico City (MA2 D5, as the web's), whatever the phone's zone. */
        fun noticeStamp(iso: String?): String? = parse(iso)?.let { NOTICE_STAMP.format(it).replace(".", "") }
    }
}

/** The lede's counts and the filter (the web's, by calendar day). */
data class ActivitySummary(val total: Int, val week: Int, val month: Int, val never: Int) {
    /** Everyone not seen in 30 days, the never-seen included. */
    val inactive: Int get() = total - month

    fun count(scope: ActivityScope): Int = when (scope) {
        ActivityScope.All -> total
        ActivityScope.Active -> week
        ActivityScope.Inactive -> inactive
    }

    companion object {
        fun of(people: List<ActivityPerson>, clock: ActivityClock): ActivitySummary = ActivitySummary(
            total = people.size,
            week = people.count { (clock.daysAgo(it.lastActive) ?: Int.MAX_VALUE) <= 7 },
            month = people.count { (clock.daysAgo(it.lastActive) ?: Int.MAX_VALUE) <= 30 },
            never = people.count { clock.daysAgo(it.lastActive) == null },
        )

        fun filter(people: List<ActivityPerson>, scope: ActivityScope, clock: ActivityClock): List<ActivityPerson> = when (scope) {
            ActivityScope.All -> people
            ActivityScope.Active -> people.filter { (clock.daysAgo(it.lastActive) ?: Int.MAX_VALUE) <= 7 }
            ActivityScope.Inactive -> people.filter { (clock.daysAgo(it.lastActive) ?: Int.MAX_VALUE) > 30 }
        }
    }
}

// MARK: The words

object ActivityCopy {
    const val TITLE = "Actividad"
    const val ENTRY_SUBTITLE = "Quién ha entrado y cuándo"
    const val NEVER_IN = "Nunca ha entrado"
    const val LAST_SEEN = "Última visita en la web"
    const val LAST_LOGIN = "Último inicio de sesión"
    const val LAST_APP_USE = "Último uso de la app"
    const val FAILED = "No se pudo cargar la actividad."
    const val RETRY = "Intentar de nuevo"
    const val FORBIDDEN = "La actividad es para los admins."
    const val EMPTY = "Nadie en este filtro."
    const val RULE = "Activo = entró en los últimos 7 días; reciente, en los últimos 30."
    /** The history an open row lists before «Ver los N». */
    const val PREVIEW = 4
    /** The server's cap on the history it sends. */
    const val CAP = 20

    fun lede(s: ActivitySummary): String =
        "${s.week} ${if (s.week == 1) "activo" else "activos"} esta semana · ${s.month} este mes · ${s.never} sin entrar"

    fun of(total: Int): String = "De $total ${if (total == 1) "persona" else "personas"} con acceso. $RULE"

    fun accesses(n: Int): String = if (n == 1) "1 acceso" else "$n accesos"

    /** The filter's word; its count is [ActivitySummary.count], drawn beside it. */
    fun scope(scope: ActivityScope): String = when (scope) {
        ActivityScope.All -> "Todos"
        ActivityScope.Active -> "Activos"
        ActivityScope.Inactive -> "Inactivos"
    }

    fun status(status: ActivityStatus): String = when (status) {
        ActivityStatus.Active -> "Activo"
        ActivityStatus.Recent -> "Reciente"
        ActivityStatus.Inactive -> "Inactivo"
        ActivityStatus.Never -> "Sin actividad"
    }

    fun via(provider: String): String = when (provider) {
        "google" -> "Google"
        "credentials" -> "Email"
        "azure" -> "Microsoft"
        "google-native" -> "Google (app anterior)"
        else -> provider
    }

    const val HISTORY_TITLE = "Historial de accesos"

    // «Actividad detallada» (MA1 D5, D7)
    /** The window the server counts days over, today included. */
    const val DAY_WINDOW = 30
    const val MOVES_TITLE = "Movimientos"
    /** The «Movimientos» an open sheet lists before «Ver todos». */
    const val MOVES_PREVIEW = 5
    const val MOVES_SHOW_ALL = "Ver todos"

    /** «Días activos (últimos 30): 12 · Web 9 · iPhone 5» (the iPhone's words: the server counts the app as «iPhone»). */
    fun days(active: Int, web: Int, app: Int): String = "Días activos (últimos $DAY_WINDOW): $active · Web $web · iPhone $app"

    /** No record yet (`countingSince` absent): zeros would read as «never came» (MA1 D5). */
    const val DAYS_NOT_YET = "Días activos: sin registro todavía"

    /** «desde el 13 dic». */
    fun countingSince(day: String): String = "desde el $day"

    /** «Disponibilidad actualizada: Hoy 2:30», else «Sin cambios desde el 13 dic», else null (nothing known). */
    fun availability(person: ActivityPerson, clock: ActivityClock): String? {
        val changed = person.availabilityChangedAt
        if (changed != null && ActivityClock.parse(changed) != null) return "Disponibilidad actualizada: ${clock.short(changed)}"
        clock.day(person.countingSince)?.let { return "Sin cambios desde el $it" }
        return null
    }

    fun history(n: Int): String = "$HISTORY_TITLE · $n"

    // «Avisos» (MA2 D5, D6): the web's words (`app/utils/activityNoticeCopy.ts`).
    const val NOTICES_TITLE = "Avisos"
    const val NOTICES_PREVIEW = 5
    const val NOTICES_FAILED = "No se pudieron leer los avisos."
    const val HISTORY_MISSES_NOTICES = "El historial no incluye las lecturas de avisos."
    const val NOTICES_NO_APP = "No usa la app. Los avisos solo se leen en el iPhone."

    fun noticeKind(kind: String): String = when (kind) {
        "assignments" -> "Asignaciones"
        "setlist" -> "Setlist"
        "proposals" -> "Propuestas"
        "reminders" -> "Recordatorios"
        else -> kind
    }

    /** «N de M leídos (últimos 60 días)». */
    fun noticeCount(read: Int, total: Int): String = "$read de $total ${if (total == 1) "leído" else "leídos"} (últimos 60 días)"

    /** «Setlist 2 de 5 · Recordatorios 1 de 1». */
    fun noticeKinds(kinds: List<ActivityNoticeKind>): String = kinds.joinToString(" · ") { "${noticeKind(it.kind)} ${it.read} de ${it.total}" }

    fun noticeArrived(item: ActivityNoticeItem): String = "Llegó el ${ActivityClock.noticeStamp(item.createdAt) ?: "—"}"

    /** «Leído el …» (a tap), «Marcado como leído el …» (a mark), «Leído (sin hora)», «Sin leer». */
    fun noticeRead(item: ActivityNoticeItem): String {
        if (!item.read) return "Sin leer"
        ActivityClock.noticeStamp(item.readAt)?.let { at ->
            if (item.readBy == "tap") return "Leído el $at"
            if (item.readBy == "mark") return "Marcado como leído el $at"
        }
        return "Leído (sin hora)"
    }

    /** «Ver los 12», or «Ver los últimos 20» when the server's cap is under the count. */
    fun showAll(shown: Int, total: Int): String = if (shown < total) "Ver los últimos $shown" else "Ver los $shown"
}

// MARK: The state (Views/ActivityViews.swift)

/**
 * «Actividad»: one per visit. One read (and pull to refresh); a failure after a list was shown keeps it with the
 * banner, never «Sin actividad» for everyone (D5). The clock is taken again with each read that lands.
 */
class ActivityController(private val calls: Calls, private val clock: () -> ActivityClock = { ActivityClock() }) {
    class Calls(val read: suspend () -> ActivityLoad) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(read = { adminGuarded(app, ActivityLoad.Failed) { api.activity() } })
        }
    }

    /** The open person's sheet and how much of each list it shows. */
    data class Detail(val key: String, val allAccesses: Boolean = false, val allMoves: Boolean = false, val allNotices: Boolean = false)

    data class State(
        /** Null while the first read is in flight. */
        val load: ActivityLoad? = null,
        val scope: ActivityScope = ActivityScope.All,
        val clock: ActivityClock = ActivityClock(),
        val detail: Detail? = null,
        /** A refresh that failed over a list already shown: the list stays, with this line. */
        val banner: String? = null,
        val refreshes: Int = 0,
    ) {
        val read: ActivityRead? get() = (load as? ActivityLoad.Loaded)?.read
        val summary: ActivitySummary? get() = read?.let { ActivitySummary.of(it.people, clock) }
        val shown: List<ActivityPerson> get() = read?.let { ActivitySummary.filter(it.people, scope, clock) }.orEmpty()
        val opened: ActivityPerson? get() = detail?.let { d -> read?.people?.firstOrNull { it.key == d.key } }

        /** The accesses the open sheet lists: 4, then all. */
        fun events(person: ActivityPerson): List<ActivityEvent> =
            if (detail?.allAccesses == true) person.events else person.events.take(ActivityCopy.PREVIEW)

        fun moves(person: ActivityPerson): List<ActivityHistoryItem> =
            person.history.orEmpty().let { if (detail?.allMoves == true) it else it.take(ActivityCopy.MOVES_PREVIEW) }

        fun notices(person: ActivityPerson): List<ActivityNoticeItem> =
            ((person.noticesState as? ActivityNoticesState.Shown)?.notices?.items.orEmpty())
                .let { if (detail?.allNotices == true) it else it.take(ActivityCopy.NOTICES_PREVIEW) }
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** One read. True when it landed. */
    suspend fun reload(): Boolean {
        val answer = calls.read()
        if (answer is ActivityLoad.Loaded) {
            _state.update { it.copy(load = answer, clock = clock(), banner = null) }
            return true
        }
        if (_state.value.read != null) {
            _state.update { it.copy(banner = ActivityCopy.FAILED) }
            return false
        }
        _state.update { it.copy(load = answer) }
        return false
    }

    suspend fun refresh() {
        if (reload()) _state.update { it.copy(refreshes = it.refreshes + 1) }
    }

    fun setScope(scope: ActivityScope) = _state.update { it.copy(scope = scope) }

    /** A row opens only when it has something to show. */
    fun open(person: ActivityPerson) {
        if (person.hasDetail) _state.update { it.copy(detail = Detail(person.key)) }
    }

    fun close() = _state.update { it.copy(detail = null) }
    fun showAllAccesses() = _state.update { s -> s.copy(detail = s.detail?.copy(allAccesses = true)) }
    fun showAllMoves() = _state.update { s -> s.copy(detail = s.detail?.copy(allMoves = true)) }
    fun showAllNotices() = _state.update { s -> s.copy(detail = s.detail?.copy(allNotices = true)) }
    fun consumeBanner() = _state.update { it.copy(banner = null) }
}
