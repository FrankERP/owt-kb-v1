import Foundation
import Observation

// «Roles del mes» (Frank 2026-12-26: «quiero ver los integrantes de voces de cada servicio y poder ver al menos un mes
// completo de forma sencilla»): `GET /api/app/v1/admin/month-roles`, one month's services with everyone who serves,
// unpublished ones included and marked. The view is `MonthRolesViews.swift`; what it shows is decided here.

/// Somebody on a card: the name, and what the server knows of them for that day.
struct MonthRolesPerson: Hashable, Sendable {
    let name: String
    /// The admin holding the phone.
    var mine = false
    /// Marked that day as one they cannot serve; never said of a day already past.
    var away = false

    /// «Kenia (tú)», «Bruno (marcó que no puede)», for VoiceOver.
    var spoken: String {
        name + (mine ? " (tú)" : "") + (away ? " (marcó que no puede)" : "")
    }
}

extension MonthRolesPerson: Decodable {
    private enum CodingKeys: String, CodingKey { case name, mine, away }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            name: try c.decode(String.self, forKey: .name),
            mine: try c.decodeIfPresent(Bool.self, forKey: .mine) ?? false,
            away: try c.decodeIfPresent(Bool.self, forKey: .away) ?? false
        )
    }
}

/// One seat that has a name of its own: «Drums», Ramón.
struct MonthRolesSeat: Decodable, Hashable, Sendable {
    let seat: String
    let person: MonthRolesPerson

    private enum CodingKeys: String, CodingKey { case seat }

    init(from decoder: Decoder) throws {
        seat = try decoder.container(keyedBy: CodingKeys.self).decode(String.self, forKey: .seat)
        person = try MonthRolesPerson(from: decoder)
    }
}

/// Who sings, with their marks. A server before 2026-12-27 does not send it: the names alone are in `leads`, `bgvs` and
/// `chorus`, which it still does.
struct MonthRolesVoices: Decodable, Hashable, Sendable {
    let lead: [MonthRolesPerson]
    let bgv: [MonthRolesPerson]
    let coro: [MonthRolesPerson]
}

struct MonthRolesService: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let kind: AppService.Kind
    /// `YYYY-MM-DD`, a calendar day: never turned into an instant.
    let date: String
    /// A special's start time (`HH:mm`), display only; nil for a weekend service.
    let time: String?
    let title: String
    let published: Bool
    let leads: [String]
    let bgvs: [String]
    let chorus: [String]
    let voices: MonthRolesVoices?
    let band: [MonthRolesSeat]
    let booth: [MonthRolesSeat]

    /// What opens an unpublished one: its page in «Servicios sin publicar».
    var draft: DraftService {
        DraftService(id: id, kind: kind, date: date, time: time, title: title, leads: leads, bgvs: bgvs, chorus: chorus)
    }

    /// A special is named on its card; a weekend's day already says what it is.
    var heading: String? {
        kind == .special ? [title, time].compactMap { $0 }.joined(separator: " · ") : nil
    }
}

struct MonthRolesResponse: Decodable, Equatable, Sendable {
    let today: String
    let month: String
    let services: [MonthRolesService]
}

extension MonthRolesResponse {
    private enum CodingKeys: String, CodingKey { case today, month, services }

    /// A service this build cannot read is dropped, never the whole month (as `ServicesResponse`).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            today: try c.decode(String.self, forKey: .today),
            month: try c.decode(String.self, forKey: .month),
            services: try c.decodeLossyArray(MonthRolesService.self, forKey: .services)
        )
    }

    private var drafts: Int { services.filter { !$0.published }.count }

    /// Some of the month is published and some is not, so each unpublished card says so; otherwise the count line does.
    var mixed: Bool { drafts > 0 && drafts < services.count }

    /// «2027 · 7 servicios · 5 sin publicar», «2027 · 7 servicios · todos sin publicar».
    var countLine: String {
        var parts = [String(month.prefix(4))]
        parts.append(services.isEmpty ? "Sin servicios" : services.count == 1 ? "1 servicio" : "\(services.count) servicios")
        if drafts > 0 { parts.append(services.count == 1 ? "sin publicar" : mixed ? "\(drafts) sin publicar" : "todos sin publicar") }
        return parts.joined(separator: " · ")
    }
}

/// One place on a card and who is in it; nobody is somebody missing («Falta»).
struct MonthRolesPlace: Hashable, Identifiable, Sendable {
    /// Whose colour its names take: the band and the booth have none.
    enum Kind: Hashable, Sendable { case lead, bgv, coro, band }

    let kind: Kind
    let label: String
    let people: [MonthRolesPerson]

    var id: String { label }

    /// «Líderes: Anel y Luis», «Acústica: falta», for VoiceOver.
    var spoken: String {
        "\(label): " + (people.isEmpty ? "falta" : joinNames(people.map(\.spoken)))
    }
}

extension MonthRolesService {
    /// The band every service is read against, in the order it is said, so whoever is missing shows.
    private static let band: [(seat: String, label: String)] = [
        ("Drums", "Batería"), ("Bass", "Bajo"), ("EG", "Eléctrica"), ("AG", "Acústica"), ("Keys", "Teclas"),
    ]

    /// Líderes, BGVs and Coro; a Saturday has no Coro, so nobody is missing there.
    var singers: [MonthRolesPlace] {
        let plain = { (names: [String]) in names.map { MonthRolesPerson(name: $0) } }
        let coro = voices?.coro ?? plain(chorus)
        var places = [
            MonthRolesPlace(kind: .lead, label: "Líderes", people: voices?.lead ?? plain(leads)),
            MonthRolesPlace(kind: .bgv, label: "BGVs", people: voices?.bgv ?? plain(bgvs)),
        ]
        if kind != .saturday || !coro.isEmpty { places.append(MonthRolesPlace(kind: .coro, label: "Coro", people: coro)) }
        return places
    }

    /// The five of the band, then a seat the band does not always have (a «Sax») and the booth, only once somebody is in
    /// them. Nobody at all in the band is one thing missing, not five.
    var players: [MonthRolesPlace] {
        let known = Self.band.map { place in
            MonthRolesPlace(kind: .band, label: place.label, people: band.filter { $0.seat == place.seat }.map(\.person))
        }
        var others: [MonthRolesPlace] = []
        for seat in band + booth where !Self.band.contains(where: { $0.seat == seat.seat }) {
            if let at = others.firstIndex(where: { $0.label == seat.seat }) {
                others[at] = MonthRolesPlace(kind: .band, label: seat.seat, people: others[at].people + [seat.person])
            } else {
                others.append(MonthRolesPlace(kind: .band, label: seat.seat, people: [seat.person]))
            }
        }
        let empty = known.allSatisfy(\.people.isEmpty)
        return (empty ? [MonthRolesPlace(kind: .band, label: "Banda", people: [])] : known) + others
    }

    var someoneAway: Bool { (singers + players).contains { $0.people.contains(where: \.away) } }

    /// The whole card in one breath: «Domingo 3 de enero, sin publicar. Líderes: Anel y Luis. …».
    var spoken: String {
        let head: [String?] = [ServiceDay.longLabel(date).capitalizedFirst, heading, published ? nil : "sin publicar"]
        return ([head.compactMap { $0 }.joined(separator: ", ")] + (singers + players).map(\.spoken)).joined(separator: ". ")
    }
}

enum MonthRolesLoad: Equatable, Sendable {
    case loaded(MonthRolesResponse)
    /// `403`: not an admin (any more).
    case forbidden
    case failed(String)
}

/// The month on screen. A month already read shows at once and is read again behind; only the newest read lands.
@MainActor
@Observable
final class MonthRolesController {
    private(set) var month: String
    private(set) var phase: MonthRolesLoad?
    @ObservationIgnored private var cache: [String: MonthRolesResponse] = [:]
    @ObservationIgnored private var tick = 0

    init(month: String) { self.month = month }

    /// Where it opens: the month being prepared (the first unpublished service's), or today's.
    static func start(drafts: [DraftService]?, today: String) -> String {
        String((drafts?.map(\.date).min() ?? today).prefix(7))
    }

    func show(_ month: String, read: (String) async -> MonthRolesLoad) async {
        if month != self.month {
            self.month = month
            phase = cache[month].map(MonthRolesLoad.loaded)
        }
        await reload(read: read)
    }

    /// False when nothing new landed. A failure keeps the month already on screen, and says so with its message.
    @discardableResult
    func reload(read: (String) async -> MonthRolesLoad, failed: (String) -> Void = { _ in }) async -> Bool {
        tick += 1
        let mine = tick
        let asked = month
        let answer = await read(asked)
        guard mine == tick else { return false }
        switch answer {
        case .loaded(let response):
            cache[asked] = response
            phase = answer
            return true
        case .forbidden:
            cache = [:]
            phase = answer
        case .failed(let message):
            if case .loaded = phase { failed(message) } else { phase = answer }
        }
        return false
    }
}
