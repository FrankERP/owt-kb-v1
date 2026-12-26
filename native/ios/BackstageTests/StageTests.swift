import SwiftUI
import UIKit
import XCTest
@testable import Backstage

/// The set a song was opened from: what «Sigue» and Atril read (ADR-0102).
final class SetRunTests: XCTestCase {
    private func song(_ title: String, key: String?, slug: String? = "") -> AppSong {
        AppSong(
            id: title, slug: slug == "" ? title.lowercased().replacingOccurrences(of: " ", with: "-") : slug, title: title, author: nil,
            key: key, songKey: "C", bpm: nil, timeSig: nil, cover: nil, coverLarge: nil, medley: nil, leads: []
        )
    }

    private var run: SetRun { SetRun([song("Santo", key: "G"), song("Casa de luz", key: "Db"), song("Santo", key: "A")]) }

    func testWhatComesNextIsBySongAndKey() {
        XCTAssertEqual(run.song(at: 0)?.next?.slug, "casa-de-luz")
        XCTAssertEqual(run.song(at: 0)?.next?.playKey, "Db", "in the key it is played in that day")
        XCTAssertEqual(run.place(slug: "casa-de-luz", key: "C#"), 1, "one key under its two names")
        XCTAssertEqual(run.place(slug: "santo", key: "A"), 2)
        XCTAssertNil(run.song(at: 2)?.next, "the last one")
    }

    func testTheNextSongStillKnowsItsSet() {
        let next = run.song(at: 0)?.next
        XCTAssertEqual(next?.place?.index, 1)
        XCTAssertEqual(next?.next?.playKey, "A")
    }

    func testASongFromElsewhereIsNotTheSets() {
        XCTAssertNil(run.place(slug: "santo", key: nil), "from the Biblioteca")
        XCTAssertNil(run.place(slug: "casa-de-luz", key: "D"), "from another service")
        XCTAssertNil(SongSeed(slug: "santo", title: "Santo").next)
        XCTAssertNil(SongSeed(slug: "santo", title: "Santo").place)
        XCTAssertEqual(SetRun([song("Santo", key: nil)]).place(slug: "santo", key: nil), 0, "a set that names no key")
    }

    func testASongThatPointsNowhereIsLeftOut() {
        let run = SetRun([song("Santo", key: "G"), song("Perdida", key: "D", slug: nil), song("Casa de luz", key: "Db")])
        XCTAssertEqual(run.song(at: 0)?.next?.slug, "casa-de-luz")
    }

    func testTheSetTravelsWithTheSong() {
        let seed = run.song(at: 1)
        XCTAssertEqual(seed?.rooted.set, run, "kept when an iPad's width changes")
        XCTAssertNil(SetRun(alone: seed!).songs[0].set)
    }

    func testALineTakesTheShortTitle() {
        XCTAssertEqual(SongTitle.main("Cordero y León (Lion and The Lamb)"), "Cordero y León")
        XCTAssertEqual(SongTitle.main("(En vivo)"), "(En vivo)")
        XCTAssertEqual(SongTitle.main("Así eres (Way) [acústica]"), "Así eres (Way) [acústica]")
        XCTAssertEqual(SongTitle.main("Santo ()"), "Santo ()")
        XCTAssertEqual(SongTitle.main(" Santo "), "Santo")
    }
}

/// Atril's pages, in the web's own cases (app/utils/__tests__/stage.test.ts).
final class StagePagesTests: XCTestCase {
    /// Twelve lines of 30 with headings at 5 and 10, on a screen that holds five and a half.
    private let lines = (0..<12).map { StageLine(top: CGFloat($0) * 30, bottom: CGFloat($0) * 30 + 30, heading: $0 == 5 || $0 == 10) }
    private let height: CGFloat = 165

    func testAPageStartsOnTheFirstLineThatDidNotFitWhole() {
        let plain = lines.map { StageLine(top: $0.top, bottom: $0.bottom) }
        XCTAssertEqual(StagePages.next(plain, from: 0, height: height), 150)
        XCTAssertEqual(StagePages.next(plain, from: 0, height: 185), 180)
    }

    func testAHeadingIsNotLeftAloneAtTheFoot() {
        XCTAssertEqual(StagePages.next(lines, from: 0, height: 185), 150)
    }

    func testTheWholeSongIsReadWithoutSkippingALine() {
        var seen: Set<Int> = []
        var at: CGFloat? = 0
        var pages = 0
        while let top = at, pages < 20 {
            for (index, line) in lines.enumerated() where line.top >= top - 2 && line.bottom <= top + height + 2 { seen.insert(index) }
            at = StagePages.next(lines, from: top, height: height)
            pages += 1
        }
        XCTAssertNil(at)
        XCTAssertEqual(seen.count, 12)
    }

    func testALineTallerThanTheScreenMovesByTheScreen() {
        let tall = [StageLine(top: 0, bottom: 400), StageLine(top: 400, bottom: 430)]
        XCTAssertEqual(StagePages.next(tall, from: 0, height: 150), 150)
        XCTAssertEqual(StagePages.next(tall, from: 150, height: 150), 300)
        XCTAssertNil(StagePages.next(tall, from: 300, height: 150), "the last line is already on screen")
    }

    func testBackGoesAPageThenToTheTopThenToTheSongBefore() {
        XCTAssertEqual(StagePages.previous(lines, from: 300, height: height), 150)
        XCTAssertEqual(StagePages.previous(lines, from: 150, height: height), 0)
        XCTAssertNil(StagePages.previous(lines, from: 0, height: height))
    }

    func testASongReachedBackwardsOpensOnTheLastPageOfItsOwnWalk() {
        XCTAssertEqual(StagePages.last(lines, height: height), 300)
        XCTAssertNil(StagePages.next(lines, from: 300, height: height))
        XCTAssertEqual(StagePages.last(lines, height: 1_000), 0, "it fits whole")
        XCTAssertEqual(StagePages.last([], height: height), 0)
    }

    func testTheLastPageHasTheRoomToStartOnItsLine() {
        // The last page starts at 300 and the song ends at 360: 105 of blank let the scroll reach it.
        XCTAssertEqual(StagePages.blank(lines, height: height, atLeast: 18), 105)
        XCTAssertEqual(StagePages.blank([StageLine(top: 0, bottom: 30)], height: 30, atLeast: 18), 18)
        XCTAssertEqual(StagePages.blank([], height: height, atLeast: 18), 18)
    }

    func testNothingLaidOutNeverHoldsTheSetBack() {
        XCTAssertNil(StagePages.next([], from: 0, height: height))
        XCTAssertNil(StagePages.previous([], from: 0, height: height))
    }
}

/// The pedals and the letter.
final class StageControlsTests: XCTestCase {
    func testEveryPedalsKeyTurnsThePage() {
        for code in [UIKeyboardHIDUsage.keyboardPageDown, .keyboardRightArrow, .keyboardDownArrow, .keyboardSpacebar, .keyboardReturnOrEnter] {
            XCTAssertEqual(StageKey(code), .forward)
        }
        for code in [UIKeyboardHIDUsage.keyboardPageUp, .keyboardLeftArrow, .keyboardUpArrow] {
            XCTAssertEqual(StageKey(code), .back)
        }
        XCTAssertEqual(StageKey(.keyboardEscape), .close)
        XCTAssertNil(StageKey(.keyboardA))
    }

    func testAtrilsLetterHasItsOwnSteps() {
        XCTAssertEqual(StageTextSize.steps, [1, 1.15, 1.3, 1.5, 1.75, 2.1, 2.5])
        XCTAssertEqual(SongTextSize.larger(than: 1.75, on: StageTextSize.steps), 2.1)
        XCTAssertNil(SongTextSize.larger(than: 2.5, on: StageTextSize.steps))
        XCTAssertNil(SongTextSize.smaller(than: 1, on: StageTextSize.steps))
        XCTAssertEqual(SongTextSize.scale(StageTextSize.standard, on: StageTextSize.steps), 1.3)
    }

    /// The way the chords step in: the shorter way round the circle.
    func testAKeyChangeIsHeardGoingUpOrDown() {
        XCTAssertTrue(Transpose.rises(from: 0, to: 1))
        XCTAssertFalse(Transpose.rises(from: 0, to: -1))
        XCTAssertFalse(Transpose.rises(from: 3, to: 0))
        XCTAssertTrue(Transpose.rises(from: 10, to: 0), "a chart in A opened in G goes back up two")
    }
}
