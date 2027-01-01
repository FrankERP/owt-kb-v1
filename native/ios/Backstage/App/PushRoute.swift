import Foundation

/// Where a tapped notification leads (N-P1 spec D7 «Tap»): one pure table over the push's
/// `data.path`, the same paths the web uses. Anything it does not know opens Inicio.
enum PushRoute: Equatable, Sendable {
    case home
    /// `/admin`: the Admin tab, for someone who has it.
    case admin
    /// `/admin?panel=disponibilidad`: A-M5's «Disponibilidad» screen, for someone who has it.
    case adminAvailability
    /// `/me/propose/{roleId}`: «Proponer setlist» for that service, with its conversation.
    case proposal(roleId: String)
    /// `/?service={roleId}`: that service's page.
    case service(roleId: String)
    /// `/?service={roleId}&song={slug}&place={n}`: a song of that service, on its page (a tap on the Setlist widget). `place` is
    /// its row, from 0, for a set that sings a song twice.
    case song(roleId: String, slug: String, place: Int?)
    /// `/jovenes/reunion/{token}`: one Jóvenes meeting's page (app/utils/ministryEventPush.ts, `meetingPath`). Fable
    /// review 2026-12-23: these pushes used to open Inicio.
    case jovenesMeeting(token: String)

    static func from(_ path: String?) -> PushRoute {
        guard let path, !path.isEmpty, let components = URLComponents(string: path) else { return .home }
        let segments = components.path.split(separator: "/").map(String.init)
        let query = components.queryItems ?? []
        func value(_ name: String) -> String? {
            query.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 }
        }
        if segments == ["admin"] {
            return value("panel") == "disponibilidad" ? .adminAvailability : .admin
        }
        if segments.count == 3, segments[0] == "me", segments[1] == "propose", !segments[2].isEmpty {
            return .proposal(roleId: segments[2])
        }
        if segments.isEmpty, let roleId = value("service") {
            if let slug = value("song") { return .song(roleId: roleId, slug: slug, place: value("place").flatMap { Int($0) }) }
            return .service(roleId: roleId)
        }
        if segments.count == 3, segments[0] == "jovenes", segments[1] == "reunion", !segments[2].isEmpty {
            return .jovenesMeeting(token: segments[2])
        }
        return .home
    }

    /// The service id the route names, for the routes that open one.
    var serviceId: String? {
        switch self {
        case .service(let roleId), .proposal(let roleId), .song(let roleId, _, _): return roleId
        case .home, .admin, .adminAvailability, .jovenesMeeting: return nil
        }
    }

    /// Whether the services must be read again before the tap can open (Fable review 2026-12-23): only for a service
    /// the list on screen does not hold (or no list yet). Inicio, Admin and Jóvenes need no services at all.
    func needsServicesRead(loaded: [AppService]?) -> Bool {
        guard let id = serviceId else { return false }
        guard let loaded else { return true }
        return !loaded.contains { $0.id == id }
    }

    /// What the tap opens for this person, once the upcoming services have settled: a screen the
    /// person cannot open (not an admin, a service no longer listed) falls back to the nearest
    /// one they can, ending at Inicio. Pure.
    /// `hasJovenes`: the person has the Jóvenes screen (`MainDestinations`); without it a meeting opens Inicio.
    func target(managesAdmin: Bool, services: [AppService], hasJovenes: Bool = false) -> PushTarget {
        switch self {
        case .home:
            return .home
        case .admin:
            return managesAdmin ? .admin : .home
        case .adminAvailability:
            return managesAdmin ? .adminAvailability : .home
        case .service(let roleId):
            return services.first { $0.id == roleId }.map(PushTarget.service) ?? .home
        case .song(let roleId, let slug, let place):
            guard let service = services.first(where: { $0.id == roleId }) else { return .home }
            // The set may have changed since the widget was drawn: the row while it still is that song, else the song
            // wherever it stands now, else its service.
            if let place, service.songs.indices.contains(place), service.songs[place].slug == slug { return .song(service, row: place) }
            return service.songs.firstIndex { $0.slug == slug }.map { .song(service, row: $0) } ?? .service(service)
        case .proposal(let roleId):
            guard let service = services.first(where: { $0.id == roleId }) else { return .home }
            return service.mayPropose ? .proposal(service) : .service(service)
        case .jovenesMeeting(let token):
            return hasJovenes ? .jovenesMeeting(token: token) : .home
        }
    }
}

/// A resolved tap: the screen the tabs open.
enum PushTarget: Equatable {
    case home
    case admin
    case adminAvailability
    case service(AppService)
    case proposal(AppService)
    /// A song of that service's set, by its row.
    case song(AppService, row: Int)
    /// Opened by the Jóvenes screen: the meeting when its list holds the token, else Jóvenes' first page.
    case jovenesMeeting(token: String)

    /// The service it opens, for the targets that open one.
    var serviceId: String? {
        switch self {
        case .service(let service), .proposal(let service), .song(let service, _): return service.id
        case .home, .admin, .adminAvailability, .jovenesMeeting: return nil
        }
    }

    /// Opened from the Admin tab (the others from Inicio).
    var isAdmin: Bool { self == .admin || self == .adminAvailability }

    /// Opened from the Jóvenes screen, never from Inicio.
    var isJovenes: Bool {
        if case .jovenesMeeting = self { return true }
        return false
    }
}

/// The part of a screen a notice is about, when it says so: its push category (`kind`) and its title, read together with
/// the screen it opens. `assignments` alone names nothing (a new team, a message or a moved date): its title does.
enum ArrivalPart: Hashable, Sendable {
    /// The service itself: its date, its hour or its name.
    case head
    /// The pastor's message and the team's.
    case notes
    /// A service's setlist changed.
    case setlist
    /// The answer to a setlist proposal.
    case review

    static func of(kind: String?, title: String?, target: PushTarget) -> ArrivalPart? {
        switch target {
        case .service:
            switch title {
            case "Mensaje del pastor", "Mensaje para el equipo": return .notes
            case "Cambió tu servicio": return .head
            default: return kind == "setlist" ? .setlist : nil
            }
        case .proposal:
            // A reopen may come with no note, and the push does not say: the last comment may be an old one. With a note,
            // it is at the top of the page anyway.
            return kind == "proposals" && title != "Propuesta reabierta" ? .review : nil
        case .home, .admin, .adminAvailability, .jovenesMeeting, .song:
            return nil
        }
    }
}

/// What the Jóvenes screen does with a tapped meeting (Fable review 2026-12-23). Pure, so a test pins it.
enum JovenesPushOpen: Equatable {
    /// The list is still loading: decide when it lands.
    case wait
    /// Leave the stack as it is (the meeting already showing, or the planner open with work in it).
    case leave
    /// Replace the stack with this one.
    case open([JovenesRoute])

    @MainActor
    static func decide(token: String, phase: JovenesController.Phase, current: [JovenesRoute]) -> JovenesPushOpen {
        // The planner may hold unsaved Sundays: the tap only brings Jóvenes forward, as an open proposal keeps Inicio.
        if current.contains(.planner) { return .leave }
        switch phase {
        case .loading:
            return .wait
        case .loaded(let body):
            guard body.meeting(token) != nil else { return .open([]) }
            if case .meeting(let shown)? = current.last, shown.token == token { return .leave }
            return .open([.meeting(JovenesMeetingRoute(token: token))])
        case .unavailable, .failed, .gone:
            return .open([])
        }
    }
}
