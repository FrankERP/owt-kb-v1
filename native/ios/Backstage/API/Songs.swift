import Foundation
import Observation

/// `GET /api/app/v1/songs` (app/utils/appSongs.ts): the whole catalogue, by title.
struct SongsResponse: Decodable, Equatable, Sendable {
    let songs: [LibrarySong]
}

extension SongsResponse {
    private enum CodingKeys: String, CodingKey { case songs }

    /// One song this build cannot read is dropped, never the whole Biblioteca (Fable review 2026-12-23).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(songs: try c.decodeLossyArray(LibrarySong.self, forKey: .songs))
    }
}

/// `GET /api/app/v1/songs/[slug]`.
struct SongResponse: Decodable, Equatable, Sendable {
    let song: SongDetail
}

struct SongTag: Decodable, Hashable, Sendable {
    let slug: String
    let name: String
}

/// A song as the Biblioteca lists it.
struct LibrarySong: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let slug: String
    /// The Spanish title; the original («Lion and The Lamb») travels apart.
    let title: String
    let original: String?
    let artist: String?
    let key: String?
    let bpm: Int?
    let timeSig: String?
    let cover: String?
    let coverLarge: String?
    let tags: [SongTag]
    /// ISO instant the song joined the catalogue.
    let addedAt: String?
    /// Each artist apart (N-S1 D11), for the «Artista» filter. Absent on an older server: `artistNames`
    /// falls back to the joined line.
    var artists: [String]? = nil

    /// «Lion and The Lamb · Leeland»: what sits under the title.
    var byline: String? {
        let parts = [original, artist].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

struct SongChart: Decodable, Hashable, Sendable {
    let key: String?
    let content: String
    /// Bracketed chords that can be transposed; false = plain text, shown as written.
    let chordPro: Bool
}

struct SongLink: Decodable, Hashable, Sendable {
    let kind: String
    let label: String
    let url: String
}

/// A rehearsal mix as the server lists it: already grouped and sorted the way the web's player
/// shows them. `key` names it to the audio route; there is no address here.
struct SongMix: Decodable, Hashable, Identifiable, Sendable {
    let key: String
    /// «Banda completa», or the track's name.
    let label: String
    /// `full`, an instrument family, or `other`.
    let family: String
    let familyLabel: String
    /// The key it sounds in.
    let tone: String?
    /// The waveform: bar heights, 0–100. Empty when the mix has none.
    let bars: [Int]

    var id: String { key }
}

/// One time the song was played («Últimas veces tocada»).
struct SongPlay: Decodable, Hashable, Identifiable, Sendable {
    /// `YYYY-MM-DD`, a calendar day: never turned into an instant.
    let date: String
    /// The key it was played in; nil when the setlist kept none.
    let key: String?
    /// Who led, as the cards name them; empty when nobody knows.
    let leaders: [String]
    /// The same people as faces. Empty on an older server: the names alone then draw the initials.
    let leads: [AppPerson]
    /// The whole set that day, in its order («Set completo»). Empty on an older server, in a copy kept before it
    /// and for a day whose setlist kept no songs: the play is then not something to tap.
    let songs: [AppSong]

    /// One play per day: a Saturday's service and a Sunday's never share a date.
    var id: String { date }

    private enum CodingKeys: String, CodingKey { case date, key, leaders, leads, songs }

    init(date: String, key: String?, leaders: [String], leads: [AppPerson] = [], songs: [AppSong] = []) {
        self.date = date
        self.key = key
        self.leaders = leaders
        self.leads = leads
        self.songs = songs
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        date = try c.decode(String.self, forKey: .date)
        key = try c.decodeIfPresent(String.self, forKey: .key)
        leaders = try c.decodeIfPresent([String].self, forKey: .leaders) ?? []
        // Extras of the card: a part this build cannot read never loses the play.
        leads = (try? c.decodeLossyArray(AppPerson.self, forKey: .leads)) ?? []
        songs = (try? c.decodeLossyArray(AppSong.self, forKey: .songs)) ?? []
    }

    /// The day's colour, as the service cards wear it.
    var kind: AppService.Kind { ServiceDay.weekday(date) == "sábado" ? .saturday : .sunday }

    /// «Domingo»: the card's title. The date itself when it cannot be read.
    var dayName: String {
        ServiceDay.parse(date) == nil ? date : ServiceDay.weekday(date).capitalizedFirst
    }

    /// «22 de noviembre de 2026», under the title: the leaf beside it has no year.
    var dateLine: String? {
        guard ServiceDay.parse(date) != nil else { return nil }
        let long = ServiceDay.longLabel(date).split(separator: " ", maxSplits: 1)
        return long.count == 2 ? "\(long[1]) de \(date.prefix(4))" : nil
    }

    var faces: [AppPerson] {
        leads.isEmpty ? leaders.map { AppPerson(name: $0, seat: "Lead", photo: nil, mine: false) } : leads
    }

    /// «1 canción», «4 canciones».
    var countLine: String { songs.count == 1 ? "1 canción" : "\(songs.count) canciones" }

    /// «Domingo 20 de diciembre de 2026»: its year too, because the last time may have been long ago.
    var dayLine: String {
        guard ServiceDay.parse(date) != nil else { return date }
        return "\(ServiceDay.longLabel(date).capitalizedFirst) de \(date.prefix(4))"
    }

    /// «Dirigió Gali», «Dirigieron Gali y Hans»; nil when nobody knows who led.
    var leadersLine: String? {
        guard !leaders.isEmpty else { return nil }
        return "\(leaders.count == 1 ? "Dirigió" : "Dirigieron") \(joinNames(leaders))"
    }
}

/// `GET /api/app/v1/songs/[slug]/mixes/[key]`: where one mix's audio lives, asked for at play time.
struct MixAudioResponse: Decodable, Equatable, Sendable {
    let url: String
}

/// One song: its catalogue row plus the lyric, the charts, the links and the mixes. The JSON is flat.
struct SongDetail: Decodable, Hashable, Sendable {
    let song: LibrarySong
    /// The editor's plain format: `# Coro` a heading, a blank line a stanza.
    let lyrics: String?
    let charts: [SongChart]
    let links: [SongLink]
    let mixes: [SongMix]
    /// The family of the person's first instrument: the mix offered first.
    let preferredFamily: String?
    /// The last times it was played, newest first (the server sends five at most).
    let history: [SongPlay]

    private enum CodingKeys: String, CodingKey {
        case lyrics, charts, links, mixes, preferredFamily, history
    }

    init(
        song: LibrarySong, lyrics: String?, charts: [SongChart], links: [SongLink], mixes: [SongMix] = [],
        preferredFamily: String? = nil, history: [SongPlay] = []
    ) {
        self.song = song
        self.lyrics = lyrics
        self.charts = charts
        self.links = links
        self.mixes = mixes
        self.preferredFamily = preferredFamily
        self.history = history
    }

    init(from decoder: Decoder) throws {
        song = try LibrarySong(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lyrics = try c.decodeIfPresent(String.self, forKey: .lyrics)
        charts = try c.decode([SongChart].self, forKey: .charts)
        links = try c.decode([SongLink].self, forKey: .links)
        // Absent on a server from before the mixes: a song with none, never a failed page.
        mixes = try c.decodeIfPresent([SongMix].self, forKey: .mixes) ?? []
        preferredFamily = try c.decodeIfPresent(String.self, forKey: .preferredFamily)
        // Absent on an older server and in a copy kept before it; a row this build cannot read is dropped. Never a
        // reason to lose the song.
        history = (try? c.decodeLossyArray(SongPlay.self, forKey: .history)) ?? []
    }
}

// MARK: Which mixes a page shows (app/utils/rehearsalMixes.ts)

enum Mixes {
    struct Group: Identifiable, Equatable {
        let family: String
        let label: String
        let mixes: [SongMix]
        var id: String { family }
    }

    struct Selection: Equatable {
        /// The key whose mixes are shown; nil when there is nothing to choose between.
        let tone: String?
        /// False when the song's key has no mix and the nearest key stands in.
        let exact: Bool
        let mixes: [SongMix]
    }

    /// The keys a song has mixes in: one spelling per pitch (the first seen), in pitch order.
    static func tones(_ mixes: [SongMix]) -> [String] {
        var byRoot: [Int: String] = [:]
        for mix in mixes {
            guard let tone = mix.tone, let root = Transpose.rootIndex(tone), byRoot[root] == nil else { continue }
            byRoot[root] = tone
        }
        return byRoot.keys.sorted().compactMap { byRoot[$0] }
    }

    /// The web's `mixesForKey`: the mixes in `key` by pitch (a Db mix answers a C# song), else
    /// the nearest key's — a tie between a semitone up and one down goes to the lower. With no
    /// key, or no readable tone anywhere, everything shows and there is nothing to caption.
    static func forKey(_ mixes: [SongMix], key: String?) -> Selection {
        let all = tones(mixes)
        guard let key, let want = Transpose.rootIndex(key), !all.isEmpty else {
            return Selection(tone: nil, exact: true, mixes: mixes)
        }
        var best: (tone: String, root: Int, distance: Int)?
        for tone in all {
            guard let root = Transpose.rootIndex(tone) else { continue }
            // Signed distance around the circle, -6...5.
            let signed = (((root - want) % 12) + 18) % 12 - 6
            let distance = abs(signed)
            if best == nil || distance < best!.distance || (distance == best!.distance && signed < 0) {
                best = (tone, root, distance)
            }
        }
        guard let chosen = best else { return Selection(tone: nil, exact: true, mixes: mixes) }
        let shown = mixes.filter { $0.tone.flatMap(Transpose.rootIndex) == chosen.root }
        return Selection(tone: chosen.tone, exact: chosen.distance == 0, mixes: shown)
    }

    /// The server's order, cut into its families: nothing is sorted again here.
    static func groups(_ mixes: [SongMix]) -> [Group] {
        var out: [Group] = []
        for mix in mixes {
            if let last = out.last, last.family == mix.family {
                out[out.count - 1] = Group(family: last.family, label: last.label, mixes: last.mixes + [mix])
            } else {
                out.append(Group(family: mix.family, label: mix.familyLabel, mixes: [mix]))
            }
        }
        return out
    }

    /// The key whose mixes a page opens on: the service's, when a mix sounds in it; otherwise the song's own, as from
    /// the Biblioteca.
    static func openingKey(_ mixes: [SongMix], playKey: String?, songKey: String?) -> String? {
        guard let playKey, let root = Transpose.rootIndex(playKey),
              mixes.contains(where: { $0.tone.flatMap(Transpose.rootIndex) == root })
        else { return songKey }
        return playKey
    }

    /// The web's `preselectMix`: the first track of the person's family, else the whole band,
    /// else the first mix. A highlight only — nothing plays by itself.
    static func preselected(_ mixes: [SongMix], family: String?) -> SongMix? {
        if let family, let own = mixes.first(where: { $0.family == family }) { return own }
        return mixes.first { $0.family == "full" } ?? mixes.first
    }

    /// «1:05».
    static func clock(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds > 0 else { return "0:00" }
        let whole = Int(seconds.rounded(.down))
        return "\(whole / 60):" + String(format: "%02d", whole % 60)
    }
}

// MARK: The Biblioteca's order and search (app/utils/libraryIndex.ts)

enum Library {
    /// The web's `normalizeText`: case and accents folded, so «Él» files under E.
    static func fold(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: spanish).lowercased()
    }

    private static let spanish = Locale(identifier: "es_MX")

    static func byTitle(_ a: LibrarySong, _ b: LibrarySong) -> Bool {
        let (x, y) = (fold(a.title), fold(b.title))
        return x == y ? a.id < b.id : x < y
    }

    /// A to Z. Each title is folded once and not at every comparison: this runs at each letter typed in the search.
    static func byTitle(_ songs: [LibrarySong]) -> [LibrarySong] {
        let filed: [(title: String, song: LibrarySong)] = songs.map { (fold($0.title), $0) }
        let sorted = filed.sorted { a, b -> Bool in
            if a.title == b.title { return a.song.id < b.song.id }
            return a.title < b.title
        }
        return sorted.map { $0.song }
    }

    struct LetterGroup: Identifiable, Equatable {
        let letter: String
        let songs: [LibrarySong]
        var id: String { letter }
    }

    /// Filed by the folded first letter, «#» last for a title that starts with anything else.
    static func byLetter(_ songs: [LibrarySong]) -> [LetterGroup] {
        var groups: [String: [LibrarySong]] = [:]
        for song in songs {
            let first = fold(song.title).trimmingCharacters(in: .whitespaces).first.map { String($0).uppercased() } ?? ""
            let letter = first.count == 1 && first >= "A" && first <= "Z" ? first : "#"
            groups[letter, default: []].append(song)
        }
        var letters = groups.keys.filter { $0 != "#" }.sorted()
        if groups["#"] != nil { letters.append("#") }
        return letters.map { LetterGroup(letter: $0, songs: byTitle(groups[$0] ?? [])) }
    }

    /// «Recién agregadas»: the last songs to join, newest first; one with no date is never new.
    static func recent(_ songs: [LibrarySong], count: Int = 8) -> [LibrarySong] {
        songs
            .filter { !($0.addedAt ?? "").isEmpty }
            .sorted { a, b in
                let (x, y) = (a.addedAt ?? "", b.addedAt ?? "")
                return x == y ? byTitle(a, b) : x > y
            }
            .prefix(count)
            .map { $0 }
    }

    /// A title or its original containing the query, an artist's word starting with it, or the
    /// key itself; titles that START with it first, then A–Z. When nothing matches, the near misses: every
    /// word typed is a letter or two away from a word of the title, its original or its artist
    /// («grasia» finds «Gracia», «ossana» finds «Hosanna»), which is what the web's fuzzy
    /// search forgives.
    static func search(_ songs: [LibrarySong], _ query: String) -> [LibrarySong] {
        let q = fold(query.trimmingCharacters(in: .whitespaces))
        guard !q.isEmpty else { return byTitle(songs) }
        // A near miss needs enough letters to mean something: «gran» is one letter from «grac».
        let typed = words(q).filter { $0.count >= 5 }.map(sound)
        func rank(_ song: LibrarySong) -> Int? {
            let title = fold(song.title)
            if title.hasPrefix(q) { return 0 }
            if title.contains(q) { return 1 }
            if let original = song.original, fold(original).contains(q) { return 2 }
            if let artist = song.artist,
               fold(artist).split(whereSeparator: { !$0.isLetter && !$0.isNumber }).contains(where: { $0.hasPrefix(q) }) { return 3 }
            if let key = song.key, fold(key) == q { return 4 }
            return nil
        }
        let exact = songs
            .compactMap { song in rank(song).map { (song, $0) } }
            .sorted { a, b in a.1 == b.1 ? byTitle(a.0, b.0) : a.1 < b.1 }
            .map(\.0)
        // Only when nothing matched as typed: a word spelled right should not drag its
        // neighbours in («santo» is not asking for «Santidad»).
        guard exact.isEmpty, !typed.isEmpty else { return exact }
        return songs
            .filter { song in
                let words = Self.words([song.title, song.original ?? "", song.artist ?? ""].joined(separator: " ")).map(sound)
                return typed.allSatisfy { token in words.contains { near(token, $0) } }
            }
            .sorted(by: byTitle)
    }
}

extension Library {
    /// Folded text cut into its words.
    static func words(_ text: String) -> [String] {
        fold(text).split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
    }

    /// A folded word as it sounds in Spanish, so the misspellings people actually make land on
    /// the same letters: a silent first «h», «v» for «b», «z» and a soft «c» for «s», «ll» for
    /// «y», and a doubled letter once.
    static func sound(_ word: String) -> String {
        var letters = Array(word)
        if letters.first == "h", letters.count > 1 { letters.removeFirst() }
        var out = ""
        var i = 0
        while i < letters.count {
            let (ch, next) = (letters[i], i + 1 < letters.count ? letters[i + 1] : nil)
            switch ch {
            case "v": out.append("b")
            case "z": out.append("s")
            case "c" where next == "e" || next == "i": out.append("s")
            case "l" where next == "l":
                out.append("y")
                i += 1
            default: out.append(ch)
            }
            i += 1
        }
        // A doubled letter sounds once («Hosanna», and whatever the thumb doubled).
        var once = ""
        for ch in out where once.last != ch { once.append(ch) }
        return once
    }

    /// The typed word against the start of a real one, both as they sound: one wrong letter forgiven, two from eight
    /// letters up. The first letter has to be right, or everything is near everything.
    static func near(_ typed: String, _ word: String) -> Bool {
        guard typed.first == word.first else { return false }
        let allowed = typed.count >= 8 ? 2 : 1
        // The word's start, as long as what was typed or a letter either way (a letter left
        // out or doubled moves the end by one), and never past the word's own end.
        return Set([typed.count - 1, typed.count, typed.count + 1].map { min($0, word.count) }).contains { length in
            distance(typed, String(word.prefix(length)), limit: allowed) <= allowed
        }
    }

    /// Edit distance (a letter changed, added or dropped), abandoned once every path is over `limit`.
    static func distance(_ a: String, _ b: String, limit: Int) -> Int {
        let (x, y) = (Array(a), Array(b))
        if abs(x.count - y.count) > limit { return limit + 1 }
        guard !x.isEmpty, !y.isEmpty else { return max(x.count, y.count) }
        var row = Array(0...y.count)
        for i in 1...x.count {
            var next = [i] + Array(repeating: 0, count: y.count)
            for j in 1...y.count {
                next[j] = min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (x[i - 1] == y[j - 1] ? 0 : 1))
            }
            if (next.min() ?? 0) > limit { return limit + 1 }
            row = next
        }
        return row[y.count]
    }
}

// MARK: Transposing (app/utils/transpose.ts)

enum Transpose {
    /// One name per pitch, for a note with no key to be read in (the web's `DISPLAY_NOTES`).
    static let notes = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]

    private static let index: [String: Int] = [
        "C": 0, "B#": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "Fb": 4, "F": 5, "E#": 5,
        "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11, "Cb": 11,
    ]

    /// `^([A-G][b#]?)(.*)`: the root and whatever follows it (quality, extensions). A real ♭ or ♯ typed in the source
    /// reads as its letter.
    private static func split(_ token: String) -> (root: String, rest: String)? {
        guard let first = token.first, ("A"..."G").contains(first) else { return nil }
        let rest = token.dropFirst()
        switch rest.first {
        case "b"?, "♭"?: return (String(first) + "b", String(rest.dropFirst()))
        case "#"?, "♯"?: return (String(first) + "#", String(rest.dropFirst()))
        default: return (String(first), String(rest))
        }
    }

    // What a bracket holds. People also write «[Coro]», «[Final]» or «[x2]» over a line, and half of those words start
    // with a note's letter: only what reads as a chord to its last character is one, so no word is ever transposed.
    // The same rule and the same test table on the three apps.

    private static let qualityWords = [
        "maj", "Maj", "min", "dim", "aug", "sus", "add", "omit", "alt", "no", "ma", "mi", "m", "M",
    ]

    private static func isDigit(_ c: Character?) -> Bool { c.map { ("0"..."9").contains($0) } ?? false }

    /// Whatever follows a chord's root: its words, its numbers and any mark that is no letter («m7(b5)», «sus4», «*»).
    private static func isQuality(_ rest: Substring) -> Bool {
        guard let next = rest.first else { return true }
        if qualityWords.contains(where: { rest.hasPrefix($0) && isQuality(rest.dropFirst($0.count)) }) { return true }
        let after = rest.dropFirst()
        switch next {
        // «Co7» is diminished; «Do» and «Coro» are words.
        case "o": return after.first == "7" && isQuality(after)
        case "b": return isDigit(after.first) && isQuality(after)
        default: return ("°ºøΔ△".contains(next) || !(next.isLetter || next.isWhitespace || next == "/")) && isQuality(after)
        }
    }

    private static func isChord(_ piece: String) -> Bool {
        let sides = piece.components(separatedBy: "/")
        func named(_ side: String) -> Bool { split(side).map { isQuality(Substring($0.rest)) } ?? false }
        // «C6/9»: a number after the slash is no bass, and «G/» leaves it empty.
        return named(sides[0]) && sides.dropFirst().allSatisfy { side in named(side) || !side.contains(where: \.isLetter) }
    }

    /// What may stand beside a chord: marks («-», «//»), how many times («x2», «2x», «x 2») and the end of the chord
    /// before it, typed apart («D (add9)», «D no3»).
    private static func isMark(_ piece: String) -> Bool {
        if !piece.contains(where: \.isLetter) { return true }
        let times = piece.lowercased().replacingOccurrences(of: "×", with: "x")
            .trimmingCharacters(in: CharacterSet(charactersIn: "()"))
        if times.filter({ $0 == "x" }).count == 1, times.hasPrefix("x") || times.hasSuffix("x"),
           times.allSatisfy({ $0 == "x" || isDigit($0) }) { return true }
        return piece.contains(where: isDigit) && isQuality(Substring(piece))
    }

    /// A bracket cut into its pieces and what stands between them: a space, a bar, and a dash, a comma or a parenthesis
    /// right before a chord. Joined again they are the bracket, letter by letter.
    private static func pieces(_ bracket: String) -> [String] {
        let typed = Array(bracket)
        func cuts(_ at: Int) -> Bool {
            if typed[at].isWhitespace || typed[at] == "|" { return true }
            var i = at
            while i < typed.count, "-–—,(".contains(typed[i]) { i += 1 }
            return i > at && i < typed.count && "ABCDEFG".contains(typed[i])
        }
        var out: [String] = []
        var between: Bool?
        for i in typed.indices {
            let cut = cuts(i)
            if cut == between { out[out.count - 1].append(typed[i]) } else { out.append(String(typed[i])) }
            between = cut
        }
        return out
    }

    /// A bracket is chords only when one of its pieces is a chord and every other is one too or stands beside one: «G»,
    /// «G D x2», «Am - G», «G | D», and never «Coro», «G Coro», «N.C.» or «x2».
    static func isChords(_ bracket: String) -> Bool {
        let typed = pieces(bracket).filter { !$0.allSatisfy(\.isWhitespace) }
        return typed.contains(where: isChord) && typed.allSatisfy { isChord($0) || isMark($0) }
    }

    static func rootIndex(_ key: String) -> Int? {
        split(key).flatMap { index[$0.root] }
    }

    static func note(at i: Int) -> String {
        notes[((i % 12) + 12) % 12]
    }

    /// One key under two spellings: `C#` and `Db` are, `A` and `Am` are not. Words the transposer cannot read
    /// («Do») compare as written.
    static func same(_ a: String, _ b: String) -> Bool {
        guard let x = split(a), let y = split(b), let i = index[x.root], let j = index[y.root] else { return a == b }
        return i == j && x.rest == y.rest
    }

    // Spelling (ADR-0101). A pitch has two names and the key says which is right: the same black key is G♯ in E and
    // A♭ in E♭. A moved chord is named by what it does in the key that sounds: its root by its degree, its bass by
    // the chord above it (the third of A is C♯, in F too). A chart at rest keeps what its author typed.

    /// The name each key goes by, by pitch: the one with fewer accidentals.
    private static let majorKeys = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
    private static let minorKeys = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]

    private static let letters = ["C", "D", "E", "F", "G", "A", "B"]
    private static let letterPitch = [0, 2, 4, 5, 7, 9, 11]
    /// Semitones above the tonic, as letters above it: for a chord's root.
    private static let degree = [0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6]
    /// The same for a diminished chord: a leading note, so the raised degree and never the lowered one.
    private static let diminishedDegree = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]
    private static let diatonic: Set<Int> = [0, 2, 4, 5, 7, 9, 11]
    private static let plainOutsideTheScale: Set<String> = ["Cb", "Fb", "E#", "B#"]

    private struct Scale {
        let letter: Int
        let pitch: Int
    }

    private static func mod(_ n: Int, _ size: Int) -> Int { ((n % size) + size) % size }

    private static func isMinor(_ quality: String) -> Bool { quality.hasPrefix("m") && !quality.hasPrefix("maj") }

    private static func isDiminished(_ written: String) -> Bool {
        let quality = written.replacingOccurrences(of: "♭", with: "b")
        if ["dim", "°", "º", "ø", "o7"].contains(where: { quality.hasPrefix($0) }) || quality == "o" { return true }
        return ["mb5", "m7b5", "m(b5", "m7(b5", "m-5", "m7-5"].contains { quality.hasPrefix($0) }
    }

    /// The pitch written with this letter; nil when it would take a double accidental.
    private static func named(letter: Int, pitch: Int) -> String? {
        let l = mod(letter, 7)
        switch mod(pitch - letterPitch[l], 12) {
        case 0: return letters[l]
        case 1: return letters[l] + "#"
        case 11: return letters[l] + "b"
        default: return nil
        }
    }

    private static func letter(of name: String) -> Int { letters.firstIndex(of: String(name.prefix(1))) ?? 0 }

    /// Where the key's major scale starts: its own tonic, or the relative major's for a minor key.
    private static func scale(of key: String) -> Scale? {
        guard let parts = split(key), let pitch = index[parts.root] else { return nil }
        let start = letter(of: parts.root)
        return isMinor(parts.rest) ? Scale(letter: start + 2, pitch: mod(pitch + 3, 12)) : Scale(letter: start, pitch: pitch)
    }

    private static func inKey(_ pitch: Int, _ scale: Scale, leading: Bool = false) -> String {
        let interval = mod(pitch - scale.pitch, 12)
        let steps = (leading ? diminishedDegree : degree)[interval]
        guard let name = named(letter: scale.letter + steps, pitch: pitch) else { return note(at: pitch) }
        // Outside the scale a white key keeps its plain name: «E» in a chart in D♭, never «F♭».
        return !diatonic.contains(interval) && plainOutsideTheScale.contains(name) ? note(at: pitch) : name
    }

    /// The bass of a slash chord: a note of the chord is spelled from its root, any other from the key.
    private static func bass(_ pitch: Int, under root: String, _ quality: String, _ scale: Scale) -> String {
        let third = isMinor(quality) || isDiminished(quality) ? 3 : 4
        let above: Int
        switch mod(pitch - (index[root] ?? 0), 12) {
        case third: above = 2
        case 7: above = 4
        case 10, 11: above = 6
        default: return inKey(pitch, scale)
        }
        return named(letter: letter(of: root) + above, pitch: pitch) ?? note(at: pitch)
    }

    /// At rest a key keeps the spelling it was written in (`Db` stays `Db`); moved, it takes the name that key goes by.
    static func key(_ key: String, by semitones: Int) -> String {
        guard semitones % 12 != 0, let parts = split(key), let i = index[parts.root] else { return key }
        return (isMinor(parts.rest) ? minorKeys : majorKeys)[mod(i + semitones, 12)] + parts.rest
    }

    /// Whether going from one shift to another is heard as going up, by the shorter way round: from ten half tones to
    /// none (a chart in A opened in G, taken back to A) is up two.
    static func rises(from: Int, to: Int) -> Bool { (1...5).contains(mod(to - from, 12)) }

    /// The smallest capo that lets a guitar play the sounding key with open shapes (C, A, G, E,
    /// D): fret 0 when the key is already one of them. The web's `capoSuggestion`.
    static func capo(sounding index: Int) -> (fret: Int, shape: String)? {
        let open = [0, 9, 7, 4, 2]
        for fret in 0...11 {
            let shape = ((index - fret) % 12 + 12) % 12
            if open.contains(shape) { return (fret, notes[shape]) }
        }
        return nil
    }

    /// What a bracket holds, moved by `semitones` and written as `sounding`, the key that then sounds (`key`'s answer),
    /// writes it. Several chords in one bracket all move; words stay as they were typed. With no key to go by, one name
    /// per pitch.
    static func chord(_ bracket: String, by semitones: Int, sounding: String?) -> String {
        guard semitones % 12 != 0, isChords(bracket) else { return bracket }
        let scale = sounding.flatMap { Self.scale(of: $0) }
        return pieces(bracket).map { isChord($0) ? moved($0, by: semitones, in: scale) : $0 }.joined()
    }

    /// Each side of a slash chord moves on its own: `G/B` up two is `A/C#`.
    private static func moved(_ chord: String, by semitones: Int, in scale: Scale?) -> String {
        var above: (root: String, quality: String)?
        return chord.components(separatedBy: "/").enumerated().map { place, part in
            guard let parts = split(part), let i = index[parts.root] else { return part }
            let pitch = mod(i + semitones, 12)
            let name: String
            if let scale {
                if let above {
                    name = bass(pitch, under: above.root, above.quality, scale)
                } else {
                    name = inKey(pitch, scale, leading: isDiminished(parts.rest))
                }
            } else {
                name = note(at: pitch)
            }
            if place == 0 { above = (name, parts.rest) }
            return name + parts.rest
        }.joined(separator: "/")
    }

    // How a key and a chord are SHOWN (app/utils/formatKey.ts): «B♭» and «F♯m», real symbols (Frank, 2026-10-22:
    // «Prefiero B♭»). The stored spelling stays the identity everywhere a key is compared or sent.

    /// The name a key goes by, however it was stored: `C#` is «Db», `Abm` is «G#m», `Gb` is «F#» (ADR-0101), so one key
    /// never reads two ways on two screens. What is no single key («Modal», `D/F#`) stays as written.
    private static func usual(_ key: String) -> String {
        let key = key.trimmingCharacters(in: .whitespaces)
        guard let parts = split(key.prefix(1).uppercased() + key.dropFirst()), let i = index[parts.root],
              isQuality(Substring(parts.rest))
        else { return key }
        return (isMinor(parts.rest) ? minorKeys : majorKeys)[i] + parts.rest
    }

    /// A key for the screen: `Bb` is «B♭», `C#` is «D♭», `D/F#` is «D/F♯».
    static func shown(_ key: String) -> String { typed(usual(key)) }

    /// A key in the very spelling it was typed in, for the one place that is chosen: the song's editor.
    static func typed(_ key: String) -> String {
        key.trimmingCharacters(in: .whitespaces).components(separatedBy: "/").map { part in
            guard let parts = split(part.prefix(1).uppercased() + part.dropFirst()) else { return part }
            return symbols(parts.root) + parts.rest
        }.joined(separator: "/")
    }

    /// What a bracket holds, for the screen: each chord with its root, its bass and its altered notes (`C#m7b5` is
    /// «C♯m7♭5»). Words stay as typed.
    static func shownChord(_ bracket: String) -> String {
        guard isChords(bracket) else { return bracket }
        return pieces(bracket).map { isChord($0) ? symbolled($0) : $0 }.joined()
    }

    private static func symbolled(_ chord: String) -> String {
        chord.components(separatedBy: "/").map { part in
            guard let parts = split(part) else { return part }
            var out = symbols(parts.root)
            let rest = Array(parts.rest)
            for (i, character) in rest.enumerated() {
                let alters = (character == "b" || character == "#") && i + 1 < rest.count && ("0"..."9").contains(rest[i + 1])
                out += alters ? symbols(String(character)) : String(character)
            }
            return out
        }.joined(separator: "/")
    }

    /// A key for VoiceOver, under the same name it is shown: «B bemol», «F sostenido menor».
    static func spoken(_ key: String) -> String {
        usual(key).components(separatedBy: "/").map { part in
            guard let parts = split(part), index[parts.root] != nil else { return part }
            let accidental = parts.root.hasSuffix("b") ? " bemol" : parts.root.hasSuffix("#") ? " sostenido" : ""
            return String(parts.root.prefix(1)) + accidental + (parts.rest == "m" ? " menor" : parts.rest)
        }.joined(separator: " sobre ")
    }

    private static func symbols(_ root: String) -> String {
        root.replacingOccurrences(of: "b", with: "♭").replacingOccurrences(of: "#", with: "♯")
    }
}

// MARK: The key a song opens in (ChordChart.tsx's `defaultKey`)

/// The chart on screen and how far its chords are moved.
struct ChartChoice: Equatable, Sendable {
    /// Its place in the song's list.
    let chart: Int
    /// The key it was written in when it was chosen; nil when nobody wrote one.
    let written: String?
    let semitones: Int
}

enum ChartOpening {
    static func written(_ chart: SongChart, songKey: String?) -> String? { chart.key ?? songKey }

    /// What a song opens on. From a setlist, in the key the team plays it in: a chart written in that key as it is
    /// (`C#` and `Db` are one), else the first ChordPro chart moved there. A plain-text chart cannot be moved and
    /// shows as written. With no service key (the Biblioteca), the first chart as written.
    static func choice(charts: [SongChart], songKey: String?, playKey: String?) -> ChartChoice {
        let asWritten = ChartChoice(chart: 0, written: charts.first.flatMap { written($0, songKey: songKey) }, semitones: 0)
        guard let playKey, let target = Transpose.rootIndex(playKey) else { return asWritten }
        let keys = charts.map { written($0, songKey: songKey) }
        let roots = keys.map { $0.flatMap(Transpose.rootIndex) }
        if let same = roots.firstIndex(where: { $0 == target }) {
            return ChartChoice(chart: same, written: keys[same], semitones: 0)
        }
        for (index, chart) in charts.enumerated() where chart.chordPro {
            guard let root = roots[index] else { continue }
            return ChartChoice(chart: index, written: keys[index], semitones: ((target - root) % 12 + 12) % 12)
        }
        return asWritten
    }

    /// How far this chart is moved to be back where ↺ takes it: the service's key, or the written one outside of a service.
    static func home(written: String?, playKey: String?) -> Int {
        guard let from = written.flatMap(Transpose.rootIndex), let to = playKey.flatMap(Transpose.rootIndex) else { return 0 }
        return ((to - from) % 12 + 12) % 12
    }

    /// A choice made earlier still names the same chart: the song may have been edited, or read again, since.
    static func fits(_ choice: ChartChoice, charts: [SongChart], songKey: String?) -> Bool {
        charts.indices.contains(choice.chart) && written(charts[choice.chart], songKey: songKey) == choice.written
    }

    /// The chart and key on screen: what was picked, while it still fits, else what the song opens on. The page, its
    /// head and Atril all ask here, so the three always name one key.
    static func shown(charts: [SongChart], songKey: String?, playKey: String?, picked: ChartChoice?) -> ChartChoice {
        if let picked, fits(picked, charts: charts, songKey: songKey) { return picked }
        return choice(charts: charts, songKey: songKey, playKey: playKey)
    }

    /// The key a player reads in, from the chart on screen: moved with it, and its written one when it is plain text,
    /// which cannot be moved. Nil with no chart, or one nobody wrote a key on.
    static func sounding(_ detail: SongDetail, playKey: String?, picked: ChartChoice?) -> String? {
        guard !detail.charts.isEmpty else { return nil }
        let now = shown(charts: detail.charts, songKey: detail.song.key, playKey: playKey, picked: picked)
        return now.written.map { Transpose.key($0, by: now.semitones) }
    }

    /// The key pill in a song's head: the one that sounds, moving with the chart's, and for «orig.» the song's own when
    /// it was opened in a service's key, else the one its chart is written in, which the stepper goes back to. With no
    /// chart that moves it is the key the team plays the song in, which nothing else on the page would say.
    static func head(_ detail: SongDetail, playKey: String?, picked: ChartChoice?) -> (key: String?, original: String?) {
        let own = detail.song.key
        guard !detail.charts.isEmpty else { return (playKey ?? own, own) }
        let now = shown(charts: detail.charts, songKey: own, playKey: playKey, picked: picked)
        guard detail.charts[now.chart].chordPro, let written = now.written, Transpose.rootIndex(written) != nil else {
            return (playKey ?? own, own)
        }
        return (Transpose.key(written, by: now.semitones), playKey == nil ? written : own ?? written)
    }
}

/// The chart and key a person picked on a song, remembered while the app stays open. Filed by the song AND the key it
/// was opened to be played in: the same song in another service, in another key, or from the Biblioteca (no service
/// key) opens in its own, never in what was picked for this one. The song's page and Atril both read it, so a key moved
/// in one shows in the other.
@MainActor
@Observable
final class SongKeyMemory {
    private struct Place: Hashable {
        let slug: String
        /// The service's key by pitch, so `Db` and `C#` are one place; nil from the Biblioteca.
        let playKey: String?

        init(slug: String, playKey: String?) {
            self.slug = slug
            self.playKey = playKey.map { key in Transpose.rootIndex(key).map(Transpose.note(at:)) ?? key }
        }
    }

    private var picked: [Place: ChartChoice] = [:]

    init() {}

    func choice(slug: String, playKey: String?) -> ChartChoice? { picked[Place(slug: slug, playKey: playKey)] }

    func remember(_ choice: ChartChoice, slug: String, playKey: String?) {
        picked[Place(slug: slug, playKey: playKey)] = choice
    }

    func clear() { picked = [:] }
}

// MARK: A chart's lines (ChordChart.tsx's `parseLine`)

struct ChordSegment: Equatable {
    let chord: String?
    let lyric: String
}

enum ChartLine: Equatable {
    /// `# Coro`.
    case heading(String)
    case blank
    /// Words with no chord over them.
    case text(String)
    /// `[G]Santo [D]santo`: each chord over the words that follow it.
    case chords([ChordSegment])
}

enum ChordPro {
    static func lines(_ content: String) -> [ChartLine] {
        content.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n").map { line in
            if line.hasPrefix("# ") { return .heading(String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)) }
            if line.trimmingCharacters(in: .whitespaces).isEmpty { return .blank }
            let parsed = segments(line)
            return parsed.contains { $0.chord != nil } ? .chords(parsed) : .text(line)
        }
    }

    /// A chord line as its words alone, for someone reading without chords; a line that was
    /// only chords (an intro) has nothing left to read and leaves no gap behind.
    static func wordsOnly(_ line: ChartLine) -> ChartLine? {
        guard case .chords(let segments) = line else { return line }
        let words = segments.map(\.lyric).joined()
        return words.trimmingCharacters(in: .whitespaces).isEmpty ? nil : .text(words)
    }

    /// There are chords to hide: a chart whose brackets only name its sections has none.
    static func hasChords(_ content: String) -> Bool {
        lines(content).contains { line in
            guard case .chords(let segments) = line else { return false }
            return segments.contains { $0.chord.map(Transpose.isChords) ?? false }
        }
    }

    /// The chart's lines as they are drawn: whole, or without their chords.
    static func lines(_ content: String, chords: Bool) -> [ChartLine] {
        chords ? lines(content) : lines(content).compactMap(wordsOnly)
    }

    static func segments(_ line: String) -> [ChordSegment] {
        guard let firstBracket = line.firstIndex(of: "[") else { return [ChordSegment(chord: nil, lyric: line)] }
        var out: [ChordSegment] = []
        if firstBracket > line.startIndex {
            out.append(ChordSegment(chord: nil, lyric: String(line[..<firstBracket])))
        }
        var i = firstBracket
        while i < line.endIndex {
            let open = line.index(after: i)
            // A bracket that never closes, or closes on nothing, is not a chord: skip to the next.
            guard open < line.endIndex,
                  let close = line[open...].firstIndex(of: "]"),
                  close > open
            else {
                guard open < line.endIndex, let next = line[open...].firstIndex(of: "[") else { break }
                i = next
                continue
            }
            let lyricStart = line.index(after: close)
            let lyricEnd = line[lyricStart...].firstIndex(of: "[") ?? line.endIndex
            out.append(ChordSegment(chord: String(line[open..<close]), lyric: String(line[lyricStart..<lyricEnd])))
            i = lyricEnd
        }
        return out
    }
}
