import Foundation

// «Resumen del año» for admins (2026-12-15): the team's year, read from `GET /api/app/v1/admin/year-summary`.
// The server builds every count and every sentence (`app/utils/appYearSummaryDoor.ts`), so the phone holds no
// second copy of the year's rules; songs and people come as digests, never ids. The contract is
// `native/contract/year-summary-bodies.json`.

struct YearSong: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    let title: String
    let coverUrl: String?
    let count: Int
    var id: String { key }
}

struct YearPerson: Decodable, Equatable, Sendable, Identifiable {
    let key: String
    let name: String
    let photoUrl: String?
    let count: Int
    var id: String { key }
}

struct YearSeatGroup: Decodable, Equatable, Sendable, Identifiable {
    /// `lead`, `voices`, `instruments` or `foh` on the wire; a seat this build does not know still draws.
    let seat: String
    let label: String
    let people: [YearPerson]
    var id: String { seat }
}

struct YearAvisos: Decodable, Equatable, Sendable {
    let total: Int
    let read: Int
}

struct YearAppUse: Decodable, Equatable, Sendable {
    let members: Int
    let activeThisMonth: Int
    let avisos: YearAvisos?
    let medianReadWords: String?
}

struct YearSummary: Decodable, Equatable, Sendable {
    let year: Int
    let services: Int
    let distinctSongs: Int
    let peopleServed: Int
    let breakdown: String?
    let countingNote: String?
    let songs: [YearSong]
    let seats: [YearSeatGroup]
    let servicesByMonth: [Int]
    /// nil when the activity read failed: the year still shows.
    let app: YearAppUse?
}

enum YearSummaryLoad: Equatable, Sendable {
    case loaded(YearSummary)
    /// 403: not an admin of Alabanza.
    case forbidden
    /// 404: the summary is not open to this account yet.
    case notOpen
    /// 503, offline, or an answer the app cannot read.
    case failed

    static func from(status: Int, data: Data) -> YearSummaryLoad {
        switch status {
        case 200:
            guard let read = try? JSONDecoder().decode(YearSummary.self, from: data) else { return .failed }
            return .loaded(read)
        case 403: return .forbidden
        case 404: return .notOpen
        default: return .failed
        }
    }
}

enum YearSummaryCopy {
    static let title = "Resumen del año"
    static let entrySubtitle = "Servicios, canciones y quién sirvió"
    static let forbidden = "El resumen del año es para los admins de Alabanza."
    static let notOpen = "El resumen del año todavía no está abierto para tu cuenta."
    static let failed = "No se pudo leer el resumen. Revisa tu conexión."
    static let retry = "Reintentar"
    static let appFailed = "No se pudo leer la actividad de la app. Desliza hacia abajo en un momento."
    static let appSince = "Desde diciembre, cuando la app empezó a guardar esto."
    static let seatsNote = "Personas distintas por lugar. Toca uno para ver a cada quien con sus servicios."
    static let songsTitle = "Las más cantadas"
    static let seatsTitle = "Quién sirvió y dónde"
    static let monthsTitle = "Servicios por mes"
    static let appTitle = "La app"
    /// Names the summary's year (Fable review 2026-12-23): in January the summary shows the year that just ended, so
    /// «este año» would point at the wrong one.
    static func noSongs(_ year: Int) -> String { "Aún no hay setlists en \(year)." }
    static let nobody = "Nadie todavía."
    static let eyebrow = "Alabanza · Solo admins"
    static let monthNames = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    static let monthInitials = ["E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]

    static func heading(_ year: Int) -> String { "El equipo en \(year)" }

    static func plural(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? one : many }

    static func services(_ n: Int) -> String { plural(n, "servicio", "servicios") }
    static func songs(_ n: Int) -> String { plural(n, "canción distinta", "canciones distintas") }
    static func people(_ n: Int) -> String { plural(n, "persona sirvió", "personas sirvieron") }
    static func times(_ n: Int) -> String { n == 1 ? "1 vez" : "\(n) veces" }
    static func serviceCount(_ n: Int) -> String { "\(n) \(services(n))" }
    static func showAll(_ n: Int) -> String { "Ver las \(n)" }
    static let showLess = "Ver menos"

    static func entered(_ app: YearAppUse) -> String {
        "\(app.activeThisMonth) de \(app.members) entraron este mes"
    }

    /// nil when no aviso has been sent yet.
    static func avisosRead(_ avisos: YearAvisos?) -> String? {
        guard let avisos, avisos.total > 0 else { return nil }
        let percent = Int((Double(avisos.read) / Double(avisos.total) * 100).rounded())
        return "\(percent)% de los avisos se leyeron"
    }

    static func medianWait(_ words: String?) -> String? {
        guard let words, !words.isEmpty else { return nil }
        return "\(words) tardan en abrir un aviso, a la mitad"
    }
}

extension APIClient {
    func yearSummary() async throws -> YearSummaryLoad {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/year-summary", method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return YearSummaryLoad.from(status: status, data: data)
    }
}
