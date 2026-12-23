package com.owtbackstage.core

import kotlinx.serialization.json.JsonElement

// The rules of «Editar mes» (ADR-0091 A-M3, spec D6/D7; the iPhone's API/MonthEditState.swift): the one place that
// decides what a check's or a save's answer does to the screen. Its shape is A-W4's (`TeamEditState`), month-wide:
//
//  - the draft is a list of STEPS, each one admin action holding one or more edits; «Deshacer» drops the last step,
//    and a refusal drops the step holding the refused edit;
//  - only the newest check lands; while one is on its way the board draws the newest step over the last clean board,
//    marked «Revisando…» (A7: it only shows);
//  - «Guardar» sends ALL of the landed answer's `changes`, as they came;
//  - a save body that may have written is never replayed as a list: it is repeated frozen, or the steps are dropped and
//    the month re-opens from stored (ADR-0066's rule after a save starts).

/**
 * The draft's state and every transition an answer causes. Pure: no network, no clock. Mutable like the iPhone's
 * struct; [copy] gives the snapshot a screen observes.
 */
class MonthEditState private constructor(private var s: Fields) {
    /** A check that landed, with the steps it was checked for and its `changes` as the JSON value they came as. */
    data class Landed(val answer: MonthCheckAnswer, val changes: JsonElement?, val steps: List<MonthStep>)

    data class Ticket(val number: Int, val steps: List<MonthStep>)

    /** A landed answer with no refusal: the board that list comes to (a preview's base). */
    data class CleanBoard(val edits: List<MonthEdit>, val board: MonthBoard)

    /** What the board draws: a landed board, or the step on its way drawn over a clean one. */
    data class Shown(
        val board: MonthBoard,
        /** The places the check on its way may still change; empty when nothing is on its way. */
        val revising: Set<MonthCell>,
    )

    /** What a forced step does, for the rule sheet's words. */
    enum class ForceKind { Assign, Move, Replace }

    /** A question only the admin answers before the draft goes on. */
    sealed interface Ask {
        /** The last step breaks a rule (D6): «… de todos modos» re-sends it forced. */
        data class Force(val sentence: String, val rules: List<String>, val kind: ForceKind) : Ask
        /** A date move makes findings no confirm covers (D4b): «Mover de todos modos» confirms them. */
        data class Confirm(val service: String, val label: String, val findings: List<MonthCheckAnswer.Unconfirmed>) : Ask
    }

    /** What the last save came to (D6's table). */
    sealed interface SaveResult {
        data class Done(val count: Int, val noticesUnconfirmed: Boolean) : SaveResult
        /** First attempt, `stale_revision`: «Revisar de nuevo» (same steps) or «Descartar y volver a cargar». */
        data class Stale(val text: String) : SaveResult
        /** `retry: true`: «Intentar de nuevo» with the same body. */
        data object Retry : SaveResult
        /** First attempt, refused before any write: «Revisar de nuevo» with the same steps. */
        data class Refused(val text: String) : SaveResult
        /** A body that may have written was refused: the steps are dropped, the month re-opens. */
        data object Dropped : SaveResult
        /** `check_again`: part saved; the steps are dropped and the month re-opens. */
        data class Partial(val headline: String, val lines: List<String>, val rereadLater: Boolean) : SaveResult
        /** `repeat_same_call`: «Terminar de guardar» with the same body. */
        data class Unfinished(val headline: String, val lines: List<String>) : SaveResult
        /** It may have landed: «Guardar de nuevo» (same body) or «Descartar y volver a cargar». */
        data object Unknown : SaveResult
        data class Failed(val text: String) : SaveResult
        data object Forbidden : SaveResult

        val line: String
            get() = when (this) {
                is Done -> MonthEditCopy.saved(count) + if (noticesUnconfirmed) ". " + MonthEditCopy.NOTICES_UNCONFIRMED else ""
                is Stale -> text
                is Refused -> text
                is Failed -> text
                Retry -> MonthEditCopy.RETRY
                Dropped -> MonthEditCopy.MAY_HAVE_WRITTEN
                is Partial -> headline
                is Unfinished -> headline
                Unknown -> MonthEditCopy.UNKNOWN
                Forbidden -> MonthEditCopy.FORBIDDEN
            }

        /** A line that stays above the month while the admin goes on (the draft is already gone). */
        val isBanner: Boolean get() = this is Done || this == Dropped || this is Partial || this is Failed || this == Forbidden
    }

    /** A confirmation group: a service of the board (null when the board does not hold it), its id and its lines. */
    data class ConfirmationGroup(val service: MonthBoard.Service?, val id: String, val lines: List<String>)

    /** Who gets mail for one published service the save changes (D8). */
    data class Notified(val label: String, val names: List<String>, val moved: Boolean)

    private data class Fields(
        val month: String,
        val today: String,
        val incoming: String?,
        val steps: List<MonthStep> = emptyList(),
        val landed: Landed? = null,
        val inFlight: Ticket? = null,
        val checks: Int = 0,
        val notice: String? = null,
        val ask: Ask? = null,
        val openFailed: Boolean = false,
        val forbidden: Boolean = false,
        val pending: String? = null,
        val attempts: Int = 0,
        val mayHaveWritten: Boolean = false,
        val saving: Boolean = false,
        val saveResult: SaveResult? = null,
        val sentBack: Int = 0,
        val lookupNumber: Int = 0,
        val savingLabels: Map<String, String> = emptyMap(),
        val clean: List<CleanBoard> = emptyList(),
        val known: Map<String, MonthBoard.Member> = emptyMap(),
        val carried: String? = null,
        val rereading: Boolean = false,
    )

    constructor(month: String, today: String, incoming: String? = null) : this(Fields(month, today, incoming))

    val month: String get() = s.month
    val today: String get() = s.today
    /** A service of ANOTHER month moving into this one (D4l): every check carries it. */
    val incoming: String? get() = s.incoming
    val steps: List<MonthStep> get() = s.steps
    val landed: Landed? get() = s.landed
    val inFlight: Ticket? get() = s.inFlight
    val notice: String? get() = s.notice
    val ask: Ask? get() = s.ask
    /** The opening check failed: the screen has only the line and «Intentar de nuevo». */
    val openFailed: Boolean get() = s.openFailed
    val forbidden: Boolean get() = s.forbidden
    /** An unsettled save body: only the same body settles it. */
    val pending: String? get() = s.pending
    /** How many attempts of [pending] have been sent. */
    val attempts: Int get() = s.attempts
    /** Some attempt of [pending] ended with anything but a pre-write refusal (D6). */
    val mayHaveWritten: Boolean get() = s.mayHaveWritten
    val saving: Boolean get() = s.saving
    val saveResult: SaveResult? get() = s.saveResult
    /** Counts what the server sent back: the warning haptic. */
    val sentBack: Int get() = s.sentBack
    /** Lookups (candidates, targets, fill, copy) count apart and never land on the board. */
    val lookupNumber: Int get() = s.lookupNumber

    // MARK: What the screen reads

    val board: MonthBoard? get() = s.landed?.answer?.month
    val edits: List<MonthEdit> get() = s.steps.flatMap { it.edits }
    val checking: Boolean get() = s.inFlight != null
    val answer: MonthCheckAnswer? get() = s.landed?.answer
    /** The landed answer is for the steps on screen. */
    val current: Boolean get() = s.landed?.steps == s.steps && s.inFlight == null

    /** A new step may start: nothing in flight, no save unsettled, no question open. */
    val canEdit: Boolean get() = !s.forbidden && s.pending == null && !s.saving && s.ask == null && s.inFlight == null && board != null

    /** The immediate writes (D7): only with no steps, nothing in flight, no unsettled save. */
    val canWriteNow: Boolean get() = s.steps.isEmpty() && s.inFlight == null && s.pending == null && !s.saving && s.ask == null && !s.forbidden

    /** The landed answer's changes. */
    val changes: List<MonthCheckAnswer.Change> get() = s.landed?.answer?.changes.orEmpty()

    /** Why «Guardar» stays off although the draft has changes (shown on the bar). */
    val saveBlocker: String?
        get() {
            val answer = s.landed?.answer
            if (!current || answer == null || answer.refusal != null) return null
            if (answer.needsCard == true && s.ask == null) return MonthEditCopy.NEEDS_CARD_NO_DATE
            if (answer.maxGroup != null) return MonthEditCopy.MAX_GROUP
            if ((answer.changes?.size ?: 0) > MAX_CHANGES) return MonthEditCopy.OVER_CHANGES
            return null
        }

    val canSave: Boolean
        get() {
            val landed = s.landed ?: return false
            if (!current || s.pending != null || s.saving || s.ask != null || s.forbidden) return false
            val answer = landed.answer
            val count = answer.changes?.size ?: 0
            return answer.refusal == null && answer.needsCard != true && answer.maxGroup == null &&
                count > 0 && count <= MAX_CHANGES && landed.changes != null
        }

    /**
     * The board to draw (A7). With no check on its way, the landed board. While one is: the clean board of the same steps
     * (an undo), or the clean board of the steps less the newest with that step drawn over it. Anything it cannot draw
     * for certain shows the landed board.
     */
    val shown: Shown?
        get() {
            val board = board ?: return null
            val flight = s.inFlight ?: return Shown(board, emptySet())
            val target = flight.steps.flatMap { it.edits }
            cleanBoard(target)?.let { same -> return Shown(same, differingCells(board, same)) }
            val last = flight.steps.lastOrNull()
            val base = if (last != null) cleanBoard(flight.steps.dropLast(1).flatMap { it.edits }) else null
            if (last != null && base != null) {
                var next: MonthBoard? = base
                for (edit in last.edits) next = next?.let { apply(edit, it, s.known) }
                if (next != null) return Shown(next, last.edits.flatMap { it.cells }.toSet())
            }
            return Shown(board, emptySet())
        }

    /** Who the landed answer brings into a place the stored month did not have them in. */
    val entering: Set<MonthSeatRef>
        get() = changes.flatMap { change -> change.diff?.added.orEmpty().map { MonthSeatRef(change.service, it.row, it.member) } }.toSet()

    /** The services the draft changes, by id (the cards' «N cambios» and the date strip's dot). */
    val changedServices: Map<String, Int> get() = changes.associate { it.service to it.lines.size }

    private fun cleanBoard(list: List<MonthEdit>): MonthBoard? {
        val wanted = list.map { it.unforced }
        return s.clean.lastOrNull { board -> board.edits.map { it.unforced } == wanted }?.board
    }

    private fun rememberBoard(board: List<MonthBoard.Service>) {
        val known = s.known.toMutableMap()
        for (service in board) for (seat in service.seats) for (member in seat.members) known[member.token] = member
        s = s.copy(known = known)
    }

    /** Someone a candidate or target list named, so a preview can draw them. */
    fun rememberCandidates(candidates: List<TeamCheckAnswer.Candidate>) {
        val known = s.known.toMutableMap()
        for (c in candidates) if (known[c.token] == null) known[c.token] = MonthBoard.Member(c.token, c.name, unavailable = !c.available, photo = c.photo)
        s = s.copy(known = known)
    }

    // MARK: Building steps

    /** The steps with one more. */
    fun adding(step: MonthStep): List<MonthStep> = s.steps + step

    val undoing: List<MonthStep> get() = s.steps.dropLast(1)

    /** Why a date step may not be added to [service] now (D6): an unsaved seat step names it. */
    fun dateBlocker(service: String, label: String): String? {
        val named = s.steps.any { step ->
            step.kind != MonthStep.Kind.Date && step.kind != MonthStep.Kind.Header && step.edits.any { service in it.services }
        }
        return if (named) MonthEditCopy.dateAfterSeats(label) else null
    }

    /**
     * The steps with [header] merged into the one header step of its service (a service keeps one), or a new step at the
     * end. A header that says nothing removes that step.
     */
    fun withHeader(header: MonthHeader): List<MonthStep> {
        val next = s.steps.toMutableList()
        val kind = if (header.date != null) MonthStep.Kind.Date else MonthStep.Kind.Header
        val i = next.indexOfFirst { it.headerService == header.service }
        if (i >= 0) {
            if (header.isEmpty) next.removeAt(i) else next[i] = MonthStep(kind, listOf(MonthEdit.Header(header)))
            return next
        }
        if (header.isEmpty) return next
        return next + MonthStep(kind, listOf(MonthEdit.Header(header)))
    }

    /** The header step of a service, if the draft has one. */
    fun header(service: String): MonthHeader? =
        (s.steps.firstOrNull { it.headerService == service }?.edits?.firstOrNull() as? MonthEdit.Header)?.header

    /** The steps without a new row this draft added (only offered while nobody holds it, D8). */
    fun withoutRow(rowId: String): List<MonthStep> = s.steps.filter { it.addedRow != rowId }

    /** Rows this draft added. */
    val addedRows: Set<String> get() = s.steps.mapNotNull { it.addedRow }.toSet()

    /**
     * [list] without the date step at [index], and without any later step that names its service: those were judged (and
     * maybe forced) at the new date, so they never ride to the old one.
     */
    private fun removingDateStep(list: List<MonthStep>, index: Int): List<MonthStep> {
        if (index !in list.indices) return list
        val service = list[index].headerService ?: return list
        val out = list.take(index).toMutableList()
        for (step in list.drop(index + 1)) if (step.edits.none { it.isSeat && service in it.services }) out.add(step)
        return out
    }

    // MARK: Board checks

    /** A check of [next]; null when no check may start (a save unsettled, or too many edits). */
    fun begin(next: List<MonthStep>): Ticket? {
        if (s.pending != null || s.saving) return null
        if (next.sumOf { it.edits.size } > MAX_EDITS) {
            s = s.copy(notice = MonthEditCopy.TOO_MANY_EDITS)
            return null
        }
        val ticket = Ticket(s.checks + 1, next)
        s = s.copy(checks = ticket.number, inFlight = ticket, steps = next, ask = null)
        // A new step clears the last save's line; the opening check after a save keeps it.
        val result = s.saveResult
        if (next.isNotEmpty() && result != null && (result.isBanner || result is SaveResult.Stale || result is SaveResult.Refused)) {
            s = s.copy(saveResult = null)
        }
        return ticket
    }

    /** One check's answer. Only the newest lands. Answers the steps to check next, if any (a refused step is dropped). */
    fun land(ticket: Ticket, outcome: MonthCheckOutcome): List<MonthStep>? {
        if (s.inFlight != ticket) return null
        val carry = s.carried
        s = s.copy(inFlight = null, carried = null)
        when (outcome) {
            is MonthCheckOutcome.Answer -> {
                val answer = outcome.answer
                val services = answer.board
                if (services == null) {
                    // A refused check with nothing to show: keep the last landed answer, drop the step.
                    s = s.copy(sentBack = s.sentBack + 1)
                    if (answer.code == "forbidden") s = s.copy(forbidden = true)
                    revert(MonthEditCopy.refusedCheck(answer.code, answer.detail))
                    return null
                }
                s = s.copy(landed = Landed(answer, outcome.changes, ticket.steps), openFailed = false, rereading = false)
                rememberBoard(services)
                if (answer.refusal == null) {
                    val list = ticket.steps.flatMap { it.edits }
                    val clean = s.clean.filter { it.edits != list } + CleanBoard(list, MonthBoard(services))
                    s = s.copy(clean = if (clean.size > 12) clean.drop(1) else clean)
                }
                val refusal = answer.refusal
                if (refusal != null) {
                    s = s.copy(sentBack = s.sentBack + 1)
                    return refused(refusal, ticket.steps)
                }
                if (answer.needsCard == true) {
                    s = s.copy(sentBack = s.sentBack + 1)
                    val open = answer.unconfirmed.orEmpty()
                    val first = open.firstOrNull()
                    if (first != null && ticket.steps.any { it.kind == MonthStep.Kind.Date && it.headerService == first.service }) {
                        val label = services.firstOrNull { it.service == first.service }?.label ?: ""
                        s = s.copy(ask = Ask.Confirm(first.service, label, open.filter { it.service == first.service }), notice = null)
                        return null
                    }
                    s = s.copy(notice = MonthEditCopy.NEEDS_CARD_NO_DATE)
                    return null
                }
                s = s.copy(notice = carry)
                return null
            }
            MonthCheckOutcome.Forbidden -> s = s.copy(forbidden = true, notice = MonthEditCopy.FORBIDDEN)
            MonthCheckOutcome.Invalid -> revert(MonthEditCopy.CHECK_INVALID)
            MonthCheckOutcome.Failed -> revert(MonthEditCopy.CHECK_FAILED)
        }
        return null
    }

    private fun refused(refusal: MonthCheckAnswer.Refusal, list: List<MonthStep>): List<MonthStep>? {
        val sentence = MonthEditCopy.refusal(refusal)
        val located = refusal.index?.let { locate(it, list) }
        if (located != null) {
            val (si, ei) = located
            val step = list[si]
            val edit = step.edits[ei]
            if (refusal.code == "hard_rule" && si == list.size - 1 && step.forceable && ei == step.edits.size - 1 && edit != edit.forced) {
                s = s.copy(ask = Ask.Force(sentence, refusal.prompt?.rules?.map { it.sentence }.orEmpty(), forceKind(step)), notice = null)
                return null
            }
            val line = when {
                step.kind == MonthStep.Kind.Copy && refusal.code == "hard_rule" -> MonthEditCopy.copyBreaks(sentence)
                step.kind == MonthStep.Kind.Fill && refusal.code == "hard_rule" -> MonthEditCopy.fillBreaks(sentence)
                else -> sentence
            }
            s = s.copy(notice = line, carried = line)
            return if (step.kind == MonthStep.Kind.Date) removingDateStep(list, si) else list.filterIndexed { i, _ -> i != si }
        }
        // A judge refusal on a moved service (D4b): its date step goes, with D4b's sentence.
        val service = refusal.service
        if ((refusal.code == "member_not_eligible" || refusal.code == "same_category_double") && service != null) {
            val si = list.indexOfLast { it.kind == MonthStep.Kind.Date && it.headerService == service }
            if (si >= 0) {
                s = s.copy(notice = sentence, carried = sentence)
                return removingDateStep(list, si)
            }
        }
        // The judge refused the result as a whole: «Guardar» stays off; «Deshacer» and «Descartar» stay.
        s = s.copy(notice = sentence)
        return null
    }

    private fun revert(line: String) {
        s = s.copy(notice = line)
        // A failed read from stored: the old board and its steps (already saved, written over or discarded) never come
        // back, or «Guardar» would offer a body that was never re-checked.
        if (s.rereading) {
            s = s.copy(steps = emptyList(), landed = null, clean = emptyList(), openFailed = true)
            return
        }
        // The landed steps, less the step its own answer refused: that step is never put back.
        val landed = s.landed
        var back = landed?.steps.orEmpty()
        val index = landed?.answer?.refusal?.index
        val located = index?.let { locate(it, back) }
        if (located != null) back = back.filterIndexed { i, _ -> i != located.first }
        s = s.copy(steps = back, openFailed = if (landed == null) true else s.openFailed)
    }

    /** The admin answered the open question. Answers the steps to check next. */
    fun answerAsk(yes: Boolean): List<MonthStep>? {
        val open = s.ask ?: return null
        s = s.copy(ask = null)
        when (open) {
            is Ask.Force -> {
                val last = s.steps.lastOrNull() ?: return null
                val edit = last.edits.lastOrNull() ?: return null
                if (!yes) return s.steps.dropLast(1)
                return s.steps.dropLast(1) + last.copy(edits = last.edits.dropLast(1) + edit.forced)
            }
            is Ask.Confirm -> {
                val si = s.steps.indexOfLast { it.kind == MonthStep.Kind.Date && it.headerService == open.service }
                if (si < 0) return null
                val header = (s.steps[si].edits.firstOrNull() as? MonthEdit.Header)?.header ?: return null
                if (!yes) return removingDateStep(s.steps, si)
                val confirms = header.confirms.toMutableList()
                for (finding in open.findings) if (finding.key !in confirms) confirms.add(finding.key)
                return s.steps.toMutableList().also { it[si] = MonthStep(MonthStep.Kind.Date, listOf(MonthEdit.Header(header.copy(confirms = confirms)))) }
            }
        }
    }

    /** «Descartar»: the draft goes; the month re-opens from stored. */
    fun discardSteps() {
        if (s.pending != null || s.saving) return
        s = s.copy(steps = emptyList(), ask = null, notice = null)
    }

    // MARK: Lookups

    fun beginLookup(): Int {
        s = s.copy(lookupNumber = s.lookupNumber + 1)
        return s.lookupNumber
    }

    /** Closing a lookup's sheet: a late answer is dropped. */
    fun closeLookup() {
        s = s.copy(lookupNumber = s.lookupNumber + 1)
    }

    /** One lookup's answer, if it is still the open one; a failure leaves its line on the screen. */
    fun landLookup(number: Int, outcome: MonthCheckOutcome): MonthCheckAnswer? {
        if (number != s.lookupNumber) return null
        s = s.copy(lookupNumber = s.lookupNumber + 1)
        when (outcome) {
            is MonthCheckOutcome.Answer -> {
                val answer = outcome.answer
                answer.candidates?.let(::rememberCandidates)
                val refusal = answer.refusal
                if (refusal != null) {
                    s = s.copy(notice = MonthEditCopy.refusal(refusal))
                    return null
                }
                if (answer.board == null) {
                    if (answer.code == "forbidden") s = s.copy(forbidden = true)
                    s = s.copy(notice = MonthEditCopy.refusedCheck(answer.code, answer.detail))
                    return null
                }
                return answer
            }
            MonthCheckOutcome.Forbidden -> s = s.copy(forbidden = true, notice = MonthEditCopy.FORBIDDEN)
            MonthCheckOutcome.Invalid -> s = s.copy(notice = MonthEditCopy.CHECK_INVALID)
            MonthCheckOutcome.Failed -> s = s.copy(notice = MonthEditCopy.CHECK_FAILED)
        }
        return null
    }

    // MARK: Save

    /** The lines the confirmation shows, by service in the board's order. */
    val confirmationGroups: List<ConfirmationGroup>
        get() {
            val order = board?.services?.map { it.service }.orEmpty()
            fun rank(id: String) = order.indexOf(id).let { if (it < 0) Int.MAX_VALUE else it }
            return changes.sortedBy { rank(it.service) }.map { ConfirmationGroup(board?.service(it.service), it.service, it.lines) }
        }

    /** Who gets mail (D8): for each PUBLISHED service in `changes`, the names its diff adds or removes. */
    val notified: List<Notified>
        get() {
            val board = board ?: return emptyList()
            return changes.mapNotNull { change ->
                val service = board.service(change.service)?.takeIf { it.published } ?: return@mapNotNull null
                val tokens = change.diff?.added.orEmpty().map { it.member } + change.diff?.removed.orEmpty().map { it.member }
                val names = tokens.distinct().mapNotNull { s.known[it]?.name }
                Notified(service.label, names, service.moved)
            }
        }

    /** «Guardar» confirmed: the body, from the landed answer's raw `changes`. */
    fun beginSave(): String? {
        if (!canSave) return null
        val changes = s.landed?.changes ?: return null
        val body = MonthEditBodies.save(s.month, changes)
        val labels = LinkedHashMap<String, String>()
        for (change in this.changes) labels.putIfAbsent(change.service, board?.service(change.service)?.label ?: "")
        s = s.copy(pending = body, attempts = 1, mayHaveWritten = false, saving = true, saveResult = null, savingLabels = labels)
        return body
    }

    /** «Guardar de nuevo» / «Intentar de nuevo» / «Terminar de guardar»: the SAME body, never another. */
    fun resendSave(): String? {
        val pending = s.pending
        if (pending == null || s.saving) return null
        s = s.copy(attempts = s.attempts + 1, saving = true, saveResult = null)
        return pending
    }

    private fun label(id: String): String = s.savingLabels[id]?.takeIf { it.isNotEmpty() } ?: "un servicio"

    private fun statusLines(statuses: List<MonthSaveStatus>): List<String> =
        statuses.map { "${label(it.service).capitalizedFirst()}: ${MonthEditCopy.status(it.status)}" }

    /** One save's answer, by D6's table. */
    fun settle(outcome: MonthSaveOutcome) {
        s = s.copy(saving = false)
        when (outcome) {
            is MonthSaveOutcome.Done ->
                s = s.copy(pending = null, steps = emptyList(), saveResult = SaveResult.Done(outcome.statuses.size, outcome.noticesUnconfirmed))
            // A failed read before any write in THIS attempt: the same body may go again (wins over «may have written»).
            MonthSaveOutcome.Retry -> s = s.copy(saveResult = SaveResult.Retry)
            is MonthSaveOutcome.Stale -> {
                s = s.copy(pending = null)
                if (s.mayHaveWritten) return dropAfterWrite()
                s = s.copy(saveResult = SaveResult.Stale(MonthEditCopy.stale(outcome.services.map { label(it).capitalizedFirst() })))
            }
            is MonthSaveOutcome.Refused -> {
                s = s.copy(pending = null)
                if (s.mayHaveWritten) return dropAfterWrite()
                s = s.copy(saveResult = SaveResult.Refused(MonthEditCopy.savedRefusal(outcome.code, outcome.detail)))
            }
            is MonthSaveOutcome.CheckAgain -> {
                val statuses = outcome.statuses
                val saved = statuses.count { it.settled }
                val unknown = statuses.filter { it.status == "unknown" }
                val headline = if (unknown.isEmpty()) MonthEditCopy.partial(saved, statuses.size)
                else MonthEditCopy.partialUnknown(saved, statuses.size, unknown.map { label(it.service) })
                s = s.copy(
                    pending = null, mayHaveWritten = true, steps = emptyList(),
                    saveResult = SaveResult.Partial(headline, statusLines(statuses), unknown.isNotEmpty()),
                )
            }
            is MonthSaveOutcome.RepeatSame -> {
                val saved = outcome.statuses.count { it.settled }
                s = s.copy(
                    mayHaveWritten = true,
                    saveResult = SaveResult.Unfinished(MonthEditCopy.unfinished(saved, outcome.statuses.size), statusLines(outcome.statuses)),
                )
            }
            is MonthSaveOutcome.Unknown -> s = s.copy(mayHaveWritten = true, saveResult = SaveResult.Unknown)
            MonthSaveOutcome.Invalid -> {
                s = s.copy(pending = null)
                if (s.mayHaveWritten) return dropAfterWrite()
                s = s.copy(saveResult = SaveResult.Failed(MonthEditCopy.INVALID))
            }
            MonthSaveOutcome.Forbidden -> s = s.copy(pending = null, forbidden = true, saveResult = SaveResult.Forbidden)
        }
    }

    /** A refusal of a body that may have written (D6): the steps go, the month re-opens from stored. */
    private fun dropAfterWrite() {
        s = s.copy(steps = emptyList(), saveResult = SaveResult.Dropped)
    }

    /**
     * «Descartar y volver a cargar» after an answer that stayed unknown: the body goes; the month re-opens from stored,
     * which shows whether it landed. Safe: a later save is checked against the stored revision.
     */
    fun discardPending() {
        if (s.pending == null || s.saving) return
        s = s.copy(pending = null, steps = emptyList(), saveResult = null, notice = null)
    }

    /** The month re-opens from stored (after a save, a write, or a dropped draft): the old boards go with it. */
    fun forgetBoards() {
        s = s.copy(clean = emptyList(), rereading = true)
    }

    /** «Revisar de nuevo» after a first-attempt refusal: the line goes, the steps stay. */
    fun clearSaveResult() {
        if (s.pending != null || s.saving) return
        s = s.copy(saveResult = null)
    }

    /** Clears a banner the admin closed. */
    fun dismissBanner() {
        if (s.saveResult?.isBanner == true) s = s.copy(saveResult = null)
        s = s.copy(notice = null)
    }

    fun copy(): MonthEditState = MonthEditState(s)

    override fun equals(other: Any?): Boolean = other is MonthEditState && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        /** The longest edit list the check door takes (D3). */
        const val MAX_EDITS = 200
        /** The most services one save takes (`MAX_CHANGES`). */
        const val MAX_CHANGES = 31

        /** Which step holds edit [index] of the flattened list, and where in it. */
        fun locate(index: Int, steps: List<MonthStep>): Pair<Int, Int>? {
            var start = 0
            for ((i, step) in steps.withIndex()) {
                if (index < start + step.edits.size) return i to (index - start)
                start += step.edits.size
            }
            return null
        }

        private fun forceKind(step: MonthStep): ForceKind {
            if (step.kind == MonthStep.Kind.Replace) return ForceKind.Replace
            val last = step.edits.lastOrNull()
            if (last is MonthEdit.Move) return ForceKind.Move
            if (last is MonthEdit.Exchange && last.a.service != last.b.service) return ForceKind.Move
            return ForceKind.Assign
        }

        private fun differingCells(a: MonthBoard, b: MonthBoard): Set<MonthCell> {
            val before = HashMap<MonthCell, List<String>>()
            for (service in a.services) for (seat in service.seats) before[MonthCell(service.service, seat.row)] = seat.members.map { it.token }
            val out = mutableSetOf<MonthCell>()
            for (service in b.services) for (seat in service.seats) {
                val cell = MonthCell(service.service, seat.row)
                if (before[cell] != seat.members.map { it.token }) out.add(cell)
            }
            return out
        }

        /**
         * One edit drawn over a board, or null when it does not fit what the board shows (the server would refuse it; the
         * preview then keeps the landed board rather than guess). Headers and new rows are not drawn.
         */
        fun apply(edit: MonthEdit, board: MonthBoard, known: Map<String, MonthBoard.Member>): MonthBoard? {
            val services = board.services.toMutableList()
            fun at(service: String, row: String): Pair<Int, Int>? {
                val si = services.indexOfFirst { it.service == service }.takeIf { it >= 0 } ?: return null
                val ri = services[si].seats.indexOfFirst { it.row == row }.takeIf { it >= 0 } ?: return null
                return si to ri
            }
            fun members(si: Int, ri: Int) = services[si].seats[ri].members
            fun set(si: Int, ri: Int, members: List<MonthBoard.Member>) {
                val seats = services[si].seats.toMutableList()
                seats[ri] = seats[ri].copy(members = members)
                services[si] = services[si].withSeats(seats)
            }
            when (edit) {
                is MonthEdit.Place -> {
                    val (si, ri) = at(edit.service, edit.row) ?: return null
                    val member = known[edit.member] ?: return null
                    if (members(si, ri).any { it.token == edit.member }) return null
                    set(si, ri, members(si, ri) + member)
                }
                is MonthEdit.Clear -> {
                    val (si, ri) = at(edit.service, edit.row) ?: return null
                    if (members(si, ri).none { it.token == edit.member }) return null
                    set(si, ri, members(si, ri).filter { it.token != edit.member })
                }
                is MonthEdit.Move -> {
                    val (s1, r1) = at(edit.from.service, edit.from.row) ?: return null
                    val (s2, r2) = at(edit.toService, edit.toRow) ?: return null
                    val moving = members(s1, r1).firstOrNull { it.token == edit.from.member } ?: return null
                    if (members(s2, r2).any { it.token == edit.from.member }) return null
                    set(s1, r1, members(s1, r1).filter { it.token != edit.from.member })
                    set(s2, r2, members(s2, r2) + moving)
                }
                is MonthEdit.Exchange -> {
                    val (s1, r1) = at(edit.a.service, edit.a.row) ?: return null
                    val (s2, r2) = at(edit.b.service, edit.b.row) ?: return null
                    if (s1 == s2 && r1 == r2) return null
                    val ai = members(s1, r1).indexOfFirst { it.token == edit.a.member }.takeIf { it >= 0 } ?: return null
                    val bj = members(s2, r2).indexOfFirst { it.token == edit.b.member }.takeIf { it >= 0 } ?: return null
                    val first = members(s1, r1).toMutableList()
                    val moving = first[ai]
                    first[ai] = members(s2, r2)[bj]
                    set(s1, r1, first)
                    val second = members(s2, r2).toMutableList()
                    second[bj] = moving
                    set(s2, r2, second)
                }
                is MonthEdit.Header, is MonthEdit.Row -> return null
            }
            return MonthBoard(services)
        }
    }
}
