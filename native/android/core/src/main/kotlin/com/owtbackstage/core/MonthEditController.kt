package com.owtbackstage.core

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

// «Editar mes»'s calls and sheets (ADR-0091 A-M3; the iPhone's Views/MonthEditController.swift). `MonthEditState`
// decides what every answer does; this object runs the calls one at a time, builds each admin action as one step, and
// keeps which sheet is up, so the month screen and the pushed service page share one draft and one bar.
//
// Sheets: one at a time. [MonthEditController.present] over an open sheet closes it first (its lookup is dropped) and
// shows the next; [MonthEditController.close] closes it and then runs what comes next. The screen calls
// [MonthEditController.dismissed] when the person swipes a sheet away.

/** A place to fill: the candidate picker's input. */
data class MonthSeatOpen(
    val service: String,
    val row: String,
    val label: String,
    val dayLine: String,
    /** Who already holds this row: never offered again. */
    val seated: Set<String>,
    /** «Cambiar por otra persona»: who leaves when the pick goes in, in the same step. */
    val replacing: MonthBoard.Member? = null,
) {
    companion object {
        /** «Añadir» on a seat of [service]. */
        fun of(service: MonthBoard.Service, seat: MonthBoard.Seat, replacing: MonthBoard.Member? = null): MonthSeatOpen = MonthSeatOpen(
            service.service, seat.row, seat.label, service.label.capitalizedFirst(), seat.members.map { it.token }.toSet(), replacing,
        )
    }
}

/** A seated person: the person sheet's input. */
data class MonthPersonOpen(val service: MonthBoard.Service, val seat: MonthBoard.Seat, val member: MonthBoard.Member)

/** A rule question before a step goes in (a pick whose candidate breaks a known rule). */
data class MonthRuleQuestion(
    val title: String,
    val lead: String,
    val rules: List<String>,
    val yes: String,
    val no: String,
    /** The step «yes» adds. */
    val step: MonthStep,
)

/** The copy's result, to confirm before it becomes a step (D8). */
data class MonthCopyOpen(val label: String, val edits: List<MonthEdit>, val skipped: List<MonthCheckAnswer.Copy.Skipped>)

sealed interface MonthSheet {
    data class Candidates(val open: MonthSeatOpen, val number: Int) : MonthSheet
    data class Person(val open: MonthPersonOpen) : MonthSheet
    data class Targets(val open: MonthPersonOpen, val number: Int) : MonthSheet
    data class Question(val question: MonthRuleQuestion) : MonthSheet
    /** The state's own question (`MonthEditState.ask`). */
    data object Ask : MonthSheet
    data class Header(val service: String) : MonthSheet
    data object ConfirmSave : MonthSheet
    data object Actions : MonthSheet
    data object Create : MonthSheet
    data class Swap(val first: String?) : MonthSheet
    data object Deletes : MonthSheet
    data object Fairness : MonthSheet
    data object NewRow : MonthSheet
    data object Fill : MonthSheet
    data class Copy(val open: MonthCopyOpen) : MonthSheet
    data object Rules : MonthSheet
    data class PersonMonth(val token: String) : MonthSheet
    data class MoveMonth(val service: String, val date: String) : MonthSheet

    val id: String
        get() = when (this) {
            is Candidates -> "candidates|${open.service}|${open.row}|$number"
            is Person -> "person|${open.service.service}|${open.seat.row}|${open.member.token}"
            is Targets -> "targets|$number|${open.service.service}|${open.seat.row}|${open.member.token}"
            is Question -> "question|${question.title}|${question.lead}"
            Ask -> "ask"
            is Header -> "header|$service"
            ConfirmSave -> "confirmSave"
            Actions -> "actions"
            Create -> "create"
            is Swap -> "swap|${first ?: ""}"
            Deletes -> "deletes"
            Fairness -> "fairness"
            NewRow -> "newRow"
            Fill -> "fill"
            is Copy -> "copy|${open.label}"
            Rules -> "rules"
            is PersonMonth -> "personMonth|$token"
            is MoveMonth -> "moveMonth|$service|$date"
        }
}

/**
 * «Editar mes» (A-M3): the month on screen, its draft, its sheets and its calls. [today] is Mexico City's
 * (`YYYY-MM-DD`): the server's last `today`, else the phone's clock read there; the month opened first is its month.
 */
class MonthEditController(
    val today: String,
    internal val calls: Calls,
    /** The wait before one more read after a partial save whose rest may still land (10 s); tests skip it. */
    private val pause: suspend (Long) -> Unit = { delay(it) },
) {
    class Calls(
        val check: suspend (body: String) -> MonthCheckOutcome,
        val save: suspend (body: String) -> MonthSaveOutcome,
        val create: suspend (body: String) -> MonthCreateOutcome,
        val swap: suspend (body: String) -> MonthSwapOutcome,
        val deletesCheck: suspend (body: String) -> MonthDeletesCheckOutcome,
        val delete: suspend (body: String) -> MonthDeleteOutcome,
        val fairness: suspend (month: String) -> MonthFairnessOutcome,
        val register: suspend (body: String) -> MonthRegisterOutcome,
        /** After a write to a month landed: the app's lists read again, with the toast the screen chose. */
        val changed: suspend (toast: AppToast?) -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                check = { body -> adminGuarded(app, MonthCheckOutcome.Failed) { api.monthEditCheck(body) } },
                save = { body -> adminGuarded(app, MonthSaveOutcome.Unknown(emptyList())) { api.monthEditSave(body) } },
                create = { body -> adminGuarded(app, MonthCreateOutcome.Unknown) { api.monthCreate(body) } },
                swap = { body -> adminGuarded(app, MonthSwapOutcome.Unknown) { api.monthSwap(body) } },
                deletesCheck = { body -> adminGuarded(app, MonthDeletesCheckOutcome.Failed) { api.monthDeletesCheck(body) } },
                delete = { body -> adminGuarded(app, MonthDeleteOutcome.RepeatSame) { api.monthDelete(body) } },
                fairness = { month -> adminGuarded(app, MonthFairnessOutcome.Failed) { api.monthFairness(month) } },
                register = { body -> adminGuarded(app, MonthRegisterOutcome.Unknown) { api.monthRegister(body) } },
                changed = { toast -> if (toast != null) drafts.edited(toast) else drafts.publicationChanged() },
            )
        }
    }

    data class State(
        val edit: MonthEditState,
        val month: String,
        val sheet: MonthSheet? = null,
        /** The service page pushed over the month (its id; the board is always the draft's). */
        val openService: String? = null,
        /** Counts the steps the admin started: the light haptic. */
        val taps: Int = 0,
        /** Counts the writes the server confirmed: the success haptic. */
        val landed: Int = 0,
        /** «Ver a {nombre} en el mes»: their faces get the ring, the rest dims (UX §3). */
        val highlight: String? = null,
        /** The candidates of the open picker, once they land. */
        val candidates: List<TeamCheckAnswer.Candidate>? = null,
        /** The targets of the open move sheet, once they land. */
        val targets: List<MonthCheckAnswer.Target>? = null,
        /** A step's line that is not the state's (a copy's skipped services, a fill's empty seats). */
        val info: String? = null,
    ) {
        /** The bar shows once the board is there and the draft has anything going on. */
        val showsBar: Boolean get() = edit.board != null && !(edit.steps.isEmpty() && edit.pending == null && !edit.saving && !edit.checking)

        /** Leaving asks first while a draft or an unsettled save would be lost. */
        val asksBeforeLeaving: Boolean get() = !(edit.steps.isEmpty() && edit.pending == null)
    }

    private var edit = MonthEditState(today.take(7), today)
    private var generation = 0
    private val _state = MutableStateFlow(State(edit.copy(), today.take(7)))
    val state: StateFlow<State> = _state.asStateFlow()

    val month: String get() = _state.value.month

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(edit = edit.copy(), month = edit.month)
    }

    /** This month to +3 (D9). */
    val months: List<String> get() = (0..3).map { MonthCalendar.add(today.take(7), it) }

    fun monthLabel(month: String): String = MonthCalendar.label(month, today.take(7))

    // MARK: Sheets

    private fun closing(st: State): State {
        edit.closeLookup()
        return st.copy(sheet = null, candidates = null, targets = null)
    }

    /** Presents [next]; an open sheet closes first (its late lookup is dropped). */
    fun present(next: MonthSheet) {
        publish { st -> (if (st.sheet != null) closing(st) else st).copy(sheet = next) }
    }

    /** Closes the sheet, then runs [then]. */
    suspend fun close(then: (suspend () -> Unit)? = null) {
        if (_state.value.sheet != null) publish { closing(it) }
        then?.invoke()
    }

    /** The person swiped the sheet away. */
    fun dismissed() {
        if (_state.value.sheet != null) publish { closing(it) }
    }

    fun openService(id: String?) = publish { it.copy(openService = id) }

    fun highlight(token: String?) = publish { it.copy(highlight = token) }

    fun setInfo(line: String?) = publish { it.copy(info = line) }

    // MARK: The month

    /** Opens [next] from stored. The caller asks first when a draft would be lost. */
    suspend fun open(next: String) {
        generation += 1
        edit = MonthEditState(next, today)
        publish { it.copy(openService = null, highlight = null, info = null) }
        check(emptyList())
    }

    /** From stored again (after a write, or «Volver a cargar»): the steps go, never replayed. */
    suspend fun reopen() {
        edit.forgetBoards()
        edit.discardSteps()
        check(emptyList())
    }

    /** One board check of [next]; a refused step is dropped and the rest judged again. */
    suspend fun check(next: List<MonthStep>) {
        var list = next
        while (true) {
            val ticket = edit.begin(list)
            publish()
            ticket ?: return
            val asked = generation
            val outcome = calls.check(MonthEditBodies.check(edit.month, ticket.steps.flatMap { it.edits }, incoming = edit.incoming))
            if (asked != generation) return
            val again = edit.land(ticket, outcome)
            publish()
            if (again == null) break
            list = again
        }
        if (edit.ask != null) present(MonthSheet.Ask)
    }

    /** «Intentar de nuevo» after a failed opening: the same steps again. */
    suspend fun retry() = check(edit.steps)

    /** A new step from the admin; false when the draft cannot take one now. */
    suspend fun add(step: MonthStep): Boolean {
        if (!edit.canEdit) return false
        publish { it.copy(taps = it.taps + 1, info = null) }
        check(edit.adding(step))
        return true
    }

    suspend fun undo() {
        if (edit.steps.isEmpty() || edit.inFlight != null || edit.pending != null || edit.saving || edit.ask != null) return
        publish { it.copy(info = null) }
        check(edit.undoing)
    }

    /** «Descartar todos los cambios» (and «Descartar y volver a cargar» after a stale save). */
    suspend fun discard() {
        publish { it.copy(info = null) }
        reopen()
    }

    /** The state's question answered. */
    suspend fun answerAsk(yes: Boolean) {
        close {
            val next = edit.answerAsk(yes)
            publish()
            if (next != null) check(next)
        }
    }

    /** «Revisar de nuevo» after a first-attempt refusal: the line goes, the same steps are checked again. */
    suspend fun checkAgain() {
        edit.clearSaveResult()
        check(edit.steps)
    }

    /** The banner's close button. */
    fun dismissBanner() {
        edit.dismissBanner()
        publish()
    }

    // MARK: Seats

    /** One lookup on the board on screen; null when it did not land (its line is the state's notice). */
    private suspend fun lookup(number: Int, edits: List<MonthEdit>, lookup: MonthLookup): MonthCheckAnswer? {
        val asked = generation
        val outcome = calls.check(MonthEditBodies.check(edit.month, edits, lookup, edit.incoming))
        if (asked != generation) return null
        val answer = edit.landLookup(number, outcome)
        publish()
        return answer
    }

    /** The picker for a place. «Cambiar por otra persona» asks with the leaving person already out. */
    suspend fun openSeat(open: MonthSeatOpen) {
        if (!edit.canEdit) return
        if (_state.value.sheet != null) publish { closing(it) }
        val number = edit.beginLookup()
        publish { it.copy(sheet = MonthSheet.Candidates(open, number), candidates = null) }
        val asked = edit.edits + listOfNotNull(open.replacing?.let { MonthEdit.Clear(open.service, open.row, it.token) })
        val answer = lookup(number, asked, MonthLookup.Seat(open.service, open.row))
        val shown = (_state.value.sheet as? MonthSheet.Candidates)?.number == number
        if (answer != null) {
            if (shown) publish { it.copy(candidates = answer.candidates.orEmpty()) }
        } else if (shown) {
            close()
        }
    }

    suspend fun pick(candidate: TeamCheckAnswer.Candidate, open: MonthSeatOpen) {
        if (candidate.blocked != null) return
        val place = MonthEdit.Place(open.service, open.row, candidate.token, candidate.rule != null)
        val replacing = open.replacing
        val step = if (replacing != null) {
            MonthStep(MonthStep.Kind.Replace, listOf(MonthEdit.Clear(open.service, open.row, replacing.token), place))
        } else {
            MonthStep(MonthStep.Kind.Seat, listOf(place))
        }
        val rule = candidate.rule
        if (rule != null) {
            val instead = replacing?.let { " en lugar de ${it.name}" } ?: ""
            val load = candidate.load
            present(
                MonthSheet.Question(
                    MonthRuleQuestion(
                        title = MonthEditCopy.FORCE_TITLE,
                        lead = "Poner a ${candidate.name} en ${open.label}$instead rompe una regla del planeador. Lleva $load ${if (load == 1) "vez" else "veces"} este mes.",
                        rules = listOf(rule),
                        yes = "Asignar de todos modos",
                        no = "No asignar",
                        step = step,
                    ),
                ),
            )
        } else {
            close { add(step) }
        }
    }

    suspend fun answerQuestion(question: MonthRuleQuestion, yes: Boolean) {
        close { if (yes) add(question.step) }
    }

    suspend fun remove(open: MonthPersonOpen) {
        close { add(MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Clear(open.service.service, open.seat.row, open.member.token)))) }
    }

    suspend fun exchange(a: MonthSeatRef, b: MonthSeatRef) {
        close { add(MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Exchange(a, b, false)))) }
    }

    suspend fun change(open: MonthPersonOpen) {
        close { openSeat(MonthSeatOpen.of(open.service, open.seat, replacing = open.member)) }
    }

    /** «Llevar a otro servicio»: where this person could go, judged on the board on screen (D4c). */
    suspend fun openTargets(open: MonthPersonOpen) {
        close { startTargets(open) }
    }

    private suspend fun startTargets(open: MonthPersonOpen) {
        if (!edit.canEdit) return
        val number = edit.beginLookup()
        publish { it.copy(sheet = MonthSheet.Targets(open, number), targets = null) }
        val answer = lookup(number, edit.edits, MonthLookup.Targets(open.member.token, open.seat.row))
        val shown = (_state.value.sheet as? MonthSheet.Targets)?.number == number
        if (answer != null) {
            if (shown) publish { it.copy(targets = answer.targets.orEmpty()) }
        } else if (shown) {
            close()
        }
    }

    /**
     * A move to a free place, an exchange with who is there, or «Reemplazarlo» (D8). A target whose rule is known in
     * advance asks first, with the step forced (UX §5).
     */
    suspend fun move(open: MonthPersonOpen, target: MonthCheckAnswer.Target, occupant: String?, replace: Boolean) {
        val force = target.rule != null
        val from = MonthSeatRef(open.service.service, open.seat.row, open.member.token)
        val step = if (occupant != null) {
            val there = MonthSeatRef(target.service, target.row, occupant)
            if (replace) {
                MonthStep(MonthStep.Kind.Replace, listOf(MonthEdit.Clear(target.service, target.row, occupant), MonthEdit.Move(from, target.service, target.row, force)))
            } else {
                MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Exchange(from, there, force)))
            }
        } else {
            MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Move(from, target.service, target.row, force)))
        }
        val rule = target.rule ?: return close { add(step) }
        present(
            MonthSheet.Question(
                MonthRuleQuestion(
                    title = if (replace) MonthEditCopy.REPLACE_FORCE_TITLE else MonthEditCopy.MOVE_FORCE_TITLE,
                    lead = "Llevar a ${open.member.name} a ${label(target.service)} rompe una regla del planeador.",
                    rules = listOf(rule),
                    yes = if (replace) "Reemplazar de todos modos" else "Mover de todos modos",
                    no = "No mover",
                    step = step,
                ),
            ),
        )
    }

    // MARK: Headers and rows

    /** «Listo» on «Editar fecha y datos»: the header step of that service, merged. */
    suspend fun setHeader(header: MonthHeader) {
        close {
            if (!edit.canEdit) return@close
            publish { it.copy(taps = it.taps + 1) }
            check(edit.withHeader(header))
        }
    }

    /** «Listo» on the header sheet: what [form] asks for, by D4b/D4l. */
    suspend fun headerDone(service: MonthBoard.Service, form: MonthHeaderForm) {
        when (val result = form.done(service, edit, month)) {
            is MonthHeaderForm.Done.MoveMonth -> present(MonthSheet.MoveMonth(service.service, result.date))
            is MonthHeaderForm.Done.Info -> {
                publish { it.copy(info = result.line) }
                close()
            }
            is MonthHeaderForm.Done.Header -> setHeader(result.header)
        }
    }

    suspend fun addRow(kind: String, label: String) {
        close { add(MonthStep(MonthStep.Kind.Row, listOf(MonthEdit.Row(kind, label)))) }
    }

    suspend fun removeAddedRow(rowId: String) {
        if (!edit.canEdit) return
        check(edit.withoutRow(rowId))
    }

    // MARK: Copy and fill (D4d)

    /** «Copiar a todo el mes» for one instrument or FOH row of a service. */
    suspend fun copy(service: MonthBoard.Service, seat: MonthBoard.Seat) {
        if (!edit.canEdit) return
        val number = edit.beginLookup()
        val answer = lookup(number, edit.edits, MonthLookup.Copy(service.service, seat.row)) ?: return
        val copy = answer.copy ?: return
        val edits = copy.monthEdits ?: run {
            edit.closeLookup()
            publish()
            return
        }
        if (edits.isEmpty()) {
            val line = if (copy.skipped.isEmpty()) "No hay a dónde copiarlo."
            else "No se pudo copiar a ningún servicio: " + copy.skipped.joinToString("; ") { "${label(it.service)}: ${it.sentence}" }
            publish { it.copy(info = line) }
            return
        }
        present(MonthSheet.Copy(MonthCopyOpen("${seat.label} de ${service.label}", edits, copy.skipped)))
    }

    suspend fun confirmCopy(open: MonthCopyOpen) {
        close {
            if (!add(MonthStep(MonthStep.Kind.Copy, open.edits))) return@close
            if (open.skipped.isNotEmpty()) {
                val line = "No se copió a " + MonthEditCopy.joined(open.skipped.map { "${label(it.service)} (${it.sentence})" }) + "."
                publish { it.copy(info = line) }
            }
        }
    }

    /** «Llenar especiales…»: the server proposes, the draft takes it as one step to review. */
    suspend fun fill(services: List<String>) {
        close {
            if (!edit.canEdit) return@close
            val number = edit.beginLookup()
            val answer = lookup(number, edit.edits, MonthLookup.Fill(services)) ?: return@close
            val fill = answer.fill ?: return@close
            val edits = fill.monthEdits ?: return@close
            val empty = fill.unfilled.size
            if (edits.isEmpty()) {
                publish { it.copy(info = "No hay a quién proponer para esos especiales.") }
                return@close
            }
            if (!add(MonthStep(MonthStep.Kind.Fill, edits))) return@close
            val line = "Propuesta lista: revisa y guarda." +
                if (empty > 0) " Quedan $empty ${if (empty == 1) "lugar" else "lugares"} sin nadie que pueda." else ""
            publish { it.copy(info = line) }
        }
    }

    fun label(service: String): String = edit.board?.service(service)?.label ?: "un servicio"

    // MARK: Save (D6)

    suspend fun save() {
        val body = edit.beginSave() ?: return
        send(body)
    }

    suspend fun resend() {
        val body = edit.resendSave() ?: return
        send(body)
    }

    private suspend fun send(body: String) {
        publish()
        edit.settle(calls.save(body))
        publish()
        // The confirmation closes on any answer: the month's banner carries what comes next.
        if (_state.value.sheet == MonthSheet.ConfirmSave) close()
        when (val result = edit.saveResult) {
            is MonthEditState.SaveResult.Done ->
                reopenAfterWrite(if (result.noticesUnconfirmed) AppToast.info(result.line) else AppToast.good(result.line))
            MonthEditState.SaveResult.Dropped -> reopenAfterWrite(null)
            is MonthEditState.SaveResult.Partial -> {
                reopenAfterWrite(null)
                if (result.rereadLater) {
                    // A write already started may still land: one more read after 10 s.
                    pause(10_000)
                    if (edit.steps.isEmpty() && edit.pending == null && !edit.checking) reopenKeepingResult()
                }
            }
            else -> Unit
        }
    }

    /** «Descartar y volver a cargar» after an answer that stayed unknown. */
    suspend fun discardPending() {
        edit.discardPending()
        reopen()
    }

    /** The month changed by a write: read it again, keep the result line, and tell the app. */
    private suspend fun reopenAfterWrite(toast: AppToast?) {
        if (toast?.tone == AppToast.Tone.Good) publish { it.copy(landed = it.landed + 1) }
        reopenKeepingResult()
        calls.changed(toast)
    }

    private suspend fun reopenKeepingResult() {
        edit.forgetBoards()
        check(emptyList())
    }

    // MARK: Immediate writes (D7)

    /** After «Nuevo servicio», «Intercambiar», «Limpiar mes» or a move to another month landed. */
    suspend fun written(toast: AppToast?, open: String? = null) {
        reopenAfterWrite(toast)
        if (open != null && edit.board?.service(open) != null) publish { it.copy(openService = open) }
    }
}
