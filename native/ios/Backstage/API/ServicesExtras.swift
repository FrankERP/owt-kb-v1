import Foundation

// The rest of the web's admin «Servicios» on the iPhone (ADR-0091 N-SV1; spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md`):
//
//  - «Copiar la banda»: the read (`GET /api/app/v1/admin/band-copy/{roleId}`, D2), the write body and its
//    answers (`POST …/admin/band-copy`, D3/D4), and `BandCopyState`, the one place that decides what a
//    row may do and what an answer does to the sheet (D5, D7, A3, A4). Its rules: one write at a time;
//    nothing is ever re-sent by itself; a lost answer is settled by ONE read (the copy landed when, in
//    that same read, the target's `lineup` equals the source's); a pair the server called `stuck` or
//    `blocked` is not offered again until a read shows new revisions.
//  - «Datos de servicios»: the read (`GET …/admin/service-integrity`, D9) and its five states (D11, A5).
//
// No member id ever reaches the phone here: seats carry names and states, `lineup` is a digest.

// MARK: «Copiar la banda» — the wire

struct BandSeat: Decodable, Equatable, Sendable {
    enum State: String, Decodable, Sendable { case empty, person, missing }
    let instrument: String
    let state: State
    let name: String?
}

struct BandSide: Decodable, Equatable, Sendable, Identifiable {
    let id: String
    let rev: String
    let kind: AppService.Kind
    /// `YYYY-MM-DD`.
    let date: String
    let time: String?
    let title: String
    let published: Bool
    let past: Bool
    let band: [BandSeat]
    let people: Int
    let missing: Int
    let lineup: String

    /// «Bajo: Luis · Batería: Anel», or «Sin banda».
    var bandLine: String {
        let parts = band.compactMap { seat -> String? in
            switch seat.state {
            case .person: return "\(seat.instrument): \(seat.name ?? "")"
            case .missing: return "\(seat.instrument): \(BandCopyCopy.missingPerson.lowercased())"
            case .empty: return nil
            }
        }
        return parts.isEmpty ? BandCopyCopy.noBand : parts.joined(separator: " · ")
    }
}

struct BandCopyRead: Decodable, Equatable, Sendable {
    let here: BandSide
    let others: [BandSide]
}

/// `POST …/admin/band-copy`: exactly the web route's body (D3).
struct BandCopyBody: Encodable, Equatable, Sendable {
    struct Side: Encodable, Equatable, Sendable {
        let id: String
        let rev: String
    }
    let source: Side
    let target: Side
}

enum BandCopyReadOutcome: Equatable, Sendable {
    case loaded(BandCopyRead)
    /// 404: past, deleted, or not a service (A4).
    case notFound
    /// 409 `ambiguous`: a weekend day with two services of one type (A4).
    case ambiguous
    case forbidden
    /// 503, offline, or an answer the app cannot read.
    case failed

    static func from(status: Int, data: Data) -> BandCopyReadOutcome {
        switch status {
        case 200:
            guard let read = try? JSONDecoder().decode(BandCopyRead.self, from: data) else { return .failed }
            return .loaded(read)
        case 403: return .forbidden
        case 404: return .notFound
        case 409: return errorCode(data) == "ambiguous" ? .ambiguous : .failed
        default: return .failed
        }
    }
}

enum BandCopyOutcome: Equatable, Sendable {
    case copied(Int)
    /// Someone changed one of the two services (or a legacy lock was repaired): read again.
    case changed
    /// `bootstrap_outcome_unknown`: that service needs a person's look first.
    case stuck
    /// The copy would put someone in two seats at once: the server's sentences.
    case clash([String])
    /// The source has someone who no longer exists.
    case dangling(Int)
    /// Any other refusal of that pair (a raw draft overlay, broken seats, …).
    case blocked
    case invalid
    case notFound
    case forbidden
    /// The guard's own 503: nothing was written.
    case unavailable
    /// No answer, a 5xx, or an answer the app cannot read: the copy may or may not have landed (D7).
    case unknown

    static func from(status: Int, data: Data) -> BandCopyOutcome {
        let code = errorCode(data)
        switch (status, code) {
        case (200, _):
            struct Copied: Decodable { let status: String; let copied: Int }
            guard let answer = try? JSONDecoder().decode(Copied.self, from: data), answer.status == "copied" else { return .unknown }
            return .copied(answer.copied)
        case (409, "changed"): return .changed
        case (409, "stuck"): return .stuck
        case (409, "clash"):
            struct Clash: Decodable { let sentences: [String] }
            return .clash((try? JSONDecoder().decode(Clash.self, from: data))?.sentences ?? [])
        case (409, "dangling"):
            struct Dangling: Decodable { let count: Int }
            return .dangling((try? JSONDecoder().decode(Dangling.self, from: data))?.count ?? 1)
        case (409, "blocked"): return .blocked
        case (400, "invalid"): return .invalid
        case (404, "not_found"): return .notFound
        case (403, _): return .forbidden
        case (503, "temporarily_unavailable"): return .unavailable
        default: return .unknown
        }
    }
}

private func errorCode(_ data: Data) -> String? {
    struct Code: Decodable { let error: String }
    return (try? JSONDecoder().decode(Code.self, from: data))?.error
}

// MARK: «Copiar la banda» — the words

enum BandCopyCopy {
    static let title = "Copiar la banda"
    static let entrySubtitle = "Llevarla a otro día o traerla de otro"
    static let lede = "Copia quién toca cada instrumento; el otro día pierde la banda que tenía."
    static let take = "Llevar a otro día"
    static let bring = "Traer de otro día"
    static let noBand = "Sin banda"
    static let unassigned = "Sin asignar"
    static let missingPerson = "Persona que ya no existe"
    static let draft = "Borrador"
    static let nothingToCopy = "Sin banda para copiar"
    static let sameBand = "Ya tiene esta banda"
    static let pastDay = "Ya pasó"
    static let missingHere = "Tiene a alguien que ya no existe: arréglalo en «Editar equipo»"
    static let missingPast = "Tiene a alguien que ya no existe: arréglalo en la web"
    static let hereEmpty = "Este servicio no tiene banda para copiar."
    static let hereMissing = "Este servicio tiene a alguien que ya no existe: arréglalo primero en «Editar equipo»."
    static let blockedRow = "No se pudo copiar aquí; revisa «Datos de servicios»"
    static let noneTake = "No hay otros servicios de aquí a 95 días."
    static let noneBring = "No hay otros servicios en estas fechas."
    static let copied = "Banda copiada"
    static let changed = "Uno de los dos servicios cambió. Ya traje la versión nueva."
    static let clashFix = "Arréglalo en «Editar equipo» de ese día y vuelve a intentar."
    static let stuck = "Ese servicio necesita una revisión antes de cambiarlo. Pídele a Frank que lo revise."
    static let blocked = "No se pudo copiar a ese día. Revisa «Datos de servicios»."
    static let failedDay = "No se pudo copiar a ese día."
    static let forbidden = "Copiar la banda es para los admins."
    static let unavailable = "No se pudo copiar ahora. Inténtalo en un momento."
    static let unconfirmed = "No se pudo confirmar. Revisa e inténtalo de nuevo."
    static let offline = "Sin conexión. Revisa en un momento."
    static let notFound = "Este servicio ya no está disponible para copiar."
    static let ambiguous = "Ese día tiene dos servicios iguales; revisa «Datos de servicios»."
    static let loadFailed = "No se pudo cargar."
    static let retry = "Intentar de nuevo"
    static let confirm = "Copiar"
    static let notifies = "Se avisa a quienes entran o salen."

    static func confirmTitle(from source: BandSide, to target: BandSide) -> String {
        "Copiar la banda del \(source.title) al \(target.title)"
    }

    static func loses(_ target: BandSide) -> String {
        "\(target.title.capitalizedFirstLetter) pierde su banda: \(target.bandLine)."
    }
}

extension String {
    /// «domingo 13 dic» → «Domingo 13 dic».
    var capitalizedFirstLetter: String { prefix(1).uppercased() + dropFirst() }
}

// MARK: «Copiar la banda» — the state

struct BandCopyState: Equatable {
    enum Direction: String, CaseIterable, Hashable { case take, bring }

    enum Problem: Equatable {
        case notFound, ambiguous, forbidden, failed
    }

    enum Tone: Equatable { case info, warning, danger }

    struct Message: Equatable {
        let text: String
        let tone: Tone
    }

    /// The pair a confirmation shows, from ONE read (its revisions are what the write asserts).
    struct Pair: Equatable, Identifiable {
        let source: BandSide
        let target: BandSide
        var id: String { "\(source.id)|\(source.rev)|\(target.id)|\(target.rev)" }
    }

    let roleId: String
    var direction: Direction = .take
    var read: BandCopyRead?
    /// The first read's failure (A4); a later failed read keeps the list and says so in `message`.
    var problem: Problem?
    var loading = false
    var sending: Pair?
    var message: Message?
    /// After an unknown outcome whose settling read failed: nothing is choosable until a read lands.
    var unsettled = false
    /// Pairs (by id + revision) the server refused as `stuck` or `blocked`: not offered again until new revs.
    /// Seeded from and given back to `AppModel.bandCopyRefused`, so closing the sheet does not forget them (A3).
    var refused: Set<String> = []

    init(roleId: String) { self.roleId = roleId }

    /// A copy on its way, or a read that will replace the revisions a tap would send: the sheet is locked
    /// (no row, no direction, no close; D7).
    /// A copy known stored: the sheet stays locked until it closes (the toast and the lists read first).
    var closing = false

    var busy: Bool { sending != nil || loading || closing }

    /// `clearing`: a read the admin asked for (a pull, «Intentar de nuevo») drops the old message; the read
    /// after an answer keeps the message that answer set.
    mutating func beginRead(clearing: Bool = false) {
        loading = true
        if clearing { message = nil }
    }

    /// A confirmed tap: the one write in flight. The old message goes.
    mutating func begin(_ pair: Pair) {
        sending = pair
        message = nil
    }

    /// The rows the chosen direction lists (D1): «Llevar» only today or later; «Traer» everything read.
    func rows(_ read: BandCopyRead) -> [BandSide] {
        direction == .take ? read.others.filter { !$0.past } : read.others
    }

    /// One message at the top when «here» itself cannot take part in this direction (D5).
    func hereProblem(_ read: BandCopyRead) -> String? {
        guard direction == .take else { return nil }
        if read.here.missing > 0 { return BandCopyCopy.hereMissing }
        if read.here.people == 0 { return BandCopyCopy.hereEmpty }
        return nil
    }

    func pair(for row: BandSide, in read: BandCopyRead) -> Pair {
        direction == .take ? Pair(source: read.here, target: row) : Pair(source: row, target: read.here)
    }

    /// Why a row cannot be chosen, or nil when it can (D5, A3).
    func reason(for row: BandSide, in read: BandCopyRead) -> String? {
        let p = pair(for: row, in: read)
        if direction == .take, hereProblem(read) != nil { return nil } // said once, at the top
        if p.source.people == 0 { return BandCopyCopy.nothingToCopy }
        if p.source.missing > 0 { return p.source.past ? BandCopyCopy.missingPast : BandCopyCopy.missingHere }
        if p.target.past { return BandCopyCopy.pastDay }
        if p.source.lineup == p.target.lineup { return BandCopyCopy.sameBand }
        if refused.contains(p.id) { return BandCopyCopy.blockedRow }
        return nil
    }

    func choosable(_ row: BandSide, in read: BandCopyRead) -> Bool {
        !busy && !unsettled && hereProblem(read) == nil && reason(for: row, in: read) == nil
    }

    // MARK: Reads

    mutating func readLanded(_ outcome: BandCopyReadOutcome) {
        loading = false
        switch outcome {
        case .loaded(let fresh):
            read = fresh
            problem = nil
            unsettled = false
        case .notFound:
            if read == nil { problem = .notFound } else { read = nil; problem = .notFound }
        case .ambiguous:
            read = nil
            problem = .ambiguous
        case .forbidden:
            if read == nil { problem = .forbidden } else { message = Message(text: BandCopyCopy.forbidden, tone: .danger) }
        case .failed:
            if read == nil { problem = .failed } else { message = Message(text: BandCopyCopy.loadFailed, tone: .warning) }
        }
    }

    // MARK: The write

    /// What the sheet does after an answer: close, read again, or settle an unknown outcome.
    enum Next: Equatable {
        case close(copied: Int)
        case reread
        case settle
        case stay
    }

    mutating func answer(_ outcome: BandCopyOutcome, for pair: Pair) -> Next {
        sending = nil
        switch outcome {
        case .copied(let n):
            closing = true
            return .close(copied: n)
        case .changed:
            message = Message(text: BandCopyCopy.changed, tone: .info)
            return .reread
        case .clash(let sentences):
            message = Message(text: (sentences + [BandCopyCopy.clashFix]).joined(separator: " "), tone: .warning)
            return .stay
        case .dangling:
            message = Message(text: pair.source.past ? BandCopyCopy.missingPast : BandCopyCopy.missingHere, tone: .warning)
            return .reread
        case .stuck:
            refused.insert(pair.id)
            message = Message(text: BandCopyCopy.stuck, tone: .danger)
            return .reread
        case .blocked:
            refused.insert(pair.id)
            message = Message(text: BandCopyCopy.blocked, tone: .warning)
            return .reread
        case .invalid, .notFound:
            message = Message(text: BandCopyCopy.failedDay, tone: .warning)
            return .reread
        case .forbidden:
            message = Message(text: BandCopyCopy.forbidden, tone: .danger)
            return .stay
        case .unavailable:
            message = Message(text: BandCopyCopy.unavailable, tone: .warning)
            return .stay
        case .unknown:
            return .settle
        }
    }

    /// D7: the ONE read after an unknown outcome. Landed ⇔ in this same read the target's lineup equals
    /// the source's. Returns true when the copy landed.
    mutating func settle(_ outcome: BandCopyReadOutcome, for pair: Pair) -> Bool {
        loading = false
        guard case .loaded(let fresh) = outcome else {
            unsettled = true
            message = Message(text: BandCopyCopy.offline, tone: .warning)
            return false
        }
        read = fresh
        problem = nil
        unsettled = false
        let all = [fresh.here] + fresh.others
        if let source = all.first(where: { $0.id == pair.source.id }),
           let target = all.first(where: { $0.id == pair.target.id }),
           source.lineup == target.lineup {
            closing = true
            return true
        }
        message = Message(text: BandCopyCopy.unconfirmed, tone: .warning)
        return false
    }
}

/// The list's weeks (D5): Monday to Sunday, so a Saturday and its Sunday share one header.
enum BandCopyWeeks {
    struct Week: Identifiable, Equatable {
        /// The week's Monday, `YYYY-MM-DD`.
        let id: String
        let label: String
        let rows: [BandSide]
    }

    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    /// The Monday on or before `iso` (nil when `iso` is not a date).
    static func monday(_ iso: String) -> String? {
        guard let date = ServiceDay.parse(iso) else { return nil }
        let weekday = calendar.component(.weekday, from: date) // 1 = Sunday
        let back = (weekday + 5) % 7
        guard let start = calendar.date(byAdding: .day, value: -back, to: date) else { return nil }
        let c = calendar.dateComponents([.year, .month, .day], from: start)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// Rows in their order, cut at each new week: «Semana del 7 dic».
    static func group(_ rows: [BandSide]) -> [Week] {
        var weeks: [Week] = []
        var current: (id: String, rows: [BandSide])?
        for row in rows {
            let id = monday(row.date) ?? row.date
            if current?.id == id {
                current?.rows.append(row)
            } else {
                if let done = current { weeks.append(week(done.id, done.rows)) }
                current = (id, [row])
            }
        }
        if let done = current { weeks.append(week(done.id, done.rows)) }
        return weeks
    }

    private static func week(_ id: String, _ rows: [BandSide]) -> Week {
        let leaf = ServiceDay.leaf(id)
        return Week(id: id, label: "Semana del \(leaf.day) \(leaf.month)", rows: rows)
    }
}

// MARK: «Datos de servicios»

struct IntegrityEntry: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    let kind: String
    let reasons: [String]
    let action: String
    let blocking: Bool
    let ids: [String]
    /// A dangling assignment: how many references point at nobody (their ids never cross).
    let brokenRefs: Int?
    var id: String { key }
}

struct IntegrityService: Decodable, Equatable, Sendable, Identifiable {
    struct Service: Decodable, Equatable, Sendable {
        let id: String
        let date: String
        let title: String
    }
    let service: Service
    let entries: [IntegrityEntry]
    var id: String { service.id }
}

struct IntegrityAnswer: Decodable, Equatable, Sendable {
    let clean: Bool
    let incomplete: Bool
    let summary: String
    let general: [IntegrityEntry]
    let inServices: [IntegrityService]

    var total: Int { general.count + inServices.reduce(0) { $0 + $1.entries.count } }
}

enum IntegrityLoad: Equatable, Sendable {
    case loaded(IntegrityAnswer)
    case forbidden
    /// A5: 503, offline, or unreadable — never «Todo en orden».
    case failed

    static func from(status: Int, data: Data) -> IntegrityLoad {
        switch status {
        case 200:
            guard let answer = try? JSONDecoder().decode(IntegrityAnswer.self, from: data) else { return .failed }
            return .loaded(answer)
        case 403: return .forbidden
        default: return .failed
        }
    }
}

extension IntegrityService.Service {
    /// The date leaf's colour: the answer carries no service type, so the weekday decides (Saturday,
    /// Sunday, anything else a special).
    var kind: AppService.Kind {
        switch ServiceDay.weekday(date) {
        case "domingo": return .sunday
        case "sábado": return .saturday
        default: return .special
        }
    }
}

enum IntegrityCopy {
    static let title = "Datos de servicios"
    static let checking = "Revisando…"
    static let failed = "No se pudo revisar"
    static let incompleteNote = "El inventario de integridad está incompleto: esta lista puede tener menos problemas de los que existen."
    static let inServices = "En un servicio"
    static let general = "Generales"
    static let copyIds = "Copiar ids"
    static let copied = "Ids copiados"
    static let retry = "Intentar de nuevo"
    static let forbidden = "Esto es para los admins."
    static let readOnly = "Solo se muestra: aquí no se cambia nada."

    /// D11's subtitle: the server's summary, or the failed state.
    static func subtitle(_ load: IntegrityLoad?) -> String {
        switch load {
        case .none: return checking
        case .loaded(let answer): return answer.summary
        case .failed, .forbidden: return failed
        }
    }

    static func brokenRefs(_ n: Int) -> String {
        n == 1 ? "1 referencia a alguien que ya no existe" : "\(n) referencias a personas que ya no existen"
    }
}

// MARK: The client

extension APIClient {
    func bandCopyRead(roleId: String) async throws -> BandCopyReadOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/band-copy/\(Self.segment(roleId))", method: "GET", body: nil)
        } catch APIError.session(.network) {
            return .failed
        }
        return BandCopyReadOutcome.from(status: status, data: data)
    }

    /// One copy. Never retried by itself: a lost answer is `.unknown`, and only a read settles it (D7).
    /// 75 s, the app's other writer calls' value, above the door's `maxDuration = 60`.
    func bandCopy(_ body: BandCopyBody) async throws -> BandCopyOutcome {
        guard let encoded = try? JSONEncoder().encode(body) else { return .invalid }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/band-copy", method: "POST", body: encoded, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return BandCopyOutcome.from(status: status, data: data)
    }

    func serviceIntegrity() async throws -> IntegrityLoad {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/service-integrity", method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return IntegrityLoad.from(status: status, data: data)
    }
}
