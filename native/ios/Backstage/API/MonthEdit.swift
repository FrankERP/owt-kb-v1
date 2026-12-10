import Foundation

// An admin edits a SAVED month from the app (ADR-0091 A-M3; spec
// `docs/superpowers/specs/2026-12-05-native-edit-month-design.md`). The server judges everything, as
// for one service (A-W4): the saved-month editor replays the whole month's edit list on the stored
// month, checks the solver's rules, signs what it judged and saves it through `/admin`'s own writer.
// This file holds the app's side of the wire:
//
//  - the edits, the steps that hold them, and the eight doors' bodies, key for key as
//    `native/contract/month-edit-bodies.json` says;
//  - what each door answered (`MonthCheckOutcome`, `MonthSaveOutcome`, and the immediate writes);
//  - `MonthEditCopy`, the phone's own words (the editor's text is a model's, D10).
//
// The rules that decide what an answer does to the screen live in `MonthEditState.swift`.
//
// Why a month model of its own rather than `TeamEditState` made service-aware (spec D6 said the
// latter; amendment A15): A-W4 and A-M2 are shipped and their wire is pinned by two contract
// fixtures. A second state beside them leaves both byte-identical while this one is new, and the
// pieces worth sharing (the candidate picker, the rule sheet, the board's sections) are views that
// take plain values, so the admin still learns ONE board.

// MARK: A JSON value (a confirm's key travels back as the server sent it)

/// Any JSON value. A finding's `key` is the server's own shape (`kind`, `rule`, `service`, `row`,
/// `members`): the phone never reads it, only echoes it in a header's `confirms` (D4b).
enum JSONValue: Codable, Equatable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() {
            self = .null
        } else if let value = try? c.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? c.decode(Double.self) {
            self = .number(value)
        } else if let value = try? c.decode(String.self) {
            self = .string(value)
        } else if let value = try? c.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try c.decode([String: JSONValue].self))
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let value): try c.encode(value)
        case .number(let value): try c.encode(value)
        case .string(let value): try c.encode(value)
        case .array(let value): try c.encode(value)
        case .object(let value): try c.encode(value)
        }
    }

    /// The value as `JSONSerialization` writes it. A whole number goes as an integer.
    var any: Any {
        switch self {
        case .null: return NSNull()
        case .bool(let value): return value
        case .number(let value):
            if value == value.rounded(), abs(value) < 1e15 { return Int(value) }
            return value
        case .string(let value): return value
        case .array(let value): return value.map(\.any)
        case .object(let value): return value.mapValues(\.any)
        }
    }
}

// MARK: The edits

/// A seat of the month: the service, its row, and the person by the month's token.
struct MonthSeatRef: Equatable, Hashable, Sendable {
    let service: String
    let row: String
    let member: String

    var wire: [String: Any] { ["service": service, "row": row, "member": member] }
}

/// A header edit: a new date (D4b), a special's name and time, «Cuenta para equidad», and the
/// findings a date move makes that the admin confirmed (`confirms`).
struct MonthHeader: Equatable, Hashable, Sendable {
    let service: String
    var date: String?
    var name: String?
    /// `"HH:mm"`, or `""` to clear a special's time.
    var time: String?
    var countsForFairness: Bool?
    var confirms: [JSONValue] = []

    init(service: String, date: String? = nil, name: String? = nil, time: String? = nil, countsForFairness: Bool? = nil, confirms: [JSONValue] = []) {
        self.service = service
        self.date = date
        self.name = name
        self.time = time
        self.countsForFairness = countsForFairness
        self.confirms = confirms
    }

    /// Nothing to change: the edit would say nothing.
    var isEmpty: Bool { date == nil && name == nil && time == nil && countsForFairness == nil }
}

/// One change the admin made, as the month door's schema takes it (`MONTH_EDIT`, D4j).
enum MonthEdit: Equatable, Hashable, Sendable {
    case place(service: String, row: String, member: String, force: Bool)
    case clear(service: String, row: String, member: String)
    case exchange(a: MonthSeatRef, b: MonthSeatRef, force: Bool)
    /// To a free place of another (or the same) service.
    case move(from: MonthSeatRef, toService: String, toRow: String, force: Bool)
    case header(MonthHeader)
    /// A new instrument (`"instrument"`) or FOH role (`"foh"`) row for the month (D4a).
    case row(kind: String, label: String)

    /// The same edit with «… de todos modos»; a clear, a header or a row is never forced.
    var forced: MonthEdit {
        switch self {
        case .place(let s, let r, let m, _): .place(service: s, row: r, member: m, force: true)
        case .exchange(let a, let b, _): .exchange(a: a, b: b, force: true)
        case .move(let from, let s, let r, _): .move(from: from, toService: s, toRow: r, force: true)
        default: self
        }
    }

    var unforced: MonthEdit {
        switch self {
        case .place(let s, let r, let m, _): .place(service: s, row: r, member: m, force: false)
        case .exchange(let a, let b, _): .exchange(a: a, b: b, force: false)
        case .move(let from, let s, let r, _): .move(from: from, toService: s, toRow: r, force: false)
        default: self
        }
    }

    /// Every service the edit names (a row names none: it reaches every service).
    var services: Set<String> {
        switch self {
        case .place(let s, _, _, _), .clear(let s, _, _): [s]
        case .exchange(let a, let b, _): [a.service, b.service]
        case .move(let from, let s, _, _): [from.service, s]
        case .header(let h): [h.service]
        case .row: []
        }
    }

    /// A seat edit (place, clear, exchange, move): what a date step may not follow (D6).
    var isSeat: Bool {
        switch self {
        case .header, .row: false
        default: true
        }
    }

    /// The (service, row) pairs it touches, for the preview's «Revisando…».
    var cells: Set<MonthCell> {
        switch self {
        case .place(let s, let r, _, _), .clear(let s, let r, _): [MonthCell(service: s, row: r)]
        case .exchange(let a, let b, _): [MonthCell(service: a.service, row: a.row), MonthCell(service: b.service, row: b.row)]
        case .move(let from, let s, let r, _): [MonthCell(service: from.service, row: from.row), MonthCell(service: s, row: r)]
        case .header, .row: []
        }
    }

    /// The wire object. `force` only when true, as the card sends it; a header only with what it changes.
    func wire() -> [String: Any] {
        switch self {
        case .place(let service, let row, let member, let force):
            var out: [String: Any] = ["op": "place", "service": service, "row": row, "member": member]
            if force { out["force"] = true }
            return out
        case .clear(let service, let row, let member):
            return ["op": "clear", "service": service, "row": row, "member": member]
        case .exchange(let a, let b, let force):
            var out: [String: Any] = ["op": "exchange", "a": a.wire, "b": b.wire]
            if force { out["force"] = true }
            return out
        case .move(let from, let service, let row, let force):
            var out: [String: Any] = ["op": "move", "from": from.wire, "to": ["service": service, "row": row]]
            if force { out["force"] = true }
            return out
        case .header(let h):
            var out: [String: Any] = ["op": "header", "service": h.service]
            if let date = h.date { out["date"] = date }
            if let name = h.name { out["name"] = name }
            if let time = h.time { out["time"] = time }
            if let counts = h.countsForFairness { out["countsForFairness"] = counts }
            if !h.confirms.isEmpty { out["confirms"] = h.confirms.map(\.any) }
            return out
        case .row(let kind, let label):
            return ["op": "row", "kind": kind, "label": label]
        }
    }

    /// An edit the server answered as data (a fill's or a copy's `edits`): only the plain ops it
    /// makes. Anything else is nil, and the step that would carry it is not built.
    static func from(wire: [String: Any]) -> MonthEdit? {
        func seat(_ v: Any?) -> MonthSeatRef? {
            guard let o = v as? [String: Any], let s = o["service"] as? String, let r = o["row"] as? String, let m = o["member"] as? String else { return nil }
            return MonthSeatRef(service: s, row: r, member: m)
        }
        let force = wire["force"] as? Bool ?? false
        switch wire["op"] as? String {
        case "place":
            guard let s = wire["service"] as? String, let r = wire["row"] as? String, let m = wire["member"] as? String else { return nil }
            return .place(service: s, row: r, member: m, force: force)
        case "clear":
            guard let s = wire["service"] as? String, let r = wire["row"] as? String, let m = wire["member"] as? String else { return nil }
            return .clear(service: s, row: r, member: m)
        case "exchange":
            guard let a = seat(wire["a"]), let b = seat(wire["b"]) else { return nil }
            return .exchange(a: a, b: b, force: force)
        case "move":
            guard let from = seat(wire["from"]), let to = wire["to"] as? [String: Any],
                  let s = to["service"] as? String, let r = to["row"] as? String else { return nil }
            return .move(from: from, toService: s, toRow: r, force: force)
        default:
            return nil
        }
    }
}

/// One place of the month: a service's row.
struct MonthCell: Equatable, Hashable, Sendable {
    let service: String
    let row: String
}

/// ONE admin action (D6): a pick, a removal, a move, a «Reemplazarlo», a copy, a fill, a date, a
/// header, a new row. «Deshacer» drops the last step; a refusal drops the step holding the edit.
struct MonthStep: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        /// A pick, a removal, an exchange or a move: one edit.
        case seat
        /// «Cambiar por otra persona» / «Reemplazarlo»: a clear, then the place or move.
        case replace
        case copy
        case fill
        /// A header edit that moves the date (maybe with other fields).
        case date
        /// A header edit with no date.
        case header
        case row
    }

    let kind: Kind
    var edits: [MonthEdit]

    /// A rule refusal of this step may be forced (D6): a single edit, or a replacement's last edit.
    var forceable: Bool { edits.count == 1 ? edits[0].isSeat : kind == .replace }

    /// The service a date or header step changes.
    var headerService: String? {
        guard edits.count == 1, case .header(let h) = edits[0] else { return nil }
        return h.service
    }

    /// The new date a date step asks for.
    var newDate: String? {
        guard edits.count == 1, case .header(let h) = edits[0] else { return nil }
        return h.date
    }

    /// A new row this step adds, as its row id (`instrumento:Violín`, `foh:Luces`).
    var addedRow: String? {
        guard edits.count == 1, case .row(let kind, let label) = edits[0] else { return nil }
        return (kind == "foh" ? "foh:" : "instrumento:") + label
    }
}

/// The lookups a check may carry instead of judging the board (D4c, D4d). One at a time (D3).
enum MonthLookup: Equatable, Sendable {
    case seat(service: String, row: String)
    case targets(member: String, row: String)
    case fill(services: [String])
    case copy(service: String, row: String)
}

// MARK: The bodies

enum MonthEditBodies {
    private static func data(_ object: [String: Any]) -> Data? {
        guard JSONSerialization.isValidJSONObject(object) else { return nil }
        return try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    }

    /// `{ month, edits, seat? | targets? | fill? | copy?, incoming? }` for `month-edits/check`.
    static func check(month: String, edits: [MonthEdit], lookup: MonthLookup? = nil, incoming: String? = nil) -> Data? {
        var body: [String: Any] = ["month": month, "edits": edits.map { $0.wire() }]
        switch lookup {
        case .seat(let service, let row): body["seat"] = ["service": service, "row": row]
        case .targets(let member, let row): body["targets"] = ["member": member, "row": row]
        case .fill(let services): body["fill"] = ["services": services]
        case .copy(let service, let row): body["copy"] = ["service": service, "row": row]
        case nil: break
        }
        if let incoming { body["incoming"] = [incoming] }
        return data(body)
    }

    /// `{ month, changes }` for `month-edits/save`, `changes` exactly as the check answered them.
    static func save(month: String, changes: Any) -> Data? {
        data(["month": month, "changes": changes])
    }

    /// «Nuevo servicio» (`month-services`): the tool's own input.
    static func create(_ form: MonthCreateForm) -> Data? {
        var body: [String: Any] = ["date": form.date, "type": form.type.rawValue]
        if form.type == .special {
            body["name"] = form.name.trimmingCharacters(in: .whitespacesAndNewlines)
            if !form.time.isEmpty { body["time"] = form.time }
            body["worshipNight"] = form.worshipNight
        }
        if form.countsForFairness != form.type.countsByDefault { body["countsForFairness"] = form.countsForFairness }
        return data(body)
    }

    /// «Intercambiar» (`month-swaps`): the two services with the revisions the admin is looking at.
    static func swap(month: String, kind: MonthSwapKind, a: (service: String, rev: String), b: (service: String, rev: String)) -> Data? {
        var body: [String: Any] = [
            "month": month,
            "kind": kind.wireKind,
            "services": [["serviceId": a.service, "rev": a.rev], ["serviceId": b.service, "rev": b.rev]],
        ]
        if let path = kind.path { body["path"] = path }
        return data(body)
    }

    /// «Limpiar mes»: the check of the month's set.
    static func deletesCheck(month: String, includePublished: Bool) -> Data? {
        data(["month": month, "include": includePublished ? "all" : "drafts"])
    }

    /// The delete: the check's `deletes` and `token`, untouched (raw JSON).
    static func delete(month: String, checkAnswer: Data) -> Data? {
        guard let object = try? JSONSerialization.jsonObject(with: checkAnswer) as? [String: Any],
              let deletes = object["deletes"], let token = object["token"] as? String else { return nil }
        return data(["month": month, "deletes": deletes, "token": token])
    }

    /// «Registrar elegibilidad»: the server builds the body (D11).
    static func register(month: String, expectedRev: String?) -> Data? {
        data(["month": month, "expectedRev": expectedRev.map { $0 as Any } ?? NSNull()])
    }
}

// MARK: The month board

/// The month as the check answered it: every service of the month, each with its rows.
struct MonthBoard: Equatable, Sendable {
    struct Member: Decodable, Equatable, Hashable, Sendable {
        let token: String
        let name: String
        let unavailable: Bool
        /// Their Tipo does not fit the row (D4f).
        let tipoMismatch: Bool
        /// An instrument or FOH role they did not declare.
        let undeclared: Bool
        /// Someone the month's roster no longer names.
        let unknown: Bool
        /// Their photo, by token: a face for anyone a change brings in too (Frank 2026-12-10).
        let photo: String?

        init(token: String, name: String, unavailable: Bool, tipoMismatch: Bool = false, undeclared: Bool = false, unknown: Bool = false, photo: String? = nil) {
            self.photo = photo
            self.token = token
            self.name = name
            self.unavailable = unavailable
            self.tipoMismatch = tipoMismatch
            self.undeclared = undeclared
            self.unknown = unknown
        }

        private enum CodingKeys: String, CodingKey { case token, name, unavailable, tipoMismatch, undeclared, unknown, photo }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            token = try c.decode(String.self, forKey: .token)
            name = try c.decode(String.self, forKey: .name)
            unavailable = (try? c.decodeIfPresent(Bool.self, forKey: .unavailable)) ?? false
            tipoMismatch = (try? c.decodeIfPresent(Bool.self, forKey: .tipoMismatch)) ?? false
            undeclared = (try? c.decodeIfPresent(Bool.self, forKey: .undeclared)) ?? false
            unknown = (try? c.decodeIfPresent(Bool.self, forKey: .unknown)) ?? false
            photo = (try? c.decodeIfPresent(String.self, forKey: .photo)) ?? nil
        }

        /// As the shared board draws a person.
        var team: TeamCheckAnswer.Member { TeamCheckAnswer.Member(token: token, name: name, unavailable: unavailable, photo: photo) }
    }

    struct Seat: Decodable, Equatable, Sendable, Identifiable {
        let row: String
        let label: String
        let target: Int?
        let members: [Member]
        var id: String { row }

        init(row: String, label: String, target: Int?, members: [Member]) {
            self.row = row
            self.label = label
            self.target = target
            self.members = members
        }

        /// How many places are still empty (a row with no target wants one only when it is an
        /// instrument or FOH row, as the board draws it).
        var missing: Int {
            let wanted = target ?? 0
            return max(0, wanted - members.count)
        }

        var team: TeamCheckAnswer.Seat { TeamCheckAnswer.Seat(row: row, label: label, target: target, members: members.map(\.team)) }
    }

    struct Service: Decodable, Equatable, Sendable, Identifiable {
        let service: String
        let label: String
        let date: String
        /// `sunday_role`, `saturday_role`, `special_role`.
        let type: String
        let editable: Bool
        let seats: [Seat]
        let published: Bool
        /// The stored revision (a swap asserts it).
        let rev: String?
        /// The date cannot change (D4g): something depends on it.
        let dateLocked: Bool
        /// A service of another month moving into this one (D4l).
        let incoming: Bool
        /// The stored date (`date` is the replayed one: a date step shows).
        let storedDate: String
        /// «Cuenta para equidad», as replayed.
        let countsForFairness: Bool
        /// A special's name and time, as replayed.
        let name: String?
        let time: String?
        var id: String { service }

        init(
            service: String, label: String, date: String, type: String, editable: Bool, seats: [Seat], published: Bool,
            rev: String?, dateLocked: Bool, incoming: Bool, storedDate: String? = nil, countsForFairness: Bool = true,
            name: String? = nil, time: String? = nil
        ) {
            self.service = service
            self.label = label
            self.date = date
            self.type = type
            self.editable = editable
            self.seats = seats
            self.published = published
            self.rev = rev
            self.dateLocked = dateLocked
            self.incoming = incoming
            self.storedDate = storedDate ?? date
            self.countsForFairness = countsForFairness
            self.name = name
            self.time = time
        }

        private enum CodingKeys: String, CodingKey {
            case service, label, date, type, editable, seats, published, rev, dateLocked, incoming, storedDate, countsForFairness, name, time
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            service = try c.decode(String.self, forKey: .service)
            label = try c.decode(String.self, forKey: .label)
            date = try c.decode(String.self, forKey: .date)
            type = (try? c.decodeIfPresent(String.self, forKey: .type)) ?? ""
            editable = try c.decode(Bool.self, forKey: .editable)
            seats = try c.decode([Seat].self, forKey: .seats)
            published = (try? c.decodeIfPresent(Bool.self, forKey: .published)) ?? false
            rev = try? c.decodeIfPresent(String.self, forKey: .rev)
            dateLocked = (try? c.decodeIfPresent(Bool.self, forKey: .dateLocked)) ?? false
            incoming = (try? c.decodeIfPresent(Bool.self, forKey: .incoming)) ?? false
            storedDate = (try? c.decodeIfPresent(String.self, forKey: .storedDate)) ?? date
            countsForFairness = (try? c.decodeIfPresent(Bool.self, forKey: .countsForFairness)) ?? true
            name = try? c.decodeIfPresent(String.self, forKey: .name)
            time = try? c.decodeIfPresent(String.self, forKey: .time)
        }

        var kind: MonthServiceKind { MonthServiceKind(type: type) }

        var tone: ServiceTone {
            switch kind {
            case .sunday: .sunday
            case .saturday: .saturday
            case .special: .special
            }
        }

        /// As the shared board draws one service.
        var team: TeamCheckAnswer.Service {
            TeamCheckAnswer.Service(service: service, label: label, date: date, editable: editable, seats: seats.map(\.team))
        }

        func with(seats: [Seat]) -> Service {
            Service(
                service: service, label: label, date: date, type: type, editable: editable, seats: seats, published: published,
                rev: rev, dateLocked: dateLocked, incoming: incoming, storedDate: storedDate, countsForFairness: countsForFairness,
                name: name, time: time
            )
        }

        var people: Int { Set(seats.flatMap { $0.members.map(\.token) }).count }
        var missing: Int { seats.reduce(0) { $0 + $1.missing } }
        /// Dated before today in Mexico City: read-only on the phone (A-W4's reach rule).
        func past(today: String) -> Bool { date.prefix(10) < today.prefix(10) }
        var moved: Bool { date.prefix(10) != storedDate.prefix(10) }
    }

    let services: [Service]

    func service(_ id: String) -> Service? { services.first { $0.service == id } }
}

enum MonthServiceKind: String, Equatable, Sendable {
    case sunday, saturday, special

    init(type: String) {
        switch type {
        case "sunday_role": self = .sunday
        case "saturday_role": self = .saturday
        default: self = .special
        }
    }
}

// MARK: The check's answer

struct MonthCheckAnswer: Decodable, Equatable, Sendable {
    struct Change: Decodable, Equatable, Sendable {
        let service: String
        let lines: [String]
        /// Display only (the save sends the raw `changes`).
        let diff: TeamCheckAnswer.Change.Diff?
        /// The services signed with this one (a move's other side).
        let unit: [String]

        private enum CodingKeys: String, CodingKey { case service, lines, diff, unit }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            service = try c.decode(String.self, forKey: .service)
            lines = try c.decode([String].self, forKey: .lines)
            diff = try? c.decodeIfPresent(TeamCheckAnswer.Change.Diff.self, forKey: .diff)
            unit = (try? c.decodeIfPresent([String].self, forKey: .unit)) ?? []
        }

        /// Who the change brings in (display only).
        var addedTokens: Set<String> { Set((diff?.added ?? []).map(\.member)) }
    }

    struct Refusal: Decodable, Equatable, Sendable {
        struct Seat: Decodable, Equatable, Sendable {
            let row: String
            let member: String
        }

        let index: Int?
        let code: String
        let sentence: String?
        let prompt: TeamCheckAnswer.Prompt?
        /// A judge refusal on one service (a moved service's stranded occupant, D4b).
        let service: String?
        let seat: Seat?
    }

    struct Warning: Decodable, Equatable, Sendable {
        let service: String
        let sentence: String
    }

    struct MonthCheck: Decodable, Equatable, Sendable {
        let checked: Bool
        let rules: [String]
        let services: [String]
        let fairness: [String]

        private enum CodingKeys: String, CodingKey { case checked, rules, services, fairness }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            checked = (try? c.decode(Bool.self, forKey: .checked)) ?? false
            rules = (try? c.decodeIfPresent([String].self, forKey: .rules)) ?? []
            services = (try? c.decodeIfPresent([String].self, forKey: .services)) ?? []
            fairness = (try? c.decodeIfPresent([String].self, forKey: .fairness)) ?? []
        }
    }

    struct Participation: Decodable, Equatable, Sendable {
        struct Person: Decodable, Equatable, Sendable, Identifiable {
            let token: String
            let name: String
            let sunLead: Int
            let satLead: Int
            let sunBGV: Int
            let satBGV: Int
            let coro: Int
            let especial: Int
            let total: Int
            let instrWeeks: Int
            let fohWeeks: Int
            var id: String { token }
        }

        struct Saturday: Decodable, Equatable, Sendable {
            let token: String
            let services: Int
        }

        struct PoolMember: Decodable, Equatable, Sendable, Identifiable {
            let token: String
            let name: String
            let voces: Bool
            let instrumentos: Bool
            let unavailable: Bool
            var id: String { token }
        }

        let people: [Person]
        let weekendPeople: [Person]?
        let saturdays: [Saturday]
        let pool: [PoolMember]
    }

    /// A rule the stored month breaks at a seat (D4f): `waived` when an override already covers it.
    struct SeatFinding: Decodable, Equatable, Sendable {
        let service: String
        let row: String
        let members: [String]
        let sentence: String
        let waived: Bool
    }

    /// A finding a date move makes that no confirm covers yet (D4b): its key goes back in `confirms`.
    struct Unconfirmed: Decodable, Equatable, Sendable {
        let service: String
        let key: JSONValue
        let sentence: String
        let `where`: String?
    }

    /// Where a person could go (D4c): one place per editable, not-past service with that row.
    struct Target: Decodable, Equatable, Sendable, Identifiable {
        let service: String
        let row: String
        let occupants: [String]
        let available: Bool
        let alreadyAssigned: Bool
        let undeclared: Bool
        let blocked: String?
        let rule: String?
        var id: String { "\(service)|\(row)" }
    }

    struct Fill: Decodable, Equatable, Sendable {
        let edits: [JSONValue]
        let unfilled: [MonthCell]
    }

    struct Copy: Decodable, Equatable, Sendable {
        struct Skipped: Decodable, Equatable, Sendable {
            let service: String
            let sentence: String
        }
        let edits: [JSONValue]
        let skipped: [Skipped]
    }

    let refused: Bool?
    let code: String?
    let detail: String?
    let retry: Bool?
    let board: [MonthBoard.Service]?
    let changes: [Change]?
    let groups: [[String]]?
    let refusal: Refusal?
    let needsCard: Bool?
    let warnings: [Warning]?
    let monthCheck: MonthCheck?
    let participation: Participation?
    let seatFindings: [SeatFinding]?
    let unconfirmed: [Unconfirmed]?
    let candidates: [TeamCheckAnswer.Candidate]?
    let targets: [Target]?
    let fill: Fill?
    let copy: Copy?
    let maxGroup: Int?

    var month: MonthBoard? { board.map { MonthBoard(services: $0) } }
}

extension MonthCell: Decodable {}

extension MonthCheckAnswer.Fill {
    /// The fill's edits as the phone's own (a place each); nil when one is not readable.
    var monthEdits: [MonthEdit]? { MonthCheckAnswer.plainEdits(edits) }
}

extension MonthCheckAnswer.Copy {
    var monthEdits: [MonthEdit]? { MonthCheckAnswer.plainEdits(edits) }
}

extension MonthCheckAnswer {
    static func plainEdits(_ values: [JSONValue]) -> [MonthEdit]? {
        var out: [MonthEdit] = []
        for value in values {
            guard let object = value.any as? [String: Any], let edit = MonthEdit.from(wire: object) else { return nil }
            out.append(edit)
        }
        return out
    }
}

enum MonthCheckOutcome: Equatable, Sendable {
    /// A `200`: an answer, or the editor's refusal. `changes` keeps the raw JSON value for the save.
    case answer(MonthCheckAnswer, changes: Data?)
    /// `400`: a body the door refused (a phone bug; nothing was judged).
    case invalid
    /// `403`: not an admin any more.
    case forbidden
    /// A lost answer, `503`, or anything unreadable.
    case failed

    static func from(status: Int, data: Data) -> MonthCheckOutcome {
        switch status {
        case 200..<300:
            guard let answer = try? JSONDecoder().decode(MonthCheckAnswer.self, from: data) else { return .failed }
            return .answer(answer, changes: TeamCheckOutcome.rawChanges(data))
        case 400: return .invalid
        case 403: return .forbidden
        default: return .failed
        }
    }
}

// MARK: The save's answer (D6's table)

/// One service's status after a save, in the phone's words.
struct MonthSaveStatus: Equatable, Sendable {
    let service: String
    let status: String

    var settled: Bool { status == "saved" || status == "already" }
}

enum MonthSaveOutcome: Equatable, Sendable {
    /// Every service `saved` or `already`.
    case done(statuses: [MonthSaveStatus], noticesUnconfirmed: Bool)
    /// `stale_revision`: these services changed since the check. Nothing was written.
    case stale(services: [String])
    /// The month could not be read (`retry: true`): the same body may go again.
    case retry
    /// Any other refusal: nothing was written by this attempt.
    case refused(code: String, detail: String?)
    /// `next: check_again`: part saved, the rest must be redone on the stored month.
    case checkAgain(statuses: [MonthSaveStatus])
    /// `next: repeat_same_call` with no `unknown`: «Terminar de guardar» with the same body.
    case repeatSame(statuses: [MonthSaveStatus])
    /// It may have landed (`outcome_unknown`, an `unknown` status, a lost answer, a 5xx).
    case unknown(statuses: [MonthSaveStatus])
    case invalid
    case forbidden

    private struct Body: Decodable {
        struct Status: Decodable {
            let service: String
            let status: String
        }
        let refused: Bool?
        let code: String?
        let detail: String?
        let retry: Bool?
        /// A `stale_revision` refusal's ids; a save's `{service, status}` list otherwise.
        let services: [Status]?
        let next: String?
        let noticesUnconfirmed: Bool?
    }

    private struct StaleIds: Decodable { let services: [String]? }

    static func from(status: Int, data: Data) -> MonthSaveOutcome {
        switch status {
        case 200..<300:
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                if refusal.code == "outcome_unknown" { return .unknown(statuses: []) }
                if refusal.retry == true { return .retry }
                if refusal.code == "stale_revision" {
                    let ids = (try? JSONDecoder().decode(StaleIds.self, from: data))?.services ?? []
                    return .stale(services: ids)
                }
                return .refused(code: refusal.code ?? "error", detail: refusal.detail)
            }
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .unknown(statuses: []) }
            let statuses = (body.services ?? []).map { MonthSaveStatus(service: $0.service, status: $0.status) }
            let anyUnknown = statuses.contains { $0.status == "unknown" }
            if body.next == "check_again" { return .checkAgain(statuses: statuses) }
            if body.next == "repeat_same_call" { return anyUnknown ? .unknown(statuses: statuses) : .repeatSame(statuses: statuses) }
            if !statuses.isEmpty, statuses.allSatisfy(\.settled) {
                return .done(statuses: statuses, noticesUnconfirmed: body.noticesUnconfirmed == true)
            }
            return .unknown(statuses: statuses)
        case 400: return .invalid
        case 403: return .forbidden
        default: return .unknown(statuses: [])
        }
    }
}

/// A refusal's fields, read apart from the rest of an answer.
struct TeamRefusalFields: Decodable {
    let refused: Bool?
    let code: String?
    let detail: String?
    let retry: Bool?

    private enum CodingKeys: String, CodingKey { case refused, code, detail, retry }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // `refused` is `true`, or `"eligibility"` on a register answer.
        if let flag = try? c.decodeIfPresent(Bool.self, forKey: .refused) {
            refused = flag
        } else if (try? c.decodeIfPresent(String.self, forKey: .refused)) != nil {
            refused = true
        } else {
            refused = nil
        }
        code = try? c.decodeIfPresent(String.self, forKey: .code)
        detail = try? c.decodeIfPresent(String.self, forKey: .detail)
        retry = try? c.decodeIfPresent(Bool.self, forKey: .retry)
    }
}

// MARK: «Nuevo servicio» (D7)

enum MonthCreateType: String, CaseIterable, Equatable, Sendable {
    case sunday, saturday, special

    /// «Cuenta para equidad» when nobody says otherwise (`countsForFairnessDefault`).
    var countsByDefault: Bool { self != .special }

    var title: String {
        switch self {
        case .sunday: "Domingo"
        case .saturday: "Sábado"
        case .special: "Especial"
        }
    }
}

struct MonthCreateForm: Equatable, Sendable {
    var type: MonthCreateType = .sunday
    var date: String = ""
    var name: String = ""
    var time: String = ""
    var worshipNight = false
    var countsForFairness = true

    /// What is missing before «Crear servicio»; nil when the form can go.
    func problem(today: String) -> String? {
        if date.isEmpty { return "Elige la fecha." }
        if date < today { return MonthEditCopy.createPast }
        switch type {
        case .sunday where MonthCalendar.weekday(date) != 0: return "Esa fecha no es domingo."
        case .saturday where MonthCalendar.weekday(date) != 6: return "Esa fecha no es sábado."
        case .special where name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty: return "Escribe el nombre del especial."
        default: return nil
        }
    }
}

enum MonthCreateOutcome: Equatable, Sendable {
    case created(service: String?, already: Bool)
    case refused(code: String, detail: String?)
    /// It may have been created: «Crear de nuevo» sends the same body.
    case unknown
    case invalid
    case forbidden

    private struct Body: Decodable {
        let status: String?
        let service: String?
    }

    static func from(status: Int, data: Data) -> MonthCreateOutcome {
        switch status {
        case 200..<300:
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                if refusal.code == "outcome_unknown" { return .unknown }
                return .refused(code: refusal.code ?? "error", detail: refusal.detail)
            }
            guard let body = try? JSONDecoder().decode(Body.self, from: data),
                  body.status == "created" || body.status == "already" else { return .unknown }
            return .created(service: body.service, already: body.status == "already")
        case 400: return .invalid
        case 403: return .forbidden
        default: return .unknown
        }
    }
}

// MARK: «Intercambiar» (D7)

/// What a swap moves: the whole team, or one section (Lead, BGV, Coro, instrumentos, FOH).
enum MonthSwapKind: String, CaseIterable, Equatable, Hashable, Sendable {
    case team, lead, bgv, coro, instruments, foh

    var wireKind: String { self == .team ? "team" : "section" }

    /// The section's role field (`SEAT_PATHS`).
    var path: String? {
        switch self {
        case .team: nil
        case .lead: "Lead"
        case .bgv: "BGVs"
        case .coro: "Chorus"
        case .instruments: "instruments"
        case .foh: "foh_team"
        }
    }

    var title: String {
        switch self {
        case .team: "Equipo completo"
        case .lead: "Lead"
        case .bgv: "BGV"
        case .coro: "Coro"
        case .instruments: "Instrumentos"
        case .foh: "FOH"
        }
    }

    /// Whether a seat row belongs to what this swap moves.
    func moves(row: String) -> Bool {
        switch self {
        case .team: true
        case .lead: row == "lead"
        case .bgv: row == "bgv"
        case .coro: row == "coro"
        case .instruments: row.hasPrefix("instrumento:")
        case .foh: row.hasPrefix("foh:")
        }
    }

    /// The web planner's topology (D7): a whole team only between two Saturdays or two non-Saturdays;
    /// the Coro never with a Saturday. The server refuses the rest anyway; the sheet says why first.
    func refusal(_ a: MonthServiceKind, _ b: MonthServiceKind) -> String? {
        switch self {
        case .team where (a == .saturday) != (b == .saturday): return MonthEditCopy.swapSaturdayTeam
        case .coro where a == .saturday || b == .saturday: return MonthEditCopy.swapSaturdayCoro
        default: return nil
        }
    }
}

enum MonthSwapOutcome: Equatable, Sendable {
    case done
    case refused(code: String, detail: String?, service: String?)
    /// Never resent: the month re-read shows whether both teams moved or neither.
    case unknown
    case invalid
    case forbidden

    private struct Body: Decodable {
        let ok: Bool?
        let service: String?
    }

    static func from(status: Int, data: Data) -> MonthSwapOutcome {
        switch status {
        case 200..<300:
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                if refusal.code == "outcome_unknown" { return .unknown }
                let service = (try? JSONDecoder().decode(Body.self, from: data))?.service
                return .refused(code: refusal.code ?? "error", detail: refusal.detail, service: service)
            }
            guard let body = try? JSONDecoder().decode(Body.self, from: data), body.ok == true else { return .unknown }
            return .done
        case 400: return .invalid
        case 403: return .forbidden
        default: return .unknown
        }
    }
}

// MARK: «Limpiar mes» (D7)

struct MonthDeletesCheck: Decodable, Equatable, Sendable {
    struct Delete: Decodable, Equatable, Sendable {
        let service: String
        let baseRev: String
        let line: String
    }

    struct Kept: Decodable, Equatable, Sendable {
        let label: String
        let reason: String
    }

    let deletes: [Delete]
    let token: String?
    let kept: [Kept]
    let publishedSkipped: Int
    let overflow: Int

    private enum CodingKeys: String, CodingKey { case deletes, token, kept, publishedSkipped, overflow }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deletes = (try? c.decodeIfPresent([Delete].self, forKey: .deletes)) ?? []
        token = try? c.decodeIfPresent(String.self, forKey: .token)
        kept = (try? c.decodeIfPresent([Kept].self, forKey: .kept)) ?? []
        publishedSkipped = (try? c.decodeIfPresent(Int.self, forKey: .publishedSkipped)) ?? 0
        overflow = (try? c.decodeIfPresent(Int.self, forKey: .overflow)) ?? 0
    }
}

enum MonthDeletesCheckOutcome: Equatable, Sendable {
    /// The list, and the raw answer the delete echoes untouched.
    case list(MonthDeletesCheck, raw: Data)
    case refused(code: String, detail: String?, retry: Bool)
    case failed
    case forbidden

    static func from(status: Int, data: Data) -> MonthDeletesCheckOutcome {
        switch status {
        case 200..<300:
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                return .refused(code: refusal.code ?? "error", detail: refusal.detail, retry: refusal.retry == true)
            }
            guard let list = try? JSONDecoder().decode(MonthDeletesCheck.self, from: data) else { return .failed }
            return .list(list, raw: data)
        case 403: return .forbidden
        default: return .failed
        }
    }
}

enum MonthDeleteOutcome: Equatable, Sendable {
    /// Every service `deleted` or `gone`.
    case done(count: Int)
    /// «Borrar de nuevo» with the same body (`unknown`, `pending`, `notDeletedRepeat`, a lost answer).
    case repeatSame
    /// The month changed: run the check again.
    case recheck(String)
    case refused(code: String, detail: String?)
    case forbidden

    private struct Body: Decodable {
        struct Status: Decodable {
            let service: String
            let status: String
        }
        let services: [Status]?
        let next: String?
    }

    static func from(status: Int, data: Data) -> MonthDeleteOutcome {
        switch status {
        case 200..<300:
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                if refusal.code == "outcome_unknown" { return .repeatSame }
                if refusal.retry == true { return .repeatSame }
                switch (refusal.code ?? "", refusal.detail ?? "") {
                case ("stale_revision", _), (_, "line"), (_, "not_the_checked"), (_, "not_in_month"), (_, "duplicate"):
                    return .recheck(MonthEditCopy.deleteChanged)
                case (_, "past"):
                    return .recheck(MonthEditCopy.deletePast)
                default:
                    return .refused(code: refusal.code ?? "error", detail: refusal.detail)
                }
            }
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .repeatSame }
            let statuses = (body.services ?? []).map(\.status)
            if !statuses.isEmpty, statuses.allSatisfy({ $0 == "deleted" || $0 == "gone" }) {
                return .done(count: statuses.filter { $0 == "deleted" }.count)
            }
            if body.next == "check_again" || statuses.contains(where: { $0 == "notDeletedRecheck" || $0 == "notDeleted" }) {
                return .recheck(MonthEditCopy.deleteChanged)
            }
            return .repeatSame
        case 403: return .forbidden
        case 400: return .recheck(MonthEditCopy.deleteChanged)
        default: return .repeatSame
        }
    }
}

// MARK: «Equidad» and «Registrar elegibilidad» (D5, D11)

struct MonthFairness: Decodable, Equatable, Sendable {
    struct Record: Decodable, Equatable, Sendable {
        let rev: String
        let recordedAt: String
    }

    struct Row: Decodable, Equatable, Sendable, Identifiable {
        let token: String
        let name: String
        let leTocaba: String
        let tuvo: Int
        let saldo: String
        let desde: String
        let motivo: String
        let canto: Int
        /// In tenths (the ledger's integer form): positive, they are owed; negative, they had more.
        let balance: Int
        var id: String { token }

        private enum CodingKeys: String, CodingKey { case token, name, leTocaba, tuvo, saldo, desde, motivo, canto, balance }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            token = try c.decode(String.self, forKey: .token)
            name = try c.decode(String.self, forKey: .name)
            leTocaba = (try? c.decodeIfPresent(String.self, forKey: .leTocaba)) ?? "—"
            tuvo = (try? c.decodeIfPresent(Int.self, forKey: .tuvo)) ?? 0
            saldo = (try? c.decodeIfPresent(String.self, forKey: .saldo)) ?? "—"
            desde = (try? c.decodeIfPresent(String.self, forKey: .desde)) ?? "—"
            motivo = (try? c.decodeIfPresent(String.self, forKey: .motivo)) ?? ""
            canto = (try? c.decodeIfPresent(Int.self, forKey: .canto)) ?? 0
            balance = (try? c.decodeIfPresent(Int.self, forKey: .balance)) ?? 0
        }
    }

    struct Tab: Decodable, Equatable, Sendable, Identifiable {
        let tab: String
        let label: String
        let rows: [Row]
        let out: [Row]
        var id: String { tab }
    }

    let month: String
    let engine: String
    let environment: String
    let registrable: Bool
    let recordBinds: Bool
    let record: Record?
    let storedServices: Int
    let span: String
    let chips: [String]
    let diagnostics: [String]
    let tabs: [Tab]

    private enum CodingKeys: String, CodingKey { case month, engine, environment, registrable, recordBinds, record, storedServices, span, chips, diagnostics, tabs }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        month = try c.decode(String.self, forKey: .month)
        engine = (try? c.decodeIfPresent(String.self, forKey: .engine)) ?? ""
        environment = (try? c.decodeIfPresent(String.self, forKey: .environment)) ?? ""
        registrable = (try? c.decodeIfPresent(Bool.self, forKey: .registrable)) ?? false
        recordBinds = (try? c.decodeIfPresent(Bool.self, forKey: .recordBinds)) ?? false
        record = try? c.decodeIfPresent(Record.self, forKey: .record)
        storedServices = (try? c.decodeIfPresent(Int.self, forKey: .storedServices)) ?? 0
        span = (try? c.decodeIfPresent(String.self, forKey: .span)) ?? ""
        chips = (try? c.decodeIfPresent([String].self, forKey: .chips)) ?? []
        diagnostics = (try? c.decodeIfPresent([String].self, forKey: .diagnostics)) ?? []
        tabs = try c.decode([Tab].self, forKey: .tabs)
    }

    /// «Registrar» is offered exactly when the web panel offers it (D11).
    var offersRegister: Bool { registrable && !recordBinds }
}

enum MonthFairnessOutcome: Equatable, Sendable {
    case loaded(MonthFairness)
    case forbidden
    case failed
}

enum MonthRegisterOutcome: Equatable, Sendable {
    /// `create`, `replace` or `unchanged`.
    case done
    /// The resolver's lines: the saved rules do not resolve for that month.
    case eligibility([String])
    case refused(code: String, detail: String?)
    case unknown
    case invalid
    case forbidden

    private struct Body: Decodable {
        let status: String?
        let lines: [String]?
    }

    static func from(status: Int, data: Data) -> MonthRegisterOutcome {
        switch status {
        case 200..<300:
            if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], object["refused"] as? String == "eligibility" {
                return .eligibility((object["lines"] as? [String]) ?? [])
            }
            if let refusal = try? JSONDecoder().decode(TeamRefusalFields.self, from: data), refusal.refused == true {
                if refusal.code == "outcome_unknown" { return .unknown }
                return .refused(code: refusal.code ?? "error", detail: refusal.detail)
            }
            guard let body = try? JSONDecoder().decode(Body.self, from: data), body.status != nil else { return .unknown }
            return .done
        case 400: return .invalid
        case 403: return .forbidden
        default: return .unknown
        }
    }
}

// MARK: The phone's words (D10)

enum MonthEditCopy {
    static let title = "Editar mes"
    static let entrySubtitle = "Cambia los equipos de un mes ya guardado"
    static let forbidden = "Editar mes es para los admins."
    static let loadFailed = "No se pudo cargar el mes."
    static let checkFailed = "No se pudo revisar. Revisa tu conexión."
    static let checkInvalid = "No se pudo revisar ese cambio."
    static let unchecked = "Sin revisar las reglas del mes."
    static let allPast = "Todos los servicios de este mes ya pasaron. Solo lectura."
    static let pastService = "Este servicio ya pasó. Solo lectura."
    static let tooManyEdits = "Guarda tus cambios antes de seguir: ya son muchos para revisarlos juntos."
    static let overChanges = "Son más de 31 servicios con cambios. Deshaz algunos y guarda por partes."
    static let maxGroup = "Estos cambios mueven gente entre más de 6 servicios a la vez. Deshaz algunos y guarda por partes."
    static let needsCardNoDate = "Hay una regla sin confirmar en un servicio que no cambia de fecha. Deshaz el último cambio o descarta los cambios."
    static let forceTitle = "¿Asignar de todos modos?"
    static let moveForceTitle = "¿Mover de todos modos?"
    static let replaceForceTitle = "¿Reemplazar de todos modos?"
    static let mayHaveWritten = "Puede que una parte ya se haya guardado. Revisa el mes como quedó y vuelve a hacer lo que falte."
    static let retry = "No se pudo leer el mes. No se guardó nada en este intento."
    static let unknown = "No sabemos si se guardó todo."
    static let invalid = "No se pudo guardar."
    static let createPast = "Esa fecha ya pasó."
    static let createUnknown = "No sabemos si se creó."
    static let swapUnknown = "No sabemos si se intercambió."
    static let swapSaturdayTeam = "El sábado solo intercambia el equipo completo con otro sábado."
    static let swapSaturdayCoro = "El Coro no se intercambia con un sábado."
    static let deleteChanged = "El mes cambió. Revisa de nuevo."
    static let deletePast = "Uno de esos servicios ya pasó; no se borra."
    static let deleteUnknown = "No sabemos si se borró todo."
    static let registerUnknown = "No sabemos si se registró."
    static let noticesUnconfirmed = "No pudimos confirmar los avisos por correo."

    static func discard(_ count: Int, month: String) -> String {
        "¿Descartar \(count == 1 ? "el cambio" : "los \(count) cambios") de \(month.lowercased())?"
    }

    static func finishFirst(_ count: Int, before action: String) -> String {
        "Guarda o descarta tus \(count) \(count == 1 ? "cambio" : "cambios") antes de \(action)."
    }

    static func dateAfterSeats(_ label: String) -> String {
        "Guarda los cambios de \(label) antes de cambiarle la fecha."
    }

    static func copyBreaks(_ sentence: String) -> String {
        "Esa copia rompe una regla: \(sentence) Hazlo persona por persona para asignarlo de todos modos."
    }

    static func fillBreaks(_ sentence: String) -> String {
        "El llenado propuso a alguien que rompe una regla: \(sentence) Hazlo persona por persona para asignarlo de todos modos."
    }

    static func saved(_ count: Int) -> String {
        count == 1 ? "Se guardó 1 servicio" : "Se guardaron \(count) servicios"
    }

    static func stale(_ labels: [String]) -> String {
        let names = labels.isEmpty ? "El mes" : joined(labels)
        return "\(names) cambió mientras editabas. No se guardó nada."
    }

    static func partial(saved: Int, of total: Int) -> String {
        "Se guardaron \(saved) de \(total)."
    }

    static func partialUnknown(saved: Int, of total: Int, unknown: [String]) -> String {
        "Se guardaron \(saved) de \(total); de \(joined(unknown)) no sabemos todavía."
    }

    static func unfinished(saved: Int, of total: Int) -> String {
        "Se guardaron \(saved) de \(total). Falta terminar."
    }

    static func status(_ status: String) -> String {
        switch status {
        case "saved": "guardado"
        case "already": "ya estaba guardado"
        case "pending": "falta guardarlo"
        case "unknown": "no sabemos todavía"
        case "notSavedRepeat": "no se guardó; se puede intentar de nuevo"
        case "notSavedRecheck": "no se guardó: cambió mientras tanto"
        case "notSavedGroup": "no se guardó: va junto con otro que no se guardó"
        default: "no se guardó"
        }
    }

    static func joined(_ items: [String]) -> String {
        switch items.count {
        case 0: return ""
        case 1: return items[0]
        default: return items.dropLast().joined(separator: ", ") + " y " + items[items.count - 1]
        }
    }

    /// The replay's and the judge's refusals (A-W4's table, plus the month's).
    static func refusal(_ refusal: MonthCheckAnswer.Refusal) -> String {
        if TeamEditCopy.humanCodes.contains(refusal.code), let sentence = refusal.sentence, !sentence.isEmpty { return sentence }
        return byCode[refusal.code] ?? TeamEditCopy.byCode[refusal.code] ?? TeamEditCopy.fallback
    }

    static let byCode: [String: String] = [
        "unknown_service": "Ese servicio no es de este mes.",
        "unknown_row": "Ese lugar no existe en ese servicio.",
        "row_not_on_column": "Ese lugar no existe en ese servicio.",
        "date_changed": "Ese cambio de fecha no se puede hacer aquí.",
        "header_invalid": "Ese cambio no es válido para ese servicio.",
        "too_many_edits": tooManyEdits,
    ]

    /// A board-less refused check, by detail first.
    static func refusedCheck(code: String?, detail: String?) -> String {
        switch detail ?? "" {
        case "sources": return "No se pudo leer el mes. Intenta de nuevo."
        case "month_only", "modes", "incoming": return checkInvalid
        default: break
        }
        if code == "forbidden" { return forbidden }
        return code.flatMap { byCode[$0] ?? TeamEditCopy.byCode[$0] } ?? TeamEditCopy.fallback
    }

    /// A save refused before any write, on its first attempt.
    static func savedRefusal(code: String, detail: String?) -> String {
        switch detail ?? "" {
        case "group_too_big": return maxGroup
        case "unit_incomplete": return "Una parte de un movimiento no estaba en lo que se iba a guardar. No se guardó nada en este intento."
        case "date_invalid": return "Una fecha ya no se puede cambiar así (algo depende de ella). No se guardó nada en este intento."
        case "target": return "Ese cambio de fecha no se puede guardar aquí. No se guardó nada en este intento."
        default: return TeamEditCopy.savedRefusal(code: code, detail: detail)
        }
    }

    static func createRefusal(code: String, detail: String?, typeTitle: String) -> String {
        switch (code, detail ?? "") {
        case ("ambiguous_target", _): return "Ya hay un \(typeTitle.lowercased()) ese día."
        case (_, "date"): return "Esa fecha no es válida."
        case (_, "weekday"): return "Esa fecha no es \(typeTitle.lowercased())."
        case (_, "name"): return "Escribe el nombre del especial."
        case (_, "time"): return "Esa hora no es válida (HH:mm)."
        case ("idempotency_key_retired", _): return "Ese servicio ya se creó y se borró antes. Créalo desde la web."
        case ("dependency_conflict", _): return "Otro documento de esa fecha lo impide; revísalo en la web."
        case ("integrity_conflict", _): return "Los datos de esa fecha no cuadran; revisa la cola de integridad en la web."
        case ("forbidden", _): return forbidden
        default: return "No se pudo crear el servicio."
        }
    }

    static func swapRefusal(code: String, detail: String?, label: String?) -> String {
        switch code {
        case "stale_revision": return "\(label ?? "Un servicio") cambió mientras lo veías. No se intercambió nada."
        case "not_found": return "Uno de los dos servicios ya no existe. No se intercambió nada."
        case "invalid_request": return "Esos dos servicios no se pueden intercambiar así. No se intercambió nada."
        case "ambiguous_target", "integrity_conflict":
            return "\(label ?? "Uno de los dos servicios") tiene datos que no cuadran; revísalo en la web. No se intercambió nada."
        case "forbidden": return forbidden
        default: return "No se pudo intercambiar. No se intercambió nada."
        }
    }

    static func registerRefusal(code: String, detail: String?) -> String {
        switch code {
        case "stale_revision": return "El registro cambió mientras lo veías. Revisa y vuelve a intentar."
        case "engine_not_v3": return "El registro solo se usa con el planeador v3."
        case "forbidden": return forbidden
        default: return "No se pudo registrar. Revisa y vuelve a intentar."
        }
    }

    static let registerBody = "Guarda quién puede servir en cada lugar ese mes, según las reglas y los Tipos guardados. El saldo de equidad lo usa al generar."
    static func registerReplace(_ recordedAt: String) -> String {
        "Reemplaza el registro del \(String(recordedAt.prefix(10)))."
    }
    static let registerFrozen = "El mes ya tiene servicios guardados: después de registrar, su registro ya no se puede reemplazar."
    static let registerBinds = "Este mes ya tiene servicios guardados: su registro ya no se puede reemplazar."
    static let registerDev = "Estás en dev: el registro se guarda en los datos reales."
    static let registerSavedRules = "Usa las reglas y los Tipos guardados ahora."
}
