import Foundation

// What the app leaves for its widget (native/ios/WIDGET.md): compiled into both, so it names nothing else of the app.

/// The person's own next services and the words to say about them from each moment on. The app works out the words
/// (`NextServicePlan.make`), so the widget reads no list, asks no server and knows no rule: it only draws. It holds what
/// the widget shows and nothing else: no names, no songs, no messages, nobody else's service.
struct NextServicePlan: Codable, Equatable {
    struct Service: Codable, Equatable {
        /// To open it (`NextServiceLink`).
        let id: String
        /// The date leaf's parts («Dom», «29», «nov»), and the day said whole.
        let weekday: String
        let day: String
        let month: String
        let spokenDay: String
        let title: String
        let time: String?
        /// «EG»; empty for a seat with no name.
        let seat: String

        /// The title when it says something: «Domingo» beside «Dom 10» is the day twice.
        var ownTitle: String? { spokenDay.lowercased().hasPrefix(title.lowercased()) ? nil : title }
    }

    struct Moment: Codable, Equatable {
        let from: Date
        /// Its place in `services`; nil when there is none to show.
        let service: Int?
        /// «En 4 días», «Mañana», «Empieza en 2 h», «En curso»; with no service, `NextServicePlan.noServices`, or empty once this
        /// is too old to say anything.
        let words: String
    }

    /// Read, and they serve in none.
    static let noServices = "No tienes servicios próximos"

    /// On the one line over the clock, which shows no title: «Te toca en 3 días», «Te toca en 2 h». «En curso» stays.
    static func inline(_ words: String) -> String {
        guard words != "En curso", !words.isEmpty else { return words }
        let starts = "Empieza "
        if words.hasPrefix(starts) { return "Te toca \(words.dropFirst(starts.count))" }
        return "Te toca \(words.prefix(1).lowercased())\(words.dropFirst())"
    }

    static let currentVersion = 1
    var version = Self.currentVersion
    let services: [Service]
    /// In order.
    let moments: [Moment]

    /// The moments still to come, the one running first.
    func ahead(of now: Date) -> [Moment] {
        let running = moments.lastIndex { $0.from <= now } ?? moments.startIndex
        return Array(moments[running...])
    }
}

/// Where the plan is kept: the App Group both targets belong to. Without that group (it is not set up yet, or this is the
/// Mac, which has no widget) there is no such place, and nothing is written or read.
enum NextServiceStore {
    static let group = "group.com.owtBackstage.app"
    /// The widget's own name for the system.
    static let kind = "NextService"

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

/// The address a tap on the widget hands the app. A scheme of its own that nothing registers: the system gives a widget's
/// link to its app and to no other.
enum NextServiceLink {
    private static let scheme = "backstage-widget"

    static func url(_ serviceId: String) -> URL? {
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = "service"
        parts.queryItems = [URLQueryItem(name: "service", value: serviceId)]
        return parts.url
    }

    /// The path a push about that service carries (`/?service=…`), which the app already knows how to open; nil for any
    /// other address.
    static func path(_ url: URL) -> String? {
        guard url.scheme == scheme, let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery else { return nil }
        return "/?" + query
    }
}
