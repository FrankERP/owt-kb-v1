import XCTest
@testable import Backstage

/// The key a song opens in: the service's from a setlist, the catalogue's from the Biblioteca.
final class ChartOpeningTests: XCTestCase {
    private func chart(_ key: String?, chordPro: Bool = true) -> SongChart {
        SongChart(key: key, content: chordPro ? "[G]Santo" : "G\nSanto", chordPro: chordPro)
    }

    func testTheBibliotecaOpensTheFirstChartAsWritten() {
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A"), chart("G")], songKey: "A", playKey: nil),
            ChartChoice(chart: 0, written: "A", semitones: 0)
        )
    }

    func testASetlistOpensTheChartWrittenInItsKey() {
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A"), chart("G")], songKey: "A", playKey: "G"),
            ChartChoice(chart: 1, written: "G", semitones: 0)
        )
        // Two spellings of one pitch are one key, and a plain-text chart in it counts too.
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A"), chart("C#", chordPro: false)], songKey: "A", playKey: "Db"),
            ChartChoice(chart: 1, written: "C#", semitones: 0)
        )
    }

    func testWithoutOneTheFirstChordProChartIsMoved() {
        let choice = ChartOpening.choice(charts: [chart("E", chordPro: false), chart("A")], songKey: "E", playKey: "G")
        XCTAssertEqual(choice, ChartChoice(chart: 1, written: "A", semitones: 10))
        XCTAssertEqual(Transpose.key("A", by: choice.semitones), "G")
        // A chart that names no key was written in the song's.
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart(nil)], songKey: "C", playKey: "D"),
            ChartChoice(chart: 0, written: "C", semitones: 2)
        )
    }

    func testPlainTextAndUnreadableKeysAreShownAsWritten() {
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A", chordPro: false)], songKey: "A", playKey: "G"),
            ChartChoice(chart: 0, written: "A", semitones: 0)
        )
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A")], songKey: "A", playKey: "Do"),
            ChartChoice(chart: 0, written: "A", semitones: 0)
        )
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart(nil)], songKey: nil, playKey: "G"),
            ChartChoice(chart: 0, written: nil, semitones: 0)
        )
    }

    func testAnEarlierChoiceStandsOnlyOnTheSameChart() {
        let picked = ChartChoice(chart: 1, written: "G", semitones: 3)
        XCTAssertTrue(ChartOpening.fits(picked, charts: [chart("A"), chart("G")], songKey: "A"))
        XCTAssertFalse(ChartOpening.fits(picked, charts: [chart("A"), chart("E")], songKey: "A"), "rewritten in another key")
        XCTAssertFalse(ChartOpening.fits(picked, charts: [chart("A")], songKey: "A"), "gone")
    }

    @MainActor
    func testAPickIsRememberedForThatSongInThatKeyOnly() {
        let memory = SongKeyMemory()
        let picked = ChartChoice(chart: 0, written: "A", semitones: 5)
        memory.remember(picked, slug: "gracia", playKey: "Db")
        XCTAssertEqual(memory.choice(slug: "gracia", playKey: "C#"), picked)
        XCTAssertNil(memory.choice(slug: "gracia", playKey: "G"), "another service, another key")
        XCTAssertNil(memory.choice(slug: "gracia", playKey: nil), "the Biblioteca keeps its own")
        XCTAssertNil(memory.choice(slug: "otra", playKey: "Db"))
        memory.clear()
        XCTAssertNil(memory.choice(slug: "gracia", playKey: "Db"))
    }

    func testASetlistsSongCarriesBothKeys() throws {
        let song = AppSong(
            id: "s1", slug: "gracia", title: "Gracia", author: nil, key: "G", songKey: "A", bpm: nil, timeSig: nil,
            cover: nil, coverLarge: nil, medley: nil, leads: []
        )
        let seed = try XCTUnwrap(SongSeed(song))
        XCTAssertEqual(seed.playKey, "G")
        XCTAssertEqual(seed.key, "A")
        XCTAssertEqual(seed.rooted.playKey, "G")
        XCTAssertNil(SongSeed(slug: "gracia", title: "Gracia").playKey)
    }

    func testTheMixesOpenInTheServicesKeyWhenThereIsOne() {
        let mixes = ["A", "G"].map {
            SongMix(key: "m-\($0)", label: "Banda completa", family: "full", familyLabel: "Banda completa", tone: $0, bars: [])
        }
        XCTAssertEqual(Mixes.openingKey(mixes, playKey: "G", songKey: "A"), "G")
        XCTAssertEqual(Mixes.openingKey(mixes, playKey: "D", songKey: "A"), "A", "none in D: the song's own, as before")
        XCTAssertEqual(Mixes.openingKey(mixes, playKey: nil, songKey: "A"), "A")
    }

    func testTwoSpellingsAreOneKeyAndAMinorIsAnother() {
        XCTAssertTrue(Transpose.same("C#", "Db"))
        XCTAssertTrue(Transpose.same("G", "G"))
        XCTAssertFalse(Transpose.same("A", "Am"))
        XCTAssertFalse(Transpose.same("A", "Do"))
    }
}

/// «Últimas veces tocada» (Frank 2026-12-23): when the song was last played, in which key and who led.
final class SongHistoryTests: XCTestCase {
    private func detail(_ extra: String) throws -> SongDetail {
        try JSONDecoder().decode(SongResponse.self, from: Data("""
        {"song":{"id":"s1","slug":"gracia","title":"Gracia","original":null,"artist":null,"key":"A","bpm":null,"timeSig":null,
         "cover":null,"coverLarge":null,"tags":[],"addedAt":null,"lyrics":null,"charts":[],"links":[]\(extra)}}
        """.utf8)).song
    }

    func testDecodesTheLastPlays() throws {
        let song = try detail("""
        ,"history":[{"date":"2026-12-20","day":"sunday","key":"G","leaders":["Gaby","Hugo"]},
                    {"date":"2026-11-07","day":"saturday","key":null,"leaders":[]}]
        """)
        XCTAssertEqual(song.history, [
            SongPlay(date: "2026-12-20", key: "G", leaders: ["Gaby", "Hugo"]),
            SongPlay(date: "2026-11-07", key: nil, leaders: []),
        ])
    }

    func testAnOlderServerOrABrokenHistoryNeverLosesTheSong() throws {
        XCTAssertEqual(try detail("").history, [])
        XCTAssertEqual(try detail(#","history":null"#).history, [])
        XCTAssertEqual(try detail(#","history":"nada""#).history, [])
        XCTAssertEqual(try detail(#","history":[{"day":"sunday"},{"date":"2026-12-20"}]"#).history.map(\.date), ["2026-12-20"])
    }

    func testTheWords() {
        let both = SongPlay(date: "2026-12-20", key: "G", leaders: ["Gaby", "Hugo"])
        XCTAssertEqual(both.dayLine, "Domingo 20 de diciembre de 2026")
        XCTAssertEqual(both.leadersLine, "Dirigieron Gaby y Hugo")
        XCTAssertEqual(SongPlay(date: "2026-11-07", key: nil, leaders: ["Gaby"]).leadersLine, "Dirigió Gaby")
        XCTAssertNil(SongPlay(date: "2026-11-07", key: nil, leaders: []).leadersLine, "nobody known: no filler words")
    }
}
