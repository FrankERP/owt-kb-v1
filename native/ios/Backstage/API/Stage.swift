import CoreGraphics
import UIKit

// «Sigue» and Atril (ADR-0102): the set a song was opened from, and the maths of a page on a music stand, apart from
// the screens so a test can hold them. The web's twin is app/utils/stage.ts.

// MARK: The set a song was opened from

/// A set in its order, as whoever opened it knew it. It travels inside the seed of each song opened from it, so it
/// lives exactly as long as that page.
struct SetRun: Hashable {
    let songs: [SongSeed]

    /// The songs that still point at the catalogue: one that does not has no page and nothing to read.
    init(_ songs: [AppSong]) {
        self.songs = songs.compactMap { SongSeed($0) }
    }

    /// One song on its own (Atril from the Biblioteca).
    init(alone seed: SongSeed) {
        var seed = seed
        seed.set = nil
        seed.spot = nil
        songs = [seed]
    }

    /// Where a song stands here, by the song AND its key: the same song opened from another service, or from the
    /// Biblioteca (no key), is not this set's. A set may sing one song twice in one key, so the place it was opened
    /// from (`spot`) wins while it still is that song.
    func place(slug: String, key: String?, spot: Int? = nil) -> Int? {
        if let spot, songs.indices.contains(spot), matches(songs[spot], slug, key) { return spot }
        return songs.firstIndex { matches($0, slug, key) }
    }

    private func matches(_ song: SongSeed, _ slug: String, _ key: String?) -> Bool {
        song.slug == slug && Self.agree(song.playKey, key)
    }

    /// The place here of a setlist's row, which also counts the songs that point nowhere.
    static func spot(ofRow row: Int, in songs: [AppSong]) -> Int {
        SetRun(Array(songs.prefix(row))).songs.count
    }

    /// The song at a place, still knowing its set and its place there.
    func song(at place: Int) -> SongSeed? {
        guard songs.indices.contains(place) else { return nil }
        var seed = songs[place]
        seed.set = self
        seed.spot = place
        return seed
    }

    /// Two keys as the same place in a set: both missing, or one key under any of its names.
    private static func agree(_ a: String?, _ b: String?) -> Bool {
        guard let a, let b else { return a == nil && b == nil }
        return Transpose.same(a, b)
    }
}

/// Where Atril opens: a set and one of its songs.
struct SetPlace: Hashable {
    let run: SetRun
    let index: Int
}

extension SongSeed {
    /// Its place in the set it was opened from; nil from anywhere else.
    var place: SetPlace? {
        guard let set, let index = set.place(slug: slug, key: playKey, spot: spot) else { return nil }
        return SetPlace(run: set, index: index)
    }

    /// The set's next song; nil for its last one and for a song opened from no set.
    var next: SongSeed? { place.flatMap { $0.run.song(at: $0.index + 1) } }

    /// The set's song beside it: 1 the next one, -1 the one before.
    func neighbour(_ side: Int) -> SongSeed? { place.flatMap { $0.run.song(at: $0.index + side) } }

    /// The title a line has room for: a setlist sends it whole, «Cordero y León (Lion and The Lamb)».
    var shortTitle: String { SongTitle.main(title) }
}

enum SongTitle {
    /// «Cordero y León (Lion and The Lamb)» as «Cordero y León» (the web's `splitSongTitle`): only a parenthesis that
    /// closes the title goes, and only when something is left before it.
    static func main(_ title: String) -> String {
        let whole = title.trimmingCharacters(in: .whitespaces)
        guard whole.hasSuffix(")"), let open = whole.lastIndex(of: "(") else { return whole }
        let inside = whole[whole.index(after: open)...].dropLast()
        let main = whole[..<open].trimmingCharacters(in: .whitespaces)
        guard !main.isEmpty, !inside.contains(")"), !inside.allSatisfy(\.isWhitespace) else { return whole }
        return main
    }
}

// MARK: Pages

/// One line of the song as it was laid out, measured from the top of the song.
struct StageLine: Equatable, Sendable {
    let top: CGFloat
    let bottom: CGFloat
    /// «Coro»: never left alone at the foot of a page.
    var heading = false
}

enum StagePages {
    /// Rounding: a line a point under the edge was read.
    private static let slack: CGFloat = 2

    /// Where the next page starts: at the first line that did not fit whole, so no line is ever cut in two or skipped.
    /// Nil when the song's last line is already on screen: the next step is the next song.
    static func next(_ lines: [StageLine], from top: CGFloat, height: CGFloat) -> CGFloat? {
        let foot = top + height
        guard height > 0, let cut = lines.firstIndex(where: { $0.bottom > foot + slack }) else { return nil }
        var start = cut
        while start > 0, lines[start - 1].heading, lines[start - 1].top > top + slack { start -= 1 }
        // A line taller than the screen has no whole page to start on: move by the screen.
        return lines[start].top <= top + slack ? foot : lines[start].top
    }

    /// Where the page before starts; nil at the top, where back means the song before.
    static func previous(_ lines: [StageLine], from top: CGFloat, height: CGFloat) -> CGFloat? {
        guard top > slack else { return nil }
        let from = top - height
        guard from > 0 else { return 0 }
        if let first = lines.first(where: { $0.top >= from - slack }), first.top < top - slack { return first.top }
        return from
    }

    /// Where the song's last page starts, walking it from the top: the page a song reached backwards opens on.
    static func last(_ lines: [StageLine], height: CGFloat) -> CGFloat {
        var top: CGFloat = 0
        while let further = next(lines, from: top, height: height), further > top { top = further }
        return top
    }

    /// The blank a song needs under its last line so its last page, too, can start on a whole line.
    static func blank(_ lines: [StageLine], height: CGFloat, atLeast: CGFloat) -> CGFloat {
        guard let end = lines.map(\.bottom).max() else { return atLeast }
        return max(atLeast, last(lines, height: height) + height - end)
    }

    /// The line a page starts on, by its place: what stays on top when the letter grows or the screen turns, since both
    /// move every line. Nil at the top, which stays the top.
    static func line(at top: CGFloat, in lines: [StageLine]) -> Int? {
        guard top > slack else { return nil }
        return lines.firstIndex { $0.bottom > top + slack }
    }
}

// MARK: The letter

/// Atril is read from farther than a phone in the hand: the reading steps, then two more. Its own number on the
/// device, apart from the page's.
enum StageTextSize {
    static let storageKey = "song.stageScale"
    static let steps: [Double] = Array(SongTextSize.steps.dropFirst()) + [2.1, 2.5]

    /// The letter before anybody chooses one: a tablet stands farther away and has the room.
    static func standard(width: CGFloat) -> Double { width >= 600 ? 1.75 : 1.3 }
}

// MARK: The first times

/// Where to tap, shown over the words the first two times Atril opens on a device.
enum StageHint {
    static let storageKey = "song.stageHints"
    static let times = 2
    static let seconds = 3.0

    static func isDue(seen: Int) -> Bool { seen < times }
}

// MARK: Pedals

/// What a key asks of Atril. Every page-turning pedal is a keyboard.
enum StageKey: Equatable {
    case forward, back, close

    init?(_ code: UIKeyboardHIDUsage) {
        switch code {
        case .keyboardPageDown, .keyboardRightArrow, .keyboardDownArrow, .keyboardSpacebar, .keyboardReturnOrEnter, .keypadEnter:
            self = .forward
        case .keyboardPageUp, .keyboardLeftArrow, .keyboardUpArrow:
            self = .back
        case .keyboardEscape:
            self = .close
        default:
            return nil
        }
    }
}
