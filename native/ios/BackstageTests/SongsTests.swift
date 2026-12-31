import SwiftUI
import XCTest
@testable import Backstage

final class SongsDecodingTests: XCTestCase {
    func testDecodesTheCatalogue() throws {
        let json = """
        { "songs": [ { "id": "s1", "slug": "cordero", "title": "Cordero y León", "original": "Lion and The Lamb",
          "artist": "Leeland", "key": "G", "bpm": 90, "timeSig": null, "cover": null, "coverLarge": null,
          "tags": [ { "slug": "up-beat", "name": "Up beat" } ], "addedAt": "2026-01-02T03:04:05Z" } ] }
        """
        let songs = try JSONDecoder().decode(SongsResponse.self, from: Data(json.utf8)).songs
        XCTAssertEqual(songs.first?.byline, "Lion and The Lamb · Leeland")
        XCTAssertEqual(songs.first?.bpm, 90)
    }

    /// Fable review 2026-12-23: one song that cannot be read is dropped, never the whole Biblioteca.
    func testABrokenSongIsDroppedNotTheCatalogue() throws {
        let json = """
        { "songs": [ { "id": "bad" },
          { "id": "s1", "slug": "cordero", "title": "Cordero y León", "original": null, "artist": null, "key": "G",
            "bpm": null, "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null } ] }
        """
        let songs = try JSONDecoder().decode(SongsResponse.self, from: Data(json.utf8)).songs
        XCTAssertEqual(songs.map(\.id), ["s1"])
    }

    func testDecodesAFlatSong() throws {
        let json = """
        { "song": { "id": "s1", "slug": "santo", "title": "Santo", "original": null, "artist": null, "key": "G",
          "bpm": null, "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null,
          "lyrics": "# Coro\\nSanto", "charts": [ { "key": "G", "content": "[G]Santo", "chordPro": true } ],
          "links": [ { "kind": "tutorial", "label": "Tutorial", "url": "https://youtu.be/t" } ] } }
        """
        let detail = try JSONDecoder().decode(SongResponse.self, from: Data(json.utf8)).song
        XCTAssertEqual(detail.song.slug, "santo")
        XCTAssertNil(detail.song.byline)
        XCTAssertEqual(detail.lyrics, "# Coro\nSanto")
        XCTAssertEqual(detail.charts.first?.chordPro, true)
        XCTAssertEqual(detail.links.first?.kind, "tutorial")
        // A server from before the mixes: a song with none, never a page that fails to decode.
        XCTAssertEqual(detail.mixes, [])
        XCTAssertNil(detail.preferredFamily)
    }

    func testDecodesTheMixes() throws {
        let json = """
        { "song": { "id": "s1", "slug": "santo", "title": "Santo", "original": null, "artist": null, "key": "G",
          "bpm": null, "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null,
          "lyrics": null, "charts": [], "links": [], "preferredFamily": "bass",
          "mixes": [ { "key": "k1", "label": "Banda completa", "family": "full", "familyLabel": "Banda completa", "tone": "G", "bars": [0, 50, 100] },
                     { "key": "k2", "label": "Bass", "family": "bass", "familyLabel": "Bajo", "tone": null, "bars": [] } ] } }
        """
        let detail = try JSONDecoder().decode(SongResponse.self, from: Data(json.utf8)).song
        XCTAssertEqual(detail.mixes.map(\.key), ["k1", "k2"])
        XCTAssertEqual(detail.mixes[0].bars, [0, 50, 100])
        XCTAssertNil(detail.mixes[1].tone)
        XCTAssertEqual(detail.preferredFamily, "bass")
        let audio = try JSONDecoder().decode(MixAudioResponse.self, from: Data(#"{"url":"https://cdn.sanity.io/files/p/d/a.mp3"}"#.utf8))
        XCTAssertEqual(audio.url, "https://cdn.sanity.io/files/p/d/a.mp3")
    }
}

final class MixesTests: XCTestCase {
    private func mix(_ key: String, family: String = "full", tone: String? = "G") -> SongMix {
        SongMix(key: key, label: key, family: family, familyLabel: family.uppercased(), tone: tone, bars: [])
    }

    func testListsOneSpellingPerPitchInPitchOrder() {
        let mixes = [mix("a", tone: "G"), mix("b", tone: "Db"), mix("c", tone: "C#"), mix("d", tone: nil), mix("e", tone: "?")]
        XCTAssertEqual(Mixes.tones(mixes), ["Db", "G"])
    }

    func testShowsTheSongsKeyByPitch() {
        let mixes = [mix("a", tone: "Db"), mix("b", tone: "G")]
        let selection = Mixes.forKey(mixes, key: "C#")
        XCTAssertEqual(selection.tone, "Db")
        XCTAssertTrue(selection.exact)
        XCTAssertEqual(selection.mixes.map(\.key), ["a"])
    }

    func testFallsBackToTheNearestKeyLowerOnATie() {
        let mixes = [mix("up", tone: "A"), mix("down", tone: "G")]
        let selection = Mixes.forKey(mixes, key: "Ab")
        XCTAssertEqual(selection.tone, "G")
        XCTAssertFalse(selection.exact)
        XCTAssertEqual(selection.mixes.map(\.key), ["down"])
        // Around the circle: B is one below C, nearer than D.
        XCTAssertEqual(Mixes.forKey([mix("b", tone: "B"), mix("d", tone: "D")], key: "C").tone, "B")
    }

    func testShowsEverythingWhenThereIsNothingToChoose() {
        let mixes = [mix("a", tone: nil), mix("b", tone: "G")]
        XCTAssertEqual(Mixes.forKey(mixes, key: nil), Mixes.Selection(tone: nil, exact: true, mixes: mixes))
        let toneless = [mix("a", tone: nil)]
        XCTAssertEqual(Mixes.forKey(toneless, key: "G"), Mixes.Selection(tone: nil, exact: true, mixes: toneless))
    }

    func testCutsTheServersOrderIntoFamilies() {
        let groups = Mixes.groups([mix("f"), mix("k1", family: "keys"), mix("k2", family: "keys"), mix("d", family: "drums")])
        XCTAssertEqual(groups.map(\.family), ["full", "keys", "drums"])
        XCTAssertEqual(groups[1].mixes.map(\.key), ["k1", "k2"])
        XCTAssertEqual(groups[1].label, "KEYS")
    }

    func testOffersThePersonsInstrumentThenTheBandThenTheFirst() {
        let mixes = [mix("f"), mix("k", family: "keys"), mix("b", family: "bass")]
        XCTAssertEqual(Mixes.preselected(mixes, family: "bass")?.key, "b")
        XCTAssertEqual(Mixes.preselected(mixes, family: "drums")?.key, "f")
        XCTAssertEqual(Mixes.preselected(mixes, family: nil)?.key, "f")
        XCTAssertEqual(Mixes.preselected([mix("k", family: "keys")], family: nil)?.key, "k")
        XCTAssertNil(Mixes.preselected([], family: "bass"))
    }

    func testWritesAClock() {
        XCTAssertEqual(Mixes.clock(0), "0:00")
        XCTAssertEqual(Mixes.clock(65.9), "1:05")
        XCTAssertEqual(Mixes.clock(600), "10:00")
        XCTAssertEqual(Mixes.clock(.nan), "0:00")
    }
}

@MainActor
final class MixPlayerTests: XCTestCase {
    private let track = MixPlayer.Track(slug: "santo", mixKey: "k1", title: "Santo", label: "Bajo", artist: nil, cover: nil)

    func testAFailedAnswerSaysWhyAndAnotherTapAsksAgain() async {
        let player = MixPlayer()
        var asked: [String] = []
        player.resolve = { slug, key in
            asked.append("\(slug)/\(key)")
            return .failed("No hay conexión.")
        }
        player.toggle(track)
        XCTAssertEqual(player.status, .loading)
        XCTAssertEqual(player.track, track)
        await settle { player.status != .loading }
        XCTAssertEqual(player.status, .failed("No hay conexión."))
        player.toggle(track)
        await settle { asked.count == 2 }
        XCTAssertEqual(asked, ["santo/k1", "santo/k1"])
    }

    func testASessionThatEndedLeavesNothingLoaded() async {
        let player = MixPlayer()
        player.resolve = { _, _ in .failed("") }
        player.toggle(track)
        await settle { player.track == nil }
        XCTAssertNil(player.track)
        XCTAssertEqual(player.status, .paused)
    }

    func testStoppingDropsALateAnswer() async {
        let player = MixPlayer()
        player.resolve = { _, _ in
            try? await Task.sleep(nanoseconds: 50_000_000)
            return .failed("tarde")
        }
        player.toggle(track)
        player.stop()
        try? await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertNil(player.track)
        XCTAssertEqual(player.status, .paused)
    }

    func testProgressIsAFractionOfTheLength() {
        XCTAssertEqual(MixPlayer.fixture(track: track, status: .playing, elapsed: 30, duration: 120).progress, 0.25)
        XCTAssertEqual(MixPlayer.fixture(track: track, status: .loading, elapsed: 0, duration: 0).progress, 0)
    }

    private func settle(_ done: () -> Bool) async {
        for _ in 0..<200 where !done() {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
    }
}

final class LibraryTests: XCTestCase {
    private func song(_ title: String, artist: String? = nil, key: String? = nil, added: String? = nil, original: String? = nil) -> LibrarySong {
        LibrarySong(id: title, slug: title, title: title, original: original, artist: artist, key: key, bpm: nil, timeSig: nil, cover: nil, coverLarge: nil, tags: [], addedAt: added)
    }

    func testFilesByFoldedLetterWithTheRestLast() {
        let groups = Library.byLetter([song("Él vive"), song("eres"), song("10,000 razones"), song("Ábrenos"), song("Cristo")])
        XCTAssertEqual(groups.map(\.letter), ["A", "C", "E", "#"])
        XCTAssertEqual(groups[2].songs.map(\.title), ["Él vive", "eres"])
    }

    func testTheWholeListAndTwoSongsAgreeOnTheOrder() {
        let all = [song("Él vive"), song("eres"), song("Ábrenos"), song("abrenos"), song("10,000 razones")]
        XCTAssertEqual(Library.byTitle(all).map(\.id), all.sorted(by: Library.byTitle).map(\.id))
        XCTAssertEqual(Library.byTitle(all).map(\.title), ["10,000 razones", "abrenos", "Ábrenos", "Él vive", "eres"])
    }

    /// Behind a picture that hides it, the placeholder is not built; behind one with holes it still has to be.
    func testOnlyAPictureWithNoHolesHidesWhatIsUnderIt() {
        func picture(opaque: Bool) -> UIImage {
            let format = UIGraphicsImageRendererFormat()
            format.opaque = opaque
            return UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4), format: format).image { _ in }
        }
        XCTAssertTrue(picture(opaque: true).isOpaque)
        XCTAssertFalse(picture(opaque: false).isOpaque)
    }

    func testRecentIsNewestFirstAndSkipsUndated() {
        let recent = Library.recent([song("a", added: "2026-01-01T00:00:00Z"), song("b"), song("c", added: "2026-03-01T00:00:00Z")], count: 8)
        XCTAssertEqual(recent.map(\.title), ["c", "a"])
    }

    func testSearchRanksTitleStartThenContainsThenOriginalArtistAndKey() {
        let all = [
            song("Gracia sublime"), song("Sublime gracia"), song("Cordero", original: "Graceful"),
            song("Nadie", artist: "Grupo Grace"), song("Rey", key: "G"), song("Otro"),
        ]
        XCTAssertEqual(Library.search(all, "gra").map(\.title), ["Gracia sublime", "Sublime gracia", "Cordero", "Nadie"])
        XCTAssertEqual(Library.search(all, "g").map(\.title), ["Gracia sublime", "Sublime gracia", "Cordero", "Nadie", "Rey"])
        XCTAssertEqual(Library.search(all, "  ").count, 6)
        XCTAssertEqual(Library.search([song("Él vive")], "el").count, 1)
    }

    func testSearchForgivesANearMissAfterTheExactMatches() {
        let all = [song("Gracia sublime"), song("Cordero", artist: "Elevation Worship"), song("Grande es"), song("Otro")]
        // One wrong letter, a missing one, an extra one.
        XCTAssertEqual(Library.search(all, "grasia").map(\.title), ["Gracia sublime"])
        XCTAssertEqual(Library.search(all, "gracia sublme").map(\.title), ["Gracia sublime"])
        XCTAssertEqual(Library.search(all, "elevattion").map(\.title), ["Cordero"])
        // An exact match still comes first, and a short word forgives nothing.
        XCTAssertEqual(Library.search(all, "gran").map(\.title), ["Grande es"])
        XCTAssertEqual(Library.search(all, "otra"), [])
        // A different first letter is a different word.
        XCTAssertEqual(Library.search(all, "tracia"), [])
        XCTAssertEqual(Library.distance("gracia", "grasia", limit: 1), 1)
        // Past the limit the count stops: more than one is all it says.
        XCTAssertGreaterThan(Library.distance("gracia", "gloria", limit: 1), 1)
        // As it sounds: a silent h, v for b, a soft c, and a doubled letter.
        let sung = [song("Hosanna"), song("Bendito"), song("Cielo abierto"), song("Santidad")]
        XCTAssertEqual(Library.search(sung, "ossana").map(\.title), ["Hosanna"])
        XCTAssertEqual(Library.search(sung, "vendito").map(\.title), ["Bendito"])
        XCTAssertEqual(Library.search(sung, "sielo").map(\.title), ["Cielo abierto"])
        XCTAssertEqual(Library.search(sung, "sanntid").map(\.title), ["Santidad"])
        // A word spelled right brings no neighbours with it.
        XCTAssertEqual(Library.search([song("Santo"), song("Santidad")], "santo").map(\.title), ["Santo"])
    }
}

final class TransposeTests: XCTestCase {
    func testSuggestsTheSmallestCapoForOpenShapes() {
        // G is an open key already; Ab is G a fret up; B is A two frets up; F is E one up.
        XCTAssertEqual(Transpose.capo(sounding: 7)?.fret, 0)
        XCTAssertEqual(Transpose.capo(sounding: 7)?.shape, "G")
        XCTAssertEqual(Transpose.capo(sounding: 8)?.fret, 1)
        XCTAssertEqual(Transpose.capo(sounding: 8)?.shape, "G")
        XCTAssertEqual(Transpose.capo(sounding: 11)?.fret, 2)
        XCTAssertEqual(Transpose.capo(sounding: 11)?.shape, "A")
        XCTAssertEqual(Transpose.capo(sounding: 5)?.fret, 1)
        XCTAssertEqual(Transpose.capo(sounding: 5)?.shape, "E")
        // A key moved below C wraps: −1 is B.
        XCTAssertEqual(Transpose.capo(sounding: -1)?.shape, "A")
    }

    func testAKeyAtRestKeepsItsSpelling() {
        XCTAssertEqual(Transpose.key("Db", by: 0), "Db")
        XCTAssertEqual(Transpose.key("Db", by: 12), "Db")
    }

    func testMovesKeysAndChordsWithTheirQuality() {
        XCTAssertEqual(Transpose.key("G", by: 2), "A")
        XCTAssertEqual(Transpose.key("Bbm", by: 1), "Bm")
        XCTAssertEqual(Transpose.key("C", by: -1), "B")
        XCTAssertEqual(Transpose.key("G", by: 1), "Ab")
        XCTAssertEqual(Transpose.key("Gm", by: 1), "G#m")
        XCTAssertEqual(Transpose.key("C", by: 1), "Db")
        XCTAssertEqual(Transpose.key("Cm", by: 1), "C#m")
        XCTAssertEqual(Transpose.chord("G/B", by: 2, sounding: "A"), "A/C#")
        XCTAssertEqual(Transpose.chord("F#m7", by: 3, sounding: "C"), "Am7")
        XCTAssertEqual(Transpose.chord("Dsus4", by: -2, sounding: "C"), "Csus4")
        XCTAssertEqual(Transpose.chord("N.C.", by: 2, sounding: "A"), "N.C.")
        XCTAssertEqual(Transpose.chord("x", by: 2, sounding: "A"), "x")
    }

    /// The same table as the web's `transpose.test.ts`: one song, one spelling on the three apps (ADR-0101).
    func testAMovedChordIsWrittenAsItsKeyWritesIt() {
        let inG = ["G", "Am", "Bm", "C", "D", "Em", "F#dim"]
        let expected = [
            ("Ab", "Ab Bbm Cm Db Eb Fm Gdim"),
            ("A", "A Bm C#m D E F#m G#dim"),
            ("Bb", "Bb Cm Dm Eb F Gm Adim"),
            ("B", "B C#m D#m E F# G#m A#dim"),
            ("C", "C Dm Em F G Am Bdim"),
            ("Db", "Db Ebm Fm Gb Ab Bbm Cdim"),
            ("D", "D Em F#m G A Bm C#dim"),
            ("Eb", "Eb Fm Gm Ab Bb Cm Ddim"),
            ("E", "E F#m G#m A B C#m D#dim"),
            ("F", "F Gm Am Bb C Dm Edim"),
            ("F#", "F# G#m A#m B C# D#m E#dim"),
        ]
        for (place, row) in expected.enumerated() {
            XCTAssertEqual(Transpose.key("G", by: place + 1), row.0)
            let moved = inG.map { Transpose.chord($0, by: place + 1, sounding: row.0) }.joined(separator: " ")
            XCTAssertEqual(moved, row.1)
        }
    }

    func testBorrowedLeadingAndBassNotesFollowTheChordTheyBelongTo() {
        XCTAssertEqual(Transpose.chord("C", by: -2, sounding: "C"), "Bb")
        XCTAssertEqual(Transpose.chord("Bb", by: -2, sounding: "C"), "Ab")
        XCTAssertEqual(Transpose.chord("D#dim7", by: -2, sounding: "C"), "C#dim7")
        XCTAssertEqual(Transpose.chord("G#m7b5", by: -2, sounding: "C"), "F#m7b5")
        XCTAssertEqual(Transpose.chord("Eb", by: 1, sounding: "Db"), "E")
        XCTAssertEqual(Transpose.chord("E/G#", by: 5, sounding: "F"), "A/C#")
        XCTAssertEqual(Transpose.chord("D/F#", by: 11, sounding: "F#"), "C#/E#")
        XCTAssertEqual(Transpose.chord("F/G", by: 1, sounding: "Db"), "Gb/Ab")
        XCTAssertEqual(Transpose.chord("B/D#", by: 4, sounding: "B"), "D#/G")
        XCTAssertEqual(Transpose.chord("E/G#", by: 4, sounding: "C#m"), "G#/B#")
        XCTAssertEqual(Transpose.chord("F", by: 6, sounding: "Ebm"), "Cb")
        XCTAssertEqual(Transpose.chord("G", by: 1, sounding: nil), "Ab")
    }

    /// The same table on the web and Android: up a tone from G.
    func testOnlyWhatIsAChordIsMoved() {
        let table = [
            ("G", "A"),
            ("G D", "A E"),
            ("C#m7/G#", "D#m7/A#"),
            ("Bb", "C"),
            ("B♭", "C"),
            ("Am - G", "Bm - A"),
            ("GMaj7", "AMaj7"),
            ("G.", "A."),
            ("G*", "A*"),
            ("Em7/", "F#m7/"),
            ("G///", "A///"),
            ("Em7 / D", "F#m7 / E"),
            ("G | D", "A | E"),
            ("G|D", "A|E"),
            ("Am-G", "Bm-A"),
            ("G-7", "A-7"),
            ("G D x2", "A E x2"),
            ("G D 2x", "A E 2x"),
            ("G x 2", "A x 2"),
            ("G (x3)", "A (x3)"),
            ("G (D)", "A (E)"),
            ("D (add9)", "E (add9)"),
            ("D no3", "E no3"),
            ("G Coro", "G Coro"),
            ("A tempo", "A tempo"),
            ("D.C.", "D.C."),
            ("2x", "2x"),
            ("//", "//"),
            ("N.C.", "N.C."),
            ("Coro", "Coro"),
            ("Estribillo", "Estribillo"),
            ("Final", "Final"),
            ("Bridge", "Bridge"),
            ("x2", "x2"),
        ]
        for (typed, moved) in table { XCTAssertEqual(Transpose.chord(typed, by: 2, sounding: "A"), moved, typed) }
        XCTAssertEqual(Transpose.chord("G D x2", by: 2, sounding: "A"), "A E x2", "how many times is not a chord, and does not stop one")
        XCTAssertEqual(Transpose.chord("C Santo", by: 2, sounding: "A"), "C Santo")
    }

    func testEveryKindOfChordStillReadsAsOne() {
        for chord in [
            "Cmaj7", "CM7", "Cmadd9", "Csus4", "C7sus4", "Cadd9", "C6/9", "C7(b9)", "C#m7b5", "Cm7♭5", "Cdim7", "C°7", "Co7", "Cø",
            "C+", "Caug", "C5", "C2", "C(no3)", "CmMaj7", "C-7", "C7M", "CΔ7", "C/E", "C7#9",
        ] { XCTAssertTrue(Transpose.isChords(chord), chord) }
        for word in ["Do", "Coda", "Bis", "Amén", "Dios", "Gloria", "Abre", "Ebenezer", "D.C.", "", " ", "-"] {
            XCTAssertFalse(Transpose.isChords(word), word)
        }
        // A word that starts like a note keeps its letters on screen too.
        XCTAssertEqual(Transpose.shownChord("Abre"), "Abre")
        XCTAssertEqual(Transpose.shownChord("Bb Eb"), "B♭ E♭")
    }

    /// A key goes by one name on every screen, however the service or the song stored it.
    func testAStoredKeyIsShownByItsUsualName() {
        XCTAssertEqual(Transpose.shown("C#"), "D♭")
        XCTAssertEqual(Transpose.shown("Abm"), "G♯m")
        XCTAssertEqual(Transpose.shown("Gb"), "F♯")
        XCTAssertEqual(Transpose.shown("B♭"), "B♭")
        XCTAssertEqual(Transpose.shown("Do"), "Do")
        XCTAssertEqual(Transpose.shown("E-A"), "E-A")
        XCTAssertEqual(Transpose.spoken("C#"), "D bemol", "said as it is shown")
        XCTAssertEqual(Transpose.typed("C#"), "C♯", "the editor, where the spelling is what is chosen")
    }

    /// Words this small need 4.5:1 on what a chart sits on.
    func testAChordIsReadOnThePageAndOnACard() {
        func light(_ color: Color, _ style: UIUserInterfaceStyle) -> Double {
            var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
            UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &a)
            let line = [r, g, b].map { $0 <= 0.04045 ? Double($0) / 12.92 : pow((Double($0) + 0.055) / 1.055, 2.4) }
            return 0.2126 * line[0] + 0.7152 * line[1] + 0.0722 * line[2]
        }
        for style in [UIUserInterfaceStyle.light, .dark] {
            for surface in [BS.base, BS.card] {
                let pair = [light(BS.chord, style), light(surface, style)].sorted()
                XCTAssertGreaterThanOrEqual((pair[1] + 0.05) / (pair[0] + 0.05), 4.5)
            }
        }
    }

    func testKeysAndChordsAreShownWithRealSymbols() {
        XCTAssertEqual(Transpose.shown("Bb"), "B♭")
        XCTAssertEqual(Transpose.shown(" F#m "), "F♯m")
        XCTAssertEqual(Transpose.shown("Gb/Bb"), "G♭/B♭")
        XCTAssertEqual(Transpose.shown("bb"), "B♭")
        XCTAssertEqual(Transpose.shown("Modal"), "Modal")
        XCTAssertEqual(Transpose.shown(""), "")
        XCTAssertEqual(Transpose.shownChord("C#m7b5"), "C♯m7♭5")
        XCTAssertEqual(Transpose.shownChord("D/F#"), "D/F♯")
        XCTAssertEqual(Transpose.shownChord("N.C."), "N.C.")
        XCTAssertEqual(Transpose.spoken("Bb"), "B bemol")
        XCTAssertEqual(Transpose.spoken("F#m"), "F sostenido menor")
        XCTAssertEqual(Transpose.spoken("Am"), "A menor")
    }

    func testRootIndex() {
        XCTAssertEqual(Transpose.rootIndex("Ab"), 8)
        XCTAssertEqual(Transpose.rootIndex("G#m"), 8)
        XCTAssertNil(Transpose.rootIndex("?"))
    }
}

final class ChordProTests: XCTestCase {
    func testWithoutChordsALineIsItsWordsAndAnIntroIsNothing() {
        XCTAssertEqual(ChordPro.wordsOnly(.chords(ChordPro.segments("[G]Santo [D]santo"))), .text("Santo santo"))
        XCTAssertNil(ChordPro.wordsOnly(.chords(ChordPro.segments("[G] [D] [Em]"))))
        XCTAssertEqual(ChordPro.lines("[G] [D]\n[G]Santo", chords: false), [.text("Santo")])
        XCTAssertEqual(ChordPro.wordsOnly(.heading("Coro")), .heading("Coro"))
    }

    /// «Acordes ocultos» is only said of a chart that has some.
    func testABracketThatNamesASectionIsNoChordToHide() {
        XCTAssertTrue(ChordPro.hasChords("[Coro]\n[G]Santo"))
        XCTAssertFalse(ChordPro.hasChords("[Coro]\nSanto\n[x2] Santo"))
    }

    func testSplitsALineIntoChordsOverTheirWords() {
        XCTAssertEqual(ChordPro.segments("Oh [G]Santo [D/F#]santo"), [
            ChordSegment(chord: nil, lyric: "Oh "),
            ChordSegment(chord: "G", lyric: "Santo "),
            ChordSegment(chord: "D/F#", lyric: "santo"),
        ])
        XCTAssertEqual(ChordPro.segments("[G][D]"), [ChordSegment(chord: "G", lyric: ""), ChordSegment(chord: "D", lyric: "")])
        XCTAssertEqual(ChordPro.segments("sin acordes"), [ChordSegment(chord: nil, lyric: "sin acordes")])
    }

    func testABracketThatNeverClosesIsNotAChord() {
        XCTAssertEqual(ChordPro.segments("a [b"), [ChordSegment(chord: nil, lyric: "a ")])
        XCTAssertEqual(ChordPro.segments("[] [G]x"), [ChordSegment(chord: "G", lyric: "x")])
    }

    func testReadsHeadingsBlanksTextAndChordLines() {
        XCTAssertEqual(ChordPro.lines("# Coro\n[G]Santo\n\nsolo letra"), [
            .heading("Coro"),
            .chords([ChordSegment(chord: "G", lyric: "Santo")]),
            .blank,
            .text("solo letra"),
        ])
    }
}
