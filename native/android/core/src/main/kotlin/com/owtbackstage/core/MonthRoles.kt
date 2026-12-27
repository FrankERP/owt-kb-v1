package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

// «Roles del mes» (the iPhone's MonthRoles.swift; Frank 2026-12-26: «quiero ver los integrantes de voces de cada servicio
// y poder ver al menos un mes completo de forma sencilla»): `GET /api/app/v1/admin/month-roles`, one month's services with
// everyone who serves, unpublished ones included and marked. MonthRolesScreen.kt draws it; what it shows is decided here.

/** Somebody on a card: the name, and what the server knows of them for that day. */
@Serializable
data class MonthRolesPerson(
    val name: String,
    /** The admin holding the phone. */
    val mine: Boolean = false,
    /** Marked that day as one they cannot serve; never said of a day already past. */
    val away: Boolean = false,
) {
    /** «Kenia (tú)», «Bruno (marcó que no puede)», for TalkBack. */
    val spoken: String get() = name + (if (mine) " (tú)" else "") + (if (away) " (marcó que no puede)" else "")
}

/** One seat that has a name of its own: «Drums», Ramón. */
@Serializable
data class MonthRolesSeat(val seat: String = "", val name: String, val mine: Boolean = false, val away: Boolean = false) {
    val person: MonthRolesPerson get() = MonthRolesPerson(name, mine, away)
}

/**
 * Who sings, with their marks. A server before 2026-12-27 does not send it: the names alone are in `leads`, `bgvs` and
 * `chorus`, which it still does.
 */
@Serializable
data class MonthRolesVoices(
    val lead: List<MonthRolesPerson> = emptyList(),
    val bgv: List<MonthRolesPerson> = emptyList(),
    val coro: List<MonthRolesPerson> = emptyList(),
)

@Serializable
data class MonthRolesService(
    val id: String,
    /** A kind this build does not know reads as [ServiceKind.Unknown], never as a failed month. */
    val kind: ServiceKind = ServiceKind.Unknown,
    /** `YYYY-MM-DD`, a calendar day: never turned into an instant. */
    val date: String,
    /** A special's start time (`HH:mm`), display only; null for a weekend service. */
    val time: String? = null,
    val title: String,
    val published: Boolean = false,
    val leads: List<String> = emptyList(),
    val bgvs: List<String> = emptyList(),
    val chorus: List<String> = emptyList(),
    val band: List<MonthRolesSeat> = emptyList(),
    val booth: List<MonthRolesSeat> = emptyList(),
    val voices: MonthRolesVoices? = null,
) {
    /** What opens an unpublished one: its page in «Servicios sin publicar». */
    val draft: DraftService get() = DraftService(id, kind, date, time, title, leads, bgvs, chorus)

    /** A special is named on its card; a weekend's day already says what it is. */
    val heading: String?
        get() = if (kind == ServiceKind.Sunday || kind == ServiceKind.Saturday) null else listOfNotNull(title, time).joinToString(" · ")

    /** Líderes, BGVs and Coro; a Saturday has no Coro, so nobody is missing there. */
    val singers: List<MonthRolesPlace>
        get() {
            fun plain(names: List<String>) = names.map { MonthRolesPerson(it) }
            val coro = voices?.coro ?: plain(chorus)
            return listOfNotNull(
                MonthRolesPlace(MonthRolesPlace.Kind.Lead, "Líderes", voices?.lead ?: plain(leads)),
                MonthRolesPlace(MonthRolesPlace.Kind.Bgv, "BGVs", voices?.bgv ?: plain(bgvs)),
                MonthRolesPlace(MonthRolesPlace.Kind.Coro, "Coro", coro).takeIf { kind != ServiceKind.Saturday || coro.isNotEmpty() },
            )
        }

    /**
     * The five of the band, then a seat the band does not always have (a «Sax») and the booth, only once somebody is in
     * them. Nobody at all in the band is one thing missing, not five.
     */
    val players: List<MonthRolesPlace>
        get() {
            fun place(label: String, seats: List<MonthRolesSeat>) = MonthRolesPlace(MonthRolesPlace.Kind.Band, label, seats.map { it.person })
            val known = BAND.map { (seat, label) -> place(label, band.filter { it.seat == seat }) }
            val others = (band + booth).filter { it.seat !in BAND }.groupBy { it.seat }.map { (seat, people) -> place(seat, people) }
            return (if (known.all { it.people.isEmpty() }) listOf(place("Banda", emptyList())) else known) + others
        }

    val someoneAway: Boolean get() = (singers + players).any { place -> place.people.any { it.away } }

    /** The whole card in one breath: «Domingo 3 de enero, sin publicar. Líderes: Anel y Luis. …». */
    val spoken: String
        get() {
            val head = listOfNotNull(ServiceDay.longLabel(date).capitalizedFirst(), heading, "sin publicar".takeIf { !published })
            return (listOf(head.joinToString(", ")) + (singers + players).map { it.spoken }).joinToString(". ")
        }

    private companion object {
        /** The band every service is read against, in the order it is said, so whoever is missing shows. */
        val BAND = linkedMapOf("Drums" to "Batería", "Bass" to "Bajo", "EG" to "Eléctrica", "AG" to "Acústica", "Keys" to "Teclas")
    }
}

/** One place on a card and who is in it; nobody is somebody missing («Falta»). */
data class MonthRolesPlace(val kind: Kind, val label: String, val people: List<MonthRolesPerson>) {
    /** Whose colour its names take: the band and the booth have none. */
    enum class Kind { Lead, Bgv, Coro, Band }

    /** «Líderes: Anel y Luis», «Acústica: falta», for TalkBack. */
    val spoken: String get() = "$label: " + if (people.isEmpty()) "falta" else joinNames(people.map { it.spoken })
}

@Serializable
data class MonthRolesResponse(val today: String = "", val month: String = "", val services: List<MonthRolesService> = emptyList()) {
    private val drafts: Int get() = services.count { !it.published }

    /** Some of the month is published and some is not, so each unpublished card says so; otherwise the count line does. */
    val mixed: Boolean get() = drafts in 1 until services.size

    /** «2027 · 7 servicios · 5 sin publicar», «2027 · 7 servicios · todos sin publicar». */
    val countLine: String
        get() {
            val count = when (services.size) {
                0 -> "Sin servicios"
                1 -> "1 servicio"
                else -> "${services.size} servicios"
            }
            val unpublished = when {
                drafts == 0 -> null
                services.size == 1 -> "sin publicar"
                mixed -> "$drafts sin publicar"
                else -> "todos sin publicar"
            }
            return listOfNotNull(month.take(4), count, unpublished).joinToString(" · ")
        }
}

object MonthRolesCopy {
    const val TITLE = "Roles del mes"
    const val ENTRY_SUBTITLE = "Quién canta y quién toca en cada servicio"
    const val UNPUBLISHED = "Sin publicar: solo lo ven los admins"
    const val AWAY = "Marcó que no puede ese día"
    const val MISSING = "Falta"
    const val FORBIDDEN = "Los roles del mes son para los admins."
    const val LOAD_FAILED = "No se pudo cargar."
    const val OPEN_FAILED = "No se pudo abrir ese servicio. Intenta de nuevo."

    fun empty(month: String): String = "No hay servicios en ${CalendarMath.monthName(month).lowercase()}."
}

/** The month on screen. A month already read shows at once and is read again behind; only the newest read lands. */
class MonthRolesStore(start: String, private val calls: Calls) {
    class Calls(
        val month: suspend (String) -> AdminRead<MonthRolesResponse>,
        /** That month's published services, whole: what a published one's page needs. */
        val services: suspend (String) -> AdminRead<ServicesResponse>,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                month = { adminRead(app) { api.monthRoles(it) } },
                services = { adminRead(app) { api.servicesForMonth(it) } },
            )
        }
    }

    data class State(
        val month: String,
        /** null until this month's first read lands. */
        val load: AdminRead<MonthRolesResponse>? = null,
        /** A read failed over a month already on screen, or a service could not be opened. */
        val banner: String? = null,
        /** The published service on its way to its page. */
        val opening: String? = null,
    )

    private val _state = MutableStateFlow(State(start))
    val state: StateFlow<State> = _state.asStateFlow()
    private var cache = mapOf<String, MonthRolesResponse>()
    private var reads = 0

    suspend fun show(month: String) {
        if (month != _state.value.month) _state.value = State(month, cache[month]?.let { AdminRead.Loaded(it) })
        load()
    }

    /** One read of the month on screen. True when it landed. */
    suspend fun load(): Boolean {
        val read = ++reads
        val month = _state.value.month
        val answer = calls.month(month)
        if (read != reads) return false
        val current = _state.value
        when (answer) {
            is AdminRead.Loaded -> {
                cache = cache + (month to answer.value)
                _state.value = current.copy(load = answer, banner = null)
                return true
            }
            is AdminRead.Failed -> _state.value =
                if (current.load is AdminRead.Loaded) current.copy(banner = answer.message.ifEmpty { null }) else current.copy(load = answer)
            // An admin no more: the drafts leave the screen, and the memory.
            AdminRead.Forbidden, AdminRead.Missing -> {
                cache = emptyMap()
                _state.value = current.copy(load = answer)
            }
        }
        return false
    }

    /** A published service, whole, for its page; null when it could not be read, or while another one opens. */
    suspend fun open(service: MonthRolesService): AppService? {
        if (_state.value.opening != null) return null
        val month = _state.value.month
        _state.value = _state.value.copy(opening = service.id, banner = null)
        val answer = try {
            calls.services(month)
        } finally {
            _state.value = _state.value.copy(opening = null)
        }
        if (_state.value.month != month) return null
        val found = (answer as? AdminRead.Loaded)?.value?.services?.firstOrNull { it.id == service.id }
        if (found == null) _state.value = _state.value.copy(banner = MonthRolesCopy.OPEN_FAILED)
        return found
    }

    companion object {
        /** Where it opens: the month being prepared (the first unpublished service's), or today's. */
        fun start(drafts: List<DraftService>?, today: String): String = (drafts?.minOfOrNull { it.date } ?: today).take(7)
    }
}
