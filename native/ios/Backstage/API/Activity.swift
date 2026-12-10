import Foundation

// «Actividad» on the iPhone (ADR-0091 N-A1; spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`):
// who has come in, and when. The read is `GET /api/app/v1/admin/activity` (D2, D4): names, times and the
// stored provider, keyed by digests (no member id, email, grant id or event id). Every word and rule the
// screen shows lives here (D5): the status, the counts and «Hoy/Ayer» by CALENDAR day in the device's time
// zone — the viewer's clock, as the web's: these are instants, not service dates.

// MARK: The wire

struct ActivityEvent: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    let at: String
    /// The stored provider (`google`, `credentials`, `azure`, `google-native`, …).
    let via: String
    var id: String { key }
}

struct ActivityPerson: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    /// The alias when there is one, else the full name.
    let name: String
    /// The full name, only when `name` is an alias.
    let fullName: String?
    let photoUrl: String?
    let lastSeen: String?
    let lastLogin: String?
    let lastAppUse: String?
    let lastActive: String?
    let loginCount: Int
    let events: [ActivityEvent]
    var id: String { key }

    /// The row opens only when there is something to show (the web's `hasDetail`, D5b).
    var hasDetail: Bool { loginCount > 0 || lastSeen != nil || lastAppUse != nil }
}

struct ActivityRead: Decodable, Equatable, Sendable {
    let people: [ActivityPerson]
}

enum ActivityLoad: Equatable, Sendable {
    case loaded(ActivityRead)
    case forbidden
    /// 503, offline, or an answer the app cannot read: never «Sin actividad» for everyone.
    case failed

    static func from(status: Int, data: Data) -> ActivityLoad {
        switch status {
        case 200:
            guard let read = try? JSONDecoder().decode(ActivityRead.self, from: data) else { return .failed }
            return .loaded(read)
        case 403: return .forbidden
        default: return .failed
        }
    }
}

// MARK: The rules (D5)

enum ActivityStatus: Equatable, Sendable {
    case active, recent, inactive, never
}

enum ActivityScope: String, CaseIterable, Hashable, Sendable {
    case all, active, inactive
}

/// Calendar days and labels, against one clock (`now`, the device's calendar and time zone), so a test pins
/// both.
struct ActivityClock {
    var now: Date = Date()
    var calendar: Calendar = .current

    static func parse(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: iso) { return date }
        return ISO8601DateFormatter().date(from: iso)
    }

    /// Whole calendar days from the instant's day to today's (0 = today, 1 = yesterday). Nil when absent or
    /// unreadable.
    func daysAgo(_ iso: String?) -> Int? {
        guard let date = Self.parse(iso) else { return nil }
        let then = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        return calendar.dateComponents([.day], from: then, to: today).day
    }

    func status(_ person: ActivityPerson) -> ActivityStatus {
        guard let days = daysAgo(person.lastActive) else { return .never }
        if days <= 7 { return .active }
        if days <= 30 { return .recent }
        return .inactive
    }

    private func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = format
        return f
    }

    /// The row's line: «Hoy 9:14», «Ayer», «Hace 3 días», then «12 nov 2026».
    func short(_ iso: String) -> String {
        guard let date = Self.parse(iso), let days = daysAgo(iso) else { return iso }
        switch days {
        case 0: return "Hoy \(formatter("H:mm").string(from: date))"
        case 1: return "Ayer"
        case 2...6: return "Hace \(days) días"
        default: return formatter("d MMM yyyy").string(from: date).replacingOccurrences(of: ".", with: "")
        }
    }

    /// A detail field or an access: «12 nov 2026, 09:14».
    func long(_ iso: String?) -> String {
        guard let iso, let date = Self.parse(iso) else { return "—" }
        return formatter("d MMM yyyy, HH:mm").string(from: date).replacingOccurrences(of: ".", with: "")
    }
}

/// The lede's counts and the filter (the web's, by calendar day).
struct ActivitySummary: Equatable {
    let total: Int
    let week: Int
    let month: Int
    let never: Int
    /// Everyone not seen in 30 days, the never-seen included.
    var inactive: Int { total - month }

    init(_ people: [ActivityPerson], clock: ActivityClock) {
        total = people.count
        week = people.filter { (clock.daysAgo($0.lastActive) ?? .max) <= 7 }.count
        month = people.filter { (clock.daysAgo($0.lastActive) ?? .max) <= 30 }.count
        never = people.filter { clock.daysAgo($0.lastActive) == nil }.count
    }

    func count(_ scope: ActivityScope) -> Int {
        switch scope {
        case .all: return total
        case .active: return week
        case .inactive: return inactive
        }
    }

    static func filter(_ people: [ActivityPerson], scope: ActivityScope, clock: ActivityClock) -> [ActivityPerson] {
        switch scope {
        case .all: return people
        case .active: return people.filter { (clock.daysAgo($0.lastActive) ?? .max) <= 7 }
        case .inactive: return people.filter { (clock.daysAgo($0.lastActive) ?? .max) > 30 }
        }
    }
}

// MARK: The words

enum ActivityCopy {
    static let title = "Actividad"
    static let entrySubtitle = "Quién ha entrado y cuándo"
    static let neverIn = "Nunca ha entrado"
    static let lastSeen = "Última visita en la web"
    static let lastLogin = "Último inicio de sesión"
    static let lastAppUse = "Último uso de la app"
    static let failed = "No se pudo cargar la actividad."
    static let retry = "Intentar de nuevo"
    static let forbidden = "La actividad es para los admins."
    static let empty = "Nadie en este filtro."
    static let rule = "Activo = entró en los últimos 7 días; reciente, en los últimos 30."
    /// The history an open row lists before «Ver los N».
    static let preview = 4
    /// The server's cap on the history it sends.
    static let cap = 20

    static func lede(_ s: ActivitySummary) -> String {
        "\(s.week) \(s.week == 1 ? "activo" : "activos") esta semana · \(s.month) este mes · \(s.never) sin entrar"
    }

    static func of(_ total: Int) -> String {
        "De \(total) \(total == 1 ? "persona" : "personas") con acceso. \(rule)"
    }

    static func accesses(_ n: Int) -> String { n == 1 ? "1 acceso" : "\(n) accesos" }

    /// The filter's word; its count is `ActivitySummary.count(_:)`, drawn beside it.
    static func scope(_ scope: ActivityScope) -> String {
        switch scope {
        case .all: return "Todos"
        case .active: return "Activos"
        case .inactive: return "Inactivos"
        }
    }

    static func status(_ status: ActivityStatus) -> String {
        switch status {
        case .active: return "Activo"
        case .recent: return "Reciente"
        case .inactive: return "Inactivo"
        case .never: return "Sin actividad"
        }
    }

    static func via(_ provider: String) -> String {
        switch provider {
        case "google": return "Google"
        case "credentials": return "Email"
        case "azure": return "Microsoft"
        case "google-native": return "Google (app anterior)"
        default: return provider
        }
    }

    static let historyTitle = "Historial de accesos"
    static func history(_ n: Int) -> String { "\(historyTitle) · \(n)" }

    /// «Ver los 12», or «Ver los últimos 20» when the server's cap is under the count.
    static func showAll(shown: Int, total: Int) -> String {
        shown < total ? "Ver los últimos \(shown)" : "Ver los \(shown)"
    }
}

// MARK: The client

extension APIClient {
    func activity() async throws -> ActivityLoad {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/activity", method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return ActivityLoad.from(status: status, data: data)
    }
}
