import Foundation

/// What a confirmed publish shows, the same for Alabanza, Kids and Jóvenes: what was published, and how many people
/// are told only when the app knows it.
struct PublishedEnd: Equatable, Sendable {
    let title: String
    /// «Domingo 13 de diciembre · 11:00».
    let what: String
    /// Nil when the app cannot be sure: nothing is said then, never a guess.
    let told: Int?

    var toldLine: String? {
        switch told {
        case nil: return nil
        case 0?: return "No se avisa a nadie"
        case 1?: return "Se avisa a 1 persona"
        case let count?: return "Se avisa a \(count) personas"
        }
    }

    /// An Alabanza service. `assignees` is the confirmation's own count, and only a write the server answered itself
    /// tells them all: one found published by a later read may be another admin's. A day already past stays silent
    /// about it (the server skips those).
    static func service(_ read: Publication, answered: Bool, today: String) -> PublishedEnd {
        let day = read.service.date.isEmpty ? nil : ServiceDay.longLabel(read.service.date).capitalizedFirst
        let named = read.service.kind == .special || day == nil ? read.service.title : nil
        return PublishedEnd(
            title: "Servicio publicado",
            what: [named, day, read.service.time].compactMap { $0 }.joined(separator: " · "),
            told: answered && read.service.date >= today ? read.assignees : nil
        )
    }

    static func kidsSunday(_ date: String, told: Int?) -> PublishedEnd {
        PublishedEnd(title: "Domingo publicado", what: ServiceDay.longLabel(date).capitalizedFirst, told: told)
    }

    /// A Jóvenes meeting whose save made it visible, nil when it already was or stays a draft. Who hears about it is
    /// the server's to work out from its groups, so no count.
    static func meeting(
        date: String, time: String, title: String, publishes: Bool, wasPublished: Bool
    ) -> PublishedEnd? {
        guard publishes, !wasPublished else { return nil }
        let parts = [JovenesText.trim(title), ServiceDay.longLabel(date).capitalizedFirst, JovenesText.trim(time)]
        return PublishedEnd(title: "Reunión publicada", what: parts.filter { !$0.isEmpty }.joined(separator: " · "), told: nil)
    }
}
