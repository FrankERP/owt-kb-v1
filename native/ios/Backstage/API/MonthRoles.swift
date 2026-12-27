import Foundation
import Observation

// «Roles del mes» (Frank 2026-12-26: «quiero ver los integrantes de voces de cada servicio y poder ver al menos un mes
// completo de forma sencilla»): `GET /api/app/v1/admin/month-roles`, one month's services with everyone who serves,
// unpublished ones included and marked. The view is `MonthRolesViews.swift`; what it shows is decided here.

/// One seat that has a name of its own: «Drums», Ramón.
struct MonthRolesSeat: Decodable, Hashable, Sendable {
    let seat: String
    let name: String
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
    let band: [MonthRolesSeat]
    let booth: [MonthRolesSeat]

    /// What opens an unpublished one: its page in «Servicios sin publicar».
    var draft: DraftService {
        DraftService(id: id, kind: kind, date: date, time: time, title: title, leads: leads, bgvs: bgvs, chorus: chorus)
    }

    /// A special is named on its row; a weekend's day already says what it is.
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

    /// «2027 · 7 servicios · 5 sin publicar».
    var countLine: String {
        var parts = [String(month.prefix(4))]
        parts.append(services.isEmpty ? "Sin servicios" : services.count == 1 ? "1 servicio" : "\(services.count) servicios")
        let drafts = services.filter { !$0.published }.count
        if drafts > 0 { parts.append("\(drafts) sin publicar") }
        return parts.joined(separator: " · ")
    }
}

/// The seats a row's columns show, in order. A phone shows the voices or the band; a wide screen has room for both.
enum MonthRolesColumn: String, CaseIterable, Identifiable, Sendable {
    case lead, bgv, coro, band, booth

    var id: String { rawValue }

    static let voices: [MonthRolesColumn] = [.lead, .bgv, .coro]
    static let players: [MonthRolesColumn] = [.band, .booth]

    var label: String {
        switch self {
        case .lead: "Lead"
        case .bgv: "BGV"
        case .coro: "Coro"
        case .band: "Banda"
        case .booth: "Cabina"
        }
    }

    /// One line per person; nil where this kind of service has no such seat (a Saturday has no Coro).
    func lines(of service: MonthRolesService) -> [MonthRolesLine]? {
        switch self {
        case .lead: Self.names(service.leads)
        case .bgv: Self.names(service.bgvs)
        case .coro: service.kind == .saturday && service.chorus.isEmpty ? nil : Self.names(service.chorus)
        case .band: Self.seats(service.band)
        case .booth: Self.seats(service.booth)
        }
    }

    private static func names(_ list: [String]) -> [MonthRolesLine] { list.map { MonthRolesLine(seat: nil, name: $0) } }
    private static func seats(_ list: [MonthRolesSeat]) -> [MonthRolesLine] { list.map { MonthRolesLine(seat: $0.seat, name: $0.name) } }

    /// «Lead: Anel y Luis», for VoiceOver.
    func spoken(of service: MonthRolesService) -> String? {
        guard let lines = lines(of: service) else { return nil }
        let people = lines.map { [$0.seat, $0.name].compactMap { $0 }.joined(separator: " ") }
        return "\(label): " + (people.isEmpty ? "sin asignar" : joinNames(people))
    }
}

struct MonthRolesLine: Hashable, Sendable {
    let seat: String?
    let name: String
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
