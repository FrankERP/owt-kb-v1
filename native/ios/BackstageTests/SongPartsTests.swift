import XCTest
@testable import Backstage

/// The web's tables (app/utils/__tests__/sectionAt.test.ts and songParts.test.ts): a change goes to the three apps. The
/// words are invented.
final class SongPartsTests: XCTestCase {
    func testTheSectionBeingRead() {
        func at(_ tops: [CGFloat], end: Bool = false) -> Int? { PageSections.at(tops, line: 240, atEnd: end) }
        XCTAssertEqual(at([400, 1200, 1900]), 0, "the top of the page")
        XCTAssertEqual(at([-900, 200, 800]), 1, "one that crossed the line")
        XCTAssertEqual(at([-900, 260, 800]), 0, "one that has not")
        XCTAssertEqual(at([-2000, -900, 100]), 2, "several gone by")
        XCTAssertEqual(at([-900, -100, 700], end: true), 2, "a short last one, at the end of the page")
        XCTAssertEqual(at([100, 100, 900]), 0, "two side by side are the first")
        XCTAssertNil(at([]))
    }

    func testThePartsOfTheWords() {
        func parts(_ text: String) -> [[String]] { SongPart.all(in: text).map { [$0.name, $0.first] } }
        XCTAssertEqual(parts(""), [])
        XCTAssertEqual(parts("Una línea\nOtra"), [])
        XCTAssertEqual(parts("# Coro\nUna línea"), [], "a single part has nowhere to jump")
        XCTAssertEqual(parts("# Verso\nUna línea\nOtra\n\n# Coro\n\nCanta"), [["Verso", "Una línea"], ["Coro", "Canta"]])
        XCTAssertEqual(
            parts("# Coro\nCanta\n# Verso 2\nOtra\n# CORO\nCanta\n# Coro\nMás"),
            [["Coro", "Canta"], ["Verso 2", "Otra"], ["CORO (2)", "Canta"], ["Coro (3)", "Más"]]
        )
        XCTAssertEqual(parts("# Intro\n[G] [D]\n# Verso\n[G]Una [D/F#]línea  // x\n"), [["Intro", ""], ["Verso", "Una línea x"]])
        XCTAssertEqual(parts("# Verso\n**Una** *línea*\r\n# Coro\r\n"), [["Verso", "Una línea"], ["Coro", ""]])
        XCTAssertEqual(parts("# \nUna\n# Verso\nDos\n# Coro\nTres"), [["Verso", "Dos"], ["Coro", "Tres"]])
    }
}
