import SwiftUI

// «Editar mes»'s calls and sheets (ADR-0091 A-M3). `MonthEditState` decides what every answer does;
// this object runs the calls one at a time, builds each admin action as one step, and keeps which
// sheet is up, so the month screen and the pushed service page share one draft and one bar.

/// A place to fill: the candidate picker's input.
struct MonthSeatOpen: Equatable {
    let service: String
    let row: String
    let label: String
    let dayLine: String
    /// Who already holds this row: never offered again.
    let seated: Set<String>
    /// «Cambiar por otra persona»: who leaves when the pick goes in, in the same step.
    var replacing: MonthBoard.Member? = nil
}

/// A seated person: the person sheet's input.
struct MonthPersonOpen: Equatable {
    let service: MonthBoard.Service
    let seat: MonthBoard.Seat
    let member: MonthBoard.Member
}

/// A rule question before a step goes in (a pick whose candidate breaks a known rule).
struct MonthRuleQuestion: Equatable {
    let title: String
    let lead: String
    let rules: [String]
    let yes: String
    let no: String
    /// The step «yes» adds.
    let step: MonthStep
}

/// The copy's result, to confirm before it becomes a step (D8).
struct MonthCopyOpen: Equatable {
    let label: String
    let edits: [MonthEdit]
    let skipped: [MonthCheckAnswer.Copy.Skipped]
}

enum MonthSheet: Identifiable, Equatable {
    case candidates(MonthSeatOpen, number: Int)
    case person(MonthPersonOpen)
    case targets(MonthPersonOpen, number: Int)
    case question(MonthRuleQuestion)
    /// The state's own question (`MonthEditState.ask`).
    case ask
    case header(String)
    case confirmSave
    case actions
    case create
    case swap(String?)
    case deletes
    case fairness
    case newRow
    case fill
    case copy(MonthCopyOpen)
    case rules
    case personMonth(String)
    case moveMonth(String, date: String)

    var id: String {
        switch self {
        case .candidates(let open, let number): "candidates|\(open.service)|\(open.row)|\(number)"
        case .person(let open): "person|\(open.service.service)|\(open.seat.row)|\(open.member.token)"
        case .targets(let open, let number): "targets|\(number)|\(open.service.service)|\(open.seat.row)|\(open.member.token)"
        case .question(let q): "question|\(q.title)|\(q.lead)"
        case .ask: "ask"
        case .header(let id): "header|\(id)"
        case .confirmSave: "confirmSave"
        case .actions: "actions"
        case .create: "create"
        case .swap(let id): "swap|\(id ?? "")"
        case .deletes: "deletes"
        case .fairness: "fairness"
        case .newRow: "newRow"
        case .fill: "fill"
        case .copy(let open): "copy|\(open.label)"
        case .rules: "rules"
        case .personMonth(let token): "personMonth|\(token)"
        case .moveMonth(let id, let date): "moveMonth|\(id)|\(date)"
        }
    }
}

/// The service pushed from the month (its id; the board is always the draft's).
struct MonthServiceOpen: Identifiable, Hashable {
    let id: String
}

@MainActor
@Observable
final class MonthEditController {
    let model: AppModel
    let today: String
    private(set) var month: String
    var state: MonthEditState
    /// Counts month switches: an answer for the month on screen before a switch never lands on the
    /// new month's state (each state numbers its checks from 1).
    @ObservationIgnored private var generation = 0
    /// The service page pushed over the month, if any: sheets are presented from the top view.
    var openService: MonthServiceOpen?
    private(set) var sheet: MonthSheet?
    private var afterSheet: MonthSheet?
    private var afterAction: (() -> Void)?
    /// Counts the steps the admin started: the light haptic.
    private(set) var taps = 0
    /// Bumped by each write the server confirmed.
    private(set) var landed = 0
    /// «Ver a {nombre} en el mes»: their faces get the ring, the rest dims (UX §3).
    var highlight: String?
    /// The candidates of the open picker, once they land.
    private(set) var candidates: [TeamCheckAnswer.Candidate]?
    /// The targets of the open move sheet, once they land.
    private(set) var targets: [MonthCheckAnswer.Target]?
    /// A step's line that is not the state's (a copy's skipped services, a fill's empty seats).
    var info: String?

    init(model: AppModel) {
        self.model = model
        let today = model.todayIso
        self.today = today
        let month = String(today.prefix(7))
        self.month = month
        self.state = MonthEditState(month: month, today: today)
    }

    /// This month to +3 (D9).
    var months: [String] { (0...3).map { MonthCalendar.add(String(today.prefix(7)), $0) } }

    func monthLabel(_ month: String) -> String { MonthCalendar.label(month, current: String(today.prefix(7))) }

    // MARK: Sheets

    /// Presents `next`; when another sheet is up, it goes first and `next` comes once it is gone.
    func present(_ next: MonthSheet) {
        if sheet == nil {
            sheet = next
        } else {
            afterSheet = next
            sheet = nil
        }
    }

    /// Closes the sheet and runs `action` once it is gone (a sheet or a question asked for while
    /// another is still closing can be dropped).
    func close(then action: (() -> Void)? = nil) {
        guard sheet != nil else {
            action?()
            return
        }
        afterAction = action
        sheet = nil
    }

    /// The sheet binding's `onDismiss`.
    func closedSheet() {
        state.closeLookup()
        candidates = nil
        targets = nil
        if let next = afterSheet {
            afterSheet = nil
            sheet = next
        }
        if let action = afterAction {
            afterAction = nil
            action()
        }
    }

    /// The binding a host view presents with: only the top view (the pushed service page while it
    /// is open, else the month) presents, so two `.sheet`s never race.
    func sheetBinding(forServicePage: Bool) -> Binding<MonthSheet?> {
        Binding(
            get: { (self.openService != nil) == forServicePage ? self.sheet : nil },
            set: { if $0 == nil { self.sheet = nil } }
        )
    }

    // MARK: The month

    /// Opens `next` from stored. The caller asks first when a draft would be lost.
    func open(_ next: String) async {
        generation += 1
        month = next
        state = MonthEditState(month: next, today: today)
        openService = nil
        highlight = nil
        info = nil
        await check([])
    }

    /// From stored again (after a write, or «Volver a cargar»): the steps go, never replayed.
    func reopen() async {
        state.forgetBoards()
        state.discardSteps()
        await check([])
    }

    /// One board check of `next`; a refused step is dropped and the rest judged again.
    func check(_ next: [MonthStep]) async {
        guard let ticket = state.begin(next) else { return }
        let asked = generation
        let outcome: MonthCheckOutcome
        if let body = MonthEditBodies.check(month: state.month, edits: ticket.steps.flatMap(\.edits), incoming: state.incoming) {
            outcome = await model.monthEditCheck(body: body)
        } else {
            outcome = .invalid
        }
        guard asked == generation else { return }
        if let again = state.land(ticket, outcome) {
            await check(again)
            return
        }
        if state.ask != nil { present(.ask) }
    }

    /// A new step from the admin; false when the draft cannot take one now.
    @discardableResult
    func add(_ step: MonthStep) -> Bool {
        guard state.canEdit else { return false }
        taps += 1
        info = nil
        Task { await check(state.adding(step)) }
        return true
    }

    func undo() {
        guard !state.steps.isEmpty, state.inFlight == nil, state.pending == nil, !state.saving, state.ask == nil else { return }
        info = nil
        Task { await check(state.undoing) }
    }

    func discard() {
        info = nil
        Task { await reopen() }
    }

    /// The state's question answered.
    func answerAsk(_ yes: Bool) {
        close {
            guard let next = self.state.answerAsk(yes) else { return }
            Task { await self.check(next) }
        }
    }

    // MARK: Seats

    /// The picker for a place. «Cambiar por otra persona» asks with the leaving person already out.
    func openSeat(_ open: MonthSeatOpen) {
        guard state.canEdit else { return }
        let number = state.beginLookup()
        candidates = nil
        present(.candidates(open, number: number))
        var asked = state.edits
        if let replacing = open.replacing { asked.append(.clear(service: open.service, row: open.row, member: replacing.token)) }
        let current = generation
        Task {
            let outcome: MonthCheckOutcome
            if let body = MonthEditBodies.check(month: state.month, edits: asked, lookup: .seat(service: open.service, row: open.row), incoming: state.incoming) {
                outcome = await model.monthEditCheck(body: body)
            } else {
                outcome = .invalid
            }
            guard current == generation else { return }
            if let answer = state.landLookup(number, outcome) {
                if case .candidates(_, let shown) = sheet, shown == number { candidates = answer.candidates ?? [] }
            } else if case .candidates(_, let shown) = sheet, shown == number {
                close()
            }
        }
    }

    func pick(_ candidate: TeamCheckAnswer.Candidate, for open: MonthSeatOpen) {
        guard candidate.blocked == nil else { return }
        let place = MonthEdit.place(service: open.service, row: open.row, member: candidate.token, force: candidate.rule != nil)
        let step: MonthStep
        if let replacing = open.replacing {
            step = MonthStep(kind: .replace, edits: [.clear(service: open.service, row: open.row, member: replacing.token), place])
        } else {
            step = MonthStep(kind: .seat, edits: [place])
        }
        if let rule = candidate.rule {
            let instead = open.replacing.map { " en lugar de \($0.name)" } ?? ""
            let load = candidate.load
            present(.question(MonthRuleQuestion(
                title: MonthEditCopy.forceTitle,
                lead: "Poner a \(candidate.name) en \(open.label)\(instead) rompe una regla del planeador. Lleva \(load) \(load == 1 ? "vez" : "veces") este mes.",
                rules: [rule],
                yes: "Asignar de todos modos",
                no: "No asignar",
                step: step
            )))
        } else {
            close { self.add(step) }
        }
    }

    func answerQuestion(_ question: MonthRuleQuestion, yes: Bool) {
        close { if yes { self.add(question.step) } }
    }

    func remove(_ open: MonthPersonOpen) {
        close { self.add(MonthStep(kind: .seat, edits: [.clear(service: open.service.service, row: open.seat.row, member: open.member.token)])) }
    }

    func exchange(_ a: MonthSeatRef, _ b: MonthSeatRef) {
        close { self.add(MonthStep(kind: .seat, edits: [.exchange(a: a, b: b, force: false)])) }
    }

    func change(_ open: MonthPersonOpen) {
        let seatOpen = MonthSeatOpen(
            service: open.service.service, row: open.seat.row, label: open.seat.label, dayLine: open.service.label.capitalizedFirst,
            seated: Set(open.seat.members.map(\.token)), replacing: open.member
        )
        close { self.openSeat(seatOpen) }
    }

    /// «Llevar a otro servicio»: where this person could go, judged on the board on screen (D4c).
    func openTargets(_ open: MonthPersonOpen) {
        close { self.startTargets(open) }
    }

    private func startTargets(_ open: MonthPersonOpen) {
        guard state.canEdit else { return }
        let number = state.beginLookup()
        targets = nil
        present(.targets(open, number: number))
        let current = generation
        Task {
            let outcome: MonthCheckOutcome
            if let body = MonthEditBodies.check(month: state.month, edits: state.edits, lookup: .targets(member: open.member.token, row: open.seat.row), incoming: state.incoming) {
                outcome = await model.monthEditCheck(body: body)
            } else {
                outcome = .invalid
            }
            guard current == generation else { return }
            if let answer = state.landLookup(number, outcome) {
                if case .targets(_, let shown) = sheet, shown == number { targets = answer.targets ?? [] }
            } else if case .targets(_, let shown) = sheet, shown == number {
                close()
            }
        }
    }

    /// A move to a free place, an exchange with who is there, or «Reemplazarlo» (D8).
    /// A target whose rule is known in advance asks first, with the step forced (UX §5).
    func move(_ open: MonthPersonOpen, to target: MonthCheckAnswer.Target, with occupant: String?, replace: Bool) {
        let force = target.rule != nil
        let from = MonthSeatRef(service: open.service.service, row: open.seat.row, member: open.member.token)
        let step: MonthStep
        if let occupant {
            let there = MonthSeatRef(service: target.service, row: target.row, member: occupant)
            step = replace
                ? MonthStep(kind: .replace, edits: [.clear(service: target.service, row: target.row, member: occupant), .move(from: from, toService: target.service, toRow: target.row, force: force)])
                : MonthStep(kind: .seat, edits: [.exchange(a: from, b: there, force: force)])
        } else {
            step = MonthStep(kind: .seat, edits: [.move(from: from, toService: target.service, toRow: target.row, force: force)])
        }
        guard let rule = target.rule else {
            close { self.add(step) }
            return
        }
        let place = label(of: target.service)
        present(.question(MonthRuleQuestion(
            title: replace ? MonthEditCopy.replaceForceTitle : MonthEditCopy.moveForceTitle,
            lead: "Llevar a \(open.member.name) a \(place) rompe una regla del planeador.",
            rules: [rule],
            yes: replace ? "Reemplazar de todos modos" : "Mover de todos modos",
            no: "No mover",
            step: step
        )))
    }

    // MARK: Headers and rows

    /// «Listo» on «Editar fecha y datos»: the header step of that service, merged.
    func setHeader(_ header: MonthHeader) {
        close {
            guard self.state.canEdit else { return }
            self.taps += 1
            Task { await self.check(self.state.withHeader(header)) }
        }
    }

    func addRow(kind: String, label: String) {
        close { self.add(MonthStep(kind: .row, edits: [.row(kind: kind, label: label)])) }
    }

    func removeAddedRow(_ rowId: String) {
        guard state.canEdit else { return }
        Task { await check(state.withoutRow(rowId)) }
    }

    // MARK: Copy and fill (D4d)

    /// «Copiar a todo el mes» for one instrument or FOH row of a service.
    func copy(service: MonthBoard.Service, seat: MonthBoard.Seat) {
        guard state.canEdit else { return }
        let number = state.beginLookup()
        let current = generation
        Task {
            let outcome: MonthCheckOutcome
            if let body = MonthEditBodies.check(month: state.month, edits: state.edits, lookup: .copy(service: service.service, row: seat.row), incoming: state.incoming) {
                outcome = await model.monthEditCheck(body: body)
            } else {
                outcome = .invalid
            }
            guard current == generation else { return }
            guard let answer = state.landLookup(number, outcome), let copy = answer.copy else { return }
            guard let edits = copy.monthEdits else {
                state.closeLookup()
                return
            }
            let label = "\(seat.label) de \(service.label)"
            if edits.isEmpty {
                info = copy.skipped.isEmpty ? "No hay a dónde copiarlo." : "No se pudo copiar a ningún servicio: " + copy.skipped.map { "\(self.label(of: $0.service)): \($0.sentence)" }.joined(separator: "; ")
                return
            }
            present(.copy(MonthCopyOpen(label: label, edits: edits, skipped: copy.skipped)))
        }
    }

    func confirmCopy(_ open: MonthCopyOpen) {
        close {
            guard self.add(MonthStep(kind: .copy, edits: open.edits)) else { return }
            if !open.skipped.isEmpty {
                self.info = "No se copió a " + MonthEditCopy.joined(open.skipped.map { "\(self.label(of: $0.service)) (\($0.sentence))" }) + "."
            }
        }
    }

    /// «Llenar especiales…»: the server proposes, the draft takes it as one step to review.
    func fill(_ services: [String]) {
        close {
            guard self.state.canEdit else { return }
            let number = self.state.beginLookup()
            let current = self.generation
            Task {
                let outcome: MonthCheckOutcome
                if let body = MonthEditBodies.check(month: self.state.month, edits: self.state.edits, lookup: .fill(services: services), incoming: self.state.incoming) {
                    outcome = await self.model.monthEditCheck(body: body)
                } else {
                    outcome = .invalid
                }
                guard current == self.generation else { return }
                guard let answer = self.state.landLookup(number, outcome), let fill = answer.fill, let edits = fill.monthEdits else { return }
                let empty = fill.unfilled.count
                if edits.isEmpty {
                    self.info = "No hay a quién proponer para esos especiales."
                    return
                }
                guard self.add(MonthStep(kind: .fill, edits: edits)) else { return }
                self.info = "Propuesta lista: revisa y guarda." + (empty > 0 ? " Quedan \(empty) \(empty == 1 ? "lugar" : "lugares") sin nadie que pueda." : "")
            }
        }
    }

    func label(of service: String) -> String {
        state.board?.service(service)?.label ?? "un servicio"
    }

    // MARK: Save (D6)

    func save() async {
        guard let body = state.beginSave() else { return }
        await send(body)
    }

    func resend() async {
        guard let body = state.resendSave() else { return }
        await send(body)
    }

    private func send(_ body: Data) async {
        state.settle(await model.monthEditSave(body: body))
        // The confirmation closes on any answer: the month's banner carries what comes next.
        if sheet == .confirmSave { close() }
        switch state.saveResult {
        case .done(let count, let unconfirmed):
            await reopenAfterWrite(
                toast: unconfirmed
                    ? .info(MonthEditCopy.saved(count) + ". " + MonthEditCopy.noticesUnconfirmed)
                    : .good(MonthEditCopy.saved(count))
            )
        case .dropped:
            await reopenAfterWrite(toast: nil)
        case .partial(_, _, let later):
            await reopenAfterWrite(toast: nil)
            if later {
                // A write already started may still land: one more read after 10 s.
                try? await Task.sleep(for: .seconds(10))
                if state.steps.isEmpty, state.pending == nil, !state.checking { await reopenKeepingResult() }
            }
        default:
            break
        }
    }

    /// «Descartar y volver a cargar» after an answer that stayed unknown.
    func discardPending() async {
        state.discardPending()
        await reopen()
    }

    /// The month changed by a write: read it again, keep the result line, and tell the app.
    private func reopenAfterWrite(toast: AppToast?) async {
        if toast?.tone == .good { landed += 1 }
        await reopenKeepingResult()
        await model.monthChanged(toast: toast)
    }

    private func reopenKeepingResult() async {
        state.forgetBoards()
        await check([])
    }

    // MARK: Immediate writes (D7)

    /// After «Nuevo servicio», «Intercambiar», «Limpiar mes» or a move to another month landed.
    func written(toast: AppToast?, open service: String? = nil) async {
        await reopenAfterWrite(toast: toast)
        if let service, state.board?.service(service) != nil { openService = MonthServiceOpen(id: service) }
    }
}
