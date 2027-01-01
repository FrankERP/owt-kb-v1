import Foundation

// What the app leaves for its widgets (native/ios/WIDGET.md): compiled into both, so it names nothing else of the app.

/// The person's own next services and the words to say about them from each moment on. The app works out the words
/// (`NextServicePlan.make`), so a widget reads no list, asks no server and knows no rule: it only draws. It holds what
/// the widgets show and nothing else: no names, no notes, no messages, nobody else's service.
struct NextServicePlan: Codable, Equatable {
    struct Service: Codable, Equatable, Identifiable {
        /// Which colour its day has (`ServiceTone`).
        enum Kind: String, Codable { case saturday, sunday, special }

        /// To open it (`NextServiceLink`).
        let id: String
        let kind: Kind
        /// Its calendar day as a number that grows by one each day, so two days are told apart with no calendar.
        let dayNumber: Int
        /// The date leaf's parts («Dom», «29», «nov»), and the day said whole.
        let weekday: String
        let day: String
        let month: String
        let spokenDay: String
        /// Only a special service's: «Domingo» beside a Sunday is the day twice.
        let title: String?
        let time: String?
        /// «EG»; none for a seat with no name.
        let seats: [String]
        /// Its songs in order, empty while nobody has published any. Nil in a service the Setlist widget never shows
        /// before the app reads again, which does not need them.
        var setlist: [Song]?

        /// «domingo».
        var weekdayName: String { spokenDay.split(separator: " ").first.map(String.init) ?? spokenDay }
    }

    struct Song: Codable, Equatable {
        /// Where it stands in its medley: the one that opens it, or one that follows without a stop.
        enum Medley: String, Codable { case first, next }

        /// To open it; nil when the setlist no longer points at a song of the catalogue.
        let slug: String?
        let title: String
        let artist: String?
        /// As the app shows it («B♭»), and as it is said («B bemol»).
        let key: String?
        let spokenKey: String?
        let bpm: Int?
        let medley: Medley?
    }

    struct Moment: Codable, Equatable {
        let from: Date
        /// The team's calendar day then (`Service.dayNumber`).
        let today: Int
        /// Its place in `services`; nil when there is none to show.
        let service: Int?
        /// «En 4 días», «Mañana», «Empieza en 2 h», «En curso»; with no service, `NextServicePlan.noServices`, or empty once this
        /// is too old to say anything.
        let words: String
    }

    /// Read, and they serve in none.
    static let noServices = "No tienes servicios próximos"

    /// 2: the day's colour, the seats one by one, six services and the songs. An older file reads as nothing.
    static let currentVersion = 2
    var version = Self.currentVersion
    let services: [Service]
    /// There are more of theirs than it holds, so an empty place is not «no hay más».
    let more: Bool
    /// In order.
    let moments: [Moment]

    /// The moments still to come, the one running first.
    func ahead(of now: Date) -> [Moment] {
        let running = moments.lastIndex { $0.from <= now } ?? moments.startIndex
        return Array(moments[running...])
    }

    /// The Saturday and its Sunday when the person serves on both and the Saturday is the next one; empty otherwise. Inicio's
    /// own rule (`HomeHead`): a special service before them is the next one, alone.
    static func weekend(of services: [Service]) -> [Service] {
        guard let next = services.first, next.kind == .saturday,
              let sunday = services.first(where: { $0.kind == .sunday && $0.dayNumber == next.dayNumber + 1 })
        else { return [] }
        return [next, sunday]
    }
}

/// What a widget draws from one moment on.
struct NextServiceFace: Equatable {
    let from: Date
    let today: Int
    let words: String
    /// From the next one on; empty when there is none, or nothing may be said.
    let services: [NextServicePlan.Service]
    let more: Bool

    /// Signed out, or too long without opening the app.
    static func closed(_ now: Date) -> NextServiceFace {
        NextServiceFace(from: now, today: 0, words: "", services: [], more: false)
    }

    var next: NextServicePlan.Service? { services.first }
    var isClosed: Bool { services.isEmpty && words.isEmpty }
    var weekend: [NextServicePlan.Service] { NextServicePlan.weekend(of: services) }

    func days(to service: NextServicePlan.Service) -> Int { max(0, service.dayNumber - today) }

    /// The service whose songs are showing: the day the person chose while it is one of this weekend's two, else the next.
    func setlist(chosen: Int?) -> NextServicePlan.Service? {
        weekend.first { $0.dayNumber == chosen } ?? next
    }
}

extension NextServicePlan {
    func faces(from now: Date) -> [NextServiceFace] {
        ahead(of: now).map { moment in
            let left = moment.service.flatMap { services.indices.contains($0) ? Array(services[$0...]) : nil } ?? []
            return NextServiceFace(from: max(moment.from, now), today: moment.today, words: moment.words, services: left, more: more)
        }
    }
}

extension Array where Element == NextServiceFace {
    /// Without the moments that would draw what is already there: each widget says which parts it draws.
    func changing<Part: Equatable>(_ drawn: (NextServiceFace) -> Part) -> [NextServiceFace] {
        reduce(into: []) { kept, face in
            if let last = kept.last, drawn(last) == drawn(face) { return }
            kept.append(face)
        }
    }
}

/// Where the plan is kept: the App Group both targets belong to. Without that group (it is not set up yet, or this is the
/// Mac, which has no widget) there is no such place, and nothing is written or read.
enum NextServiceStore {
    static let group = "group.com.owtBackstage.app"
    /// Each widget's own name for the system. The first is the one it had before the other two: a placed widget is known by it.
    enum Kind {
        static let next = "NextService"
        static let setlist = "Setlist"
        static let dates = "NextDates"
    }

    static var file: URL? {
        #if targetEnvironment(macCatalyst)
        return nil
        #else
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("next-service.json")
        #endif
    }

    static func read(_ file: URL? = NextServiceStore.file) -> NextServicePlan? {
        guard let file, let data = try? Data(contentsOf: file),
              let plan = try? JSONDecoder().decode(NextServicePlan.self, from: data),
              plan.version == NextServicePlan.currentVersion
        else { return nil }
        return plan
    }

    /// It is there and cannot be read yet: the phone has not been unlocked since it was turned on.
    static func isLocked(_ file: URL? = NextServiceStore.file) -> Bool {
        guard let file, FileManager.default.fileExists(atPath: file.path) else { return false }
        return (try? Data(contentsOf: file)) == nil
    }

    /// Nil takes it away. Readable after the first unlock, as the launch copy is: the Lock Screen draws it.
    static func write(_ plan: NextServicePlan?, to file: URL? = NextServiceStore.file) {
        guard var file else { return }
        guard let plan, let data = try? JSONEncoder().encode(plan) else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        do {
            try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? file.setResourceValues(values)
        } catch {
            try? FileManager.default.removeItem(at: file)
        }
    }
}

/// The address a tap on a widget hands the app. A scheme of its own that nothing registers: the system gives a widget's
/// link to its app and to no other.
enum NextServiceLink {
    private static let scheme = "backstage-widget"

    /// `song`: one of that service's, by its slug and its place in the set, which settles a song sung twice.
    static func url(_ serviceId: String, song: (slug: String, place: Int)? = nil) -> URL? {
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = "service"
        var items = [URLQueryItem(name: "service", value: serviceId)]
        if let song {
            items.append(URLQueryItem(name: "song", value: song.slug))
            items.append(URLQueryItem(name: "place", value: String(song.place)))
        }
        parts.queryItems = items
        return parts.url
    }

    /// The path a push about that service carries (`/?service=…`), with the song when there is one, which the app already
    /// knows how to open (`PushRoute`); nil for any other address.
    static func path(_ url: URL) -> String? {
        guard url.scheme == scheme, let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery else { return nil }
        return "/?" + query
    }
}
