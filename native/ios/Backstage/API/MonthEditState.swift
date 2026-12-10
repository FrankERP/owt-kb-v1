import Foundation

// The rules of «Editar mes» (ADR-0091 A-M3, spec D6/D7): the one place that decides what a check's
// or a save's answer does to the screen. Its shape is A-W4's (`TeamEditState`), month-wide:
//
//  - the draft is a list of STEPS, each one admin action holding one or more edits; «Deshacer» drops
//    the last step, and a refusal drops the step holding the refused edit;
//  - only the newest check lands; while one is on its way the board draws the newest step over the
//    last clean board, marked «Revisando…» (A7: it only shows);
//  - «Guardar» sends ALL of the landed answer's `changes`, as they came;
//  - a save body that may have written is never replayed as a list: it is repeated frozen, or the
//    steps are dropped and the month re-opens from stored (ADR-0066's rule after a save starts).

struct MonthEditState: Equatable, Sendable {
    /// The longest edit list the check door takes (D3).
    static let maxEdits = 200
    /// The most services one save takes (`MAX_CHANGES`).
    static let maxChanges = 31

    /// A check that landed, with the steps it was checked for and its `changes` as JSON bytes.
    struct Landed: Equatable, Sendable {
        let answer: MonthCheckAnswer
        let changes: Data?
        let steps: [MonthStep]
    }

    struct Ticket: Equatable, Sendable {
        let number: Int
        let steps: [MonthStep]
    }

    /// A landed answer with no refusal: the board that list comes to (a preview's base).
    struct CleanBoard: Equatable, Sendable {
        let edits: [MonthEdit]
        let board: MonthBoard
    }

    /// What the board draws: a landed board, or the step on its way drawn over a clean one.
    struct Shown: Equatable, Sendable {
        let board: MonthBoard
        /// The places the check on its way may still change; empty when nothing is on its way.
        let revising: Set<MonthCell>
    }

    /// What a forced step does, for the rule sheet's words.
    enum ForceKind: Equatable, Sendable {
        case assign, move, replace
    }

    /// A question only the admin answers before the draft goes on.
    enum Ask: Equatable, Sendable {
        /// The last step breaks a rule (D6): «… de todos modos» re-sends it forced.
        case force(sentence: String, rules: [String], kind: ForceKind)
        /// A date move makes findings no confirm covers (D4b): «Mover de todos modos» confirms them.
        case confirm(service: String, label: String, findings: [MonthCheckAnswer.Unconfirmed])
    }

    /// What the last save came to (D6's table).
    enum SaveResult: Equatable, Sendable {
        case done(count: Int, noticesUnconfirmed: Bool)
        /// First attempt, `stale_revision`: «Revisar de nuevo» (same steps) or «Descartar y volver a cargar».
        case stale(String)
        /// `retry: true`: «Intentar de nuevo» with the same body.
        case retry
        /// First attempt, refused before any write: «Revisar de nuevo» with the same steps.
        case refused(String)
        /// A body that may have written was refused: the steps are dropped, the month re-opens.
        case dropped
        /// `check_again`: part saved; the steps are dropped and the month re-opens.
        case partial(headline: String, lines: [String], rereadLater: Bool)
        /// `repeat_same_call`: «Terminar de guardar» with the same body.
        case unfinished(headline: String, lines: [String])
        /// It may have landed: «Guardar de nuevo» (same body) or «Descartar y volver a cargar».
        case unknown
        case failed(String)
        case forbidden

        var line: String {
            switch self {
            case .done(let count, let unconfirmed):
                return MonthEditCopy.saved(count) + (unconfirmed ? ". " + MonthEditCopy.noticesUnconfirmed : "")
            case .stale(let line), .refused(let line), .failed(let line): return line
            case .retry: return MonthEditCopy.retry
            case .dropped: return MonthEditCopy.mayHaveWritten
            case .partial(let headline, _, _), .unfinished(let headline, _): return headline
            case .unknown: return MonthEditCopy.unknown
            case .forbidden: return MonthEditCopy.forbidden
            }
        }

        /// A line that stays above the month while the admin goes on (the draft is already gone).
        var isBanner: Bool {
            switch self {
            case .done, .dropped, .partial, .failed, .forbidden: true
            default: false
            }
        }
    }

    let month: String
    let today: String
    /// A service of ANOTHER month moving into this one (D4l): every check carries it.
    let incoming: String?

    private(set) var steps: [MonthStep] = []
    private(set) var landed: Landed?
    private(set) var inFlight: Ticket?
    private var checks = 0
    private(set) var notice: String?
    private(set) var ask: Ask?
    /// The opening check failed: the screen has only the line and «Intentar de nuevo».
    private(set) var openFailed = false
    private(set) var forbidden = false
    /// An unsettled save body: only the same body settles it.
    private(set) var pending: Data?
    /// How many attempts of `pending` have been sent.
    private(set) var attempts = 0
    /// Some attempt of `pending` ended with anything but a pre-write refusal (D6).
    private(set) var mayHaveWritten = false
    private(set) var saving = false
    private(set) var saveResult: SaveResult?
    /// Counts what the server sent back: the warning haptic.
    private(set) var sentBack = 0
    /// Lookups (candidates, targets, fill, copy) count apart and never land on the board.
    private(set) var lookupNumber = 0
    /// The labels of the services the pending body saves, for its result lines.
    private var savingLabels: [String: String] = [:]
    private var clean: [CleanBoard] = []
    /// Everyone a board or a candidate list named, so a preview can draw who a place adds.
    private var known: [String: MonthBoard.Member] = [:]
    /// The line of a step the server sent back, kept across the automatic check of the rest.
    private var carried: String?
    /// The month is being read again from stored (after a save, a write or «Descartar»): the landed
    /// steps no longer describe it, so a failed read never puts them back.
    private var rereading = false

    init(month: String, today: String, incoming: String? = nil) {
        self.month = month
        self.today = today
        self.incoming = incoming
    }

    // MARK: What the screen reads

    var board: MonthBoard? { landed?.answer.month }
    var edits: [MonthEdit] { steps.flatMap(\.edits) }
    var checking: Bool { inFlight != nil }
    var answer: MonthCheckAnswer? { landed?.answer }
    /// The landed answer is for the steps on screen.
    var current: Bool { landed?.steps == steps && inFlight == nil }

    /// A new step may start: nothing in flight, no save unsettled, no question open.
    var canEdit: Bool { !forbidden && pending == nil && !saving && ask == nil && inFlight == nil && board != nil }

    /// The immediate writes (D7): only with no steps, nothing in flight, no unsettled save.
    var canWriteNow: Bool { steps.isEmpty && inFlight == nil && pending == nil && !saving && ask == nil && !forbidden }

    /// The landed answer's changes.
    var changes: [MonthCheckAnswer.Change] { landed?.answer.changes ?? [] }

    /// Why «Guardar» stays off although the draft has changes (shown on the bar).
    var saveBlocker: String? {
        guard current, let answer = landed?.answer, answer.refusal == nil else { return nil }
        if answer.needsCard == true, ask == nil { return MonthEditCopy.needsCardNoDate }
        if answer.maxGroup != nil { return MonthEditCopy.maxGroup }
        if (answer.changes?.count ?? 0) > Self.maxChanges { return MonthEditCopy.overChanges }
        return nil
    }

    var canSave: Bool {
        guard let landed, current, pending == nil, !saving, ask == nil, !forbidden else { return false }
        let answer = landed.answer
        let count = answer.changes?.count ?? 0
        return answer.refusal == nil && answer.needsCard != true && answer.maxGroup == nil
            && count > 0 && count <= Self.maxChanges && landed.changes != nil
    }

    /// The board to draw (A7). With no check on its way, the landed board. While one is: the clean
    /// board of the same steps (an undo), or the clean board of the steps less the newest with that
    /// step drawn over it. Anything it cannot draw for certain shows the landed board.
    var shown: Shown? {
        guard let board else { return nil }
        guard let flight = inFlight else { return Shown(board: board, revising: []) }
        let target = flight.steps.flatMap(\.edits)
        if let same = cleanBoard(for: target) {
            return Shown(board: same, revising: Self.differingCells(board, same))
        }
        if let last = flight.steps.last, let base = cleanBoard(for: Array(flight.steps.dropLast()).flatMap(\.edits)) {
            var next: MonthBoard? = base
            for edit in last.edits { next = next.flatMap { Self.apply(edit, to: $0, known: known) } }
            if let next { return Shown(board: next, revising: last.edits.reduce(into: Set<MonthCell>()) { $0.formUnion($1.cells) }) }
        }
        return Shown(board: board, revising: [])
    }

    /// Who the landed answer brings into a place the stored month did not have them in.
    var entering: Set<MonthSeatRef> {
        var out = Set<MonthSeatRef>()
        for change in changes {
            for added in change.diff?.added ?? [] {
                out.insert(MonthSeatRef(service: change.service, row: added.row, member: added.member))
            }
        }
        return out
    }

    /// The services the draft changes, by id (the cards' «N cambios» and the date strip's dot).
    var changedServices: [String: Int] {
        var out: [String: Int] = [:]
        for change in changes { out[change.service] = change.lines.count }
        return out
    }

    private func cleanBoard(for list: [MonthEdit]) -> MonthBoard? {
        let wanted = list.map(\.unforced)
        return clean.last { $0.edits.map(\.unforced) == wanted }?.board
    }

    private static func differingCells(_ a: MonthBoard, _ b: MonthBoard) -> Set<MonthCell> {
        var before: [MonthCell: [String]] = [:]
        for service in a.services { for seat in service.seats { before[MonthCell(service: service.service, row: seat.row)] = seat.members.map(\.token) } }
        var out = Set<MonthCell>()
        for service in b.services {
            for seat in service.seats where before[MonthCell(service: service.service, row: seat.row)] != seat.members.map(\.token) {
                out.insert(MonthCell(service: service.service, row: seat.row))
            }
        }
        return out
    }

    /// One edit drawn over a board, or nil when it does not fit what the board shows (the server
    /// would refuse it; the preview then keeps the landed board rather than guess). Headers and new
    /// rows are not drawn: the check's answer shows them.
    static func apply(_ edit: MonthEdit, to board: MonthBoard, known: [String: MonthBoard.Member]) -> MonthBoard? {
        var services = board.services
        func at(_ service: String, _ row: String) -> (Int, Int)? {
            guard let s = services.firstIndex(where: { $0.service == service }),
                  let r = services[s].seats.firstIndex(where: { $0.row == row }) else { return nil }
            return (s, r)
        }
        func set(_ s: Int, _ r: Int, _ members: [MonthBoard.Member]) {
            var seats = services[s].seats
            let seat = seats[r]
            seats[r] = MonthBoard.Seat(row: seat.row, label: seat.label, target: seat.target, members: members)
            services[s] = services[s].with(seats: seats)
        }
        func members(_ s: Int, _ r: Int) -> [MonthBoard.Member] { services[s].seats[r].members }
        switch edit {
        case .place(let service, let row, let token, _):
            guard let (s, r) = at(service, row), let member = known[token], !members(s, r).contains(where: { $0.token == token }) else { return nil }
            set(s, r, members(s, r) + [member])
        case .clear(let service, let row, let token):
            guard let (s, r) = at(service, row), members(s, r).contains(where: { $0.token == token }) else { return nil }
            set(s, r, members(s, r).filter { $0.token != token })
        case .move(let from, let toService, let toRow, _):
            guard let (s1, r1) = at(from.service, from.row), let (s2, r2) = at(toService, toRow),
                  let moving = members(s1, r1).first(where: { $0.token == from.member }),
                  !members(s2, r2).contains(where: { $0.token == from.member }) else { return nil }
            set(s1, r1, members(s1, r1).filter { $0.token != from.member })
            set(s2, r2, members(s2, r2) + [moving])
        case .exchange(let a, let b, _):
            guard let (s1, r1) = at(a.service, a.row), let (s2, r2) = at(b.service, b.row), !(s1 == s2 && r1 == r2),
                  let ai = members(s1, r1).firstIndex(where: { $0.token == a.member }),
                  let bj = members(s2, r2).firstIndex(where: { $0.token == b.member }) else { return nil }
            var first = members(s1, r1)
            let moving = first[ai]
            first[ai] = members(s2, r2)[bj]
            set(s1, r1, first)
            var second = members(s2, r2)
            second[bj] = moving
            set(s2, r2, second)
        case .header, .row:
            return nil
        }
        return MonthBoard(services: services)
    }

    private mutating func remember(_ board: [MonthBoard.Service]) {
        for service in board { for seat in service.seats { for member in seat.members { known[member.token] = member } } }
    }

    /// Someone a candidate or target list named, so a preview can draw them.
    mutating func remember(candidates: [TeamCheckAnswer.Candidate]) {
        for c in candidates where known[c.token] == nil {
            known[c.token] = MonthBoard.Member(token: c.token, name: c.name, unavailable: !c.available, photo: c.photo)
        }
    }

    // MARK: Building steps

    /// The steps with one more.
    func adding(_ step: MonthStep) -> [MonthStep] { steps + [step] }

    var undoing: [MonthStep] { Array(steps.dropLast()) }

    /// Why a date step may not be added to `service` now (D6): an unsaved seat step names it.
    func dateBlocker(service: String, label: String) -> String? {
        let named = steps.contains { step in
            step.kind != .date && step.kind != .header && step.edits.contains { $0.services.contains(service) }
        }
        return named ? MonthEditCopy.dateAfterSeats(label) : nil
    }

    /// The steps with `header` merged into the one header step of its service (a service keeps one),
    /// or a new step at the end. A header that says nothing removes that step.
    func withHeader(_ header: MonthHeader) -> [MonthStep] {
        var next = steps
        let kind: MonthStep.Kind = header.date != nil ? .date : .header
        if let i = next.firstIndex(where: { $0.headerService == header.service }) {
            if header.isEmpty {
                next.remove(at: i)
            } else {
                next[i] = MonthStep(kind: kind, edits: [.header(header)])
            }
            return next
        }
        guard !header.isEmpty else { return next }
        return next + [MonthStep(kind: kind, edits: [.header(header)])]
    }

    /// The header step of a service, if the draft has one.
    func header(of service: String) -> MonthHeader? {
        guard let step = steps.first(where: { $0.headerService == service }), case .header(let h) = step.edits[0] else { return nil }
        return h
    }

    /// The steps without a new row this draft added (only offered while nobody holds it, D8).
    func withoutRow(_ rowId: String) -> [MonthStep] {
        steps.filter { $0.addedRow != rowId }
    }

    /// Rows this draft added.
    var addedRows: Set<String> { Set(steps.compactMap(\.addedRow)) }

    /// `steps` without the date step at `index`, and without any later step that names its service:
    /// those were judged (and maybe forced) at the new date, so they never ride to the old one.
    private func removingDateStep(_ list: [MonthStep], at index: Int) -> [MonthStep] {
        guard list.indices.contains(index), let service = list[index].headerService else { return list }
        var out = Array(list[..<index])
        for step in list[(index + 1)...] where !step.edits.contains(where: { $0.isSeat && $0.services.contains(service) }) {
            out.append(step)
        }
        return out
    }

    // MARK: Board checks

    /// A check of `next`; nil when no check may start (a save unsettled, or too many edits).
    mutating func begin(_ next: [MonthStep]) -> Ticket? {
        guard pending == nil, !saving else { return nil }
        guard next.flatMap(\.edits).count <= Self.maxEdits else {
            notice = MonthEditCopy.tooManyEdits
            return nil
        }
        checks += 1
        let ticket = Ticket(number: checks, steps: next)
        inFlight = ticket
        steps = next
        ask = nil
        // A new step clears the last save's line; the opening check after a save keeps it.
        if !next.isEmpty, saveResult?.isBanner == true || saveResult.map(Self.isRecheckable) == true { saveResult = nil }
        return ticket
    }

    private static func isRecheckable(_ result: SaveResult) -> Bool {
        switch result {
        case .stale, .refused: true
        default: false
        }
    }

    /// One check's answer. Only the newest lands. Answers the steps to check next, if any (a refused
    /// step is dropped and the rest judged again).
    mutating func land(_ ticket: Ticket, _ outcome: MonthCheckOutcome) -> [MonthStep]? {
        guard inFlight == ticket else { return nil }
        inFlight = nil
        let carry = carried
        carried = nil
        switch outcome {
        case .answer(let answer, let changes):
            guard let services = answer.board else {
                // A refused check with nothing to show: keep the last landed answer, drop the step.
                sentBack += 1
                if answer.code == "forbidden" { forbidden = true }
                revert(MonthEditCopy.refusedCheck(code: answer.code, detail: answer.detail))
                return nil
            }
            landed = Landed(answer: answer, changes: changes, steps: ticket.steps)
            openFailed = false
            rereading = false
            remember(services)
            if answer.refusal == nil {
                let list = ticket.steps.flatMap(\.edits)
                clean.removeAll { $0.edits == list }
                clean.append(CleanBoard(edits: list, board: MonthBoard(services: services)))
                if clean.count > 12 { clean.removeFirst() }
            }
            if let refusal = answer.refusal {
                sentBack += 1
                return refused(refusal, ticket.steps)
            }
            if answer.needsCard == true {
                sentBack += 1
                let open = answer.unconfirmed ?? []
                if let first = open.first, ticket.steps.contains(where: { $0.kind == .date && $0.headerService == first.service }) {
                    let label = services.first { $0.service == first.service }?.label ?? ""
                    ask = .confirm(service: first.service, label: label, findings: open.filter { $0.service == first.service })
                    notice = nil
                    return nil
                }
                notice = MonthEditCopy.needsCardNoDate
                return nil
            }
            notice = carry
            return nil
        case .forbidden:
            forbidden = true
            notice = MonthEditCopy.forbidden
            return nil
        case .invalid:
            revert(MonthEditCopy.checkInvalid)
            return nil
        case .failed:
            revert(MonthEditCopy.checkFailed)
            return nil
        }
    }

    /// Which step holds edit `index` of the flattened list, and where in it.
    static func locate(_ index: Int, in steps: [MonthStep]) -> (step: Int, edit: Int)? {
        var start = 0
        for (i, step) in steps.enumerated() {
            if index < start + step.edits.count { return (i, index - start) }
            start += step.edits.count
        }
        return nil
    }

    private mutating func refused(_ refusal: MonthCheckAnswer.Refusal, _ list: [MonthStep]) -> [MonthStep]? {
        let sentence = MonthEditCopy.refusal(refusal)
        if let index = refusal.index, let (si, ei) = Self.locate(index, in: list) {
            let step = list[si]
            let edit = step.edits[ei]
            if refusal.code == "hard_rule", si == list.count - 1, step.forceable, ei == step.edits.count - 1, edit != edit.forced {
                ask = .force(sentence: sentence, rules: refusal.prompt?.rules.map(\.sentence) ?? [], kind: Self.forceKind(step))
                notice = nil
                return nil
            }
            switch step.kind {
            case .copy where refusal.code == "hard_rule": notice = MonthEditCopy.copyBreaks(sentence)
            case .fill where refusal.code == "hard_rule": notice = MonthEditCopy.fillBreaks(sentence)
            default: notice = sentence
            }
            carried = notice
            return step.kind == .date ? removingDateStep(list, at: si) : list.enumerated().filter { $0.offset != si }.map(\.element)
        }
        // A judge refusal on a moved service (D4b): its date step goes, with D4b's sentence.
        if refusal.code == "member_not_eligible" || refusal.code == "same_category_double",
           let service = refusal.service,
           let si = list.lastIndex(where: { $0.kind == .date && $0.headerService == service }) {
            notice = sentence
            carried = notice
            return removingDateStep(list, at: si)
        }
        // The judge refused the result as a whole: «Guardar» stays off; «Deshacer» and «Descartar» stay.
        notice = sentence
        return nil
    }

    private static func forceKind(_ step: MonthStep) -> ForceKind {
        if step.kind == .replace { return .replace }
        if case .move = step.edits.last { return .move }
        if case .exchange(let a, let b, _) = step.edits.last, a.service != b.service { return .move }
        return .assign
    }

    private mutating func revert(_ line: String) {
        notice = line
        // A failed read from stored: the old board and its steps (already saved, written over or
        // discarded) never come back, or «Guardar» would offer a body that was never re-checked.
        if rereading {
            steps = []
            landed = nil
            clean = []
            openFailed = true
            return
        }
        // The landed steps, less the step its own answer refused: that step is never put back.
        var back = landed?.steps ?? []
        if let index = landed?.answer.refusal?.index, let (si, _) = Self.locate(index, in: back) { back.remove(at: si) }
        steps = back
        if landed == nil { openFailed = true }
    }

    /// The admin answered the open question. Answers the steps to check next.
    mutating func answerAsk(_ yes: Bool) -> [MonthStep]? {
        guard let open = ask else { return nil }
        ask = nil
        switch open {
        case .force:
            guard var last = steps.last, let edit = last.edits.last else { return nil }
            guard yes else { return Array(steps.dropLast()) }
            last.edits[last.edits.count - 1] = edit.forced
            return Array(steps.dropLast()) + [last]
        case .confirm(let service, _, let findings):
            guard let si = steps.lastIndex(where: { $0.kind == .date && $0.headerService == service }),
                  case .header(var header) = steps[si].edits[0] else { return nil }
            guard yes else { return removingDateStep(steps, at: si) }
            for finding in findings where !header.confirms.contains(finding.key) { header.confirms.append(finding.key) }
            var next = steps
            next[si] = MonthStep(kind: .date, edits: [.header(header)])
            return next
        }
    }

    /// «Descartar»: the draft goes; the month re-opens from stored.
    mutating func discardSteps() {
        guard pending == nil, !saving else { return }
        steps = []
        ask = nil
        notice = nil
    }

    // MARK: Lookups

    mutating func beginLookup() -> Int {
        lookupNumber += 1
        return lookupNumber
    }

    /// Closing a lookup's sheet: a late answer is dropped.
    mutating func closeLookup() {
        lookupNumber += 1
    }

    /// One lookup's answer, if it is still the open one; a failure leaves its line on the screen.
    mutating func landLookup(_ number: Int, _ outcome: MonthCheckOutcome) -> MonthCheckAnswer? {
        guard number == lookupNumber else { return nil }
        lookupNumber += 1
        switch outcome {
        case .answer(let answer, _):
            if let candidates = answer.candidates { remember(candidates: candidates) }
            if let refusal = answer.refusal {
                notice = MonthEditCopy.refusal(refusal)
                return nil
            }
            if answer.board == nil {
                if answer.code == "forbidden" { forbidden = true }
                notice = MonthEditCopy.refusedCheck(code: answer.code, detail: answer.detail)
                return nil
            }
            return answer
        case .forbidden:
            forbidden = true
            notice = MonthEditCopy.forbidden
        case .invalid:
            notice = MonthEditCopy.checkInvalid
        case .failed:
            notice = MonthEditCopy.checkFailed
        }
        return nil
    }

    // MARK: Save

    /// The lines the confirmation shows, by service in the board's order.
    var confirmationGroups: [(service: MonthBoard.Service?, id: String, lines: [String])] {
        let order = board?.services.map(\.service) ?? []
        return changes
            .sorted { (order.firstIndex(of: $0.service) ?? .max) < (order.firstIndex(of: $1.service) ?? .max) }
            .map { (service: board?.service($0.service), id: $0.service, lines: $0.lines) }
    }

    /// Who gets mail (D8): for each PUBLISHED service in `changes`, the names its diff adds or removes.
    var notified: [(label: String, names: [String], moved: Bool)] {
        guard let board else { return [] }
        return changes.compactMap { change in
            guard let service = board.service(change.service), service.published else { return nil }
            let tokens = (change.diff?.added ?? []).map(\.member) + (change.diff?.removed ?? []).map(\.member)
            var seen = Set<String>()
            let names = tokens.compactMap { token -> String? in
                guard seen.insert(token).inserted else { return nil }
                return known[token]?.name
            }
            return (label: service.label, names: names, moved: service.moved)
        }
    }

    /// «Guardar» confirmed: the body, from the landed answer's raw `changes`.
    mutating func beginSave() -> Data? {
        guard canSave, let data = landed?.changes,
              let changes = try? JSONSerialization.jsonObject(with: data),
              let body = MonthEditBodies.save(month: month, changes: changes) else { return nil }
        pending = body
        attempts = 1
        mayHaveWritten = false
        saving = true
        saveResult = nil
        savingLabels = Dictionary(self.changes.map { ($0.service, board?.service($0.service)?.label ?? "") }, uniquingKeysWith: { a, _ in a })
        return body
    }

    /// «Guardar de nuevo» / «Intentar de nuevo» / «Terminar de guardar»: the SAME body, never another.
    mutating func resendSave() -> Data? {
        guard let pending, !saving else { return nil }
        attempts += 1
        saving = true
        saveResult = nil
        return pending
    }

    private func label(_ id: String) -> String { savingLabels[id].flatMap { $0.isEmpty ? nil : $0 } ?? "un servicio" }

    private func statusLines(_ statuses: [MonthSaveStatus]) -> [String] {
        statuses.map { "\(label($0.service).capitalizedFirst): \(MonthEditCopy.status($0.status))" }
    }

    /// One save's answer, by D6's table.
    mutating func settle(_ outcome: MonthSaveOutcome) {
        saving = false
        switch outcome {
        case .done(let statuses, let unconfirmed):
            pending = nil
            steps = []
            saveResult = .done(count: statuses.count, noticesUnconfirmed: unconfirmed)
        case .retry:
            // A failed read before any write in THIS attempt: the same body may go again (wins over
            // the «may have written» row).
            saveResult = .retry
        case .stale(let ids):
            pending = nil
            if mayHaveWritten { dropAfterWrite(); return }
            saveResult = .stale(MonthEditCopy.stale(ids.map { label($0).capitalizedFirst }))
        case .refused(let code, let detail):
            pending = nil
            if mayHaveWritten { dropAfterWrite(); return }
            saveResult = .refused(MonthEditCopy.savedRefusal(code: code, detail: detail))
        case .checkAgain(let statuses):
            pending = nil
            mayHaveWritten = true
            steps = []
            let saved = statuses.filter(\.settled).count
            let unknown = statuses.filter { $0.status == "unknown" }
            let headline = unknown.isEmpty
                ? MonthEditCopy.partial(saved: saved, of: statuses.count)
                : MonthEditCopy.partialUnknown(saved: saved, of: statuses.count, unknown: unknown.map { label($0.service) })
            saveResult = .partial(headline: headline, lines: statusLines(statuses), rereadLater: !unknown.isEmpty)
        case .repeatSame(let statuses):
            mayHaveWritten = true
            let saved = statuses.filter(\.settled).count
            saveResult = .unfinished(headline: MonthEditCopy.unfinished(saved: saved, of: statuses.count), lines: statusLines(statuses))
        case .unknown:
            mayHaveWritten = true
            saveResult = .unknown
        case .invalid:
            pending = nil
            if mayHaveWritten { dropAfterWrite(); return }
            saveResult = .failed(MonthEditCopy.invalid)
        case .forbidden:
            pending = nil
            forbidden = true
            saveResult = .forbidden
        }
    }

    /// A refusal of a body that may have written (D6): the steps go, the month re-opens from stored.
    private mutating func dropAfterWrite() {
        steps = []
        saveResult = .dropped
    }

    /// «Descartar y volver a cargar» after an answer that stayed unknown: the body goes; the month
    /// re-opens from stored, which shows whether it landed. Safe: a later save is checked against the
    /// stored revision, so a body that had landed meets «cambió» or «ya estaba», never a second write.
    mutating func discardPending() {
        guard pending != nil, !saving else { return }
        pending = nil
        steps = []
        saveResult = nil
        notice = nil
    }

    /// The month re-opens from stored (after a save, a write, or a dropped draft): the old boards go
    /// with the stored state they came from.
    mutating func forgetBoards() {
        clean = []
        rereading = true
    }

    /// «Revisar de nuevo» after a first-attempt refusal: the line goes, the steps stay.
    mutating func clearSaveResult() {
        guard pending == nil, !saving else { return }
        saveResult = nil
    }

    /// Clears a banner the admin closed.
    mutating func dismissBanner() {
        if saveResult?.isBanner == true { saveResult = nil }
        notice = nil
    }
}
