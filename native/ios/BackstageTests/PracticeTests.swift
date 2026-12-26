import XCTest
@testable import Backstage

/// The numbers of practising, the web's own (app/utils/__tests__/practice.test.ts).
final class PracticeTests: XCTestCase {
    func testABarIsTheUpperNumber() {
        XCTAssertEqual(Practice.beatsPerBar("6/8"), 6)
        XCTAssertEqual(Practice.beatsPerBar("3/4"), 3)
        XCTAssertEqual(Practice.beatsPerBar(nil), 4)
        XCTAssertEqual(Practice.beatsPerBar("libre"), 4)
        XCTAssertEqual(Practice.beatsPerBar("0/4"), 4)
    }

    func testTheWordsGoByAtEightBeatsALine() {
        // Ten lines at 60 are 80 seconds: 1,600 points go by at 20 a second.
        XCTAssertEqual(Practice.autoscrollSpeed(height: 1_600, lines: 10, bpm: 60), 20, accuracy: 0.001)
        XCTAssertEqual(Practice.autoscrollSpeed(height: 1_600, lines: 10, bpm: 120), 40, accuracy: 0.001)
        XCTAssertEqual(Practice.autoscrollSpeed(height: 1_600, lines: 10, bpm: nil), Practice.autoscrollSpeed(height: 1_600, lines: 10, bpm: 80))
        XCTAssertEqual(Practice.autoscrollSpeed(height: 100, lines: 40, bpm: 60), 8, "never slower than it can be seen to move")
        XCTAssertEqual(Practice.autoscrollSpeed(height: 9_000, lines: 1, bpm: 200), 160, "nor faster than it can be read")
        XCTAssertEqual(Practice.autoscrollSpeed(height: 500, lines: 0, bpm: 90), 8)
    }

    func testOnlySungLinesCount() {
        let lines = ChordPro.lines("# Verso\n[G]Santo\n\nEres santo\n# Coro\n[C]Digno")
        XCTAssertEqual(Practice.lyricLines(lines), 3)
    }

    func testTheSpeedsStepAndStop() {
        XCTAssertEqual(Practice.autoscrollRate(from: 1, by: 1), 1.25)
        XCTAssertEqual(Practice.autoscrollRate(from: 1, by: -1), 0.75)
        XCTAssertNil(Practice.autoscrollRate(from: 2, by: 1))
        XCTAssertNil(Practice.autoscrollRate(from: 0.5, by: -1))
        XCTAssertEqual(Practice.nextMixSpeed(after: 1), 0.75)
        XCTAssertEqual(Practice.nextMixSpeed(after: 0.75), 0.5)
        XCTAssertEqual(Practice.nextMixSpeed(after: 0.5), 1)
        XCTAssertEqual(Practice.times(0.75), "0.75×")
        XCTAssertEqual(Practice.times(1), "1×")
    }

    func testTheRingFollowsTheBeat() {
        XCTAssertEqual(Practice.beatProgress(at: 0, bpm: 120), 0)
        XCTAssertEqual(Practice.beatProgress(at: 1.25, bpm: 120), 0.5, accuracy: 0.0001)
        XCTAssertEqual(Practice.beatProgress(at: -0.01, bpm: 120), 1, "not before the first one sounds")
    }
}

/// The click, sample by sample.
final class ClickTrackTests: XCTestCase {
    private let click = ClickTrack(bpm: 120, beatsPerBar: 3, sampleRate: 48_000)

    /// The loudest sample of a beat's click.
    private func peak(_ click: ClickTrack, beat: Int) -> Float {
        let start = click.onset(ofBeat: beat)
        return (start..<start + 200).map { abs(click.sample(at: $0)) }.max() ?? 0
    }

    func testEachBeatStartsOnItsOwnSample() {
        XCTAssertEqual(click.onset(ofBeat: 0), 2_400, "the audio has a moment to start")
        XCTAssertEqual(click.onset(ofBeat: 1), 2_400 + 24_000)
        XCTAssertEqual(click.onset(ofBeat: 1_000), 2_400 + 24_000_000)
    }

    func testAnUnevenTempoNeverDrifts() {
        // 48,000 × 60 / 73 is no whole number of samples: an hour later the beat is still within one of its place.
        let uneven = ClickTrack(bpm: 73, beatsPerBar: 4, sampleRate: 48_000)
        let beat = 73 * 60
        XCTAssertEqual(uneven.onset(ofBeat: beat), 2_400 + 48_000 * 3_600, accuracy: 1)
        XCTAssertGreaterThan(peak(uneven, beat: beat), 0.3)
    }

    func testItSoundsOnTheBeatAndIsQuietBetween() {
        XCTAssertEqual(click.sample(at: 0), 0)
        XCTAssertEqual(click.sample(at: 2_399), 0)
        XCTAssertGreaterThan(peak(click, beat: 0), 0.3)
        XCTAssertGreaterThan(peak(click, beat: 1), 0.3)
        // Thirty milliseconds and it is over.
        XCTAssertEqual(click.sample(at: 2_400 + 1_440), 0)
        XCTAssertEqual(click.sample(at: 2_400 + 12_000), 0)
    }

    func testTheFirstBeatOfTheBarIsHigher() {
        XCTAssertEqual((0..<7).map { click.isAccent(beat: $0) }, [true, false, false, true, false, false, true])
        // A quarter of a period in, the accent's 1,000 Hz is at its top (12 samples of 48) and the other's 800 is not.
        let accent = click.sample(at: click.onset(ofBeat: 0) + 12)
        let plain = click.sample(at: click.onset(ofBeat: 1) + 12)
        XCTAssertGreaterThan(accent, plain)
        XCTAssertEqual(plain, click.sample(at: click.onset(ofBeat: 2) + 12), accuracy: 0.0001)
    }
}

/// «Repetir una parte».
final class MixLoopTests: XCTestCase {
    func testTwoTapsMarkAPartInEitherOrder() {
        let first = MixLoop.marking(nil, at: 30)
        XCTAssertEqual(first, MixLoop(start: 30))
        XCTAssertEqual(MixLoop.marking(first, at: 42), MixLoop(start: 30, end: 42))
        XCTAssertEqual(MixLoop.marking(first, at: 18), MixLoop(start: 18, end: 30))
    }

    func testADoubleTapIsNotAPart() {
        let first = MixLoop(start: 30)
        XCTAssertEqual(MixLoop.marking(first, at: 30.9), first, "still waiting for its end")
        XCTAssertEqual(MixLoop.marking(first, at: 31), MixLoop(start: 30, end: 31))
    }

    func testMarkingOverAPartStartsAnother() {
        XCTAssertEqual(MixLoop.marking(MixLoop(start: 30, end: 42), at: 60), MixLoop(start: 60))
    }

    func testLeavingThePartEndsItAndStayingDoesNot() {
        let part = MixLoop(start: 30, end: 42)
        XCTAssertTrue(part.survives(seekTo: 35))
        XCTAssertTrue(part.survives(seekTo: 29.6), "its own start, give or take a finger")
        XCTAssertFalse(part.survives(seekTo: 29))
        XCTAssertFalse(part.survives(seekTo: 42))
        XCTAssertTrue(MixLoop(start: 30).survives(seekTo: 90), "looking for where it ends")
        XCTAssertTrue(MixLoop(start: 30).survives(seekTo: 10), "or for where it starts: the two ends come in either order")
    }

    func testItGoesBackAtItsEnd() {
        let part = MixLoop(start: 30, end: 42)
        XCTAssertFalse(part.wraps(at: 41.9))
        XCTAssertTrue(part.wraps(at: 42))
        XCTAssertFalse(MixLoop(start: 30).wraps(at: 90))
    }

    @MainActor
    func testThePlayerKeepsTheRules() {
        let track = MixPlayer.Track(slug: "santo", mixKey: "k1", title: "Santo", label: "Bajo", artist: nil, cover: nil)
        let player = MixPlayer.fixture(track: track, status: .playing, elapsed: 42, duration: 120, loop: MixLoop(start: 30))
        player.markLoop()
        XCTAssertEqual(player.loop, MixLoop(start: 30, end: 42))
        player.seek(toSeconds: 35)
        XCTAssertNotNil(player.loop)
        player.seek(toSeconds: 90)
        XCTAssertNil(player.loop, "gone elsewhere on purpose")
        player.markLoop()
        player.setSpeed(0.5)
        player.stop()
        XCTAssertNil(player.loop)
        XCTAssertEqual(player.speed, 1, "closing the player starts over")
        player.markLoop()
        XCTAssertNil(player.loop, "nothing loaded, nothing to mark")
    }

    /// The end marked first and the start looked for with the person's own seek, which used to throw the mark away.
    @MainActor
    func testAPartMarkedBackwardsThroughASeek() {
        let track = MixPlayer.Track(slug: "santo", mixKey: "k1", title: "Santo", label: "Bajo", artist: nil, cover: nil)
        let player = MixPlayer.fixture(track: track, status: .playing, elapsed: 42, duration: 120)
        player.markLoop()
        player.seek(toSeconds: 30)
        XCTAssertEqual(player.elapsed, 30)
        XCTAssertEqual(player.loop, MixLoop(start: 42))
        player.markLoop()
        XCTAssertEqual(player.loop, MixLoop(start: 30, end: 42))
        player.seek(toSeconds: 0)
        XCTAssertNil(player.loop, "back to the beginning is out of the part")
    }

    @MainActor
    func testAnotherMixDropsThePartAndKeepsTheSpeed() {
        let track = MixPlayer.Track(slug: "santo", mixKey: "k1", title: "Santo", label: "Bajo", artist: nil, cover: nil)
        let player = MixPlayer.fixture(track: track, status: .playing, elapsed: 5, duration: 120, speed: 0.75, loop: MixLoop(start: 1, end: 4))
        player.resolve = { _, _ in .failed("No hay conexión.") }
        player.toggle(MixPlayer.Track(slug: "santo", mixKey: "k2", title: "Santo", label: "Teclado", artist: nil, cover: nil))
        XCTAssertNil(player.loop)
        XCTAssertEqual(player.speed, 0.75)
    }
}

/// What the click does to the sound of another app.
final class SoundSessionTests: XCTestCase {
    func testTheClickLeavesAnotherAppsMusicAloneUnlessAMixIsHeard() {
        XCTAssertEqual(SoundSession.options(for: .click, mixSounds: false), .mixWithOthers, "a mix left paused included")
        XCTAssertEqual(SoundSession.options(for: .click, mixSounds: true), [])
        XCTAssertEqual(SoundSession.options(for: .mix, mixSounds: false), [], "about to sound")
    }
}

/// Where the words can scroll by themselves.
@MainActor
final class AutoscrollOfferTests: XCTestCase {
    func testNotInTwoColumns() {
        let autoscroll = Autoscroll()
        autoscroll.roomHeight = 800
        autoscroll.wordsHeight = 2_000
        XCTAssertTrue(autoscroll.isOffered)
        autoscroll.drawn(inTwoColumns: true)
        XCTAssertFalse(autoscroll.isOffered, "one column would go by and the other be left behind")
        autoscroll.drawn(inTwoColumns: false)
        XCTAssertTrue(autoscroll.isOffered)
        autoscroll.wordsHeight = 700
        XCTAssertFalse(autoscroll.isOffered, "the words already fit")
    }
}
