import Foundation

// «Avisos» on the iPhone (N-N1, docs/superpowers/specs/2026-12-11-member-notices-design.md D6, D8): what a member
// was pushed, kept for 60 days, and how much of it is unread per ministry. The three doors under
// `/api/app/v1/me/notices` are pinned by `native/contract/notices-bodies.json`. Every word and rule the sheet
// shows lives here: the row's time («Hace 2 h», then «Hoy/Ayer» by calendar day as «Actividad»), the badge.

// MARK: The wire

/// One aviso (D6). Decoded defensively: an unknown ministry reads as none and an unknown kind is kept as text, so a
/// later server never empties the list.
struct MemberNotice: Equatable, Sendable, Identifiable {
    let id: String
    /// nil: a ministry this build does not know (no tag; a tap stays in the ministry showing).
    let ministry: AppMinistry?
    /// The push category (`assignments`, `setlist`, `proposals`, `reminders`; more in N-N2), shown as the row's icon
    /// (`NoticeKind`).
    let kind: String
    let title: String
    let body: String
    /// The web's path, the same a tapped push carries (`PushRoute`).
    let path: String?
    let createdAt: String
    var unread: Bool
}

extension MemberNotice: Decodable {
    private enum Keys: String, CodingKey { case id, ministry, kind, title, body, path, createdAt, unread }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        ministry = (try? c.decodeIfPresent(String.self, forKey: .ministry)).flatMap { AppMinistry(rawValue: $0) }
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        title = try c.decode(String.self, forKey: .title)
        body = (try? c.decodeIfPresent(String.self, forKey: .body)) ?? ""
        path = try? c.decodeIfPresent(String.self, forKey: .path)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        unread = (try? c.decodeIfPresent(Bool.self, forKey: .unread)) ?? false
    }
}

/// `unread: { worship, jovenes, kids }`, the same object on all three doors. A key that is missing or not a number
/// reads as 0; a key this build does not know is ignored.
struct NoticeUnread: Decodable, Equatable, Sendable {
    var counts: [AppMinistry: Int]

    init(_ counts: [AppMinistry: Int] = [:]) { self.counts = counts.filter { $0.value > 0 } }

    private struct Key: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        var counts: [AppMinistry: Int] = [:]
        for ministry in AppMinistry.allCases {
            let value = (try? c.decodeIfPresent(Int.self, forKey: Key(stringValue: ministry.rawValue))) ?? 0
            if value > 0 { counts[ministry] = value }
        }
        self.counts = counts
    }

    subscript(_ ministry: AppMinistry) -> Int { counts[ministry] ?? 0 }

    /// A ministry at 0 is absent, so two equal counts always compare equal.
    mutating func set(_ ministry: AppMinistry, _ value: Int) { counts[ministry] = value > 0 ? value : nil }

    var total: Int { counts.values.reduce(0, +) }
}

/// `GET /api/app/v1/me/notices`: this origin's avisos of the last 60 days, newest first, at most 50.
struct NoticesList: Decodable, Equatable, Sendable {
    let items: [MemberNotice]
    let unread: NoticeUnread

    init(items: [MemberNotice], unread: NoticeUnread) {
        self.items = items
        self.unread = unread
    }

    private enum Keys: String, CodingKey { case items, unread }

    /// One element the app cannot read is dropped, never the list. `items` itself must be there: a body without it
    /// is not «No tienes avisos».
    private struct Lossy: Decodable {
        let notice: MemberNotice?
        init(from decoder: Decoder) throws { notice = try? MemberNotice(from: decoder) }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        items = try c.decode([Lossy].self, forKey: .items).compactMap(\.notice)
        unread = (try? c.decodeIfPresent(NoticeUnread.self, forKey: .unread)) ?? NoticeUnread()
    }
}

/// The count and mark-read doors' answer.
struct NoticeUnreadAnswer: Decodable, Equatable, Sendable {
    let unread: NoticeUnread
}

/// `POST /api/app/v1/me/notices/read`: the avisos opened one by one, or «Marcar todo como leído» up to the newest
/// `createdAt` the phone showed, so an aviso recorded while the sheet was open stays unread (D6).
enum NoticesReadBody: Equatable, Sendable {
    case ids([String])
    case all(through: String)

    private struct Wire: Encodable {
        var ids: [String]?
        var all: Bool?
        var through: String?
    }

    func encoded() -> Data? {
        let wire: Wire
        switch self {
        case .ids(let ids): wire = Wire(ids: Array(ids.prefix(50)))
        case .all(let through): wire = Wire(all: true, through: through)
        }
        return try? JSONEncoder().encode(wire)
    }
}

enum NoticesListOutcome: Equatable, Sendable {
    case loaded(NoticesList)
    /// 503, offline, or an answer this build cannot read: never «No tienes avisos».
    case failed
}

// MARK: The rules (D8)

/// The row's time against one clock (`now`, the device's calendar and time zone), so a test pins both. These are
/// instants, read in the viewer's time zone, as «Actividad».
struct NoticesClock {
    var now: Date = Date()
    var calendar: Calendar = .current

    /// Relative for the first hours, where «Hoy 9:14» says less than «Hace 2 h».
    static let relativeHours = 6

    /// «Ahora», «Hace 5 min», «Hace 2 h», then by calendar day: «Hoy 9:14», «Ayer», «Hace 3 días», «12 nov 2026».
    func label(_ iso: String) -> String {
        guard let date = ActivityClock.parse(iso) else { return "" }
        let seconds = now.timeIntervalSince(date)
        // A server clock a little ahead of the phone's still reads «Ahora».
        if seconds < 60 { return "Ahora" }
        if seconds < 3600 { return "Hace \(Int(seconds / 60)) min" }
        if seconds < Double(Self.relativeHours * 3600) { return "Hace \(Int(seconds / 3600)) h" }
        return ActivityClock(now: now, calendar: calendar).short(iso)
    }

    /// The time on a row that already sits under its day: «Hace 2 h», then the hour alone, «9:14».
    func timeInDay(_ iso: String) -> String {
        guard let date = ActivityClock.parse(iso) else { return "" }
        if now.timeIntervalSince(date) < Double(Self.relativeHours * 3600) { return label(iso) }
        return formatter("H:mm").string(from: date)
    }

    /// The avisos under their days, in the order they came: «Hoy», «Ayer», then the date, with its year when it is
    /// another one. An aviso whose time cannot be read stays where the list put it, under the day before it.
    func days(_ items: [MemberNotice]) -> [NoticeDay] {
        let clock = ActivityClock(now: now, calendar: calendar)
        var out: [NoticeDay] = []
        for notice in items {
            let ago = clock.daysAgo(notice.createdAt)
            // A server clock a little ahead of the phone's, just past midnight, still reads «Hoy».
            let title = ago.map { $0 <= 0 ? "Hoy" : $0 == 1 ? "Ayer" : dayTitle(notice.createdAt) }
            if let last = out.last, title == nil || last.title == title {
                out[out.count - 1] = NoticeDay(title: last.title, items: last.items + [notice])
            } else {
                out.append(NoticeDay(title: title ?? NoticesCopy.undated, items: [notice]))
            }
        }
        return out
    }

    /// «Viernes 12 de diciembre».
    private func dayTitle(_ iso: String) -> String {
        guard let date = ActivityClock.parse(iso) else { return "" }
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        return formatter(sameYear ? "EEEE d 'de' MMMM" : "EEEE d 'de' MMMM 'de' yyyy").string(from: date).capitalizedFirst
    }

    private func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = format
        return f
    }
}

/// One day of «Avisos».
struct NoticeDay: Equatable, Identifiable {
    let title: String
    let items: [MemberNotice]

    /// The first aviso's: two days never share one, and a day's title alone could repeat around an undated row.
    var id: String { items.first?.id ?? title }
}

/// What an aviso means to its reader, from its words: the row's colour. One category holds good and bad news («Te toca»
/// and «Ya no te toca»), so the category cannot say it.
enum NoticeTone: Equatable {
    case plain, good, attention

    /// Titles that ask for something or take something away, besides the two patterns below.
    private static let attentions: Set<String> = [
        "Cambios solicitados", "Propuesta reabierta", "Conflicto de disponibilidad", "Un lugar quedó libre",
    ]

    static func of(title: String, body: String) -> NoticeTone {
        if title == "Propuesta aprobada" { return .good }
        if attentions.contains(title) || title.hasPrefix("Cambió") { return .attention }
        return title.contains("Ya no ") || body.contains("Ya no ") ? .attention : .plain
    }
}

/// What an aviso is about, from its push category: the row's icon. It says the subject and never the outcome
/// (`NoticeTone` does), so no kind wears a check.
enum NoticeKind: Equatable {
    case assignment, setlist, proposal, reminder, dates, classes, other

    init(_ category: String) {
        switch category {
        case "assignments", "jovenesAssigned", "kidsAssigned": self = .assignment
        case "setlist", "jovenesMusic": self = .setlist
        case "proposals": self = .proposal
        case "reminders", "jovenesReminders": self = .reminder
        case "jovenesDates": self = .dates
        case "jovenesClasses": self = .classes
        default: self = .other
        }
    }

    var symbol: String {
        switch self {
        case .assignment: "person.2.fill"
        case .setlist: "music.note.list"
        case .proposal: "square.and.pencil"
        case .reminder: "clock.fill"
        case .dates: "calendar"
        case .classes: "book.fill"
        case .other: "bell.fill"
        }
    }
}

enum NoticesCopy {
    static let title = "Avisos"
    static let bell = "Avisos"
    static let markAll = "Marcar todo como leído"
    static let empty = "No tienes avisos"
    static let loadFailed = "No se pudieron cargar los avisos"
    static let markFailed = "No se pudo marcar como leído. Intenta de nuevo."
    static let retry = "Intentar de nuevo"
    static let unreadPrefix = "Sin leer"
    /// The title over avisos whose time could not be read, with no day before them.
    static let undated = "Sin fecha"

    /// The button that opens what an aviso is about, by where its path leads.
    static func open(_ path: String?) -> String {
        switch PushRoute.from(path) {
        case .service, .song: "Abrir el servicio"
        case .proposal: "Abrir la propuesta"
        case .jovenesMeeting: "Abrir la reunión"
        case .admin, .adminAvailability: "Abrir en Admin"
        case .home: "Abrir"
        }
    }

    /// The bell's badge: none at 0, «9+» past 9.
    static func badge(_ total: Int) -> String? {
        switch total {
        case ...0: nil
        case 1...9: "\(total)"
        default: "9+"
        }
    }

    /// What VoiceOver says after «Avisos».
    static func bellValue(_ total: Int) -> String {
        switch total {
        case ...0: "Ninguno sin leer"
        case 1: "1 sin leer"
        default: "\(total) sin leer"
        }
    }
}

// MARK: Calls

extension APIClient {
    private static let noticesRoot = "/api/app/v1/me/notices"

    func notices() async throws -> NoticesList { try await get(Self.noticesRoot) }

    func noticesCount() async throws -> NoticeUnread {
        let answer: NoticeUnreadAnswer = try await get(Self.noticesRoot + "/count")
        return answer.unread
    }

    /// The new counts, or nil when the mark did not land (any refusal, 503, a lost answer): the phone rolls back. A
    /// repeat is harmless (the door is idempotent). A session that ended throws, as on every call.
    func markNoticesRead(_ body: NoticesReadBody) async throws -> NoticeUnread? {
        guard let encoded = body.encoded() else { return nil }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.noticesRoot + "/read", method: "POST", body: encoded, timeout: 30)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return nil
        }
        guard (200..<300).contains(status) else { return nil }
        return (try? JSONDecoder().decode(NoticeUnreadAnswer.self, from: data))?.unread
    }
}
