import Foundation

// «Ensayar el setlist», the web's `PracticePlaylistButton` and Android's Rehearsal.kt: a service's rehearsal mixes one after
// another, or its videos as a YouTube list. The server picks each song's mix (`app/utils/appRehearsal.ts`), so the web and
// both apps can never choose differently. `native/contract/rehearsal.json` holds an answer.

/// `GET /api/app/v1/services/[roleId]/rehearsal?date=`.
struct RehearsalResponse: Decodable, Equatable, Sendable {
    let rehearsal: Rehearsal
}

struct Rehearsal: Decodable, Equatable, Sendable {
    /// How many songs the set has.
    let songs: Int
    /// The whole band's mix of each song.
    let full: RehearsalRun
    /// The person's own instrument that day, louder than the band; nil when they play none that has mixes.
    let mine: RehearsalRun?
    /// On YouTube: the videos with the words, and the musical references.
    let letras: RehearsalList?
    let musica: RehearsalList?
}

struct RehearsalRun: Decodable, Equatable, Sendable {
    let tracks: [RehearsalTrack]
    /// The songs with no mix, by title.
    let skipped: [String]
    /// «Guitarra eléctrica», for the person's own.
    var label: String? = nil
}

struct RehearsalTrack: Decodable, Equatable, Sendable {
    let slug: String
    /// Names the mix to the audio door. Never an address.
    let key: String
    let title: String
    let label: String
    let artist: String?
    let cover: String?
    let tone: String?
    /// The service's key, only when it has no mix and `tone` stands in.
    let wanted: String?
    let bars: [Int]

    @MainActor var mix: MixPlayer.Track {
        MixPlayer.Track(slug: slug, mixKey: key, title: title, label: label, artist: artist, cover: cover, bars: bars, tone: tone)
    }
}

struct RehearsalList: Decodable, Equatable, Sendable {
    let url: String
    let count: Int
}

enum RehearsalLoad: Equatable {
    case loading
    case loaded(Rehearsal)
    case failed(String)
}

/// Every word of the sheet and of the run, the same on Android (`RehearsalCopy`).
enum RehearsalCopy {
    static let title = "Ensayar el setlist"
    static let play = "Escuchar de corrido"
    static let youtube = "Abrir como lista en YouTube"
    static let full = "Banda completa"
    static let mine = "Tu instrumento al frente"
    static let letras = "Video con letra"
    static let musica = "Referencia"
    static let noMixes = "Ninguna canción de este setlist tiene mezcla."
    static let noVideos = "Ninguna canción de este setlist tiene video."
    static let gone = "Este servicio ya no está publicado."
    static let missed = "No se pudo reproducir"

    /// «6 canciones», or «5 de 6 canciones» when some have none.
    static func count(_ have: Int, of all: Int) -> String {
        if have < all { return "\(have) de \(all) canciones" }
        return all == 1 ? "1 canción" : "\(all) canciones"
    }

    /// «Sin mezcla, se salta: Alba.».
    static func skipped(_ titles: [String]) -> String? {
        guard !titles.isEmpty else { return nil }
        return "Sin mezcla, \(titles.count == 1 ? "se salta" : "se saltan"): \(joinNames(titles))."
    }

    /// The songs that sound in another key: nobody should find out with the guitar in hand.
    static func otherKeys(_ run: RehearsalRun) -> String? {
        let away = run.tracks.compactMap { track -> String? in
            guard let wanted = track.wanted, let tone = track.tone else { return nil }
            return "\(track.title) (\(Transpose.shown(tone)) en vez de \(Transpose.shown(wanted)))"
        }
        return away.isEmpty ? nil : "En otro tono: \(joinNames(away))."
    }

    /// Under the title in the bar: «2 de 6 · Banda completa».
    @MainActor static func caption(_ track: MixPlayer.Track, in run: MixPlayer.Run?) -> String {
        [run?.place, track.label].compactMap { $0 }.joined(separator: " · ")
    }
}
