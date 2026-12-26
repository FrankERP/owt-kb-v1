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

    /// The same song in the same key, twice: only the row that was tapped tells one from the other.
    func testASongSungTwiceGoesOnFromTheRowThatWasTapped() throws {
        let rows = [song("Santo", key: "G"), song("Perdida", key: "D", slug: nil), song("Casa de luz", key: "Db"), song("Santo", key: "G"), song("Digno", key: "D")]
        let run = SetRun(rows)
        XCTAssertEqual(SetRun.spot(ofRow: 3, in: rows), 2, "a row that points nowhere has no place in the set")
        let second = try XCTUnwrap(SongSeed(rows[3], set: run, spot: SetRun.spot(ofRow: 3, in: rows)))
        XCTAssertEqual(second.place?.index, 2)
        XCTAssertEqual(second.next?.slug, "digno")
        XCTAssertEqual(second.rooted.place?.index, 2, "kept when an iPad's width changes")
        XCTAssertEqual(run.song(at: 0)?.next?.next?.next?.slug, "digno", "«Sigue» never walks in a circle")
        XCTAssertNotEqual(run.song(at: 0), run.song(at: 2), "two pages, not one")
        // The place is only believed while that song is still there.
        XCTAssertEqual(run.place(slug: "casa-de-luz", key: "Db", spot: 0), 1)
        XCTAssertEqual(run.place(slug: "santo", key: "G", spot: 9), 0)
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
    private let lines: [StageLine] = (0..<12).map { (row: Int) -> StageLine in
        let top = CGFloat(row) * 30
        return StageLine(top: top, bottom: top + 30, heading: row == 5 || row == 10)
    }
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

    /// The letter grows, the screen turns: every line moves and the page starts again on the one it started on.
    func testTheTopLineStaysWhenTheLinesMove() throws {
        let bigger = lines.map { StageLine(top: $0.top * 1.6, bottom: $0.bottom * 1.6, heading: $0.heading) }
        let held = try XCTUnwrap(StagePages.line(at: 150, in: lines))
        XCTAssertEqual(held, 5)
        XCTAssertEqual(bigger[held].top, 240)
        XCTAssertEqual(StagePages.line(at: 170, in: lines), 5, "the line the edge cuts is the one being read")
        XCTAssertNil(StagePages.line(at: 0, in: lines), "the top stays the top")
        XCTAssertNil(StagePages.line(at: 150, in: []))
    }
}

/// Atril over a page whose services are read again underneath.
@MainActor
final class StageOverARefreshTests: XCTestCase {
    private func sung(_ titles: [String]) -> SetRun {
        SetRun(titles.map {
            AppSong(
                id: $0, slug: $0.lowercased(), title: $0, author: nil, key: "G", songKey: "G", bpm: nil, timeSig: nil,
                cover: nil, coverLarge: nil, medley: nil, leads: []
            )
        })
    }

    private func screen(_ place: SetPlace) -> StageScreen {
        StageScreen(place: place, loads: [:], keys: SongKeyMemory(), retry: { _ in })
    }

    /// The set came back with one song while the third was on the stand: this crashed (index out of range).
    func testASetThatComesBackShorterDoesNotTouchTheStand() {
        let host = UIHostingController(rootView: screen(SetPlace(run: sung(["Santo", "Digno", "Gracia"]), index: 2)))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        host.rootView = screen(SetPlace(run: sung(["Santo"]), index: 0))
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertNotNil(host.view.window)
        window.isHidden = true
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
    }

    func testAtrilOpensInABiggerLetterOnATablet() {
        XCTAssertEqual(StageTextSize.standard(width: 393), 1.3)
        XCTAssertEqual(StageTextSize.standard(width: 599), 1.3)
        XCTAssertEqual(StageTextSize.standard(width: 600), 1.75)
        for width: CGFloat in [393, 1_180] { XCTAssertTrue(StageTextSize.steps.contains(StageTextSize.standard(width: width))) }
    }

    func testWhereToTapIsShownTwice() {
        XCTAssertTrue(StageHint.isDue(seen: 0))
        XCTAssertTrue(StageHint.isDue(seen: 1))
        XCTAssertFalse(StageHint.isDue(seen: 2))
    }

    /// The way the chords step in: the shorter way round the circle.
    func testAKeyChangeIsHeardGoingUpOrDown() {
        XCTAssertTrue(Transpose.rises(from: 0, to: 1))
        XCTAssertFalse(Transpose.rises(from: 0, to: -1))
        XCTAssertFalse(Transpose.rises(from: 3, to: 0))
        XCTAssertTrue(Transpose.rises(from: 10, to: 0), "a chart in A opened in G goes back up two")
    }
}
