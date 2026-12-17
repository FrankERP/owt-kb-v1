package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonElement

/**
 * What the bell and the sheet draw. `loaded`: a list has been read since sign-in, so an empty one is «No tienes
 * avisos». `line`: the list could not be read (over the last list, or alone). `markLine`: a mark did not land.
 */
data class NoticesState(
    val items: List<MemberNotice> = emptyList(),
    val loaded: Boolean = false,
    val loading: Boolean = false,
    val line: String? = null,
    val markLine: String? = null,
    val markingAll: Boolean = false,
    val unread: NoticeUnread = NoticeUnread(),
) {
    /** The bell's number: every unread aviso the doors return, whatever ministry shows (D8). */
    val totalUnread: Int get() = unread.total
    val hasUnreadShown: Boolean get() = items.any { it.unread }
}

/**
 * «Avisos»' state (N-N1 D8), the iPhone's `NoticesStore`: one store, so the bell and the sheet read one truth.
 * Cleared on sign-out. Runs on the app's one worker, so its fields need no lock; only its answers can interleave.
 *
 * A mark is optimistic: the row loses its dot and the count drops at once, and both come back if the door does not
 * answer. While a mark is on its way, a count or list read that started before it cannot put the old numbers back:
 * its counts are dropped (the mark's own answer brings the new ones) and the rows it marks are kept read.
 */
class NoticesStore(private val calls: Calls) {
    class Calls(
        val list: suspend () -> NoticesListOutcome,
        /** Null: the count could not be read (the badge keeps what it shows). */
        val count: suspend () -> NoticeUnread?,
        /** The new counts, or null when the mark did not land. */
        val read: suspend (NoticesReadBody) -> NoticeUnread?,
        /** Runs [work] after [delayMillis] (the re-ask after a push, D6). */
        val after: (delayMillis: Long, work: suspend () -> Unit) -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, after: (Long, suspend () -> Unit) -> Unit): Calls = Calls(
                list = { guarded(app, NoticesListOutcome.Failed) { NoticesListOutcome.Loaded(api.notices()) } },
                count = { guarded(app, null) { api.noticesCount() } },
                read = { body -> guarded(app, null) { api.markNoticesRead(body) } },
                after = after,
            )

            /** A session that ended goes to sign-in, as anywhere else; anything else is [failed]. */
            private suspend fun <T> guarded(app: AppController, failed: T, call: suspend () -> T): T = try {
                call()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.endIfSessionGone(e)
                failed
            }
        }
    }

    private val _state = MutableStateFlow(NoticesState())
    val state: StateFlow<NoticesState> = _state.asStateFlow()

    /** Ids marked one by one whose answer has not come. */
    private var pendingIds: Set<String> = emptySet()
    /** «Marcar todo» on its way: everything up to this `createdAt` reads as read. */
    private var pendingThrough: java.time.Instant? = null
    /** Bumped when a mark starts and when it lands: a read that saw another value carries no counts. */
    private var markEpoch = 0
    private var countTicket = 0
    private var listTicket = 0
    /** Bumped by [reset]: an answer that lands after «Cerrar sesión» belongs to nobody here. */
    private var session = 0

    private val marking: Boolean get() = pendingIds.isNotEmpty() || pendingThrough != null

    /** The marks still on their way, laid over a fresh read. */
    private fun overlay(notice: MemberNotice): MemberNotice {
        var unread = notice.unread
        if (notice.id in pendingIds) unread = false
        val through = pendingThrough
        val at = parseInstant(notice.createdAt)
        if (through != null && at != null && !at.isAfter(through)) unread = false
        return if (unread == notice.unread) notice else notice.copy(unread = unread)
    }

    // Reads

    /** The sheet's list (on opening it and on pull to refresh). A failure keeps the last list and says so. */
    suspend fun load() {
        listTicket += 1
        val ticket = listTicket
        val started = session
        val epoch = markEpoch
        _state.update { it.copy(loading = true) }
        val outcome = calls.list()
        if (ticket != listTicket || started != session) return
        when (outcome) {
            is NoticesListOutcome.Loaded -> _state.update {
                it.copy(
                    items = outcome.list.items.map(::overlay),
                    loaded = true,
                    loading = false,
                    line = null,
                    unread = if (epoch == markEpoch && !marking) outcome.list.unread else it.unread,
                )
            }
            NoticesListOutcome.Failed -> _state.update { it.copy(loading = false, line = NoticesCopy.LOAD_FAILED) }
        }
    }

    /** The badge: on launch, on coming back to the app, after a push and on pull to refresh. */
    suspend fun refreshCount() {
        countTicket += 1
        val ticket = countTicket
        val started = session
        val epoch = markEpoch
        val counts = calls.count() ?: return
        if (ticket != countTicket || started != session || epoch != markEpoch || marking) return
        _state.update { it.copy(unread = counts) }
    }

    /** A push arrived: ask now, and once more a little later for a record that commits after the push (D6). */
    suspend fun pushArrived() {
        val started = session
        calls.after(PUSH_RECHECK_MILLIS) { if (started == session) refreshCount() }
        refreshCount()
    }

    // Marks

    /** A tap on a row: read at once, back if the door does not answer. A row already read sends nothing. */
    suspend fun markRead(id: String) {
        val notice = _state.value.items.firstOrNull { it.id == id } ?: return
        if (!notice.unread || id in pendingIds) return
        val ministry = notice.ministry
        _state.update { s ->
            s.copy(
                items = s.items.map { if (it.id == id) it.copy(unread = false) else it },
                unread = if (ministry != null) s.unread.with(ministry, s.unread[ministry] - 1) else s.unread,
                markLine = null,
            )
        }
        pendingIds = pendingIds + id
        markEpoch += 1
        val started = session
        val answer = calls.read(NoticesReadBody.Ids(listOf(id)))
        if (started != session) return
        pendingIds = pendingIds - id
        markEpoch += 1
        if (answer != null) {
            _state.update { it.copy(unread = answer) }
        } else {
            _state.update { s ->
                s.copy(
                    items = s.items.map { if (it.id == id) it.copy(unread = true) else it },
                    unread = if (ministry != null) s.unread.with(ministry, s.unread[ministry] + 1) else s.unread,
                    markLine = NoticesCopy.MARK_FAILED,
                )
            }
        }
    }

    /** «Marcar todo como leído» up to the newest aviso shown: one recorded since stays unread (D6). */
    suspend fun markAllRead() {
        val shown = _state.value
        val newest = shown.items
            .mapNotNull { notice -> parseInstant(notice.createdAt)?.let { notice.createdAt to it } }
            .maxByOrNull { it.second }
        if (shown.markingAll || newest == null) return
        val changed = shown.items.filter { it.unread }.map { it.id }.toSet()
        val countsBefore = shown.unread
        pendingThrough = newest.second
        markEpoch += 1
        _state.update { s ->
            s.copy(markingAll = true, markLine = null, items = s.items.map { it.copy(unread = false) }, unread = NoticeUnread())
        }
        val started = session
        val answer = calls.read(NoticesReadBody.All(newest.first))
        if (started != session) return
        pendingThrough = null
        markEpoch += 1
        if (answer != null) {
            _state.update { it.copy(markingAll = false, unread = answer) }
        } else {
            // Only the rows this mark turned read come back; a row opened one by one meanwhile stays read.
            _state.update { s ->
                s.copy(
                    markingAll = false,
                    items = s.items.map { if (it.id in changed && it.id !in pendingIds) it.copy(unread = true) else it },
                    unread = countsBefore,
                    markLine = NoticesCopy.MARK_FAILED,
                )
            }
        }
    }

    // Sign-out

    /** Nothing of this person stays for the next one. */
    fun reset() {
        session += 1
        listTicket += 1
        countTicket += 1
        markEpoch += 1
        pendingIds = emptySet()
        pendingThrough = null
        _state.value = NoticesState()
    }

    companion object {
        /** A push can arrive before its aviso commits (they run in parallel, D1): the count is asked again this long after. */
        const val PUSH_RECHECK_MILLIS = 3_000L

        /** A drawing test's store, showing [state] and calling nothing. */
        fun fixture(state: NoticesState): NoticesStore = NoticesStore(
            Calls(list = { NoticesListOutcome.Failed }, count = { null }, read = { null }, after = { _, _ -> }),
        ).also { it._state.value = state }

        internal fun decodeList(element: JsonElement): NoticesList = NoticesList.from(element) ?: throw ApiException.Decoding()
    }
}
