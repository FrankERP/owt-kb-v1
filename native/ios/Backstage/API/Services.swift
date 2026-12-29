import Foundation

/// `GET /api/app/v1/services` (app/utils/appServices.ts): the worship services from today (CDMX)
/// through the next 95 days. `today` is the SERVER's CDMX date, so «Hoy» and «Mañana» agree with
/// the web whatever time zone the phone is in.
struct ServicesResponse: Decodable, Equatable, Sendable {
    let today: String
    let services: [AppService]
}

extension ServicesResponse {
    private enum CodingKeys: String, CodingKey { case today, services }

    /// One service this build cannot read is dropped, never the whole list (Fable review 2026-12-23): a field the
    /// server changes on one row must not empty Inicio, nor the phone's offline copy, which goes through this decoder
    /// too (`LaunchCache`).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            today: try c.decode(String.self, forKey: .today),
            services: try c.decodeLossyArray(AppService.self, forKey: .services)
        )
    }
}

/// One element of a lossy list: nil when it cannot be read (Fable review 2026-12-23; `NoticesList`'s pattern).
struct LossyElement<Element: Decodable>: Decodable {
    let value: Element?

    init(from decoder: Decoder) throws {
        value = try? Element(from: decoder)
    }
}

extension KeyedDecodingContainer {
    /// The array at `key`, without the elements that cannot be read. The array itself must be there: a body without
    /// it still fails, so a broken answer is never read as an empty list.
    func decodeLossyArray<Element: Decodable>(_ type: Element.Type, forKey key: Key) throws -> [Element] {
        try decode([LossyElement<Element>].self, forKey: key).compactMap(\.value)
    }
}

struct AppService: Decodable, Hashable, Identifiable, Sendable {
    enum Kind: String, Decodable, Sendable {
        case sunday, saturday, special

        /// A kind this build does not know is drawn as a special service (Fable review 2026-12-23), so a new kind
        /// on the server never drops the service, or any screen that reads it.
        init(from decoder: Decoder) throws {
            let raw = try decoder.singleValueContainer().decode(String.self)
            self = Kind(rawValue: raw) ?? .special
        }
    }

    let id: String
    let kind: Kind
    /// `YYYY-MM-DD`, a calendar day: never turned into an instant.
    let date: String
    /// `HH:mm`, display and order only.
    let time: String?
    let title: String
    let worshipNight: Bool
    /// The caller holds a seat here (decided on the server by member id), even one with no name.
    let seated: Bool
    /// The caller's named seats («Keys», «BGV», «FOH: Console»…).
    let mySeats: [String]
    let sections: [AppSection]
    let songs: [AppSong]
    let teamNotes: String?
    let pastorMessage: String?
    /// The caller leads this service and may propose its setlist (W1). Optional: absent from a
    /// server that predates it, and from the tests' older fixtures.
    var canPropose: Bool? = nil
    /// The shared proposal's status where `canPropose`; nil = none yet (or it could not be read).
    /// A string on the wire, so a status this build does not know never fails the whole list.
    var proposalStatus: String? = nil

    var isMine: Bool { seated }

    /// The pastor's message or the team's.
    var hasNotes: Bool { pastorMessage != nil || teamNotes != nil }

    var mayPropose: Bool { canPropose == true }

    var proposal: ProposalStatus? { proposalStatus.flatMap(ProposalStatus.init(rawValue:)) }

    /// Who leads, for the folded card's «Lead Jaime y Luli».
    var leads: [AppPerson] { sections.first { $0.id == "voces" }?.people.filter { $0.seat == "Lead" } ?? [] }

    /// Everyone on the service, in section order, for the face stack.
    var people: [AppPerson] { sections.flatMap(\.people) }
}

struct AppSection: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let label: String
    let people: [AppPerson]
}

struct AppPerson: Decodable, Hashable, Sendable {
    let name: String
    let seat: String
    let photo: String?
    let mine: Bool

    /// The web's `initialsOf`: the first two letters of the name.
    var initials: String {
        let two = String(name.trimmingCharacters(in: .whitespaces).prefix(2)).uppercased()
        return two.isEmpty ? "?" : two
    }
}

struct AppSong: Decodable, Hashable, Sendable {
    let id: String?
    let slug: String?
    let title: String
    let author: String?
    /// The key the team plays it in this service.
    let key: String?
    /// The song's original key.
    let songKey: String?
    let bpm: Int?
    let timeSig: String?
    let cover: String?
    let coverLarge: String?
    let medley: String?
    /// On a Noche de alabanza, who leads this song.
    let leads: [String]
}

/// Calendar-day arithmetic on `YYYY-MM-DD` strings, done in UTC so no device time zone or
/// daylight-saving change can move a day (the web's «local noon» rule, in date-only form).
enum ServiceDay {
    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    static func parse(_ iso: String) -> Date? {
        let parts = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        let components = DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)
        guard let date = calendar.date(from: components),
              calendar.component(.day, from: date) == parts[2],
              calendar.component(.month, from: date) == parts[1]
        else { return nil }
        return date
    }

    /// Whole days from `today` to `date`; nil when either is not a real date.
    static func daysBetween(_ today: String, _ date: String) -> Int? {
        guard let a = parse(today), let b = parse(date) else { return nil }
        return calendar.dateComponents([.day], from: a, to: b).day
    }

    /// «Hoy», «Mañana», «En 5 días»: the web's `formatCountdown`, word for word.
    static func countdown(from today: String, to date: String) -> String? {
        guard let days = daysBetween(today, date), days >= 0 else { return nil }
        switch days {
        case 0: return "Hoy"
        case 1: return "Mañana"
        default: return "En \(days) días"
        }
    }

    private static let weekdays = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"]
    private static let weekdaysShort = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]
    private static let monthsShort = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]

    /// «domingo», for «Te toca el domingo».
    static func weekday(_ iso: String) -> String {
        guard let date = parse(iso) else { return "" }
        return weekdays[calendar.component(.weekday, from: date) - 1]
    }

    /// The date leaf's three parts, as the web's `DateTile` draws them: («Dom», «29», «nov»).
    static func leaf(_ iso: String) -> (weekday: String, day: String, month: String) {
        guard let date = parse(iso) else { return ("", "", "") }
        return (
            weekdaysShort[calendar.component(.weekday, from: date) - 1],
            String(calendar.component(.day, from: date)),
            monthsShort[calendar.component(.month, from: date) - 1]
        )
    }

    private static let longFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "EEEE d 'de' MMMM"
        return f
    }()

    /// «domingo 29 de noviembre».
    static func longLabel(_ iso: String) -> String {
        guard let date = parse(iso) else { return iso }
        return longFormatter.string(from: date)
    }

    /// «Noviembre 2026», the list's month headers.
    static func monthHeader(_ iso: String) -> String {
        guard let date = parse(iso) else { return "" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "LLLL yyyy"
        return f.string(from: date).capitalized(with: Locale(identifier: "es_MX"))
    }
}

/// «Jaime», «Jaime y Luli», «Anel, Jaime y Luli»: the web's `joinNames`.
func joinNames(_ names: [String]) -> String {
    guard names.count > 1 else { return names.first ?? "" }
    return names.dropLast().joined(separator: ", ") + " y " + names[names.count - 1]
}

/// The services grouped by month, in order, for the list's section headers.
struct ServiceMonth: Identifiable, Hashable {
    let id: String
    let title: String
    let services: [AppService]

    static func group(_ services: [AppService]) -> [ServiceMonth] {
        var months: [ServiceMonth] = []
        for service in services {
            let key = String(service.date.prefix(7))
            if let last = months.last, last.id == key {
                months[months.count - 1] = ServiceMonth(id: key, title: last.title, services: last.services + [service])
            } else {
                months.append(ServiceMonth(id: key, title: ServiceDay.monthHeader(service.date), services: [service]))
            }
        }
        return months
    }
}

/// Inicio's greeting (the web's `homeGreeting`): «Hola, Frank» over «Te toca el domingo», the
/// day in green; the line under it says the rest when the card below is another service.
struct HomeGreeting: Equatable {
    let hello: String?
    let lead: String
    let day: String
    let sub: String?
    /// The service the greeting speaks of, so the page can tell whether it is the card below.
    let serviceID: String?

    static func make(name: String?, today: String, services: [AppService]) -> HomeGreeting {
        let first = name?.split(whereSeparator: \.isWhitespace).first.map(String.init)
        let hello = first.map { "Hola, \($0)" }
        guard let mine = services.first(where: { $0.isMine }),
              let days = ServiceDay.daysBetween(today, mine.date)
        else {
            return HomeGreeting(hello: hello, lead: "Esta vez no te toca", day: "", sub: nil, serviceID: nil)
        }
        let lead: String
        let day: String
        switch days {
        case 0: (lead, day) = ("Te toca ", "hoy")
        case 1: (lead, day) = ("Te toca ", "mañana")
        case 2..<7: (lead, day) = ("Te toca el ", ServiceDay.weekday(mine.date))
        default: (lead, day) = ("Te toca el ", "\(ServiceDay.weekday(mine.date)) \(ServiceDay.leaf(mine.date).day)")
        }
        let weekend = mine.kind != .special
        var parts: [String] = []
        if !weekend { parts.append(mine.headline) }
        if !mine.mySeats.isEmpty { parts.append(mine.mySeats.joined(separator: " · ")) }
        if weekend, let time = mine.time { parts.append(time) }
        if days >= 2 { parts.append("en \(days) días") }
        if !mine.songs.isEmpty { parts.append(mine.songs.count == 1 ? "1 canción" : "\(mine.songs.count) canciones") }
        return HomeGreeting(hello: hello, lead: lead, day: day, sub: parts.joined(separator: " · "), serviceID: mine.id)
    }
}

// MARK: Inicio's big card on a weekend with two services

/// The day the person chose on Inicio's big card. It lives only while the app stays open, and only for the day it was
/// chosen on: tomorrow the card opens by itself again.
struct HomePick: Equatable {
    let today: String
    let id: String
}

/// Which service Inicio shows big. One at a time, always: when the next service is a Saturday with its Sunday the day
/// after, the two take turns on the same card and the person changes between them with one touch (Frank, 2026-12-29:
/// «verlos los dos al mismo tiempo se me hace muy apretado»).
struct HomeHead: Equatable {
    /// The Saturday and its Sunday, in that order; empty when there is nothing to choose and Inicio is as it always was.
    let days: [AppService]
    /// The one the card opens on.
    let opens: AppService?

    /// How long the person stays on the day they changed to before it counts as seen («Quién ya lo vio»).
    static let stay: Double = 4

    /// `services` as the server sends them: from today on, in order.
    ///
    /// The two share the card only when the Saturday is the next service of all. A special service before them (a
    /// Thursday) is the next one, big and alone as today, and the weekend waits in «Después». A second service on one
    /// of the two days (a special on the Saturday night, another Sunday) stays in «Después» too: the card never holds
    /// more than two.
    static func make(_ services: [AppService]) -> HomeHead {
        guard let next = services.first else { return HomeHead(days: [], opens: nil) }
        guard next.kind == .saturday,
              let sunday = services.first(where: { $0.kind == .sunday && ServiceDay.daysBetween(next.date, $0.date) == 1 })
        else { return HomeHead(days: [], opens: next) }
        // The one that is the person's, so the card is the service the greeting speaks of («Te toca el domingo»).
        // Both, or neither: the nearest.
        let opens = !next.isMine && sunday.isMine ? sunday : next
        return HomeHead(days: [next, sunday], opens: opens)
    }

    /// The service on the card: what the person chose today, while it is still one of the two; if not, `opens`.
    func shown(_ pick: HomePick?, today: String) -> AppService? {
        if let pick, pick.today == today, let chosen = days.first(where: { $0.id == pick.id }) { return chosen }
        return opens
    }

    /// «Después»: everything the card does not hold. The other day of the weekend is one touch away, so it is not
    /// said twice.
    func after(_ services: [AppService]) -> [AppService] {
        services.filter { !holds($0.id) }
    }

    /// Whether the card holds this service, showing or one touch away.
    func holds(_ id: String?) -> Bool {
        guard let id else { return false }
        return days.isEmpty ? opens?.id == id : days.contains { $0.id == id }
    }

    /// The card showing this service counts as «abrió el servicio» at once only for the one it opened on by itself.
    /// The other day counts when the person stays on it (`stay`) or touches something in it: changing day to look is
    /// not having seen it.
    func seenAfter(_ id: String) -> Double {
        id == opens?.id ? 0 : Self.stay
    }

    /// What VoiceOver says of one of the two days: «Sábado 2 de enero, 18:00, te toca». The whole day first.
    static func spoken(_ day: AppService) -> String {
        [ServiceDay.longLabel(day.date).capitalizedFirst, day.time, day.isMine ? "te toca" : nil]
            .compactMap { $0 }
            .joined(separator: ", ")
    }
}

extension AppService {
    /// «Domingo · 11:00».
    var headline: String {
        [title, time].compactMap { $0 }.joined(separator: " · ")
    }
}

extension String {
    /// «domingo 29 de noviembre» → «Domingo 29 de noviembre».
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

// MARK: The day of the service

/// The countdown's words on the service's own day: how long until it starts, «En curso» while it lasts, then «Hoy»
/// again. Any other day, and a service with no time, keep `ServiceDay.countdown`'s words.
enum ServiceCountdown {
    /// Whether the words change by the minute. `today` is the server's; the phone's clock must agree on the day, so a
    /// phone set to another date says «Hoy» and never an invented hour.
    static func ticks(today: String, date: String, time: String?, now: Date) -> Bool {
        guard ServiceDay.daysBetween(today, date) == 0, DayMath.cdmxToday(now) == today else { return false }
        return ServiceEvent.start(date: date, time: time)?.timed == true
    }

    static func words(today: String, date: String, time: String?, now: Date) -> String? {
        guard ticks(today: today, date: date, time: time, now: now),
              let start = ServiceEvent.start(date: date, time: time)?.date
        else { return ServiceDay.countdown(from: today, to: date) }
        let seconds = start.timeIntervalSince(now)
        // Up, so the last minute still says 1 and «En curso» starts exactly at the hour.
        let minutes = Int((seconds / 60).rounded(.up))
        switch minutes {
        case 120...: return "Empieza en \(minutes / 60) h"
        case 60: return "Empieza en 1 h"
        case 61...: return "Empieza en 1 h \(minutes - 60) min"
        case 1...: return "Empieza en \(minutes) min"
        default: return -seconds < ServiceEvent.length ? "En curso" : "Hoy"
        }
    }

    /// How loud the chip is: the last hour and while it lasts stand out, any other moment is quiet.
    enum Look: Equatable {
        case quiet, soon, running
    }

    static func look(today: String, date: String, time: String?, now: Date) -> Look {
        guard ticks(today: today, date: date, time: time, now: now),
              let start = ServiceEvent.start(date: date, time: time)?.date
        else { return .quiet }
        let seconds = start.timeIntervalSince(now)
        // As the words round: «Empieza en 1 h» is still quiet, «59 min» is not.
        if seconds > 0 { return Int((seconds / 60).rounded(.up)) < 60 ? .soon : .quiet }
        return -seconds < ServiceEvent.length ? .running : .quiet
    }

    /// Inside a sentence: «11:00 · empieza en 2 h».
    static func inline(_ words: String) -> String { words.prefix(1).lowercased() + words.dropFirst() }
}

// MARK: Which team sections start open

/// The page of a service opens on the reader's own section, the rest folded to their faces; an admin looks at everyone.
/// A section with somebody in it twice always opens, as on the web: folded, the second seat would not show.
enum TeamOpening {
    static func startsOpen(_ section: AppSection, admin: Bool) -> Bool {
        admin || section.people.contains(where: \.mine) || repeats(section)
    }

    private static func repeats(_ section: AppSection) -> Bool {
        let names = section.people.map { $0.name.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
        return Set(names).count < names.count
    }
}

// MARK: A service on the phone's calendar (app/utils/calendarFeed.ts)

/// What «Agregar al calendario» writes: the web feed's title, hour and length for the same
/// service, with shorter notes (the caller's seat and the setlist; the feed adds the team).
struct ServiceEvent: Equatable {
    /// The team's wall clock, wherever the phone is.
    static let zone = TimeZone(identifier: "America/Mexico_City")!
    /// Two hours, the web feed's length.
    static let length: TimeInterval = 2 * 60 * 60

    let title: String
    let notes: String
    let start: Date
    let end: Date
    /// A service with no time of its own takes the whole day.
    let allDay: Bool

    /// An all-day event's day on the PHONE's calendar, at noon. The system reads an all-day
    /// event on the device's own clock, so Mexico City's midnight would land on the day before
    /// for a phone further west.
    func wholeDay(on phone: Calendar = .current) -> Date {
        var team = Calendar(identifier: .gregorian)
        team.timeZone = Self.zone
        var parts = team.dateComponents([.year, .month, .day], from: start)
        parts.hour = 12
        return phone.date(from: parts) ?? start
    }

    /// The instant a service starts, in the team's zone; midnight and `timed: false` without a time of its own. Nil for
    /// a date that is not a real day.
    static func start(date: String, time: String?) -> (date: Date, timed: Bool)? {
        let day = date.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard day.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let clock = (time ?? "").split(separator: ":").compactMap { Int($0) }
        let timed = clock.count == 2 && (0...23).contains(clock[0]) && (0...59).contains(clock[1])
        var parts = DateComponents(year: day[0], month: day[1], day: day[2])
        if timed {
            parts.hour = clock[0]
            parts.minute = clock[1]
        }
        guard let start = calendar.date(from: parts),
              calendar.component(.day, from: start) == day[2],
              calendar.component(.month, from: start) == day[1]
        else { return nil }
        return (start, timed)
    }

    /// Nil for a date that is not a real day.
    static func make(_ service: AppService) -> ServiceEvent? {
        guard let (start, timed) = Self.start(date: service.date, time: service.time) else { return nil }
        // An all-day event ends the day it starts.
        let end = timed ? start.addingTimeInterval(length) : start

        let seat = service.mySeats.joined(separator: ", ")
        let title = service.seated
            ? "⭐ \(service.title)\(seat.isEmpty ? "" : " · \(seat)") · Oasis Worship"
            : "\(service.title) · Oasis Worship"
        var notes: [String] = []
        if service.seated { notes += [seat.isEmpty ? "Te toca servir" : "Tu lugar: \(seat)", ""] }
        notes.append("Canciones")
        notes += service.songs.isEmpty
            ? ["Setlist pendiente"]
            : service.songs.map { song in (song.key ?? song.songKey).map { "\(song.title) (\(Transpose.shown($0)))" } ?? song.title }
        return ServiceEvent(title: title, notes: notes.joined(separator: "\n"), start: start, end: end, allDay: !timed)
    }
}
