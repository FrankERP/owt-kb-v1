import XCTest
@testable import Backstage

/// A set's songs passing from one to another (ADR-0113).
@MainActor
final class SongTurnTests: XCTestCase {
    private func song(_ title: String, key: String?) -> AppSong {
        AppSong(
            id: title, slug: title.lowercased().replacingOccurrences(of: " ", with: "-"), title: title, author: nil,
            key: key, songKey: "C", bpm: nil, timeSig: nil, cover: nil, coverLarge: nil, medley: nil, leads: []
        )
    }

    private var run: SetRun { SetRun([song("Santo", key: "G"), song("Casa de luz", key: "Db"), song("Santo", key: "G")]) }

    /// As on a screen, a slide is still on its way when the next thing happens; `ends` are what it would say.
    private final class Stage: SongTurnStage {
        var seen: CGFloat = 0
        var ends: [() -> Void] = []
        var velocity: CGFloat = 0
        var built: [SongSeed] = []

        func ready(_ song: SongSeed) { built.append(song) }
        func place(_ offset: CGFloat) { seen = offset }
        func slide(to offset: CGFloat, velocity: CGFloat, seconds: Double, done: @escaping () -> Void) {
            self.velocity = velocity
            ends.append(done)
        }
        func fade(_ change: @escaping () -> Void) { change() }
        func turned() {}
        func rested() {}
    }

    private let stage = Stage()

    private func turn(at place: Int) throws -> SongTurn {
        let turn = SongTurn(try XCTUnwrap(run.song(at: place)))
        turn.width = 390
        turn.stage = stage
        return turn
    }

    private func turns(_ travel: CGFloat, _ velocity: CGFloat, width: CGFloat = 390) -> Int {
        SongTurnMath.turns(travel: travel, total: travel, velocity: velocity, width: width)
    }

    func testAThirdOfThePageOrAFlickLands() {
        XCTAssertEqual(turns(-100, 0), 0)
        XCTAssertEqual(turns(-131, 0), 1)
        XCTAssertEqual(turns(-20, -600), 1)
        XCTAssertEqual(turns(-200, 600), 0, "thrown back: they changed their mind")
        XCTAssertEqual(turns(210, 0, width: 1_194), -1, "an iPad does not ask for half its screen")
        XCTAssertEqual(turns(0, 900), 0)
        XCTAssertEqual(SongTurnMath.turns(travel: -60, total: 30, velocity: -900, width: 390), 1, "caught on its way and thrown on")
    }

    func testTheNextSongComesInFromTheRightAndTakesThePlace() throws {
        let turn = try turn(at: 0)
        XCTAssertTrue(turn.begins(side: 1))
        turn.drag(-150)
        let next = try XCTUnwrap(turn.coming?.song)
        XCTAssertEqual(next.playKey, "Db", "in its own key")
        XCTAssertEqual(stage.built, [next], "asked for once")
        XCTAssertEqual(stage.seen, -150)
        turn.release(-150, velocity: -700)
        XCTAssertEqual(turn.offset, -406)
        XCTAssertEqual(stage.velocity, -700, "it goes on at the finger's pace")
        stage.ends.last?()
        XCTAssertEqual(turn.front, next)
        XCTAssertEqual(stage.seen, 0)
        XCTAssertTrue(turn.atRest)
    }

    /// Opened from its row, a song is still the one its neighbours know: its page is not built twice.
    func testTheSongOpenedIsTheOneBeforeTheNext() throws {
        let seed = try XCTUnwrap(SongSeed(song("Santo", key: "G"), origin: "setlist-0", set: run, spot: 0))
        XCTAssertNotNil(seed.origin)
        let turn = SongTurn(seed)
        XCTAssertEqual(turn.front.neighbour(1)?.neighbour(-1), turn.front)
        turn.open(seed)
        XCTAssertEqual(turn.front.neighbour(1)?.neighbour(-1), turn.front)
    }

    /// The next finger does not wait for the slide to end, and the pages do not jump under it.
    func testAFingerCatchesThePagesOnTheirWay() throws {
        let turn = try turn(at: 0)
        XCTAssertTrue(turn.begins(side: 1))
        turn.drag(-150)
        turn.release(-150, velocity: -900)
        let next = try XCTUnwrap(turn.coming?.song)
        // As a screen would tell it from the new song's place: 60 to go.
        stage.seen = 60
        XCTAssertTrue(turn.begins(side: 1))
        XCTAssertEqual(turn.front, next)
        XCTAssertEqual(stage.seen, 60)
        turn.drag(-40)
        XCTAssertEqual(turn.coming?.song.spot, 0, "still seen at its left")
        XCTAssertEqual(stage.seen, 20)
        turn.release(-40, velocity: -900)
        XCTAssertEqual(turn.coming?.song.spot, 2, "thrown on to the third")
        stage.ends.first?()
        XCTAssertEqual(turn.front, next, "the first slide's end is not the second's")
        stage.ends.last?()
        XCTAssertEqual(turn.front.spot, 2)
    }

    func testAShortDragChangesNothing() throws {
        let turn = try turn(at: 1)
        let front = turn.front
        XCTAssertTrue(turn.begins(side: -1))
        turn.drag(60)
        XCTAssertEqual(turn.coming?.side, -1)
        turn.release(60, velocity: 0)
        stage.ends.last?()
        XCTAssertEqual(turn.front, front)
        XCTAssertTrue(turn.atRest)
    }

    func testTheFingerMayTurnBackPastWhereItStarted() throws {
        let turn = try turn(at: 1)
        _ = turn.begins(side: 1)
        turn.drag(-40)
        XCTAssertEqual(turn.coming?.song.spot, 2)
        turn.drag(40)
        XCTAssertEqual(turn.coming?.song.spot, 0)
    }

    func testBeforeTheFirstStandsTheServiceAndAfterTheLastNothing() throws {
        let first = try turn(at: 0)
        XCTAssertFalse(first.begins(side: -1), "that way is the system's own")
        let last = try turn(at: 2)
        XCTAssertTrue(last.begins(side: 1))
        last.drag(-100)
        XCTAssertNil(last.coming)
        XCTAssertEqual(last.offset, -30, accuracy: 0.001)
        last.drag(-900)
        XCTAssertEqual(last.offset, -SongTurnMath.most)
        last.release(-900, velocity: -2_000)
        XCTAssertEqual(last.front.spot, 2)
    }

    func testASongFromTheBibliotecaDoesNotTurn() {
        let seed = SongSeed(slug: "santo", title: "Santo")
        let turn = SongTurn(seed)
        XCTAssertFalse(turn.begins(side: 1))
        XCTAssertNil(SetSteps(seed) { _ in })
        XCTAssertNil(SetSteps(SetRun([song("Santo", key: "G")]).song(at: 0)!) { _ in }, "a set of one")
    }

    func testTwoQuickTapsOfTheArrowAreTwoSongs() throws {
        let turn = try turn(at: 0)
        var told: [Bool] = []
        turn.changed = { _, fromPage in told.append(fromPage) }
        turn.go(1, fromPage: true)
        let next = try XCTUnwrap(turn.coming?.song)
        XCTAssertEqual(turn.offset, -406)
        turn.go(1)
        XCTAssertEqual(turn.front, next)
        XCTAssertEqual(turn.coming?.song.spot, 2)
        turn.go(1)
        XCTAssertEqual(turn.front.spot, 2)
        stage.ends.last?()
        XCTAssertNil(turn.coming)
        XCTAssertEqual(told, [true, false])
    }

    func testASlideCutShortSaysNothing() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(side: 1)
        turn.drag(-150)
        turn.release(-150, velocity: 0)
        turn.go(1)
        XCTAssertEqual(turn.front.spot, 1)
        stage.ends.first?()
        XCTAssertEqual(turn.front.spot, 1, "the first slide's end is not the second's")
        stage.ends.last?()
        XCTAssertEqual(turn.front.spot, 2)
        XCTAssertTrue(turn.atRest)
    }

    func testAnArrowTakesThePageFromTheFinger() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(side: 1)
        turn.drag(-60)
        turn.go(1)
        turn.drag(-10)
        turn.release(-10, velocity: 0)
        turn.cancel()
        XCTAssertEqual(turn.offset, -406)
        XCTAssertEqual(stage.seen, -60, "from where the finger had it")
        turn.finish()
        XCTAssertEqual(turn.front.spot, 1)
    }

    func testReduceMotionSwitchedOnUnderAFingerLeavesNothingHalfway() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(side: 1)
        turn.drag(-150)
        turn.still = true
        XCTAssertEqual(turn.offset, 0)
        XCTAssertNil(turn.coming)
        turn.release(-150, velocity: 0)
        XCTAssertEqual(turn.front.spot, 0)
    }

    func testASongRenamedFromItsPageKeepsItsNewAddress() throws {
        let turn = try turn(at: 0)
        let first = turn.front
        turn.rename(first, to: "santo-santo")
        turn.go(1)
        turn.finish()
        XCTAssertEqual(turn.address(of: turn.front), "casa-de-luz")
        turn.go(-1)
        turn.finish()
        XCTAssertEqual(turn.address(of: turn.front), "santo-santo")
    }

    func testReduceMotionChangesTheSongWithNothingFollowingTheFinger() throws {
        let turn = try turn(at: 0)
        turn.still = true
        XCTAssertTrue(turn.begins(side: 1))
        turn.drag(-150)
        XCTAssertEqual(turn.offset, 0)
        XCTAssertNil(turn.coming)
        turn.release(-40, velocity: -900)
        XCTAssertEqual(turn.front.spot, 0)
        XCTAssertTrue(turn.begins(side: 1))
        turn.release(-80, velocity: 0)
        XCTAssertEqual(turn.front.spot, 1)
        turn.go(-1)
        XCTAssertEqual(turn.front.spot, 0)
    }

    func testWhereASongStandsIsSaidAsInAtril() throws {
        let steps = try XCTUnwrap(SetSteps(try XCTUnwrap(run.song(at: 1))) { _ in })
        XCTAssertEqual(steps.index, 1)
        XCTAssertEqual(steps.beside(1)?.slug, "santo")
        XCTAssertNil(steps.beside(2))
        XCTAssertEqual(SetSteps.said(try XCTUnwrap(run.song(at: 1))), "Casa de luz, canción 2 de 3")
    }

    func testTheMiddleOfTheBarGivesWayToTheButtons() {
        XCTAssertEqual(BarWithMiddle.middle(room: 351, start: 44, middle: 132, end: 84, spacing: 8), 109.5)
        XCTAssertEqual(BarWithMiddle.middle(room: 351, start: 44, middle: 132, end: 150, spacing: 8), 61, "a large «Editar»")
    }

    /// A page that waits grows in steps, and ends with everything a page opened by itself has.
    func testAPageGrowsToItsWhole() {
        let steps = Array(SongDrawn.first...SongDrawn.whole)
        let lines = steps.map(SongDrawn.lines)
        XCTAssertEqual(lines, lines.sorted())
        XCTAssertGreaterThan(lines[0], 0)
        XCTAssertEqual(lines.last, .max)
        XCTAssertFalse(SongDrawn.mixes(SongDrawn.first))
        XCTAssertFalse(SongDrawn.rest(SongDrawn.first))
        XCTAssertTrue(SongDrawn.mixes(SongDrawn.whole))
        XCTAssertTrue(SongDrawn.rest(SongDrawn.whole))
    }
}
