package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

// «Planear Jóvenes» (J2a) on the phone, the iPhone's JovenesPlannerController and the non-drawing logic of
// JovenesPlannerViews.swift: the month, the two meeting sheets, the program editor (from the planner, or from a meeting
// whose `programEditable` is true) and a meeting opened by token. Held in memory only, by the screen: an admin's copy of
// everyone's marked days goes when the screen goes.

/** The planner's sections. Admins start on «Sábados», leaders on «Clases», as on the web (J2b D6). */
enum class PlannerSection { Saturday, Classes, Groups;

    companion object {
        fun first(body: PlannerBody): PlannerSection = if (body.viewer.isManager) Saturday else Classes
    }
}

/** Which sheet is open: a meeting (new or stored) or a program. */
sealed interface PlannerSheet {
    val id: String

    data class Saturday(val form: PlannerSaturdayForm, val stored: PlannerCard?, val token: String) : PlannerSheet {
        override val id: String get() = "meeting-$token"
    }

    data class Group(val form: PlannerGroupForm, val stored: PlannerCard?, val token: String) : PlannerSheet {
        override val id: String get() = "meeting-$token"
    }

    data class Program(val token: String, val date: String) : PlannerSheet {
        override val id: String get() = "program-$token"
    }

    companion object {
        /** «Nueva reunión» (on a given empty Saturday, or the server's default date). */
        fun newSaturday(body: PlannerBody, date: String? = null): PlannerSheet =
            Saturday(if (date != null) body.newSaturday.copy(date = date) else body.newSaturday, null, newPlannerToken())

        fun newGroup(body: PlannerBody): PlannerSheet = Group(body.newGroup, null, newPlannerToken())

        /** «Editar» on a card: the form it carries. */
        fun edit(card: PlannerCard): PlannerSheet = when (val form = card.form) {
            is PlannerForm.Saturday -> Saturday(form.form, card, card.token)
            is PlannerForm.Group -> Group(form.form, card, card.token)
        }
    }
}

/** What the planner's content asks for (JovenesPlannerViews.swift `JovenesPlannerContent.Action`). */
sealed interface PlannerAction {
    data class Month(val month: String) : PlannerAction
    data object Retry : PlannerAction
    data object Copy : PlannerAction
    data class NewSaturday(val date: String?) : PlannerAction
    data object NewGroup : PlannerAction
    data class Edit(val card: PlannerCard) : PlannerAction
    data class Program(val card: PlannerCard) : PlannerAction

    /** False for the actions that work before any month is read (a failed first load offers «Intentar de nuevo»). */
    val needsBody: Boolean get() = this !is Month && this !is Retry
}

sealed interface JovenesPlannerPhase {
    data object Loading : JovenesPlannerPhase
    data class Loaded(val body: PlannerBody) : JovenesPlannerPhase
    /** The guard's 403 or the rollout's 404: this account no longer plans Jóvenes (A12). */
    data object Unavailable : JovenesPlannerPhase
    data object Failed : JovenesPlannerPhase
}

data class JovenesPlannerState(
    val phase: JovenesPlannerPhase = JovenesPlannerPhase.Loading,
    /** A read failed while a month was on screen: the month stays, and a line says so. */
    val reloadFailed: Boolean = false,
    /** The ‹ › arrows asked for another month and its read is on the way. */
    val moving: Boolean = false,
) {
    val body: PlannerBody? get() = (phase as? JovenesPlannerPhase.Loaded)?.body
}

/**
 * «Planear Jóvenes»'s month (J2a D8): read when the screen opens, on pull to refresh, on the ‹ › arrows, after every landed
 * write, and on coming back after five minutes or on another CDMX day.
 */
class JovenesPlannerController(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val load: suspend (month: String?) -> PlannerRead<PlannerBody>,
        val program: suspend (token: String, date: String) -> PlannerRead<PlannerProgram>,
        val write: suspend (PlannerWriteRequest) -> PlannerWrite,
        val refreshMe: suspend () -> Unit,
    ) {
        companion object {
            /** The real doors. A session that ended mid-call goes to sign-in; a write then reads as unknown (it may have landed). */
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                load = { month -> plannerGuarded(app, PlannerRead.Failed) { api.jovenesPlanner(month) } },
                program = { token, date -> plannerGuarded(app, PlannerRead.Failed) { api.jovenesProgram(token, date) } },
                write = { request -> plannerGuarded(app, PlannerWrite.Unknown) { api.jovenesPlannerWrite(request) } },
                refreshMe = { app.reload() },
            )
        }
    }

    private val _state = MutableStateFlow(JovenesPlannerState())
    val state: StateFlow<JovenesPlannerState> = _state.asStateFlow()
    private var loadedAt: Long? = null
    private var started = false
    /** The month asked for; null until the first answer names the server's current month. */
    private var wanted: String? = null
    /** The newest read: an older one that lands late never replaces it. */
    private var reads = 0

    val body: PlannerBody? get() = _state.value.body

    suspend fun loadIfNeeded() {
        if (started) return
        started = true
        reload()
    }

    /** Reads the month on screen again. True when this read's answer is the one on screen now. */
    suspend fun reload(): Boolean = read(wanted)

    /** The ‹ › arrows, or the month a saved meeting moved to (the web's push). */
    suspend fun show(month: String) {
        if (month == body?.month) return
        _state.update { it.copy(moving = true) }
        val landed = read(month)
        if (landed) wanted = month
        _state.update { it.copy(moving = false) }
    }

    private suspend fun read(month: String?): Boolean {
        val read = ++reads
        val answer = calls.load(month)
        if (read != reads) return false
        return when (answer) {
            is PlannerRead.Loaded -> {
                _state.update { it.copy(phase = JovenesPlannerPhase.Loaded(answer.body), reloadFailed = false) }
                wanted = answer.body.month
                loadedAt = now()
                true
            }
            PlannerRead.Unavailable, is PlannerRead.NotAllowed -> {
                _state.update { it.copy(phase = JovenesPlannerPhase.Unavailable) }
                calls.refreshMe()
                false
            }
            PlannerRead.Failed, PlannerRead.Gone -> {
                _state.update { if (it.phase is JovenesPlannerPhase.Loaded) it.copy(reloadFailed = true) else it.copy(phase = JovenesPlannerPhase.Failed) }
                false
            }
        }
    }

    /** «Intentar de nuevo»: the skeleton while it tries. */
    suspend fun retry() {
        _state.update { it.copy(phase = JovenesPlannerPhase.Loading) }
        reload()
    }

    /** Back in the foreground: five minutes, or another CDMX day than the answer's `today` (J1's rule). */
    suspend fun refreshIfStale() {
        val body = body ?: return
        val at = loadedAt ?: return
        if (ministryStale(at, body.today, now())) reload()
    }

    suspend fun program(token: String, date: String): PlannerRead<PlannerProgram> = calls.program(token, date)

    suspend fun write(request: PlannerWriteRequest): PlannerWrite = calls.write(request)

    /** A write door said Jóvenes is no longer this account's (the guard's 403 or the rollout's 404). */
    suspend fun lostAccess() {
        _state.update { it.copy(phase = JovenesPlannerPhase.Unavailable) }
        calls.refreshMe()
    }

    companion object {
        fun fixture(state: JovenesPlannerState): JovenesPlannerController =
            JovenesPlannerController(Calls({ PlannerRead.Failed }, { _, _ -> PlannerRead.Failed }, { PlannerWrite.Unknown }, {})).also { it._state.value = state }
    }
}

/** The common half of both meeting sheets: saving, deleting, the two-step delete, the outcomes (`PlannerSheetState`). */
data class PlannerSheetStatus(
    val message: String? = null,
    val saving: Boolean = false,
    val confirmDelete: Boolean = false,
    /** An unknown create: the form is frozen, «Intentar de nuevo» repeats it with the same token. */
    val frozen: Boolean = false,
    /** An unknown edit or delete: «Guardar» stays off until the sheet is closed. */
    val settled: Boolean = false,
    /** This save published the meeting: the sheet says so in the form's place, and «Listo» closes it. */
    val published: PublishedResult? = null,
    /** The write ended in a way that closes the sheet (its toast already went). */
    val closed: Boolean = false,
) {
    val locked: Boolean get() = saving || frozen || settled || published != null
}

/** What «Cancelar» on a sheet does. */
enum class SheetClose {
    /** Changes would be lost: «¿Descartar los cambios?» first. */
    AskDiscard,
    Close,
}

/**
 * One meeting sheet (`PlannerSaturdaySheet` / `PlannerGroupSheet`): the form, what it opened with, and the write. [launch]
 * runs a read after the sheet closed (the iPhone's detached `Task`).
 */
abstract class PlannerMeetingSheet<F>(
    protected val controller: JovenesPlannerController,
    protected val body: PlannerBody,
    form: F,
    val stored: PlannerCard?,
    val token: String,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
) {
    data class State<F>(val form: F, val opened: F, val status: PlannerSheetStatus = PlannerSheetStatus()) {
        val dirty: Boolean get() = form != opened
    }

    protected val _state = MutableStateFlow(State(form, form))
    val state: StateFlow<State<F>> = _state.asStateFlow()

    fun edit(change: (F) -> F) {
        if (_state.value.status.locked) return
        _state.update { it.copy(form = change(it.form)) }
    }

    fun askDelete(asking: Boolean) = _state.update { it.copy(status = it.status.copy(confirmDelete = asking)) }

    /** «Cancelar»: a create we could not confirm may have landed, so the month is read before closing. */
    fun close(): SheetClose {
        val s = _state.value
        if (s.dirty && !s.status.frozen && !s.status.settled && s.status.published == null) return SheetClose.AskDiscard
        if (s.status.frozen) launch { controller.reload() }
        return SheetClose.Close
    }

    protected fun refuse(line: String) = _state.update { it.copy(status = it.status.copy(message = line)) }

    /**
     * Sends, then acts on D5's table. [publishes]: what the sheet says when this save makes the meeting public;
     * [published]: the form's «Publicada», so a draft's toast says nobody sees it yet.
     */
    protected suspend fun run(
        request: PlannerWriteRequest,
        created: Boolean,
        deleting: Boolean,
        date: String,
        publishes: PublishedResult? = null,
        published: Boolean = true,
    ) {
        val s = _state.value.status
        val month = controller.body?.month ?: return
        if (s.saving) return
        _state.update { it.copy(status = it.status.copy(saving = true, message = null)) }
        val write = controller.write(request)
        val end = PlannerSheetEnd.of(write, created, deleting, date, month, published)
        val published = publishes?.takeIf { write is PlannerWrite.Saved }
        _state.update { it.copy(status = it.status.copy(saving = false)) }
        when (end) {
            is PlannerSheetEnd.Close -> {
                if (published == null) toast(end.toast)
                val moveTo = end.month
                launch { if (moveTo != null) controller.show(moveTo) else controller.reload() }
                _state.update { it.copy(status = it.status.copy(published = published, closed = published == null)) }
            }
            is PlannerSheetEnd.Stay -> refuse(end.line)
            is PlannerSheetEnd.Frozen -> _state.update { it.copy(status = it.status.copy(frozen = true, message = end.line)) }
            is PlannerSheetEnd.Settled -> {
                _state.update { it.copy(status = it.status.copy(settled = true, message = end.line)) }
                launch { controller.reload() }
            }
            PlannerSheetEnd.Lost -> {
                refuse(JovenesCopy.UNAVAILABLE)
                controller.lostAccess()
            }
        }
    }

    abstract suspend fun save()

    /** «Sí, borrar». */
    suspend fun remove() {
        val stored = stored ?: return
        val rev = stored.rev ?: return refuse(PlannerCopy.REOPEN_TO_DELETE)
        run(PlannerWriteRequest.Delete(stored.token, PlannerDeleteBody(rev)), created = false, deleting = true, date = stored.date)
    }
}

/** The Saturday meeting: date, Hora/Llegada, Qué, Lugar, the four people, Notas, Publicada. */
class PlannerSaturdaySheet(
    controller: JovenesPlannerController,
    body: PlannerBody,
    form: PlannerSaturdayForm,
    stored: PlannerCard?,
    token: String,
    toast: (AppToast) -> Unit,
    launch: (suspend () -> Unit) -> Unit,
) : PlannerMeetingSheet<PlannerSaturdayForm>(controller, body, form, stored, token, toast, launch) {
    /** «Ya hay una reunión ese día» under a new meeting's date. */
    val sameDay: Boolean get() = stored == null && body.hasWideMeeting(_state.value.form.date)

    /** A person picker's answer for one of the four seats. */
    fun pick(role: PlannerPickRole, choice: PlannerChoice) = edit { f -> f.copy(picks = f.picks.with(role, f.picks[role].picked(choice))) }

    /** The typed name of a seat in typed mode. */
    fun type(role: PlannerPickRole, name: String) = edit { f -> f.copy(picks = f.picks.with(role, f.picks[role].copy(name = PlannerPeople.typed(name)))) }

    /** The clocks trimmed, as the web sends them. */
    private val trimmed: PlannerSaturdayForm get() = _state.value.form.let { it.copy(time = JovenesText.trim(it.time), arrival = JovenesText.trim(it.arrival)) }

    override suspend fun save() {
        val form = _state.value.form
        // The date first: with no date there is nothing to save, whatever the clocks say.
        PlannerChecks.saturdayProblem(form.date, form.time, form.arrival)?.let { return refuse(it) }
        val stored = stored
        val request = if (stored != null) {
            val rev = stored.rev ?: return refuse(PlannerCopy.REOPEN_TO_EDIT)
            PlannerWriteRequest.Update(stored.token, PlannerUpdateBody(rev, stored.date, PlannerForm.Saturday(trimmed)))
        } else {
            PlannerWriteRequest.Create(PlannerCreateBody(token, PlannerForm.Saturday(trimmed)))
        }
        // The program is not in this sheet, and one that asks Alabanza for music tells its admins too: no number.
        val publishes = if (form.published && stored?.published != true) PublishedResult.meeting("Reunión publicada", form.title, form.date, form.time) else null
        run(request, created = stored == null, deleting = false, date = form.date, publishes = publishes, published = form.published)
    }
}

/** The group meeting: one to three groups, the shared-meeting note, the «ya no podrás editarla» warning. */
class PlannerGroupSheet(
    controller: JovenesPlannerController,
    body: PlannerBody,
    form: PlannerGroupForm,
    stored: PlannerCard?,
    token: String,
    toast: (AppToast) -> Unit,
    launch: (suspend () -> Unit) -> Unit,
) : PlannerMeetingSheet<PlannerGroupForm>(controller, body, form, stored, token, toast, launch) {
    /** [PlannerCopy.LOSES_ACCESS] shows while this is true. */
    val losing: Boolean
        get() = PlannerChecks.editLosesAccess(
            stored = stored?.audience?.groups,
            createdByMe = stored?.createdByMe ?: true,
            groups = _state.value.form.groups,
            isManager = body.viewer.isManager,
            led = body.viewer.led,
        )

    /** [PlannerCopy.SHARED_NOTE] shows while this is true. */
    val shared: Boolean get() = _state.value.form.groups.size > 1

    fun toggleGroup(id: String) = edit { f -> f.copy(groups = if (id in f.groups) f.groups - id else f.groups + id) }

    override suspend fun save() {
        val form = _state.value.form
        PlannerChecks.groupEventProblem(form, body.viewer.isManager, body.viewer.led)?.let { return refuse(it) }
        val sent = form.copy(time = JovenesText.trim(form.time))
        val stored = stored
        val request = if (stored != null) {
            val rev = stored.rev ?: return refuse(PlannerCopy.REOPEN_TO_EDIT)
            PlannerWriteRequest.Update(stored.token, PlannerUpdateBody(rev, stored.date, PlannerForm.Group(sent)))
        } else {
            PlannerWriteRequest.Create(PlannerCreateBody(token, PlannerForm.Group(sent)))
        }
        // Who hears about it is the server's to work out from its groups, so no number (the iPhone's `PublishedEnd.meeting`).
        val publishes = if (form.published && stored?.published != true) PublishedResult.meeting("Reunión publicada", form.title, form.date, form.time) else null
        run(request, created = stored == null, deleting = false, date = form.date, publishes = publishes, published = form.published)
    }
}

/**
 * The program editor (D3, D7): every step's place (ADR-0104), the parts' people, «Ya llenó», free lines, «Agregar línea» to the program's
 * `max`. Opened from the planner ([Calls.planner]) or from a meeting whose `programEditable` is true ([Calls.meeting]).
 */
class ProgramEditor(
    private val calls: Calls,
    private val token: String,
    private val date: String,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
) {
    /** Where the editor reads and writes, and what it reads again after. */
    class Calls(
        val load: suspend (token: String, date: String) -> PlannerRead<PlannerProgram>,
        val write: suspend (PlannerWriteRequest) -> PlannerWrite,
        /** After a landed, stale, gone or unknown write. */
        val after: suspend () -> Unit,
        val lostAccess: suspend () -> Unit,
    ) {
        companion object {
            fun planner(controller: JovenesPlannerController): Calls = Calls(
                load = { t, d -> controller.program(t, d) },
                write = { controller.write(it) },
                after = { controller.reload() },
                lostAccess = { controller.lostAccess() },
            )

            /** From J1's meeting page: the member side's store reads again; a lost account goes as on «Mi parte». */
            fun meeting(api: ApiClient, app: AppController, store: MinistryStore<JovenesBody>): Calls = Calls(
                load = { t, d -> plannerGuarded(app, PlannerRead.Failed) { api.jovenesProgram(t, d) } },
                write = { request -> plannerGuarded(app, PlannerWrite.Unknown) { api.jovenesPlannerWrite(request) } },
                after = { store.reload() },
                lostAccess = {
                    store.lostAccess()
                    app.reload()
                },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data object Loaded : Phase
        data class Failed(val line: String) : Phase
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val program: PlannerProgram? = null,
        val lines: List<PlannerLine> = emptyList(),
        val opened: List<PlannerLine> = emptyList(),
        /** Every step's ref, first to last ([ProgramOrder]). */
        val order: List<String> = emptyList(),
        val openedOrder: List<String> = emptyList(),
        val message: String? = null,
        val saving: Boolean = false,
        /** An unknown save: «Guardar programa» stays off until the sheet is closed. */
        val settled: Boolean = false,
        /** The editor closes (its toast already went). */
        val closed: Boolean = false,
    ) {
        val dirty: Boolean get() = lines != opened || order != openedOrder
        val locked: Boolean get() = saving || settled
        /** The part lines' indices, in order. */
        val partIndices: List<Int> get() = lines.indices.filter { lines[it].part != null }
        /** The free lines' indices, in the order they are drawn. */
        val freeIndices: List<Int> get() = order.mapNotNull { ProgramOrder.line(it) }.filter { it in lines.indices }
        /** The steps to show in «Orden del programa»; none when the server does not know the order, or there is nothing to move. */
        val steps: List<PlannerStep>
            get() {
                val fixed = program?.steps ?: return emptyList()
                if (order.size < 2) return emptyList()
                return order.map { ref ->
                    val i = ProgramOrder.line(ref)
                    PlannerStep(ref, if (i != null) lines.getOrNull(i)?.label.orEmpty().trim() else fixed.firstOrNull { it.ref == ref }?.label.orEmpty())
                }
            }
        val canAddLine: Boolean get() = program != null && lines.size < program.max
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    suspend fun loadIfNeeded() {
        if (_state.value.program == null) load()
    }

    suspend fun load() {
        _state.update { it.copy(phase = Phase.Loading) }
        when (val answer = calls.load(token, date)) {
            is PlannerRead.Loaded -> _state.update {
                val order = ProgramOrder.opened(answer.body)
                it.copy(phase = Phase.Loaded, program = answer.body, lines = answer.body.lines, opened = answer.body.lines, order = order, openedOrder = order)
            }
            PlannerRead.Gone -> {
                toast(AppToast.bad(PlannerCopy.GONE))
                calls.after()
                _state.update { it.copy(closed = true) }
            }
            is PlannerRead.NotAllowed -> _state.update { it.copy(phase = Phase.Failed(answer.line)) }
            PlannerRead.Unavailable -> {
                _state.update { it.copy(phase = Phase.Failed(JovenesCopy.UNAVAILABLE)) }
                calls.lostAccess()
            }
            PlannerRead.Failed -> _state.update { it.copy(phase = Phase.Failed(PlannerCopy.PROGRAM_FAILED)) }
        }
    }

    private fun lines(change: (List<PlannerLine>) -> List<PlannerLine>) {
        if (_state.value.locked) return
        _state.update { it.copy(lines = change(it.lines)) }
    }

    /** One line's change; a line that has gone is left alone. */
    fun update(index: Int, change: (PlannerLine) -> PlannerLine) = lines { all ->
        if (index !in all.indices) all else all.toMutableList().also { it[index] = change(all[index]) }
    }

    /** «Qué» (60) and «Nota» (300) on a free line, as the fields clip them. */
    fun setLabel(index: Int, text: String) = update(index) { it.copy(label = JovenesText.clip(JovenesText.oneLine(text), 60)) }

    fun setNote(index: Int, text: String) = update(index) { it.copy(note = JovenesText.clip(JovenesText.oneLine(text), 300)) }

    fun pick(index: Int, choice: PlannerChoice) = update(index) { it.copy(member = PlannerChoice.member(choice)) }

    fun pickSecond(index: Int, choice: PlannerChoice) = update(index) { it.copy(member2 = PlannerChoice.member(choice)) }

    fun addLine() {
        if (_state.value.locked) return
        _state.update { if (it.canAddLine) it.copy(lines = it.lines + PlannerLine.blank(), order = ProgramOrder.adding(it.lines.size, it.order)) else it }
    }

    fun removeLine(index: Int) {
        if (_state.value.locked) return
        _state.update {
            if (index !in it.lines.indices) return@update it
            it.copy(lines = it.lines.filterIndexed { i, _ -> i != index }, order = ProgramOrder.removing(index, it.order))
        }
    }

    /** The step [ref] goes [by] places down the program (up when negative). */
    fun step(ref: String, by: Int) = order { all -> ProgramOrder.move(all, all.indexOf(ref), all.indexOf(ref) + by) }

    /** The step [moving] takes the place of [target], as a drag passes over it. */
    fun moveStep(moving: String, target: String) = order { all -> ProgramOrder.move(all, all.indexOf(moving), all.indexOf(target)) }

    private fun order(change: (List<String>) -> List<String>) {
        if (_state.value.locked) return
        _state.update { it.copy(order = change(it.order)) }
    }

    fun close(): SheetClose {
        val s = _state.value
        return if (s.dirty && !s.settled) SheetClose.AskDiscard else SheetClose.Close
    }

    suspend fun save() {
        val s = _state.value
        val program = s.program ?: return
        if (s.saving || s.settled) return
        PlannerChecks.twice(s.lines)?.let { twice ->
            _state.update { it.copy(message = twice) }
            return
        }
        val rev = program.rev ?: run {
            _state.update { it.copy(message = PlannerCopy.PROGRAM_REOPEN) }
            return
        }
        _state.update { it.copy(saving = true, message = null) }
        val write = calls.write(PlannerWriteRequest.Program(token, PlannerProgramBody(rev, program.date, s.lines, s.order.takeIf { program.steps != null })))
        _state.update { it.copy(saving = false) }
        fun closeWith(line: AppToast) {
            toast(line)
            _state.update { it.copy(closed = true) }
            launch { calls.after() }
        }
        when (write) {
            is PlannerWrite.Saved -> closeWith(AppToast.good(PlannerCopy.PROGRAM_SAVED))
            PlannerWrite.Stale, PlannerWrite.AlreadyCreated -> closeWith(AppToast.bad(PlannerCopy.STALE))
            PlannerWrite.Gone -> closeWith(AppToast.bad(PlannerCopy.GONE))
            is PlannerWrite.NotAllowed -> _state.update { it.copy(message = write.line) }
            is PlannerWrite.Refused -> _state.update { it.copy(message = write.line) }
            PlannerWrite.NotRun -> _state.update { it.copy(message = PlannerCopy.NOT_RUN) }
            PlannerWrite.NoAccess -> {
                _state.update { it.copy(message = JovenesCopy.UNAVAILABLE) }
                calls.lostAccess()
            }
            PlannerWrite.Unknown -> {
                _state.update { it.copy(settled = true, message = PlannerCopy.UNKNOWN_EDIT) }
                calls.after()
            }
        }
    }
}

/**
 * A meeting opened from the planner or the Calendario by token (D3b): J1's page and «Mi parte» over the by-token door, so
 * a draft opens too. The [store] is the member page's; [gone] turns true when the meeting is not there for this reader
 * any more (the page says [JovenesCopy.GONE] and goes back).
 */
class PlannedMeeting(read: suspend () -> PlannerRead<JovenesBody>, now: () -> Long = System::currentTimeMillis) {
    private val _gone = MutableStateFlow(false)
    val gone: StateFlow<Boolean> = _gone.asStateFlow()

    val store: MinistryStore<JovenesBody> = MinistryStore(
        read = {
            val answer = read()
            _gone.value = answer == PlannerRead.Gone
            answer.asCalendarRead()
        },
        today = { it.today },
        now = now,
    )

    companion object {
        fun live(api: ApiClient, app: AppController, token: String, date: String): PlannedMeeting =
            PlannedMeeting({ plannerGuarded(app, PlannerRead.Failed) { api.jovenesMeeting(token, date) } })
    }
}
