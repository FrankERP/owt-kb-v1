package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import kotlin.math.roundToInt

// «Resumen del año» for admins (2026-12-15), as the iPhone's API/YearSummary.swift plus the logic of
// Views/YearSummaryViews.swift: the team's year, read from `GET /api/app/v1/admin/year-summary`. The server builds every
// count and every sentence (`app/utils/appYearSummaryDoor.ts`), so the phone holds no second copy of the year's rules;
// songs and people come as digests, never ids. The contract is `native/contract/year-summary-bodies.json`. Read only.
// Each member's own year stays hidden (Frank, 2026-12-15): no «Ver a cada persona».

@Serializable
data class YearSong(val key: String, val title: String, val coverUrl: String? = null, val count: Int = 0) {
    val id: String get() = key
}

@Serializable
data class YearPerson(val key: String, val name: String, val photoUrl: String? = null, val count: Int = 0) {
    val id: String get() = key
}

@Serializable
data class YearSeatGroup(
    /** `lead`, `voices`, `instruments` or `foh` on the wire; a seat this build does not know still draws. */
    val seat: String,
    val label: String,
    val people: List<YearPerson> = emptyList(),
) {
    val id: String get() = seat
}

@Serializable
data class YearAvisos(val total: Int = 0, val read: Int = 0)

@Serializable
data class YearAppUse(
    val members: Int = 0,
    val activeThisMonth: Int = 0,
    val avisos: YearAvisos? = null,
    val medianReadWords: String? = null,
)

@Serializable
data class YearSummary(
    val year: Int,
    val services: Int,
    val distinctSongs: Int,
    val peopleServed: Int,
    val breakdown: String? = null,
    val countingNote: String? = null,
    val songs: List<YearSong> = emptyList(),
    val seats: List<YearSeatGroup> = emptyList(),
    val servicesByMonth: List<Int> = emptyList(),
    /** Null when the activity read failed: the year still shows. */
    val app: YearAppUse? = null,
) {
    /** The widest seat's people, at least 1: the bars' scale. */
    val mostInASeat: Int get() = maxOf(seats.maxOfOrNull { it.people.size } ?: 0, 1)
}

sealed interface YearSummaryLoad {
    data class Loaded(val summary: YearSummary) : YearSummaryLoad
    /** 403: not an admin of Alabanza. */
    data object Forbidden : YearSummaryLoad
    /** 404: the summary is not open to this account yet (the `yearInReviewTeam` rollout). */
    data object NotOpen : YearSummaryLoad
    /** 503, offline, or an answer the app cannot read. */
    data object Failed : YearSummaryLoad

    companion object {
        fun from(status: Int, body: ByteArray): YearSummaryLoad = when (status) {
            200 -> runCatching { BackstageJson.decodeFromString(YearSummary.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            404 -> NotOpen
            else -> Failed
        }
    }
}

object YearSummaryCopy {
    const val TITLE = "Resumen del año"
    const val ENTRY_SUBTITLE = "Servicios, canciones y quién sirvió"
    const val FORBIDDEN = "El resumen del año es para los admins de Alabanza."
    const val NOT_OPEN = "El resumen del año todavía no está abierto para tu cuenta."
    const val FAILED = "No se pudo leer el resumen. Revisa tu conexión."
    const val RETRY = "Reintentar"
    const val APP_FAILED = "No se pudo leer la actividad de la app. Desliza hacia abajo en un momento."
    const val APP_SINCE = "Desde diciembre, cuando la app empezó a guardar esto."
    const val SEATS_NOTE = "Personas distintas por lugar. Toca uno para ver a cada quien con sus servicios."
    const val SONGS_TITLE = "Las más cantadas"
    const val SEATS_TITLE = "Quién sirvió y dónde"
    const val MONTHS_TITLE = "Servicios por mes"
    const val APP_TITLE = "La app"
    const val NO_SONGS = "Aún no hay setlists este año."
    const val NOBODY = "Nadie todavía."
    const val EYEBROW = "Alabanza · Solo admins"
    /** «Las más cantadas» shows 5, then «Ver las N». */
    const val SONGS_PREVIEW = 5
    val monthNames = listOf("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre")
    val monthInitials = listOf("E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D")

    fun heading(year: Int): String = "El equipo en $year"

    fun plural(n: Int, one: String, many: String): String = if (n == 1) one else many

    fun services(n: Int): String = plural(n, "servicio", "servicios")
    fun songs(n: Int): String = plural(n, "canción distinta", "canciones distintas")
    fun people(n: Int): String = plural(n, "persona sirvió", "personas sirvieron")
    fun times(n: Int): String = if (n == 1) "1 vez" else "$n veces"
    fun serviceCount(n: Int): String = "$n ${services(n)}"
    fun showAll(n: Int): String = "Ver las $n"
    const val SHOW_LESS = "Ver menos"

    fun entered(app: YearAppUse): String = "${app.activeThisMonth} de ${app.members} entraron este mes"

    /** Null when no aviso has been sent yet. */
    fun avisosRead(avisos: YearAvisos?): String? {
        if (avisos == null || avisos.total <= 0) return null
        val percent = (avisos.read.toDouble() / avisos.total.toDouble() * 100).roundToInt()
        return "$percent% de los avisos se leyeron"
    }

    fun medianWait(words: String?): String? = words?.takeIf { it.isNotEmpty() }?.let { "$it tardan en abrir un aviso, a la mitad" }
}

/**
 * «Resumen del año»: one per visit (a fresh read each time; pull to refresh reads again). Only a failed read keeps a
 * summary already on screen (with the banner); a refusal (no longer admin, closed) replaces it.
 */
class YearSummaryController(private val calls: Calls) {
    class Calls(val read: suspend () -> YearSummaryLoad) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(read = { adminGuarded(app, YearSummaryLoad.Failed) { api.yearSummary() } })
        }
    }

    data class State(
        /** Null while the first read is in flight. */
        val load: YearSummaryLoad? = null,
        val banner: String? = null,
        /** «Ver las N» on «Las más cantadas». */
        val allSongs: Boolean = false,
        /** The seat opened in «Quién sirvió y dónde». */
        val openedSeat: String? = null,
        val refreshes: Int = 0,
    ) {
        val summary: YearSummary? get() = (load as? YearSummaryLoad.Loaded)?.summary

        /** «El equipo en 2026», or the title before a summary is read. */
        val heading: String get() = summary?.let { YearSummaryCopy.heading(it.year) } ?: YearSummaryCopy.TITLE

        val songs: List<YearSong> get() = summary?.songs.orEmpty().let { if (allSongs) it else it.take(YearSummaryCopy.SONGS_PREVIEW) }
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** One read. True when a summary landed. */
    suspend fun reload(): Boolean {
        val answer = calls.read()
        if (answer is YearSummaryLoad.Loaded) {
            _state.update { it.copy(load = answer, banner = null) }
            return true
        }
        if (_state.value.summary != null && answer == YearSummaryLoad.Failed) {
            _state.update { it.copy(banner = YearSummaryCopy.FAILED) }
            return false
        }
        _state.update { it.copy(load = answer) }
        return false
    }

    /** The first read, once per visit. */
    suspend fun start() {
        if (_state.value.load == null) reload()
    }

    suspend fun refresh() {
        if (reload()) _state.update { it.copy(refreshes = it.refreshes + 1) }
    }

    fun toggleSongs() = _state.update { it.copy(allSongs = !it.allSongs) }
    fun toggleSeat(seat: String) = _state.update { it.copy(openedSeat = if (it.openedSeat == seat) null else seat) }
    fun consumeBanner() = _state.update { it.copy(banner = null) }
}
