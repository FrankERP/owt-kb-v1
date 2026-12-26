import SwiftUI

// «Reglas del planeador»'s calls and state (ADR-0091 A-M4, spec D6d–D6h, D7). The draft is a map of
// intents (`RulesDraft`); after every «Listo» this object derives the ops against the rules as read and
// sends them to the check, one at a time (a newer «Listo» wins), and it owns what each answer does: a
// refusal strip, a reread when the rules changed underneath, the review's save and its outcomes.

/// The three calls, injected so the tests drive the state machine without a network.
struct RulesCalls {
    let read: @MainActor () async -> RulesReadOutcome
    let check: @MainActor ([RuleOp]) async -> RulesCheckOutcome
    let save: @MainActor ([RuleOp], String) async -> RulesSaveOutcome

    @MainActor
    static func live(_ model: AppModel) -> RulesCalls {
        RulesCalls(
            read: { await model.rulesRead() },
            check: { await model.rulesCheck($0) },
            save: { await model.rulesSave($0, token: $1) }
        )
    }
}

/// What a sheet edits: one person's card, a pair, a group, or a list.
enum RulesOpen: Identifiable, Equatable {
    case person(String)
    /// An existing pair (its key), or a new one.
    case pair(RuleKey?)
    case group(RuleKey?)
    case pickPerson
    case review

    var id: String {
        switch self {
        case .person(let pkey): "person|\(pkey)"
        case .pair(let key): "pair|\(key.map { String(describing: $0) } ?? "new")"
        case .group(let key): "group|\(key.map { String(describing: $0) } ?? "new")"
        case .pickPerson: "pick"
        case .review: "review"
        }
    }
}

@MainActor
@Observable
final class RulesController {
    enum Phase: Equatable {
        case loading
        case failed
        case absent
        case ready
    }

    /// The last check that answered, with the very ops it judged (the save sends them, never re-derived).
    enum Answer: Equatable {
        case changed(RulesCheckResult, ops: [RuleOp], at: Date)
        case unchanged(noops: [String], notes: [String], existing: [String])
    }

    /// The bar's strip (D6d, D6g, A8).
    enum Strip: Equatable {
        /// The check refused. `afterListo`: the last «Listo» caused it.
        case refused(String, afterListo: Bool)
        case network
        case invalid
        case churning
        case overCap(Int)
        case forbidden
    }

    let calls: RulesCalls
    private let now: () -> Date

    private(set) var phase: Phase = .loading
    private(set) var base: RulesView?
    private(set) var rev: String?
    private(set) var editable = false
    /// Why the rules are shown but cannot change (the server's `lossy` message, or no permission).
    private(set) var readOnly: String?
    private(set) var draft = RulesDraft()
    private(set) var derivation = RulesDerivation()
    private(set) var answer: Answer?
    private(set) var checking = false
    private(set) var strip: Strip?
    /// «Las reglas cambiaron mientras editabas» (D6g), until the admin reviews or discards.
    private(set) var rebased = false
    /// What the last «Listo» touched: «Abrir» on a refusal strip.
    private(set) var lastTouched: RulesOpen?
    /// «Mostrar notación del solver» (off on every visit, as the web).
    var showNotation = false
    /// The sheet up, if any.
    var sheet: RulesOpen?

    // S4
    private(set) var saving = false
    /// A red line inside S4 (a refusal at save, a save that could not run).
    private(set) var saveLine: String?
    /// «No sabemos si se guardó.» (D6h).
    private(set) var unknownSave = false
    /// A toast the screen shows once.
    var toast: AppToast?

    // Haptics
    private(set) var refusals = 0
    private(set) var saves = 0
    private(set) var taps = 0

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var rereadSinceListo = false

    init(calls: RulesCalls, now: @escaping () -> Date = Date.init) {
        self.calls = calls
        self.now = now
    }

    // MARK: Reads

    /// The view the screen draws: the last check's `after` while it stands, else the rules as read.
    var shown: RulesView? {
        if case .changed(let result, _, _) = answer, strip == nil { return result.after }
        return base
    }

    /// How many changes the bar counts: the server's lines once a check answered (UX §1), else the ops.
    var changeCount: Int {
        if case .changed(let result, _, _) = answer { return result.items.count }
        return derivation.ops.count
    }

    var canSave: Bool {
        // A blocked key keeps the save shut: saving the rest could keep only one half of an edit
        // (a removal whose matching add cannot be sent), which the person never asked for.
        guard editable, !checking, strip == nil, !saving, derivation.blocked.isEmpty else { return false }
        if case .changed = answer { return true }
        return false
    }

    /// Whether a sheet's «Listo» may add one more change (D6c's cap).
    var atCap: Bool { derivation.ops.count >= RulesDraft.maxOps }

    func load() async {
        phase = base == nil ? .loading : phase
        let outcome = await calls.read()
        land(outcome)
    }

    @discardableResult
    private func land(_ outcome: RulesReadOutcome) -> Bool {
        switch outcome {
        case .loaded(.absent):
            phase = .absent
            base = nil
            rev = nil
            editable = false
            return true
        case .loaded(.present(let canEdit, let message, let newRev, let view)):
            base = view
            rev = newRev
            editable = canEdit && newRev != nil
            readOnly = canEdit ? nil : message
            phase = .ready
            derivation = draft.ops(base: view)
            return true
        case .forbidden:
            editable = false
            readOnly = RulesCopy.forbidden
            if base == nil { phase = .failed }
            return false
        case .failed:
            if base == nil { phase = .failed }
            return false
        }
    }

    /// Pull to refresh or «Volver a cargar»: with a draft, the draft is replayed on the new rules (D7).
    func reload() async {
        if draft.isEmpty {
            await load()
        } else {
            await rebase()
        }
    }

    // MARK: Editing

    /// A sheet's «Listo»: the keys go into the map, then one check.
    func commit(_ changes: [RuleKey: RuleValue], touched: RulesOpen?) async {
        guard editable, let base else { return }
        guard draft.apply(changes, base: base) else { return }
        taps += 1
        lastTouched = touched
        rereadSinceListo = false
        rebased = false
        await check(afterListo: true)
    }

    func undo() async {
        guard draft.canUndo else { return }
        draft.undo()
        taps += 1
        lastTouched = nil
        await check(afterListo: false)
    }

    /// A row's «Deshacer» or a blocked key's «Quitar»: those keys leave the map.
    func drop(_ keys: [RuleKey]) async {
        draft.drop(keys)
        taps += 1
        await check(afterListo: false)
    }

    func discard() {
        generation += 1
        draft.clear()
        if let base { derivation = draft.ops(base: base) }
        answer = nil
        strip = nil
        checking = false
        rebased = false
        lastTouched = nil
        saveLine = nil
        unknownSave = false
    }

    // MARK: The check (D6d)

    /// Derives the ops and checks them. `rebaseAllowed`: a check answering on other rules than the
    /// base rereads ONCE per user action (D6g).
    func check(afterListo: Bool, rebaseAllowed: Bool = true) async {
        guard let base else { return }
        derivation = draft.ops(base: base)
        generation += 1
        let mine = generation
        saveLine = nil
        guard !draft.isEmpty, !derivation.ops.isEmpty else {
            checking = false
            answer = nil
            strip = nil
            return
        }
        if derivation.ops.count > RulesDraft.maxOps {
            checking = false
            answer = nil
            strip = .overCap(derivation.ops.count)
            return
        }
        let ops = derivation.ops
        checking = true
        let outcome = await calls.check(ops)
        guard mine == generation else { return }
        checking = false
        switch outcome {
        case .changed(let result):
            if result.rev != rev {
                await rulesMoved(rebaseAllowed: rebaseAllowed)
                return
            }
            answer = .changed(result, ops: ops, at: now())
            strip = nil
        case .unchanged(let answerRev, let noops, let notes, let existing):
            if answerRev != rev {
                await rulesMoved(rebaseAllowed: rebaseAllowed)
                return
            }
            answer = .unchanged(noops: noops, notes: notes, existing: existing)
            strip = nil
        case .refused(let code, let message):
            switch code {
            case "changed":
                await rulesMoved(rebaseAllowed: rebaseAllowed)
            case "absent", "lossy":
                answer = nil
                strip = nil
                await load()
            default:
                await refusedEdit(message, afterListo: afterListo, rebaseAllowed: rebaseAllowed)
            }
        case .invalid:
            answer = nil
            strip = .invalid
            refusals += 1
        case .forbidden:
            answer = nil
            editable = false
            readOnly = RulesCopy.forbidden
            strip = .forbidden
        case .failed:
            answer = nil
            strip = .network
        }
    }

    /// A11: before a refusal strip, one silent reread since the last «Listo» — a rename or a lost «Voz»
    /// moves no `rev` but changes the strings the ops send.
    private func refusedEdit(_ message: String, afterListo: Bool, rebaseAllowed: Bool) async {
        if !rereadSinceListo {
            rereadSinceListo = true
            let before = base
            let mine = generation
            // The previous answer no longer stands for this draft: nothing may save it while we reread.
            answer = nil
            checking = true
            let outcome = await calls.read()
            guard mine == generation else { return }
            checking = false
            if case .loaded(.present(_, _, let newRev, let view)) = outcome {
                if newRev != rev {
                    land(outcome)
                    rebased = true
                    await check(afterListo: false, rebaseAllowed: false)
                    return
                }
                if view != before {
                    land(outcome)
                    await check(afterListo: afterListo, rebaseAllowed: false)
                    return
                }
            }
        }
        answer = nil
        strip = .refused(message, afterListo: afterListo)
        refusals += 1
    }

    private func rulesMoved(rebaseAllowed: Bool) async {
        if rebaseAllowed {
            await rebase()
        } else {
            answer = nil
            strip = .churning
        }
    }

    /// D6g: reread, keep the map, compare it with the new rules, check again.
    func rebase() async {
        generation += 1
        let mine = generation
        checking = true
        let outcome = await calls.read()
        guard mine == generation else { return }
        checking = false
        guard land(outcome) else {
            if case .forbidden = outcome { strip = .forbidden } else { strip = .network }
            return
        }
        guard phase == .ready, !draft.isEmpty else {
            answer = nil
            strip = nil
            return
        }
        rebased = true
        await check(afterListo: false, rebaseAllowed: false)
    }

    /// «Intentar de nuevo» on the bar.
    func retry() async {
        if strip == .churning {
            await rebase()
        } else {
            await check(afterListo: false)
        }
    }

    // MARK: S4 (D6e, D6f)

    /// Opening S4: an answer older than 25 minutes is checked again first.
    func openReview() async {
        if case .changed(_, _, let at) = answer, now().timeIntervalSince(at) > 25 * 60 {
            await check(afterListo: false)
        }
        saveLine = nil
        if case .changed = answer { sheet = .review }
    }

    /// «Guardar reglas»: the very ops the shown answer judged, with its token. Returns whether S4 closes.
    @discardableResult
    func save() async -> Bool {
        guard case .changed(let result, let ops, _) = answer, !saving, !checking, strip == nil,
              derivation.blocked.isEmpty else { return false }
        // Any check or reread still in flight answers for a draft this save is about to settle.
        generation += 1
        saving = true
        saveLine = nil
        let outcome = await calls.save(ops, result.token)
        saving = false
        switch outcome {
        case .saved:
            saves += 1
            draftLanded(toast: .good(RulesCopy.saved))
            await reloadAfterSave()
            return true
        case .unchanged:
            draftLanded(toast: .info(RulesCopy.alreadySo))
            await reloadAfterSave()
            return true
        case .refused(let code, let message):
            switch code {
            case "expired":
                await expired(was: result.items)
                return false
            case "not_the_checked", "changed":
                sheet = nil
                await rebase()
                return true
            case "absent", "lossy":
                sheet = nil
                answer = nil
                await load()
                return true
            default:
                saveLine = message
                refusals += 1
                return false
            }
        case .invalid:
            saveLine = RulesCopy.invalid
            return false
        case .forbidden:
            editable = false
            readOnly = RulesCopy.forbidden
            saveLine = RulesCopy.forbidden
            return false
        case .failed:
            saveLine = RulesCopy.saveFailed
            return false
        case .unknown:
            unknownSave = true
            return false
        }
    }

    /// After a save: the new rules, or a line saying the screen still shows the old ones.
    private func reloadAfterSave() async {
        if !land(await calls.read()) {
            toast = .info(RulesCopy.savedStale)
        }
    }

    /// The token ran out: check again; the same lines keep S4 with the new token.
    private func expired(was items: [RuleLineItem]) async {
        await check(afterListo: false)
        if case .changed(let result, _, _) = answer {
            saveLine = result.items == items ? nil : RulesCopy.expiredChanged
        } else {
            sheet = nil
        }
    }

    /// D6h «Comprobar»: reread; no op left means the save landed whole.
    func verifyUnknown() async {
        let outcome = await calls.read()
        guard land(outcome), let base else {
            saveLine = RulesCopy.checkFailed
            return
        }
        unknownSave = false
        let left = draft.ops(base: base)
        if left.ops.isEmpty && left.blocked.isEmpty {
            draftLanded(toast: .good(RulesCopy.verified))
            sheet = nil
        } else {
            await check(afterListo: false)
        }
    }

    private func draftLanded(toast line: AppToast) {
        draft.clear()
        answer = nil
        strip = nil
        rebased = false
        lastTouched = nil
        unknownSave = false
        saveLine = nil
        toast = line
        sheet = nil
    }

    // MARK: Marks (from the map, never from comparing sentences)

    func touches(_ pkey: String) -> Bool { !draft.keys(naming: pkey).filter { $0.cardPkey == pkey }.isEmpty }

    func removesCard(_ pkey: String) -> Bool { derivation.removedCards.contains(pkey) }

    /// A base pair or group the draft takes away.
    func removes(_ key: RuleKey?) -> Bool {
        guard let key, let base else { return false }
        return draft.value(key, in: base) == .flag(false) && RulesDraft.baseValue(key, in: base) == .flag(true)
    }

    /// The pairs or groups the draft adds (not in the base).
    var addedPairs: [RuleKey] {
        guard let base else { return [] }
        return draft.live(on: base).compactMap { key, value in
            if case .pairKey = key, value == .flag(true) { return key }
            return nil
        }.sorted { String(describing: $0) < String(describing: $1) }
    }

    var addedGroups: [RuleKey] {
        guard let base else { return [] }
        return draft.live(on: base).compactMap { key, value in
            if case .groupKey = key, value == .flag(true) { return key }
            return nil
        }.sorted { String(describing: $0) < String(describing: $1) }
    }

    /// The list membership the draft wants, for R2.
    func inList(_ list: String, _ pkey: String) -> Bool {
        guard let base else { return false }
        return draft.value(.pool(list: list, pkey: pkey), in: base) == .flag(true)
    }

    func listChanged(_ list: String, _ pkey: String) -> Bool {
        draft.values[.pool(list: list, pkey: pkey)] != nil
    }
}
