import Foundation

// «Ver tonos» in a lead's proposal (Frank, 2026-12-27): the keys a song was played in with how many times each, and
// when the leads of this service led it, in which key and with whom. The server counts (`app/utils/songKeyHistory.ts`,
// `GET /api/app/v1/songs/key-history`), so the web and both apps can never count differently. The words are that
// file's `songKeyHistoryCopy`, checked against `native/contract/song-key-history.json`.

struct SongKeyHistory: Decodable, Equatable, Sendable {
    struct Key: Decodable, Equatable, Sendable {
        let key: String
        let count: Int
        /// How many of the latest plays in a row were in it; 0 when it is not the latest key, or the only one.
        let run: Int
    }

    /// One day someone led it.
    struct Play: Decodable, Equatable, Sendable {
        /// Nil when that setlist kept none.
        let key: String?
        /// `YYYY-MM-DD`, a calendar day.
        let date: String
        let with: [String]
    }

    struct Led: Decodable, Equatable, Sendable {
        /// Newest first, a few of them.
        let plays: [Play]
        /// The older ones, only counted.
        let more: Int
    }

    /// Whoever leads this service with the reader and has led the song.
    struct Partner: Decodable, Equatable, Sendable {
        let name: String
        let plays: [Play]
        let more: Int
        var led: Led { Led(plays: plays, more: more) }
    }

    /// The last time each of them led it was in a different key.
    struct Apart: Decodable, Equatable, Sendable {
        let mine: String
        let name: String
        let theirs: String
    }

    let slug: String?
    let total: Int
    /// Plays with no key stored.
    let unkeyed: Int
    /// Plays that say who led: only services since April 2026 do.
    let known: Int
    /// Most played first.
    let keys: [Key]
    let mine: Led
    let partners: [Partner]
    let apart: Apart?
}

/// The web's `songKeyHistoryCopy`, word for word.
enum SongKeyHistoryCopy {
    static let never = "Aún no se toca aquí"
    static let button = "Ver tonos"
    static let done = "Listo"
    static let plays = "Ver las últimas veces tocada"

    /// «Tú» apart: it wears its green.
    static let mine = "Cuando dirigiste"
    static let you = "tú"

    static func partner(_ name: String) -> String { "\(name), que dirige contigo" }
    /// Around the two keys, which wear the key's rose.
    static func apart(_ name: String) -> [String] { ["La última vez tú la dirigiste en ", " y \(name) en ", "."] }

    static func times(_ n: Int) -> String { n == 1 ? "1 vez" : "\(n) veces" }
    static func title(_ h: SongKeyHistory) -> String { "Se ha tocado \(times(h.total))" }

    /// Beside a key's count: the latest run says more than the original, which the head already names.
    static func tag(run: Int, original: Bool) -> String? {
        run > 1 ? "las últimas \(run)" : original ? "original" : nil
    }

    static func unkeyed(_ h: SongKeyHistory) -> String? {
        switch h.unkeyed {
        case 0: nil
        case 1: "1 vez no tiene tono guardado."
        default: "\(h.unkeyed) veces no tienen tono guardado."
        }
    }

    /// «15 nov 2026, con Ximena».
    static func play(_ p: SongKeyHistory.Play) -> String {
        let leaf = ServiceDay.leaf(p.date)
        let day = leaf.day.isEmpty ? p.date : "\(leaf.day) \(leaf.month) \(p.date.prefix(4))"
        return p.with.isEmpty ? day : "\(day), con \(joinNames(p.with))"
    }

    static func more(_ n: Int) -> String? { n > 0 ? "y \(times(n)) más" : nil }

    /// Under «Cuando dirigiste tú» when no play lists the reader: as far as we know, never «nunca».
    static func notMine(_ h: SongKeyHistory) -> String {
        if h.known == 0 { return "No sabemos quién la dirigió: eso se guarda desde abril de 2026." }
        let seen = h.known == 1
            ? "No apareces en la vez que sabemos quién dirigió."
            : "No apareces en las \(h.known) veces que sabemos quién dirigió."
        let rest = h.total - h.known
        if rest == 0 { return seen }
        return "\(seen) \(rest == 1 ? "De la otra" : "De las otras \(rest)") no hay dato."
    }

    /// Where the leaders' data ends; nil when it covers every play, or none (`notMine` says that one).
    static func foot(_ h: SongKeyHistory) -> String? {
        h.known == 0 || h.known == h.total
            ? nil
            : "Quién dirigió se guarda desde abril de 2026: lo sabemos en \(h.known) de las \(h.total) veces."
    }
}
