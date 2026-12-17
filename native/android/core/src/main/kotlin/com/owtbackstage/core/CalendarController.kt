package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The Calendario tab's answers (N-C1), as on the iPhone: one window of three months per anchor month, read when
 * the tab first appears, on a month change, on pull to refresh and on coming back after five minutes or on
 * another CDMX day. The services, the Kids Sundays (a Kids member only) and the Jóvenes meetings (a Jóvenes
 * member only) are read side by side. Windows already read stay in memory while the person moves between months.
 *
 * Runs on the app's one worker, like [AppController]: every change happens between two suspensions, so no lock.
 */
class CalendarController(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val services: suspend (String) -> CalendarRead<ServicesResponse>,
        val kids: suspend (String) -> CalendarRead<KidsMemberBody>,
        val jovenes: suspend (String) -> CalendarRead<JovenesBody>,
        /** The services door said «not in Alabanza»: `me` is read again and the tabs follow. */
        val refreshMe: suspend () -> Unit,
    ) {
        companion object {
            /** The real doors. A signed-out or disabled account is shown as everywhere else. */
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                services = { month ->
                    guarded(app) {
                        try {
                            CalendarRead.Loaded(api.servicesForMonth(month))
                        } catch (e: ApiException.Forbidden) {
                            CalendarRead.NoAccess
                        }
                    }
                },
                kids = { month -> guarded(app) { api.kidsForMonth(month) } },
                jovenes = { month -> guarded(app) { api.jovenesForMonth(month) } },
                refreshMe = { app.reload() },
            )

            private suspend fun <T> guarded(app: AppController, read: suspend () -> CalendarRead<T>): CalendarRead<T> = try {
                read()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.endIfSessionGone(e)
                CalendarRead.Failed
            }
        }
    }

    /** Which other ministries' days this person reads (the web's `withKids` / `withJovenes`; the doors decide). */
    data class Reads(val kids: Boolean = false, val jovenes: Boolean = false) {
        companion object {
            fun of(me: Me): Reads {
                val superAdmin = me.role == "super-admin"
                return Reads(kids = superAdmin || "kids" in me.ministries, jovenes = superAdmin || "jovenes" in me.ministries)
            }
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data class Loaded(val window: CalendarWindow) : Phase
        /** The services door said this account is not in Alabanza any more. */
        data object Unavailable : Phase
        data object Failed : Phase
    }

    data class State(
        /** The window's first month; null until the first read. */
        val anchor: String? = null,
        val phase: Phase = Phase.Loading,
        /** A pull to refresh that failed over a window already shown: the window stays, with a line. */
        val reloadFailed: Boolean = false,
        /** The month whose window is on its way while another is still on screen (the header's spinner). */
        val switching: String? = null,
        /** The Jóvenes door answered 403/404: the filter offers no Jóvenes, as on the web. */
        val jovenesClosed: Boolean = false,
        val reads: Reads = Reads(),
    ) {
        val window: CalendarWindow? get() = (phase as? Phase.Loaded)?.window

        /** The «Ministerio» options for what this person reads (empty = no filter). */
        val ministries: List<CalendarMinistry> get() = CalendarMinistry.options(reads.kids, reads.jovenes && !jovenesClosed)
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val cache = HashMap<String, CalendarWindow>()
    private var loadedAt: Long? = null
    private var started = false
    private var tick = 0

    /** True when the reads changed after a window was shown (gaining or losing Kids or Jóvenes): the caller reloads. */
    fun attach(reads: Reads): Boolean {
        if (_state.value.reads == reads) return false
        cache.clear()
        _state.update { it.copy(reads = reads, jovenesClosed = false) }
        return started
    }

    /** A window as if it had just been read: the screenshots draw the screen with it. */
    fun present(window: CalendarWindow, reads: Reads) {
        started = true
        _state.value = State(anchor = window.month, phase = Phase.Loaded(window), reads = reads)
    }

    /** Signed out: nothing of the last person stays. */
    fun reset() {
        tick += 1
        cache.clear()
        loadedAt = null
        started = false
        _state.value = State()
    }

    suspend fun loadIfNeeded() {
        if (started) return
        started = true
        show(_state.value.anchor)
    }

    /** Another window: from the cache when it was read, else a read (the window on screen stays until it lands). */
    suspend fun show(month: String?) {
        val kept = month?.let { cache[it] }
        if (month != null && kept != null) {
            // A read still on its way for another month must not land over this one.
            tick += 1
            _state.update { it.copy(switching = null, anchor = month, phase = Phase.Loaded(kept)) }
            return
        }
        read(month, refreshing = false)
    }

    /** Pull to refresh: the window on screen, read again; every other cached window is dropped. */
    suspend fun reload() {
        cache.clear()
        read(_state.value.anchor, refreshing = true)
    }

    suspend fun retry() = read(_state.value.anchor, refreshing = false)

    /** Back after five minutes, or on another day: the window again. */
    suspend fun refreshIfStale() {
        val at = loadedAt ?: return
        val window = _state.value.window ?: return
        val stale = now() - at > STALE_AFTER_MILLIS
        val today = AppController.cdmxDay(now())
        val otherDay = today != window.today
        // Today's month that became last month follows today, as it would on a fresh launch.
        if (otherDay && _state.value.anchor == window.today.take(7) && today.take(7) != window.today.take(7)) {
            cache.clear()
            read(null, refreshing = true)
        } else if (stale || otherDay) {
            reload()
        }
    }

    private suspend fun read(asked: String?, refreshing: Boolean) {
        val month = asked ?: AppController.cdmxDay(now()).take(7)
        tick += 1
        val mine = tick
        _state.update {
            it.copy(
                phase = if (it.window == null) Phase.Loading else it.phase,
                switching = if (it.anchor != month) month else it.switching,
                anchor = month,
            )
        }
        val reads = _state.value.reads
        val closed = _state.value.jovenesClosed
        // Side by side: each call suspends on the network, so the three reads overlap.
        val (services, kids, jovenes) = coroutineScope {
            val kids = if (reads.kids) async { calls.kids(month) } else null
            val jovenes = if (reads.jovenes && !closed) async { calls.jovenes(month) } else null
            Triple(calls.services(month), kids?.await(), jovenes?.await())
        }
        if (mine != tick) return
        _state.update { it.copy(switching = null) }

        when (services) {
            CalendarRead.NoAccess -> {
                _state.update { it.copy(phase = Phase.Unavailable) }
                calls.refreshMe()
            }
            CalendarRead.Failed -> _state.update {
                if (refreshing && it.window != null) it.copy(reloadFailed = true) else it.copy(phase = Phase.Failed)
            }
            is CalendarRead.Loaded -> {
                var built = CalendarWindow(month = month, today = services.body.today, services = services.body.services)
                when (kids) {
                    is CalendarRead.Loaded -> built = built.copy(kids = kids.body.sundays)
                    CalendarRead.Failed -> built = built.copy(kidsFailed = true)
                    CalendarRead.NoAccess, null -> Unit
                }
                var jovenesClosed = _state.value.jovenesClosed
                when (jovenes) {
                    is CalendarRead.Loaded -> built = built.copy(jovenes = jovenes.body.meetings)
                    CalendarRead.NoAccess -> jovenesClosed = true
                    CalendarRead.Failed -> built = built.copy(jovenesFailed = true)
                    null -> Unit
                }
                cache[month] = built
                loadedAt = now()
                _state.update { it.copy(phase = Phase.Loaded(built), reloadFailed = false, jovenesClosed = jovenesClosed) }
            }
        }
    }

    companion object {
        const val STALE_AFTER_MILLIS = 5 * 60 * 1000L
    }
}
