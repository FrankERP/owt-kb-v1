import Foundation

// «Generar mes» (ADR-0091 A-M1, spec `2026-12-04-native-generate-month-design.md`): the wire, the
// form, the copy and the protocol. The server plans with the chat's `solve_month` and creates the
// drafts with `apply_schedule` (D1); the phone only shows what they answer, in its own words (D6).

// MARK: The wire

/// One special the admin adds to the plan (`specials[]`).
struct MonthPlanSpecial: Equatable, Hashable, Identifiable, Sendable {
    let id: UUID
    var date: String
    var name: String
    var countsForFairness: Bool

    init(id: UUID = UUID(), date: String, name: String, countsForFairness: Bool = false) {
        self.id = id
        self.date = date
        self.name = name
        self.countsForFairness = countsForFairness
    }
}

/// `POST /api/app/v1/admin/month-plans`: `solve_month`'s input, only what the admin changed (D5).
struct MonthPlanRequest: Encodable, Equatable, Sendable {
    let month: String
    let months: Int
    let excludeSundays: [String]
    let excludeSaturdays: [String]
    let specials: [MonthPlanSpecial]

    private enum Keys: String, CodingKey { case month, months, excludeSundays, excludeSaturdays, specials }
    private enum SpecialKeys: String, CodingKey { case date, name, countsForFairness }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(month, forKey: .month)
        if months == 2 { try c.encode(2, forKey: .months) }
        if !excludeSundays.isEmpty { try c.encode(excludeSundays, forKey: .excludeSundays) }
        if !excludeSaturdays.isEmpty { try c.encode(excludeSaturdays, forKey: .excludeSaturdays) }
        if !specials.isEmpty {
            var list = c.nestedUnkeyedContainer(forKey: .specials)
            for special in specials {
                var s = list.nestedContainer(keyedBy: SpecialKeys.self)
                try s.encode(special.date, forKey: .date)
                try s.encode(special.name.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .name)
                // Off is the web's default (`countsForFairnessDefault("special_role")`): sent only when on.
                if special.countsForFairness { try s.encode(true, forKey: .countsForFairness) }
            }
        }
    }
}

struct SeatPerson: Decodable, Equatable, Hashable, Sendable {
    let seat: String
    let person: String
}

/// One service of the plan, by label and date; people by name (never an id).
struct PlannedService: Decodable, Equatable, Identifiable, Sendable {
    let service: String
    let date: String
    let type: String
    let planned: Bool
    let lead: [String]
    let bgv: [String]
    let coro: [String]
    let instruments: [SeatPerson]
    let foh: [SeatPerson]
    /// The proposal editor's name for this service (A-M2 D3): a proposal-local uid from the planner,
    /// never a Sanity id. Absent from an older server's answer: that card offers no «Editar».
    var draftId: String? = nil

    private enum CodingKeys: String, CodingKey {
        case service, date, type, planned, lead, bgv, coro, instruments, foh
        case draftId = "id"
    }

    var id: String { "\(date)|\(service)" }

    var tone: ServiceTone {
        switch type {
        case "sunday_role": .sunday
        case "saturday_role": .saturday
        default: .special
        }
    }

    /// Everyone, for the photo lookup and the count.
    var people: [String] { lead + bgv + coro + instruments.map(\.person) + foh.map(\.person) }
}

/// A planned service's team as the card reads it: one row per seat, its label first, grouped in
/// Voces, Banda and Cabina, with the seats the solver left empty in their own row (Frank
/// 2026-12-05: «que se entienda quiénes son lead, bgv, coro»). Presentation only.
enum PlannedRoles {
    struct Row: Equatable, Sendable {
        let label: String
        let people: [String]
        /// Places in this row nobody covers.
        let open: Int
    }

    struct Section: Equatable, Sendable {
        let id: String
        let title: String
        let rows: [Row]
    }

    private static func key(_ label: String) -> String { label.lowercased().trimmingCharacters(in: .whitespaces) }

    private static let voiceKeys: [String: String] = ["lead": "lead", "bgv": "bgv", "bgvs": "bgv", "coro": "coro", "chorus": "coro"]

    /// The seat key a label counts under: the voices by their row («BGVs» is BGV), any other seat by
    /// its label, without case.
    static func seatKey(_ label: String) -> String { voiceKeys[key(label)] ?? key(label) }

    /// How many people sit under each seat key, with the label the card shows, in the card's order.
    static func headcount(_ service: PlannedService) -> [(key: String, label: String, count: Int)] {
        var out: [(key: String, label: String, count: Int)] = []
        func add(_ label: String, _ n: Int) {
            let k = seatKey(label)
            if let i = out.firstIndex(where: { $0.key == k }) { out[i].count += n } else { out.append((k, label, n)) }
        }
        add("Lead", service.lead.count)
        add("BGV", service.bgv.count)
        add("Coro", service.coro.count)
        for seat in service.instruments + service.foh { add(seat.seat, 1) }
        return out
    }

    /// «Sin cubrir» of an edited service (A-M2 D6), from the SOLVE's baseline and never from the
    /// previous card: per seat, max(0, the solve's open + the solve's people − the people now). An
    /// untouched seat keeps the solver's value; filling an open seat closes it; emptying one opens it;
    /// a sequence of saves that comes back to the solve's team comes back to the solve's list.
    static func openSeats(solve: PlannedService, solveUnfilled: [String], now: PlannedService) -> [String] {
        var order: [String] = []
        var label: [String: String] = [:]
        var open: [String: Int] = [:]
        var before: [String: Int] = [:]
        var after: [String: Int] = [:]
        func note(_ k: String, _ l: String) {
            if label[k] == nil { order.append(k); label[k] = l }
        }
        for seat in solveUnfilled {
            let k = seatKey(seat)
            note(k, seat)
            open[k, default: 0] += 1
        }
        for row in headcount(solve) {
            note(row.key, row.label)
            before[row.key, default: 0] += row.count
        }
        for row in headcount(now) {
            note(row.key, row.label)
            after[row.key, default: 0] += row.count
        }
        return order.flatMap { k -> [String] in
            let n = max(0, (open[k] ?? 0) + (before[k] ?? 0) - (after[k] ?? 0))
            return Array(repeating: label[k] ?? k, count: n)
        }
    }

    /// `fohLabels`: the seats any service of the plan holds in the booth, so an empty one lands there.
    static func sections(_ service: PlannedService, unfilled: [String], fohLabels: Set<String> = []) -> [Section] {
        var open: [String: Int] = [:]
        var openOrder: [String] = []
        for seat in unfilled {
            let k = voiceKeys[key(seat)] ?? key(seat)
            if open[k] == nil { openOrder.append(seat) }
            open[k, default: 0] += 1
        }
        var used: Set<String> = []
        func row(_ label: String, _ people: [String], key k: String) -> Row? {
            used.insert(k)
            let n = open[k] ?? 0
            return people.isEmpty && n == 0 ? nil : Row(label: label, people: people, open: n)
        }

        let voices = [
            row("Lead", service.lead, key: "lead"),
            row("BGV", service.bgv, key: "bgv"),
            row("Coro", service.coro, key: "coro"),
        ].compactMap { $0 }

        func grouped(_ seats: [SeatPerson]) -> [Row] {
            var order: [String] = []
            var people: [String: [String]] = [:]
            var label: [String: String] = [:]
            for s in seats {
                let k = key(s.seat)
                if people[k] == nil { order.append(k); label[k] = s.seat }
                people[k, default: []].append(s.person)
            }
            return order.compactMap { row(label[$0] ?? $0, people[$0] ?? [], key: $0) }
        }
        var band = grouped(service.instruments)
        var booth = grouped(service.foh)

        let booths = Set(fohLabels.map(key)).union(service.foh.map { key($0.seat) })
        for seat in openOrder {
            let k = voiceKeys[key(seat)] ?? key(seat)
            guard !used.contains(k) else { continue }
            used.insert(k)
            let r = Row(label: seat, people: [], open: open[k] ?? 0)
            if booths.contains(k) || k == "console" || k.hasPrefix("foh") { booth.append(r) } else { band.append(r) }
        }

        return [
            Section(id: "voces", title: "Voces", rows: voices),
            Section(id: "banda", title: "Banda", rows: band),
            Section(id: "cabina", title: "Cabina", rows: booth),
        ].filter { !$0.rows.isEmpty }
    }
}

struct MonthPlanAnswer: Decodable, Equatable, Sendable {
    struct Unfilled: Decodable, Equatable, Hashable, Sendable { let service: String; let seat: String }
    struct RefusedSpecial: Decodable, Equatable, Hashable, Sendable { let date: String; let name: String; let reason: String }
    struct LeftOut: Decodable, Equatable, Hashable, Sendable { let service: String; let reasons: [String] }
    struct Unavailable: Decodable, Equatable, Hashable, Sendable { let name: String; let date: String; let service: String }
    struct Fairness: Decodable, Equatable, Hashable, Sendable {
        struct Tab: Decodable, Equatable, Hashable, Sendable { let tab: String; let enEstePlan: Int; let queda: String }
        let name: String
        let tabs: [Tab]
    }

    /// `stored`, `nothing_to_create` or `store_failed` (D4).
    let outcome: String
    let proposal: String?
    let expiresAt: String?
    let months: [String]
    let runLine: String
    let stages: [String]
    let notices: [String]
    let services: [PlannedService]
    let unfilled: [Unfilled]
    let refusedSpecials: [RefusedSpecial]
    let leftOut: [LeftOut]
    let unavailability: [Unavailable]
    let fairness: [Fairness]

    /// The services «Crear N borradores» creates.
    var creatable: [PlannedService] { services.filter(\.planned) }

    /// The handle, only when the plan was stored and has something to create.
    var handle: String? { outcome == "stored" && !creatable.isEmpty ? proposal : nil }

    func unfilled(in service: PlannedService) -> [String] {
        unfilled.filter { $0.service == service.service }.map(\.seat)
    }
}

/// A refusal of either door: `{ refused, code, detail?, retry?, reasons?, next? }`.
struct MonthRefusal: Decodable, Equatable, Sendable {
    let code: String
    let detail: String?
    let retry: Bool?
    let reasons: [String]?
    let next: String?
    /// `invalid_request/waivers` on a create (A-M2 D5): the version's waivers in today's names.
    var expectedWaivers: [MonthWaiver]? = nil
}

enum MonthSolveOutcome: Equatable, Sendable {
    case plan(MonthPlanAnswer)
    case refused(MonthRefusal)
    /// `400` or another 4xx the door gave: a phone bug; nothing was planned.
    case invalid
    /// `403`: not an admin (any more).
    case forbidden
    /// `503`, a lost answer, a timeout, or anything unreadable: nothing reachable was stored.
    case failed

    static func from(status: Int, data: Data) -> MonthSolveOutcome {
        switch status {
        case 200:
            if let refusal = refusal(data) { return .refused(refusal) }
            guard let plan = try? JSONDecoder().decode(MonthPlanAnswer.self, from: data) else { return .failed }
            return .plan(plan)
        case 403: return .forbidden
        case 400..<500: return .invalid
        default: return .failed
        }
    }
}

/// `POST …/month-plans/apply`: `{ proposal, waivers? }`. The waivers go on EVERY call of a version
/// that has them, and are left out when it has none, so a plain create reads as A-M1's (A5).
struct MonthApplyBody: Encodable, Equatable, Sendable {
    let proposal: String
    let waivers: [MonthWaiver]

    private enum Keys: String, CodingKey { case proposal, waivers }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(proposal, forKey: .proposal)
        if !waivers.isEmpty { try c.encode(waivers, forKey: .waivers) }
    }
}

/// One row of the create: what the server observed of that draft.
struct AppliedService: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let month: String
    let service: String
    let date: String
    let status: String
    /// A refused row: the domain's code, and a seat clash's sentences (names and seats only).
    let code: String?
    let clash: String?

    var id: String { "\(date)|\(service)" }
}

struct MonthApplyAnswer: Decodable, Equatable, Sendable {
    let complete: Bool
    let months: [String]
    let services: [AppliedService]
    /// Absent from the answer of a call that found nothing pending.
    let recordsSaved: Bool?
    let next: String?
    let retry: Bool?
}

enum MonthApplyOutcome: Equatable, Sendable {
    case answer(MonthApplyAnswer)
    case refused(MonthRefusal)
    /// `400` or another 4xx: the door refused before the tool; nothing written.
    case invalid
    /// `403`: not an admin (any more); nothing written.
    case forbidden
    /// A lost answer, a timeout, a 5xx: it may have written. Only the same proposal again settles it.
    case unknown

    static func from(status: Int, data: Data) -> MonthApplyOutcome {
        switch status {
        case 200:
            if let refusal = refusal(data) { return .refused(refusal) }
            guard let answer = try? JSONDecoder().decode(MonthApplyAnswer.self, from: data) else { return .unknown }
            return .answer(answer)
        case 403: return .forbidden
        case 400..<500: return .invalid
        default: return .unknown
        }
    }
}

private func refusal(_ data: Data) -> MonthRefusal? {
    struct Flag: Decodable { let refused: Bool? }
    guard (try? JSONDecoder().decode(Flag.self, from: data))?.refused == true else { return nil }
    return try? JSONDecoder().decode(MonthRefusal.self, from: data)
}

// MARK: The calendar

/// The planner's weekend dates (`weekendDatesOfMonth`, HZ-3): a month's OWN Sundays and Saturdays,
/// from the civil calendar (a month-end Saturday is its own month's, ADR-0048). Pinned against the
/// server's output in the contract fixture.
enum MonthCalendar {
    /// "YYYY-MM" shifted by `n` months.
    static func add(_ month: String, _ n: Int) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return month }
        let index = parts[0] * 12 + (parts[1] - 1) + n
        return String(format: "%04d-%02d", index / 12, index % 12 + 1)
    }

    static func daysIn(_ month: String) -> Int {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return 0 }
        let (y, m) = (parts[0], parts[1])
        if m == 2 { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 ? 29 : 28 }
        return [4, 6, 9, 11].contains(m) ? 30 : 31
    }

    /// 0 = Sunday … 6 = Saturday (Sakamoto's method; no `Date`, no time zone).
    static func weekday(_ iso: String) -> Int? {
        let parts = iso.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
        var y = parts[0]
        let m = parts[1]
        if m < 3 { y -= 1 }
        return (y + y / 4 - y / 100 + y / 400 + t[m - 1] + parts[2]) % 7
    }

    static func weekends(_ month: String) -> (sundays: [String], saturdays: [String]) {
        var sundays: [String] = []
        var saturdays: [String] = []
        for day in 1...max(daysIn(month), 1) {
            let iso = "\(month)-\(String(format: "%02d", day))"
            switch weekday(iso) {
            case 0: sundays.append(iso)
            case 6: saturdays.append(iso)
            default: break
            }
        }
        return (sundays, saturdays)
    }

    /// Every day of the month, for a special's date.
    static func days(_ month: String) -> [String] {
        (1...max(daysIn(month), 1)).map { "\(month)-\(String(format: "%02d", $0))" }
    }

    /// «Diciembre», or «Enero 2027» when the year is not `current`'s (the web's `formatMonthTab`).
    static func label(_ month: String, current: String) -> String {
        let names = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"]
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, (1...12).contains(parts[1]) else { return month }
        let name = names[parts[1] - 1]
        return month.prefix(4) == current.prefix(4) ? name : "\(name) \(parts[0])"
    }
}

// MARK: The form

/// The plan's inputs, with the web's defaults (HZ-2): every weekend date of the horizon in, no
/// specials. Changing the month or the length starts over.
struct MonthPlanForm: Equatable, Sendable {
    /// The current CDMX month: the first of the four the form offers.
    let current: String
    private(set) var first: String
    private(set) var length: Int
    private(set) var excluded: Set<String> = []
    private(set) var specials: [MonthPlanSpecial] = []

    static let maxSpecials = 10
    static let maxNameLength = 80

    init(current: String) {
        self.current = current
        first = MonthCalendar.add(current, 1)
        length = 1
    }

    /// The current month and the next three (D5).
    var choices: [String] { (0..<4).map { MonthCalendar.add(current, $0) } }

    var horizon: [String] { (0..<length).map { MonthCalendar.add(first, $0) } }

    mutating func choose(first month: String) {
        guard choices.contains(month), month != first else { return }
        first = month
        reset()
    }

    mutating func choose(length: Int) {
        guard length == 1 || length == 2, length != self.length else { return }
        self.length = length
        reset()
    }

    private mutating func reset() {
        excluded = []
        specials = []
    }

    func isIncluded(_ date: String) -> Bool { !excluded.contains(date) }

    mutating func toggle(_ date: String) {
        guard weekendDates.contains(date) else { return }
        if excluded.contains(date) { excluded.remove(date) } else { excluded.insert(date) }
    }

    /// The horizon's weekend dates, in order.
    var weekendDates: [String] {
        horizon.flatMap { month -> [String] in
            let w = MonthCalendar.weekends(month)
            return (w.sundays + w.saturdays).sorted()
        }
    }

    /// The services the plan would hold, before the server decides (weekends in, plus specials).
    var serviceCount: Int { weekendDates.filter(isIncluded).count + specials.count }

    var canAddSpecial: Bool { specials.count < Self.maxSpecials }

    /// A special's possible dates: the horizon's days.
    var specialDays: [String] { horizon.flatMap(MonthCalendar.days) }

    mutating func add(_ special: MonthPlanSpecial) {
        let name = special.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canAddSpecial, !name.isEmpty, name.count <= Self.maxNameLength, specialDays.contains(special.date) else { return }
        var kept = special
        kept.name = name
        specials.append(kept)
        specials.sort { $0.date < $1.date }
    }

    mutating func remove(_ id: UUID) {
        specials.removeAll { $0.id == id }
    }

    var request: MonthPlanRequest {
        let out = weekendDates.filter { excluded.contains($0) }
        return MonthPlanRequest(
            month: first,
            months: length,
            excludeSundays: out.filter { MonthCalendar.weekday($0) == 0 },
            excludeSaturdays: out.filter { MonthCalendar.weekday($0) == 6 },
            specials: specials
        )
    }
}

// MARK: The copy (D6)

/// The order a plan's people come in when its solve lands: each card fills its own rows top to bottom, all the cards at
/// once, so a long month takes no longer than a short one.
enum SeatFill {
    /// The whole of it, the last row's fade included.
    static let total = 0.55
    static let fade = 0.2

    static func delay(row: Int, of rows: Int) -> Double {
        guard rows > 1, row > 0 else { return 0 }
        return (total - fade) * Double(min(row, rows - 1)) / Double(rows - 1)
    }
}

enum MonthPlanCopy {
    // The solve
    static func elapsed(since start: Date?, now: Date) -> Int {
        start.map { max(0, Int(now.timeIntervalSince($0))) } ?? 0
    }

    /// «Generando… 12 s», «Generando… 1 min 5 s».
    static func solving(_ seconds: Int) -> String {
        seconds < 60 ? "Generando… \(seconds) s" : "Generando… \(seconds / 60) min \(seconds % 60) s"
    }

    static func solvingHint(_ seconds: Int) -> String {
        seconds < 60 ? "Puede tardar hasta un minuto" : "Está tardando más de lo normal"
    }

    static let solveRefused = "No se pudo generar el mes."
    static let solveFailed = "El solver no dio un plan."
    static let solveRetryable = "No se pudo generar esta vez. Intenta de nuevo."
    static let noColumns = "Con esas fechas no queda ningún servicio que planear."
    static let solveInvalid = "No se pudo generar."
    static let engine = "El servidor no está usando el solver v3. Usa la web."
    static let solveNetwork = "No se pudo generar. Revisa tu conexión e intenta de nuevo."
    static let forbidden = "Generar mes es para los admins."
    static let nothingToCreate = "No hay servicios nuevos que crear: las fechas ya tienen servicio o están bloqueadas."
    static let storeFailed = "No se pudo guardar la propuesta. Genera de nuevo."
    // The create
    static func confirm(_ n: Int) -> String {
        n == 1 ? "Se crea 1 servicio como borrador. Nadie recibe aviso hasta que lo publiques."
            : "Se crean \(n) servicios como borradores. Nadie recibe aviso hasta que los publiques."
    }
    static func done(_ n: Int) -> String { n == 1 ? "Listo: 1 borrador creado." : "Listo: \(n) borradores creados." }
    static let continueNeeded = "Faltan algunos servicios por crear."
    static let partial = "Algunos servicios no se pudieron crear. Genera el mes de nuevo: lo ya creado se respeta."
    static let retrySafe = "No se pudo terminar. Intentar de nuevo es seguro."
    static let unknown = "No sabemos si se crearon. Continuar es seguro: lo que ya se creó no se repite."
    static let rulesChanged = "Las reglas cambiaron desde que generaste el mes."
    static let targetLost = "Cambiaron los servicios guardados del mes."
    static let horizonGone = "Ese mes ya no se puede crear."
    static let seatClash = "Una persona quedó en dos lugares que no puede tener a la vez. Genera de nuevo; si vuelve a pasar, crea el mes en la web."
    static let recordRefused = "No se pudo guardar el registro del mes."
    static let monthHasServices = "Ese mes ya tiene servicios que esta propuesta no creó. Genera de nuevo."
    static let teamChanged = "Cambió el equipo (una persona o su Tipo). Genera de nuevo; si vuelve a pasar, revisa a esa persona en la web."
    static let expired = "La propuesta ya venció."
    static let createFailed = "No se pudo crear."
    static let superseded = "La propuesta cambió en otro lado. Genera de nuevo."

    /// A create row's word (`apply_schedule`'s statuses).
    static func status(_ status: String) -> String {
        switch status {
        case "created": "Creado"
        case "already": "Ya estaba"
        case "deleted": "Se borró después"
        case "modified": "Se cambió después"
        case "refused": "No se creó"
        case "pending": "Pendiente"
        case "blocked": "Bloqueado"
        case "not_planned": "No se planeó"
        default: "Sin confirmar"
        }
    }

    /// The solve's refusal headline, by code and detail (D5).
    static func solve(_ r: MonthRefusal) -> String {
        switch (r.code, r.detail ?? "") {
        case ("solve_refused", _): solveRefused
        case ("solve_failed", _): solveFailed
        case ("invalid_request", "no_columns"): noColumns
        case ("invalid_request", _): solveInvalid
        case ("integrity_conflict", "engine_not_v3"): engine
        case ("forbidden", _): forbidden
        default: r.retry == true ? solveRetryable : solveInvalid
        }
    }

    /// The create's refusal line, by code and detail (D5).
    static func apply(_ r: MonthRefusal) -> String {
        switch (r.code, r.detail ?? "") {
        case ("record_unknown", _), ("read_failed", _), ("integrity_conflict", "sources"): retrySafe
        case ("outcome_unknown", _): unknown
        case ("stale_revision", "rules_changed"): rulesChanged
        case ("integrity_conflict", "target_lost"): targetLost
        case ("integrity_conflict", "past"), ("integrity_conflict", "ceiling"), ("integrity_conflict", "outside_horizon"): horizonGone
        case ("invalid_request", "seat_clash"): seatClash
        case ("record_refused", "month_has_services"): monthHasServices
        case ("record_refused", "member_unknown"), ("record_refused", "member_not_worship"), ("record_refused", "tipo_mismatch"): teamChanged
        case ("record_refused", _): recordRefused
        case ("not_found", _): expired
        case ("stale_revision", "superseded"): superseded
        default: createFailed
        }
    }
}

// MARK: The protocol (D5)

struct MonthPlanState: Equatable, Sendable {
    /// A solve's settled failure: the headline, the browser's reasons, and whether to offer a retry.
    struct SolveProblem: Equatable, Sendable {
        let line: String
        var reasons: [String] = []
        var retry = true
    }

    /// Where a create stands once an answer settled it; nil while one is on its way.
    enum CreateEnd: Equatable, Sendable {
        /// Every planned service exists.
        case done
        /// More to create: «Continuar» sends the same proposal again (safe).
        case again(String)
        /// Over: «Generar de nuevo» plans around what was created.
        case regenerate(String)
        /// A forced seat's names changed since the save (A-M2 D5): «Crear de todos modos» continues
        /// this create with the server's list, after the admin read it.
        case waiversChanged([MonthWaiver])
    }

    /// The version the admin's edits made (A-M2 D6): it replaces the solve's handle, cards and
    /// waivers; the solve's panels and «Sin cubrir» baseline stay.
    struct Edited: Equatable, Sendable {
        let handle: String
        let expiresAt: String?
        /// In the solve's order (A10), so cards never move after a save.
        let services: [PlannedService]
        let waivers: [MonthWaiver]
        let revision: Int
        let checked: Bool
    }

    /// A save whose answer never came (D6): the same body is the only way to settle it, so it is
    /// kept, «Crear» waits for it, and «Editar» is hidden until it settles.
    struct UnsettledEdit: Equatable, Sendable {
        let handle: String
        let service: String
        let body: Data
    }

    struct Create: Equatable, Sendable {
        let handle: String
        let total: Int
        /// Sent on every call of this create (D5); empty for a version with none.
        var waivers: [MonthWaiver] = []
        var rows: [AppliedService] = []
        var inFlight = false
        /// Calls in a row without the admin (D5: at most 3, then «Continuar»).
        var automatic = 0
        var end: CreateEnd?

        var createdCount: Int { rows.filter { $0.status == "created" || $0.status == "already" }.count }
    }

    var form: MonthPlanForm
    /// The solve counter: only the newest answer lands.
    private(set) var solveNumber = 0
    private(set) var solving = false
    /// When the solve on its way started, for the seconds it shows; nil once it lands.
    private(set) var solveStarted: Date?
    private(set) var plan: MonthPlanAnswer?
    private(set) var problem: SolveProblem?
    private(set) var create: Create?
    private(set) var edited: Edited?
    private(set) var unsettledEdit: UnsettledEdit?
    /// «Confirmar cambio» is on its way.
    private(set) var confirmingEdit = false
    /// The version is over (edited elsewhere, started, expired, at its limit): only a new solve.
    private(set) var ended: String?
    /// Why «Confirmar cambio» did not save, under the cards.
    private(set) var editLine: String?

    static let maxAutomatic = 3

    init(current: String) {
        form = MonthPlanForm(current: current)
    }

    /// Kept while an answer may still change the drafts: the proposal to send again.
    var pending: String? {
        guard let create else { return nil }
        switch create.end {
        case nil, .again, .waiversChanged: return create.handle
        case .done, .regenerate: return nil
        }
    }

    /// The form and a new solve wait only for a call on its way. After a create that may continue,
    /// starting over is still safe: a new solve plans around whatever the earlier calls created,
    /// and a late create of the old proposal makes the new one refuse before writing (phase 3).
    var canEdit: Bool { !solving && create?.inFlight != true && !confirmingEdit }

    // The version on screen (A-M2)

    /// The proposal the cards are: the edited version's, else the solve's stored one.
    var proposalHandle: String? {
        guard let plan, plan.outcome == "stored" else { return nil }
        return edited?.handle ?? plan.proposal
    }

    /// The cards: the edited version's services, else the solve's.
    var services: [PlannedService] { edited?.services ?? plan?.services ?? [] }

    /// The services «Crear N borradores» creates.
    var creatable: [PlannedService] { services.filter(\.planned) }

    /// The handle «Crear» sends, only when there is something to create.
    var currentHandle: String? { creatable.isEmpty ? nil : proposalHandle }

    var waivers: [MonthWaiver] { edited?.waivers ?? [] }

    /// «Sin cubrir» of a card: the solve's, or for an edited version, the solve's baseline moved by
    /// the edits (D6). Never from the previous card.
    func unfilled(in service: PlannedService) -> [String] {
        guard let plan else { return [] }
        guard edited != nil, let id = service.draftId,
              let solved = plan.services.first(where: { $0.draftId == id }) else { return plan.unfilled(in: service) }
        return PlannedRoles.openSeats(solve: solved, solveUnfilled: plan.unfilled(in: solved), now: service)
    }

    /// «Editar» on the cards: a stored version, no create started (a stopped one keeps the handle it
    /// sent), no unsettled save (a check over it would answer «superseded»), nothing on its way.
    var canEditProposal: Bool {
        !solving && create == nil && unsettledEdit == nil && !confirmingEdit && ended == nil && currentHandle != nil
    }

    func canEdit(_ service: PlannedService) -> Bool { canEditProposal && service.planned && service.draftId != nil }

    /// The create confirmation: the count, and every forced seat the version carries (D6).
    var createConfirmation: String {
        let base = MonthPlanCopy.confirm(creatable.count)
        guard !waivers.isEmpty else { return base }
        return ([base, "", ProposalEditCopy.createForced] + waivers.map(\.line)).joined(separator: "\n")
    }

    // The solve

    /// Starts a solve; nil when one may not start (one on its way, or a create still owed).
    mutating func beginSolve(now: Date = Date()) -> (ticket: Int, request: MonthPlanRequest)? {
        guard canEdit else { return nil }
        solveNumber += 1
        solving = true
        solveStarted = now
        problem = nil
        return (solveNumber, form.request)
    }

    mutating func solveLanded(_ outcome: MonthSolveOutcome, ticket: Int) {
        guard ticket == solveNumber else { return }
        solving = false
        solveStarted = nil
        switch outcome {
        case .plan(let answer):
            plan = answer
            create = nil
            problem = nil
            dropEdited()
        case .refused(let r):
            switch r.code {
            case "solve_refused": problem = SolveProblem(line: MonthPlanCopy.solveRefused, reasons: r.reasons ?? [], retry: true)
            case "solve_failed": problem = SolveProblem(line: MonthPlanCopy.solveFailed, reasons: r.reasons ?? [], retry: r.retry == true)
            default: problem = SolveProblem(line: MonthPlanCopy.solve(r), retry: r.retry == true)
            }
        case .invalid:
            problem = SolveProblem(line: MonthPlanCopy.solveInvalid, retry: false)
        case .forbidden:
            problem = SolveProblem(line: MonthPlanCopy.forbidden, retry: false)
        case .failed:
            problem = SolveProblem(line: MonthPlanCopy.solveNetwork, retry: true)
        }
        // A failed «Generar de nuevo» after a create keeps that create on screen: its rows, its
        // «Continuar» and the proposal a safe repeat needs (review 2026-12-04). Only a new plan
        // replaces them.
        if case .plan = outcome {} else if create == nil {
            plan = nil
            // A8: with no plan left, the edited version goes too (the server copy expires unused).
            dropEdited()
        }
    }

    /// A new solve, «Cambiar fechas» or «Listo»: the edited version and an unsettled save go with
    /// the plan (D6: the two ways out of an unsettled save).
    private mutating func dropEdited() {
        edited = nil
        unsettledEdit = nil
        confirmingEdit = false
        ended = nil
        editLine = nil
    }

    /// «Cambiar fechas»: back to the form with the same choices.
    mutating func backToForm() {
        guard canEdit else { return }
        plan = nil
        problem = nil
        create = nil
        dropEdited()
    }

    // The edits (A-M2 D6)

    /// A save landed. Applied only when it was sent for the version on screen, so a late answer never
    /// grafts an old lineage onto a newer solve's cards. True when it landed.
    @discardableResult
    mutating func proposalEdited(_ answer: ProposalEdited, sentFor handle: String) -> Bool {
        guard let plan, create == nil, ended == nil, handle == proposalHandle else { return false }
        let order = Dictionary(plan.services.enumerated().compactMap { i, s in s.draftId.map { ($0, i) } }, uniquingKeysWith: { a, _ in a })
        let services = answer.services.enumerated().sorted { a, b in
            let x = a.element.draftId.flatMap { order[$0] } ?? Int.max
            let y = b.element.draftId.flatMap { order[$0] } ?? Int.max
            return x == y ? a.offset < b.offset : x < y
        }.map(\.element)
        edited = Edited(
            handle: answer.proposal, expiresAt: answer.expiresAt, services: services,
            waivers: answer.waivers, revision: answer.revision, checked: answer.checked
        )
        if unsettledEdit?.handle == handle { unsettledEdit = nil }
        editLine = nil
        return true
    }

    /// The sheet closed over a save whose answer never came: the body stays for «Confirmar cambio».
    mutating func keepUnsettled(handle: String, service: String, body: Data) {
        guard plan != nil, create == nil, ended == nil, handle == proposalHandle else { return }
        unsettledEdit = UnsettledEdit(handle: handle, service: service, body: body)
        editLine = nil
    }

    /// A check or a save said the version is over: the line, and only «Generar de nuevo» after it.
    mutating func editEnded(_ line: String, handle: String) {
        guard plan != nil, create == nil, handle == proposalHandle else { return }
        ended = line
        unsettledEdit = nil
    }

    /// «Confirmar cambio»: the unsettled body again, never another.
    mutating func beginConfirmEdit() -> UnsettledEdit? {
        guard !solving, !confirmingEdit, create == nil, let kept = unsettledEdit, kept.handle == proposalHandle else { return nil }
        confirmingEdit = true
        editLine = nil
        return kept
    }

    mutating func confirmEditLanded(_ outcome: MonthProposalSaveOutcome, for sent: UnsettledEdit) {
        guard confirmingEdit else { return }
        confirmingEdit = false
        guard unsettledEdit == sent else { return }
        switch outcome {
        case .saved(let answer):
            if !proposalEdited(answer, sentFor: sent.handle) { unsettledEdit = nil }
        case .unknown, .retry:
            break
        case .gone(let line):
            unsettledEdit = nil
            ended = line
        case .recheck, .refused:
            // The first attempt may still have landed (a resend can be refused before the editor
            // finds it), so «Crear» on this base is never offered again: only a new solve (A11).
            unsettledEdit = nil
            ended = ProposalEditCopy.unsettledRefused
        case .forbidden:
            unsettledEdit = nil
            editLine = MonthPlanCopy.forbidden
        }
    }

    // The create

    /// Starts the create of the plan on screen; nil when there is nothing to create.
    mutating func beginCreate() -> String? {
        guard !solving, create == nil, unsettledEdit == nil, !confirmingEdit, ended == nil, let handle = currentHandle else { return nil }
        create = Create(handle: handle, total: creatable.count, waivers: waivers, inFlight: true, automatic: 1)
        return handle
    }

    /// «Continuar»: the same proposal again, by the admin's tap.
    mutating func continueCreate() -> String? {
        // Never during a re-solve: its plan would replace a create on its way (review round 3).
        guard !solving, var c = create, !c.inFlight, case .again = c.end else { return nil }
        c.inFlight = true
        c.automatic = 1
        c.end = nil
        create = c
        return c.handle
    }

    /// Settles one answer. Returns the proposal to send again at once (the automatic continue), or nil.
    mutating func createLanded(_ outcome: MonthApplyOutcome) -> String? {
        guard var c = create, c.inFlight else { return nil }
        c.inFlight = false
        switch outcome {
        case .answer(let a):
            c.rows = a.services
            if a.complete {
                c.end = .done
            } else if a.next == "apply_schedule", a.retry == true {
                if c.automatic < Self.maxAutomatic {
                    c.automatic += 1
                    c.inFlight = true
                    create = c
                    return c.handle
                }
                c.end = .again(MonthPlanCopy.continueNeeded)
            } else {
                c.end = .regenerate(MonthPlanCopy.partial)
            }
        case .refused(let r):
            if r.code == "invalid_request", r.detail == "waivers", let expected = r.expectedWaivers, !expected.isEmpty {
                // A rename since the save (D5): never `.regenerate`; the admin reads the new list.
                c.end = .waiversChanged(expected)
                create = c
                return nil
            }
            switch r.code {
            case "record_unknown", "read_failed", "outcome_unknown":
                c.end = .again(MonthPlanCopy.apply(r))
            case "integrity_conflict" where r.detail == "sources":
                c.end = .again(MonthPlanCopy.apply(r))
            default:
                c.end = .regenerate(MonthPlanCopy.apply(r))
            }
        case .invalid, .forbidden:
            c.end = .regenerate(outcome == .forbidden ? MonthPlanCopy.forbidden : MonthPlanCopy.createFailed)
        case .unknown:
            c.end = .again(MonthPlanCopy.unknown)
        }
        create = c
        return nil
    }

    /// «Crear de todos modos» after `.waiversChanged`: the same proposal with the server's list.
    mutating func acceptWaivers() -> String? {
        guard !solving, var c = create, !c.inFlight, case .waiversChanged(let list) = c.end else { return nil }
        c.waivers = list
        c.inFlight = true
        c.automatic = 1
        c.end = nil
        create = c
        return c.handle
    }

    /// «Generar de nuevo»: the same form, a new solve (also the way out of a create that kept failing).
    /// The earlier plan and create stay until the new plan lands (`solveLanded`).
    mutating func regenerate() -> (ticket: Int, request: MonthPlanRequest)? {
        guard canEdit else { return nil }
        return beginSolve()
    }

    /// After «Listo», a new month can start: the form for the next plan.
    mutating func finish() {
        guard let c = create, c.end == .done else { return }
        create = nil
        plan = nil
        problem = nil
        dropEdited()
    }
}
