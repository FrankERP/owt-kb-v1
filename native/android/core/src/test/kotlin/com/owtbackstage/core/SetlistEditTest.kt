package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's SetlistEditTests.swift case for case (A-W5, spec D5–D10): the wire, the save body, and what each answer
// does; plus the sheet's controller and the doors.

internal fun counter(): () -> String {
    var n = 0
    return { n += 1; "t$n" }
}

internal object SetlistJson {
    const val WEEKEND = """
    {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
     "editable":true,"issue":null,"observed":{"state":"single","id":"featuredSongs.2099-01-04","rev":"rev1"},
     "songs":[
       {"songId":"song-1","title":"Sólo en Jesús","author":"OWT","originalKey":"G","playKey":"G","medleyTag":null,"leads":[]},
       {"songId":"song-2","title":"Digno","author":"OWT","originalKey":"G","playKey":" A ","medleyTag":"m1","leads":[]},
       {"songId":"song-3","title":"Santo","author":null,"originalKey":"D","playKey":"","medleyTag":"m1","leads":[]}
     ],
     "leadRoster":[],"recentSongs":{"song-2":"2098-12-20"},"previousKeys":{"song-1":["A","G"]}}
    """

    const val NIGHT = """
    {"role":{"id":"sp-1","kind":"special","date":"2099-01-10","title":"Noche de alabanza","published":false,"worshipNight":true},
     "editable":true,"issue":null,"observed":{"state":"single","id":"sp-1","rev":"rev7"},
     "songs":[
       {"songId":"song-1","title":"Uno","author":null,"originalKey":"G","playKey":"G","medleyTag":null,
        "leads":[{"id":"m-a","name":"Anel","inLead":true},{"id":"m-gone","name":"Carla","inLead":false}]},
       {"songId":"song-2","title":"Dos","author":null,"originalKey":"A","playKey":"A","medleyTag":null,"leads":[]}
     ],
     "leadRoster":[{"id":"m-a","name":"Anel"},{"id":"m-b","name":"Beto"}],"recentSongs":{},"previousKeys":{}}
    """

    const val STORED = """
    [{"songId":"song-2","title":"Digno","author":null,"originalKey":"G","playKey":"A","medleyTag":"zz","leads":[]},
     {"songId":"song-3","title":"Santo","author":null,"originalKey":"D","playKey":"","medleyTag":"zz","leads":[]},
     {"songId":"song-1","title":"Sólo en Jesús","author":null,"originalKey":"G","playKey":"G","medleyTag":null,"leads":[]}]
    """

    fun read(json: String): SetlistEditorRead = BackstageJson.decodeFromString(SetlistEditorRead.serializer(), json)

    /** A read of the same service with other songs stored, at another revision. */
    fun weekend(songs: String, rev: String = "rev1"): SetlistEditorRead = read(
        """
        {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
         "editable":true,"issue":null,"observed":{"state":"single","id":"featuredSongs.2099-01-04","rev":"$rev"},
         "songs":$songs,"leadRoster":[],"recentSongs":{},"previousKeys":{}}
        """,
    )

    const val LOCKED = """
    {"role":{"id":"sun-8","kind":"sunday","date":"2099-01-04","title":"Domingo","published":true,"worshipNight":false},
     "editable":false,"issue":"draft_conflict","songs":[],"leadRoster":[],"recentSongs":{},"previousKeys":{}}
    """

    fun fixture(): JsonObject = BackstageJson.parseToJsonElement(File("../../contract/setlist-edit-bodies.json").readText()).jsonObject
}

class SetlistEditTest {
    private fun edited(): SetlistEditState {
        val state = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        state.move(listOf(0), 3, counter())
        assertTrue(state.isDirty)
        return state
    }

    // MARK: The contract

    @Test fun theContractsReadsDecode() {
        val reads = SetlistJson.fixture()["reads"]!!.jsonArray.map {
            BackstageJson.decodeFromJsonElement(SetlistEditorRead.serializer(), it.jsonObject["answer"]!!)
        }
        assertEquals(3, reads.size)
        val weekend = reads[0]
        assertTrue(weekend.editable)
        assertEquals(ObservedTarget.Single("featuredSongs.2099-01-04", "rev1"), weekend.observed)
        assertEquals(listOf(null, "m1", "m1"), weekend.songs.map { it.medleyTag })
        assertEquals(SetlistEditorRead.Lead("m-gone", "Carla", false), reads[1].songs[0].leads.last())
        val locked = reads[2]
        assertFalse(locked.editable)
        assertNull(locked.observed)
        assertEquals("duplicate", locked.issue)
        assertTrue(SetlistEditState(locked).rows.isEmpty())
    }

    @Test fun everySaveBodyIsTheContractsKeyForKey() {
        val cases = SetlistJson.fixture()["saveBodies"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.isNotEmpty())
        for (item in cases) {
            val body = SetlistSaveBody(
                date = item["date"]!!.jsonPrimitive.content,
                observed = ObservedTarget.from(item["observed"])!!,
                songs = item["rows"]!!.jsonArray.map { it.jsonObject }.map { row ->
                    SetlistSaveSong(
                        row["songId"]!!.jsonPrimitive.content,
                        SetlistKeys.normalize(row["playKey"]!!.jsonPrimitive.content),
                        row["medleyTag"]?.jsonPrimitive?.contentOrNull,
                        row["leadIds"]!!.jsonArray.map { it.jsonPrimitive.content },
                    )
                },
            )
            assertEquals(item["name"].toString(), item["body"], body.json())
        }
    }

    /** D10: every code a save can answer has the phone's own words. */
    @Test fun everyCodeHasThePhonesWords() {
        val codes = SetlistJson.fixture()["codes"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(codes.toSet(), SetlistEditCopy.codes.keys)
        for ((code, notice) in SetlistEditCopy.codes) {
            val status = when (code) {
                "invalid_request", "key_too_long", "leads_not_allowed" -> 400
                "unavailable", "outcome_unknown" -> 503
                else -> 409
            }
            val outcome = SetlistSaveOutcome.from(status, """{"refused":true,"code":"$code"}""".encodeToByteArray())
            when {
                notice == null -> assertEquals(code, SetlistSaveOutcome.Unknown, outcome)
                notice == SetlistEditState.Notice.Retry -> assertEquals(code, SetlistSaveOutcome.Retry, outcome)
                outcome is SetlistSaveOutcome.Refused -> {
                    assertEquals(code, notice, SetlistEditState.notice(outcome.status, outcome.code, null))
                    assertTrue(SetlistEditCopy.line(notice).isNotEmpty())
                }
                else -> throw AssertionError("$code should be a refusal")
            }
        }
    }

    // MARK: The answers

    @Test fun theAnswersReadAsOutcomes() {
        fun from(status: Int, body: String) = SetlistSaveOutcome.from(status, body.encodeToByteArray())
        assertEquals(SetlistSaveOutcome.Saved, from(200, """{"ok":true,"created":false}"""))
        assertEquals(SetlistSaveOutcome.Unknown, from(200, "nope"))
        assertEquals(SetlistSaveOutcome.Refused(409, "stale_revision", null), from(409, """{"refused":true,"code":"stale_revision","detail":"revision_mismatch"}"""))
        assertEquals(SetlistSaveOutcome.Refused(409, "unknown_song", 2), from(409, """{"refused":true,"code":"unknown_song","position":2}"""))
        assertEquals(SetlistSaveOutcome.Unknown, from(409, """{"refused":true,"code":"bootstrap_outcome_unknown"}"""))
        assertEquals(SetlistSaveOutcome.Unknown, from(503, """{"refused":true,"code":"outcome_unknown"}"""))
        assertEquals(SetlistSaveOutcome.Retry, from(503, """{"refused":true,"code":"unavailable"}"""))
        // A 503 the door did not word (the platform, the access read) may follow a write: unknown.
        assertEquals(SetlistSaveOutcome.Unknown, from(503, """{"error":"temporarily_unavailable"}"""))
        assertEquals(SetlistSaveOutcome.Unknown, from(504, ""))
        assertEquals(SetlistSaveOutcome.Refused(403, "forbidden", null), from(403, """{"error":"forbidden"}"""))
        assertEquals(SetlistSaveOutcome.Refused(404, "not_found", null), from(404, """{"refused":true,"code":"not_found"}"""))
        assertEquals(SetlistSaveOutcome.Refused(400, "invalid_request", null), from(400, "{}"))
    }

    // MARK: Editing

    @Test fun normalizingOnLoadLeavesTheListClean() {
        val state = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        assertEquals("A", state.rows[1].song.playKey)
        assertFalse(state.isDirty)
        assertFalse(state.canSave)
    }

    @Test fun anEditMarksDirtyAndUndoingItIsClean() {
        val state = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        state.setPlayKey("Bb", 0)
        assertTrue(state.isDirty)
        assertTrue(state.canSave)
        state.setPlayKey(" G ", 0)
        assertFalse(state.isDirty)
        // A medley split and joined again is the same grouping, whatever its tags now read.
        state.toggleMedley(1, counter())
        assertTrue(state.isDirty)
        state.toggleMedley(1, counter())
        assertFalse(state.isDirty)
    }

    @Test fun keysNormalizeAsTheWriterDoes() {
        assertEquals("C#m", SetlistKeys.normalize("  C#m \n"))
        assertEquals("A B", SetlistKeys.normalize("A\u00A0\u2003 B"))
        assertEquals("é", SetlistKeys.normalize("e\u0301"))
    }

    @Test fun thePickerNeverAddsASongTwice() {
        val state = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        state.add("song-1", "Sólo en Jesús", null, "G", emptyList())
        assertEquals(3, state.rows.size)
        state.add("song-9", "Nueva", null, " C ", emptyList())
        assertEquals("C", state.rows.last().song.playKey)
        assertEquals(listOf("Nueva"), state.changes.added)
    }

    @Test fun aLandedKeyOver24BlocksSavingUntilShortened() {
        val long = "x".repeat(25)
        val state = SetlistEditState(SetlistJson.weekend("""[{"songId":"song-1","title":"Uno","author":null,"originalKey":"G","playKey":"$long","medleyTag":null,"leads":[]}]"""))
        assertEquals(listOf(0), state.longKeyRows)
        state.add("song-2", "Dos", null, "A", emptyList())
        assertFalse(state.canSave)
        assertEquals(SetlistEditCopy.LONG_KEY_BLOCKS, state.blocker)
        state.setPlayKey("G", 0)
        assertTrue(state.canSave)
    }

    @Test fun leadersOnlyOnAWorshipNightAndAStaleOneBlocksUntilCleared() {
        val weekend = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        weekend.setLeads(listOf("m-a"), 0)
        assertTrue(weekend.rows[0].leads.isEmpty())

        val night = SetlistEditState(SetlistJson.read(SetlistJson.NIGHT))
        assertEquals(listOf(0), night.staleLeaderRows)
        night.setLeads(listOf("m-b"), 1)
        assertTrue(night.isDirty)
        assertFalse(night.canSave)
        assertEquals(SetlistEditCopy.STALE_LEADER_BLOCKS, night.blocker)
        // A stale leader is never added anew, only kept or cleared; a roster member joins in Lead.
        night.setLeads(listOf("m-a", "m-gone", "m-b"), 0)
        assertEquals(listOf("m-a", "m-gone"), night.rows[0].leads.map { it.id })
        night.setLeads(listOf("m-a"), 0)
        assertTrue(night.staleLeaderRows.isEmpty())
        assertTrue(night.canSave)
        val body = night.beginSave()!!
        assertEquals(listOf(listOf("m-a"), listOf("m-b")), body.songs.map { it.leadIds })
    }

    @Test fun aLeaderTapTogglesThemInAndOut() {
        val night = SetlistEditState(SetlistJson.read(SetlistJson.NIGHT))
        night.toggleLeader("m-gone", 0)
        assertEquals(listOf("m-a"), night.rows[0].leads.map { it.id })
        night.toggleLeader("m-b", 0)
        assertEquals(listOf("m-a", "m-b"), night.rows[0].leads.map { it.id })
    }

    // MARK: Saving

    @Test fun theBodyIsBuiltOnceAndEveryResendIsTheSameBody() {
        val state = edited()
        val body = state.beginSave()!!
        assertEquals("2099-01-04", body.date)
        assertEquals(ObservedTarget.Single("featuredSongs.2099-01-04", "rev1"), body.observed)
        assertEquals(listOf("song-2", "song-3", "song-1"), body.songs.map { it.songId })
        assertNull("no second save while one is in flight", state.beginSave())
        assertTrue(state.finishSave(SetlistSaveOutcome.Unknown))
        assertEquals(SetlistEditState.Notice.Checking, state.notice)
        // Nothing edits the list while the body is unsettled.
        state.setPlayKey("C", 0)
        assertEquals("A", state.rows[0].song.playKey)
        state.settle(SetlistJson.read(SetlistJson.WEEKEND))
        assertEquals(SetlistEditState.Notice.NotYet, state.notice)
        assertEquals(body, state.beginResend())
    }

    @Test fun aLandedSaveCounts() {
        val state = edited()
        state.beginSave()
        assertFalse(state.finishSave(SetlistSaveOutcome.Saved))
        assertEquals(1, state.saves)
        assertNull(state.pending)
    }

    @Test fun eachRefusalsNotice() {
        val cases = listOf(
            SetlistSaveOutcome.Refused(409, "date_changed", null) to SetlistEditState.Notice.DateChanged,
            SetlistSaveOutcome.Refused(409, "unknown_song", 2) to SetlistEditState.Notice.UnknownSong(1),
            SetlistSaveOutcome.Refused(409, "lead_changed", 1) to SetlistEditState.Notice.LeadChanged,
            SetlistSaveOutcome.Refused(409, "invalid_content", null) to SetlistEditState.Notice.NeedsWeb,
            SetlistSaveOutcome.Refused(409, "integrity_conflict", null) to SetlistEditState.Notice.NeedsWeb,
            SetlistSaveOutcome.Refused(409, "ambiguous_target", null) to SetlistEditState.Notice.NeedsWeb,
            SetlistSaveOutcome.Refused(400, "key_too_long", 1) to SetlistEditState.Notice.Invalid,
            SetlistSaveOutcome.Refused(403, "forbidden", null) to SetlistEditState.Notice.Forbidden,
            SetlistSaveOutcome.Refused(404, "not_found", null) to SetlistEditState.Notice.NotFound,
            SetlistSaveOutcome.Refused(409, "role_has_dependencies", null) to SetlistEditState.Notice.NotSaved,
            SetlistSaveOutcome.Retry to SetlistEditState.Notice.Retry,
        )
        for ((outcome, notice) in cases) {
            val state = edited()
            state.beginSave()
            assertFalse(state.finishSave(outcome))
            assertEquals("$outcome", notice, state.notice)
            if (outcome == SetlistSaveOutcome.Retry) {
                assertNotNull("a gate that could not read wrote nothing: the same body may go again", state.pending)
                assertNotNull(state.beginResend())
            } else {
                assertNull("a refusal is known not written", state.pending)
            }
        }
    }

    @Test fun aStaleRefusalNeedsAReloadAndAnUnknownSongIsFixedInPlace() {
        val stale = edited()
        stale.beginSave()
        assertTrue("a read decides first", stale.finishSave(SetlistSaveOutcome.Refused(409, "stale_revision", null)))
        assertEquals(SetlistEditState.Notice.Checking, stale.notice)
        stale.settle(SetlistJson.weekend("[]", "rev2"))
        assertEquals(SetlistEditState.Notice.Stale, stale.notice)
        assertTrue(stale.reloadNeeded)
        assertFalse(stale.canSave)
        stale.reload(SetlistJson.weekend("[]", "rev2"))
        assertNull(stale.notice)
        assertTrue(stale.rows.isEmpty())

        val unknownSong = edited()
        unknownSong.beginSave()
        unknownSong.finishSave(SetlistSaveOutcome.Refused(409, "unknown_song", 1))
        assertEquals(SetlistEditState.Notice.UnknownSong(0), unknownSong.notice)
        unknownSong.remove(listOf(0), counter())
        assertNull(unknownSong.notice)
        assertTrue(unknownSong.canSave)
    }

    @Test fun theUnknownProtocolsThreeOutcomes() {
        // 1. Stored equals sent: saved, though the answer was lost.
        val landed = edited()
        val body = landed.beginSave()!!
        assertTrue(landed.finishSave(SetlistSaveOutcome.Unknown))
        landed.settle(SetlistJson.weekend(SetlistJson.STORED, "rev2"))
        assertNull(landed.notice)
        assertEquals(1, landed.saves)
        assertEquals(3, body.songs.size)

        // 2. The setlist is as the phone read it: nothing landed YET.
        val notYet = edited()
        notYet.beginSave()
        notYet.finishSave(SetlistSaveOutcome.Unknown)
        notYet.settle(SetlistJson.read(SetlistJson.WEEKEND))
        assertEquals(SetlistEditState.Notice.NotYet, notYet.notice)
        assertTrue(notYet.beginCheck())
        assertEquals(SetlistEditState.Notice.Checking, notYet.notice)

        // 3. Someone else wrote: stale, the list was not saved.
        val other = edited()
        other.beginSave()
        other.finishSave(SetlistSaveOutcome.Unknown)
        other.settle(SetlistJson.weekend("[]", "rev9"))
        assertEquals(SetlistEditState.Notice.Stale, other.notice)
        assertNull(other.pending)

        // A failed read keeps «maybe».
        val unread = edited()
        unread.beginSave()
        unread.finishSave(SetlistSaveOutcome.Unknown)
        unread.settleFailed()
        assertEquals(SetlistEditState.Notice.UnknownUnread, unread.notice)
        assertNotNull(unread.pending)
    }

    @Test fun aReadThatCantCompareKeepsMaybe() {
        val hidden = edited()
        hidden.beginSave()
        hidden.finishSave(SetlistSaveOutcome.Unknown)
        hidden.settle(SetlistJson.read(SetlistJson.LOCKED))
        assertEquals(SetlistEditState.Notice.UnknownUnread, hidden.notice)
        assertNotNull(hidden.pending)
        assertEquals(0, hidden.saves)
    }

    @Test fun aSavedSheetTakesNoMoreEditsWhileItCloses() {
        val state = edited()
        state.beginSave()
        state.finishSave(SetlistSaveOutcome.Saved)
        assertTrue(state.done)
        assertFalse("no «¿Salir sin guardar?» over a save that landed", state.isDirty)
        assertFalse(state.canEdit)
        assertFalse(state.canSave)
        assertNull(state.beginSave())
    }

    @Test fun aResendAnsweredStaleIsSavedWhenTheReadShowsTheSentList() {
        val state = edited()
        state.beginSave()
        state.finishSave(SetlistSaveOutcome.Unknown)
        state.settle(SetlistJson.read(SetlistJson.WEEKEND))
        assertNotNull(state.beginResend())
        // The first attempt landed after the read: the resend is refused as stale…
        assertTrue(state.finishSave(SetlistSaveOutcome.Refused(409, "stale_revision", null)))
        assertEquals(SetlistEditState.Notice.Checking, state.notice)
        // …and the read shows the sent list stored.
        state.settle(SetlistJson.weekend(SetlistJson.STORED.replace("zz", "q"), "rev2"))
        assertEquals(1, state.saves)
        assertNull(state.notice)
    }

    // MARK: The confirmation

    @Test fun theConfirmationSaysWhatChangesAndAnEmptyListSaysSo() {
        val state = SetlistEditState(SetlistJson.read(SetlistJson.WEEKEND))
        state.remove(listOf(0), counter())
        state.setPlayKey("B", 0)
        val changes = state.changes
        assertEquals(listOf("Sólo en Jesús"), changes.removed)
        assertEquals(listOf("Digno: B"), changes.keys)
        assertFalse(changes.clears)
        assertFalse(changes.moved)

        state.remove(listOf(0, 1), counter())
        assertTrue(state.changes.clears)
        assertTrue("clearing a setlist that had songs is a save", state.canSave)

        val empty = SetlistEditState(SetlistJson.weekend("[]"))
        assertFalse("nothing to clear and nothing added", empty.canSave)
        empty.add("song-1", "Uno", null, "G", emptyList())
        assertTrue(empty.canSave)
    }

    @Test fun aNonEditableReadOffersNothing() {
        val state = SetlistEditState(
            SetlistJson.read(
                """
                {"role":{"id":"sat-3","kind":"saturday","date":"2099-01-03","title":"Sábado","published":true,"worshipNight":false},
                 "editable":false,"issue":"draft_conflict","songs":[],"leadRoster":[],"recentSongs":{},"previousKeys":{}}
                """,
            ),
        )
        assertFalse(state.editable)
        state.add("song-1", "Uno", null, "G", emptyList())
        assertTrue(state.rows.isEmpty())
        assertNull(state.beginSave())
        assertTrue(SetlistEditCopy.issue("draft_conflict").contains("borrador"))
    }

    @Test fun aPlayedDayReadsAsTheSheetShowsIt() {
        assertEquals("Se tocó el 20 dic", SetlistEditCopy.played("2098-12-20"))
        assertEquals("nope", SetlistDay.label("nope"))
        assertEquals(listOf(SetlistEditCopy.Action.Recheck, SetlistEditCopy.Action.Resend), SetlistEditCopy.actions(SetlistEditState.Notice.NotYet))
        assertEquals(listOf(SetlistEditCopy.Action.Reload), SetlistEditCopy.actions(SetlistEditState.Notice.Stale))
    }
}

class SetlistEditControllerTest {
    private class Rig {
        val loads = ArrayDeque<SetlistLoad>()
        val saves = mutableListOf<SetlistSaveBody>()
        val saveReplies = ArrayDeque<SetlistSaveOutcome>()
        var saved = 0
        val controller = SetlistEditController(
            "sun-8",
            SetlistEditController.Calls(
                load = { loads.removeFirstOrNull() ?: SetlistLoad.Failed("Sin conexión") },
                save = { _, body -> saves.add(body); saveReplies.removeFirstOrNull() ?: SetlistSaveOutcome.Unknown },
                previousKeys = { ids -> ids.associateWith { listOf("D", "E") } },
                saved = { saved++ },
            ),
        )
        val s get() = controller.state.value
    }

    @Test fun aLostAnswerIsSettledByOneReadAndClosesWhenItLanded() = runBlocking {
        val r = Rig()
        r.loads.add(SetlistLoad.Loaded(SetlistJson.read(SetlistJson.WEEKEND)))
        r.controller.load()
        assertEquals(SetlistEditController.Phase.Ready, r.s.phase)
        r.controller.step(r.s.edit!!.rows[0].id, 2)
        assertEquals(listOf("song-2", "song-3", "song-1"), r.s.edit!!.rows.map { it.song.songId })
        assertTrue(r.s.asksBeforeLeaving)
        assertEquals("Cambia el orden\nSe avisará al equipo.", r.s.confirmation)
        r.loads.add(SetlistLoad.Loaded(SetlistJson.weekend(SetlistJson.STORED, "rev2")))
        r.controller.save()
        assertEquals(1, r.saves.size)
        assertEquals(1, r.s.closed)
        assertEquals(1, r.saved)
    }

    @Test fun notYetOffersTheSameBodyAgain() = runBlocking {
        val r = Rig()
        r.loads.add(SetlistLoad.Loaded(SetlistJson.read(SetlistJson.WEEKEND)))
        r.controller.load()
        r.controller.edit { it.setPlayKey("Bb", 0) }
        r.loads.add(SetlistLoad.Loaded(SetlistJson.read(SetlistJson.WEEKEND)))
        r.controller.save()
        assertEquals(SetlistEditState.Notice.NotYet, r.s.edit!!.notice)
        r.saveReplies.add(SetlistSaveOutcome.Saved)
        r.controller.resend()
        assertEquals(r.saves[0], r.saves[1])
        assertEquals(1, r.s.closed)
    }

    @Test fun anAddedSongGetsItsPreviousKeys() = runBlocking {
        val r = Rig()
        r.loads.add(SetlistLoad.Loaded(SetlistJson.read(SetlistJson.WEEKEND)))
        r.controller.load()
        r.controller.add(LibrarySong(id = "song-9", slug = "nueva", title = "Nueva", artist = "OWT", key = "C"))
        assertEquals(listOf("D", "E"), r.s.edit!!.rows.last().song.previousKeys)
        assertEquals("C", r.s.edit!!.rows.last().song.playKey)
    }

    @Test fun aFailedOpeningSaysWhyAndA403Or404HasItsOwnState() = runBlocking {
        val r = Rig()
        r.loads.add(SetlistLoad.Failed(""))
        r.controller.load()
        assertEquals(SetlistEditController.Phase.Failed(SetlistEditCopy.LOAD_FAILED), r.s.phase)
        r.loads.add(SetlistLoad.Missing)
        r.controller.load()
        assertEquals(SetlistEditController.Phase.Missing, r.s.phase)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        val path = "/api/app/v1/admin/setlists/sun-8"
        transport.enqueue(path, ScriptedTransport.Reply(200, SetlistJson.WEEKEND))
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"ok":true}"""))
        transport.enqueue(path, ScriptedTransport.Reply(404, "{}"))
        val client = adminApi(transport)
        val read = client.setlistEditor("sun-8")
        val body = SetlistEditState(read).body()!!
        assertEquals(SetlistSaveOutcome.Saved, client.saveSetlist("sun-8", body))
        val put = transport.requests(path)[1]
        assertEquals("PUT", put.method)
        assertEquals(body.json(), BackstageJson.parseToJsonElement(put.bodyText!!))
        assertTrue(runCatching { client.setlistEditor("sun-8") }.exceptionOrNull() is ApiException.NotFound)
        assertEquals("a lost answer may have landed", SetlistSaveOutcome.Unknown, client.saveSetlist("sun-8", body))
    }
}
