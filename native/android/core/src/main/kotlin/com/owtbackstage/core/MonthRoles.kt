package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

// «Roles del mes» (the iPhone's MonthRoles.swift; Frank 2026-12-26: «quiero ver los integrantes de voces de cada servicio
// y poder ver al menos un mes completo de forma sencilla»): `GET /api/app/v1/admin/month-roles`, one month's services with
// everyone who serves, unpublished ones included and marked. MonthRolesScreen.kt draws it; what it shows is decided here.

/** One seat that has a name of its own: «Drums», Ramón. */
@Serializable
data class MonthRolesSeat(val seat: String = "", val name: String)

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
) {
    /** What opens an unpublished one: its page in «Servicios sin publicar». */
    val draft: DraftService get() = DraftService(id, kind, date, time, title, leads, bgvs, chorus)

    /** A special is named on its row; a weekend's day already says what it is. */
    val heading: String?
        get() = if (kind == ServiceKind.Sunday || kind == ServiceKind.Saturday) null else listOfNotNull(title, time).joinToString(" · ")
}

@Serializable
data class MonthRolesResponse(val today: String = "", val month: String = "", val services: List<MonthRolesService> = emptyList()) {
    /** «2027 · 7 servicios · 5 sin publicar». */
    val countLine: String
        get() {
            val count = when (services.size) {
                0 -> "Sin servicios"
                1 -> "1 servicio"
                else -> "${services.size} servicios"
            }
            val drafts = services.count { !it.published }
            return listOfNotNull(month.take(4), count, "$drafts sin publicar".takeIf { drafts > 0 }).joinToString(" · ")
        }
}

data class MonthRolesLine(val seat: String?, val name: String)

/** The seats a row's columns show, in order. A phone shows the voices or the band; a wide screen has room for both. */
enum class MonthRolesColumn(val label: String) {
    Lead("Lead"),
    Bgv("BGV"),
    Coro("Coro"),
    Band("Banda"),
    Booth("Cabina");

    /** One line per person; null where this kind of service has no such seat (a Saturday has no Coro). */
    fun lines(service: MonthRolesService): List<MonthRolesLine>? = when (this) {
        Lead -> service.leads.map { MonthRolesLine(null, it) }
        Bgv -> service.bgvs.map { MonthRolesLine(null, it) }
        Coro -> if (service.kind == ServiceKind.Saturday && service.chorus.isEmpty()) null else service.chorus.map { MonthRolesLine(null, it) }
        Band -> service.band.map { MonthRolesLine(it.seat, it.name) }
        Booth -> service.booth.map { MonthRolesLine(it.seat, it.name) }
    }

    /** «Lead: Anel y Luis», for TalkBack. */
    fun spoken(service: MonthRolesService): String? {
        val people = lines(service)?.map { listOfNotNull(it.seat, it.name).joinToString(" ") } ?: return null
        return "$label: " + if (people.isEmpty()) "sin asignar" else joinNames(people)
    }

    companion object {
        val voices = listOf(Lead, Bgv, Coro)
        val players = listOf(Band, Booth)
    }
}

object MonthRolesCopy {
    const val TITLE = "Roles del mes"
    const val ENTRY_SUBTITLE = "Quién canta y quién toca en cada servicio"
    const val UNPUBLISHED = "Sin publicar: solo lo ven los admins"
    const val FORBIDDEN = "Los roles del mes son para los admins."
    const val LOAD_FAILED = "No se pudo cargar."
    const val OPEN_FAILED = "No se pudo abrir ese servicio. Intenta de nuevo."

    fun empty(month: String): String = "No hay servicios en ${CalendarMath.monthName(month).lowercase()}."

    fun spoken(service: MonthRolesService, columns: List<MonthRolesColumn>): String {
        val head = listOfNotNull(
            ServiceDay.longLabel(service.date).capitalizedFirst(),
            service.heading,
            "sin publicar".takeIf { !service.published },
        ).joinToString(", ")
        return (listOf(head) + columns.mapNotNull { it.spoken(service) }).joinToString(". ")
    }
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
