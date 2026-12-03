import XCTest
@testable import Backstage

/// The shared fixtures in `native/contract`, read from the source tree (the same files the web's
/// vitest suite reads, so the two sides cannot drift).
private func contractFixture(_ name: String) throws -> Data {
    let native = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // BackstageTests
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // native
    return try Data(contentsOf: native.appendingPathComponent("contract").appendingPathComponent(name))
}

private func counter() -> () -> String {
    var n = 0
    return { n += 1; return "t\(n)" }
}

/// «Editar setlist» (A-W5, spec D5–D10): the wire, the save body, and what each answer does.
final class SetlistEditTests: XCTestCase {
    // MARK: Fixtures

    static let weekendJSON = """
    {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
     "editable":true,"issue":null,"observed":{"state":"single","id":"featuredSongs.2099-01-04","rev":"rev1"},
     "songs":[
       {"songId":"song-1","title":"Sólo en Jesús","author":"OWT","originalKey":"G","playKey":"G","medleyTag":null,"leads":[]},
       {"songId":"song-2","title":"Digno","author":"OWT","originalKey":"G","playKey":" A ","medleyTag":"m1","leads":[]},
       {"songId":"song-3","title":"Santo","author":null,"originalKey":"D","playKey":"","medleyTag":"m1","leads":[]}
     ],
     "leadRoster":[],"recentSongs":{"song-2":"2098-12-20"},"previousKeys":{"song-1":["A","G"]}}
    """

    static let nightJSON = """
    {"role":{"id":"sp-1","kind":"special","date":"2099-01-10","title":"Noche de alabanza","published":false,"worshipNight":true},
     "editable":true,"issue":null,"observed":{"state":"single","id":"sp-1","rev":"rev7"},
     "songs":[
       {"songId":"song-1","title":"Uno","author":null,"originalKey":"G","playKey":"G","medleyTag":null,
        "leads":[{"id":"m-a","name":"Anel","inLead":true},{"id":"m-gone","name":"Carla","inLead":false}]},
       {"songId":"song-2","title":"Dos","author":null,"originalKey":"A","playKey":"A","medleyTag":null,"leads":[]}
     ],
     "leadRoster":[{"id":"m-a","name":"Anel"},{"id":"m-b","name":"Beto"}],"recentSongs":{},"previousKeys":{}}
    """

    static func read(_ json: String) throws -> SetlistEditorRead {
        try JSONDecoder().decode(SetlistEditorRead.self, from: Data(json.utf8))
    }

    /// A read of the same service with other songs stored, at another revision.
    static func weekend(songs: String, rev: String = "rev1") throws -> SetlistEditorRead {
        try read("""
        {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
         "editable":true,"issue":null,"observed":{"state":"single","id":"featuredSongs.2099-01-04","rev":"\(rev)"},
         "songs":\(songs),"leadRoster":[],"recentSongs":{},"previousKeys":{}}
        """)
    }

    private func edited() throws -> SetlistEditState {
        var state = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        state.move(from: IndexSet(integer: 0), to: 3, newTag: counter())
        XCTAssertTrue(state.isDirty)
        return state
    }

    // MARK: The contract

    private struct Fixture: Decodable {
        struct Read: Decodable { let name: String; let answer: SetlistEditorRead }
        struct Row: Decodable { let songId: String; let playKey: String; let medleyTag: String?; let leadIds: [String] }
        struct SaveCase: Decodable { let name: String; let date: String; let observed: ObservedTarget; let rows: [Row] }
        let reads: [Read]
        let saveBodies: [SaveCase]
        let codes: [String]
    }

    func testTheContractsReadsDecode() throws {
        let fixture = try JSONDecoder().decode(Fixture.self, from: try contractFixture("setlist-edit-bodies.json"))
        XCTAssertEqual(fixture.reads.count, 3)
        let weekend = fixture.reads[0].answer
        XCTAssertTrue(weekend.editable)
        XCTAssertEqual(weekend.observed, .single(id: "featuredSongs.2099-01-04", rev: "rev1"))
        XCTAssertEqual(weekend.songs.map(\.medleyTag), [nil, "m1", "m1"])
        let night = fixture.reads[1].answer
        XCTAssertEqual(night.songs[0].leads.last, .init(id: "m-gone", name: "Carla", inLead: false))
        let locked = fixture.reads[2].answer
        XCTAssertFalse(locked.editable)
        XCTAssertNil(locked.observed)
        XCTAssertEqual(locked.issue, "duplicate")
        XCTAssertTrue(SetlistEditState(loaded: locked).rows.isEmpty)
    }

    func testEverySaveBodyIsTheContractsKeyForKey() throws {
        let data = try contractFixture("setlist-edit-bodies.json")
        let fixture = try JSONDecoder().decode(Fixture.self, from: data)
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let bodies = try XCTUnwrap(raw["saveBodies"] as? [[String: Any]])
        for (item, expected) in zip(fixture.saveBodies, bodies) {
            let body = SetlistSaveBody(
                date: item.date,
                observed: item.observed,
                songs: item.rows.map { SetlistSaveSong(songId: $0.songId, playKey: SetlistKeys.normalize($0.playKey), medleyTag: $0.medleyTag, leadIds: $0.leadIds) }
            )
            let encoded = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(body))
            XCTAssertEqual(encoded as? NSObject, expected["body"] as? NSObject, item.name)
        }
    }

    /// D10: every code a save can answer has the phone's own words.
    func testEveryCodeHasThePhonesWords() throws {
        let fixture = try JSONDecoder().decode(Fixture.self, from: try contractFixture("setlist-edit-bodies.json"))
        XCTAssertEqual(Set(fixture.codes), Set(SetlistEditCopy.codes.keys))
        for (code, notice) in SetlistEditCopy.codes {
            let status: Int
            switch code {
            case "invalid_request", "key_too_long", "leads_not_allowed": status = 400
            case "unavailable", "outcome_unknown": status = 503
            default: status = 409
            }
            let outcome = SetlistSaveOutcome.from(status: status, data: Data(#"{"refused":true,"code":"\#(code)"}"#.utf8))
            switch (notice, outcome) {
            case (nil, _):
                XCTAssertEqual(outcome, .unknown, code)
            case (.some(.retry), _):
                XCTAssertEqual(outcome, .retry, code)
            case (.some(let notice), .refused(let s, let c, _)):
                XCTAssertEqual(SetlistEditState.notice(status: s, code: c, position: nil), notice, code)
                XCTAssertFalse(SetlistEditCopy.line(for: notice).isEmpty)
            default:
                XCTFail("\(code) should be a refusal")
            }
        }
    }

    // MARK: The answers

    func testTheAnswersReadAsOutcomes() {
        func data(_ s: String) -> Data { Data(s.utf8) }
        XCTAssertEqual(SetlistSaveOutcome.from(status: 200, data: data(#"{"ok":true,"created":false}"#)), .saved)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 200, data: data("nope")), .unknown)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 409, data: data(#"{"refused":true,"code":"stale_revision","detail":"revision_mismatch"}"#)),
                       .refused(status: 409, code: "stale_revision", position: nil))
        XCTAssertEqual(SetlistSaveOutcome.from(status: 409, data: data(#"{"refused":true,"code":"unknown_song","position":2}"#)),
                       .refused(status: 409, code: "unknown_song", position: 2))
        XCTAssertEqual(SetlistSaveOutcome.from(status: 409, data: data(#"{"refused":true,"code":"bootstrap_outcome_unknown"}"#)), .unknown)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 503, data: data(#"{"refused":true,"code":"outcome_unknown"}"#)), .unknown)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 503, data: data(#"{"refused":true,"code":"unavailable"}"#)), .retry)
        // A 503 the door did not word (the platform, the access read) may follow a write: unknown.
        XCTAssertEqual(SetlistSaveOutcome.from(status: 503, data: data(#"{"error":"temporarily_unavailable"}"#)), .unknown)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 504, data: Data()), .unknown)
        XCTAssertEqual(SetlistSaveOutcome.from(status: 403, data: data(#"{"error":"forbidden"}"#)), .refused(status: 403, code: "forbidden", position: nil))
        XCTAssertEqual(SetlistSaveOutcome.from(status: 404, data: data(#"{"refused":true,"code":"not_found"}"#)), .refused(status: 404, code: "not_found", position: nil))
        XCTAssertEqual(SetlistSaveOutcome.from(status: 400, data: data("{}")), .refused(status: 400, code: "invalid_request", position: nil))
    }

    // MARK: Editing

    func testNormalizingOnLoadLeavesTheListClean() throws {
        let state = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        XCTAssertEqual(state.rows[1].song.playKey, "A")
        XCTAssertFalse(state.isDirty)
        XCTAssertFalse(state.canSave)
    }

    func testAnEditMarksDirtyAndUndoingItIsClean() throws {
        var state = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        state.setPlayKey("Bb", at: 0)
        XCTAssertTrue(state.isDirty)
        XCTAssertTrue(state.canSave)
        state.setPlayKey(" G ", at: 0)
        XCTAssertFalse(state.isDirty)
        // A medley split and joined again is the same grouping, whatever its tags now read.
        state.toggleMedley(at: 1, newTag: counter())
        XCTAssertTrue(state.isDirty)
        state.toggleMedley(at: 1, newTag: counter())
        XCTAssertFalse(state.isDirty)
    }

    func testThePickerNeverAddsASongTwice() throws {
        var state = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        state.add(songId: "song-1", title: "Sólo en Jesús", author: nil, key: "G", previousKeys: [])
        XCTAssertEqual(state.rows.count, 3)
        state.add(songId: "song-9", title: "Nueva", author: nil, key: " C ", previousKeys: [])
        XCTAssertEqual(state.rows.last?.song.playKey, "C")
        XCTAssertEqual(state.changes.added, ["Nueva"])
    }

    func testALandedKeyOver24BlocksSavingUntilShortened() throws {
        let long = String(repeating: "x", count: 25)
        var state = SetlistEditState(loaded: try Self.weekend(songs: """
        [{"songId":"song-1","title":"Uno","author":null,"originalKey":"G","playKey":"\(long)","medleyTag":null,"leads":[]}]
        """))
        XCTAssertEqual(state.longKeyRows, [0])
        state.add(songId: "song-2", title: "Dos", author: nil, key: "A", previousKeys: [])
        XCTAssertFalse(state.canSave)
        XCTAssertEqual(state.blocker, SetlistEditCopy.longKeyBlocks)
        state.setPlayKey("G", at: 0)
        XCTAssertTrue(state.canSave)
    }

    func testLeadersOnlyOnAWorshipNightAndAStaleOneBlocksUntilCleared() throws {
        var weekend = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        weekend.setLeads(["m-a"], at: 0)
        XCTAssertTrue(weekend.rows[0].leads.isEmpty)

        var night = SetlistEditState(loaded: try Self.read(Self.nightJSON))
        XCTAssertEqual(night.staleLeaderRows, [0])
        night.setLeads(["m-b"], at: 1)
        XCTAssertTrue(night.isDirty)
        XCTAssertFalse(night.canSave)
        XCTAssertEqual(night.blocker, SetlistEditCopy.staleLeaderBlocks)
        // A stale leader is never added anew, only kept or cleared; a roster member joins in Lead.
        night.setLeads(["m-a", "m-gone", "m-b"], at: 0)
        XCTAssertEqual(night.rows[0].leads.map(\.id), ["m-a", "m-gone"])
        night.setLeads(["m-a"], at: 0)
        XCTAssertTrue(night.staleLeaderRows.isEmpty)
        XCTAssertTrue(night.canSave)
        let body = try XCTUnwrap(night.beginSave())
        XCTAssertEqual(body.songs.map(\.leadIds), [["m-a"], ["m-b"]])
    }

    // MARK: Saving

    func testTheBodyIsBuiltOnceAndEveryResendIsTheSameBody() throws {
        var state = try edited()
        let body = try XCTUnwrap(state.beginSave())
        XCTAssertEqual(body.date, "2099-01-04")
        XCTAssertEqual(body.observed, .single(id: "featuredSongs.2099-01-04", rev: "rev1"))
        XCTAssertEqual(body.songs.map(\.songId), ["song-2", "song-3", "song-1"])
        XCTAssertNil(state.beginSave(), "no second save while one is in flight")
        XCTAssertTrue(state.finishSave(.unknown))
        XCTAssertEqual(state.notice, .checking)
        // Nothing edits the list while the body is unsettled.
        state.setPlayKey("C", at: 0)
        XCTAssertEqual(state.rows[0].song.playKey, "A")
        state.settle(with: try Self.read(Self.weekendJSON))
        XCTAssertEqual(state.notice, .notYet)
        XCTAssertEqual(state.beginResend(), body)
    }

    func testALandedSaveCounts() throws {
        var state = try edited()
        _ = state.beginSave()
        XCTAssertFalse(state.finishSave(.saved))
        XCTAssertEqual(state.saves, 1)
        XCTAssertNil(state.pending)
    }

    func testEachRefusalsNotice() throws {
        let cases: [(SetlistSaveOutcome, SetlistEditState.Notice)] = [
            (.refused(status: 409, code: "date_changed", position: nil), .dateChanged),
            (.refused(status: 409, code: "unknown_song", position: 2), .unknownSong(row: 1)),
            (.refused(status: 409, code: "lead_changed", position: 1), .leadChanged),
            (.refused(status: 409, code: "invalid_content", position: nil), .needsWeb),
            (.refused(status: 409, code: "integrity_conflict", position: nil), .needsWeb),
            (.refused(status: 409, code: "ambiguous_target", position: nil), .needsWeb),
            (.refused(status: 400, code: "key_too_long", position: 1), .invalid),
            (.refused(status: 403, code: "forbidden", position: nil), .forbidden),
            (.refused(status: 404, code: "not_found", position: nil), .notFound),
            (.refused(status: 409, code: "role_has_dependencies", position: nil), .notSaved),
            (.retry, .retry),
        ]
        for (outcome, notice) in cases {
            var state = try edited()
            _ = state.beginSave()
            XCTAssertFalse(state.finishSave(outcome))
            XCTAssertEqual(state.notice, notice, "\(outcome)")
            if outcome == .retry {
                XCTAssertNotNil(state.pending, "a gate that could not read wrote nothing: the same body may go again")
                XCTAssertNotNil(state.beginResend())
            } else {
                XCTAssertNil(state.pending, "a refusal is known not written")
            }
        }
    }

    func testAStaleRefusalNeedsAReloadAndAnUnknownSongIsFixedInPlace() throws {
        var stale = try edited()
        _ = stale.beginSave()
        XCTAssertTrue(stale.finishSave(.refused(status: 409, code: "stale_revision", position: nil)), "a read decides first")
        XCTAssertEqual(stale.notice, .checking)
        stale.settle(with: try Self.weekend(songs: "[]", rev: "rev2"))
        XCTAssertEqual(stale.notice, .stale)
        XCTAssertTrue(stale.reloadNeeded)
        XCTAssertFalse(stale.canSave)
        stale.reload(from: try Self.weekend(songs: "[]", rev: "rev2"))
        XCTAssertNil(stale.notice)
        XCTAssertTrue(stale.rows.isEmpty)

        var unknownSong = try edited()
        _ = unknownSong.beginSave()
        unknownSong.finishSave(.refused(status: 409, code: "unknown_song", position: 1))
        XCTAssertEqual(unknownSong.notice, .unknownSong(row: 0))
        unknownSong.remove(at: IndexSet(integer: 0), newTag: counter())
        XCTAssertNil(unknownSong.notice)
        XCTAssertTrue(unknownSong.canSave)
    }

    func testTheUnknownProtocolsThreeOutcomes() throws {
        // 1. Stored equals sent: saved, though the answer was lost.
        var landed = try edited()
        let body = try XCTUnwrap(landed.beginSave())
        XCTAssertTrue(landed.finishSave(.unknown))
        let storedJSON = """
        [{"songId":"song-2","title":"Digno","author":null,"originalKey":"G","playKey":"A","medleyTag":"zz","leads":[]},
         {"songId":"song-3","title":"Santo","author":null,"originalKey":"D","playKey":"","medleyTag":"zz","leads":[]},
         {"songId":"song-1","title":"Sólo en Jesús","author":null,"originalKey":"G","playKey":"G","medleyTag":null,"leads":[]}]
        """
        landed.settle(with: try Self.weekend(songs: storedJSON, rev: "rev2"))
        XCTAssertNil(landed.notice)
        XCTAssertEqual(landed.saves, 1)
        XCTAssertEqual(body.songs.count, 3)

        // 2. The setlist is as the phone read it: nothing landed YET.
        var notYet = try edited()
        _ = notYet.beginSave()
        notYet.finishSave(.unknown)
        notYet.settle(with: try Self.read(Self.weekendJSON))
        XCTAssertEqual(notYet.notice, .notYet)
        XCTAssertTrue(notYet.beginCheck())
        XCTAssertEqual(notYet.notice, .checking)

        // 3. Someone else wrote: stale, the list was not saved.
        var other = try edited()
        _ = other.beginSave()
        other.finishSave(.unknown)
        other.settle(with: try Self.weekend(songs: "[]", rev: "rev9"))
        XCTAssertEqual(other.notice, .stale)
        XCTAssertNil(other.pending)

        // A failed read keeps «maybe».
        var unread = try edited()
        _ = unread.beginSave()
        unread.finishSave(.unknown)
        unread.settleFailed()
        XCTAssertEqual(unread.notice, .unknownUnread)
        XCTAssertNotNil(unread.pending)
    }

    func testAReadThatCantCompareKeepsMaybe() throws {
        // A draft overlay appeared before the read: the phone can't tell, so it doesn't say «no se guardaron».
        var hidden = try edited()
        _ = hidden.beginSave()
        hidden.finishSave(.unknown)
        hidden.settle(with: try Self.read("""
        {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
         "editable":false,"issue":"draft_conflict","songs":[],"leadRoster":[],"recentSongs":{},"previousKeys":{}}
        """))
        XCTAssertEqual(hidden.notice, .unknownUnread)
        XCTAssertNotNil(hidden.pending)
        XCTAssertEqual(hidden.saves, 0)
    }

    func testASavedSheetTakesNoMoreEditsWhileItCloses() throws {
        var state = try edited()
        _ = state.beginSave()
        state.finishSave(.saved)
        XCTAssertTrue(state.done)
        XCTAssertFalse(state.isDirty, "no «¿Salir sin guardar?» over a save that landed")
        XCTAssertFalse(state.canEdit)
        XCTAssertFalse(state.canSave)
        XCTAssertNil(state.beginSave())
    }

    func testAResendAnsweredStaleIsSavedWhenTheReadShowsTheSentList() throws {
        var state = try edited()
        _ = state.beginSave()
        state.finishSave(.unknown)
        state.settle(with: try Self.read(Self.weekendJSON))
        XCTAssertNotNil(state.beginResend())
        // The first attempt landed after the read: the resend is refused as stale…
        XCTAssertTrue(state.finishSave(.refused(status: 409, code: "stale_revision", position: nil)))
        XCTAssertEqual(state.notice, .checking)
        // …and the read shows the sent list stored.
        state.settle(with: try Self.weekend(songs: """
        [{"songId":"song-2","title":"Digno","author":null,"originalKey":"G","playKey":"A","medleyTag":"q","leads":[]},
         {"songId":"song-3","title":"Santo","author":null,"originalKey":"D","playKey":"","medleyTag":"q","leads":[]},
         {"songId":"song-1","title":"Sólo en Jesús","author":null,"originalKey":"G","playKey":"G","medleyTag":null,"leads":[]}]
        """, rev: "rev2"))
        XCTAssertEqual(state.saves, 1)
        XCTAssertNil(state.notice)
    }

    // MARK: The confirmation

    func testTheConfirmationSaysWhatChangesAndAnEmptyListSaysSo() throws {
        var state = SetlistEditState(loaded: try Self.read(Self.weekendJSON))
        state.remove(at: IndexSet(integer: 0), newTag: counter())
        state.setPlayKey("B", at: 0)
        let changes = state.changes
        XCTAssertEqual(changes.removed, ["Sólo en Jesús"])
        XCTAssertEqual(changes.keys, ["Digno: B"])
        XCTAssertFalse(changes.clears)
        XCTAssertFalse(changes.moved)

        state.remove(at: IndexSet([0, 1]), newTag: counter())
        XCTAssertTrue(state.changes.clears)
        XCTAssertTrue(state.canSave, "clearing a setlist that had songs is a save")

        var empty = SetlistEditState(loaded: try Self.weekend(songs: "[]"))
        XCTAssertFalse(empty.canSave, "nothing to clear and nothing added")
        empty.add(songId: "song-1", title: "Uno", author: nil, key: "G", previousKeys: [])
        XCTAssertTrue(empty.canSave)
    }

    func testANonEditableReadOffersNothing() throws {
        var state = SetlistEditState(loaded: try Self.read("""
        {"role":{"id":"sat-3","kind":"saturday","date":"2099-01-03","title":"Sábado","published":true,"worshipNight":false},
         "editable":false,"issue":"draft_conflict","songs":[],"leadRoster":[],"recentSongs":{},"previousKeys":{}}
        """))
        XCTAssertFalse(state.editable)
        state.add(songId: "song-1", title: "Uno", author: nil, key: "G", previousKeys: [])
        XCTAssertTrue(state.rows.isEmpty)
        XCTAssertNil(state.beginSave())
        XCTAssertTrue(SetlistEditCopy.issue("draft_conflict").contains("borrador"))
    }
}
