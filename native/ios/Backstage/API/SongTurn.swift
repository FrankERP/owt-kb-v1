import SwiftUI

// Changing songs inside the set they were opened from, by the finger, by the bar's arrows or by «Sigue» (ADR-0113): which
// song is on screen, which one is coming in beside it and how far the finger has taken them, apart from the screens so a
// test can hold it. The gesture itself is `SongSwipe`'s.

/// When a drag changes the song and how far the page gives where there is no other.
enum SongTurnMath {
    /// Between two songs while they pass.
    static let gap: CGFloat = 16
    /// This much of the page, and never more than a hand's drag on a wide screen.
    static let share: CGFloat = 1 / 3
    static let farthest: CGFloat = 200
    /// Points a second: a flick lands however short it was, and one the other way takes it back.
    static let flick: CGFloat = 500
    /// Past the last song the page gives this much of the finger, up to `most`.
    static let give: CGFloat = 0.3
    static let most: CGFloat = 56
    /// Under Reduce Motion nothing follows the finger, so it has to be this clear.
    static let clear: CGFloat = 60

    /// The neighbour a drag asks for: 1 the next song (the finger goes left), -1 the one before.
    static func side(of travel: CGFloat) -> Int { travel < 0 ? 1 : -1 }

    static func lands(travel: CGFloat, velocity: CGFloat, width: CGFloat) -> Bool {
        guard travel != 0, width > 0 else { return false }
        let along = travel < 0 ? -velocity : velocity
        if along <= -flick { return false }
        return along >= flick || abs(travel) >= min(width * share, farthest)
    }

    static func resisted(_ travel: CGFloat) -> CGFloat { max(-most, min(most, travel * give)) }
}

@MainActor
@Observable
final class SongTurn {
    struct Coming: Equatable {
        let song: SongSeed
        /// 1 from the right (the next one), -1 from the left.
        let side: Int
    }

    /// The song on screen.
    private(set) var front: SongSeed
    /// The one beside it, there only while they pass.
    private(set) var coming: Coming?
    /// How far the two have moved.
    private(set) var offset: CGFloat = 0
    @ObservationIgnored var width: CGFloat = 0
    /// Reduce Motion: a clear swipe changes the song with a fade, and nothing slides.
    @ObservationIgnored var still = false {
        // Switched on under a finger: what was passing is there at once.
        didSet { if still != oldValue { finish() } }
    }
    /// Songs whose title was edited from here: their address follows the title, and the set still has the old one.
    private(set) var renamed: [String: String] = [:]
    /// Before a song comes in: its words, if the phone has them, are there from its first frame.
    @ObservationIgnored var prepare: (SongSeed) -> Void = { _ in }
    /// The song changed. `fromPage`: by something in the page itself («Sigue»), which left with it.
    @ObservationIgnored var changed: (_ song: SongSeed, _ fromPage: Bool) -> Void = { _, _ in }

    /// SwiftUI's own; a test holds the end of a slide back.
    @ObservationIgnored var animate: (Animation?, () -> Void, @escaping () -> Void) -> Void = { animation, move, done in
        withAnimation(animation, move, completion: done)
    }

    @ObservationIgnored private var landing = false
    /// A finger has the page. An arrow takes it away: that finger moves nothing more.
    @ObservationIgnored private var held = false
    /// Tapped, not dragged: it slides once it stands beside the other.
    @ObservationIgnored private var waits = false
    @ObservationIgnored private var fromPage = false
    /// Which slide a completion belongs to: one that was cut short says nothing.
    @ObservationIgnored private var slide = 0

    init(_ seed: SongSeed) { front = seed }

    var pages: [SongSeed] { coming.map { [front, $0.song] } ?? [front] }

    /// Where a page stands now.
    func x(of song: SongSeed) -> CGFloat {
        guard let coming, song == coming.song, song != front else { return offset }
        return CGFloat(coming.side) * (width + SongTurnMath.gap) + offset
    }

    func address(of song: SongSeed) -> String { renamed[song.slug] ?? song.slug }

    func rename(_ song: SongSeed, to slug: String) { renamed[song.slug] = slug }

    /// Another song altogether, from outside.
    func open(_ seed: SongSeed) {
        rest()
        front = seed
    }

    // MARK: The finger

    /// Whether a drag on `song`'s page may take it, and with it whatever was still sliding is there at once.
    func begins(on song: SongSeed, side: Int) -> Bool {
        finish()
        guard song == front, front.place != nil else { return false }
        // Before the first song stands the service, and that way is the system's own.
        held = side > 0 || front.neighbour(side) != nil
        if held { Medidor.shared.begin("dedo") }
        return held
    }

    func drag(_ travel: CGFloat) {
        guard held, !still else { return }
        let side = SongTurnMath.side(of: travel)
        let song = travel == 0 ? coming?.song : front.neighbour(side)
        guard let song else {
            coming = nil
            offset = SongTurnMath.resisted(travel)
            return
        }
        bring(song, side)
        offset = travel
    }

    func release(_ travel: CGFloat, velocity: CGFloat) {
        guard held else { return }
        held = false
        let side = SongTurnMath.side(of: travel)
        if still {
            guard abs(travel) >= SongTurnMath.clear else { return }
            swap(side)
        } else if coming != nil, SongTurnMath.lands(travel: travel, velocity: velocity, width: width) {
            land()
        } else {
            goBack()
        }
    }

    /// The system took the finger away: nothing was chosen.
    func cancel() {
        guard held else { return }
        held = false
        goBack()
    }

    // MARK: The arrows and «Sigue»

    func go(_ side: Int, fromPage: Bool = false) {
        let standing = pages
        finish()
        guard let song = front.neighbour(side) else { return }
        Medidor.shared.begin("flecha")
        self.fromPage = fromPage
        if still {
            swap(side)
        } else {
            bring(song, side)
            // One that was still passing never left: nobody would say that it stands there.
            if standing.contains(song) { land() } else { waits = true }
        }
    }

    /// A page has just been put beside the other: only now is there somewhere to slide from.
    func stands(_ song: SongSeed) {
        guard waits, coming?.song == song else { return }
        waits = false
        land()
    }

    // MARK: Moving

    private func bring(_ song: SongSeed, _ side: Int) {
        guard coming?.song != song || coming?.side != side else { return }
        prepare(song)
        coming = Coming(song: song, side: side)
    }

    private func swap(_ side: Int) {
        guard let song = front.neighbour(side) else { return }
        prepare(song)
        withAnimation(Motion.fade) { front = song }
        tell()
    }

    private func land() {
        guard let coming else { return }
        landing = true
        slide += 1
        let mine = slide
        animate(Motion.slide, { offset = -CGFloat(coming.side) * (width + SongTurnMath.gap) }) { [weak self] in
            if let self, mine == self.slide { self.finish(); Medidor.shared.end() }
        }
    }

    private func goBack() {
        landing = false
        slide += 1
        let mine = slide
        animate(Motion.move, { offset = 0 }) { [weak self] in
            if let self, mine == self.slide { self.rest(); Medidor.shared.end() }
        }
    }

    /// Whatever was on its way is there now.
    func finish() {
        guard landing || waits, let coming else { return rest() }
        settle {
            front = coming.song
            self.coming = nil
            offset = 0
        }
        tell()
    }

    private func tell() {
        let fromPage = fromPage
        self.fromPage = false
        changed(front, fromPage)
    }

    private func rest() {
        settle {
            if coming != nil { coming = nil }
            if offset != 0 { offset = 0 }
        }
    }

    private func settle(_ change: () -> Void) {
        slide += 1
        held = false
        landing = false
        waits = false
        var plain = Transaction()
        plain.disablesAnimations = true
        withTransaction(plain, change)
    }
}
