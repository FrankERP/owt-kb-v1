import XCTest
@testable import Backstage

/// What the menu's commands reach (iPad with a keyboard, Mac).
@MainActor
final class AppShortcutsTests: XCTestCase {
    func testClosingReachesThePageOnTopOnly() {
        let shortcuts = AppShortcuts(sheetIsUp: { false })
        shortcuts.close()
        XCTAssertEqual(shortcuts.closes, 0, "nothing open, nothing to close")
        let (service, song) = (UUID(), UUID())
        shortcuts.pageShown(service)
        shortcuts.pageShown(song)
        // Shown again (the initial report and a return): still one page.
        shortcuts.pageShown(song)
        XCTAssertEqual(shortcuts.topPage, song)
        shortcuts.close()
        XCTAssertEqual(shortcuts.closes, 1)
        shortcuts.pageGone(song)
        XCTAssertEqual(shortcuts.topPage, service)
        shortcuts.pageGone(service)
        XCTAssertNil(shortcuts.topPage)
    }

    func testTheKeyMovesOnTheSongOnScreenAndNeverUnderAtril() {
        let shortcuts = AppShortcuts(sheetIsUp: { false })
        shortcuts.moveKey(by: 1)
        XCTAssertEqual(shortcuts.keyMoves, 0, "no page on screen")
        shortcuts.pageShown(UUID())
        shortcuts.moveKey(by: -1)
        shortcuts.moveKey(by: -1)
        XCTAssertEqual(shortcuts.keyMoves, 2, "twice is two half steps")
        XCTAssertEqual(shortcuts.keyMove, -1)
        let covered = AppShortcuts(sheetIsUp: { true })
        covered.pageShown(UUID())
        covered.moveKey(by: 1)
        XCTAssertEqual(covered.keyMoves, 0)
    }

    func testUnderASheetTheScreenBehindDoesNotMove() {
        let shortcuts = AppShortcuts(sheetIsUp: { true })
        shortcuts.pageShown(UUID())
        shortcuts.close()
        shortcuts.ask(.tab(1))
        XCTAssertEqual(shortcuts.closes, 0)
        XCTAssertEqual(shortcuts.requests, 0)
        shortcuts.send()
        XCTAssertEqual(shortcuts.sends, 1, "a message is written in a sheet too")
    }

    func testTheSameRequestTwiceIsAskedTwiceAndTheSearchIsTakenOnce() {
        let shortcuts = AppShortcuts(sheetIsUp: { false })
        shortcuts.ask(.tab(2))
        shortcuts.ask(.tab(2))
        XCTAssertEqual(shortcuts.request, .tab(2))
        XCTAssertEqual(shortcuts.requests, 2)
        XCTAssertFalse(shortcuts.consumeSearch())
        shortcuts.openSearch()
        XCTAssertTrue(shortcuts.consumeSearch())
        XCTAssertFalse(shortcuts.consumeSearch())
    }
}
