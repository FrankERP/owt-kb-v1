package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

// «Planear Kids» (K2), the iPhone's KidsPlannerController and the non-drawing logic of KidsPlannerViews.swift: the
// month's board ([KidsBoard]), the generator, the save loop, the pairs and a volunteer's days. Every rule that matters is
// the server's; this keeps the screen honest about what landed (D4, D5).

/** J1's rule for coming back: five minutes, or another CDMX day than the answer's `today`. */
internal fun ministryStale(loadedAt: Long, today: String, now: Long): Boolean =
    now - loadedAt >= MinistryStore.STALE_MILLIS || AppController.cdmxDay(now) != today

/** The planner's three sections. */
enum class KidsSection { Sundays, Pairs, Availability }

/** What a «¿Salir sin guardar?» answer leads to. */
sealed interface KidsLeave {
    data object Close : KidsLeave
    data class Month(val month: String) : KidsLeave
    data class Section(val section: KidsSection) : KidsLeave
}

/** The seat the picker is showing. */
data class KidsPick(val date: String, val seat: KidsSeat) {
    val id: String get() = "$date-${seat.wire}"
}

enum class KidsPlannerPhase {
    Loading,
    Loaded,
    Failed,
    /** The door said this account no longer plans Kids (D5): the screen closes with [KidsCopy.LOST_ACCESS]. */
    NoAccess,
}

data class KidsPlannerState(
    val phase: KidsPlannerPhase = KidsPlannerPhase.Loading,
    val board: KidsBoard? = null,
    /** A read failed while a month was on screen: the board stays, a line says so (D5). */
    val reloadFailed: Boolean = false,
    val moving: Boolean = false,
    val generating: Boolean = false,
    val saving: Boolean = false,
    /** The Sunday whose «Publicar/Despublicar» is on its way. */
    val publishing: String? = null,
    /** The Sunday just published, until its «Listo» ([KidsPlannerController.resultSeen]). */
    val published: PublishedResult? = null,
    /** What the last save left to say, under the board («No se guardaron…», a door's words). */
    val message: String? = null,
    /** The month the board shows or is about to show. */
    val month: String,
) {
    val busy: Boolean get() = moving || generating || saving || publishing != null
}

/** A volunteer's save: the days as they now stand (null = keep the screen), and what the section says. */
data class KidsAwayAnswer(val away: List<String>?, val message: String?)

class KidsPlannerController(
    private val calls: Calls,
    month: String? = null,
    private val now: () -> Long = System::currentTimeMillis,
) {
    class Calls(
        val planner: suspend (month: String) -> CalendarRead<KidsPlannerBody>,
        val generate: suspend (KidsGenerateBody) -> CalendarRead<KidsProposal>,
        val saveSunday: suspend (date: String, KidsSundayBody) -> KidsWrite<KidsSavedState>,
        val createPair: suspend (KidsPairCreateBody) -> KidsWrite<String>,
        val editPair: suspend (id: String, KidsPairPatchBody) -> KidsWrite<Boolean>,
        val saveAway: suspend (token: String, KidsAbsencesBody) -> KidsWrite<List<String>>,
        val refreshMe: suspend () -> Unit,
        val toast: (AppToast) -> Unit,
    ) {
        companion object {
            /** The real doors. A session that ended goes to sign-in, as on every call; anything else is the door's answer. */
            fun live(api: ApiClient, app: AppController, toast: (AppToast) -> Unit): Calls = Calls(
                planner = { month -> plannerGuarded(app, CalendarRead.Failed) { api.kidsPlanner(month) } },
                generate = { body -> plannerGuarded(app, CalendarRead.Failed) { api.kidsGenerate(body) } },
                saveSunday = { date, body -> plannerGuarded(app, KidsWrite.Unknown) { api.kidsSaveSunday(date, body) } },
                createPair = { body -> plannerGuarded(app, KidsWrite.Unknown) { api.kidsCreatePair(body) } },
                editPair = { id, body -> plannerGuarded(app, KidsWrite.Unknown) { api.kidsEditPair(id, body) } },
                saveAway = { token, body -> plannerGuarded(app, KidsWrite.Unknown) { api.kidsSaveAway(token, body) } },
                refreshMe = { app.reload() },
                toast = toast,
            )
        }
    }

    private val _state = MutableStateFlow(KidsPlannerState(month = month ?: AppController.cdmxDay(now()).take(7)))
    val state: StateFlow<KidsPlannerState> = _state.asStateFlow()
    private var started = false
    private var reads = 0
    private var loadedAt: Long? = null

    private val board: KidsBoard? get() = _state.value.board

    private fun setBoard(board: KidsBoard) = _state.update { it.copy(board = board) }

    suspend fun loadIfNeeded() {
        if (started) return
        started = true
        show(_state.value.month)
    }

    /** Reads a month. A failure leaves the month that was on screen where it was. */
    suspend fun show(month: String) {
        val read = ++reads
        _state.update { it.copy(moving = true) }
        try {
            val answer = calls.planner(month)
            if (read != reads) return
            when (answer) {
                is CalendarRead.Loaded -> {
                    val body = answer.body
                    val current = board
                    val next = if (current != null && current.month == body.month) current.reread(body, keepScreen = true) else KidsBoard(body)
                    _state.update {
                        it.copy(
                            board = next,
                            message = if (body.month != it.month || it.phase != KidsPlannerPhase.Loaded) null else it.message,
                            month = body.month,
                            phase = KidsPlannerPhase.Loaded,
                            reloadFailed = false,
                        )
                    }
                    loadedAt = now()
                }
                CalendarRead.NoAccess -> lose()
                CalendarRead.Failed -> _state.update { if (it.board == null) it.copy(phase = KidsPlannerPhase.Failed) else it.copy(reloadFailed = true) }
            }
        } finally {
            if (read == reads) _state.update { it.copy(moving = false) }
        }
    }

    suspend fun retry() {
        if (board == null) _state.update { it.copy(phase = KidsPlannerPhase.Loading) }
        show(_state.value.month)
    }

    /** Back in the foreground: a quiet re-read that keeps every unsaved seat. */
    suspend fun refreshIfStale() {
        val s = _state.value
        val board = s.board ?: return
        val at = loadedAt ?: return
        if (s.busy) return
        if (ministryStale(at, board.body.today, now())) show(s.month)
    }

    private suspend fun lose() {
        _state.update { it.copy(phase = KidsPlannerPhase.NoAccess) }
        calls.refreshMe()
    }

    // Domingos

    suspend fun generate(fresh: Boolean) {
        val start = board ?: return
        if (_state.value.busy) return
        _state.update { it.copy(generating = true) }
        try {
            val answer = calls.generate(start.generateRequest(fresh))
            val current = board ?: return
            if (current.month != start.month) return
            when (answer) {
                is CalendarRead.Loaded -> {
                    val adoption = current.adopt(answer.body, fresh)
                    setBoard(adoption.board)
                    calls.toast(if (adoption.adopted) AppToast.good(if (fresh) KidsCopy.PROPOSED else KidsCopy.ANOTHER) else AppToast.info(KidsCopy.EXHAUSTED))
                }
                CalendarRead.NoAccess -> lose()
                CalendarRead.Failed -> _state.update { it.copy(message = KidsCopy.MONTH_FAILED) }
            }
        } finally {
            _state.update { it.copy(generating = false) }
        }
    }

    fun choose(date: String, seat: KidsSeat, pairId: String?) {
        val current = board ?: return
        if (_state.value.saving) return
        setBoard(current.choose(date, seat, pairId))
    }

    /**
     * «Guardar»: one PUT per changed Sunday, continuing after a failed one, as the web does (D4a). Ask first with
     * [KidsCopy.publishedWarning] when [KidsBoard.dirtyPublished] is not empty.
     */
    suspend fun save() {
        val start = board ?: return
        if (_state.value.busy) return
        val dates = start.dirtyDates
        if (dates.isEmpty()) return
        _state.update { it.copy(saving = true, message = null) }
        try {
            val failed = mutableListOf<String>()
            val words = mutableListOf<String>()
            var savedCount = 0
            var unsure = false
            for (date in dates) {
                val current = board ?: return
                val answer = calls.saveSunday(date, current.request(date))
                var next = board ?: return
                when (answer) {
                    is KidsWrite.Done -> {
                        next = next.landed(date, answer.value)
                        savedCount++
                    }
                    is KidsWrite.Changed -> {
                        next = next.changed(date, answer.current)
                        failed.add(date)
                        words.add(KidsCopy.CHANGED)
                    }
                    is KidsWrite.Refused -> {
                        failed.add(date)
                        words.add(answer.line)
                    }
                    is KidsWrite.Busy -> {
                        failed.add(date)
                        words.add(answer.line)
                    }
                    KidsWrite.NotRun -> failed.add(date)
                    KidsWrite.Unknown -> {
                        failed.add(date)
                        unsure = true
                    }
                    KidsWrite.NoAccess -> {
                        setBoard(next)
                        lose()
                        return
                    }
                }
                setBoard(next)
            }
            var stillFailed: List<String> = failed
            if (unsure) {
                // One re-read of the SAVED state; every still-changed Sunday keeps its seats on screen.
                val answer = calls.planner(start.month)
                val current = board
                if (answer is CalendarRead.Loaded && current != null && current.month == answer.body.month) {
                    setBoard(current.reread(answer.body, keepScreen = true))
                }
                words.add(KidsCopy.UNKNOWN)
                // A lost answer that turned out to have landed is not «no se guardó».
                stillFailed = failed.filter { board?.isDirty(it) ?: true }
            }
            if (stillFailed.isEmpty()) {
                calls.toast(AppToast.good(KidsCopy.saved(savedCount, published = start.dirtyPublished.isNotEmpty())))
            } else {
                val lines = mutableListOf(KidsCopy.notSavedSundays(stillFailed))
                for (w in words) if (w !in lines) lines.add(w)
                _state.update { it.copy(message = lines.joinToString(" ")) }
            }
        } finally {
            _state.update { it.copy(saving = false) }
        }
    }

    /** «Publicar» / «Despublicar»: one PUT with that Sunday's on-screen seats and the flag (the web's). */
    suspend fun publish(date: String, next: Boolean) {
        val current = board ?: return
        if (_state.value.busy) return
        _state.update { it.copy(publishing = date, message = null) }
        try {
            val answer = calls.saveSunday(date, current.request(date, published = next))
            val latest = board ?: return
            when (answer) {
                is KidsWrite.Done -> {
                    setBoard(latest.landed(date, answer.value))
                    if (answer.value.published) {
                        _state.update { it.copy(published = PublishedResult("Domingo publicado", KidsCopy.sunday(date), latest.body.told(date, answer.value.seats))) }
                    } else {
                        calls.toast(AppToast.good(KidsCopy.BACK_TO_DRAFT))
                    }
                }
                is KidsWrite.Changed -> _state.update { it.copy(board = latest.changed(date, answer.current), message = KidsCopy.CHANGED) }
                is KidsWrite.Refused -> _state.update { it.copy(message = answer.line) }
                is KidsWrite.Busy -> _state.update { it.copy(message = answer.line) }
                KidsWrite.NotRun -> _state.update { it.copy(message = KidsCopy.NOT_SAVED) }
                KidsWrite.Unknown -> {
                    _state.update { it.copy(message = KidsCopy.UNKNOWN) }
                    val read = calls.planner(latest.month)
                    val fresh = board
                    if (read is CalendarRead.Loaded && fresh != null && fresh.month == read.body.month) setBoard(fresh.reread(read.body, keepScreen = true))
                }
                KidsWrite.NoAccess -> lose()
            }
        } finally {
            _state.update { it.copy(publishing = null) }
        }
    }

    fun resultSeen() = _state.update { it.copy(published = null) }

    // Parejas and Disponibilidad

    /**
     * A pair's create. On success or an unknown outcome the month is read again (the roster changed, or may have); the
     * screen's seats stay. Answers what the sheet shows, null when it may close.
     */
    suspend fun createPair(body: KidsPairCreateBody): String? =
        // A lost create closes the sheet so the re-read list shows: one more tap must not make a second pair (D4b).
        afterPairWrite(calls.createPair(body), done = KidsCopy.PAIR_CREATED, closeOnUnknown = true)

    suspend fun editPair(id: String, body: KidsPairPatchBody, done: String): String? {
        if (body.isEmpty) return null
        return afterPairWrite(calls.editPair(id, body), done = done)
    }

    private suspend fun afterPairWrite(answer: KidsWrite<*>, done: String, closeOnUnknown: Boolean = false): String? = when (answer) {
        is KidsWrite.Done -> {
            rereadRoster()
            calls.toast(AppToast.good(done))
            null
        }
        is KidsWrite.Refused -> answer.line
        is KidsWrite.Busy -> answer.line
        is KidsWrite.Changed, KidsWrite.NotRun -> KidsCopy.NOT_SAVED
        KidsWrite.Unknown -> {
            // A lost answer may have landed: the list is read again and shown, never repeated blind (D4b).
            rereadRoster()
            if (closeOnUnknown) {
                calls.toast(AppToast.bad(KidsCopy.UNKNOWN_CREATE))
                null
            } else {
                KidsCopy.UNKNOWN
            }
        }
        KidsWrite.NoAccess -> {
            lose()
            KidsCopy.LOST_ACCESS
        }
    }

    /** The month again after a pair or a volunteer's days changed, sequenced with [show] so a late answer never wins. */
    private suspend fun rereadRoster() {
        val current = board ?: return
        val read = ++reads
        val answer = calls.planner(current.month)
        if (read != reads) return
        when (answer) {
            is CalendarRead.Loaded -> board?.let { b -> _state.update { it.copy(board = b.replaceRoster(answer.body), reloadFailed = false) } }
            CalendarRead.NoAccess -> lose()
            CalendarRead.Failed -> _state.update { it.copy(reloadFailed = true) }
        }
    }

    /** A volunteer's changed days (D4d). The answer's days become the stored ones; `busy` re-reads that person. */
    suspend fun saveAway(edit: KidsAwayEdit, name: String): KidsAwayAnswer {
        val changes = edit.changes
        if (changes.isEmpty()) return KidsAwayAnswer(edit.stored.toList(), null)
        return when (val answer = calls.saveAway(edit.token, KidsAbsencesBody(changes))) {
            is KidsWrite.Done -> {
                rereadRoster()
                calls.toast(AppToast.good(KidsCopy.awaySaved(name)))
                KidsAwayAnswer(answer.value, null)
            }
            is KidsWrite.Busy -> {
                rereadRoster()
                KidsAwayAnswer(board?.body?.person(edit.token)?.away, answer.line)
            }
            is KidsWrite.Refused -> KidsAwayAnswer(null, answer.line)
            is KidsWrite.Changed, KidsWrite.NotRun -> KidsAwayAnswer(null, KidsCopy.NOT_SAVED)
            // End states: the same changes may be sent again.
            KidsWrite.Unknown -> KidsAwayAnswer(null, KidsCopy.UNKNOWN)
            KidsWrite.NoAccess -> {
                lose()
                KidsAwayAnswer(null, KidsCopy.LOST_ACCESS)
            }
        }
    }

    companion object {
        fun fixture(state: KidsPlannerState): KidsPlannerController = KidsPlannerController(
            Calls({ CalendarRead.Failed }, { CalendarRead.Failed }, { _, _ -> KidsWrite.Unknown }, { KidsWrite.Unknown }, { _, _ -> KidsWrite.Unknown }, { _, _ -> KidsWrite.Unknown }, {}, {}),
            state.month,
        ).also { it._state.value = state }
    }
}

/** Shared by the planners: a session that ended goes to sign-in; anything else thrown is [failed]. */
internal suspend fun <T> plannerGuarded(app: AppController, failed: T, call: suspend () -> T): T = try {
    call()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    app.endIfSessionGone(e)
    failed
}

/** The pair sheet (KidsPlannerViews.swift `KidsPairSheet`): a new pair, or a stored one. */
data class KidsPairDraft(
    /** Null for «Nueva pareja». */
    val stored: KidsWirePair?,
    val name: String,
    val room: KidsSeat,
    val first: String?,
    val second: String?,
    /** The members the sheet opened with: only a change from these sends `members` (D4c). */
    val openedFirst: String?,
    val openedSecond: String?,
) {
    val trimmed: String get() = name.trim()

    val membersChanged: Boolean get() = stored == null || first != openedFirst || second != openedSecond

    /** Only the fields that changed (D4c). */
    val patch: KidsPairPatchBody
        get() {
            val pair = stored ?: return KidsPairPatchBody()
            return KidsPairPatchBody(
                name = trimmed.takeIf { it != pair.name },
                room = room.takeIf { it != pair.room },
                members = if (membersChanged && first != null && second != null) listOf(first, second) else null,
            )
        }

    val dirty: Boolean get() = if (stored == null) trimmed.isNotEmpty() || first != null || second != null else !patch.isEmpty || membersChanged

    val problem: String?
        get() {
            if (trimmed.isEmpty()) return KidsCopy.PAIR_NEEDS_NAME
            if (membersChanged && (first == null || second == null || first == second)) return KidsCopy.PAIR_NEEDS_TWO
            return null
        }

    /** «— Elegir —» on a new pair, «—» for a stored slot whose person left. */
    fun personName(body: KidsPlannerBody, token: String?): String {
        if (token == null) return if (stored == null) "— Elegir —" else "—"
        return body.person(token)?.name ?: "—"
    }

    companion object {
        fun new(): KidsPairDraft = KidsPairDraft(null, "", KidsSeat.Chiquitos, null, null, null, null)

        fun edit(pair: KidsWirePair): KidsPairDraft {
            val a = pair.members.firstOrNull()
            val b = pair.members.getOrNull(1)
            return KidsPairDraft(pair, pair.name, pair.room ?: KidsSeat.Chiquitos, a, b, a, b)
        }
    }
}

/** The pair sheet's steps. `closed` turns true when the sheet may close (the toast already said what happened). */
class KidsPairSheet(private val controller: KidsPlannerController, stored: KidsWirePair?) {
    data class State(
        val draft: KidsPairDraft,
        val saving: Boolean = false,
        val message: String? = null,
        /** «Retirar pareja» tapped once: the note and «Sí, retirar» show. */
        val confirmRetire: Boolean = false,
        val closed: Boolean = false,
    )

    private val _state = MutableStateFlow(State(if (stored == null) KidsPairDraft.new() else KidsPairDraft.edit(stored)))
    val state: StateFlow<State> = _state.asStateFlow()

    /** «Nombre»: one line, 80 at most (the planner's `PlannerField`). */
    fun setName(text: String) = _state.update { it.copy(draft = it.draft.copy(name = JovenesText.clip(JovenesText.oneLine(text), 80))) }

    fun setRoom(room: KidsSeat) = _state.update { it.copy(draft = it.draft.copy(room = room)) }

    fun setFirst(token: String) = _state.update { it.copy(draft = it.draft.copy(first = token)) }

    fun setSecond(token: String) = _state.update { it.copy(draft = it.draft.copy(second = token)) }

    fun askRetire(asking: Boolean) = _state.update { it.copy(confirmRetire = asking) }

    suspend fun save() {
        val s = _state.value
        if (s.saving) return
        s.draft.problem?.let { problem ->
            _state.update { it.copy(message = problem) }
            return
        }
        _state.update { it.copy(saving = true, message = null) }
        val draft = s.draft
        val stored = draft.stored
        val refusal = when {
            stored != null -> controller.editPair(stored.id, draft.patch, KidsCopy.PAIR_SAVED)
            draft.first != null && draft.second != null ->
                controller.createPair(KidsPairCreateBody(draft.trimmed, draft.room, listOf(draft.first, draft.second)))
            else -> KidsCopy.PAIR_NEEDS_TWO
        }
        _state.update { it.copy(saving = false, message = refusal, closed = refusal == null) }
    }

    /** «Sí, retirar» / «Reactivar pareja». */
    suspend fun setActive(active: Boolean) {
        val s = _state.value
        val stored = s.draft.stored ?: return
        if (s.saving) return
        _state.update { it.copy(saving = true, message = null) }
        val refusal = controller.editPair(stored.id, KidsPairPatchBody(active = active), if (active) KidsCopy.PAIR_BACK else KidsCopy.PAIR_RETIRED)
        _state.update { it.copy(saving = false, message = refusal, closed = refusal == null) }
    }
}

/** «Disponibilidad» (the web's `KidsAvailabilityPanel`): the volunteer on screen, their days and the month shown. */
class KidsAvailability(private val controller: KidsPlannerController, month: String) {
    data class State(
        val edit: KidsAwayEdit? = null,
        val month: String,
        val message: String? = null,
        val saving: Boolean = false,
        /** Another volunteer was picked over unsaved days: «¿Descartar los cambios?» asks first. */
        val switchTo: String? = null,
    )

    private val _state = MutableStateFlow(State(month = month))
    val state: StateFlow<State> = _state.asStateFlow()

    /** The volunteer menu. Over unsaved days for someone else it asks first ([State.switchTo]). */
    fun pick(token: String, people: List<KidsPerson>) {
        val edit = _state.value.edit
        if (edit != null && edit.isDirty && token != edit.token) {
            _state.update { it.copy(switchTo = token) }
            return
        }
        val person = people.firstOrNull { it.token == token } ?: return
        _state.update { it.copy(edit = KidsAwayEdit(token, person.away), message = null, switchTo = null) }
    }

    /** «Descartar» on the question: the other volunteer opens. */
    fun confirmSwitch(people: List<KidsPerson>) {
        val token = _state.value.switchTo ?: return
        val person = people.firstOrNull { it.token == token }
        _state.update { it.copy(switchTo = null, edit = person?.let { p -> KidsAwayEdit(token, p.away) } ?: it.edit, message = null) }
    }

    fun cancelSwitch() = _state.update { it.copy(switchTo = null) }

    /** A tap marks or clears a day (no gesture marks: M-D1 A15). */
    fun toggle(date: String) = _state.update { s -> s.copy(edit = s.edit?.toggle(date), message = null) }

    fun shiftMonth(delta: Int) = _state.update { it.copy(month = KidsMonthGrid.shift(it.month, delta)) }

    /** Leaving the section over unsaved days, after «Descartar cambios»: the screen goes back to what is stored. */
    fun discard() = _state.update { s -> s.copy(edit = s.edit?.let { KidsAwayEdit(it.token, it.stored.toList()) }) }

    suspend fun save(body: KidsPlannerBody) {
        val s = _state.value
        val edit = s.edit ?: return
        if (s.saving) return
        _state.update { it.copy(saving = true) }
        val name = body.person(edit.token)?.name ?: "esta persona"
        val answer = controller.saveAway(edit, name)
        // Saved, or `busy` (the person's days as they stand now, read again; the person marks again, D5).
        _state.update { now ->
            val days = answer.away
            now.copy(
                saving = false,
                message = answer.message,
                edit = if (days != null && now.edit?.token == edit.token) now.edit.landed(days) else now.edit,
            )
        }
    }
}
