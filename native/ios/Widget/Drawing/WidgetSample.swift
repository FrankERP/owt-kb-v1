import Foundation
#if WIDGET_TESTS
@testable import Backstage
#endif

/// What the gallery draws, where there may be nothing of theirs yet: invented services and songs. Nobody can touch it there.
enum WidgetSample {
    static func face(_ now: Date) -> NextServiceFace {
        NextServiceFace(
            from: now, today: 100, words: "En 6 días",
            services: [
                service(.sunday, 106, "Dom", "10", "ene", "domingo 10 de enero", "11:00", songs),
                service(.saturday, 112, "Sáb", "16", "ene", "sábado 16 de enero", "18:00", nil),
                service(.sunday, 120, "Dom", "24", "ene", "domingo 24 de enero", "11:00", nil),
            ],
            more: true
        )
    }

    private static func service(
        _ kind: NextServicePlan.Service.Kind, _ number: Int, _ weekday: String, _ day: String, _ month: String, _ spoken: String,
        _ time: String, _ setlist: [NextServicePlan.Song]?
    ) -> NextServicePlan.Service {
        .init(
            id: "sample-\(number)", kind: kind, dayNumber: number, weekday: weekday, day: day, month: month, spokenDay: spoken, title: nil,
            time: time, seats: ["Keys"], setlist: setlist
        )
    }

    private static let songs: [NextServicePlan.Song] = [
        ("Luz de la mañana", "Coro Ladera", "A", 72), ("Alto y claro", "Voces del Valle", "D", 128), ("Río adentro", "Voces del Valle", "E", 84),
        ("Aquí estoy", "Coro Ladera", "D", 66), ("Buenas noticias", "Coro Ladera", "G", 96),
    ].map { .init(slug: nil, title: $0.0, artist: $0.1, key: $0.2, spokenKey: $0.2, bpm: $0.3, medley: nil) }
}
