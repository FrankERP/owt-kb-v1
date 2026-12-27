import XCTest
@testable import Backstage

/// «Ver tonos»: the answer the server suite builds (`native/contract/song-key-history.json`) decodes, and every word
/// about it is the web's.
final class SongKeyHistoryTests: XCTestCase {
    private struct Contract: Decodable {
        struct Words: Decodable {
            let original: String
            let times: String
            let title: String
            let tags: [String?]
            let unkeyed: String?
            let mine: [String]
            let more: String?
            let notMine: String
            let partners: [[String]]
            let foot: String?
        }
        struct Fixed: Decodable {
            let button: String
            let never: String
            let mine: String
            let partner: String
            let apart: [String]
            let openPlays: String
            let done: String
        }
        let answer: [String: SongKeyHistory]
        let fixed: Fixed
        let words: [String: Words]
    }

    private static func contract() throws -> Contract {
        let native = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // BackstageTests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // native
        let file = native.appendingPathComponent("contract").appendingPathComponent("song-key-history.json")
        return try JSONDecoder().decode(Contract.self, from: Data(contentsOf: file))
    }

    /// The same answer, for the snapshots.
    static func answer() throws -> [String: SongKeyHistory] { try contract().answer }

    func testTheWordsAreTheWebs() throws {
        let contract = try Self.contract()
        XCTAssertEqual(contract.words.count, 5)
        for (id, words) in contract.words {
            let h = try XCTUnwrap(contract.answer[id], id)
            XCTAssertEqual(SongKeyHistoryCopy.times(h.total), words.times, id)
            XCTAssertEqual(SongKeyHistoryCopy.title(h), words.title, id)
            XCTAssertEqual(h.keys.map { SongKeyHistoryCopy.tag(run: $0.run, original: Transpose.same($0.key, words.original)) }, words.tags, id)
            XCTAssertEqual(SongKeyHistoryCopy.unkeyed(h), words.unkeyed, id)
            XCTAssertEqual(h.mine.plays.map { SongKeyHistoryCopy.play($0) }, words.mine, id)
            XCTAssertEqual(SongKeyHistoryCopy.more(h.mine.more), words.more, id)
            XCTAssertEqual(SongKeyHistoryCopy.notMine(h), words.notMine, id)
            XCTAssertEqual(h.partners.map { $0.plays.map { SongKeyHistoryCopy.play($0) } }, words.partners, id)
            XCTAssertEqual(SongKeyHistoryCopy.foot(h), words.foot, id)
        }
    }

    func testThePartsAreNamedAsTheWebs() throws {
        let fixed = try Self.contract().fixed
        XCTAssertEqual(SongKeyHistoryCopy.button, fixed.button)
        XCTAssertEqual(SongKeyHistoryCopy.never, fixed.never)
        XCTAssertEqual("\(SongKeyHistoryCopy.mine) \(SongKeyHistoryCopy.you)", fixed.mine)
        XCTAssertEqual(SongKeyHistoryCopy.partner("Beto"), fixed.partner)
        XCTAssertEqual(SongKeyHistoryCopy.apart("Beto"), fixed.apart)
        XCTAssertEqual(SongKeyHistoryCopy.plays, fixed.openPlays)
        XCTAssertEqual(SongKeyHistoryCopy.done, fixed.done)
    }

    func testWhatTheSheetDrawsIsInTheAnswer() throws {
        let rio = try XCTUnwrap(Self.answer()["rio"])
        XCTAssertEqual(rio.keys.map(\.key), ["C", "Db", "D"])
        XCTAssertEqual(rio.keys.map(\.count), [21, 6, 2])
        XCTAssertEqual(rio.apart, SongKeyHistory.Apart(mine: "Db", name: "Beto", theirs: "C"))
        XCTAssertEqual(rio.partners.map(\.name), ["Beto"])
    }

    func testOneIsSaidAsOne() {
        let none = SongKeyHistory.Led(plays: [], more: 0)
        func history(total: Int, unkeyed: Int = 0, known: Int) -> SongKeyHistory {
            SongKeyHistory(slug: nil, total: total, unkeyed: unkeyed, known: known, keys: [], mine: none, partners: [], apart: nil)
        }
        XCTAssertEqual(SongKeyHistoryCopy.title(history(total: 1, known: 1)), "Se ha tocado 1 vez")
        XCTAssertEqual(SongKeyHistoryCopy.notMine(history(total: 2, known: 1)), "No apareces en la vez que sabemos quién dirigió. De la otra no hay dato.")
        XCTAssertEqual(SongKeyHistoryCopy.unkeyed(history(total: 3, unkeyed: 2, known: 0)), "2 veces no tienen tono guardado.")
        XCTAssertEqual(SongKeyHistoryCopy.more(1), "y 1 vez más")
        XCTAssertNil(SongKeyHistoryCopy.foot(history(total: 1, known: 1)))
    }
}
