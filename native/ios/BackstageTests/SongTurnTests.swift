import XCTest
@testable import Backstage

/// A set's songs passing from one to another (ADR-0112).
@MainActor
final class SongTurnTests: XCTestCase {
    private func song(_ title: String, key: String?) -> AppSong {
        AppSong(
            id: title, slug: title.lowercased().replacingOccurrences(of: " ", with: "-"), title: title, author: nil,
            key: key, songKey: "C", bpm: nil, timeSig: nil, cover: nil, coverLarge: nil, medley: nil, leads: []
        )
    }

    private var run: SetRun { SetRun([song("Santo", key: "G"), song("Casa de luz", key: "Db"), song("Santo", key: "G")]) }

    private var ends: [() -> Void] = []

    private func turn(at place: Int) throws -> SongTurn {
        let turn = SongTurn(try XCTUnwrap(run.song(at: place)))
        turn.width = 390
        // As on a screen, a slide is still on its way when the next thing happens; `ends` are what it would say.
        turn.animate = { [weak self] _, move, done in
            move()
            self?.ends.append(done)
        }
        return turn
    }

    func testAThirdOfThePageOrAFlickLands() {
        XCTAssertFalse(SongTurnMath.lands(travel: -100, velocity: 0, width: 390))
        XCTAssertTrue(SongTurnMath.lands(travel: -131, velocity: 0, width: 390))
        XCTAssertTrue(SongTurnMath.lands(travel: -20, velocity: -600, width: 390))
        XCTAssertFalse(SongTurnMath.lands(travel: -200, velocity: 600, width: 390), "thrown back: they changed their mind")
        XCTAssertTrue(SongTurnMath.lands(travel: 210, velocity: 0, width: 1_194), "an iPad does not ask for half its screen")
        XCTAssertFalse(SongTurnMath.lands(travel: 0, velocity: 900, width: 390))
    }

    func testTheNextSongComesInFromTheRightAndTakesThePlace() throws {
        let turn = try turn(at: 0)
        XCTAssertTrue(turn.begins(on: turn.front, side: 1))
        turn.drag(-150)
        let next = try XCTUnwrap(turn.coming?.song)
        XCTAssertEqual(next.playKey, "Db", "in its own key")
        XCTAssertEqual(turn.x(of: turn.front), -150)
        XCTAssertEqual(turn.x(of: next), 390 + SongTurnMath.gap - 150)
        turn.release(-150, velocity: 0)
        XCTAssertEqual(turn.x(of: next), 0)
        // The next finger does not wait for the slide to end.
        XCTAssertTrue(turn.begins(on: next, side: -1))
        XCTAssertEqual(turn.front, next)
        XCTAssertEqual(turn.pages, [next])
        XCTAssertEqual(turn.x(of: next), 0)
    }

    func testAShortDragChangesNothing() throws {
        let turn = try turn(at: 1)
        let front = turn.front
        XCTAssertTrue(turn.begins(on: front, side: -1))
        turn.drag(60)
        XCTAssertEqual(turn.coming?.side, -1)
        turn.release(60, velocity: 0)
        XCTAssertTrue(turn.begins(on: front, side: 1))
        XCTAssertEqual(turn.pages, [front])
    }

    func testTheFingerMayTurnBackPastWhereItStarted() throws {
        let turn = try turn(at: 1)
        _ = turn.begins(on: turn.front, side: 1)
        turn.drag(-40)
        XCTAssertEqual(turn.coming?.song.spot, 2)
        turn.drag(40)
        XCTAssertEqual(turn.coming?.song.spot, 0)
    }

    func testBeforeTheFirstStandsTheServiceAndAfterTheLastNothing() throws {
        let first = try turn(at: 0)
        XCTAssertFalse(first.begins(on: first.front, side: -1), "that way is the system's own")
        let last = try turn(at: 2)
        XCTAssertTrue(last.begins(on: last.front, side: 1))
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
        XCTAssertFalse(turn.begins(on: seed, side: 1))
        XCTAssertNil(SetSteps(seed) { _ in })
        XCTAssertNil(SetSteps(SetRun([song("Santo", key: "G")]).song(at: 0)!) { _ in }, "a set of one")
    }

    func testAnArrowSlidesOnceThePageStandsThere() throws {
        let turn = try turn(at: 0)
        var told: [Bool] = []
        turn.changed = { _, fromPage in told.append(fromPage) }
        turn.go(1, fromPage: true)
        let next = try XCTUnwrap(turn.coming?.song)
        XCTAssertEqual(turn.offset, 0)
        turn.stands(next)
        XCTAssertEqual(turn.x(of: next), 0)
        // Two quick taps are two songs.
        turn.go(1)
        XCTAssertEqual(turn.front, next)
        XCTAssertEqual(turn.coming?.song.spot, 2)
        turn.go(1)
        XCTAssertEqual(turn.front.spot, 2)
        XCTAssertNil(turn.coming)
        XCTAssertEqual(told, [true, false])
    }

    func testASlideCutShortSaysNothing() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(on: turn.front, side: 1)
        turn.drag(-150)
        turn.release(-150, velocity: 0)
        turn.go(1)
        XCTAssertEqual(turn.front.spot, 1)
        ends.forEach { $0() }
        XCTAssertEqual(turn.front.spot, 1, "the first slide's end is not the second's")
        turn.stands(try XCTUnwrap(turn.coming?.song))
        ends.last?()
        XCTAssertEqual(turn.front.spot, 2)
        XCTAssertEqual(turn.pages.count, 1)
    }

    /// Nobody says again that a page stands there when it never left.
    func testAnArrowNeverWaitsForAPageThatIsStillThere() throws {
        let turn = try turn(at: 0)
        XCTAssertTrue(turn.begins(on: turn.front, side: 1))
        turn.drag(-60)
        turn.release(-60, velocity: 0)
        turn.go(1)
        let second = try XCTUnwrap(turn.coming?.song)
        XCTAssertEqual(turn.x(of: second), 0, "on its way back out, and in again")
        turn.go(-1)
        XCTAssertEqual(turn.front, second)
        XCTAssertEqual(turn.coming?.song.spot, 0)
        XCTAssertEqual(turn.x(of: try XCTUnwrap(turn.coming?.song)), 0, "the one that was leaving")
        turn.finish()
        XCTAssertEqual(turn.front.spot, 0)
    }

    func testAnArrowTakesThePageFromTheFinger() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(on: turn.front, side: 1)
        turn.drag(-60)
        turn.go(1)
        turn.drag(-10)
        turn.release(-10, velocity: 0)
        turn.cancel()
        XCTAssertEqual(turn.offset, -(390 + SongTurnMath.gap))
        turn.finish()
        XCTAssertEqual(turn.front.spot, 1)
    }

    func testReduceMotionSwitchedOnUnderAFingerLeavesNothingHalfway() throws {
        let turn = try turn(at: 0)
        _ = turn.begins(on: turn.front, side: 1)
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
        XCTAssertTrue(turn.begins(on: turn.front, side: 1))
        turn.drag(-150)
        XCTAssertEqual(turn.offset, 0)
        XCTAssertNil(turn.coming)
        turn.release(-40, velocity: -900)
        XCTAssertEqual(turn.front.spot, 0)
        XCTAssertTrue(turn.begins(on: turn.front, side: 1))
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
}
