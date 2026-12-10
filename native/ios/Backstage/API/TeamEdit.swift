import Foundation

// An admin changes who serves in ONE service from the app (ADR-0091 A-W4; spec
// `docs/superpowers/specs/2026-12-02-native-team-edit-design.md`). The server judges everything: the
// chat card's editor replays the edit list on the stored month, checks the solver's rules, signs what
// it judged and saves it through `/admin`'s own writer. This file holds the app's side:
//
//  - the edits and the two bodies, key for key as `native/contract/team-edit-bodies.json` says;
//  - what a check or a save answered (`TeamCheckOutcome`, `TeamSaveOutcome`);
//  - `TeamEditCopy`, the phone's own words for every refusal (the editor's text is a model's, D10);
//  - `TeamEditState`, the one place that decides what an answer does to the screen (D8). Its rules:
//    only the newest check lands; the board on screen is a landed answer's, or, while a check is on
//    its way, a PREVIEW of that one edit drawn over a landed clean board and marked «Revisando…»
//    (amendment A7: it only shows; it is never saved and never judged); «Guardar» sends the landed
//    answer's `changes` as they came; a save whose answer was lost is re-sent as the SAME body,
//    which the server recognises as «ya estaba» for whatever landed.

// MARK: The edits

/// A seat of the service: its row and the person, by the month's token (never a member id).
struct TeamSeatRef: Equatable, Hashable, Sendable {
    let row: String
    let member: String
}

/// One change the admin made. Every edit names the one service the screen edits (D4).
enum TeamEdit: Equatable, Sendable {
    case place(row: String, member: String, force: Bool)
    case clear(row: String, member: String)
    case exchange(a: TeamSeatRef, b: TeamSeatRef, force: Bool)

    /// The same edit with «Asignar de todos modos» (D6); a clear is never forced.
    var forced: TeamEdit {
        switch self {
        case .place(let row, let member, _): .place(row: row, member: member, force: true)
        case .exchange(let a, let b, _): .exchange(a: a, b: b, force: true)
        case .clear: self
        }
    }

    /// The same edit, `force` aside: a forced resend previews as the edit it forces.
    var unforced: TeamEdit {
        switch self {
        case .place(let row, let member, _): .place(row: row, member: member, force: false)
        case .exchange(let a, let b, _): .exchange(a: a, b: b, force: false)
        case .clear: self
        }
    }

    /// The rows this edit touches (the preview marks them «Revisando…»).
    var rows: Set<String> {
        switch self {
        case .place(let row, _, _), .clear(let row, _): [row]
        case .exchange(let a, let b, _): [a.row, b.row]
        }
    }

    /// The wire object, as the editor's schema takes it. `force` only when true, as the card sends it.
    func wire(service: String) -> [String: Any] {
        switch self {
        case .place(let row, let member, let force):
            var out: [String: Any] = ["op": "place", "service": service, "row": row, "member": member]
            if force { out["force"] = true }
            return out
        case .clear(let row, let member):
            return ["op": "clear", "service": service, "row": row, "member": member]
        case .exchange(let a, let b, let force):
            var out: [String: Any] = [
                "op": "exchange",
                "a": ["service": service, "row": a.row, "member": a.member],
                "b": ["service": service, "row": b.row, "member": b.member],
            ]
            if force { out["force"] = true }
            return out
        }
    }
}

/// What the sheet edits: a saved service of a month (A-W4), or a service of a month proposal not
/// created yet (A-M2). Only the bodies' keys, the doors and the save's outcome differ.
enum TeamEditTarget: Equatable, Hashable, Sendable {
    case service(month: String, roleId: String)
    /// The proposal's handle and the service's draft id (`PlannedService.draftId`).
    case proposal(handle: String, service: String)

    /// The service every edit names.
    var service: String {
        switch self {
        case .service(_, let roleId): roleId
        case .proposal(_, let service): service
        }
    }

    var isProposal: Bool {
        if case .proposal = self { return true }
        return false
    }

    /// The body's keys that say where: `{ month }` or `{ proposal, service }` (A-M2 D2).
    fileprivate var whereKeys: [String: Any] {
        switch self {
        case .service(let month, _): ["month": month]
        case .proposal(let handle, let service): ["proposal": handle, "service": service]
        }
    }
}

enum TeamEditBodies {
    /// `{ month, edits, seat? }` for the check door.
    static func check(month: String, service: String, edits: [TeamEdit], seatRow: String? = nil) -> Data? {
        check(target: .service(month: month, roleId: service), edits: edits, seatRow: seatRow)
    }

    /// `{ month, changes }` for the save door, with `changes` exactly as the check answered them.
    static func save(month: String, changes: Any) -> Data? {
        save(target: .service(month: month, roleId: ""), changes: changes)
    }

    /// `{ month | proposal + service, edits, seat? }` for the target's check door.
    static func check(target: TeamEditTarget, edits: [TeamEdit], seatRow: String? = nil) -> Data? {
        let service = target.service
        var body = target.whereKeys
        body["edits"] = edits.map { $0.wire(service: service) }
        if let seatRow { body["seat"] = ["service": service, "row": seatRow] }
        return try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
    }

    /// `{ month | proposal + service, changes }` for the target's save door, `changes` as they came.
    static func save(target: TeamEditTarget, changes: Any) -> Data? {
        guard JSONSerialization.isValidJSONObject(["changes": changes]) else { return nil }
        var body = target.whereKeys
        body["changes"] = changes
        return try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
    }
}

// MARK: The answers

struct TeamCheckAnswer: Decodable, Equatable, Sendable {
    struct Member: Decodable, Equatable, Hashable, Sendable {
        let token: String
        let name: String
        let unavailable: Bool
        /// Their photo, by token (the app doors only): a face for anyone a change brings in too.
        var photo: String? = nil
    }

    struct Seat: Decodable, Equatable, Sendable, Identifiable {
        let row: String
        let label: String
        /// How many the month's plan wants in this row; nil when it says nothing.
        let target: Int?
        let members: [Member]
        var id: String { row }
    }

    struct Service: Decodable, Equatable, Sendable {
        let service: String
        let label: String
        let date: String
        let editable: Bool
        let seats: [Seat]
    }

    struct Change: Decodable, Equatable, Sendable {
        /// Who a change takes in and out of each row, against the stored service.
        struct Diff: Decodable, Equatable, Sendable {
            struct Seat: Decodable, Equatable, Hashable, Sendable {
                let row: String
                let member: String
            }
            let added: [Seat]?
            let removed: [Seat]?
        }

        let service: String
        /// The lines the confirmation shows, as the save compares them on a fresh read.
        let lines: [String]
        /// Display only: the board draws «Entra» from it. A missing or unreadable diff draws no
        /// marks and never fails the answer (the save sends the raw `changes`, not this).
        let diff: Diff?

        private enum CodingKeys: String, CodingKey { case service, lines, diff }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            service = try c.decode(String.self, forKey: .service)
            lines = try c.decode([String].self, forKey: .lines)
            diff = try? c.decodeIfPresent(Diff.self, forKey: .diff)
        }
    }

    struct Rule: Decodable, Equatable, Sendable {
        let sentence: String
    }

    struct Prompt: Decodable, Equatable, Sendable {
        let rules: [Rule]
    }

    struct Refusal: Decodable, Equatable, Sendable {
        /// The edit the replay refused; nil when the judge refused the result as a whole.
        let index: Int?
        let code: String
        /// Present only for the planner's own reasons (the door drops the rest, D10).
        let sentence: String?
        let prompt: Prompt?
    }

    struct Warning: Decodable, Equatable, Sendable {
        let service: String
        let sentence: String
        /// A proposal's check (A-M2): true on the findings the save confirms.
        var confirm: Bool? = nil
    }

    struct MonthCheck: Decodable, Equatable, Sendable {
        let checked: Bool
        let rules: [String]
    }

    struct Candidate: Decodable, Equatable, Sendable, Identifiable {
        let token: String
        let name: String
        /// False when they marked this date unavailable: information, never a block (D6).
        let available: Bool
        let alreadyAssigned: Bool
        let undeclared: Bool
        /// A seat clash: shown, never forceable.
        let blocked: String?
        /// A solver rule: forceable after «¿Asignar de todos modos?».
        let rule: String?
        let load: Int
        /// Their photo, by token (the app doors only, Frank 2026-12-10).
        var photo: String? = nil
        var id: String { token }
    }

    let refused: Bool?
    let code: String?
    let detail: String?
    let retry: Bool?
    let board: [Service]?
    let changes: [Change]?
    let refusal: Refusal?
    let needsCard: Bool?
    let warnings: [Warning]?
    let monthCheck: MonthCheck?
    let candidates: [Candidate]?

    /// The one service's board (the door narrows it, D5).
    var service: Service? { board?.first }
}

enum TeamCheckOutcome: Equatable, Sendable {
    /// A `200`: an answer, or the editor's refusal. `changes` keeps the raw JSON value for the save.
    case answer(TeamCheckAnswer, changes: Data?)
    /// `400`: a body the door refused (a phone bug; nothing was judged).
    case invalid
    /// `403`: not an admin any more.
    case forbidden
    /// `404`: the service is not in that month any more.
    case notFound
    /// A lost answer, `503`, or anything unreadable.
    case failed

    static func from(status: Int, data: Data) -> TeamCheckOutcome {
        switch status {
        case 200..<300:
            guard let answer = try? JSONDecoder().decode(TeamCheckAnswer.self, from: data) else { return .failed }
            return .answer(answer, changes: rawChanges(data))
        case 400: return .invalid
        case 403: return .forbidden
        case 404: return .notFound
        default: return .failed
        }
    }

    /// The answer's `changes` as JSON bytes, never re-encoded from Swift structs: what the check
    /// signed reaches the save as it came (D8).
    static func rawChanges(_ data: Data) -> Data? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let changes = object["changes"], JSONSerialization.isValidJSONObject(["c": changes]) else { return nil }
        return try? JSONSerialization.data(withJSONObject: changes, options: [.sortedKeys])
    }
}

enum TeamSaveOutcome: Equatable, Sendable {
    /// Every service `saved` or `already`.
    case done(noticesUnconfirmed: Bool)
    /// `stale_revision`: someone changed the service since the check.
    case changed
    /// The month could not be read (`retry: true`): the same body may go again.
    case retry
    /// Any other refusal: not written by this attempt. The code picks the line.
    case refused(code: String, detail: String?)
    /// The save stopped with something not written: read the stored state again.
    case recheck
    /// It may have landed: only the same body again settles it.
    case unknown
    /// The door refused the body before the editor (`400`), or the service is gone (`404`).
    case invalid
    case notFound
    case forbidden

    /// A refusal's fields, read apart: a refusal's `services` is a list of ids
    /// (`stale_revision`), a save's is a list of `{service, status}`.
    private struct Refusal: Decodable {
        let refused: Bool?
        let code: String?
        let detail: String?
        let retry: Bool?
    }

    private struct Saved: Decodable {
        struct Status: Decodable { let status: String }
        let next: String?
        let services: [Status]?
        let noticesUnconfirmed: Bool?
    }

    static func from(status: Int, data: Data) -> TeamSaveOutcome {
        switch status {
        case 200..<300:
            guard let refusal = try? JSONDecoder().decode(Refusal.self, from: data) else { return .unknown }
            if refusal.refused == true {
                switch refusal.code {
                case "outcome_unknown": return .unknown
                case "stale_revision": return .changed
                default:
                    if refusal.retry == true { return .retry }
                    return .refused(code: refusal.code ?? "error", detail: refusal.detail)
                }
            }
            guard let answer = try? JSONDecoder().decode(Saved.self, from: data) else { return .unknown }
            let statuses = (answer.services ?? []).map(\.status)
            if !statuses.isEmpty, statuses.allSatisfy({ $0 == "saved" || $0 == "already" }) {
                return .done(noticesUnconfirmed: answer.noticesUnconfirmed == true)
            }
            if answer.next == "check_again" || statuses.contains(where: { $0 == "notSavedRecheck" || $0 == "notSavedGroup" }) {
                return .recheck
            }
            return .unknown
        case 400: return .invalid
        case 403: return .forbidden
        case 404: return .notFound
        default: return .unknown
        }
    }
}

// MARK: The phone's words (D10)

enum TeamEditCopy {
    static let title = "Editar equipo"
    static let forbidden = "Editar equipo es para los admins."
    static let gone = "Este servicio ya no existe en ese mes."
    static let readOnly = "Este servicio no se puede editar aquí; hazlo en la web."
    static let checkFailed = "No se pudo revisar. Revisa tu conexión."
    static let checkInvalid = "No se pudo revisar ese cambio."
    static let unchecked = "Sin revisar las reglas del mes."
    static let needsCard = "Hay una regla sin confirmar; vuelve a asignar a esa persona para confirmarla."
    static let noNewRow = "Para agregar otro instrumento, usa la web."
    static let forceTitle = "¿Asignar de todos modos?"
    static let saved = "Equipo guardado"
    static let savedNoticesUnconfirmed = "Equipo guardado. No pudimos confirmar los avisos por correo."
    static let changed = "Alguien cambió este servicio mientras lo editabas."
    static let retry = "No se pudo leer el mes. No se guardó nada en este intento."
    static let recheck = "No se guardó el cambio."
    static let unknown = "No sabemos si se guardó."
    static let invalid = "No se pudo guardar."

    /// The replay's refusals whose sentence is the planner's own reason (the door keeps only these).
    static let humanCodes: Set<String> = ["hard_rule", "same_category_double", "member_not_eligible", "date_invalid", "row_exists"]

    /// Every refusal code the editor answers, in the phone's words.
    static let byCode: [String: String] = [
        // The replay (`ReplayCode`).
        "unknown_service": "Ese servicio no es de este mes.",
        "column_not_created": readOnly,
        "unknown_row": "Ese lugar no existe en este servicio.",
        "row_not_on_column": "Ese lugar no existe en este servicio.",
        "already_in_cell": "Esa persona ya está en ese lugar.",
        "member_not_in_cell": "Esa persona ya no está en ese lugar.",
        "member_not_eligible": "Esa persona no puede servir en ese lugar.",
        "same_category_double": "Esa persona ya tiene otro lugar de ese tipo en este servicio.",
        "same_seat": "Es el mismo lugar.",
        "hard_rule": "Ese cambio rompe una regla.",
        "cell_limit": "Ese lugar ya está lleno.",
        "too_many_edits": "Son demasiados cambios a la vez; guarda primero.",
        "server_error": "No se pudo revisar este cambio.",
        "judge_disagreement": "No se pudo revisar este cambio.",
        // The judge (`JudgeCode`).
        "not_editable": readOnly,
        "date_changed": "Este cambio no se puede hacer desde el iPhone.",
        "type_changed": "Este cambio no se puede hacer desde el iPhone.",
        "header_invalid": "Este cambio no se puede hacer desde el iPhone.",
        "past_counts": "«Cuenta para equidad» no se puede cambiar en un mes que ya pasó.",
        "date_invalid": "Esa fecha no es válida para este servicio.",
        "row_exists": "Ese lugar ya existe en este mes.",
        // The editor's own refusals before any judgement.
        "forbidden": forbidden,
        "integrity_conflict": "El servidor no puede revisar las reglas ahora.",
    ]

    /// A save's refusal details, which say more than the code.
    static let saveDetail: [String: String] = [
        "not_the_checked": "El servicio o las reglas cambiaron desde que lo revisaste. No se guardó nada en este intento.",
        "needs_card": "Falta confirmar una regla. No se guardó nada en este intento.",
        "not_editable": "Este servicio no se puede editar aquí. No se guardó nada en este intento.",
        "engine_not_v3": "El servidor no puede revisar las reglas ahora. No se guardó nada en este intento.",
        "no_secret": "El servidor no puede revisar las reglas ahora. No se guardó nada en este intento.",
        "sources": retry,
    ]

    static let fallback = "No se pudo hacer este cambio."

    static func refusal(_ refusal: TeamCheckAnswer.Refusal) -> String {
        if humanCodes.contains(refusal.code), let sentence = refusal.sentence, !sentence.isEmpty { return sentence }
        return byCode[refusal.code] ?? fallback
    }

    /// A board-less refused check: the detail when it says more, else the code.
    static func refusedCheck(code: String?, detail: String?) -> String {
        if let detail, detail == "sources" { return "No se pudo leer el mes. Intenta de nuevo." }
        if let detail, let line = saveDetail[detail], detail != "not_the_checked", detail != "needs_card" {
            return line.replacingOccurrences(of: " No se guardó nada en este intento.", with: "")
        }
        return code.flatMap { byCode[$0] } ?? fallback
    }

    static func savedRefusal(code: String, detail: String?) -> String {
        if let detail, let line = saveDetail[detail] { return line }
        return (byCode[code] ?? "No se pudo guardar este cambio.") + " No se guardó nada en este intento."
    }
}

// MARK: The rules (D8)

struct TeamEditState: Equatable, Sendable {
    /// The longest list the door takes (D4).
    static let maxEdits = 40

    /// A check that landed, with the list it was checked for and its `changes` as JSON bytes.
    struct Landed: Equatable, Sendable {
        let answer: TeamCheckAnswer
        let changes: Data?
        let edits: [TeamEdit]
    }

    /// A board check on its way: its number and the list it carries.
    struct Ticket: Equatable, Sendable {
        let number: Int
        let edits: [TeamEdit]
    }

    /// A landed answer with no refusal: the board that list comes to, a preview's base.
    struct CleanBoard: Equatable, Sendable {
        let edits: [TeamEdit]
        let service: TeamCheckAnswer.Service
    }

    /// The candidates a row's check answered, for the list it was asked with.
    struct CachedCandidates: Equatable, Sendable {
        let edits: [TeamEdit]
        /// The landed board they were asked over: another read may answer other candidates.
        let board: TeamCheckAnswer.Service?
        let list: [TeamCheckAnswer.Candidate]
    }

    struct SeatAsk: Equatable, Sendable {
        let row: String
        let edits: [TeamEdit]
        let board: TeamCheckAnswer.Service?
    }

    /// What the board draws: a landed board, or the in-flight edit over a clean one (A7).
    struct Shown: Equatable, Sendable {
        let service: TeamCheckAnswer.Service
        /// The rows the in-flight check may still change; empty when nothing is on its way.
        let revising: Set<String>
    }

    /// «¿Asignar de todos modos?» for the last edit (D6).
    struct ForceAsk: Equatable, Sendable {
        let sentence: String
        let rules: [String]
    }

    /// What the last save came to, for the screen.
    enum SaveResult: Equatable, Sendable {
        case done(noticesUnconfirmed: Bool)
        /// Someone changed the service: «Volver a cargar» re-opens from the stored state.
        case changed
        /// The same body may go again («Intentar de nuevo»).
        case retry
        /// Not written by this attempt: «Revisar de nuevo» checks the same list again.
        case refused(String)
        /// Something was not written: «Revisar de nuevo» re-opens from the stored state.
        case recheck
        /// It may have landed: «Guardar de nuevo» sends the same body.
        case unknown
        /// The door refused (`400`/`404`): «Revisar de nuevo» re-opens.
        case failed(String)
        case forbidden

        var line: String {
            switch self {
            case .done(let unconfirmed): unconfirmed ? TeamEditCopy.savedNoticesUnconfirmed : TeamEditCopy.saved
            case .changed: TeamEditCopy.changed
            case .retry: TeamEditCopy.retry
            case .refused(let line): line
            case .recheck: TeamEditCopy.recheck
            case .unknown: TeamEditCopy.unknown
            case .failed(let line): line
            case .forbidden: TeamEditCopy.forbidden
            }
        }
    }

    let target: TeamEditTarget
    /// The service the edits name (a role id, or a proposal's draft id).
    var roleId: String { target.service }
    /// The month a saved service's doors read; empty for a proposal.
    var month: String {
        if case .service(let month, _) = target { return month }
        return ""
    }

    /// The list the admin built, in order.
    private(set) var edits: [TeamEdit] = []
    private(set) var landed: Landed?
    private(set) var inFlight: Ticket?
    private var checks = 0
    /// Candidate checks count apart: a candidate answer never lands on the board (D8).
    private(set) var seatNumber = 0
    /// A line under the board: why the last edit went, or why a check failed.
    private(set) var notice: String?
    private(set) var ask: ForceAsk?
    /// The opening check failed: the screen has only the line and «Intentar de nuevo».
    private(set) var openFailed = false
    /// The service is gone from that month (404).
    private(set) var gone = false
    private(set) var forbidden = false
    /// An unsettled save body; leaving the screen keeps it (as A-W3's confirmation).
    private(set) var pending: Data?
    private(set) var saving = false
    private(set) var saveResult: SaveResult?
    /// Clean boards of this sitting, newest last (A7). Only previews read them.
    private var clean: [CleanBoard] = []
    /// Everyone a board or a candidate list named, so a preview can draw who a place adds.
    private var known: [String: TeamCheckAnswer.Member] = [:]
    /// One row's candidates, kept while the list stays the one they were asked with.
    private var candidates: [String: CachedCandidates] = [:]
    /// The row and list the open candidate check was asked with.
    private var seatAsk: SeatAsk?
    /// The line of an edit the server sent back, kept across the automatic check of the rest, so
    /// the admin reads why the person they saw appear went again (A7).
    private var carried: String?
    /// Counts what the server sent back (a dropped edit, a prompt, a refused list): the warning haptic.
    private(set) var sentBack = 0
    /// A proposal target only: the version is over (A-M2 D6). The sheet closes with this line and
    /// the plan offers «Generar de nuevo».
    private(set) var ended: String?

    init(roleId: String, month: String) {
        target = .service(month: month, roleId: roleId)
    }

    init(target: TeamEditTarget) {
        self.target = target
    }

    /// «Editar equipo» is offered only for a service dated today or later in Mexico City: an edit
    /// of a past one would mail people about a service that already happened (spec, Reach). A UI
    /// narrowing only; the doors keep the web's reach.
    static func offered(date: String, today: String) -> Bool {
        date.count >= 10 && today.count >= 10 && date.prefix(10) >= today.prefix(10)
    }

    var board: TeamCheckAnswer.Service? { landed?.answer.service }
    var editable: Bool { board?.editable == true }
    var checking: Bool { inFlight != nil }
    /// No new edit while a save is unsettled or a prompt is open.
    var canEdit: Bool { editable && pending == nil && !saving && ask == nil && !gone && !forbidden && ended == nil }

    /// «Guardar»: the landed answer is for the list on screen and has exactly one clean change.
    var canSave: Bool {
        guard let landed, inFlight == nil, pending == nil, !saving, ask == nil, saveResult == nil else { return false }
        let answer = landed.answer
        return answer.refusal == nil && answer.needsCard != true && answer.changes?.count == 1
            && landed.changes != nil && landed.edits == edits
    }

    /// The board to draw (A7). With no check on its way, the landed board. While one is: the clean
    /// board of the same list (an undo, a re-check), or the clean board of the list less its last
    /// edit with that edit drawn over it. Anything it cannot draw for certain shows the landed board.
    var shown: Shown? {
        guard let board else { return nil }
        guard let flight = inFlight else { return Shown(service: board, revising: []) }
        let target = flight.edits
        if let same = cleanBoard(for: target) {
            return Shown(service: same, revising: Self.differingRows(board, same))
        }
        if let last = target.last, let base = cleanBoard(for: Array(target.dropLast())),
           let next = Self.apply(last, to: base, known: known) {
            return Shown(service: next, revising: last.rows)
        }
        return Shown(service: board, revising: [])
    }

    private func cleanBoard(for list: [TeamEdit]) -> TeamCheckAnswer.Service? {
        let wanted = list.map(\.unforced)
        return clean.last { $0.edits.map(\.unforced) == wanted }?.service
    }

    private static func differingRows(_ a: TeamCheckAnswer.Service, _ b: TeamCheckAnswer.Service) -> Set<String> {
        let before = Dictionary(a.seats.map { ($0.row, $0.members.map(\.token)) }, uniquingKeysWith: { x, _ in x })
        return Set(b.seats.filter { before[$0.row] != $0.members.map(\.token) }.map(\.row))
    }

    /// One edit drawn over a board, or nil when it does not fit what the board shows (the server
    /// would refuse it; the preview then keeps the landed board rather than guess).
    static func apply(_ edit: TeamEdit, to service: TeamCheckAnswer.Service, known: [String: TeamCheckAnswer.Member]) -> TeamCheckAnswer.Service? {
        var seats = service.seats
        func index(_ row: String) -> Int? { seats.firstIndex { $0.row == row } }
        func with(_ seat: TeamCheckAnswer.Seat, _ members: [TeamCheckAnswer.Member]) -> TeamCheckAnswer.Seat {
            TeamCheckAnswer.Seat(row: seat.row, label: seat.label, target: seat.target, members: members)
        }
        switch edit {
        case .place(let row, let token, _):
            guard let i = index(row), let member = known[token],
                  !seats[i].members.contains(where: { $0.token == token }) else { return nil }
            seats[i] = with(seats[i], seats[i].members + [member])
        case .clear(let row, let token):
            guard let i = index(row), seats[i].members.contains(where: { $0.token == token }) else { return nil }
            seats[i] = with(seats[i], seats[i].members.filter { $0.token != token })
        case .exchange(let a, let b, _):
            guard a.row != b.row, let i = index(a.row), let j = index(b.row),
                  let ai = seats[i].members.firstIndex(where: { $0.token == a.member }),
                  let bj = seats[j].members.firstIndex(where: { $0.token == b.member }),
                  !seats[i].members.contains(where: { $0.token == b.member }),
                  !seats[j].members.contains(where: { $0.token == a.member }) else { return nil }
            var first = seats[i].members, second = seats[j].members
            let moving = first[ai]
            first[ai] = second[bj]
            second[bj] = moving
            seats[i] = with(seats[i], first)
            seats[j] = with(seats[j], second)
        }
        return TeamCheckAnswer.Service(service: service.service, label: service.label, date: service.date, editable: service.editable, seats: seats)
    }

    /// A row's candidates, if they were asked with the list on screen.
    func cachedCandidates(row: String) -> [TeamCheckAnswer.Candidate]? {
        guard let kept = candidates[row], kept.edits == edits, kept.board == board, !checking else { return nil }
        return kept.list
    }

    private mutating func remember(_ service: TeamCheckAnswer.Service) {
        for seat in service.seats { for member in seat.members { known[member.token] = member } }
    }

    /// The preview bases and the candidates go with the stored state they came from.
    private mutating func forgetBoards() {
        clean = []
        forgetCandidates()
    }

    /// A fresh sitting (the sheet opened again) or a refused save: the rows' candidates are asked
    /// again, since other services may have changed who is free.
    mutating func forgetCandidates() {
        candidates = [:]
        seatAsk = nil
    }

    /// The lines the confirmation shows.
    var confirmationLines: [String] { landed?.answer.changes?.first?.lines ?? [] }

    /// The rule findings the save confirms (A-M2 A2): when the landed change carries `confirms`, the
    /// strip's sentences the check marked `confirm`, so every confirmed finding is on screen at the tap.
    var confirmedSentences: [String] {
        guard let data = landed?.changes,
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              let confirms = list.first?["confirms"] as? [Any], !confirms.isEmpty else { return [] }
        return landed?.answer.warnings?.filter { $0.confirm == true }.map(\.sentence) ?? []
    }

    /// The «Guardar» confirmation's title and message, by target.
    var confirmationTitle: String { target.isProposal ? ProposalEditCopy.confirmTitle : "¿Guardar?" }

    var confirmationMessage: String {
        guard target.isProposal else { return confirmationLines.joined(separator: "\n") }
        var parts = confirmationLines
        let forced = confirmedSentences
        if !forced.isEmpty { parts += ["", ProposalEditCopy.forcedHeader] + forced }
        parts += ["", ProposalEditCopy.nobodyNotified]
        return parts.joined(separator: "\n")
    }

    // MARK: Board checks

    /// A check of `next`; nil when no check may start (a save unsettled, or too many edits).
    mutating func begin(_ next: [TeamEdit]) -> Ticket? {
        guard pending == nil, !saving else { return nil }
        guard next.count <= Self.maxEdits else {
            notice = TeamEditCopy.byCode["too_many_edits"]
            return nil
        }
        checks += 1
        let ticket = Ticket(number: checks, edits: next)
        inFlight = ticket
        edits = next
        ask = nil
        return ticket
    }

    /// One check's answer. Only the newest lands. Answers the list to check next, if any (a refused
    /// edit is dropped and the rest judged again, as the card does).
    mutating func land(_ ticket: Ticket, _ outcome: TeamCheckOutcome) -> [TeamEdit]? {
        guard inFlight == ticket else { return nil }
        inFlight = nil
        let carry = carried
        carried = nil
        switch outcome {
        case .answer(let answer, let changes):
            if answer.board == nil {
                // A proposal that is over (edited elsewhere, started, expired): the sheet closes (A-M2 D6).
                if target.isProposal, answer.refused == true, let line = ProposalEditCopy.gone(code: answer.code, detail: answer.detail) {
                    ended = line
                    return nil
                }
                // A refused check with nothing to show (the month unreadable, a bad token): keep the
                // last landed answer, and drop the edit that could not be checked.
                sentBack += 1
                revert(TeamEditCopy.refusedCheck(code: answer.code, detail: answer.detail))
                if answer.code == "forbidden" { forbidden = true }
                return nil
            }
            landed = Landed(answer: answer, changes: changes, edits: ticket.edits)
            openFailed = false
            if let service = answer.service {
                remember(service)
                if answer.refusal == nil {
                    clean.removeAll { $0.edits == ticket.edits }
                    clean.append(CleanBoard(edits: ticket.edits, service: service))
                    if clean.count > Self.maxEdits + 1 { clean.removeFirst() }
                }
            }
            guard let refusal = answer.refusal else {
                notice = carry
                return nil
            }
            sentBack += 1
            if let index = refusal.index {
                if refusal.code == "hard_rule", index == ticket.edits.count - 1 {
                    ask = ForceAsk(sentence: TeamEditCopy.refusal(refusal), rules: refusal.prompt?.rules.map(\.sentence) ?? [])
                    notice = nil
                    return nil
                }
                notice = TeamEditCopy.refusal(refusal)
                guard ticket.edits.indices.contains(index) else { return nil }
                var rest = ticket.edits
                rest.remove(at: index)
                carried = notice
                return rest
            }
            // The judge refused the result as a whole: «Guardar» stays off; «Deshacer» stays.
            notice = TeamEditCopy.refusal(refusal)
            return nil
        case .notFound:
            gone = true
            return nil
        case .forbidden:
            forbidden = true
            notice = TeamEditCopy.forbidden
            return nil
        case .invalid:
            revert(TeamEditCopy.checkInvalid)
            return nil
        case .failed:
            revert(TeamEditCopy.checkFailed)
            return nil
        }
    }

    private mutating func revert(_ line: String) {
        // The landed list, less the edit its own answer refused: that edit is never put back.
        var back = landed?.edits ?? []
        if let index = landed?.answer.refusal?.index, back.indices.contains(index) { back.remove(at: index) }
        edits = back
        notice = line
        if landed == nil { openFailed = true }
    }

    /// «Asignar» forces the last edit; «Cancelar» drops it. Answers the list to check next.
    mutating func answerAsk(force: Bool) -> [TeamEdit]? {
        guard ask != nil, let last = edits.last else { return nil }
        ask = nil
        var next = edits
        if force { next[next.count - 1] = last.forced } else { next.removeLast() }
        return next
    }

    // MARK: Candidates

    mutating func beginSeat(row: String? = nil) -> Int {
        seatNumber += 1
        seatAsk = row.map { SeatAsk(row: $0, edits: edits, board: board) }
        return seatNumber
    }

    /// Closing the sheet or picking someone: a late answer is dropped.
    mutating func closeSeat() {
        seatNumber += 1
    }

    /// What a candidate check did to the sheet; nil for a late answer (the sheet moved on).
    enum SeatAnswer: Equatable, Sendable {
        case candidates([TeamCheckAnswer.Candidate])
        /// The sheet closes; its line is the screen's `notice`.
        case closed
    }

    /// One candidate check's answer. It never touches the board or `landed` (D8).
    mutating func landSeat(_ number: Int, _ outcome: TeamCheckOutcome) -> SeatAnswer? {
        guard number == seatNumber else { return nil }
        switch outcome {
        case .answer(let answer, _):
            if let list = answer.candidates {
                for c in list where known[c.token] == nil {
                    known[c.token] = TeamCheckAnswer.Member(token: c.token, name: c.name, unavailable: !c.available, photo: c.photo)
                }
                if let ask = seatAsk { candidates[ask.row] = CachedCandidates(edits: ask.edits, board: ask.board, list: list) }
                return .candidates(list)
            }
            if target.isProposal, answer.refused == true, let line = ProposalEditCopy.gone(code: answer.code, detail: answer.detail) {
                ended = line
                seatNumber += 1
                return .closed
            }
            if answer.code == "forbidden" { forbidden = true }
            notice = answer.refusal.map(TeamEditCopy.refusal) ?? TeamEditCopy.refusedCheck(code: answer.code, detail: answer.detail)
        case .notFound:
            gone = true
        case .forbidden:
            forbidden = true
            notice = TeamEditCopy.forbidden
        case .invalid:
            notice = TeamEditCopy.checkInvalid
        case .failed:
            notice = TeamEditCopy.checkFailed
        }
        seatNumber += 1
        return .closed
    }

    // MARK: Save

    /// «Guardar» confirmed: the body, built from the landed answer's raw `changes`.
    mutating func beginSave() -> Data? {
        guard canSave, let changesData = landed?.changes,
              let changes = try? JSONSerialization.jsonObject(with: changesData),
              let body = TeamEditBodies.save(target: target, changes: changes) else { return nil }
        pending = body
        saving = true
        saveResult = nil
        return body
    }

    /// «Guardar de nuevo» / «Intentar de nuevo»: the SAME body, never another.
    mutating func resendSave() -> Data? {
        guard let pending, !saving else { return nil }
        saving = true
        saveResult = nil
        return pending
    }

    mutating func settle(_ outcome: TeamSaveOutcome) {
        saving = false
        switch outcome {
        case .done(let unconfirmed):
            pending = nil
            saveResult = .done(noticesUnconfirmed: unconfirmed)
        case .changed:
            pending = nil
            saveResult = .changed
        case .retry:
            saveResult = .retry
        case .refused(let code, let detail):
            pending = nil
            saveResult = .refused(TeamEditCopy.savedRefusal(code: code, detail: detail))
        case .recheck:
            pending = nil
            saveResult = .recheck
        case .unknown:
            saveResult = .unknown
        case .invalid:
            pending = nil
            saveResult = .failed(TeamEditCopy.invalid)
        case .notFound:
            pending = nil
            saveResult = .failed(TeamEditCopy.gone)
        case .forbidden:
            pending = nil
            forbidden = true
            saveResult = .forbidden
        }
    }

    /// A proposal save's answer (A-M2 D6): saved closes the sheet; a version that is over closes it
    /// with its line; an answer that may have landed keeps the SAME body for «Guardar de nuevo».
    mutating func settleProposal(_ outcome: MonthProposalSaveOutcome) {
        saving = false
        switch outcome {
        case .saved:
            pending = nil
            saveResult = .done(noticesUnconfirmed: false)
        case .unknown:
            saveResult = .unknown
        case .retry:
            saveResult = .retry
        case .gone(let line):
            pending = nil
            saveResult = nil
            ended = line
        case .recheck:
            pending = nil
            saveResult = .refused(ProposalEditCopy.recheck)
        case .refused(let line):
            pending = nil
            saveResult = .refused(line)
        case .forbidden:
            pending = nil
            forbidden = true
            saveResult = .forbidden
        }
    }

    /// After a save result that re-opens from the stored state (`changed`, `recheck`, `failed`):
    /// the list is dropped, never replayed.
    mutating func dropEdits() {
        guard pending == nil, !saving else { return }
        // The old board goes too: a re-open that fails must not show it, or its signed change, as current.
        landed = nil
        forgetBoards()
        edits = []
        saveResult = nil
        notice = nil
    }

    /// «Descartar y volver a cargar» after an answer that stayed unknown: the unsent-again body goes,
    /// and the screen re-opens from the stored state, which shows whether the first attempt landed.
    /// Safe: a later save is checked against the stored revision, so a body that had landed meets
    /// «Alguien cambió…» or «ya estaba», never a second write.
    mutating func discardPending() {
        // Never on a proposal (D6): a landed save has superseded the base, so a fresh check would
        // answer «superseded» and lose the body. Only «Generar de nuevo» / «Cambiar fechas» drop it.
        guard pending != nil, !saving, !target.isProposal else { return }
        pending = nil
        saveResult = nil
        landed = nil
        forgetBoards()
        edits = []
        notice = nil
    }

    /// After a refused save: the result line goes, the list stays for a fresh check.
    mutating func clearSaveResult() {
        guard pending == nil, !saving else { return }
        saveResult = nil
        forgetCandidates()
    }

    // MARK: Building edits

    func adding(row: String, member: String) -> [TeamEdit] { edits + [.place(row: row, member: member, force: false)] }
    func removing(row: String, member: String) -> [TeamEdit] { edits + [.clear(row: row, member: member)] }
    func swapping(_ a: TeamSeatRef, _ b: TeamSeatRef) -> [TeamEdit] { edits + [.exchange(a: a, b: b, force: false)] }
    var undoing: [TeamEdit] { Array(edits.dropLast()) }
}
