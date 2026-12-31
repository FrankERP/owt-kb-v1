import SwiftUI

// Changing songs inside the set they were opened from, by the finger, by the bar's arrows or by «Sigue» (ADR-0113): which
// song is on screen, which one is coming in beside it and how far the finger has taken them, apart from the screens so a
// test can hold it. The gesture itself is `SongSwipe`'s, and the pages are moved by a `SongTurnStage`.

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

    /// Where the finger leaves the pages: 1 the next song, -1 the one before, 0 back to the one on screen. `travel` is the
    /// finger's, `total` the pages': they part when it caught them still sliding. A flick goes the way it was thrown, and
    /// one against the finger's own way takes it back.
    static func turns(travel: CGFloat, total: CGFloat, velocity: CGFloat, width: CGFloat) -> Int {
        guard width > 0 else { return 0 }
        if abs(velocity) >= flick {
            return travel != 0 && side(of: travel) == side(of: velocity) ? side(of: velocity) : 0
        }
        return total != 0 && abs(total) >= min(width * share, farthest) ? side(of: total) : 0
    }

    static func resisted(_ travel: CGFloat) -> CGFloat { max(-most, min(most, travel * give)) }
}

/// What moves the pages: the screen, or a test. Every place is told from where the song on screen rests.
@MainActor
protocol SongTurnStage: AnyObject {
    /// Where the pages are seen this very moment, also in the middle of a slide.
    var seen: CGFloat { get }
    /// This song's page has to be there now, beside the other.
    func ready(_ song: SongSeed)
    func place(_ offset: CGFloat)
    /// `velocity`: the finger's as it let go, so the pages go on at its pace. `done` when they are as good as there.
    func slide(to offset: CGFloat, velocity: CGFloat, seconds: Double, done: @escaping () -> Void)
    /// Reduce Motion: one page for the other, with nothing moving.
    func fade(_ change: @escaping () -> Void)
    /// Another song is in front, though its page may still be on its way.
    func turned()
    /// Nothing moves any more: the song in front is the one that counts.
    func rested()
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
    /// Songs whose title was edited from here: their address follows the title, and the set still has the old one.
    private(set) var renamed: [String: String] = [:]
    /// The editor of the song on screen, asked for by the bar's button.
    var editing = false
    // What follows moves with the finger: no view is drawn again for it.
    /// The one beside it, while they pass.
    @ObservationIgnored private(set) var coming: Coming?
    /// How far the two have moved, or are moving to.
    @ObservationIgnored private(set) var offset: CGFloat = 0
    @ObservationIgnored var width: CGFloat = 0
    @ObservationIgnored weak var stage: SongTurnStage?
    /// Reduce Motion: a clear swipe changes the song with a fade, and nothing slides.
    @ObservationIgnored var still = false {
        // Switched on under a finger: what was passing is there at once.
        didSet { if still != oldValue { finish() } }
    }
    /// The song changed. `fromPage`: by something in the page itself («Sigue»), which left with it.
    @ObservationIgnored var changed: (_ song: SongSeed, _ fromPage: Bool) -> Void = { _, _ in }

    @ObservationIgnored private var landing = false
    /// A finger has the page. An arrow takes it away: that finger moves nothing more.
    @ObservationIgnored private(set) var held = false
    /// Where the pages were when the finger took them: not at rest when it caught them on their way.
    @ObservationIgnored private var caught: CGFloat = 0
    @ObservationIgnored private var fromPage = false
    /// Which slide a completion belongs to: one that was cut short says nothing.
    @ObservationIgnored private var slide = 0

    init(_ seed: SongSeed) { front = Self.inItsSet(seed) }

    /// As its neighbours know it. The seed it was opened with also says which row it grew from, and by that it would be
    /// another song than the one before the next: its page would be built again.
    private static func inItsSet(_ seed: SongSeed) -> SongSeed {
        seed.place.flatMap { $0.run.song(at: $0.index) } ?? seed
    }

    /// From one song's place to the next one's.
    var step: CGFloat { width + SongTurnMath.gap }

    /// Nothing is moving, nor about to.
    var atRest: Bool { !held && !landing && coming == nil }

    /// The song on screen, or the one about to be.
    var heading: SongSeed { landing ? coming?.song ?? front : front }

    func address(of song: SongSeed) -> String { renamed[song.slug] ?? song.slug }

    func rename(_ song: SongSeed, to slug: String) { renamed[song.slug] = slug }

    /// Another song altogether, from outside.
    func open(_ seed: SongSeed) {
        rest()
        front = Self.inItsSet(seed)
        stage?.place(0)
        stage?.rested()
    }

    // MARK: The finger

    /// Whether a drag may take the pages. What was still sliding is the finger's from where it is seen.
    func begins(side: Int) -> Bool {
        Medidor.shared.begin("dedo")
        let seen = take()
        // Before the first song stands the service, and that way is the system's own.
        guard front.place != nil, side > 0 || front.neighbour(side) != nil || seen != 0 else {
            stage?.place(0)
            stage?.rested()
            return false
        }
        held = true
        caught = still ? 0 : seen
        offset = caught
        stage?.place(offset)
        return true
    }

    func drag(_ travel: CGFloat) {
        guard held, !still else { return }
        let total = caught + travel
        let side = SongTurnMath.side(of: total)
        if total == 0 {
            offset = 0
        } else if let song = front.neighbour(side) {
            bring(song, side)
            offset = total
        } else {
            coming = nil
            offset = SongTurnMath.resisted(total)
        }
        stage?.place(offset)
    }

    func release(_ travel: CGFloat, velocity: CGFloat) {
        guard held else { return }
        held = false
        if still {
            guard abs(travel) >= SongTurnMath.clear else { return }
            swap(SongTurnMath.side(of: travel))
            return
        }
        let side = SongTurnMath.turns(travel: travel, total: caught + travel, velocity: velocity, width: width)
        if side != 0, let song = front.neighbour(side) {
            bring(song, side)
            land(velocity)
        } else {
            goBack(velocity)
        }
    }

    /// The system took the finger away: nothing was chosen.
    func cancel() {
        guard held else { return }
        held = false
        goBack(0)
    }

    // MARK: The arrows and «Sigue»

    func go(_ side: Int, fromPage: Bool = false) {
        Medidor.shared.begin("flecha")
        let seen = take()
        guard let song = front.neighbour(side) else {
            goBack(0)
            return
        }
        self.fromPage = fromPage
        if still {
            swap(side)
        } else {
            bring(song, side)
            stage?.place(seen)
            land(0)
        }
    }

    // MARK: Moving

    /// Whoever was on the way in is the song on screen from here on. Where the pages are seen, from its place.
    private func take() -> CGFloat {
        if landing, let coming { turned(to: coming.song) } else { rest() }
        return stage?.seen ?? 0
    }

    private func bring(_ song: SongSeed, _ side: Int) {
        guard coming?.song != song || coming?.side != side else { return }
        stage?.ready(song)
        coming = Coming(song: song, side: side)
    }

    private func swap(_ side: Int) {
        guard let song = front.neighbour(side) else { return }
        stage?.ready(song)
        let change = { [weak self] in
            guard let self else { return }
            self.turned(to: song)
            self.stage?.place(0)
            self.stage?.rested()
        }
        if let stage { stage.fade(change) } else { change() }
    }

    private func land(_ velocity: CGFloat) {
        guard let coming else { return }
        landing = true
        offset = -CGFloat(coming.side) * step
        move(velocity, Motion.slow) { $0.finish() }
    }

    private func goBack(_ velocity: CGFloat) {
        landing = false
        offset = 0
        move(velocity, Motion.base) {
            $0.rest()
            $0.stage?.rested()
        }
    }

    private func move(_ velocity: CGFloat, _ seconds: Double, _ done: @escaping (SongTurn) -> Void) {
        slide += 1
        let mine = slide
        stage?.slide(to: offset, velocity: velocity, seconds: seconds) { [weak self] in
            if let self, mine == self.slide { done(self); Medidor.shared.end() }
        }
    }

    /// Whatever was on its way is there now.
    func finish() {
        if landing, let coming { turned(to: coming.song) } else { rest() }
        stage?.place(0)
        stage?.rested()
    }

    private func turned(to song: SongSeed) {
        rest()
        front = song
        stage?.turned()
        let fromPage = fromPage
        self.fromPage = false
        changed(song, fromPage)
    }

    private func rest() {
        slide += 1
        held = false
        landing = false
        caught = 0
        coming = nil
        offset = 0
    }
}
