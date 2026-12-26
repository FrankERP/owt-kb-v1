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

    func testTheWayBackIsTheServicesKeyAndOutsideOfOneTheWrittenKey() {
        XCTAssertEqual(ChartOpening.home(written: "G", playKey: "E"), 9)
        XCTAssertEqual(Transpose.key("G", by: ChartOpening.home(written: "G", playKey: "E")), "E")
        XCTAssertEqual(ChartOpening.home(written: "C#", playKey: "Db"), 0)
        XCTAssertEqual(ChartOpening.home(written: "G", playKey: nil), 0)
        XCTAssertEqual(ChartOpening.home(written: nil, playKey: "E"), 0)
    }

    func testPlainTextAndUnreadableKeysAreShownAsWritten() {
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A", chordPro: false)], songKey: "A", playKey: "G"),
            ChartChoice(chart: 0, written: "A", semitones: 0)
        )
        XCTAssertEqual(
            ChartOpening.choice(charts: [chart("A")], songKey: "A", playKey: "Modal"),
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

    private func detail(_ charts: [SongChart], key: String?) -> SongDetail {
        let song = LibrarySong(
            id: "s1", slug: "gracia", title: "Gracia", original: nil, artist: nil, key: key, bpm: nil, timeSig: nil,
            cover: nil, coverLarge: nil, tags: [], addedAt: nil
        )
        return SongDetail(song: song, lyrics: nil, charts: charts, links: [])
    }

    /// The head of the page: the key that sounds, moving with the chart's own − and +.
    func testTheHeadNamesTheKeyThatSounds() {
        let song = detail([chart("A")], key: "A")
        XCTAssertEqual(ChartOpening.head(song, playKey: nil, picked: nil).key, "A")
        XCTAssertEqual(ChartOpening.head(song, playKey: "G", picked: nil).key, "G")
        let up = ChartOpening.head(song, playKey: "G", picked: ChartChoice(chart: 0, written: "A", semitones: 11))
        XCTAssertEqual(up.key, "Ab")
        XCTAssertEqual(up.original, "A")
        XCTAssertEqual(ChartOpening.head(detail([chart("A")], key: nil), playKey: nil, picked: ChartChoice(chart: 0, written: "A", semitones: 2)).original, "A")
        let other = ChartOpening.head(detail([chart("G")], key: "A"), playKey: nil, picked: nil)
        XCTAssertEqual(other.original, "G", "at rest in the Biblioteca: no «orig.», whatever the catalogue says")
        // Nothing here moves: the head keeps what no other part of the page says, the key the team plays it in.
        XCTAssertEqual(ChartOpening.head(detail([chart("A", chordPro: false)], key: "A"), playKey: "G", picked: nil).key, "G")
        XCTAssertEqual(ChartOpening.head(detail([], key: "A"), playKey: "G", picked: nil).key, "G")
    }

    /// Atril's head: what is played from the chart on screen, so a plain-text one says the key it was written in.
    func testAtrilNamesTheKeyOfTheChartOnScreen() {
        XCTAssertEqual(ChartOpening.sounding(detail([chart("A")], key: "A"), playKey: "G", picked: nil), "G")
        XCTAssertEqual(ChartOpening.sounding(detail([chart("A", chordPro: false)], key: "A"), playKey: "G", picked: nil), "A")
        XCTAssertNil(ChartOpening.sounding(detail([], key: "A"), playKey: "G", picked: nil))
        let stale = ChartChoice(chart: 3, written: "E", semitones: 1)
        XCTAssertEqual(ChartOpening.sounding(detail([chart("A")], key: "A"), playKey: "G", picked: stale), "G", "a pick of a chart that is gone")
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

    /// The set the play opens (Frank 2026-12-24), in the services door's own song shape.
    func testDecodesTheWholeSetAndTheFaces() throws {
        let song = try detail("""
        ,"history":[{"date":"2026-12-19","day":"saturday","key":"G","leaders":["Gaby"],
                     "leads":[{"name":"Gaby","seat":"Lead","photo":null,"mine":false}],
                     "songs":[{"id":"s2","slug":"digno","title":"Digno","author":"Su Presencia","key":"D","songKey":"C","bpm":72,"timeSig":"4/4","cover":null,"coverLarge":null,"medley":null,"leads":[]},
                              {"id":"roto"},
                              {"id":"s1","slug":"gracia","title":"Gracia","author":null,"key":"G","songKey":"A","bpm":null,"timeSig":null,"cover":null,"coverLarge":null,"medley":null,"leads":[]}]}]
        """)
        let play = try XCTUnwrap(song.history.first)
        XCTAssertEqual(play.songs.map(\.title), ["Digno", "Gracia"], "a song this build cannot read is dropped, never the play")
        XCTAssertEqual(play.songs.map(\.key), ["D", "G"])
        XCTAssertEqual(play.faces.map(\.name), ["Gaby"])
        XCTAssertEqual(play.kind, .saturday)
        XCTAssertEqual(play.dayName, "Sábado")
        XCTAssertEqual(play.dateLine, "19 de diciembre de 2026")
        XCTAssertEqual(play.countLine, "2 canciones")
        XCTAssertEqual(SongSeed(play.songs[0])?.playKey, "D", "a song opened from the set opens in that day's key")
    }

    func testAPlayWithNoSetStillHasItsFaces() {
        let play = SongPlay(date: "2026-12-20", key: nil, leaders: ["Gaby", "Hugo"])
        XCTAssertTrue(play.songs.isEmpty)
        XCTAssertEqual(play.faces.map(\.initials), ["GA", "HU"])
        XCTAssertEqual(play.kind, .sunday)
    }

    func testTheWords() {
        let both = SongPlay(date: "2026-12-20", key: "G", leaders: ["Gaby", "Hugo"])
        XCTAssertEqual(both.dayLine, "Domingo 20 de diciembre de 2026")
        XCTAssertEqual(both.leadersLine, "Dirigieron Gaby y Hugo")
        XCTAssertEqual(SongPlay(date: "2026-11-07", key: nil, leaders: ["Gaby"]).leadersLine, "Dirigió Gaby")
        XCTAssertNil(SongPlay(date: "2026-11-07", key: nil, leaders: []).leadersLine, "nobody known: no filler words")
    }
}

/// «A−» and «A+»: the contract's steps, and nothing past the ends.
final class SongTextSizeTests: XCTestCase {
    func testTheStepsAndTheirEnds() {
        XCTAssertEqual(SongTextSize.larger(than: 1), 1.15)
        XCTAssertEqual(SongTextSize.smaller(than: 1), 0.9)
        XCTAssertNil(SongTextSize.smaller(than: 0.9))
        XCTAssertNil(SongTextSize.larger(than: 1.75))
        XCTAssertEqual(SongTextSize.larger(than: 1.5), 1.75)
    }

    func testANumberFromElsewhereLandsOnTheNearestStep() {
        XCTAssertEqual(SongTextSize.scale(1), 1)
        XCTAssertEqual(SongTextSize.scale(1.2), 1.15)
        XCTAssertEqual(SongTextSize.scale(9), 1.75)
        XCTAssertEqual(SongTextSize.scale(0), 0.9)
    }
}

/// Where a song is cut into two columns on a wide screen.
final class SongColumnRuleTests: XCTestCase {
    private let line = ChartLine.chords([ChordSegment(chord: "G", lyric: "Santo")])

    private func section(_ name: String, _ count: Int) -> [ChartLine] {
        [.heading(name)] + Array(repeating: line, count: count) + [.blank]
    }

    func testCutsAtTheHeadingThatEvensTheColumns() {
        let song = section("Verso", 4) + section("Coro", 4) + section("Puente", 4) + section("Coro", 4)
        XCTAssertEqual(SongColumnRule.split(song), 12, "two sections on each side")
    }

    func testAShortSongAndOneLongSectionKeepOneColumn() {
        XCTAssertNil(SongColumnRule.split(section("Verso", 3) + section("Coro", 3)))
        XCTAssertNil(SongColumnRule.split(section("Verso", 20)))
        XCTAssertNil(SongColumnRule.split(section("Intro", 1) + section("Verso", 20)), "a sliver beside a long column")
        XCTAssertNil(SongColumnRule.split([]))
    }

    func testWithNoHeadingsItCutsBetweenStanzas() {
        let stanza = Array(repeating: ChartLine.text("Santo"), count: 6)
        let song = stanza + [.blank, .blank] + stanza + [.blank] + stanza + [.blank] + stanza
        XCTAssertEqual(SongColumnRule.split(song), 15)
    }

    func testALyricsBracketsAreNotChords() {
        XCTAssertEqual(LyricsView.lines("# Coro\n[x2] Santo\n \nSanto"), [.heading("Coro"), .text("[x2] Santo"), .blank, .text("Santo")])
    }
}
