import XCTest
@testable import Backstage

/// The shared fixtures in `native/contract`, read from the source tree (see `ProposalTests.swift`).
private func contractFixture(_ name: String) throws -> Data {
    let native = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // BackstageTests
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // native
    return try Data(contentsOf: native.appendingPathComponent("contract").appendingPathComponent(name))
}

/// N-S1 («Canciones»): the editor's reads and answers against the golden the server suite builds
/// (`native/contract/song-edit-bodies.json`), the ops the form sends (one whole value per changed field),
/// the three-way rebase, the client checks and the Biblioteca's filters.
final class SongEditTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        let data = try contractFixture("song-edit-bodies.json")
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func json(_ key: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(contract[key]))
    }

    private func answer(_ key: String) throws -> Data {
        let answers = try XCTUnwrap(contract["answers"] as? [String: Any])
        return try JSONSerialization.data(withJSONObject: XCTUnwrap(answers[key]))
    }

    private func editor() throws -> SongEditorRead {
        try JSONDecoder().decode(SongEditorRead.self, from: json("editorAnswer"))
    }

    private func catalog() throws -> SongCatalogRead {
        try JSONDecoder().decode(SongCatalogRead.self, from: json("catalogAnswer"))
    }

    /// Each op as a JSON object, so the comparison ignores key order.
    private func objects(_ ops: [SongEditOp]) throws -> [NSDictionary] {
        try ops.map { op in
            try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(op)) as? NSDictionary)
        }
    }

    // MARK: Contract

    func testDecodesTheReads() throws {
        let read = try editor()
        XCTAssertEqual(read.song.key, "Db")
        XCTAssertEqual(read.song.bpm, "68.5")
        XCTAssertEqual(read.song.charts.first?.chartKey, "ch-db")
        XCTAssertEqual(read.usedBy, 4)
        XCTAssertTrue(read.canDelete)
        let cat = try catalog()
        XCTAssertEqual(cat.tags.map(\.name), ["Adoración", "Gozo"])
        XCTAssertEqual(cat.withoutLyrics, ["post-9"])
    }

    func testTheFormSendsTheGoldenPatch() throws {
        let read = try editor()
        var state = SongEditorState(read: read)
        state.form.bpm = "70"
        state.form.lyrics += "\nOtra línea"
        state.form.charts.append(SongChartRow(chartKey: nil, key: "E", content: "[E]Nuevo"))
        state.form.artists.append(.new(name: "Elevation Worship"))
        state.form.tagIds = ["tag-gozo"]
        state.form.links = []
        state.form.tutorials[0].label = "Teclado"

        let patch = try XCTUnwrap(contract["patchBody"] as? [String: Any])
        let expected = try XCTUnwrap(patch["edits"] as? [NSDictionary])
        let sent = try objects(state.ops)
        XCTAssertEqual(sent.count, expected.count)
        for edit in expected {
            XCTAssertTrue(sent.contains(edit), "missing \(edit)")
        }
        // One op per field, and only the changed ones.
        XCTAssertEqual(Set(state.touched), [.bpm, .lyrics, .charts, .artists, .tags, .links, .tutorials])
    }

    func testAnUntouchedFormSendsNothing() throws {
        let state = SongEditorState(read: try editor())
        XCTAssertEqual(state.ops, [])
        XCTAssertFalse(state.isDirty)
        XCTAssertFalse(state.canSave)
    }

    func testAnUntouchedHalfBpmStaysOutOfTheDiff() throws {
        var state = SongEditorState(read: try editor())
        state.form.bpm = "68,50"
        XCTAssertEqual(state.touched, [], "«68,50» is the stored 68.5")
        state.form.bpm = "69"
        XCTAssertEqual(try objects(state.ops), try objects([.set(field: "bpm", value: "69")]))
    }

    func testDecodesEveryAnswer() throws {
        XCTAssertEqual(SongWriteOutcome.from(status: 200, data: try answer("saved")), .saved(songId: "post-1", slug: "way-maker"))
        XCTAssertEqual(SongWriteOutcome.from(status: 200, data: try answer("unchanged")), .unchanged(songId: "post-1", slug: "way-maker"))
        guard case .created = SongWriteOutcome.from(status: 201, data: try answer("created")) else { return XCTFail("created") }
        XCTAssertEqual(SongWriteOutcome.from(status: 200, data: try answer("deleted")), .deleted)
        guard case .created(let tag) = SongTagOutcome.from(status: 201, data: try answer("tag")) else { return XCTFail("tag") }
        XCTAssertEqual(tag.id, "tag-gozo")

        let answers = try XCTUnwrap(contract["answers"] as? [String: Any])
        let refusals = try XCTUnwrap(answers["refusals"] as? [[String: Any]])
        let outcomes = try refusals.map { refusal -> SongWriteOutcome in
            let status = try XCTUnwrap(refusal["status"] as? Int)
            return SongWriteOutcome.from(status: status, data: try JSONSerialization.data(withJSONObject: XCTUnwrap(refusal["body"])))
        }
        XCTAssertEqual(outcomes[0], .stale)
        guard case .refused = outcomes[1] else { return XCTFail("slug_taken") }
        guard case .inUse = outcomes[2] else { return XCTFail("in_use") }
        guard case .catalogChanged = outcomes[3] else { return XCTFail("catalog_changed") }
        XCTAssertEqual(outcomes[4], .unknown)
        XCTAssertEqual(outcomes[5], .missing)
    }

    func testTheCreateBodyEncodes() throws {
        var state = SongEditorState(createKey: "3f2504e0-4f89-11d3-9a0c-0305e82c3301")
        state.form.title = "Canción Nueva"
        state.form.key = "Gbm"
        state.form.artists = [.new(name: "Elevation Worship")]
        // A create never sends tutorials (D5), and an empty lyric is no lyric.
        state.form.tutorials = [SongEditLinkRow(label: "Teclado", url: "https://t.test/k")]
        state.form.lyrics = "  \n "
        guard case .create(let key) = state.mode else { return XCTFail("mode") }
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(SongCreateBody(createKey: key, edits: state.ops))) as? NSDictionary)
        let expected = try XCTUnwrap(contract["createBody"] as? NSDictionary)
        XCTAssertEqual(body["createKey"] as? String, expected["createKey"] as? String)
        let edits = try XCTUnwrap(body["edits"] as? [NSDictionary])
        let golden = try XCTUnwrap(expected["edits"] as? [NSDictionary])
        XCTAssertEqual(Set(edits), Set(golden))
    }

    // MARK: Rebase (D4)

    func testRebaseTakesAForeignChangeToAnUntouchedField() throws {
        let read = try editor()
        let base = SongForm(read.song)
        var mine = base
        mine.title = "Way Maker (en vivo)"
        var fresh = base
        fresh.key = "D"
        let result = SongDiff.rebase(mine: mine, base: base, fresh: fresh, catalog: try catalog())
        XCTAssertEqual(result.form.key, "D")
        XCTAssertEqual(result.form.title, "Way Maker (en vivo)")
        XCTAssertEqual(result.conflicts, [])
        XCTAssertFalse(result.settled)
        // Only the person's field is sent again: no op for the key someone else changed.
        XCTAssertEqual(SongDiff.touched(result.form, base: result.base), [.title])
    }

    func testRebaseListsAFieldBothChanged() throws {
        let base = SongForm(try editor().song)
        var mine = base
        mine.tagIds = ["tag-gozo"]
        var fresh = base
        fresh.tagIds = []
        let result = SongDiff.rebase(mine: mine, base: base, fresh: fresh, catalog: try catalog())
        XCTAssertEqual(result.conflicts, [.tags])
        XCTAssertEqual(result.form.tagIds, ["tag-gozo"])
    }

    func testAnUnknownOutcomeThatLandedIsSettled() throws {
        let base = SongForm(try editor().song)
        var mine = base
        mine.title = "  Nuevo título "
        var fresh = base
        fresh.title = "Nuevo título"
        let result = SongDiff.rebase(mine: mine, base: base, fresh: fresh, catalog: try catalog())
        XCTAssertTrue(result.settled)
        XCTAssertEqual(result.conflicts, [])
    }

    func testRebaseRepairsWhatTheOtherEditRemoved() throws {
        let base = SongForm(try editor().song)
        var mine = base
        mine.charts[0].content = "[Db]Cambiado"
        mine.tagIds = ["tag-gone"]
        var fresh = base
        fresh.charts = []
        let result = SongDiff.rebase(mine: mine, base: base, fresh: fresh, catalog: try catalog())
        XCTAssertNil(result.form.charts.first?.chartKey, "a chart deleted elsewhere is saved as a new one")
        XCTAssertEqual(result.form.tagIds, [])
        XCTAssertEqual(result.repairs.count, 2)
    }

    func testAStaleCatalogNeverTouchesAFieldTakenFromTheFreshSong() throws {
        let base = SongForm(try editor().song)
        var mine = base
        mine.title = "Otro título"
        var fresh = base
        // Someone created «tag-nuevo» and attached it; this catalog is older and does not know it.
        fresh.tagIds = ["tag-ador", "tag-nuevo"]
        let result = SongDiff.rebase(mine: mine, base: base, fresh: fresh, catalog: try catalog())
        XCTAssertEqual(result.form.tagIds, ["tag-ador", "tag-nuevo"])
        XCTAssertEqual(result.repairs, [])
        XCTAssertEqual(SongDiff.touched(result.form, base: result.base), [.title], "no tags op")
    }

    // MARK: Client checks (A3)

    func testAnUntouchedLegacyRowNeverBlocksAnotherField() throws {
        var state = SongEditorState(read: try editor())
        state.form.title = "Otro título"
        XCTAssertEqual(state.problems, [:], "the stored tutorial with no title is not touched")
        XCTAssertTrue(state.canSave)
        state.form.tutorials.append(SongEditLinkRow(label: "Bajo", url: "https://t.test/b"))
        XCTAssertNotNil(state.problems[.tutorials], "touching the list asks for the missing title")
    }

    func testKeys() {
        for key in ["G", "Bb", "F#m", "Dbm", "Dm7", "E-A", "C#"] { XCTAssertTrue(SongKeys.accepts(key), key) }
        for key in ["Do", "Sol", "Fa", "am", "H", "", "Re", "B♭"] { XCTAssertFalse(SongKeys.accepts(key), key) }
        XCTAssertEqual(SongKeys.menu.count, 34)
        XCTAssertTrue(SongKeys.menu.contains("Gb"))
    }

    func testBpm() {
        XCTAssertTrue(SongKeys.validBpm("72,5"))
        XCTAssertTrue(SongKeys.validBpm(""))
        XCTAssertFalse(SongKeys.validBpm("0"))
        XCTAssertFalse(SongKeys.validBpm("401"))
        XCTAssertFalse(SongKeys.validBpm("1234"))
        XCTAssertFalse(SongKeys.validBpm("rápido"))
    }

    func testAChartWithAnUntouchedOddToneSaves() throws {
        var state = SongEditorState(read: try editor())
        state.base.charts[0].key = "E-A"
        state.form.charts[0].key = "E-A"
        state.form.charts[0].content = "[E]Otra"
        XCTAssertNil(state.problems[.charts])
        state.form.charts.append(SongChartRow(chartKey: nil, key: "Sol", content: "[G]x"))
        XCTAssertNotNil(state.problems[.charts])
    }

    // MARK: Filters (D11)

    private func song(_ id: String, key: String?, tags: [String], artists: [String]?) -> LibrarySong {
        LibrarySong(
            id: id, slug: id, title: id, original: nil, artist: artists?.joined(separator: ", "), key: key, bpm: nil, timeSig: nil,
            cover: nil, coverLarge: nil, tags: tags.map { SongTag(slug: $0, name: $0) }, addedAt: nil, artists: artists
        )
    }

    func testFiltersCombine() {
        let songs = [
            song("a", key: "G", tags: ["up-beat", "gozo"], artists: ["Hillsong", "Elevation"]),
            song("b", key: "G", tags: ["down-beat", "gozo"], artists: ["Hillsong"]),
            song("c", key: "D", tags: ["up-beat", "fe"], artists: ["Elevation"]),
        ]
        var filters = LibraryFilters()
        filters.tipo = "up-beat"
        XCTAssertEqual(filters.apply(songs).map(\.id), ["a", "c"])
        filters.themes = ["gozo", "fe"]
        XCTAssertEqual(filters.apply(songs).map(\.id), ["a", "c"], "any theme within the axis")
        filters.artist = "elevation"
        filters.key = "D"
        XCTAssertEqual(filters.apply(songs).map(\.id), ["c"])
        filters = LibraryFilters()
        filters.withoutLyrics = true
        XCTAssertEqual(filters.apply(songs, withoutLyricsIds: ["b"]).map(\.id), ["b"])
        XCTAssertEqual(LibraryFilters.artists(songs).first?.name, "Elevation")
        XCTAssertEqual(LibraryFilters.themes(songs).map(\.tag.slug), ["fe", "gozo"])
        XCTAssertEqual(LibraryFilters.keys(songs), ["D", "G"])
        let twin = { (key: String) in self.song(key, key: key, tags: [], artists: nil) }
        XCTAssertEqual(LibraryFilters.keys(songs + [twin("C#"), twin("Db")]), ["C#", "D", "G"], "one key under two names is one row")
        filters = LibraryFilters()
        filters.key = "C#"
        XCTAssertEqual(filters.apply([twin("C#"), twin("Db"), twin("C#m")]).map(\.key), ["C#", "Db"])
    }

    func testArtistsDecodeWithAFallback() throws {
        let old = """
        { "id": "s1", "slug": "s", "title": "S", "original": null, "artist": "Leeland", "key": null, "bpm": null,
          "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null }
        """
        XCTAssertEqual(try JSONDecoder().decode(LibrarySong.self, from: Data(old.utf8)).artistNames, ["Leeland"])
        let new = """
        { "id": "s1", "slug": "s", "title": "S", "original": null, "artist": "A, B", "key": null, "bpm": null,
          "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null, "artists": ["A", "B"] }
        """
        XCTAssertEqual(try JSONDecoder().decode(LibrarySong.self, from: Data(new.utf8)).artistNames, ["A", "B"])
    }
}
