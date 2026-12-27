package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

// «Clases del grupo» (J2b D1, D6), the iPhone's JovenesClassesController and the non-drawing logic of
// JovenesClassesViews.swift: one group's rosters, «Hecho», and the four sheets (a class, «Nuevo libro», «Recorrer»,
// «Cambiar con…»). Held in memory only, by the planner screen: the marked days a reader may see go when the screen goes.

sealed interface JovenesClassesPhase {
    data object Loading : JovenesClassesPhase
    data class Loaded(val body: ClassesBody) : JovenesClassesPhase
    /** 403 `not_allowed`: no group of this account's is one it plans the classes of, in the server's words. */
    data class NotAllowed(val line: String) : JovenesClassesPhase
    /** The guard's 403 or the rollout's 404: this account no longer plans Jóvenes. */
    data object Unavailable : JovenesClassesPhase
    data object Failed : JovenesClassesPhase
}

data class JovenesClassesState(
    val phase: JovenesClassesPhase = JovenesClassesPhase.Loading,
    /** A read failed while a group was on screen: it stays, and a line says so. */
    val reloadFailed: Boolean = false,
    /** Another group was asked for and its read is on the way. */
    val moving: Boolean = false,
    /** The roster on screen (its series); null = the first, as the web's `picked`. */
    val picked: String? = null,
    /** «Anteriores» unfolded. */
    val showPast: Boolean = false,
    /** The class whose «Hecho» is on the way: every box waits for it (A9), and its card greys. */
    val ticking: String? = null,
) {
    val body: ClassesBody? get() = (phase as? JovenesClassesPhase.Loaded)?.body
    /** The roster the section shows. */
    val roster: ClassRoster? get() = body?.roster(picked)
}

/** Which class sheet is open. Each carries the body as it was when the sheet opened, so a later read never blanks it. */
sealed interface ClassesSheet {
    val id: String

    data class Klass(val form: ClassForm, val stored: ClassCard?, val token: String, val body: ClassesBody) : ClassesSheet {
        override val id: String get() = "class-$token"
    }

    data class Book(val form: BookForm, val body: ClassesBody) : ClassesSheet {
        override val id: String get() = "book"
    }

    data class Shift(val card: ClassCard) : ClassesSheet {
        override val id: String get() = "shift-${card.token}"
    }

    data class Swap(val card: ClassCard, val candidates: List<ClassCard>) : ClassesSheet {
        override val id: String get() = "swap-${card.token}"
    }
}

class JovenesClassesController(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val load: suspend (group: String?) -> PlannerRead<ClassesBody>,
        val preview: suspend (token: String) -> PlannerRead<ShiftPreview>,
        val write: suspend (ClassWriteRequest) -> PlannerWrite,
        val book: suspend (BookChunkBody) -> BookAnswer,
        val refreshMe: suspend () -> Unit,
    ) {
        companion object {
            /** The real doors. A session that ended mid-call goes to sign-in; a write then reads as unknown. */
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                load = { group -> plannerGuarded(app, PlannerRead.Failed) { api.jovenesClasses(group) } },
                preview = { token -> plannerGuarded(app, PlannerRead.Failed) { api.jovenesShiftPreview(token) } },
                write = { request -> plannerGuarded(app, PlannerWrite.Unknown) { api.jovenesClassWrite(request) } },
                book = { body -> plannerGuarded(app, BookAnswer.Unknown) { api.jovenesBookChunk(body) } },
                refreshMe = { app.reload() },
            )
        }
    }

    private val _state = MutableStateFlow(JovenesClassesState())
    val state: StateFlow<JovenesClassesState> = _state.asStateFlow()
    private var loadedAt: Long? = null
    private var started = false
    /** The group asked for; null until the first answer names the first plannable one. */
    private var wanted: String? = null
    /** The newest read: an older one that lands late never replaces it. */
    private var reads = 0

    val body: ClassesBody? get() = _state.value.body

    suspend fun loadIfNeeded() {
        if (started) return
        started = true
        reload()
    }

    /** Reads the group on screen again. True when this read's answer is the one on screen now. */
    suspend fun reload(): Boolean = read(wanted)

    /** The group chips. */
    suspend fun show(group: String) {
        // A «Hecho» on the way rereads the group on screen when it lands; a switch now would be superseded by it.
        if (group == body?.group || _state.value.ticking != null) return
        _state.update { it.copy(moving = true) }
        val landed = read(group)
        _state.update { if (landed) it.copy(picked = null, showPast = false, moving = false) else it.copy(moving = false) }
    }

    private suspend fun read(group: String?): Boolean {
        val read = ++reads
        val answer = calls.load(group)
        if (read != reads) return false
        return when (answer) {
            is PlannerRead.Loaded -> {
                _state.update { it.copy(phase = JovenesClassesPhase.Loaded(answer.body), reloadFailed = false) }
                wanted = answer.body.group
                loadedAt = now()
                true
            }
            is PlannerRead.NotAllowed -> {
                // The group asked for is no longer one this person plans (a leader who stopped leading it): the first
                // one they still plan, once.
                if (group != null) {
                    wanted = null
                    read(null)
                } else {
                    _state.update { it.copy(phase = JovenesClassesPhase.NotAllowed(answer.line)) }
                    false
                }
            }
            PlannerRead.Unavailable -> {
                _state.update { it.copy(phase = JovenesClassesPhase.Unavailable) }
                calls.refreshMe()
                false
            }
            PlannerRead.Failed, PlannerRead.Gone -> {
                _state.update { if (it.phase is JovenesClassesPhase.Loaded) it.copy(reloadFailed = true) else it.copy(phase = JovenesClassesPhase.Failed) }
                false
            }
        }
    }

    /** «Intentar de nuevo»: the skeleton while it tries. */
    suspend fun retry() {
        _state.update { it.copy(phase = JovenesClassesPhase.Loading) }
        reload()
    }

    /** Back in the foreground: five minutes, or another CDMX day than the answer's `today` (J1's rule). */
    suspend fun refreshIfStale() {
        val body = body ?: return
        val at = loadedAt ?: return
        if (ministryStale(at, body.today, now())) reload()
    }

    /** The «Rol» menu. */
    fun pick(series: String) = _state.update { it.copy(picked = series, showPast = false) }

    fun togglePast() = _state.update { it.copy(showPast = !it.showPast) }

    // The sheets a card or a button opens.

    /** «Nueva clase» (the web's `openClass(null)`): the roster on screen, today's date, the group's defaults. */
    fun newClassSheet(): ClassesSheet? {
        val body = body ?: return null
        return ClassesSheet.Klass(body.newClass.copy(series = body.roster(_state.value.picked)?.series ?: ""), null, newPlannerToken(), body)
    }

    fun newBookSheet(): ClassesSheet? = body?.let { ClassesSheet.Book(it.newBook, it) }

    fun editSheet(card: ClassCard): ClassesSheet? = body?.let { ClassesSheet.Klass(card.form, card, card.token, it) }

    fun swapSheet(card: ClassCard): ClassesSheet? {
        val roster = body?.roster(_state.value.picked) ?: return null
        return ClassesSheet.Swap(card, ClassesChecks.swapCandidates(roster, card))
    }

    suspend fun preview(token: String): PlannerRead<ShiftPreview> = calls.preview(token)

    suspend fun write(request: ClassWriteRequest): PlannerWrite = calls.write(request)

    suspend fun book(body: BookChunkBody): BookAnswer = calls.book(body)

    /**
     * The card's «Hecho» (D4c): one door, no optimistic flip; the card greys until the roster is read again. A lost answer
     * is never repeated (a repeat could undo it): the roster is read instead.
     */
    suspend fun toggleDone(card: ClassCard, toast: (AppToast) -> Unit) {
        val s = _state.value
        val rev = card.rev ?: return
        if (s.ticking != null || s.moving || card.isGap) return
        _state.update { it.copy(ticking = card.token) }
        try {
            when (val answer = write(ClassWriteRequest.Done(card.token, ClassDoneBody(rev, card.date, !card.done)))) {
                is PlannerWrite.Saved, PlannerWrite.AlreadyCreated -> reload()
                PlannerWrite.Stale -> {
                    toast(AppToast.bad(ClassesCopy.STALE))
                    reload()
                }
                PlannerWrite.Gone -> {
                    toast(AppToast.bad(ClassesCopy.GONE))
                    reload()
                }
                is PlannerWrite.NotAllowed -> toast(AppToast.bad(answer.line))
                is PlannerWrite.Refused -> toast(AppToast.bad(answer.line))
                PlannerWrite.NotRun -> toast(AppToast.bad(PlannerCopy.NOT_RUN))
                PlannerWrite.Unknown -> {
                    toast(AppToast.bad(ClassesCopy.UNKNOWN_WRITE))
                    reload()
                }
                PlannerWrite.NoAccess -> lostAccess()
            }
        } finally {
            _state.update { it.copy(ticking = null) }
        }
    }

    /** A write door said Jóvenes is no longer this account's (the guard's 403 or the rollout's 404). */
    suspend fun lostAccess() {
        _state.update { it.copy(phase = JovenesClassesPhase.Unavailable) }
        calls.refreshMe()
    }

    /** A landed class or book: the roster it went to shows when the group is read again. */
    fun showRoster(series: String) = _state.update { it.copy(picked = series) }

    companion object {
        fun fixture(state: JovenesClassesState): JovenesClassesController = JovenesClassesController(
            Calls({ PlannerRead.Failed }, { PlannerRead.Failed }, { PlannerWrite.Unknown }, { BookAnswer.Unknown }, {}),
        ).also { it._state.value = state }
    }
}

/** A sheet's status (the iPhone's `ClassSheetState`). */
data class ClassSheetStatus(
    val message: String? = null,
    val saving: Boolean = false,
    val confirmDelete: Boolean = false,
    /** An unknown create: the form is frozen, «Intentar de nuevo» repeats it with the same token. */
    val frozen: Boolean = false,
    /** An unknown edit or delete: «Guardar» stays off until the sheet is closed. */
    val settled: Boolean = false,
    /** This save published the class: the sheet says so in the form's place, and «Listo» closes it. */
    val published: PublishedResult? = null,
    /** The sheet closes (its toast already went). */
    val closed: Boolean = false,
) {
    val locked: Boolean get() = saving || frozen || settled || published != null
}

/** The class sheet: Rol with the group's rosters as suggestions, Fecha, Hora, Título, Tipo, Responsable, Lugar, Notas. */
class ClassSheet(
    private val controller: JovenesClassesController,
    val body: ClassesBody,
    form: ClassForm,
    val stored: ClassCard?,
    val token: String,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
) {
    data class State(val form: ClassForm, val opened: ClassForm, val status: ClassSheetStatus = ClassSheetStatus()) {
        val dirty: Boolean get() = form != opened
    }

    private val _state = MutableStateFlow(State(form, form))
    val state: StateFlow<State> = _state.asStateFlow()

    /** The group's other rosters, offered under «Rol» (the web's suggestions). */
    val suggestions: List<String> get() = body.rosters.map { it.series }.filter { it != JovenesText.trim(_state.value.form.series) }

    fun edit(change: (ClassForm) -> ClassForm) {
        if (_state.value.status.locked) return
        _state.update { it.copy(form = change(it.form)) }
    }

    fun pick(choice: PlannerChoice) = edit { it.copy(responsable = it.responsable.picked(choice)) }

    fun type(name: String) = edit { it.copy(responsable = it.responsable.copy(name = PlannerPeople.typed(name))) }

    fun askDelete(asking: Boolean) = _state.update { it.copy(status = it.status.copy(confirmDelete = asking)) }

    /** «Cancelar»: a create we could not confirm may have landed, so the roster is read before closing. */
    fun close(): SheetClose {
        val s = _state.value
        if (s.dirty && !s.status.frozen && !s.status.settled && s.status.published == null) return SheetClose.AskDiscard
        if (s.status.frozen) launch { controller.reload() }
        return SheetClose.Close
    }

    private fun refuse(line: String) = _state.update { it.copy(status = it.status.copy(message = line)) }

    /** Acts on a sheet's end: close with a toast and a fresh read, stay with words, or the account lost Jóvenes. */
    private suspend fun apply(end: PlannerSheetEnd, published: PublishedResult? = null) {
        when (end) {
            is PlannerSheetEnd.Close -> {
                if (published == null) toast(end.toast)
                launch { controller.reload() }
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

    suspend fun save() {
        val s = _state.value
        if (s.status.saving) return
        ClassesChecks.classProblem(s.form)?.let { return refuse(it) }
        val sent = s.form.copy(time = JovenesText.trim(s.form.time))
        val stored = stored
        val request = if (stored != null) {
            val rev = stored.rev ?: return refuse(ClassesCopy.NO_REV)
            ClassWriteRequest.Update(stored.token, ClassUpdateBody(rev, stored.date, sent))
        } else {
            ClassWriteRequest.Create(ClassCreateBody(token, sent))
        }
        _state.update { it.copy(status = it.status.copy(saving = true, message = null)) }
        val write = controller.write(request)
        _state.update { it.copy(status = it.status.copy(saving = false)) }
        val end = ClassesEnd.sheet(write, created = stored == null, deleting = false, published = sent.published)
        if (end is PlannerSheetEnd.Close && write is PlannerWrite.Saved) controller.showRoster(JovenesText.trim(sent.series))
        // A day with no class publishes nothing (the iPhone's `PublishedEnd.lesson`); who hears about it is the server's
        // to work out, so no number.
        val publishes = write is PlannerWrite.Saved && sent.published && stored?.published != true && sent.track != ClassTrack.SinClase
        apply(end, if (publishes) PublishedResult.meeting("Clase publicada", sent.title, sent.date, sent.time) else null)
    }

    /** «Sí, borrar»: J2a's meeting DELETE. */
    suspend fun remove() {
        val stored = stored ?: return
        if (_state.value.status.saving) return
        val rev = stored.rev ?: return refuse(ClassesCopy.NO_REV)
        _state.update { it.copy(status = it.status.copy(saving = true, message = null)) }
        val write = controller.write(ClassWriteRequest.Delete(stored.token, PlannerDeleteBody(rev)))
        _state.update { it.copy(status = it.status.copy(saving = false)) }
        apply(ClassesEnd.sheet(write, created = false, deleting = true))
    }
}

/**
 * «Nuevo libro» (D4d, D5, A2–A4): the form, the rows it will create, and the run. Tokens are minted once, on the first
 * «Crear clases»; from then the form is frozen and every retry names the same classes.
 */
class BookSheet(
    private val controller: JovenesClassesController,
    val body: ClassesBody,
    form: BookForm,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
    private val mint: () -> String = ::newPlannerToken,
) {
    data class State(
        val form: BookForm,
        val opened: BookForm,
        val run: BookRun? = null,
        /** Rows known stored (ticked in the list). */
        val created: Int = 0,
        val message: String? = null,
        val sending: Boolean = false,
        /** The whole book went out published: the sheet says so, and «Listo» closes it. */
        val published: PublishedResult? = null,
        val closed: Boolean = false,
    ) {
        val dirty: Boolean get() = form != opened
        /** The tokens exist: the form no longer changes (a retry must name the same rows). */
        val frozen: Boolean get() = run != null
        val locked: Boolean get() = frozen || sending
        /** The rows the list shows before «Crear», only for a form with no problem. */
        val rows: List<ClassForm> get() = if (ClassesChecks.bookProblem(form) == null) ClassesChecks.bookRows(form) else emptyList()
    }

    private val _state = MutableStateFlow(State(form, form))
    val state: StateFlow<State> = _state.asStateFlow()

    /** The names the list gives each row's responsable. */
    val peopleNames: Map<String, String> = LinkedHashMap<String, String>().also { m -> body.people.forEach { m.putIfAbsent(it.token, it.name) } }

    fun edit(change: (BookForm) -> BookForm) {
        if (_state.value.locked) return
        _state.update { it.copy(form = change(it.form)) }
    }

    fun pick(index: Int, choice: PlannerChoice) = edit { f ->
        if (index !in f.rotation.indices) f else f.copy(rotation = f.rotation.toMutableList().also { it[index] = ClassPick.of(choice) })
    }

    fun type(index: Int, name: String) = edit { f ->
        if (index !in f.rotation.indices) f else f.copy(rotation = f.rotation.toMutableList().also { it[index] = it[index].copy(name = PlannerPeople.typed(name)) })
    }

    /** ↑ on a rotation row. */
    fun moveUp(index: Int) = edit { f ->
        if (index <= 0 || index !in f.rotation.indices) f else f.copy(rotation = f.rotation.toMutableList().also { val a = it[index]; it[index] = it[index - 1]; it[index - 1] = a })
    }

    /** «Quitar»: the last responsable stays. */
    fun remove(index: Int) = edit { f -> if (f.rotation.size <= 1 || index !in f.rotation.indices) f else f.copy(rotation = f.rotation.filterIndexed { i, _ -> i != index }) }

    fun addResponsable() = edit { f -> if (f.rotation.size >= ClassesChecks.MAX_NEW_CLASSES) f else f.copy(rotation = f.rotation + ClassPick.NOBODY) }

    /**
     * «Cancelar» / «Cerrar». A book that stopped part way (or whose answer was lost) may have created classes: they show,
     * so nobody starts it again with fresh tokens and duplicates it.
     */
    fun close(): SheetClose {
        val s = _state.value
        if (s.published != null) return SheetClose.Close
        val run = s.run
        if (run == null && s.dirty) return SheetClose.AskDiscard
        if (run != null && (run.created > 0 || run.sawUnknown)) {
            controller.showRoster(JovenesText.trim(s.form.series))
            launch { controller.reload() }
        }
        return SheetClose.Close
    }

    /** «Crear clases» / «Intentar de nuevo»: chunk after chunk until the run says to stop. */
    suspend fun create() {
        if (_state.value.sending) return
        if (_state.value.run == null) {
            ClassesChecks.bookProblem(_state.value.form)?.let { problem ->
                _state.update { it.copy(message = problem) }
                return
            }
            val clean = _state.value.form.let { it.copy(time = JovenesText.trim(it.time)) }
            // One token per row, minted ONCE: the form freezes, and every retry names the same classes.
            _state.update { it.copy(form = clean, run = BookRun(ClassesChecks.bookRows(clean).map { mint() })) }
        }
        val current = _state.value.run ?: return
        _state.update { it.copy(sending = true, message = null) }
        try {
            var from = current.created
            while (true) {
                val form = _state.value.form
                val answer = controller.book(BookChunkBody(form, current.tokens, from))
                val step = current.land(answer)
                _state.update { it.copy(created = current.created) }
                when (step) {
                    is BookRun.Step.Next -> from = step.from
                    is BookRun.Step.Finished -> {
                        val published = if (form.published) ClassesCopy.bookPublished(step.count) else null
                        if (published == null) toast(AppToast.good(ClassesCopy.booked(step.count)))
                        controller.showRoster(JovenesText.trim(form.series))
                        launch { controller.reload() }
                        _state.update { it.copy(published = published, closed = published == null) }
                        return
                    }
                    is BookRun.Step.Stopped -> {
                        _state.update { it.copy(message = step.line) }
                        return
                    }
                    is BookRun.Step.Unfrozen -> {
                        _state.update { it.copy(run = null, created = 0, message = step.line) }
                        return
                    }
                    BookRun.Step.Lost -> {
                        _state.update { it.copy(message = JovenesCopy.UNAVAILABLE) }
                        controller.lostAccess()
                        return
                    }
                }
            }
        } finally {
            _state.update { it.copy(sending = false) }
        }
    }
}

/** «No hubo clase: recorrer» (D3, D4e): the server's preview, then one shift. */
class ShiftSheet(
    private val controller: JovenesClassesController,
    val card: ClassCard,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
) {
    data class State(
        /** Null while the preview is read. */
        val preview: PlannerRead<ShiftPreview>? = null,
        val message: String? = null,
        val sending: Boolean = false,
        val closed: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** On open, and on «Intentar de nuevo» after a failed read. */
    suspend fun load() {
        _state.update { it.copy(preview = null) }
        val preview = controller.preview(card.token)
        _state.update { it.copy(preview = preview) }
    }

    /** «Recorrer». */
    suspend fun confirm() {
        val s = _state.value
        val p = (s.preview as? PlannerRead.Loaded)?.body ?: return
        val rev = p.rev ?: return
        if (s.sending) return
        _state.update { it.copy(sending = true, message = null) }
        val write = controller.write(ClassWriteRequest.Shift(card.token, ClassShiftBody(rev, card.date, p.marker, p.moves.map { it.token })))
        _state.update { it.copy(sending = false) }
        when (val end = ClassesEnd.action(write, ClassesCopy.SHIFTED)) {
            is PlannerSheetEnd.Close -> {
                toast(end.toast)
                launch { controller.reload() }
                _state.update { it.copy(closed = true) }
            }
            is PlannerSheetEnd.Stay -> _state.update { it.copy(message = end.line) }
            is PlannerSheetEnd.Frozen -> _state.update { it.copy(message = end.line) }
            is PlannerSheetEnd.Settled -> _state.update { it.copy(message = end.line) }
            PlannerSheetEnd.Lost -> {
                controller.lostAccess()
                _state.update { it.copy(closed = true) }
            }
        }
    }
}

/** «Cambiar con…» (D4f): the roster's other open classes; pick one, «Cambiar». */
class SwapSheet(
    private val controller: JovenesClassesController,
    val card: ClassCard,
    val candidates: List<ClassCard>,
    private val toast: (AppToast) -> Unit,
    private val launch: (suspend () -> Unit) -> Unit,
) {
    data class State(val chosen: ClassCard? = null, val message: String? = null, val sending: Boolean = false, val closed: Boolean = false)

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    fun choose(other: ClassCard) {
        if (_state.value.sending) return
        _state.update { it.copy(chosen = other) }
    }

    suspend fun confirm() {
        val s = _state.value
        val other = s.chosen ?: return
        if (s.sending) return
        val rev = card.rev
        val otherRev = other.rev
        if (rev == null || otherRev == null) {
            _state.update { it.copy(message = ClassesCopy.NO_REV) }
            return
        }
        _state.update { it.copy(sending = true, message = null) }
        val body = ClassSwapBody(rev, card.date, ClassSwapBody.Other(other.token, otherRev, other.date))
        val write = controller.write(ClassWriteRequest.Swap(card.token, body))
        _state.update { it.copy(sending = false) }
        when (val end = ClassesEnd.action(write, ClassesCopy.SWAPPED)) {
            is PlannerSheetEnd.Close -> {
                toast(end.toast)
                launch { controller.reload() }
                _state.update { it.copy(closed = true) }
            }
            is PlannerSheetEnd.Stay -> _state.update { it.copy(message = end.line) }
            is PlannerSheetEnd.Frozen -> _state.update { it.copy(message = end.line) }
            is PlannerSheetEnd.Settled -> _state.update { it.copy(message = end.line) }
            PlannerSheetEnd.Lost -> {
                controller.lostAccess()
                _state.update { it.copy(closed = true) }
            }
        }
    }
}
