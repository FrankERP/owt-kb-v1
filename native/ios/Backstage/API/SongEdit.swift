import Foundation

// «Canciones» on the iPhone (N-S1, spec docs/superpowers/specs/2026-12-10-native-songs-design.md):
// create, edit and delete songs from the Biblioteca through the doors under /api/app/v1/admin/songs,
// which call the web's one song writer (app/utils/songSaveCommit.ts). Everything here is pure so the
// tests can pin it: the reads, the form, the ops it sends (one whole value per field the person
// changed, D3), the three-way rebase (D4), the client checks (A3) and the Biblioteca's filters (D11).

// MARK: Reads (D7)

/// `GET /api/app/v1/admin/songs/[songId]`.
struct SongEditorRead: Decodable, Equatable, Sendable {
    struct Artist: Codable, Hashable, Sendable {
        let id: String
        let name: String
    }

    struct Chart: Decodable, Hashable, Sendable {
        let chartKey: String?
        let key: String
        let content: String
    }

    struct Link: Decodable, Hashable, Sendable {
        let label: String
        let url: String
    }

    struct Tutorial: Decodable, Hashable, Sendable {
        let title: String
        let url: String
    }

    struct Song: Decodable, Equatable, Sendable {
        let id: String
        let rev: String
        let slug: String
        let title: String
        let artists: [Artist]
        /// The old free-text artist, shown as a hint when the song names no author.
        let legacyArtist: String
        let key: String
        let bpm: String
        let timeSig: String
        let lyrics: String
        /// False when the lyric has formatting only Studio edits: shown, never sent.
        let lyricsEditable: Bool
        let charts: [Chart]
        let links: [Link]
        let tutorials: [Tutorial]
        let musicalReferenceUrl: String
        let lyricsVideoUrl: String
        let tagIds: [String]
    }

    let song: Song
    let studioDraft: Bool
    let canDelete: Bool
    let rehearsal: Bool
    /// How many services or proposals use it (A1): above 0 the delete is refused, so it is not offered.
    let usedBy: Int
}

/// `GET /api/app/v1/admin/songs/catalog`.
struct SongCatalogRead: Decodable, Equatable, Sendable {
    struct Tag: Codable, Hashable, Sendable, Identifiable {
        let id: String
        let name: String
        let slug: String
    }

    struct Author: Decodable, Hashable, Sendable, Identifiable {
        let id: String
        let name: String
    }

    let tags: [Tag]
    let authors: [Author]
    let withoutLyrics: [String]
}

/// `POST /api/app/v1/admin/songs/tags`.
struct SongTagAnswer: Decodable, Equatable, Sendable {
    let tag: SongCatalogRead.Tag
}

// MARK: The wire (D3)

/// One op per field the person changed, each a whole value.
enum SongEditOp: Equatable, Encodable, Sendable {
    struct ChartRow: Equatable, Encodable, Sendable {
        let chartKey: String?
        let key: String
        let content: String
    }

    enum ArtistItem: Equatable, Encodable, Sendable {
        case id(String)
        case name(String)

        private enum Keys: String, CodingKey { case id, name }

        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            switch self {
            case .id(let id): try c.encode(id, forKey: .id)
            case .name(let name): try c.encode(name, forKey: .name)
            }
        }
    }

    struct LinkRow: Equatable, Encodable, Sendable {
        let label: String
        let url: String
    }

    struct TutorialRow: Equatable, Encodable, Sendable {
        let title: String
        let url: String
    }

    case set(field: String, value: String)
    case lyricsAll(String)
    case charts([ChartRow])
    case artists([ArtistItem])
    case tags([String])
    case links([LinkRow])
    case tutorials([TutorialRow])

    private enum Keys: String, CodingKey { case op, field, value, text, list, ids, rows }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .set(let field, let value):
            try c.encode("set", forKey: .op)
            try c.encode(field, forKey: .field)
            try c.encode(value, forKey: .value)
        case .lyricsAll(let text):
            try c.encode("lyricsAll", forKey: .op)
            try c.encode(text, forKey: .text)
        case .charts(let list):
            try c.encode("charts", forKey: .op)
            try c.encode(list, forKey: .list)
        case .artists(let list):
            try c.encode("artists", forKey: .op)
            try c.encode(list, forKey: .list)
        case .tags(let ids):
            try c.encode("tags", forKey: .op)
            try c.encode(ids, forKey: .ids)
        case .links(let rows):
            try c.encode("links", forKey: .op)
            try c.encode(rows, forKey: .rows)
        case .tutorials(let rows):
            try c.encode("tutorials", forKey: .op)
            try c.encode(rows, forKey: .rows)
        }
    }
}

struct SongPatchBody: Encodable, Equatable, Sendable {
    let rev: String
    let edits: [SongEditOp]
}

struct SongCreateBody: Encodable, Equatable, Sendable {
    let createKey: String
    let edits: [SongEditOp]
}

/// What a write answered, in the terms the editor decides on.
enum SongWriteOutcome: Equatable, Sendable {
    case saved(songId: String, slug: String)
    /// Nothing would change: a success (D4).
    case unchanged(songId: String, slug: String)
    case created(songId: String, slug: String)
    /// The form's key had already made this song (a retry after a lost answer).
    case already(songId: String, slug: String)
    case deleted
    /// Someone else changed it since the editor read it: re-read and rebase.
    case stale
    /// A tag or artist the form names is gone: re-read the catalog and rebase.
    case catalogChanged(String)
    case inUse(String)
    /// The server's own sentence (a bad key, a taken slug, …).
    case refused(String)
    case missing
    case forbidden
    /// It may have landed: only a read settles it.
    case unknown

    private struct Answer: Decodable {
        let songId: String?
        let slug: String?
        let unchanged: Bool?
        let created: Bool?
        let ok: Bool?
        let error: String?
        let message: String?
    }

    static func from(status: Int, data: Data) -> SongWriteOutcome {
        let answer = try? JSONDecoder().decode(Answer.self, from: data)
        let message = answer?.message ?? SongEditCopy.failed
        switch status {
        case 200, 201:
            guard let answer else { return .unknown }
            if answer.ok == true, answer.songId == nil { return .deleted }
            guard let id = answer.songId else { return .unknown }
            let slug = answer.slug ?? ""
            if answer.unchanged == true { return .unchanged(songId: id, slug: slug) }
            if answer.created == true { return .created(songId: id, slug: slug) }
            if answer.created == false { return .already(songId: id, slug: slug) }
            return .saved(songId: id, slug: slug)
        case 400, 413:
            return answer?.error == "catalog_changed" ? .catalogChanged(message) : .refused(message)
        case 403: return .forbidden
        case 404: return .missing
        case 409:
            switch answer?.error {
            case "stale_revision": return .stale
            case "in_use": return .inUse(message)
            default: return .refused(message)
            }
        default: return .unknown
        }
    }
}

enum SongTagOutcome: Equatable, Sendable {
    case created(SongCatalogRead.Tag)
    case refused(String)
    case unknown

    private struct Refusal: Decodable { let message: String? }

    static func from(status: Int, data: Data) -> SongTagOutcome {
        switch status {
        case 200, 201:
            guard let answer = try? JSONDecoder().decode(SongTagAnswer.self, from: data) else { return .unknown }
            return .created(answer.tag)
        case 400, 409:
            return .refused((try? JSONDecoder().decode(Refusal.self, from: data))?.message ?? SongEditCopy.failed)
        default:
            return .unknown
        }
    }
}

// MARK: The form

/// The twelve fields an edit can change, in the editor's order.
enum SongField: String, CaseIterable, Sendable {
    case title, artists, key, bpm, timeSig, lyrics, charts, tutorials, links, musicalReferenceUrl, lyricsVideoUrl, tags

    var label: String {
        switch self {
        case .title: "Título"
        case .artists: "Artistas"
        case .key: "Tono"
        case .bpm: "BPM"
        case .timeSig: "Compás"
        case .lyrics: "Letra"
        case .charts: "Acordes"
        case .tutorials: "Tutoriales"
        case .links: "Links de referencia"
        case .musicalReferenceUrl: "Referencia musical"
        case .lyricsVideoUrl: "Video con letra"
        case .tags: "Etiquetas"
        }
    }
}

/// An artist in the form: one of the catalogue's, or a name to create with the song.
enum SongArtistChoice: Hashable, Sendable {
    case existing(id: String, name: String)
    case new(name: String)

    var name: String {
        switch self {
        case .existing(_, let name): return name
        case .new(let name): return name
        }
    }
}

struct SongChartRow: Hashable, Identifiable, Sendable {
    let id: UUID
    /// The stored chart this row edits; nil = a new one.
    var chartKey: String?
    var key: String
    var content: String

    init(id: UUID = UUID(), chartKey: String?, key: String, content: String) {
        self.id = id
        self.chartKey = chartKey
        self.key = key
        self.content = content
    }
}

/// A link (label + URL) or a tutorial (title + URL).
struct SongEditLinkRow: Hashable, Identifiable, Sendable {
    let id: UUID
    var label: String
    var url: String

    init(id: UUID = UUID(), label: String, url: String) {
        self.id = id
        self.label = label
        self.url = url
    }
}

struct SongForm: Equatable, Sendable {
    var title = ""
    var artists: [SongArtistChoice] = []
    var key = ""
    var bpm = ""
    var timeSig = ""
    var lyrics = ""
    var charts: [SongChartRow] = []
    var tutorials: [SongEditLinkRow] = []
    var links: [SongEditLinkRow] = []
    var musicalReferenceUrl = ""
    var lyricsVideoUrl = ""
    var tagIds: [String] = []

    init() {}

    init(_ song: SongEditorRead.Song) {
        title = song.title
        artists = song.artists.map { .existing(id: $0.id, name: $0.name) }
        key = song.key
        bpm = song.bpm
        timeSig = song.timeSig
        lyrics = song.lyrics
        charts = song.charts.map { SongChartRow(chartKey: $0.chartKey, key: $0.key, content: $0.content) }
        tutorials = song.tutorials.map { SongEditLinkRow(label: $0.title, url: $0.url) }
        links = song.links.map { SongEditLinkRow(label: $0.label, url: $0.url) }
        musicalReferenceUrl = song.musicalReferenceUrl
        lyricsVideoUrl = song.lyricsVideoUrl
        tagIds = song.tagIds
    }

    // MARK: The field as the server would store it

    private static func line(_ s: String) -> String {
        s.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func text(_ s: String) -> String {
        s.precomposedStringWithCanonicalMapping.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    /// «72,5» → «72.5»: the decimal pad of a Spanish phone types a comma.
    static func bpmText(_ s: String) -> String {
        line(s).replacingOccurrences(of: ",", with: ".")
    }

    private static func blank(_ row: SongEditLinkRow) -> Bool {
        line(row.label).isEmpty && line(row.url).isEmpty
    }

    /// The op that would send this field's whole value.
    func op(_ field: SongField) -> SongEditOp {
        switch field {
        case .title: return .set(field: "title", value: Self.line(title))
        case .key: return .set(field: "key", value: Self.line(key))
        case .bpm: return .set(field: "bpm", value: Self.bpmText(bpm))
        case .timeSig: return .set(field: "timeSig", value: Self.line(timeSig))
        case .musicalReferenceUrl: return .set(field: "musicalReferenceUrl", value: Self.line(musicalReferenceUrl))
        case .lyricsVideoUrl: return .set(field: "lyricsVideoUrl", value: Self.line(lyricsVideoUrl))
        case .lyrics:
            // Whitespace only is no lyric, so the song still counts as «sin letra».
            let t = Self.text(lyrics)
            return .lyricsAll(t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : t)
        case .charts:
            return .charts(charts.map { .init(chartKey: $0.chartKey, key: Self.line($0.key), content: Self.text($0.content)) })
        case .artists:
            return .artists(artists.map { choice -> SongEditOp.ArtistItem in
                switch choice {
                case .existing(let id, _): return .id(id)
                case .new(let name): return .name(Self.line(name))
                }
            })
        case .tags: return .tags(tagIds)
        case .links:
            return .links(links.filter { !Self.blank($0) }.map { .init(label: Self.line($0.label), url: Self.line($0.url)) })
        case .tutorials:
            return .tutorials(tutorials.filter { !Self.blank($0) }.map { .init(title: Self.line($0.label), url: Self.line($0.url)) })
        }
    }

    /// Whether two forms hold the same value for a field, as the server would store it: trimmed,
    /// blank rows dropped, bpm as a number («72.50» is «72.5»).
    func same(_ field: SongField, as other: SongForm) -> Bool {
        if field == .bpm {
            let (a, b) = (Self.bpmText(bpm), Self.bpmText(other.bpm))
            if a == b { return true }
            if let x = Double(a), let y = Double(b) { return x == y }
            return false
        }
        return op(field) == other.op(field)
    }

    /// Copies one field's value from another form.
    mutating func take(_ field: SongField, from other: SongForm) {
        switch field {
        case .title: title = other.title
        case .artists: artists = other.artists
        case .key: key = other.key
        case .bpm: bpm = other.bpm
        case .timeSig: timeSig = other.timeSig
        case .lyrics: lyrics = other.lyrics
        case .charts: charts = other.charts
        case .tutorials: tutorials = other.tutorials
        case .links: links = other.links
        case .musicalReferenceUrl: musicalReferenceUrl = other.musicalReferenceUrl
        case .lyricsVideoUrl: lyricsVideoUrl = other.lyricsVideoUrl
        case .tags: tagIds = other.tagIds
        }
    }
}

// MARK: The diff and the rebase (D3, D4)

enum SongDiff {
    /// The fields the person changed since `base`, in the editor's order. A lyric that only Studio
    /// edits is never sent; a create never sends tutorials (D5).
    static func touched(_ form: SongForm, base: SongForm, lyricsEditable: Bool = true, creating: Bool = false) -> [SongField] {
        SongField.allCases.filter { field in
            if field == .lyrics, !lyricsEditable { return false }
            if field == .tutorials, creating { return false }
            return !form.same(field, as: base)
        }
    }

    /// One op per changed field.
    static func ops(_ form: SongForm, base: SongForm, lyricsEditable: Bool = true, creating: Bool = false) -> [SongEditOp] {
        touched(form, base: base, lyricsEditable: lyricsEditable, creating: creating).map { form.op($0) }
    }

    struct Rebase: Equatable {
        /// The form on the fresh song: untouched fields take the fresh value.
        var form: SongForm
        /// The new baseline: the fresh song.
        var base: SongForm
        /// Fields both the person and someone else changed, to different values.
        var conflicts: [SongField]
        /// Repairs where the other edit removed what the form named («Acordes: …»).
        var repairs: [String]
        /// Nothing left to send: the save had landed, or the person's values now are the stored ones.
        var settled: Bool
    }

    /// The three-way rebase: `base` is what the editor first showed, `mine` the form, `fresh` the
    /// song read again. Untouched → fresh; touched and equal to fresh → saved (untouched now);
    /// touched and fresh changed to a third value → kept and listed; touched only by the person → kept.
    static func rebase(
        mine: SongForm, base: SongForm, fresh: SongForm, catalog: SongCatalogRead?, lyricsEditable: Bool = true
    ) -> Rebase {
        var form = fresh
        var conflicts: [SongField] = []
        // The fields the person's values are kept for: only these are repaired below. A field taken
        // from the fresh song is the stored truth, never «repaired» against a catalog that may be
        // older than it (a tag created and attached elsewhere meanwhile).
        var kept: Set<SongField> = []
        for field in SongField.allCases {
            if field == .lyrics, !lyricsEditable { continue }
            let touched = !mine.same(field, as: base)
            guard touched, !mine.same(field, as: fresh) else { continue }
            form.take(field, from: mine)
            kept.insert(field)
            if !base.same(field, as: fresh) { conflicts.append(field) }
        }
        var repairs: [String] = []
        // A chart the other edit removed becomes a new one.
        let storedKeys = Set(fresh.charts.compactMap(\.chartKey))
        var orphaned = 0
        if kept.contains(.charts) { form.charts = form.charts.map { row in
            guard let key = row.chartKey, !storedKeys.contains(key) else { return row }
            orphaned += 1
            var copy = row
            copy.chartKey = nil
            return copy
        } }
        if orphaned > 0 { repairs.append("Acordes: \(orphaned == 1 ? "un acorde se borró en otro lado y se guardará como nuevo" : "\(orphaned) acordes se borraron en otro lado y se guardarán como nuevos")") }
        if let catalog, kept.contains(.artists) {
            let authors = Set(catalog.authors.map(\.id))
            var renamed: [String] = []
            form.artists = form.artists.map { choice in
                guard case .existing(let id, let name) = choice, !authors.contains(id) else { return choice }
                renamed.append(name)
                return .new(name: name)
            }
            if !renamed.isEmpty { repairs.append("Artistas: \(renamed.joined(separator: ", ")) se creará de nuevo") }
        }
        if let catalog, kept.contains(.tags) {
            let tags = Dictionary(catalog.tags.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            let gone = form.tagIds.filter { tags[$0] == nil }
            if !gone.isEmpty {
                form.tagIds.removeAll { tags[$0] == nil }
                repairs.append(gone.count == 1 ? "Etiquetas: una etiqueta ya no existe y se quitó" : "Etiquetas: \(gone.count) etiquetas ya no existen y se quitaron")
            }
        }
        let settled = touched(form, base: fresh, lyricsEditable: lyricsEditable).isEmpty
        return Rebase(form: form, base: fresh, conflicts: conflicts, repairs: repairs, settled: settled)
    }
}

// MARK: Client checks (D9, A3)

enum SongKeys {
    /// Every root spelling the server reads (app/utils/transpose.ts NOTE_INDEX, the usual ones).
    static let roots = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"]

    /// The picker's keys: every root, major then minor.
    static let menu: [String] = roots + roots.map { $0 + "m" }

    /// The server's `parsesAsKey` (a root the transposer reads), narrowed: a root followed by a
    /// lowercase letter other than «m» («Do», «Fa», «Sol») is solfège, not a key. Stored with plain letters, as every
    /// key is: the screen puts the symbols.
    static func accepts(_ raw: String) -> Bool {
        let key = raw.trimmingCharacters(in: .whitespaces)
        guard Transpose.rootIndex(key) != nil, !key.contains("♭"), !key.contains("♯") else { return false }
        var rest = key.dropFirst()
        if let accidental = rest.first, accidental == "b" || accidental == "#" {
            // «Db» and «Do»: the second letter is an accidental only when it is «b» or «#».
            rest = rest.dropFirst()
        }
        if let next = rest.first, next.isLowercase, next != "m" { return false }
        return true
    }

    /// The compás menu, plus the stored value when it is none of these.
    static let timeSigs = ["4/4", "3/4", "6/8", "2/4", "12/8"]

    /// The server's `validBpm`: up to three digits, an optional fraction, above 0, at most 400.
    static func validBpm(_ raw: String) -> Bool {
        let value = SongForm.bpmText(raw)
        if value.isEmpty { return true }
        guard value.range(of: #"^\d{1,3}(\.\d+)?$"#, options: .regularExpression) != nil, let n = Double(value) else { return false }
        return n > 0 && n <= 400
    }

    /// The server's `isSafeHttpUrl`: an http or https address.
    static func safeURL(_ raw: String) -> Bool {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: value), let scheme = url.scheme?.lowercased(), url.host != nil else { return false }
        return scheme == "http" || scheme == "https"
    }
}

enum SongChecks {
    /// What blocks «Guardar», per field, for the TOUCHED fields only (A3): an untouched legacy row
    /// the server would refuse never blocks a save of another field.
    static func problems(_ form: SongForm, base: SongForm, creating: Bool) -> [SongField: String] {
        var out: [SongField: String] = [:]
        let touched = Set(SongDiff.touched(form, base: base, creating: creating))
        if form.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            out[.title] = "El título es obligatorio."
        }
        if touched.contains(.key), !form.key.trimmingCharacters(in: .whitespaces).isEmpty, !SongKeys.accepts(form.key) {
            out[.key] = "«\(form.key)» no es un tono. Usa letras: Do = C, Re = D, Mi = E…"
        }
        if touched.contains(.bpm), !SongKeys.validBpm(form.bpm) {
            out[.bpm] = "El BPM es un número entre 1 y 400."
        }
        for field in [SongField.musicalReferenceUrl, .lyricsVideoUrl] where touched.contains(field) {
            let value = field == .musicalReferenceUrl ? form.musicalReferenceUrl : form.lyricsVideoUrl
            if !value.trimmingCharacters(in: .whitespaces).isEmpty, !SongKeys.safeURL(value) {
                out[field] = "La dirección debe empezar con http:// o https://."
            }
        }
        if touched.contains(.links), let problem = rowsProblem(form.links, what: "link", label: "una etiqueta") {
            out[.links] = problem
        }
        if touched.contains(.tutorials), let problem = rowsProblem(form.tutorials, what: "tutorial", label: "un título") {
            out[.tutorials] = problem
        }
        if touched.contains(.charts), let problem = chartsProblem(form.charts, stored: base.charts) {
            out[.charts] = problem
        }
        if touched.contains(.artists) {
            let names = form.artists.map { Library.fold($0.name.trimmingCharacters(in: .whitespaces)) }
            if names.contains(where: \.isEmpty) { out[.artists] = "Un artista no tiene nombre." }
            else if Set(names).count != names.count { out[.artists] = "El mismo artista está dos veces." }
        }
        return out
    }

    private static func rowsProblem(_ rows: [SongEditLinkRow], what: String, label: String) -> String? {
        for row in rows {
            let (l, u) = (row.label.trimmingCharacters(in: .whitespaces), row.url.trimmingCharacters(in: .whitespaces))
            if l.isEmpty, u.isEmpty { continue }
            if l.isEmpty { return "Cada \(what) necesita \(label)." }
            if !SongKeys.safeURL(u) { return "La dirección de «\(l)» debe empezar con http:// o https://." }
        }
        return nil
    }

    private static func chartsProblem(_ rows: [SongChartRow], stored: [SongChartRow]) -> String? {
        let byKey = Dictionary(stored.compactMap { row in row.chartKey.map { ($0, row) } }, uniquingKeysWith: { a, _ in a })
        var fresh: [String] = []
        var tones: [String] = []
        for row in rows {
            let tone = row.key.trimmingCharacters(in: .whitespaces)
            tones.append(tone.lowercased())
            if let key = row.chartKey, let was = byKey[key] {
                let retoned = tone != was.key.trimmingCharacters(in: .whitespaces)
                if retoned, !SongKeys.accepts(tone) { return "«\(tone)» no es un tono." }
                if row.content != was.content, row.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    return "El acorde en \(tone.isEmpty ? "sin tono" : tone) no tiene contenido."
                }
                if retoned { fresh.append(tone.lowercased()) }
            } else {
                if !SongKeys.accepts(tone) { return tone.isEmpty ? "Elige el tono del acorde nuevo." : "«\(tone)» no es un tono." }
                if row.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "El acorde nuevo en \(tone) no tiene contenido." }
                fresh.append(tone.lowercased())
            }
        }
        for tone in fresh where tones.filter({ $0 == tone }).count > 1 {
            return "Hay dos acordes en el mismo tono."
        }
        return nil
    }
}

// MARK: The Biblioteca's filters (D11)

struct LibraryFilters: Equatable, Sendable {
    /// The web's `TIPO_SLUGS`.
    struct Tipo: Hashable, Sendable {
        let slug: String
        let label: String
    }

    static let tipos = [Tipo(slug: "up-beat", label: "Up beat"), Tipo(slug: "down-beat", label: "Down beat"), Tipo(slug: "transition", label: "Transición")]
    static func isTipo(_ slug: String) -> Bool { tipos.contains { $0.slug == slug } }

    var tipo: String?
    var themes: Set<String> = []
    var artist: String?
    var key: String?
    /// Managers only: the songs with no lyric and no chart.
    var withoutLyrics = false

    var count: Int {
        (tipo == nil ? 0 : 1) + themes.count + (artist == nil ? 0 : 1) + (key == nil ? 0 : 1) + (withoutLyrics ? 1 : 0)
    }

    var isEmpty: Bool { count == 0 }

    /// Every axis must hold; inside the themes, any one chosen is enough (the web's rule).
    func apply(_ songs: [LibrarySong], withoutLyricsIds: Set<String> = []) -> [LibrarySong] {
        songs.filter { song in
            let slugs = Set(song.tags.map(\.slug))
            if let tipo, !slugs.contains(tipo) { return false }
            if !themes.isEmpty, slugs.isDisjoint(with: themes) { return false }
            if let artist, !song.artistNames.contains(where: { Library.fold($0) == Library.fold(artist) }) { return false }
            if let key, !Transpose.same((song.key ?? "").trimmingCharacters(in: .whitespaces), key) { return false }
            if withoutLyrics, !withoutLyricsIds.contains(song.id) { return false }
            return true
        }
    }

    struct ThemeCount: Hashable, Sendable {
        let tag: SongTag
        let count: Int
    }

    struct ArtistCount: Hashable, Sendable {
        let name: String
        let count: Int
    }

    /// The themes on offer: every tag that is not a Tipo and has a song, with its count, by name.
    static func themes(_ songs: [LibrarySong]) -> [ThemeCount] {
        var counts: [String: ThemeCount] = [:]
        for song in songs {
            for tag in song.tags where !isTipo(tag.slug) {
                counts[tag.slug] = ThemeCount(tag: tag, count: (counts[tag.slug]?.count ?? 0) + 1)
            }
        }
        return counts.values.sorted { Library.fold($0.tag.name) < Library.fold($1.tag.name) }
    }

    /// The artists on offer with their counts, busiest first.
    static func artists(_ songs: [LibrarySong]) -> [ArtistCount] {
        var counts: [String: ArtistCount] = [:]
        for song in songs {
            for name in Set(song.artistNames.map { $0.trimmingCharacters(in: .whitespaces) }) where !name.isEmpty {
                let key = Library.fold(name)
                counts[key] = ArtistCount(name: counts[key]?.name ?? name, count: (counts[key]?.count ?? 0) + 1)
            }
        }
        return counts.values.sorted { a, b in
            a.count == b.count ? Library.fold(a.name) < Library.fold(b.name) : a.count > b.count
        }
    }

    /// The keys present, in pitch order (an unreadable key last, as written). One stored under two names is one key.
    static func keys(_ songs: [LibrarySong]) -> [String] {
        let all = Set(songs.compactMap { $0.key?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
        let sorted = all.sorted { a, b in
            let (x, y) = (Transpose.rootIndex(a) ?? 99, Transpose.rootIndex(b) ?? 99)
            return x == y ? a < b : x < y
        }
        return sorted.reduce(into: []) { out, key in
            if !out.contains(where: { Transpose.same($0, key) }) { out.append(key) }
        }
    }
}

extension LibrarySong {
    /// Each artist apart: the server's list, else the joined line as one.
    var artistNames: [String] {
        if let artists, !artists.isEmpty { return artists }
        return artist.map { [$0] } ?? []
    }
}

extension Me {
    /// Super-admin, admin or content-editor: the web's rule for editing songs (N-S1 D1). Only shows
    /// the buttons; the server decides every call on live access.
    var managesSongs: Bool { role == "super-admin" || role == "admin" || role == "content-editor" }
}

// MARK: Copy

enum SongEditCopy {
    static let newTitle = "Nueva canción"
    static let editTitle = "Editar canción"
    static let failed = "No se pudo guardar. Intenta de nuevo."
    static let unknown = "No se pudo confirmar si se guardó."
    static let stale = "Alguien más cambió esta canción mientras la editabas."
    static let alreadySaved = "Ya está guardado"
    static let nothingToSave = "Sin cambios que guardar"
    static let saved = "Canción guardada"
    static let created = "Canción creada"
    static let deleted = "Canción eliminada"
    static let already = "La canción ya estaba creada; si cambiaste algo después, edítala."
    static let missing = "Esta canción ya no existe."
    static let studioDraft = "Hay un borrador de esta canción en Studio; si alguien lo publica, sobrescribe tus cambios."
    static let lyricsLocked = "Esta letra tiene formato que solo se edita en Studio."
    static let lyricsHint = "# Sección · **negrita** · *cursiva* · los cifrados van en Acordes"
    static let chartsHideLyrics = "Con acordes, la página muestra los acordes y no la letra."
    static let httpsOnly = "Solo los enlaces https se ven en la app."
    static let noTutorialsOnCreate = "Los tutoriales se agregan después de crear la canción."

    static func usedBy(_ n: Int) -> String {
        n == 1 ? "Está en 1 servicio o propuesta; no se puede eliminar." : "Está en \(n) servicios o propuestas; no se puede eliminar."
    }

    static func conflicts(_ fields: [SongField]) -> String {
        "También cambió en otro lado: " + fields.map(\.label).joined(separator: ", ") + ". Revisa antes de guardar."
    }
}

// MARK: The doors

extension APIClient {
    private static func songPath(_ id: String) -> String { "/api/app/v1/admin/songs/\(segment(id))" }

    func songEditor(songId: String) async throws -> SongEditorRead { try await get(Self.songPath(songId)) }

    func songCatalog() async throws -> SongCatalogRead { try await get("/api/app/v1/admin/songs/catalog") }

    /// One save under the revision the editor showed. Never retried by itself: a lost answer is
    /// `.unknown`, and only a read settles it (D4). A session problem still throws.
    func saveSong(songId: String, body: SongPatchBody) async throws -> SongWriteOutcome {
        guard let encoded = try? JSONEncoder().encode(body) else { return .refused(SongEditCopy.failed) }
        return try await songWrite(Self.songPath(songId), method: "PATCH", body: encoded)
    }

    /// A create under the form's key: a retry with the same key answers the song it made (D5).
    func createSong(body: SongCreateBody) async throws -> SongWriteOutcome {
        guard let encoded = try? JSONEncoder().encode(body) else { return .refused(SongEditCopy.failed) }
        return try await songWrite("/api/app/v1/admin/songs", method: "POST", body: encoded)
    }

    /// Deletes the song at the revision the editor showed (D6).
    func deleteSong(songId: String, rev: String) async throws -> SongWriteOutcome {
        var components = URLComponents()
        components.queryItems = [URLQueryItem(name: "rev", value: rev)]
        return try await songWrite(Self.songPath(songId) + "?" + (components.percentEncodedQuery ?? ""), method: "DELETE", body: nil)
    }

    /// «+ Crear» in the tag picker (D8).
    func createSongTag(name: String) async throws -> SongTagOutcome {
        guard let encoded = try? JSONEncoder().encode(["name": name]) else { return .refused(SongEditCopy.failed) }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/songs/tags", method: "POST", body: encoded)
        } catch APIError.session(.network) {
            return .unknown
        }
        return SongTagOutcome.from(status: status, data: data)
    }

    private func songWrite(_ path: String, method: String, body: Data?) async throws -> SongWriteOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: method, body: body, timeout: 60)
        } catch APIError.session(.network) {
            return .unknown
        }
        return SongWriteOutcome.from(status: status, data: data)
    }
}

// MARK: The editor's state

/// One open editor: what it showed (`base`), what the person typed (`form`), and what the server said.
struct SongEditorState: Equatable {
    enum Mode: Equatable {
        /// `createKey` is minted when the form opens and kept for every retry (D5).
        case create(createKey: String)
        case edit(songId: String)
    }

    var mode: Mode
    var base: SongForm
    var form: SongForm
    var rev = ""
    var slug = ""
    var legacyArtist = ""
    var lyricsEditable = true
    var studioDraft = false
    var canDelete = false
    var rehearsal = false
    var usedBy = 0
    /// Fields both the person and someone else changed (D4), marked until the next save.
    var conflicts: [SongField] = []
    /// What the last answer means for the person («Alguien más cambió…»), until the next save.
    var notice: String?
    /// The server's sentence for a refusal the client check did not catch.
    var error: String?
    var saving = false

    init(createKey: String = UUID().uuidString.lowercased()) {
        mode = .create(createKey: createKey)
        base = SongForm()
        form = SongForm()
    }

    init(read: SongEditorRead) {
        mode = .edit(songId: read.song.id)
        base = SongForm(read.song)
        form = base
        apply(read)
    }

    private mutating func apply(_ read: SongEditorRead) {
        rev = read.song.rev
        slug = read.song.slug
        legacyArtist = read.song.legacyArtist
        lyricsEditable = read.song.lyricsEditable
        studioDraft = read.studioDraft
        canDelete = read.canDelete
        rehearsal = read.rehearsal
        usedBy = read.usedBy
    }

    var creating: Bool {
        if case .create = mode { return true }
        return false
    }

    var songId: String? {
        if case .edit(let id) = mode { return id }
        return nil
    }

    var touched: [SongField] { SongDiff.touched(form, base: base, lyricsEditable: lyricsEditable, creating: creating) }
    var problems: [SongField: String] { SongChecks.problems(form, base: base, creating: creating) }
    var isDirty: Bool { !touched.isEmpty }
    var canSave: Bool { !saving && isDirty && problems.isEmpty }
    var ops: [SongEditOp] { SongDiff.ops(form, base: base, lyricsEditable: lyricsEditable, creating: creating) }

    /// After `stale_revision`, an unknown outcome or a vanished tag/artist: the fresh song becomes
    /// the baseline and the person's still-different fields stay (D4). Returns whether nothing is
    /// left to send.
    @discardableResult
    mutating func rebase(onto read: SongEditorRead, catalog: SongCatalogRead?, notice lead: String) -> Bool {
        let fresh = SongForm(read.song)
        let result = SongDiff.rebase(mine: form, base: base, fresh: fresh, catalog: catalog, lyricsEditable: read.song.lyricsEditable)
        apply(read)
        base = result.base
        form = result.form
        conflicts = result.conflicts
        var lines = [lead]
        if !result.conflicts.isEmpty { lines.append(SongEditCopy.conflicts(result.conflicts)) }
        lines.append(contentsOf: result.repairs)
        notice = lines.joined(separator: "\n")
        return result.settled
    }

    /// A create whose catalog moved: the form's vanished tags and artists are repaired in place.
    mutating func repairCreate(catalog: SongCatalogRead) {
        let result = SongDiff.rebase(mine: form, base: SongForm(), fresh: SongForm(), catalog: catalog)
        form = result.form
        notice = result.repairs.isEmpty ? nil : result.repairs.joined(separator: "\n")
    }
}
