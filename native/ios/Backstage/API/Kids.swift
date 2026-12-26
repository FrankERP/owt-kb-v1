import Foundation

// Oasis Kids on the iPhone (ADR-0091 K; spec `docs/superpowers/specs/2026-12-10-native-kids-design.md`):
// K1, the volunteer's next published Sundays (`GET /api/app/v1/kids`), and K2, «Planear Kids» for a Kids manager
// (`GET …/kids/planner`, `POST …/kids/generate`, `PUT …/kids/sundays/{date}`, `POST …/kids/pairs`,
// `PATCH …/kids/pairs/{id}`, `POST …/kids/people/{token}/availability`). Pair ids cross; people cross as `app-kids`
// tokens, never ids. The planner's view below is a Swift twin of the web's `buildPlannerView` + `kidsPlannerLabels`,
// pinned by `native/contract/kids-planner-cases.json`; the server never trusts it (`saveKidsSunday` re-checks every
// rule that matters), so a twin that drifts shows a wrong label, never a bad write. Held in memory only.

// MARK: Seats

/// A Kids seat (`KIDS_SEATS`): «Enseñanza» and the three rooms. A room is a seat too.
enum KidsSeat: String, Codable, CaseIterable, Hashable, Sendable {
    case ensenanza, chiquitos, medianos, grandes

    static let rooms: [KidsSeat] = [.chiquitos, .medianos, .grandes]

    /// `KIDS_SEAT_LABELS`.
    var label: String {
        switch self {
        case .ensenanza: "Enseñanza"
        case .chiquitos: "RG Chiquitos"
        case .medianos: "RG Medianos"
        case .grandes: "RG Grandes"
        }
    }
}

/// One Sunday's seats: seat → pair id; a missing key is an empty seat (`KidsAssignment.seats`).
typealias KidsSeats = [String: String]

// MARK: The wire, K1 (D1)

struct KidsMemberSeat: Decodable, Equatable, Sendable, Identifiable {
    let seat: String
    let label: String
    /// The pair's name, or nil for «Sin asignar».
    let pair: String?
    let mine: Bool

    var id: String { seat }
}

struct KidsMemberSunday: Decodable, Equatable, Sendable, Identifiable {
    let date: String
    /// The viewer's seats that Sunday, as labels («RG Medianos»).
    let mine: [String]
    let seats: [KidsMemberSeat]

    var id: String { date }
}

struct KidsMemberBody: Decodable, Equatable, Sendable {
    let today: String
    let canPlan: Bool
    let sundays: [KidsMemberSunday]
}

// MARK: The wire, K2 (D2, D3)

/// A saved Sunday's state: what the stale check compares (D4a).
struct KidsSavedState: Codable, Equatable, Sendable {
    var seats: KidsSeats
    var published: Bool
}

struct KidsSavedSunday: Decodable, Equatable, Sendable {
    let date: String
    let published: Bool
    let seats: KidsSeats

    var state: KidsSavedState { KidsSavedState(seats: seats, published: published) }
}

struct KidsAssignment: Codable, Equatable, Sendable {
    let date: String
    let seats: KidsSeats
}

/// A pair as the planner reads it: one slot per stored member, a token or nil (left Kids, A8); `order` is the
/// pair's rank in the web's `localeCompare` order of ids, the twin's tie-break.
struct KidsWirePair: Decodable, Equatable, Sendable, Identifiable {
    let id: String
    let name: String
    /// Nil only for a stored pair with no valid room (the server sends `null`); such a pair is in no pool.
    let room: KidsSeat?
    let active: Bool
    let order: Int
    let members: [String?]

    /// The twin's member keys: the token, or `null:<pairId>` for a member who left Kids (A8).
    var memberKeys: [String] { members.map { $0 ?? "null:\(id)" } }
}

struct KidsPerson: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let name: String
    /// Every day this person marked as away (`unavailableDates`); never the note.
    let away: [String]

    var id: String { token }
}

struct KidsPlannerBody: Decodable, Equatable, Sendable {
    let month: String
    let today: String
    let sundays: [String]
    let saved: [KidsSavedSunday]
    let history: [KidsAssignment]
    let pairs: [KidsWirePair]
    let people: [KidsPerson]

    func pair(_ id: String) -> KidsWirePair? { pairs.first { $0.id == id } }
    func person(_ token: String) -> KidsPerson? { people.first { $0.token == token } }
}

struct KidsWarning: Decodable, Equatable, Sendable {
    let date: String
    let seat: KidsSeat
    let pairId: String
    /// The member serving worship that day, or nil when they left Kids (A8: the pair's «—» slot).
    let member: String?

    /// The twin's member key (A8).
    var memberKey: String { member ?? "null:\(pairId)" }
}

struct KidsSlot: Codable, Equatable, Sendable, Hashable {
    let date: String
    let seat: KidsSeat
}

struct KidsProposal: Decodable, Equatable, Sendable {
    let proposal: [KidsAssignment]
    let warnings: [KidsWarning]
    let unfillable: [KidsSlot]
    let seed: Int
    let fingerprint: String?
    let exhausted: Bool
}

// MARK: What the phone sends (D3, D4)

struct KidsGenerateBody: Encodable, Equatable {
    let month: String
    let seed: Int
    let exclude: [String]
}

/// `PUT …/sundays/{date}`: the on-screen seats, an optional `published`, and what the phone saw (`seen`, null when no
/// saved Sunday): the door refuses with `changed` when the stored Sunday differs (D4a).
struct KidsSundayBody: Encodable, Equatable {
    let seats: KidsSeats
    var published: Bool?
    let seen: KidsSavedState?

    private enum CodingKeys: String, CodingKey { case seats, published, seen }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(seats, forKey: .seats)
        try c.encodeIfPresent(published, forKey: .published)
        // `null` is a statement («I saw no saved Sunday»), never an omission.
        try c.encode(seen, forKey: .seen)
    }
}

struct KidsPairCreateBody: Encodable, Equatable {
    let name: String
    let room: KidsSeat
    let members: [String]
}

/// Only the fields that changed (D4c).
struct KidsPairPatchBody: Encodable, Equatable {
    var name: String?
    var room: KidsSeat?
    var members: [String]?
    var active: Bool?

    var isEmpty: Bool { name == nil && room == nil && members == nil && active == nil }

    private enum CodingKeys: String, CodingKey { case name, room, members, active }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(room, forKey: .room)
        try c.encodeIfPresent(members, forKey: .members)
        try c.encodeIfPresent(active, forKey: .active)
    }
}

struct KidsAwayChange: Encodable, Equatable {
    let date: String
    let away: Bool
}

struct KidsAbsencesBody: Encodable, Equatable {
    let changes: [KidsAwayChange]
}

// MARK: Answers (D5)

/// A read: the body, the account no longer here (403, or a 404 from a closed door), or nothing usable.
enum KidsRead<Body: Decodable & Equatable & Sendable>: Equatable, Sendable {
    case loaded(Body)
    case noAccess
    case failed

    static func from(status: Int, data: Data) -> KidsRead<Body> {
        switch status {
        case 200:
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .failed }
            return .loaded(body)
        case 403, 404:
            return .noAccess
        default:
            return .failed
        }
    }
}

private struct KidsErrorBody: Decodable {
    let error: String?
    let message: String?
    let current: KidsSavedState?
}

/// A write, in the phone's terms. `Done` is what each door answers on success.
enum KidsWrite<Done: Equatable & Sendable>: Equatable, Sendable {
    case done(Done)
    /// 409 `changed` (D4a): the Sunday as stored now (nil = no saved Sunday); nothing was written.
    case changed(KidsSavedState?)
    /// 409 `busy` (D4d): two re-reads lost to another save.
    case busy(String)
    /// 400 / 404 / 409 `duplicate`: the door's or the writer's words; nothing was written.
    case refused(String)
    /// The guard's 403: this account no longer plans Kids.
    case noAccess
    /// 503 `temporarily_unavailable`: nothing ran.
    case notRun
    /// The answer was lost or the writer threw: it may have landed. Never repeated blindly.
    case unknown

    static func from(status: Int, data: Data, done: (Data) -> Done?) -> KidsWrite<Done> {
        if (200..<300).contains(status) {
            guard let value = done(data) else { return .unknown }
            return .done(value)
        }
        let body = try? JSONDecoder().decode(KidsErrorBody.self, from: data)
        let words = body?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch (status, body?.error ?? "") {
        case (409, "changed"): return .changed(body?.current)
        case (409, "busy"): return .busy(words.isEmpty ? KidsCopy.busy : words)
        case (409, _), (400, _): return .refused(words.isEmpty ? KidsCopy.notSaved : words)
        case (404, "gone"): return .refused(words.isEmpty ? KidsCopy.gone : words)
        case (403, _), (404, _): return .noAccess
        case (503, "unknown"): return .unknown
        case (503, _): return .notRun
        default: return .unknown
        }
    }
}

/// `{ ok, saved: { seats, published } }` (D4a).
private struct KidsSavedAnswer: Decodable { let ok: Bool; let saved: KidsSavedState }
private struct KidsCreatedAnswer: Decodable { let ok: Bool; let id: String }
private struct KidsOkAnswer: Decodable { let ok: Bool }
private struct KidsAwayAnswer: Decodable { let ok: Bool; let away: [String] }

enum KidsAnswers {
    static func sunday(status: Int, data: Data) -> KidsWrite<KidsSavedState> {
        KidsWrite.from(status: status, data: data) { data in
            guard let a = try? JSONDecoder().decode(KidsSavedAnswer.self, from: data), a.ok else { return nil }
            return a.saved
        }
    }

    static func created(status: Int, data: Data) -> KidsWrite<String> {
        KidsWrite.from(status: status, data: data) { data in
            guard let a = try? JSONDecoder().decode(KidsCreatedAnswer.self, from: data), a.ok else { return nil }
            return a.id
        }
    }

    static func edited(status: Int, data: Data) -> KidsWrite<Bool> {
        KidsWrite.from(status: status, data: data) { data in
            guard let a = try? JSONDecoder().decode(KidsOkAnswer.self, from: data), a.ok else { return nil }
            return true
        }
    }

    static func away(status: Int, data: Data) -> KidsWrite<[String]> {
        KidsWrite.from(status: status, data: data) { data in
            guard let a = try? JSONDecoder().decode(KidsAwayAnswer.self, from: data), a.ok else { return nil }
            return a.away
        }
    }
}

// MARK: The words

enum KidsCopy {
    static let title = "Oasis Kids"
    static let noSundays = "Aún no hay domingos publicados"
    static let failed = "No pudimos leer los domingos en este momento. Intenta de nuevo más tarde."
    static let unavailable = "Oasis Kids ya no está disponible para tu cuenta."
    static let monthFailed = "No se pudo cargar el mes."
    static let lostAccess = "Ya no tienes acceso a planear Kids."
    static let notSaved = "No se pudo guardar. Intenta de nuevo."
    static let gone = "Eso ya no existe. Vuelve a cargar el mes."
    static let busy = "Alguien más está guardando estos días. Intenta de nuevo."
    static let unknown = "No se pudo confirmar si se guardó."
    static let unknownCreate = "No se pudo confirmar si se creó la pareja. Revisa la lista antes de crearla otra vez."
    static let changed = "Este domingo cambió mientras lo editabas. Revisa y guarda otra vez."
    static let unsaved = "Cambios sin guardar"
    static let leave = "¿Salir sin guardar?"
    static let noMonthSundays = "Este mes no tiene domingos que planear."
    static let generatorMissed = "El generador no pudo llenar este lugar."
    static let outOfRotation = "Fuera de la rotación"
    static let exhausted = "No hay más opciones distintas por ahora. Mueve una pareja a mano, cambia disponibilidades o inténtalo otra vez."
    static let proposed = "Propuesta lista. Revísala y guarda los borradores."
    static let another = "Otra opción lista. Si no te convence, pide una más."
    static let explain = "«Generar mes» y «Otra opción» solo proponen: ambas reemplazan todo lo que ves en pantalla, incluidos los cambios que hayas hecho a mano, y nada se guarda hasta que guardas o publicas. Publicar un domingo también guarda sus parejas. «Generar mes» siempre da el reparto más justo; «Otra opción» acomoda distinto a las parejas que llevan un descanso parecido, y solo repite a la que sirvió el domingo pasado cuando no queda nadie más disponible en esa sala."
    static let publishFirst = "Asigna al menos una pareja antes de publicar"
    static let roomEmpty = "Esta sala no tiene parejas registradas."
    static let allPlaced = "Todas colocadas este mes."
    static let manySeats = "Tiene más de un domingo: cámbiala desde su domingo."
    static let noPeople = "Todavía no hay miembros de Oasis Kids. Asígnales el ministerio desde el panel de equipo antes de armar parejas."
    static let membersChange = "Si la pareja ya está en domingos publicados, se le avisa a quien entra y a quien sale."
    static let pairCreated = "Pareja creada."
    static let pairSaved = "Pareja guardada."
    static let pairRetired = "Pareja retirada."
    static let pairBack = "Pareja reactivada."

    static func retireNote(_ name: String) -> String {
        "\(name) saldrá de todas las rotaciones futuras. Su historial se conserva y puedes reactivarla después."
    }

    /// «Te toca — RG Medianos».
    static func turn(_ seats: [String]) -> String { "Te toca — \(joinNames(seats))" }

    /// «Domingo 14 de diciembre» (the web's `formatSunday`).
    static func sunday(_ iso: String) -> String { ServiceDay.longLabel(iso).capitalizedFirst }

    /// «Diciembre 2026».
    static func monthTitle(_ month: String) -> String { ServiceDay.monthHeader("\(month)-01") }

    /// A publish says it in its own sheet (`PublishedEnd`).
    static let takenBack = "Domingo vuelto a borrador."

    /// `published`: some of them were already published, so they are not drafts.
    static func saved(_ count: Int, published: Bool = false) -> String {
        "\(published ? "Cambios guardados" : "Borradores guardados") (\(count) domingo(s))."
    }

    // Since 2026-12-21 a Kids Sunday pushes (`app/utils/kidsSundayPush.ts`): publishing tells everyone on it,
    // changing a published one tells who enters and who leaves; an unpublish and a day already past tell nobody.

    static func askPublish(_ date: String, next: Bool) -> String { "¿\(next ? "Publicar" : "Despublicar") el \(ServiceDay.longLabel(date))?" }

    static func publishNotice(_ date: String, next: Bool, today: String) -> String {
        guard next else {
            return "Los voluntarios dejan de verlo y no se avisa a nadie. Si lo vuelves a publicar, se les avisa otra vez."
        }
        return date < today
            ? "Los voluntarios ya lo van a ver. Ese domingo ya pasó: no se avisa a nadie."
            : "Los voluntarios ya lo van a ver, y a quienes les toca les llega una notificación."
    }

    /// The web's words for a save that left Sundays behind.
    static func notSavedSundays(_ dates: [String]) -> String {
        "No se guardaron \(dates.count) domingo(s): \(dates.map(sunday).joined(separator: ", "))."
    }

    static func publishedWarning(_ count: Int) -> String {
        "\(count == 1 ? "1 domingo ya está publicado" : "\(count) domingos ya están publicados"): los voluntarios verán el cambio al momento, y a quien entra o sale le llega una notificación."
    }

    static func active(_ count: Int) -> String { "\(count) activa(s)" }

    static func upcomingAway(_ count: Int) -> String {
        count == 0 ? "Sin fechas próximas marcadas como no disponible." : "\(count) fecha(s) próxima(s) marcada(s) como no disponible."
    }

    static func awaySaved(_ name: String) -> String { "Disponibilidad de \(name) guardada." }
}

// MARK: The planner's view (the web's `buildPlannerView`, D6)

/// Why a pair cannot take a seat (`PairBlock`).
enum KidsBlock: Equatable, Sendable, Codable {
    case unavailable(memberNames: [String])
    case seated(KidsSeat)
    case wrongRoom(KidsSeat)
    case retired
    case awayAllMonth

    private enum CodingKeys: String, CodingKey { case kind, memberNames, seat, room }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "unavailable": self = .unavailable(memberNames: try c.decode([String].self, forKey: .memberNames))
        case "seated": self = .seated(try c.decode(KidsSeat.self, forKey: .seat))
        case "wrong-room": self = .wrongRoom(try c.decode(KidsSeat.self, forKey: .room))
        case "retired": self = .retired
        case "away-all-month": self = .awayAllMonth
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown block")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .unavailable(let names): try c.encode("unavailable", forKey: .kind); try c.encode(names, forKey: .memberNames)
        case .seated(let seat): try c.encode("seated", forKey: .kind); try c.encode(seat, forKey: .seat)
        case .wrongRoom(let room): try c.encode("wrong-room", forKey: .kind); try c.encode(room, forKey: .room)
        case .retired: try c.encode("retired", forKey: .kind)
        case .awayAllMonth: try c.encode("away-all-month", forKey: .kind)
        }
    }
}

/// A pair as the view takes it (`RotationPair & { active }`, plus the server's `order`).
struct KidsViewPair: Codable, Equatable, Sendable {
    let id: String
    let name: String
    let room: KidsSeat
    let memberIds: [String]
    let active: Bool
    let order: Int
}

struct KidsViewInput: Codable, Equatable, Sendable {
    let sundays: [String]
    let pairs: [KidsViewPair]
    let assignments: [KidsAssignment]
    let unavailable: [String: [String]]
    let memberNames: [String: String]
    let history: [KidsAssignment]
    var worshipAssignments: [String: [String]]?
}

struct KidsPairOption: Codable, Equatable, Sendable {
    let pairId: String
    let name: String
    let room: KidsSeat
    let memberIds: [String]
    let weeksSince: Int?
    let weeksSinceLabel: String
    let block: KidsBlock?
    let worshipOverlap: [String]
}

struct KidsSeatView: Codable, Equatable, Sendable {
    let date: String
    let seat: KidsSeat
    let assignedPairId: String?
    let options: [KidsPairOption]
    let unfillableReason: String?

    /// The first selectable option: «le toca».
    var nextUpId: String? { options.first { $0.block == nil }?.pairId }
}

struct KidsBenchSeat: Codable, Equatable, Sendable, Hashable {
    let date: String
    let seat: KidsSeat
}

struct KidsBenchEntry: Codable, Equatable, Sendable {
    let pairId: String
    let name: String
    let room: KidsSeat
    let memberIds: [String]
    let weeksSince: Int?
    let weeksSinceLabel: String
    let block: KidsBlock?
    let worshipOverlap: [String]
    let nextUp: Bool
    let monthSeats: [KidsBenchSeat]
    let unavailableSundays: Int
}

struct KidsRoomBench: Codable, Equatable, Sendable {
    let disponibles: [KidsBenchEntry]
    let colocadas: [KidsBenchEntry]
}

struct KidsPlannerView: Codable, Equatable, Sendable {
    let sundays: [String]
    let seats: [KidsSeatView]
    /// Keyed by room (`chiquitos`, `medianos`, `grandes`).
    let bench: [String: KidsRoomBench]
    let monthLoad: [String: Int]

    func seat(_ date: String, _ seat: KidsSeat) -> KidsSeatView? {
        seats.first { $0.date == date && $0.seat == seat }
    }

    func bench(_ room: KidsSeat) -> KidsRoomBench { bench[room.rawValue] ?? KidsRoomBench(disponibles: [], colocadas: []) }
}

enum KidsPlannerViewBuilder {
    /// Days since 1970-01-01 (Hinnant's days-from-civil), as the web's `epochDay`: no `Date` in the path.
    static func epochDay(_ iso: String) -> Int {
        let parts = iso.prefix(10).split(separator: "-").map { Int($0) ?? 0 }
        guard parts.count == 3 else { return 0 }
        let (year, month, day) = (parts[0], parts[1], parts[2])
        let shifted = year - (month <= 2 ? 1 : 0)
        let era = Int((Double(shifted) / 400).rounded(.down))
        let yearOfEra = shifted - era * 400
        let dayOfYear = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
        let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        return era * 146_097 + dayOfEra - 719_468
    }

    /// `Math.round` of the week count (half up, as JavaScript rounds).
    static func weeksBetween(_ from: String, _ to: String) -> Int {
        Int((Double(epochDay(to) - epochDay(from)) / 7 + 0.5).rounded(.down))
    }

    static func weeksSinceLabel(_ weeks: Int?) -> String {
        guard let weeks else { return "nunca" }
        return weeks == 1 ? "hace 1 semana" : "hace \(weeks) semanas"
    }

    private static func unavailable(_ pair: KidsViewPair, _ date: String, _ away: [String: [String]]) -> Bool {
        pair.memberIds.contains { away[$0]?.contains(date) ?? false }
    }

    static func build(_ input: KidsViewInput) -> KidsPlannerView {
        let pairs = input.pairs
        let byId = Dictionary(pairs.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let order = Dictionary(pairs.map { ($0.id, $0.order) }, uniquingKeysWith: { a, _ in a })
        var seatsByDate: [String: KidsSeats] = [:]
        for a in input.assignments { seatsByDate[a.date] = a.seats }
        let nameOf: (String) -> String = { input.memberNames[$0] ?? $0 }

        // seat::pair → the dates it held that seat (history, then the window).
        var served: [String: [String]] = [:]
        for record in input.history + input.assignments {
            for seat in KidsSeat.allCases {
                guard let pairId = record.seats[seat.rawValue], !pairId.isEmpty else { continue }
                served["\(seat.rawValue)::\(pairId)", default: []].append(record.date)
            }
        }
        func lastServedBefore(_ seat: KidsSeat, _ pairId: String, _ date: String) -> String? {
            var latest: String?
            for when in served["\(seat.rawValue)::\(pairId)"] ?? [] where when < date {
                if latest == nil || when > latest! { latest = when }
            }
            return latest
        }

        func option(_ pair: KidsViewPair, _ seat: KidsSeat, _ date: String) -> KidsPairOption {
            let weeks = lastServedBefore(seat, pair.id, date).map { weeksBetween($0, date) }
            let today = seatsByDate[date] ?? [:]
            let worship = input.worshipAssignments?[date] ?? []
            var block: KidsBlock?
            if !pair.active {
                block = .retired
            } else if seat != .ensenanza, pair.room != seat {
                block = .wrongRoom(pair.room)
            } else if unavailable(pair, date, input.unavailable) {
                block = .unavailable(memberNames: pair.memberIds.filter { input.unavailable[$0]?.contains(date) ?? false }.map(nameOf))
            } else if let elsewhere = KidsSeat.allCases.first(where: { $0 != seat && today[$0.rawValue] == pair.id }) {
                block = .seated(elsewhere)
            }
            return KidsPairOption(
                pairId: pair.id, name: pair.name, room: pair.room, memberIds: pair.memberIds,
                weeksSince: weeks, weeksSinceLabel: weeksSinceLabel(weeks), block: block,
                worshipOverlap: pair.memberIds.filter { worship.contains($0) }.map(nameOf)
            )
        }

        // Selectable first, then the longest wait («nunca» first), then the server's id order.
        func before(_ aBlocked: Bool, _ aWeeks: Int?, _ aId: String, _ bBlocked: Bool, _ bWeeks: Int?, _ bId: String) -> Bool {
            if aBlocked != bBlocked { return !aBlocked }
            let waitA = aWeeks.map(Double.init) ?? .infinity
            let waitB = bWeeks.map(Double.init) ?? .infinity
            if waitA != waitB { return waitA > waitB }
            return (order[aId] ?? 0) < (order[bId] ?? 0)
        }

        var seats: [KidsSeatView] = []
        for date in input.sundays {
            for seat in KidsSeat.allCases {
                let assigned = seatsByDate[date]?[seat.rawValue]
                let pool = pairs.filter { seat == .ensenanza || $0.room == seat }
                var candidates = pool
                if let assigned, let stored = byId[assigned], !pool.contains(where: { $0.id == stored.id }) {
                    candidates.append(stored)
                }
                let options = candidates.map { option($0, seat, date) }.sorted {
                    before($0.block != nil, $0.weeksSince, $0.pairId, $1.block != nil, $1.weeksSince, $1.pairId)
                }
                seats.append(KidsSeatView(
                    date: date, seat: seat, assignedPairId: assigned, options: options,
                    unfillableReason: assigned == nil && !options.contains { $0.block == nil }
                        ? "Sin parejas disponibles para \(seat.label)" : nil
                ))
            }
        }

        // The bench, scoped to the whole month.
        func monthSeats(_ pairId: String) -> [KidsBenchSeat] {
            var held: [KidsBenchSeat] = []
            for date in input.sundays {
                let today = seatsByDate[date] ?? [:]
                for seat in KidsSeat.allCases where today[seat.rawValue] == pairId { held.append(KidsBenchSeat(date: date, seat: seat)) }
            }
            return held
        }
        var bench: [String: KidsRoomBench] = [:]
        for room in KidsSeat.rooms {
            guard let anchor = input.sundays.first else {
                bench[room.rawValue] = KidsRoomBench(disponibles: [], colocadas: [])
                continue
            }
            let entries: [KidsBenchEntry] = pairs.filter { $0.room == room }.map { pair in
                let weeks = lastServedBefore(pair.room, pair.id, anchor).map { weeksBetween($0, anchor) }
                let away = input.sundays.filter { unavailable(pair, $0, input.unavailable) }.count
                let block: KidsBlock? = !pair.active ? .retired : (away == input.sundays.count ? .awayAllMonth : nil)
                return KidsBenchEntry(
                    pairId: pair.id, name: pair.name, room: pair.room, memberIds: pair.memberIds,
                    weeksSince: weeks, weeksSinceLabel: weeksSinceLabel(weeks), block: block, worshipOverlap: [],
                    nextUp: false, monthSeats: monthSeats(pair.id), unavailableSundays: away
                )
            }.sorted {
                before($0.block != nil, $0.weeksSince, $0.pairId, $1.block != nil, $1.weeksSince, $1.pairId)
            }
            let free = entries.filter { $0.monthSeats.isEmpty }
            let nextUp = free.first { $0.block == nil }?.pairId
            bench[room.rawValue] = KidsRoomBench(
                disponibles: free.map { e in
                    KidsBenchEntry(
                        pairId: e.pairId, name: e.name, room: e.room, memberIds: e.memberIds, weeksSince: e.weeksSince,
                        weeksSinceLabel: e.weeksSinceLabel, block: e.block, worshipOverlap: e.worshipOverlap,
                        nextUp: e.pairId == nextUp, monthSeats: e.monthSeats, unavailableSundays: e.unavailableSundays
                    )
                },
                colocadas: entries.filter { !$0.monthSeats.isEmpty }
            )
        }

        var load: [String: Int] = [:]
        for pair in pairs { load[pair.id] = 0 }
        let window = Set(input.sundays)
        for a in input.assignments where window.contains(a.date) {
            for seat in KidsSeat.allCases {
                if let pairId = a.seats[seat.rawValue], !pairId.isEmpty { load[pairId, default: 0] += 1 }
            }
        }
        return KidsPlannerView(sundays: input.sundays, seats: seats, bench: bench, monthLoad: load)
    }
}

/// The web's `kidsPlannerLabels`.
enum KidsLabels {
    static func block(_ block: KidsBlock) -> String {
        switch block {
        case .unavailable(let names):
            if names.isEmpty { return "No disponible ese domingo" }
            if names.count == 1 { return "\(names[0]) no disponible" }
            return "\(names.joined(separator: " y ")) no disponibles"
        case .seated(let seat): return "Ya tiene \(seat.label)"
        case .wrongRoom(let room): return "Es de \(room.label)"
        case .retired: return "Pareja retirada"
        case .awayAllMonth: return "No disponible este mes"
        }
    }

    static func overlap(_ names: [String]) -> String? {
        names.isEmpty ? nil : "También en alabanza: \(names.joined(separator: " y "))"
    }

    static func load(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return count == 1 ? "1 domingo este mes" : "\(count) domingos este mes"
    }

    static func monthSeats(_ seats: [KidsBenchSeat]) -> String? {
        guard !seats.isEmpty else { return nil }
        return seats.map { "Dom \(Int($0.date.suffix(2)) ?? 0) (\($0.seat.label))" }.joined(separator: " · ")
    }

    static func absence(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return count == 1 ? "No disponible 1 domingo" : "No disponible \(count) domingos"
    }

    /// May this pair take this seat (the web's `canPlace`): a move out of another seat of the SAME Sunday is allowed.
    static func canPlace(_ seatView: KidsSeatView, pairId: String, from: KidsBenchSeat?) -> (ok: Bool, reason: String?) {
        guard let option = seatView.options.first(where: { $0.pairId == pairId }) else {
            return (false, "Esa pareja no pertenece a este lugar")
        }
        guard let block = option.block else { return (true, nil) }
        if case .seated(let seat) = block, let from, from.date == seatView.date, from.seat == seat { return (true, nil) }
        return (false, Self.block(block))
    }
}

// MARK: The board (K2's state, pure)

/// «Domingos»: the saved state, the seats on screen, the generator's state. Pure, so the save loop's rules are tested
/// without a network (D4a, A9).
struct KidsBoard: Equatable, Sendable {
    private(set) var body: KidsPlannerBody
    /// The Sunday as stored, per date (nil = never saved).
    private(set) var saved: [String: KidsSavedState]
    /// What the screen shows, per date.
    private(set) var screen: [String: KidsSeats]
    private(set) var warnings: [KidsWarning] = []
    private(set) var unfillable: Set<KidsSlot> = []
    /// «Opción N»: 0 = nothing proposed yet.
    private(set) var option = 0
    private(set) var nextSeed = 1
    /// Every fingerprint shown for this month, oldest first; the door gets the last 50 (A17).
    private(set) var shown: [String] = []

    static let maxExclude = 50

    init(_ body: KidsPlannerBody) {
        self.body = body
        saved = Dictionary(body.saved.map { ($0.date, $0.state) }, uniquingKeysWith: { a, _ in a })
        screen = saved.mapValues(\.seats)
    }

    var month: String { body.month }
    var sundays: [String] { body.sundays }

    func seats(_ date: String) -> KidsSeats { screen[date] ?? [:] }
    func published(_ date: String) -> Bool { saved[date]?.published ?? false }

    /// How many people publishing this Sunday tells: everyone in its pairs, once each. Nobody for a day already past
    /// (the server skips it). Nil when it cannot be known here: it was already published, so only who changed hears
    /// about it, or a pair has someone this month's list no longer names.
    func told(_ date: String, today: String) -> Int? {
        guard !published(date) else { return nil }
        guard date >= today else { return 0 }
        var people = Set<String>()
        for id in Set(seats(date).values) {
            guard let pair = body.pair(id) else { return nil }
            for member in pair.members {
                guard let member else { return nil }
                people.insert(member)
            }
        }
        return people.count
    }

    /// A Sunday whose screen differs from its stored state. An empty never-saved Sunday is not dirty (A9).
    func isDirty(_ date: String) -> Bool {
        let now = seats(date)
        guard let stored = saved[date] else { return !now.isEmpty }
        return now != stored.seats
    }

    var dirtyDates: [String] { sundays.filter(isDirty) }
    var isDirty: Bool { !dirtyDates.isEmpty }
    /// The changed Sundays that volunteers already see.
    var dirtyPublished: [String] { dirtyDates.filter(published) }

    /// What a save of this Sunday sends (the published flag only for «Publicar/Despublicar»).
    func request(_ date: String, published: Bool? = nil) -> KidsSundayBody {
        KidsSundayBody(seats: seats(date), published: published, seen: saved[date])
    }

    // The view.

    var memberNames: [String: String] {
        var names = Dictionary(body.people.map { ($0.token, $0.name) }, uniquingKeysWith: { a, _ in a })
        for pair in body.pairs { for key in pair.memberKeys where key.hasPrefix("null:") { names[key] = "—" } }
        return names
    }

    var viewInput: KidsViewInput {
        var worship: [String: [String]] = [:]
        for w in warnings { worship[w.date, default: []].append(w.memberKey) }
        return KidsViewInput(
            sundays: sundays,
            // A pair that is not exactly two people is not in the pool, as on the web.
            pairs: body.pairs.compactMap { pair in
                guard pair.members.count == 2, let room = pair.room else { return nil }
                return KidsViewPair(id: pair.id, name: pair.name, room: room, memberIds: pair.memberKeys, active: pair.active, order: pair.order)
            },
            assignments: sundays.map { KidsAssignment(date: $0, seats: seats($0)) },
            unavailable: Dictionary(body.people.map { ($0.token, $0.away) }, uniquingKeysWith: { a, _ in a }),
            memberNames: memberNames,
            history: body.history.filter { $0.date < "\(month)-01" }.sorted { $0.date < $1.date },
            worshipAssignments: worship
        )
    }

    var view: KidsPlannerView { KidsPlannerViewBuilder.build(viewInput) }

    func pairName(_ id: String) -> String { body.pair(id)?.name ?? "Pareja" }

    /// The line under a seat: the view's reason, or the generator's miss.
    func note(_ view: KidsPlannerView, date: String, seat: KidsSeat) -> String? {
        if let reason = view.seat(date, seat)?.unfillableReason { return reason }
        return unfillable.contains(KidsSlot(date: date, seat: seat)) ? KidsCopy.generatorMissed : nil
    }

    // Edits.

    /// Set or clear one seat (the picker's only write).
    mutating func choose(date: String, seat: KidsSeat, pairId: String?) {
        var seats = seats(date)
        if let pairId { seats[seat.rawValue] = pairId } else { seats.removeValue(forKey: seat.rawValue) }
        screen[date] = seats
        unfillable.remove(KidsSlot(date: date, seat: seat))
    }

    /// The generator's request: «Generar mes» is seed 0 and forgets; «Otra opción» asks past what was shown.
    func generateRequest(fresh: Bool) -> KidsGenerateBody {
        fresh
            ? KidsGenerateBody(month: month, seed: 0, exclude: [])
            : KidsGenerateBody(month: month, seed: nextSeed, exclude: Array(shown.suffix(Self.maxExclude)))
    }

    /// Adopts a proposal; false when the door said nothing new is left (the seed still moves on).
    @discardableResult
    mutating func adopt(_ proposal: KidsProposal, fresh: Bool) -> Bool {
        if proposal.exhausted {
            nextSeed = proposal.seed
            return false
        }
        for a in proposal.proposal { screen[a.date] = a.seats }
        warnings = proposal.warnings
        unfillable = Set(proposal.unfillable)
        option = fresh ? 1 : option + 1
        nextSeed = proposal.seed + 1
        let base = fresh ? [] : shown
        shown = proposal.fingerprint.map { base + [$0] } ?? base
        return true
    }

    // Answers.

    /// A Sunday the door stored: its answer becomes both the saved and the shown state.
    mutating func landed(_ date: String, _ state: KidsSavedState) {
        saved[date] = state
        screen[date] = state.seats
    }

    /// 409 `changed`: the fresh stored state becomes the saved one; the screen keeps the person's seats.
    mutating func changed(_ date: String, _ current: KidsSavedState?) {
        saved[date] = current
        if screen[date] == nil { screen[date] = [:] }
    }

    /// A fresh read of the month. With `keepScreen`, a Sunday that was dirty keeps its on-screen seats (a re-read
    /// never discards them, D4a); every other Sunday shows the new stored state.
    mutating func reread(_ fresh: KidsPlannerBody, keepScreen: Bool) {
        let keep = keepScreen && fresh.month == month ? Dictionary(dirtyDates.map { ($0, seats($0)) }, uniquingKeysWith: { a, _ in a }) : [:]
        let sameMonth = fresh.month == month
        body = fresh
        saved = Dictionary(fresh.saved.map { ($0.date, $0.state) }, uniquingKeysWith: { a, _ in a })
        screen = saved.mapValues(\.seats)
        for (date, seats) in keep { screen[date] = seats }
        if !sameMonth {
            warnings = []
            unfillable = []
            option = 0
            nextSeed = 1
            shown = []
        }
    }

    /// A pair's or a person's change, read again, without touching the screen.
    mutating func replaceRoster(_ fresh: KidsPlannerBody) {
        guard fresh.month == month else { return }
        reread(fresh, keepScreen: true)
    }
}

/// The «Disponibilidad» section's edit: a volunteer's days as they stand and as the screen shows them (D4d).
struct KidsAwayEdit: Equatable, Sendable {
    let token: String
    private(set) var stored: Set<String>
    private(set) var screen: Set<String>

    init(token: String, away: [String]) {
        self.token = token
        stored = Set(away)
        screen = Set(away)
    }

    var isDirty: Bool { stored != screen }

    mutating func toggle(_ date: String) {
        if screen.contains(date) { screen.remove(date) } else { screen.insert(date) }
    }

    /// The changes by day, as end states, sorted.
    var changes: [KidsAwayChange] {
        let added = screen.subtracting(stored).map { KidsAwayChange(date: $0, away: true) }
        let removed = stored.subtracting(screen).map { KidsAwayChange(date: $0, away: false) }
        return (added + removed).sorted { $0.date < $1.date }
    }

    mutating func landed(_ away: [String]) {
        stored = Set(away)
        screen = Set(away)
    }

    func upcoming(today: String) -> Int { screen.filter { $0 >= today }.count }
}

/// A month grid, Monday first, with blanks before the 1st (the web's `KidsAvailabilityPanel`). Strings only.
enum KidsMonthGrid {
    static func shift(_ month: String, _ delta: Int) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return month }
        let zero = parts[0] * 12 + (parts[1] - 1) + delta
        let year = Int((Double(zero) / 12).rounded(.down))
        return String(format: "%04d-%02d", year, zero - year * 12 + 1)
    }

    /// Nil cells are the blanks before the first day.
    static func cells(_ month: String) -> [String?] {
        guard let first = ServiceDay.parse("\(month)-01") else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let weekday = calendar.component(.weekday, from: first) // 1 = Sunday
        let blanks = (weekday + 5) % 7
        let days = calendar.range(of: .day, in: .month, for: first)?.count ?? 30
        return Array(repeating: nil, count: blanks) + (1...days).map { "\(month)-\(String(format: "%02d", $0))" }
    }
}

// MARK: The doors

extension APIClient {
    private static let kidsRoot = "/api/app/v1/kids"

    private func kidsGET<Body: Decodable & Equatable & Sendable>(_ path: String) async throws -> KidsRead<Body> {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return KidsRead<Body>.from(status: status, data: data)
    }

    /// `send` repeats only after a `401`, which the guard answers before the writer runs. A lost answer may have
    /// landed: `.unknown` for the caller (D5).
    private func kidsSend<B: Encodable>(_ path: String, method: String, body: B) async throws -> (Data, Int)? {
        guard let data = try? JSONEncoder().encode(body) else { return nil }
        do {
            return try await send(path, method: method, body: data, timeout: 60)
        } catch APIError.session(.network) {
            return nil
        }
    }

    func kids() async throws -> KidsRead<KidsMemberBody> { try await kidsGET(Self.kidsRoot) }

    /// The Calendario's window (N-C1): every published Sunday of the three months from `month`.
    func kids(month: String) async throws -> KidsRead<KidsMemberBody> {
        try await kidsGET("\(Self.kidsRoot)?month=\(Self.segment(month))")
    }

    func kidsPlanner(month: String) async throws -> KidsRead<KidsPlannerBody> {
        try await kidsGET("\(Self.kidsRoot)/planner?month=\(Self.segment(month))")
    }

    /// Read-only: a lost answer is a failed read.
    func kidsGenerate(_ body: KidsGenerateBody) async throws -> KidsRead<KidsProposal> {
        guard let (data, status) = try await kidsSend("\(Self.kidsRoot)/generate", method: "POST", body: body) else { return .failed }
        return KidsRead<KidsProposal>.from(status: status, data: data)
    }

    func kidsSaveSunday(date: String, body: KidsSundayBody) async throws -> KidsWrite<KidsSavedState> {
        guard let (data, status) = try await kidsSend("\(Self.kidsRoot)/sundays/\(Self.segment(date))", method: "PUT", body: body) else { return .unknown }
        return KidsAnswers.sunday(status: status, data: data)
    }

    func kidsCreatePair(_ body: KidsPairCreateBody) async throws -> KidsWrite<String> {
        guard let (data, status) = try await kidsSend("\(Self.kidsRoot)/pairs", method: "POST", body: body) else { return .unknown }
        return KidsAnswers.created(status: status, data: data)
    }

    func kidsEditPair(id: String, body: KidsPairPatchBody) async throws -> KidsWrite<Bool> {
        guard let (data, status) = try await kidsSend("\(Self.kidsRoot)/pairs/\(Self.segment(id))", method: "PATCH", body: body) else { return .unknown }
        return KidsAnswers.edited(status: status, data: data)
    }

    func kidsSaveAway(token: String, body: KidsAbsencesBody) async throws -> KidsWrite<[String]> {
        let path = "\(Self.kidsRoot)/people/\(Self.segment(token))/availability"
        guard let (data, status) = try await kidsSend(path, method: "POST", body: body) else { return .unknown }
        return KidsAnswers.away(status: status, data: data)
    }
}
