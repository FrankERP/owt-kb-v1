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
            return .service(roleId: roleId)
        }
        return .home
    }

    /// What the tap opens for this person, once the upcoming services have settled: a screen the
    /// person cannot open (not an admin, a service no longer listed) falls back to the nearest
    /// one they can, ending at Inicio. Pure.
    func target(managesAdmin: Bool, services: [AppService]) -> PushTarget {
        switch self {
        case .home:
            return .home
        case .admin:
            return managesAdmin ? .admin : .home
        case .adminAvailability:
            return managesAdmin ? .adminAvailability : .home
        case .service(let roleId):
            return services.first { $0.id == roleId }.map(PushTarget.service) ?? .home
        case .proposal(let roleId):
            guard let service = services.first(where: { $0.id == roleId }) else { return .home }
            return service.mayPropose ? .proposal(service) : .service(service)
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

    /// Opened from the Admin tab (the others from Inicio).
    var isAdmin: Bool { self == .admin || self == .adminAvailability }
}
