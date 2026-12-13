import Foundation

// «Quién ya lo vio» on a service's page, for admins (MA1 spec D6, D7;
// `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md`). The read is
// `GET /api/app/v1/admin/service-views/<roleId>`: the people in the service's five seats, each with the last time
// they opened it, keyed by a digest (no member id crosses). Any refusal or failure hides the section quietly: a
// failed read must never read as «nobody has seen it».

// MARK: The wire

struct ServiceSeenPerson: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    let name: String
    /// «Lead · FOH: Console», built on the server.
    let seat: String
    /// The last time they opened the service (the view's `lastAt`), or null.
    let seenAt: String?
    var id: String { key }

    var seen: Bool { seenAt.flatMap(ServiceSeenCopy.parse) != nil }
}

struct ServiceSeenRead: Decodable, Equatable, Sendable {
    let people: [ServiceSeenPerson]

    var seenCount: Int { people.filter(\.seen).count }
}

enum ServiceSeenLoad: Equatable, Sendable {
    case loaded(ServiceSeenRead)
    /// 403, 404, 503, offline, or an answer the app cannot read: the section does not show.
    case hidden

    static func from(status: Int, data: Data) -> ServiceSeenLoad {
        guard (200..<300).contains(status),
              let read = try? JSONDecoder().decode(ServiceSeenRead.self, from: data)
        else { return .hidden }
        return .loaded(read)
    }
}

// MARK: The words (D7: the same words as the web)

enum ServiceSeenCopy {
    static let title = "Quién ya lo vio"
    static let notYet = "Aún no lo abre"

    /// «Lo vieron 2 de 5».
    static func count(_ read: ServiceSeenRead) -> String {
        "Lo vieron \(read.seenCount) de \(read.people.count)"
    }

    /// «Lo abrió el 12 dic a las 4:00», in Mexico City; «Aún no lo abre» with no (readable) instant.
    static func mark(_ person: ServiceSeenPerson) -> String {
        guard let iso = person.seenAt, let date = parse(iso) else { return notYet }
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "d MMM 'a las' H:mm"
        return "Lo abrió el \(f.string(from: date).replacingOccurrences(of: ".", with: ""))"
    }

    static func parse(_ iso: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: iso) { return date }
        return ISO8601DateFormatter().date(from: iso)
    }
}

// MARK: The client

extension APIClient {
    /// One service's viewers. A lost answer or any refusal is `.hidden`; a session that ended throws, as on every
    /// call.
    func serviceViews(roleId: String) async throws -> ServiceSeenLoad {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(
                "/api/app/v1/admin/service-views/\(Self.segment(roleId))", method: "GET", body: nil, timeout: 30
            )
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return .hidden
        }
        return ServiceSeenLoad.from(status: status, data: data)
    }
}
