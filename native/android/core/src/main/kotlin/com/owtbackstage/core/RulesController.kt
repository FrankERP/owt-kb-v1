package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

// «Reglas del planeador»'s calls and state (ADR-0091 A-M4, spec D6d–D6h, D7), as the iPhone's Views/RulesController.swift,
// plus the non-drawing logic of Views/RulesViews.swift and Views/RulesSheets.swift (`RulesScreen`, `RulesListsEdit`,
// the sheets' models). The draft is a map of intents (`RulesDraft`); after every «Listo» the controller derives the ops
// against the rules as read and sends them to the check, one at a time (a newer «Listo» wins), and it owns what each
// answer does: a refusal strip, a reread when the rules changed underneath, the review's save and its outcomes.
//
// One visit, one controller (D7): the screen makes a new one each time it is pushed, from the Admin tab («Reglas del
// planeador», after «Editar mes») or from «Generar mes»'s «Ver reglas» (`MonthPlanCopy.SEE_RULES`).

/** What a sheet edits: one person's card, a pair, a group, the person picker, or S4. */
sealed interface RulesOpen {
    data class Person(val pkey: String) : RulesOpen
    /** An existing pair (its key), or (null) a new one. */
    data class Pair(val key: RuleKey?) : RulesOpen
    data class Group(val key: RuleKey?) : RulesOpen
    data object PickPerson : RulesOpen
    data object Review : RulesOpen

    val id: String
        get() = when (this) {
            is Person -> "person|$pkey"
            is Pair -> "pair|${key?.toString() ?: "new"}"
            is Group -> "group|${key?.toString() ?: "new"}"
            PickPerson -> "pick"
            Review -> "review"
        }
}

class RulesController(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    /** The three calls, injected so the tests drive the state machine without a network. */
    class Calls(
        val read: suspend () -> RulesReadOutcome,
        /** One check of the derived ops. Writes nothing: a lost answer is `Failed`. */
        val check: suspend (ops: List<RuleOp>) -> RulesCheckOutcome,
        /** The save of exactly the checked ops. Never retried by itself: a lost answer is `Unknown` (D6h). */
        val save: suspend (ops: List<RuleOp>, token: String) -> RulesSaveOutcome,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                read = { adminGuarded(app, RulesReadOutcome.Failed) { api.rulesRead() } },
                check = { ops -> adminGuarded(app, RulesCheckOutcome.Failed) { api.rulesCheck(ops) } },
                save = { ops, token -> adminGuarded(app, RulesSaveOutcome.Unknown) { api.rulesSave(ops, token) } },
            )
        }
    }

    enum class Phase { Loading, Failed, Absent, Ready }

    /** The last check that answered, with the very ops it judged (the save sends them, never re-derived). */
    sealed interface Answer {
        data class Changed(val result: RulesCheckResult, val ops: List<RuleOp>, val at: Long) : Answer
        data class Unchanged(val noops: List<String>, val notes: List<String>, val existing: List<String>) : Answer
    }

    /** The bar's strip (D6d, D6g, A8). */
    sealed interface Strip {
        /** The check refused. `afterListo`: the last «Listo» caused it. */
        data class Refused(val message: String, val afterListo: Boolean) : Strip
        data object Network : Strip
        data object Invalid : Strip
        data object Churning : Strip
        data class OverCap(val count: Int) : Strip
        data object Forbidden : Strip
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val base: RulesView? = null,
        val rev: String? = null,
        val editable: Boolean = false,
        /** Why the rules are shown but cannot change (the server's `lossy` message, or no permission). */
        val readOnly: String? = null,
        val draft: RulesDraft = RulesDraft(),
        val derivation: RulesDerivation = RulesDerivation(),
        val answer: Answer? = null,
        val checking: Boolean = false,
        val strip: Strip? = null,
        /** «Las reglas cambiaron mientras editabas» (D6g), until the admin reviews or discards. */
        val rebased: Boolean = false,
        /** What the last «Listo» touched: «Abrir» on a refusal strip. */
        val lastTouched: RulesOpen? = null,
        /** «Mostrar notación del solver» (off on every visit, as the web). */
        val showNotation: Boolean = false,
        /** The sheet up, if any. */
        val sheet: RulesOpen? = null,
        // S4
        val saving: Boolean = false,
        /** A red line inside S4 (a refusal at save, a save that could not run). */
        val saveLine: String? = null,
        /** «No sabemos si se guardó.» (D6h). */
        val unknownSave: Boolean = false,
        /** A toast the screen hands to the app once ([clearToast]). */
        val toast: AppToast? = null,
        // Haptics: each bump is one.
        val refusals: Int = 0,
        val saves: Int = 0,
        val taps: Int = 0,
    ) {
        /** The view the screen draws: the last check's `after` while it stands, else the rules as read. */
        val shown: RulesView?
            get() = (answer as? Answer.Changed)?.takeIf { strip == null }?.result?.after ?: base

        /** How many changes the bar counts: the server's lines once a check answered (UX §1), else the ops. */
        val changeCount: Int get() = (answer as? Answer.Changed)?.result?.items?.size ?: derivation.ops.size

        /**
         * A blocked key keeps the save shut: saving the rest could keep only one half of an edit (a removal whose
         * matching add cannot be sent), which the person never asked for.
         */
        val canSave: Boolean
            get() = editable && !checking && strip == null && !saving && derivation.blocked.isEmpty() && answer is Answer.Changed

        /** Whether a sheet's «Listo» may add one more change (D6c's cap): the «+ Añadir» buttons wait. */
        val atCap: Boolean get() = derivation.ops.size >= RulesDraft.MAX_OPS

        /** Whether these keys would take the draft past 30 ops (D6c): the sheet's «Listo» waits. */
        fun wouldPassCap(changes: Map<RuleKey, RuleValue>): Boolean {
            val b = base ?: return false
            return draft.apply(changes, b).ops(b).ops.size > RulesDraft.MAX_OPS
        }

        // Marks (from the map, never from comparing sentences)

        fun touches(pkey: String): Boolean = draft.keys(pkey).any { it.cardPkey == pkey }

        fun removesCard(pkey: String): Boolean = pkey in derivation.removedCards

        /** A base pair or group the draft takes away. */
        fun removes(key: RuleKey?): Boolean {
            val b = base ?: return false
            if (key == null) return false
            return draft.value(key, b) == RuleValue.Flag(false) && RulesDraft.baseValue(key, b) == RuleValue.Flag(true)
        }

        /** The pairs the draft adds (not in the base). */
        val addedPairs: List<RuleKey>
            get() = base?.let { b -> draft.live(b).filter { it.key is RuleKey.PairKey && it.value == RuleValue.Flag(true) }.keys.sortedBy { it.toString() } }.orEmpty()

        val addedGroups: List<RuleKey>
            get() = base?.let { b -> draft.live(b).filter { it.key is RuleKey.GroupKey && it.value == RuleValue.Flag(true) }.keys.sortedBy { it.toString() } }.orEmpty()

        /** The list membership the draft wants, for R2. */
        fun inList(list: String, pkey: String): Boolean = base?.let { draft.value(RuleKey.Pool(list, pkey), it) == RuleValue.Flag(true) } ?: false

        fun listChanged(list: String, pkey: String): Boolean = draft.values.containsKey(RuleKey.Pool(list, pkey))

        /** The card keys of one person: a card row's «Deshacer». */
        fun cardKeys(pkey: String): List<RuleKey> = draft.values.keys.filter { it.cardPkey == pkey }
    }

    private var s = State()
    private val _state = MutableStateFlow(s)
    val state: StateFlow<State> = _state.asStateFlow()

    private fun set(change: State.() -> State) {
        s = s.change()
        _state.value = s
    }

    private var generation = 0
    private var rereadSinceListo = false

    // The screen's own switches

    fun setShowNotation(on: Boolean) = set { copy(showNotation = on) }

    fun open(sheet: RulesOpen?) = set { copy(sheet = sheet) }

    fun closeSheet() = set { copy(sheet = null) }

    fun clearToast() = set { copy(toast = null) }

    // MARK: Reads

    suspend fun load() {
        set { copy(phase = if (base == null) Phase.Loading else phase) }
        land(calls.read())
    }

    private fun land(outcome: RulesReadOutcome): Boolean = when (outcome) {
        is RulesReadOutcome.Loaded -> when (val read = outcome.read) {
            RulesRead.Absent -> {
                set { copy(phase = Phase.Absent, base = null, rev = null, editable = false) }
                true
            }
            is RulesRead.Present -> {
                set {
                    copy(
                        base = read.view,
                        rev = read.rev,
                        editable = read.editable && read.rev != null,
                        readOnly = if (read.editable) null else read.message,
                        phase = Phase.Ready,
                        derivation = draft.ops(read.view),
                    )
                }
                true
            }
        }
        RulesReadOutcome.Forbidden -> {
            set { copy(editable = false, readOnly = RulesCopy.FORBIDDEN, phase = if (base == null) Phase.Failed else phase) }
            false
        }
        RulesReadOutcome.Failed -> {
            set { copy(phase = if (base == null) Phase.Failed else phase) }
            false
        }
    }

    /** Pull to refresh or «Volver a cargar»: with a draft, the draft is replayed on the new rules (D7). */
    suspend fun reload() {
        if (s.draft.isEmpty) load() else rebase()
    }

    // MARK: Editing

    /** A sheet's «Listo»: the keys go into the map, then one check. */
    suspend fun commit(changes: Map<RuleKey, RuleValue>, touched: RulesOpen?) {
        val base = s.base
        if (!s.editable || base == null) return
        val next = s.draft.apply(changes, base)
        if (next == s.draft) return
        set { copy(draft = next, taps = taps + 1, lastTouched = touched, rebased = false) }
        rereadSinceListo = false
        check(afterListo = true)
    }

    suspend fun undo() {
        if (!s.draft.canUndo) return
        set { copy(draft = draft.undo(), taps = taps + 1, lastTouched = null) }
        check(afterListo = false)
    }

    /** A row's «Deshacer» or a blocked key's «Quitar»: those keys leave the map. */
    suspend fun drop(keys: Collection<RuleKey>) {
        set { copy(draft = draft.drop(keys), taps = taps + 1) }
        check(afterListo = false)
    }

    fun discard() {
        generation += 1
        set {
            val cleared = draft.cleared()
            copy(
                draft = cleared,
                derivation = base?.let { cleared.ops(it) } ?: derivation,
                answer = null,
                strip = null,
                checking = false,
                rebased = false,
                lastTouched = null,
                saveLine = null,
                unknownSave = false,
            )
        }
    }

    // MARK: The check (D6d)

    /** Derives the ops and checks them. [rebaseAllowed]: a check answering on other rules than the base rereads ONCE per action (D6g). */
    suspend fun check(afterListo: Boolean, rebaseAllowed: Boolean = true) {
        val base = s.base ?: return
        val derivation = s.draft.ops(base)
        generation += 1
        val mine = generation
        set { copy(derivation = derivation, saveLine = null) }
        if (s.draft.isEmpty || derivation.ops.isEmpty()) {
            set { copy(checking = false, answer = null, strip = null) }
            return
        }
        if (derivation.ops.size > RulesDraft.MAX_OPS) {
            set { copy(checking = false, answer = null, strip = Strip.OverCap(derivation.ops.size)) }
            return
        }
        val ops = derivation.ops
        set { copy(checking = true) }
        val outcome = calls.check(ops)
        if (mine != generation) return
        set { copy(checking = false) }
        when (outcome) {
            is RulesCheckOutcome.Changed -> {
                if (outcome.result.rev != s.rev) {
                    rulesMoved(rebaseAllowed)
                    return
                }
                set { copy(answer = Answer.Changed(outcome.result, ops, now()), strip = null) }
            }
            is RulesCheckOutcome.Unchanged -> {
                if (outcome.rev != s.rev) {
                    rulesMoved(rebaseAllowed)
                    return
                }
                set { copy(answer = Answer.Unchanged(outcome.noops, outcome.notes, outcome.existing), strip = null) }
            }
            is RulesCheckOutcome.Refused -> when (outcome.code) {
                "changed" -> rulesMoved(rebaseAllowed)
                "absent", "lossy" -> {
                    set { copy(answer = null, strip = null) }
                    load()
                }
                else -> refusedEdit(outcome.message, afterListo, rebaseAllowed)
            }
            RulesCheckOutcome.Invalid -> set { copy(answer = null, strip = Strip.Invalid, refusals = refusals + 1) }
            RulesCheckOutcome.Forbidden -> set { copy(answer = null, editable = false, readOnly = RulesCopy.FORBIDDEN, strip = Strip.Forbidden) }
            RulesCheckOutcome.Failed -> set { copy(answer = null, strip = Strip.Network) }
        }
    }

    /**
     * A11: before a refusal strip, one silent reread since the last «Listo»: a rename or a lost «Voz» moves no `rev` but
     * changes the strings the ops send.
     */
    private suspend fun refusedEdit(message: String, afterListo: Boolean, rebaseAllowed: Boolean) {
        if (!rereadSinceListo) {
            rereadSinceListo = true
            val before = s.base
            val mine = generation
            // The previous answer no longer stands for this draft: nothing may save it while we reread.
            set { copy(answer = null, checking = true) }
            val outcome = calls.read()
            if (mine != generation) return
            set { copy(checking = false) }
            val read = (outcome as? RulesReadOutcome.Loaded)?.read as? RulesRead.Present
            if (read != null) {
                if (read.rev != s.rev) {
                    land(outcome)
                    set { copy(rebased = true) }
                    check(afterListo = false, rebaseAllowed = false)
                    return
                }
                if (read.view != before) {
                    land(outcome)
                    check(afterListo = afterListo, rebaseAllowed = false)
                    return
                }
            }
        }
        set { copy(answer = null, strip = Strip.Refused(message, afterListo), refusals = refusals + 1) }
    }

    private suspend fun rulesMoved(rebaseAllowed: Boolean) {
        if (rebaseAllowed) rebase() else set { copy(answer = null, strip = Strip.Churning) }
    }

    /** D6g: reread, keep the map, compare it with the new rules, check again. */
    suspend fun rebase() {
        generation += 1
        val mine = generation
        set { copy(checking = true) }
        val outcome = calls.read()
        if (mine != generation) return
        set { copy(checking = false) }
        if (!land(outcome)) {
            set { copy(strip = if (outcome == RulesReadOutcome.Forbidden) Strip.Forbidden else Strip.Network) }
            return
        }
        if (s.phase != Phase.Ready || s.draft.isEmpty) {
            set { copy(answer = null, strip = null) }
            return
        }
        set { copy(rebased = true) }
        check(afterListo = false, rebaseAllowed = false)
    }

    /** «Intentar de nuevo» on the bar. */
    suspend fun retry() {
        if (s.strip == Strip.Churning) rebase() else check(afterListo = false)
    }

    // MARK: S4 (D6e, D6f)

    /** Opening S4: an answer older than 25 minutes is checked again first. */
    suspend fun openReview() {
        val answer = s.answer
        if (answer is Answer.Changed && now() - answer.at > 25 * 60 * 1000L) check(afterListo = false)
        set { copy(saveLine = null) }
        if (s.answer is Answer.Changed) set { copy(sheet = RulesOpen.Review) }
    }

    /** «Guardar reglas»: the very ops the shown answer judged, with its token. Returns whether S4 closes. */
    suspend fun save(): Boolean {
        val answer = s.answer as? Answer.Changed ?: return false
        if (s.saving || s.checking || s.strip != null || s.derivation.blocked.isNotEmpty()) return false
        // Any check or reread still in flight answers for a draft this save is about to settle.
        generation += 1
        set { copy(saving = true, saveLine = null) }
        val outcome = calls.save(answer.ops, answer.result.token)
        set { copy(saving = false) }
        return when (outcome) {
            is RulesSaveOutcome.Saved -> {
                set { copy(saves = saves + 1) }
                draftLanded(AppToast.good(RulesCopy.SAVED))
                reloadAfterSave()
                true
            }
            RulesSaveOutcome.Unchanged -> {
                draftLanded(AppToast.info(RulesCopy.ALREADY_SO))
                reloadAfterSave()
                true
            }
            is RulesSaveOutcome.Refused -> when (outcome.code) {
                "expired" -> {
                    expired(answer.result.items)
                    false
                }
                "not_the_checked", "changed" -> {
                    set { copy(sheet = null) }
                    rebase()
                    true
                }
                "absent", "lossy" -> {
                    set { copy(sheet = null, answer = null) }
                    load()
                    true
                }
                else -> {
                    set { copy(saveLine = outcome.message, refusals = refusals + 1) }
                    false
                }
            }
            RulesSaveOutcome.Invalid -> {
                set { copy(saveLine = RulesCopy.INVALID) }
                false
            }
            RulesSaveOutcome.Forbidden -> {
                set { copy(editable = false, readOnly = RulesCopy.FORBIDDEN, saveLine = RulesCopy.FORBIDDEN) }
                false
            }
            RulesSaveOutcome.Failed -> {
                set { copy(saveLine = RulesCopy.SAVE_FAILED) }
                false
            }
            RulesSaveOutcome.Unknown -> {
                set { copy(unknownSave = true) }
                false
            }
        }
    }

    /** After a save: the new rules, or a line saying the screen still shows the old ones. */
    private suspend fun reloadAfterSave() {
        if (!land(calls.read())) set { copy(toast = AppToast.info(RulesCopy.SAVED_STALE)) }
    }

    /** The token ran out: check again; the same lines keep S4 with the new token. */
    private suspend fun expired(was: List<RuleLineItem>) {
        check(afterListo = false)
        val answer = s.answer
        if (answer is Answer.Changed) {
            set { copy(saveLine = if (answer.result.items == was) null else RulesCopy.EXPIRED_CHANGED) }
        } else {
            set { copy(sheet = null) }
        }
    }

    /** D6h «Comprobar»: reread; no op left means the save landed whole. */
    suspend fun verifyUnknown() {
        val outcome = calls.read()
        val now = if (land(outcome)) s.base else null
        if (now == null) {
            set { copy(saveLine = RulesCopy.CHECK_FAILED) }
            return
        }
        set { copy(unknownSave = false) }
        val left = s.draft.ops(now)
        if (left.ops.isEmpty() && left.blocked.isEmpty()) {
            draftLanded(AppToast.good(RulesCopy.VERIFIED))
            set { copy(sheet = null) }
        } else {
            check(afterListo = false)
        }
    }

    private fun draftLanded(line: AppToast) {
        set {
            copy(
                draft = draft.cleared(),
                answer = null,
                strip = null,
                rebased = false,
                lastTouched = null,
                unknownSave = false,
                saveLine = null,
                toast = line,
                sheet = null,
            )
        }
    }
}

// MARK: R1's pieces (the iPhone's RulesViews.swift, without the drawing)

object RulesScreen {
    /** The search's test: every name folded (accents and case), the query trimmed; an empty query matches all. */
    fun matches(query: String, names: List<String>): Boolean {
        val wanted = Library.fold(query.trim())
        if (wanted.isEmpty()) return true
        return names.any { Library.fold(it).contains(wanted) }
    }

    /** Where «Atención»'s row leads: `list:<list>` opens R2 on that list, `card:<id>` that card's person sheet. */
    sealed interface Target {
        data class List(val list: String) : Target
        data class Person(val pkey: String) : Target
    }

    fun target(target: String?, base: RulesView): Target? {
        if (target == null) return null
        if (target.startsWith("list:")) return Target.List(target.drop(5))
        if (target.startsWith("card:")) {
            val id = target.drop(5)
            return base.cards.firstOrNull { it.id == id }?.let { Target.Person(it.pkey) }
        }
        return null
    }

    /** «Atención» shows only with no search and no «Con cambios». */
    fun showsAttention(base: RulesView, query: String, onlyChanged: Boolean): Boolean =
        base.warnings.isNotEmpty() && query.isEmpty() && !onlyChanged

    /** «Quién puede»'s rows: by member name, and with «Con cambios» only the lists the draft touches. */
    fun lists(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean): List<RulesView.RuleList> =
        base.lists.filter { list ->
            matches(query, list.members.map { it.name }) && (!onlyChanged || listChanged(state, list))
        }

    /** The «Sin guardar» pill on a list row. */
    fun listChanged(state: RulesController.State, list: RulesView.RuleList): Boolean = list.candidates.any { state.listChanged(list.list, it.pkey) }

    /** The section shows while any list matches, or always with no search. */
    fun showsLists(rows: List<RulesView.RuleList>, query: String): Boolean = rows.isNotEmpty() || query.isEmpty()

    /** A list row's dot: someone on it without the Tipo it asks for. */
    fun listWarns(list: RulesView.RuleList): Boolean = list.members.any { !it.fits }

    /** «Nadie», «1 persona», «3 personas». */
    fun listCount(list: RulesView.RuleList): String = when (list.members.size) {
        0 -> "Nadie"
        1 -> "1 persona"
        else -> "${list.members.size} personas"
    }

    /** A card row of «Por persona». */
    data class CardRow(
        val pkey: String,
        val card: RulesView.Card?,
        val fallbackName: String = "",
        val photo: String?,
        val changed: Boolean,
        val removed: Boolean,
        /** A new card whose check has not answered yet: «Revisando…». */
        val pending: Boolean,
    ) {
        val name: String get() = card?.name ?: fallbackName
        /** «Se quita», else «Sin guardar», else no pill. */
        val pill: String? get() = if (removed) "Se quita" else if (changed) "Sin guardar" else null
        val locked: Boolean get() = card?.locked != null
    }

    /** Every card as read (drawn from the shown view), then the people the draft gives a new card, filtered. */
    fun cards(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean): List<CardRow> {
        val shown = state.shown ?: base
        val newKeys = state.draft.values.keys.mapNotNull { it.cardPkey }.toSet() - base.cards.map { it.pkey }.toSet()
        val rows = base.cards.map { card ->
            CardRow(
                pkey = card.pkey,
                card = shown.card(card.pkey) ?: card,
                photo = card.member?.photo,
                changed = state.touches(card.pkey),
                removed = state.removesCard(card.pkey),
                pending = false,
            )
        } + newKeys.sorted().map { pkey ->
            CardRow(
                pkey = pkey,
                card = shown.card(pkey),
                fallbackName = base.name(pkey),
                photo = base.photo(pkey),
                changed = true,
                removed = false,
                pending = shown.card(pkey) == null,
            )
        }
        return rows.filter { matches(query, listOf(it.name)) && (!onlyChanged || it.changed) }
    }

    /** What an empty «Por persona» says. */
    fun noCards(query: String): String = if (query.isEmpty()) "Nadie tiene reglas propias." else "Nadie se llama así."

    fun noPairs(query: String): String = if (query.isEmpty()) "Ninguna pareja." else "Nadie se llama así."

    fun noGroups(query: String): String = if (query.isEmpty()) "Ningún grupo." else "Nadie se llama así."

    /** A stored rule's row: as read, taken away by the draft, or added by it. */
    enum class RuleRowState { Stored, Removed, Added }

    /** A pair or group row: a rule (the shown view's, for an added one) or, before its check answers, a pending line. */
    sealed interface RuleRow {
        val key: RuleKey?
        data class Pair(val pair: RulesView.Pair, val state: RuleRowState, override val key: RuleKey?) : RuleRow
        data class Group(val group: RulesView.Group, val state: RuleRowState, override val key: RuleKey?) : RuleRow
        /** «names · place», «Nueva · sin guardar», «Revisando…». */
        data class Pending(override val key: RuleKey, val names: kotlin.collections.List<String>, val place: String) : RuleRow {
            val line: String get() = "${names.joinToString(", ")} · $place"
        }
    }

    fun pairs(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean): List<RuleRow> {
        val shown = state.shown ?: base
        val existing = base.pairs.filter { matches(query, listOf(it.a.name, it.b.name)) && (!onlyChanged || state.removes(it.key)) }
        return existing.map { RuleRow.Pair(it, if (state.removes(it.key)) RuleRowState.Removed else RuleRowState.Stored, it.key) } +
            state.addedPairs.map { key ->
                shown.pairs.firstOrNull { it.key == key }?.let { RuleRow.Pair(it, RuleRowState.Added, key) }
                    ?: RuleRow.Pending(key, key.people.map { base.name(it) }, placeLabel(key, base))
            }
    }

    fun groups(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean): List<RuleRow> {
        val shown = state.shown ?: base
        val existing = base.groups.filter { matches(query, it.persons.map { p -> p.name }) && (!onlyChanged || state.removes(it.key)) }
        return existing.map { RuleRow.Group(it, if (state.removes(it.key)) RuleRowState.Removed else RuleRowState.Stored, it.key) } +
            state.addedGroups.map { key ->
                shown.groups.firstOrNull { it.key == key }?.let { RuleRow.Group(it, RuleRowState.Added, key) }
                    ?: RuleRow.Pending(key, key.people.map { base.name(it) }, placeLabel(key, base))
            }
    }

    /** A stored row's «Quitar» (long press): only while editable, with a key, and not already taken away. */
    fun canRemove(state: RulesController.State, key: RuleKey?): Boolean = state.editable && key != null && !state.removes(key)

    fun placeLabel(key: RuleKey, base: RulesView): String = when (key) {
        is RuleKey.PairKey -> base.label(key.pattern)
        is RuleKey.GroupKey -> base.label(key.pattern)
        else -> ""
    }

    /** A rule sentence as one line, the connective words joined as the web draws them. */
    fun sentence(parts: List<RulesView.SentencePart>): String = parts.joinToString(" ") { it.text }

    // The bar (UX §9)

    /** The bar's summary: its title, the first line, «y N más», the notes and the cap line. */
    data class Summary(
        val title: String,
        /** The server's first line (`short`), in green, with «y N más». */
        val first: String? = null,
        val more: String? = null,
        /** «1 aviso», «3 avisos», and the notes the button opens. */
        val notesLabel: String? = null,
        val notes: List<String> = emptyList(),
        /** «Ya estaba así» lines of an unchanged check. */
        val noops: List<String> = emptyList(),
        /** «Te quedan N cambios…» or «Llegaste a 30…», when five or fewer remain. */
        val capLine: String? = null,
    )

    fun summary(state: RulesController.State): Summary {
        val left = RulesDraft.MAX_OPS - state.derivation.ops.size
        val capLine = if (left in 0..5) (if (left == 0) RulesCopy.TOO_MANY else RulesCopy.remaining(left)) else null
        return when (val answer = state.answer) {
            is RulesController.Answer.Changed -> {
                val items = answer.result.items
                val notes = answer.result.notes
                Summary(
                    title = RulesCopy.changes(items.size),
                    first = items.firstOrNull()?.short,
                    more = if (items.size > 1) "y ${items.size - 1} más" else null,
                    notesLabel = if (notes.isEmpty()) null else if (notes.size == 1) "1 aviso" else "${notes.size} avisos",
                    notes = notes,
                    capLine = capLine,
                )
            }
            is RulesController.Answer.Unchanged -> Summary(title = RulesCopy.NOTHING, noops = answer.noops, capLine = capLine)
            null -> Summary(
                title = if (state.derivation.ops.isEmpty() && state.strip == null) RulesCopy.NOTHING else RulesCopy.changes(state.derivation.ops.size),
                capLine = capLine,
            )
        }
    }

    /** The blocked keys the bar lists with «Quitar» (only while no strip shows). */
    fun blockedLines(state: RulesController.State): List<kotlin.Pair<RuleBlocked, String>> =
        if (state.strip != null) emptyList() else state.derivation.blocked.map { it to RulesCopy.cannotApply(it.name, it.why) }

    /** What the bar's strip says and offers. */
    sealed interface StripAction {
        data object UndoLast : StripAction
        data object Retry : StripAction
        data object Discard : StripAction
        data class Open(val sheet: RulesOpen) : StripAction
    }

    data class StripLine(val text: String, val actions: List<kotlin.Pair<String, StripAction>>)

    fun strip(state: RulesController.State): StripLine? = when (val strip = state.strip) {
        is RulesController.Strip.Refused -> {
            val first = (if (strip.afterListo) RulesCopy.UNDO_THAT else RulesCopy.UNDO_LAST) to StripAction.UndoLast
            val touched = state.lastTouched
            val second = if (strip.afterListo && touched != null) "Abrir" to StripAction.Open(touched) else RulesCopy.DISCARD_ALL to StripAction.Discard
            StripLine(strip.message, listOf(first, second))
        }
        RulesController.Strip.Network -> StripLine(RulesCopy.CHECK_FAILED, listOf(RulesCopy.RETRY to StripAction.Retry))
        RulesController.Strip.Invalid -> StripLine(RulesCopy.INVALID, listOf(RulesCopy.UNDO_LAST to StripAction.UndoLast))
        RulesController.Strip.Churning -> StripLine(RulesCopy.CHURNING, listOf(RulesCopy.RETRY to StripAction.Retry))
        is RulesController.Strip.OverCap -> StripLine(RulesCopy.overCap(strip.count), emptyList())
        RulesController.Strip.Forbidden -> StripLine(RulesCopy.FORBIDDEN, emptyList())
        null -> null
    }

    /** «Revisar y guardar» is drawn at full strength while it can save, or while it shows «Revisando…». */
    fun reviewLit(state: RulesController.State): Boolean = state.canSave || state.checking

    /** «Volver a cargar» with a draft asks first. */
    fun reloadQuestion(state: RulesController.State): String = "Se repiten tus ${state.changeCount} cambios sobre las reglas nuevas."

    // S4 «Guardar reglas»

    /** «1 cambio», «3 cambios». */
    fun reviewCount(result: RulesCheckResult): String = if (result.items.size == 1) "1 cambio" else "${result.items.size} cambios"

    /** S4's «Listas»: the pool lines. */
    fun reviewLists(result: RulesCheckResult): List<RuleLineItem> = result.items.filter { it.kind == "pool" }

    /** S4's «Reglas»: every other line. */
    fun reviewRules(result: RulesCheckResult): List<RuleLineItem> = result.items.filter { it.kind != "pool" }

    /** A pool line's head, «Soporte: + Anel Paz», and its effect capitalized below. */
    fun poolHead(item: RuleLineItem): String = "${item.list ?: ""}: ${item.sign ?: ""} ${item.person ?: ""}"

    /** A rule line's eyebrow: «Se quita», «Cambia · Gali», «Nueva regla», or none (then [RuleLineItem.line]). */
    fun ruleEyebrow(item: RuleLineItem): String? = when (item.kind) {
        "removed" -> "Se quita"
        "changed" -> "Cambia · ${item.person ?: ""}"
        "new" -> "Nueva regla"
        else -> null
    }

    /** «Guardar reglas» is shut while saving, after an unknown save, or while the controller cannot save. */
    fun canPressSave(state: RulesController.State): Boolean = !state.saving && !state.unknownSave && state.canSave

    /** S4 cannot be swiped away while saving or after an unknown save. */
    fun reviewLocked(state: RulesController.State): Boolean = state.saving || state.unknownSave
}

// MARK: R2 «Quién puede» (the ticks not yet handed to the draft)

/**
 * R2's ticks before its «Listo» (or leaving the screen) hands them to the draft as `pool` keys. Keyed `list|pkey`, as
 * the iPhone's screen keeps them; a tick back to what the draft already wants leaves the map.
 */
data class RulesListsEdit(val pending: Map<String, Boolean> = emptyMap()) {
    val isEmpty: Boolean get() = pending.isEmpty()

    /** The ticks as the draft's keys. */
    val changes: Map<RuleKey, RuleValue>
        get() = pending.mapNotNull { (id, on) ->
            val parts = id.split("|", limit = 2)
            if (parts.size != 2) null else RuleKey.Pool(parts[0], parts[1]) to RuleValue.Flag(on)
        }.toMap()

    fun isIn(state: RulesController.State, list: String, pkey: String): Boolean = pending["$list|$pkey"] ?: state.inList(list, pkey)

    fun set(state: RulesController.State, list: String, pkey: String, on: Boolean): RulesListsEdit =
        if (on == state.inList(list, pkey)) RulesListsEdit(pending - "$list|$pkey") else RulesListsEdit(pending + ("$list|$pkey" to on))

    /** «Todos» ticks every candidate that can change; «Ninguno» also unticks every member that can. */
    fun setAll(state: RulesController.State, current: RulesView.RuleList, on: Boolean): RulesListsEdit {
        var out = this
        for (row in current.candidates) if (row.toggle == RuleToggle.Ok) out = out.set(state, current.list, row.pkey, on)
        if (!on) for (row in current.members) if (row.toggle == RuleToggle.Ok) out = out.set(state, current.list, row.pkey, false)
        return out
    }

    /** A8: one `pool` op names at most 40 people in `add` or in `remove`. */
    fun overLimit(state: RulesController.State): Boolean {
        val base = state.base ?: return false
        val live = state.draft.apply(changes, base).live(base)
        for (l in base.lists) {
            var adds = 0
            var removes = 0
            for ((key, value) in live) {
                if (key !is RuleKey.Pool || key.list != l.list) continue
                if (value == RuleValue.Flag(true)) adds++ else removes++
            }
            if (adds > 40 || removes > 40) return true
        }
        return false
    }

    fun passCap(state: RulesController.State): Boolean = state.wouldPassCap(changes)

    /** The foot's line: the 40 limit, else the 30 cap, else none. */
    fun footNote(state: RulesController.State): String? =
        if (overLimit(state)) RulesCopy.POOL_LIMIT else if (passCap(state)) RulesCopy.TOO_MANY else null

    /** «Listo» (and leaving with ticks): only under both limits. */
    fun canCommit(state: RulesController.State): Boolean = !isEmpty && !overLimit(state) && !passCap(state)

    // What the screen lists

    /** «Pueden estar · 2 de 5». */
    fun tickedTitle(state: RulesController.State, current: RulesView.RuleList): String =
        "Pueden estar · ${current.candidates.count { isIn(state, current.list, it.pkey) }} de ${current.candidates.size}"

    /** The rows: ticked-as-read first, then by name, so rows do not jump while editing; filtered by the search. */
    fun candidates(current: RulesView.RuleList, query: String): List<RulesView.Candidate> {
        val wanted = Library.fold(query.trim())
        return current.candidates
            .filter { wanted.isEmpty() || Library.fold(it.name).contains(wanted) }
            .sortedWith(compareBy<RulesView.Candidate> { if (it.isIn) 0 else 1 }.thenBy { it.name })
    }

    /** The empty line: «Nadie en Soporte.» or «Nadie se llama así.», else none. */
    fun emptyLine(current: RulesView.RuleList, rows: List<RulesView.Candidate>): String? = when {
        current.candidates.isEmpty() -> "Nadie en ${current.title}."
        rows.isEmpty() -> "Nadie se llama así."
        else -> null
    }

    /** A row's mark: «Entra · sin guardar» / «Sale · sin guardar» when it moved from the read. */
    fun mark(state: RulesController.State, current: RulesView.RuleList, row: RulesView.Candidate): String? {
        val on = isIn(state, current.list, row.pkey)
        return if (on == row.isIn) null else if (on) "Entra · sin guardar" else "Sale · sin guardar"
    }

    /** Why a row cannot be ticked: the server's reason, or no permission. Null = it can. */
    fun disabledWhy(state: RulesController.State, row: RulesView.Candidate): String? = if (state.editable) row.toggle.why else RulesCopy.FORBIDDEN

    /** The members without the Tipo the list asks for («En esta lista sin el Tipo que pide»). */
    fun wrongTipo(current: RulesView.RuleList): List<RulesView.ListMember> = current.members.filter { !it.fits }

    /** That warning's button: «Quitar de la lista», or «Sale · sin guardar» once ticked out (a tap puts it back). */
    fun wrongTipoButton(state: RulesController.State, current: RulesView.RuleList, member: RulesView.ListMember): String? {
        if (!state.editable || member.toggle != RuleToggle.Ok) return null
        return if (!isIn(state, current.list, member.pkey)) "Sale · sin guardar" else "Quitar de la lista"
    }

    /** «Mes por medio fuera de Líderes Domingo»: only on «líder domingo». */
    fun cadenceWarnings(base: RulesView, current: RulesView.RuleList): List<RulesView.Warning> =
        if (current.list == "líder domingo") base.warnings.filter { it.kind == "cadenceOutside" } else emptyList()

    /** «Hoy: Soporte» / «Hoy: en ninguna lista». */
    fun whereNow(base: RulesView, pkey: String): String {
        val inLists = base.lists.filter { l -> l.members.any { it.pkey == pkey } }.map { it.title }
        return if (inLists.isEmpty()) "Hoy: en ninguna lista" else "Hoy: ${inLists.joinToString(", ")}"
    }

    /** «No aparecen aquí»: the singers whose Tipo leaves them out of this list. */
    fun hidden(base: RulesView, current: RulesView.RuleList): List<RulesView.Voice> {
        val fits = current.candidates.map { it.pkey }.toSet()
        return base.voices.filter { it.pkey !in fits }
    }

    fun hiddenLine(current: RulesView.RuleList): String = "Su Tipo no incluye «${current.title}». Se cambia en Personas, en la web."

    /** The members the list keeps who left Alabanza, or none. */
    fun outsideLine(current: RulesView.RuleList): String? = when {
        current.outside <= 0 -> null
        current.outside == 1 -> "1 persona de la lista ya no está en Alabanza; Auto no la toma en cuenta."
        else -> "${current.outside} personas de la lista ya no están en Alabanza; Auto no las toma en cuenta."
    }

    /** The segments' labels: each list's title and member count. */
    fun segments(base: RulesView): List<Triple<String, String, Int>> = base.lists.map { Triple(it.list, it.title, it.members.size) }

    companion object {
        const val TIPO_TITLE = "En esta lista sin el Tipo que pide"
        const val TIPO_LEDE = "No entra a Auto desde la lista. Si una regla todavía la nombra, el mes no se genera hasta que quites esa regla."
        const val CADENCE_TITLE = "Mes por medio fuera de Líderes Domingo"
        const val TITLE = "Quién puede"
        const val LEDE = "Quién puede dirigir y quién apoya. Auto solo elige de estas listas."

        fun tipoRow(member: RulesView.ListMember, current: RulesView.RuleList): String = "${member.name} — ${current.title}"
        fun search(current: RulesView.RuleList): String = "Buscar en ${current.title}"
    }
}

// MARK: The places (UX §5)

/** The eleven places grouped so no label needs an abbreviation. */
object RulesPlaces {
    data class Section(val title: String, val patterns: List<RulesView.Vocabulary.Pattern>)

    fun sections(vocabulary: RulesView.Vocabulary, whole: String = "Días completos"): List<Section> {
        val all = vocabulary.patterns
        return listOf(
            whole to all.filter { it.seat == "todo" },
            "En domingo" to all.filter { it.seat != "todo" && it.day == "domingo" },
            "En sábado" to all.filter { it.seat != "todo" && it.day == "sábado" },
            "Cualquier día" to all.filter { it.seat != "todo" && it.day == "ambos" },
        ).filter { it.second.isNotEmpty() }.map { Section(it.first, it.second) }
    }
}

// MARK: S1 «Reglas de …» (one person)

/** S1's model over the card as read with the draft laid over it; [edit] is the sheet's local copy. */
data class RulesPersonSheet(val pkey: String, val initial: RulesPersonDraft, val edit: RulesPersonDraft) {
    fun card(base: RulesView): RulesView.Card? = base.card(pkey)
    fun canAdd(base: RulesView): Boolean = base.voice(pkey)?.addable ?: false
    fun locked(base: RulesView): String? = card(base)?.locked
    fun editable(state: RulesController.State, base: RulesView): Boolean = state.editable && locked(base) == null
    fun name(base: RulesView): String = base.name(pkey)
    val changes: Map<RuleKey, RuleValue> get() = edit.changes(pkey, initial)

    fun with(edit: RulesPersonDraft): RulesPersonSheet = copy(edit = edit)

    fun canCommit(state: RulesController.State, base: RulesView): Boolean {
        if (edit == initial) return false
        if (card(base) == null && edit.isEmpty) return false
        return !state.wouldPassCap(changes)
    }

    /** The card goes whole (a non-keyless card left with no clause). */
    fun emptied(base: RulesView): Boolean {
        val card = card(base) ?: return false
        return !card.keyless && edit.isEmpty
    }

    fun footNote(state: RulesController.State, base: RulesView): String? = when {
        edit == initial -> "Sin cambios"
        card(base) == null && edit.isEmpty -> "Elige al menos una regla."
        state.wouldPassCap(changes) -> RulesCopy.TOO_MANY
        emptied(base) -> RulesCopy.emptied(name(base))
        else -> null
    }

    enum class Tone { Dim, Warning, Negative }

    fun footTone(state: RulesController.State, base: RulesView): Tone =
        if (emptied(base)) Tone.Negative else if (state.wouldPassCap(changes)) Tone.Warning else Tone.Dim

    /** The strips at the top: locked, «Aquí solo puedes quitar reglas.», overlap, name issue, counts locked. */
    fun notices(base: RulesView): List<kotlin.Pair<String, Tone>> {
        val card = card(base)
        val out = mutableListOf<kotlin.Pair<String, Tone>>()
        val locked = locked(base)
        if (locked != null) {
            out.add(locked to Tone.Warning)
        } else if (!canAdd(base)) {
            out.add(((card?.whyNot ?: base.voice(pkey)?.why ?: RulesCopy.NO_VOICE) + " Aquí solo puedes quitar reglas.") to Tone.Warning)
        }
        card?.flags?.overlap?.let { out.add(it to Tone.Negative) }
        card?.flags?.nameIssue?.let { out.add(it to Tone.Warning) }
        card?.countsLocked?.let { out.add(it to Tone.Warning) }
        return out
    }

    /** With «Mostrar notación», the card's chips' notation. */
    fun notation(base: RulesView): String? = card(base)?.chips?.joinToString(" · ") { it.notation }

    /** A «Nunca le toca» chip can change when editable and it is on, or an add can name the person. */
    fun canToggleNever(state: RulesController.State, base: RulesView, pattern: RulePattern): Boolean =
        editable(state, base) && (pattern in edit.never || canAdd(base))

    /** «Veces al mes»: by place, then limit. */
    fun countIds(base: RulesView): List<RulesCountID> =
        edit.counts.keys.sortedWith(compareBy<RulesCountID> { base.place(it.pattern) }.thenBy { it.limit })

    fun countDetail(id: RulesCountID): String = when (val amount = edit.counts[id]) {
        is RuleAmount.Value -> "${id.limit} ${amount.n} al mes"
        is RuleAmount.Minus -> "${id.limit} los domingos del mes menos ${amount.n}"
        null -> ""
    }

    fun countChanged(id: RulesCountID): Boolean = initial.counts[id] != edit.counts[id]

    /** «+ Añadir un número»: editable, an add can name them, and the card's counts are not locked. */
    fun canAddCount(state: RulesController.State, base: RulesView): Boolean =
        editable(state, base) && canAdd(base) && card(base)?.countsLocked == null

    /** «Semanas libres»: by week, then place. */
    fun weeks(base: RulesView): List<RulesView.Week> =
        edit.weeks.sortedWith(compareBy<RulesView.Week> { it.week }.thenBy { base.place(it.pattern) })

    fun weekTitle(week: RulesView.Week): String = if (week.pattern == RulesWeekEditor.WHOLE) "Semana ${week.week} libre" else "Semana ${week.week}"

    fun weekDetail(week: RulesView.Week, base: RulesView): String =
        if (week.pattern == RulesWeekEditor.WHOLE) "No le toca nada esa semana" else "Sin ${base.label(week.pattern).lowercase()}"

    fun weekChanged(week: RulesView.Week): Boolean = week !in initial.weeks

    fun canAddWeek(state: RulesController.State, base: RulesView): Boolean = editable(state, base) && canAdd(base)

    /** «Mes por medio»'s switch: shut when not editable, or turning it on with no add. */
    fun cadenceEnabled(state: RulesController.State, base: RulesView): Boolean = editable(state, base) && (edit.cadence || canAdd(base))

    /** «Mes por medio fuera de Líderes Domingo» for this card, under the switch. */
    fun cadenceOutside(base: RulesView): String? {
        val target = card(base)?.let { "card:${it.id}" }
        return base.warnings.firstOrNull { it.kind == "cadenceOutside" && it.target == target }?.text
    }

    /** «Fuera del balance total»'s switch. */
    fun exemptEnabled(state: RulesController.State, base: RulesView): Boolean =
        editable(state, base) && (edit.balance == RuleBalance.Exempt || canAdd(base))

    /** «Quitar todas las reglas de …»: a stored, keyed card with something left. */
    fun showsClear(state: RulesController.State, base: RulesView): Boolean {
        val card = card(base) ?: return false
        return editable(state, base) && !card.keyless && !edit.isEmpty
    }

    fun clearLabel(base: RulesView, confirming: Boolean): String = if (confirming) "Tocar otra vez para quitar" else "Quitar todas las reglas de ${name(base)}"

    companion object {
        fun open(pkey: String, state: RulesController.State, base: RulesView): RulesPersonSheet {
            val shown = RulesPersonDraft.shown(pkey, base, state.draft)
            return RulesPersonSheet(pkey, shown, shown)
        }

        const val CADENCE_TITLE = "Mes por medio"
        const val CADENCE_DETAIL = "Dirige domingo un mes sí y uno no."
        const val CADENCE_NOTE = "Solo cambia cuántas veces dirige domingo; en BGV y Coro participa igual que todos. Le toca el mes siguiente a uno en que no dirigió domingo, si puede al menos un domingo. En el mes que no le toca, de preferencia dirige un sábado. Solo aplica si está en Líder Domingo."
        const val EXEMPT_TITLE = "Fuera del balance total"
        const val EXEMPT_DETAIL = "Su carga total del mes no se compara con la del resto."
        const val EXEMPT_NOTE = "Sigue contando para la equidad de cada lugar que puede cubrir (por ejemplo, Lead de domingo)."
        const val SLACK_NOTE = "Auto ya no la usa; solo pesa al llenar especiales"

        /** «Holgura 2»: the stored number as the iPhone's `formatted()` draws it (no trailing «.0»). */
        fun slackLine(value: Double): String =
            "Holgura ${if (value == Math.floor(value) && !value.isInfinite()) value.toLong().toString() else value.toString()}"
    }
}

/** S1a «¿Cuántas veces al mes?»: one count, new ([original] null) or as it was. */
data class RulesCountEditor(
    val original: RulesCountID?,
    val pattern: RulePattern,
    val limit: String,
    val bySundays: Boolean,
    val number: Int,
    val minus: Int,
) {
    val id: RulesCountID get() = RulesCountID(pattern, limit)
    val amount: RuleAmount get() = if (bySundays) RuleAmount.Minus(minus) else RuleAmount.Value(number)

    fun duplicate(edit: RulesPersonDraft): Boolean = id != original && edit.counts[id] != null

    fun changed(edit: RulesPersonDraft): Boolean = original == null || original != id || edit.counts[original] != amount

    fun canCommit(edit: RulesPersonDraft): Boolean = !duplicate(edit) && changed(edit)

    /** «Listo»: the old key goes if the place or limit moved, the new one takes the amount. */
    fun commit(edit: RulesPersonDraft): RulesPersonDraft {
        val counts = LinkedHashMap(edit.counts)
        if (original != null && original != id) counts.remove(original)
        counts[id] = amount
        return edit.copy(counts = counts)
    }

    /** «Quitar este número». */
    fun remove(edit: RulesPersonDraft): RulesPersonDraft = original?.let { edit.copy(counts = edit.counts - it) } ?: edit

    /** The stepper's ranges: 0…31 fixed, 0…5 «menos». */
    fun withNumber(n: Int): RulesCountEditor = copy(number = n.coerceIn(0, 31))
    fun withMinus(n: Int): RulesCountEditor = copy(minus = n.coerceIn(0, 5))

    /** «En un mes de 4 domingos: 3. En uno de 5: 4.» */
    val sundaysLine: String get() = "En un mes de 4 domingos: ${maxOf(0, 4 - minus)}. En uno de 5: ${maxOf(0, 5 - minus)}."

    fun duplicateLine(name: String, base: RulesView): String = "$name ya tiene un número «$limit» para ${base.label(pattern).lowercase()}: cámbialo ahí."

    companion object {
        const val TITLE = "¿CUÁNTAS VECES AL MES?"
        const val ONLY_REMOVE = "Aquí solo puedes quitar este número."
        const val DUPLICATE_NOTE = "Ese número ya existe."
        const val BY_SUNDAYS = "Según los domingos del mes"
        const val BY_SUNDAYS_DETAIL = "En vez de un número fijo: «los domingos del mes menos…»"

        fun open(original: RulesCountID?, edit: RulesPersonDraft): RulesCountEditor {
            val amount = original?.let { edit.counts[it] }
            val pattern = original?.pattern ?: RulePattern("domingo", "todo")
            val limit = original?.limit ?: "como máximo"
            return when (amount) {
                is RuleAmount.Minus -> RulesCountEditor(original, pattern, limit, true, 2, amount.n)
                is RuleAmount.Value -> RulesCountEditor(original, pattern, limit, false, amount.n, 1)
                null -> RulesCountEditor(original, pattern, limit, false, 2, 1)
            }
        }

        /** «Como máximo», «Al menos», «Exactamente». */
        fun limitLabels(base: RulesView): List<kotlin.Pair<String, String>> = base.vocabulary.limits.map { it.limit to it.limit.capitalizedFirst() }
    }
}

/** S1b «Semana libre»: one week, new or as it was. */
data class RulesWeekEditor(val original: RulesView.Week?, val week: Int, val pattern: RulePattern) {
    val current: RulesView.Week get() = RulesView.Week(week, pattern)

    fun duplicate(edit: RulesPersonDraft): Boolean = current != original && current in edit.weeks

    fun canCommit(edit: RulesPersonDraft): Boolean = !duplicate(edit) && current != original

    fun commit(edit: RulesPersonDraft): RulesPersonDraft {
        val weeks = edit.weeks.toMutableSet()
        original?.let { weeks.remove(it) }
        weeks.add(current)
        return edit.copy(weeks = weeks)
    }

    /** «Quitar esta semana». */
    fun remove(edit: RulesPersonDraft): RulesPersonDraft = original?.let { edit.copy(weeks = edit.weeks - it) } ?: edit

    companion object {
        /** «Nada (semana libre)»: the whole week. */
        val WHOLE = RulePattern("ambos", "todo")
        const val WHOLE_LABEL = "Nada (semana libre)"
        const val TITLE = "SEMANA LIBRE"
        const val ONLY_REMOVE = "Aquí solo puedes quitar esta semana."
        const val DUPLICATE_NOTE = "Esa semana ya está."
        val WEEKS = 1..5

        fun open(original: RulesView.Week?): RulesWeekEditor = RulesWeekEditor(original, original?.week ?: 1, original?.pattern ?: WHOLE)

        /** A place's label in this editor (the whole week relabelled). */
        fun label(pattern: RulesView.Vocabulary.Pattern): String = if (pattern.wire == WHOLE) WHOLE_LABEL else pattern.label
    }
}

// MARK: P «Elegir persona»

object RulesPicker {
    data class Group(val title: String, val voices: List<RulesView.Voice>)

    /** «Sin reglas propias» / «Ya tienen reglas» for a new card, else «Quienes cantan»; empty groups left out. */
    fun groups(base: RulesView, query: String, newCard: Boolean): List<Group> {
        val wanted = Library.fold(query.trim())
        val shown = base.voices.filter { wanted.isEmpty() || Library.fold(it.name).contains(wanted) }
        val groups = if (newCard) {
            listOf(Group("Sin reglas propias", shown.filter { !it.card }), Group("Ya tienen reglas", shown.filter { it.card }))
        } else {
            listOf(Group("Quienes cantan", shown))
        }
        return groups.filter { it.voices.isNotEmpty() }
    }

    fun nobody(base: RulesView, query: String): Boolean {
        val wanted = Library.fold(query.trim())
        return base.voices.none { wanted.isEmpty() || Library.fold(it.name).contains(wanted) }
    }

    /** Why a row cannot be picked (null = it can). Someone who already has a card opens it, even when no add can name them. */
    fun why(voice: RulesView.Voice, excluded: Set<String>, newCard: Boolean): String? = when {
        voice.pkey in excluded -> "Ya está en esta regla"
        voice.addable || (newCard && voice.card) -> null
        else -> voice.why
    }

    fun eyebrow(newCard: Boolean): String = if (newCard) "Reglas nuevas" else "Elegir"

    const val TITLE = "Elegir persona"
    const val MISSING = "¿No está? Solo aparecen quienes tienen «Voz» en su Tipo."
    const val NO_MATCH = "Nadie se llama así."
}

// MARK: S2 «No coinciden» and S3 «Cada semana»

/** S2: a pair, new ([key] null) or the one being edited (in the rules or added by this draft). */
data class RulesPairSheet(val key: RuleKey?, val a: String?, val b: String?, val pattern: RulePattern) {
    val newKey: RuleKey? get() = if (a != null && b != null && a != b) RuleKey.pair(a, b, pattern) else null

    /** A9: a rule naming someone no add can name can only be removed. */
    fun onlyRemove(base: RulesView): Boolean = key != null && listOfNotNull(a, b).any { !(base.voice(it)?.addable ?: false) }

    fun exists(state: RulesController.State, base: RulesView): Boolean {
        val k = newKey ?: return false
        if (k == key) return false
        return state.draft.value(k, base) == RuleValue.Flag(true)
    }

    val changes: Map<RuleKey, RuleValue>
        get() {
            val k = newKey ?: return emptyMap()
            if (k == key) return emptyMap()
            return buildMap {
                put(k, RuleValue.Flag(true))
                key?.let { put(it, RuleValue.Flag(false)) }
            }
        }

    fun note(state: RulesController.State, base: RulesView): String? = when {
        exists(state, base) -> "Esa regla ya existe."
        key != null && changes.isNotEmpty() -> "Se quita la regla anterior y se añade esta."
        else -> null
    }

    fun canCommit(state: RulesController.State, base: RulesView): Boolean =
        changes.isNotEmpty() && !exists(state, base) && !state.wouldPassCap(changes)

    val doneLabel: String get() = if (key == null) "Añadir a mis cambios" else "Listo"
    val eyebrow: String get() = if (key == null) "Regla nueva" else "Regla"

    /** «Listo»'s `touched`: the new rule's sheet. */
    val touched: RulesOpen? get() = newKey?.let { RulesOpen.Pair(it) }

    fun pickA(pkey: String): RulesPairSheet = copy(a = pkey)
    fun pickB(pkey: String): RulesPairSheet = copy(b = pkey)

    /** The picker leaves out the other slot's person. */
    fun excludedFor(slotA: Boolean): Set<String> = setOfNotNull(if (slotA) b else a)

    /** «Ya tienen:» the other pairs between the two, or (empty) «X y Y no tienen otra regla entre ellos.». */
    fun between(base: RulesView): List<RulesView.Pair> {
        val x = a ?: return emptyList()
        val y = b ?: return emptyList()
        return base.pairs.filter { setOf(it.a.pkey, it.b.pkey) == setOf(x, y) && it.key != key }
    }

    fun noneBetween(base: RulesView): String? {
        val x = a ?: return null
        val y = b ?: return null
        return if (between(base).isEmpty()) "${base.name(x)} y ${base.name(y)} no tienen otra regla entre ellos." else null
    }

    companion object {
        const val TITLE = "No coinciden"
        const val LEDE = "Auto no pone a estas dos personas juntas."
        const val ONLY_REMOVE = "Esta regla nombra a alguien que ya no canta en Alabanza o cuyo nombre no es único: solo puedes quitarla."
        const val WHERE = "¿Dónde no coinciden?"
        const val REMOVE = "Quitar esta regla"

        fun open(key: RuleKey?): RulesPairSheet =
            if (key is RuleKey.PairKey) RulesPairSheet(key, key.a, key.b, key.pattern) else RulesPairSheet(null, null, null, RulePattern("ambos", "líder"))
    }
}

/** S3: a group of 2 to 12, new or the one being edited. */
data class RulesGroupSheet(val key: RuleKey?, val chosen: Set<String>, val pattern: RulePattern) {
    val newKey: RuleKey? get() = if (chosen.size in 2..12) RuleKey.group(chosen.toList(), pattern) else null

    fun onlyRemove(base: RulesView): Boolean = (key as? RuleKey.GroupKey)?.pkeys?.any { !(base.voice(it)?.addable ?: false) } ?: false

    fun exists(state: RulesController.State, base: RulesView): Boolean {
        val k = newKey ?: return false
        if (k == key) return false
        return state.draft.value(k, base) == RuleValue.Flag(true)
    }

    val changes: Map<RuleKey, RuleValue>
        get() {
            val k = newKey ?: return emptyMap()
            if (k == key) return emptyMap()
            return buildMap {
                put(k, RuleValue.Flag(true))
                key?.let { put(it, RuleValue.Flag(false)) }
            }
        }

    fun note(state: RulesController.State, base: RulesView): String? = when {
        exists(state, base) -> "Esa regla ya existe."
        key != null && changes.isNotEmpty() -> "Se quita el grupo anterior y se añade este."
        else -> null
    }

    fun canCommit(state: RulesController.State, base: RulesView): Boolean =
        changes.isNotEmpty() && !exists(state, base) && !state.wouldPassCap(changes)

    val doneLabel: String get() = if (key == null) "Añadir a mis cambios" else "Listo"
    val eyebrow: String get() = if (key == null) "Regla nueva" else "Regla"
    val touched: RulesOpen? get() = newKey?.let { RulesOpen.Group(it) }

    /** «Personas · 3 de 12». */
    val countTitle: String get() = "Personas · ${chosen.size} de 12"

    /** «Elige al menos dos.» / «Máximo 12.», else none. */
    val sizeLine: String?
        get() = when {
            chosen.size < 2 -> "Elige al menos dos."
            chosen.size >= 12 -> "Máximo 12."
            else -> null
        }

    fun toggle(pkey: String): RulesGroupSheet = copy(chosen = if (pkey in chosen) chosen - pkey else chosen + pkey)

    /** A row of the list: chosen people who no longer sing first (shown on, shut), then the voices. */
    data class Row(val pkey: String, val name: String, val photo: String?, val on: Boolean, val disabledWhy: String?)

    fun rows(state: RulesController.State, base: RulesView, query: String): List<Row> {
        val wanted = Library.fold(query.trim())
        // The chosen first, as the sheet opened (no jumping while ticking).
        val start = (key as? RuleKey.GroupKey)?.pkeys?.toSet().orEmpty()
        val extra = chosen - base.voices.map { it.pkey }.toSet()
        val voices = base.voices
            .filter { wanted.isEmpty() || Library.fold(it.name).contains(wanted) }
            .sortedWith(compareBy<RulesView.Voice> { if (it.pkey in start) 0 else 1 }.thenBy { it.name })
        val shut = onlyRemove(base) || !state.editable
        return extra.sorted().map { Row(it, base.name(it), base.photo(it), true, RulesCopy.NO_VOICE) } +
            voices.map { voice ->
                val on = voice.pkey in chosen
                val why = when {
                    shut -> ""
                    !on && !voice.addable -> voice.why
                    !on && chosen.size >= 12 -> "Máximo 12."
                    else -> null
                }
                Row(voice.pkey, voice.name, voice.photo, on, why)
            }
    }

    companion object {
        const val TITLE = "Cada semana"
        const val LEDE = "Cada semana debe estar al menos una de estas personas."
        const val ONLY_REMOVE = "Este grupo nombra a alguien que ya no canta en Alabanza o cuyo nombre no es único: solo puedes quitarlo."
        const val WHERE = "¿Dónde?"
        const val REMOVE = "Quitar este grupo"

        fun open(key: RuleKey?): RulesGroupSheet =
            if (key is RuleKey.GroupKey) RulesGroupSheet(key, key.pkeys.toSet(), key.pattern) else RulesGroupSheet(null, emptySet(), RulePattern("domingo", "BGV"))
    }
}
