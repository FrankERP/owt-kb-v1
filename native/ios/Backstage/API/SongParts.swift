import Foundation

// The menu over a song's page: which section is being read, and the parts of its words to jump to. The web's
// (app/utils/sectionAt.ts, app/utils/songParts.ts) and Android's (core/SongParts.kt), with the same tables of cases.

enum PageSections {
    /// The last section that starts above `line`; the last one of all at the end of the page, since a short last section
    /// never climbs to the line. Two that start side by side are the first. Nil with none.
    static func at(_ tops: [CGFloat], line: CGFloat, atEnd: Bool) -> Int? {
        guard !tops.isEmpty else { return nil }
        if atEnd { return tops.count - 1 }
        var at = 0
        for index in tops.indices.dropFirst() where tops[index] <= line && tops[index] > tops[at] { at = index }
        return at
    }
}

/// One part of a song's words: Verso, Coro, Puente.
struct SongPart: Equatable {
    /// «Coro», and «Coro (2)» the second time: a chorus sung three times is three places to go.
    let name: String
    /// Its first words, to tell one from another; empty for a part with none.
    var first = ""

    /// In the order they are sung. None for a song with fewer than two: there is nowhere to jump.
    static func all(in text: String) -> [SongPart] {
        var parts: [SongPart] = []
        var seen: [String: Int] = [:]
        var waiting = false
        for line in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
            if line.hasPrefix("# ") {
                let heading = line.dropFirst(2).trimmingCharacters(in: .whitespaces)
                waiting = false
                guard !heading.isEmpty else { continue }
                let times = (seen[heading.lowercased()] ?? 0) + 1
                seen[heading.lowercased()] = times
                parts.append(SongPart(name: times > 1 ? "\(heading) (\(times))" : heading))
                waiting = true
            } else if waiting {
                let words = line
                    .replacingOccurrences(of: "\\[[^\\]]*\\]", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "\\*|//", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                    .trimmingCharacters(in: .whitespaces)
                guard !words.isEmpty else { continue }
                parts[parts.count - 1].first = words
                waiting = false
            }
        }
        return parts.count > 1 ? parts : []
    }
}

/// What a song's page has to go to, in the order it is drawn. One section alone needs no menu.
struct SongOutline: Equatable {
    var sections: [String] = []
    /// The parts of the words, which are the first section when there are any.
    var parts: [SongPart] = []

    static let mixes = "Ensayo"
    static let links = "Escuchar"
    static let history = "Historial"

    static func symbol(_ section: String) -> String {
        switch section {
        case mixes: "headphones"
        case links: "play.rectangle"
        case history: "clock.arrow.circlepath"
        default: "text.alignleft"
        }
    }

    var hasMenu: Bool { sections.count > 1 }

    init() {}

    /// `chart`: which of the song's charts is on screen.
    init(_ detail: SongDetail, chart: Int) {
        if !detail.charts.isEmpty { sections.append("Acordes") } else if detail.lyrics != nil { sections.append("Letra") }
        if !sections.isEmpty {
            // A chart in plain text is one block, with no headings to go to.
            let shown = detail.charts.indices.contains(chart) ? detail.charts[chart] : nil
            let words = shown.map { $0.chordPro ? $0.content : "" } ?? detail.lyrics ?? ""
            parts = SongPart.all(in: words)
        }
        if !detail.mixes.isEmpty { sections.append(Self.mixes) }
        if !detail.links.isEmpty { sections.append(Self.links) }
        if !detail.history.isEmpty { sections.append(Self.history) }
    }
}
