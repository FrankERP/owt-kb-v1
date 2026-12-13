import XCTest
@testable import Backstage

/// The Biblioteca's two navigations hand over what was shown when the width changes (IP1).
final class LibraryNavigationTests: XCTestCase {
    private let first = SongSeed(slug: "a-ti-me-rindo", title: "A Ti Me Rindo")
    private let linked = SongSeed(slug: "way-maker", title: "Way Maker")

    private func slugs(_ path: [Route]) -> [String] {
        path.map { route in
            if case .song(let seed) = route { return seed.slug }
            return "other"
        }
    }

    func testNarrowToWideMakesTheFirstSongTheChoice() {
        let split = LibraryNavigation.toSplit([.song(first), .song(linked)])
        XCTAssertEqual(split.chosen?.slug, first.slug)
        XCTAssertNil(split.chosen?.origin, "the choice is shown beside the list, never zoomed from a row")
        XCTAssertEqual(slugs(split.detail), [linked.slug])
    }

    func testAnEmptyStackClearsAnOlderChoice() {
        let split = LibraryNavigation.toSplit([])
        XCTAssertNil(split.chosen)
        XCTAssertTrue(split.detail.isEmpty)
    }

    func testWideToNarrowStacksTheChoiceAndWhatItOpened() {
        let path = LibraryNavigation.toStack(.init(chosen: first, detail: [.song(linked)]))
        XCTAssertEqual(slugs(path), [first.slug, linked.slug])
    }

    func testNoChoiceGivesTheList() {
        XCTAssertTrue(LibraryNavigation.toStack(.init(chosen: nil, detail: [])).isEmpty)
    }

    func testARoundTripKeepsTheSameSongs() {
        let start: [Route] = [.song(first), .song(linked)]
        XCTAssertEqual(slugs(LibraryNavigation.toStack(LibraryNavigation.toSplit(start))), slugs(start))
    }
}
