package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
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
import java.time.Instant

// The iPhone's ProposalTests.swift for the lead's side (W1, W1b): the save body and the medleys against the shared
// fixtures, the editor read, every answer of a save (`ProposalDraftState`), the thread rule; plus the composer and the
// doors. The admin's decision bodies and the message outcomes are covered by AdminProposalsTest.

internal object ProposalJson {
    const val EDITOR = """
    {
      "role": { "id": "sun-1", "kind": "sunday", "date": "2099-01-04", "title": "Domingo" },
      "observed": { "state": "single", "id": "setlistProposal.sun-1", "rev": "rev-7" },
      "proposal": {
        "status": "changes_requested",
        "songs": [{ "songId": "song-1", "title": "Santo", "author": null, "key": "G", "play_key": "A",
                    "medley_tag": null, "previous_keys": ["B", "C"] }],
        "contributors": [{ "name": "Anel", "mine": true }, { "name": "Beto", "mine": false }],
        "teamNotes": "", "pastorMessage": "", "adminNotes": "Cambiar la segunda",
        "messages": [{ "key": "k1", "authorName": "Beto", "authorRole": "admin", "kind": "admin_change_request",
                       "body": "Hola", "at": "2099-01-01T10:00:00Z", "editedAt": null, "mine": false }]
      },
      "serviceThread": { "messages": [{ "key": "s1", "authorName": "Frank", "authorRole": "admin", "kind": "admin",
                       "body": "Antes", "at": "2098-12-31T10:00:00Z", "editedAt": null, "mine": false }], "pastorMessage": null }
    }
    """

    const val NONE = """
    { "role": { "id": "sp-1", "kind": "special", "date": "2099-02-01", "title": "Noche" },
      "observed": { "state": "none" }, "proposal": null,
      "serviceThread": { "messages": [], "pastorMessage": "Oremos" } }
    """

    fun editor(json: String = EDITOR): ProposalEditorResponse = BackstageJson.decodeFromString(ProposalEditorResponse.serializer(), json)
}

class ProposalContractTest {
    /** W1 spec D7b: given the matching editor state, the encoder produces each body key for key. */
    @Test fun theSaveBodyIsExactlyTheContractsBody() {
        val cases = BackstageJson.parseToJsonElement(File("../../contract/proposal-save-body.json").readText()).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 3)
        for (c in cases.map { it.jsonObject }) {
            val st = c["state"]!!.jsonObject
            val state = ProposalDraftState(
                roleId = st["roleId"]!!.jsonPrimitive.content,
                observed = ObservedTarget.from(st["observed"])!!,
                status = null,
                songs = st["songs"]!!.jsonArray.map { it.jsonObject }.map {
                    DraftSong(it["songId"]!!.jsonPrimitive.content, "x", null, null, it["playKey"]!!.jsonPrimitive.content, it["medleyTag"]?.jsonPrimitive?.contentOrNull, emptyList())
                },
                teamNotes = st["teamNotes"]!!.jsonPrimitive.content,
                leadNotes = st["leadNotes"]!!.jsonPrimitive.content,
                pastorMessage = st["pastorMessage"]!!.jsonPrimitive.content,
            )
            val status = ProposalStatus.from(c["status"]!!.jsonPrimitive.content)!!
            assertEquals(c["name"].toString(), c["body"], state.body(status).json())
        }
    }

    /** W1 spec D6: the port of `normalizeMedleyTags` gives every shared case exactly. */
    @Test fun medleysNormalizeAsTheWebDoes() {
        val cases = BackstageJson.parseToJsonElement(File("../../contract/medley-normalize.json").readText()).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 5)
        for (c in cases.map { it.jsonObject }) {
            fun tags(key: String) = c[key]!!.jsonArray.map { if (it is JsonNull) null else it.jsonPrimitive.content }
            assertEquals(c["name"].toString(), tags("expected"), MedleyTags.normalize(tags("input"), counter()))
        }
    }

    @Test fun theEditorReadDecodes() {
        val answer = ProposalJson.editor()
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-7"), answer.observed)
        val state = ProposalDraftState.loaded(answer)
        assertEquals(ProposalStatus.ChangesRequested, state.status)
        assertEquals("A", state.songs.first().playKey)
        assertEquals(listOf("B", "C"), state.songs.first().previousKeys)
        assertTrue(state.proposalExists)
        assertFalse(state.isDirty)
    }

    @Test fun aServiceWithNoProposalDecodesAsNone() {
        val state = ProposalDraftState.loaded(ProposalJson.editor(ProposalJson.NONE))
        assertEquals(ObservedTarget.None, state.observed)
        assertNull(state.status)
        assertTrue(state.songs.isEmpty())
    }

    @Test fun theServicesListCarriesWhereTheCallerMayPropose() {
        val json = """
        { "today": "2099-01-01", "services": [
          { "id": "sun-1", "kind": "sunday", "date": "2099-01-04", "time": "11:00", "title": "Domingo",
            "worshipNight": false, "seated": true, "mySeats": ["Lead"], "sections": [], "songs": [],
            "teamNotes": null, "pastorMessage": null, "canPropose": true, "proposalStatus": "pending" },
          { "id": "sun-2", "kind": "sunday", "date": "2099-01-11", "time": "11:00", "title": "Domingo",
            "worshipNight": false, "seated": false, "mySeats": [], "sections": [], "songs": [],
            "teamNotes": null, "pastorMessage": null, "canPropose": false, "proposalStatus": "a-status-this-build-does-not-know" },
          { "id": "sun-3", "kind": "sunday", "date": "2099-01-18", "time": "11:00", "title": "Domingo",
            "worshipNight": false, "seated": false, "mySeats": [], "sections": [], "songs": [],
            "teamNotes": null, "pastorMessage": null }
        ] }
        """
        val answer = BackstageJson.decodeFromString(ServicesResponse.serializer(), json)
        assertTrue(answer.services[0].mayPropose)
        assertEquals(ProposalStatus.Pending, answer.services[0].proposal)
        assertFalse(answer.services[1].mayPropose)
        assertNull(answer.services[1].proposal)
        // A server that predates the field: nobody may propose, nothing fails.
        assertFalse(answer.services[2].mayPropose)
    }

    @Test fun aProposalsPushOpensTheEditorOnlyWhereTheCallerMayPropose() {
        val mine = AppService(id = "sun-1", kind = ServiceKind.Sunday, date = "2099-01-04", title = "Domingo", canPropose = true)
        val theirs = AppService(id = "sun-2", kind = ServiceKind.Sunday, date = "2099-01-11", title = "Domingo")
        assertEquals(mine, NoticeRoute.from("/me/propose/sun-1").proposalService(listOf(mine, theirs)))
        assertNull(NoticeRoute.from("/me/propose/sun-2").proposalService(listOf(mine, theirs)))
        assertEquals("sun-2", NoticeRoute.from("/me/propose/sun-2").serviceId(listOf(mine, theirs)))
        assertNull(NoticeRoute.from("/me/propose/sun-9").serviceId(listOf(mine, theirs)))
    }

    @Test fun theEntrySaysWhereTheProposalStands() {
        assertEquals("Proponer setlist", ProposalCopy.entryTitle(null))
        assertEquals("Ver propuesta", ProposalCopy.entryTitle(ProposalStatus.Approved))
        assertEquals("Editar propuesta", ProposalCopy.entryTitle(ProposalStatus.Pending))
        assertEquals(ProposalCopy.LEADS_THIS, ProposalCopy.entrySubtitle(null))
        assertEquals("En revisión", ProposalCopy.entrySubtitle(ProposalStatus.Pending))
        assertEquals("Nueva", ProposalCopy.chip(null))
    }
}

/** W1 spec D5: every answer of a save, one rule: the lead's edits are never discarded. */
class ProposalDraftStateTest {
    private val stored = ObservedTarget.Single("setlistProposal.sun-1", "rev-1")

    private fun song(id: String, key: String = "G", medley: String? = null) = DraftSong(id, id, null, key, key, medley, emptyList())

    private fun existing() = ProposalDraftState("sun-1", stored, ProposalStatus.Draft, listOf(song("a"), song("b")), "Notas", "", "")

    private fun fresh() = ProposalDraftState("sun-1", ObservedTarget.None, null, emptyList(), "", "", "")

    private fun saved(rev: String?, status: String) = ProposalSaveOutcome.Saved(ProposalSaveResponse("setlistProposal.sun-1", rev, status))

    @Test fun a200WithARevisionAdoptsItAndTheDraftIsTheSavedState() {
        val state = existing()
        state.songs = state.songs + song("c")
        assertTrue(state.isDirty)
        val body = state.beginSave(ProposalStatus.Pending)!!
        assertEquals(stored, body.observed)
        state.finishSave(saved("rev-2", "pending"))
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-2"), state.observed)
        assertEquals(ProposalStatus.Pending, state.status)
        assertFalse(state.isDirty)
        assertNull(state.notice)
        assertEquals(listOf("a", "b", "c"), state.songs.map { it.songId })
        assertTrue(state.canSave)
    }

    @Test fun anEditMadeWhileTheSaveRunsStaysUnsaved() {
        val state = existing()
        state.songs = state.songs + song("c")
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.teamNotes = "Escrito durante el guardado"
        state.finishSave(saved("rev-2", "draft"))
        assertTrue("what was typed after the save left is not saved", state.isDirty)
        state.teamNotes = "Notas"
        assertFalse("what the save sent is the saved state", state.isDirty)
    }

    @Test fun aFirstSaveWithANoteToTheAdminsEndsClean() {
        val state = fresh()
        state.songs = listOf(song("a"))
        state.leadNotes = "Para los admins"
        assertNotNull(state.beginSave(ProposalStatus.Pending))
        state.finishSave(saved("rev-1", "pending"))
        assertFalse(state.isDirty)
    }

    @Test fun theEditorReadSayingNoLongerLeadKeepsTheDraft() {
        val state = existing()
        state.teamNotes = "Sin guardar"
        state.noteForbidden()
        assertEquals(ProposalDraftState.Notice.Forbidden, state.notice)
        assertEquals("Sin guardar", state.teamNotes)
        assertEquals(listOf("a", "b"), state.songs.map { it.songId })
    }

    @Test fun theSameSongTwiceInAStoredProposalGetsTwoRows() {
        assertEquals(2, listOf(song("a"), song("a")).map { it.id }.toSet().size)
    }

    @Test fun aSaveAnswerCarriesTheThreadOrNone() {
        val with = """{"_id":"setlistProposal.sun-1","_rev":"r2","status":"pending","messages":[{"key":"k1","authorName":"Frank","authorRole":"lead","kind":"lead_note","body":"Va","at":"2026-11-26T10:00:00Z","editedAt":null,"mine":true}]}"""
        val answer = (ProposalSaveOutcome.from(200, with.encodeToByteArray()) as ProposalSaveOutcome.Saved).answer
        assertEquals(listOf("k1"), answer.messages?.map { it.key })
        assertEquals(true, answer.messages?.first()?.mine)
        val without = """{"_id":"setlistProposal.sun-1","_rev":null,"status":"draft","messages":null}"""
        assertNull((ProposalSaveOutcome.from(200, without.encodeToByteArray()) as ProposalSaveOutcome.Saved).answer.messages)
    }

    @Test fun theSaveDoorsAnswersReadAsOutcomes() {
        fun from(status: Int, body: String) = ProposalSaveOutcome.from(status, body.encodeToByteArray())
        assertEquals(ProposalSaveOutcome.Failed, from(200, "nope"))
        assertEquals(ProposalSaveOutcome.Invalid, from(400, "{}"))
        assertEquals(ProposalSaveOutcome.Forbidden, from(403, "{}"))
        assertEquals(ProposalSaveOutcome.Conflict("stale_revision"), from(409, """{"error":"stale_revision","conflict":true}"""))
        assertEquals(ProposalSaveOutcome.Conflict(""), from(409, "{}"))
        assertEquals(ProposalSaveOutcome.Failed, from(503, "{}"))
    }

    @Test fun a200WithNoRevisionKeepsTheDraftAndWaitsForAReload() {
        val state = existing()
        state.teamNotes = "Nuevas"
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.finishSave(saved(null, "draft"))
        assertEquals("Nuevas", state.teamNotes)
        assertEquals("never a guessed revision", stored, state.observed)
        assertEquals(ProposalDraftState.Notice.ReloadNeeded, state.notice)
        assertFalse(state.canSave)
        assertNull(state.beginSave(ProposalStatus.Draft))
    }

    @Test fun aStaleConflictKeepsTheDraftAndDisablesSavingUntilReload() {
        for (code in listOf("stale_revision", "bootstrap_completed_reload")) {
            val state = existing()
            state.songs = state.songs + song("mine")
            assertNotNull(state.beginSave(ProposalStatus.Draft))
            state.finishSave(ProposalSaveOutcome.Conflict(code))
            assertEquals(code, listOf("a", "b", "mine"), state.songs.map { it.songId })
            assertEquals(code, stored, state.observed)
            assertEquals(code, ProposalDraftState.Notice.ReloadNeeded, state.notice)
            assertFalse(code, state.canSave)
            assertTrue(code, state.reloadDiscardsWork)
        }
    }

    @Test fun anyOtherConflictAsksForAnAdminAndKeepsTheDraft() {
        val state = existing()
        state.songs = state.songs + song("mine")
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.finishSave(ProposalSaveOutcome.Conflict("integrity_conflict"))
        assertEquals(ProposalDraftState.Notice.NeedsAdmin, state.notice)
        assertEquals(3, state.songs.size)
        assertEquals(stored, state.observed)
    }

    @Test fun aFailedOrLostSaveChangesNothingButTheNotice() {
        val state = existing()
        state.pastorMessage = "Oremos"
        assertNotNull(state.beginSave(ProposalStatus.Pending))
        state.finishSave(ProposalSaveOutcome.Failed)
        assertEquals(ProposalDraftState.Notice.NotSaved, state.notice)
        assertEquals(stored, state.observed)
        assertEquals(ProposalStatus.Draft, state.status)
        assertEquals("Oremos", state.pastorMessage)
        assertTrue(state.isDirty)
        assertTrue("the lead may try again by hand", state.canSave)
    }

    @Test fun aDoubleTapSendsOneSave() {
        val state = existing()
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        assertTrue(state.isSaving)
        assertFalse(state.canSave)
        assertNull(state.beginSave(ProposalStatus.Draft))
        assertNull(state.beginSave(ProposalStatus.Pending))
    }

    @Test fun aLostResponseThenARetryGetsAConflictAndKeepsTheDraft() {
        val state = existing()
        state.songs = state.songs + song("c")
        val first = state.beginSave(ProposalStatus.Pending)!!
        state.finishSave(ProposalSaveOutcome.Failed)
        val retry = state.beginSave(ProposalStatus.Pending)!!
        assertEquals(first.observed, retry.observed)
        state.finishSave(ProposalSaveOutcome.Conflict("stale_revision"))
        assertEquals(listOf("a", "b", "c"), state.songs.map { it.songId })
        assertEquals(ProposalDraftState.Notice.ReloadNeeded, state.notice)
    }

    @Test fun aCoLeadsSaveBetweenAFailureAndARetryIsNeverOverwritten() {
        val state = existing()
        state.teamNotes = "Lo mío"
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.finishSave(ProposalSaveOutcome.Failed)
        val retry = state.beginSave(ProposalStatus.Draft)!!
        assertEquals("the retry must not claim a revision it never saw", stored, retry.observed)
        state.finishSave(ProposalSaveOutcome.Conflict("stale_revision"))
        assertEquals("Lo mío", state.teamNotes)
        assertFalse(state.canSave)
    }

    @Test fun theNoteToTheAdminsTravelsOnlyWhileNoProposalExists() {
        val state = fresh()
        state.leadNotes = "Para los admins"
        state.songs = listOf(song("a"))
        val first = state.beginSave(ProposalStatus.Draft)!!
        assertEquals("Para los admins", first.leadNotes)
        assertEquals(ObservedTarget.None, first.observed)
        state.finishSave(saved("rev-1", "draft"))
        assertTrue(state.proposalExists)
        assertFalse("the note left the fingerprint with the payload", state.isDirty)
        val second = state.beginSave(ProposalStatus.Draft)!!
        assertEquals("", second.leadNotes)
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-1"), second.observed)
    }

    private fun freshRead(songs: String = "[]", teamNotes: String = "") = ProposalJson.editor(
        """
        { "role": { "id": "sun-1", "kind": "sunday", "date": "2099-01-04", "title": "Domingo" },
          "observed": { "state": "single", "id": "setlistProposal.sun-1", "rev": "rev-9" },
          "proposal": { "status": "pending", "songs": $songs, "contributors": [], "teamNotes": "$teamNotes", "pastorMessage": "", "adminNotes": null, "messages": [] },
          "serviceThread": { "messages": [], "pastorMessage": null } }
        """,
    )

    @Test fun reloadIsTheOnlyPathThatAdoptsTheStoredProposal() {
        val state = existing()
        state.songs = state.songs + song("mine")
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.finishSave(ProposalSaveOutcome.Conflict("stale_revision"))
        state.reload(freshRead("""[{"songId":"z","title":"Z","author":null,"key":"C","play_key":"D","medley_tag":null,"previous_keys":[]}]""", "De otro"))
        assertEquals(listOf("z"), state.songs.map { it.songId })
        assertEquals("De otro", state.teamNotes)
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-9"), state.observed)
        assertNull(state.notice)
        assertTrue(state.canSave)
    }

    @Test fun aForbiddenAnswerKeepsTheDraft() {
        val state = existing()
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        state.finishSave(ProposalSaveOutcome.Forbidden)
        assertEquals(ProposalDraftState.Notice.Forbidden, state.notice)
        assertEquals(2, state.songs.size)
    }

    @Test fun anApprovedProposalIsReadOnly() {
        val state = ProposalDraftState("sun-1", stored, ProposalStatus.Approved, listOf(song("a")), "", "", "")
        assertNull(state.beginSave(ProposalStatus.Draft))
        state.add("b", "b", null, "C", emptyList())
        state.remove(listOf(0))
        assertEquals(listOf("a"), state.songs.map { it.songId })
        assertFalse(state.isDirty)
    }

    @Test fun theServersLimitsAreCheckedBeforeSending() {
        val state = existing()
        state.teamNotes = "a".repeat(ProposalLimits.NOTES_MAX + 1)
        assertNotNull(state.limitProblem)
        assertFalse(state.canSave)
        assertNull(state.beginSave(ProposalStatus.Draft))
        state.teamNotes = "a".repeat(ProposalLimits.NOTES_MAX)
        assertTrue(state.canSave)
        state.songs = List(ProposalLimits.SONGS_MAX + 1) { song("s$it") }
        assertEquals("Una propuesta puede tener hasta 60 canciones.", state.limitProblem)
    }

    @Test fun reorderingAndRemovingReDeriveMedleys() {
        val state = ProposalDraftState("sun-1", stored, ProposalStatus.Draft, listOf(song("a", medley = "m"), song("b", medley = "m"), song("c")), "", "", "")
        // c moved between a and b breaks the medley apart.
        state.move(listOf(2), 1, counter())
        assertEquals(listOf("a", "c", "b"), state.songs.map { it.songId })
        assertEquals(listOf<String?>(null, null, null), state.songs.map { it.medleyTag })
        // Linking a and c, then c and b, makes one medley of three.
        state.toggleMedley(0, counter())
        state.toggleMedley(1, counter())
        assertEquals(1, state.songs.mapNotNull { it.medleyTag }.toSet().size)
        assertTrue(state.songs.all { it.medleyTag != null })
        // Splitting between c and b leaves a+c, and b alone.
        state.toggleMedley(1, counter())
        assertTrue(MedleyTags.linked(state.songs.map { it.medleyTag }, 0))
        assertNull(state.songs[2].medleyTag)
        // Removing c orphans a.
        state.remove(listOf(1), counter())
        assertEquals(listOf<String?>(null, null), state.songs.map { it.medleyTag })
    }

    @Test fun addingASongTwiceAddsItOnce() {
        val state = fresh()
        state.add("a", "A", null, "G", emptyList())
        state.add("a", "A", null, "G", emptyList())
        assertEquals(1, state.songs.size)
        assertEquals("G", state.songs[0].playKey)
        state.setPreviousKeys(mapOf("a" to listOf("A", "Bb")))
        assertEquals(listOf("A", "Bb"), state.songs[0].previousKeys)
    }

    // MARK: Thread messages (W1b)

    @Test fun onlyASavedProposalTakesAMessage() {
        val none = fresh()
        assertFalse(none.canPostMessage)
        assertNull(none.beginMessage())
        val saved = existing()
        assertTrue(saved.canPostMessage)
        assertEquals("setlistProposal.sun-1", saved.beginMessage())
    }

    @Test fun anApprovedProposalStillTakesAMessage() {
        val state = ProposalDraftState("sun-1", stored, ProposalStatus.Approved, emptyList(), "", "", "")
        assertFalse(state.canSave)
        assertTrue(state.canPostMessage)
    }

    @Test fun theLeadsOwnPostMovesTheRevisionTheNextSaveSends() {
        val state = existing()
        val id = state.beginMessage()!!
        state.finishMessage(id, "rev-2", "rev-1")
        assertFalse(state.postingMessage)
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-2"), state.observed)
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-2"), state.beginSave(ProposalStatus.Draft)!!.observed)
    }

    @Test fun aRevisionSomeoneElseMovedFirstIsNeverAdopted() {
        val state = existing()
        val id = state.beginMessage()!!
        state.finishMessage(id, "rev-3", "rev-2")
        assertEquals(stored, state.observed)
    }

    @Test fun aPostWithNoReadBackKeepsTheRevision() {
        val state = existing()
        state.finishMessage(state.beginMessage()!!, null, "rev-1")
        assertEquals(stored, state.observed)
        assertTrue(state.canSave)
        val lost = existing()
        lost.finishMessage(lost.beginMessage()!!, null, null)
        assertEquals(stored, lost.observed)
    }

    @Test fun aRevisionForAnotherProposalIsNeverAdopted() {
        val state = existing()
        assertNotNull(state.beginMessage())
        state.finishMessage("setlistProposal.other", "rev-2", "rev-1")
        assertEquals(stored, state.observed)
    }

    @Test fun aMessageInFlightHoldsSavingReloadingAndASecondMessage() {
        val state = existing()
        state.songs = state.songs + song("c")
        assertNotNull(state.beginMessage())
        assertFalse(state.canSave)
        assertNull(state.beginSave(ProposalStatus.Draft))
        assertFalse(state.canReload)
        assertNull(state.beginMessage())
        state.reload(freshRead())
        assertTrue("a reload in flight must not forget the message", state.postingMessage)
        assertEquals(listOf("a", "b", "c"), state.songs.map { it.songId })
        state.finishMessage("setlistProposal.sun-1", "rev-2", "rev-1")
        assertTrue(state.canSave)
        assertTrue(state.canReload)
        assertTrue("the unsaved song stays unsaved", state.isDirty)
    }

    @Test fun aSaveInFlightHoldsTheComposer() {
        val state = existing()
        assertNotNull(state.beginSave(ProposalStatus.Draft))
        assertFalse(state.canPostMessage)
    }

    @Test fun theThreadStaysOpenThroughTheServiceDayInMexicoCity() {
        // 2026-11-28 05:30 UTC is still the 27th in Mexico City (UTC-6).
        val now = Instant.parse("2026-11-28T05:30:00Z").toEpochMilli()
        assertTrue(ProposalThreadRule.isOpen("2026-11-27", now))
        assertTrue(ProposalThreadRule.isOpen("2026-11-28", now))
        assertFalse(ProposalThreadRule.isOpen("2026-11-26", now))
        assertFalse(ProposalThreadRule.isOpen("nope", now))
        assertFalse(ProposalThreadRule.isOpen("2027-02-30", now))
        assertTrue(ProposalThreadRule.isOpen("2027-02-24T00:00:00Z", now))
    }
}

class ProposalComposerTest {
    private class Rig {
        val loads = ArrayDeque<ProposalLoad>()
        val saves = mutableListOf<ProposalSaveBody>()
        val saveReplies = ArrayDeque<ProposalSaveOutcome>()
        val posts = mutableListOf<String>()
        val postReplies = ArrayDeque<ProposalMessageOutcome>()
        var servicesChanged = 0
        /** What «Ver tonos» was asked, and the songs it cannot read. */
        val asked = mutableListOf<List<String>>()
        val unread = mutableSetOf<String>()
        val composer = ProposalComposer(
            "sun-1",
            ProposalComposer.Calls(
                load = { loads.removeFirstOrNull() ?: ProposalLoad.Failed("Sin conexión") },
                previousKeys = { ids -> ids.associateWith { listOf("A") } },
                save = { body -> saves.add(body); saveReplies.removeFirstOrNull() ?: ProposalSaveOutcome.Failed },
                postMessage = { _, text -> posts.add(text); postReplies.removeFirstOrNull() ?: ProposalMessageOutcome.Failed },
                servicesChanged = { servicesChanged++ },
                keyHistories = { role, ids ->
                    assertEquals("sun-1", role)
                    asked.add(ids)
                    ids.filter { it !in unread }.associateWith { played(3) }
                },
            ),
        )
        val s get() = composer.state.value
        private fun played(times: Int) = SongKeyHistory("s", times, 0, 0, listOf(SongKeyHistory.Key("G", times, 0)), SongKeyHistory.Led(emptyList(), 0), emptyList())
    }

    @Test fun theKeysPlayedAreReadOnceForEachSongAndAgainWhenAReadFailed() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        r.composer.load()
        val opening = r.s.draft!!.songs.map { it.songId }.distinct()
        assertEquals(listOf(opening), r.asked)
        assertEquals(opening.toSet(), r.s.keyHistories.keys)
        // A song whose read failed has none, and the next one added asks for both.
        r.unread.add("song-5")
        r.composer.add(LibrarySong(id = "song-5", slug = "s", title = "Cinco", key = "E"))
        assertFalse("song-5" in r.s.keyHistories)
        r.unread.clear()
        r.composer.add(LibrarySong(id = "song-6", slug = "t", title = "Seis", key = "E"))
        assertEquals(listOf(opening, listOf("song-5"), listOf("song-5", "song-6")), r.asked)
        assertEquals(opening.toSet() + setOf("song-5", "song-6"), r.s.keyHistories.keys)
        // They never touch the draft: reading is not an edit.
        val before = r.asked.size
        r.composer.edit { it.setPlayKey("G", 0) }
        assertEquals(before, r.asked.size)
    }

    @Test fun anApprovedSetlistAsksForNoKeys() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor(ProposalJson.EDITOR.replace("changes_requested", "approved"))))
        r.composer.load()
        assertTrue(r.s.draft!!.isApproved)
        assertEquals(emptyList<List<String>>(), r.asked)
    }

    @Test fun loadsTheProposalAndItsConversationOldestFirst() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        r.composer.load()
        assertEquals(ProposalComposer.Phase.Ready, r.s.phase)
        assertEquals(listOf("s1", "k1"), r.s.conversation.map { it.key })
        assertEquals(listOf("Beto"), r.s.coLeads)
        // The service has no pastor's message: the field is offered.
        assertTrue(r.s.showsPastorField)
        assertTrue(r.s.threadOpen(Instant.parse("2099-01-04T12:00:00Z").toEpochMilli()))
        assertFalse(r.s.threadOpen(Instant.parse("2099-01-06T12:00:00Z").toEpochMilli()))
    }

    @Test fun aSaveThatLandedTakesItsThreadAndTheServicesReadAgain() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        r.composer.load()
        r.composer.edit { it.teamNotes = "Llegar temprano" }
        assertTrue(r.s.draft!!.isDirty)
        val thread = listOf(ThreadMessage(key = "k2", body = "Va", at = "2099-01-02T10:00:00Z", mine = true))
        r.saveReplies.add(ProposalSaveOutcome.Saved(ProposalSaveResponse("setlistProposal.sun-1", "rev-8", "pending", thread)))
        r.composer.save(ProposalStatus.Pending)
        assertEquals(ProposalStatus.Pending, r.s.saved)
        assertEquals(1, r.s.saves)
        assertEquals(listOf("s1", "k2"), r.s.conversation.map { it.key })
        assertEquals(1, r.servicesChanged)
        assertFalse(r.s.draft!!.isDirty)
        r.composer.clearSaved()
        assertNull(r.s.saved)
    }

    @Test fun whatTheReviewerAskedForIsTheirLastRequestWhileItWaitsOnTheLead() = runBlocking {
        val asked = listOf(
            ThreadMessage(key = "a1", kind = "admin_change_request", body = "Cambia la primera", at = "2099-01-01T10:00:00Z"),
            ThreadMessage(key = "a2", kind = "admin_change_request", body = "Falta el tono", at = "2099-01-03T10:00:00Z"),
            ThreadMessage(key = "l1", kind = "lead_note", body = "Va", at = "2099-01-04T10:00:00Z", mine = true),
        )
        val editor = ProposalJson.editor()
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(editor.copy(proposal = editor.proposal!!.copy(status = "changes_requested", messages = asked))))
        r.composer.load()
        assertEquals("a2", r.s.requestedChange?.key)
        r.saveReplies.add(ProposalSaveOutcome.Saved(ProposalSaveResponse("setlistProposal.sun-1", "rev-8", "pending", asked)))
        r.composer.save(ProposalStatus.Pending)
        assertNull("sent back: nothing is asked of the lead", r.s.requestedChange)
    }

    @Test fun aReopenWithoutAWordDoesNotBringBackAnOlderRequest() = runBlocking {
        val old = ThreadMessage(key = "a1", kind = "admin_change_request", body = "Cambia la primera", at = "2099-01-01T10:00:00Z")
        val editor = ProposalJson.editor()
        suspend fun asked(reviewedAt: String?): ThreadMessage? {
            val r = Rig()
            r.loads.add(ProposalLoad.Loaded(editor.copy(proposal = editor.proposal!!.copy(status = "changes_requested", messages = listOf(old), reviewedAt = reviewedAt))))
            r.composer.load()
            return r.s.requestedChange
        }
        assertEquals(old, asked("2099-01-01T10:00:00.000Z"))
        assertNull(asked("2099-01-05T10:00:00.000Z"))
        assertEquals("a server that does not say when", old, asked(null))
    }

    @Test fun anApprovalIsNewsOncePerPhoneAndAgainAfterItReopens() {
        val kept = HashMap<String, String?>()
        val store = object : KeyValueStore {
            override fun get(key: String) = kept[key]
            override fun set(key: String, value: String?) { kept[key] = value }
        }
        assertTrue(ApprovalSeen(store).firstTime("sun-1"))
        assertFalse(ApprovalSeen(store).firstTime("sun-1"))
        assertTrue(ApprovalSeen(store).firstTime("sun-2"))
        ApprovalSeen(store).reopened("sun-1")
        assertTrue(ApprovalSeen(store).firstTime("sun-1"))
        assertFalse(ApprovalSeen(store).firstTime("sun-2"))
        (1..100).forEach { ApprovalSeen(store).firstTime("s$it") }
        assertEquals(60, kept.values.single()!!.split(",").size)
    }

    @Test fun anUnavailableReloadKeepsTheDraftAndSaysSo() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        r.composer.load()
        r.composer.edit { it.teamNotes = "Mío" }
        r.loads.add(ProposalLoad.Unavailable)
        r.composer.reload()
        assertEquals(ProposalDraftState.Notice.Forbidden, r.s.draft!!.notice)
        assertEquals("Mío", r.s.draft!!.teamNotes)
        assertFalse(r.s.reloading)
    }

    @Test fun aPostFollowsTheRevisionOnlyWhenItWasTheOneHeld() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        r.composer.load()
        r.postReplies.add(ProposalMessageOutcome.Posted(ProposalMessageResponse(listOf(ThreadMessage(key = "m1", body = "Hola", mine = true)), "rev-8", "rev-7")))
        assertTrue(r.composer.postMessage("Hola") is ProposalMessageOutcome.Posted)
        assertEquals(ObservedTarget.Single("setlistProposal.sun-1", "rev-8"), r.s.draft!!.observed)
        assertEquals(listOf("m1"), r.s.savedMessages?.map { it.key })
        // A lost answer: the thread is read again for its own conversation only.
        assertEquals(ProposalMessageOutcome.Failed, r.composer.postMessage("Otra"))
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor()))
        assertEquals(listOf("s1", "k1"), r.composer.verifyThread()?.map { it.key })
    }

    @Test fun anAddedSongGetsItsPreviousKeysAndAFailedOpeningSaysWhy() = runBlocking {
        val r = Rig()
        r.loads.add(ProposalLoad.Failed(""))
        r.composer.load()
        assertEquals(ProposalComposer.Phase.Failed(ProposalCopy.LOAD_FAILED), r.s.phase)
        r.loads.add(ProposalLoad.Loaded(ProposalJson.editor(ProposalJson.NONE)))
        r.composer.load()
        r.composer.add(LibrarySong(id = "song-5", slug = "s", title = "Cinco", key = "E"))
        assertEquals(listOf("A"), r.s.draft!!.songs.single().previousKeys)
        assertTrue(r.s.canSend)
        // The service already has a pastor's message and this proposal none: no field.
        assertFalse(r.s.showsPastorField)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/proposals/sun-1", ScriptedTransport.Reply(200, ProposalJson.EDITOR))
        transport.enqueue("/api/app/v1/songs/previous-keys", ScriptedTransport.Reply(200, """{"song-1":["A","G"]}"""))
        transport.enqueue("/api/app/v1/proposals", ScriptedTransport.Reply(409, """{"error":"stale_revision","conflict":true}"""))
        transport.enqueue("/api/app/v1/proposal-messages/setlistProposal.sun-1", ScriptedTransport.Reply(400, """{"error":"invalid_request","details":{"issues":["thread_closed"]}}"""))
        val client = adminApi(transport)
        val editor = client.proposalEditor("sun-1")
        assertEquals(mapOf("song-1" to listOf("A", "G")), client.previousKeys(listOf("song-1", "song 2")))
        assertTrue(transport.requests("/api/app/v1/songs/previous-keys").single().url.endsWith("?ids=song-1,song%202"))
        assertEquals(emptyMap<String, List<String>>(), client.previousKeys(emptyList()))
        transport.enqueue("/api/app/v1/songs/key-history", ScriptedTransport.Reply(200, """{"song-1":{"slug":null,"total":0,"unkeyed":0,"known":0,"keys":[],"mine":{"plays":[],"more":0},"partners":[],"apart":null}}"""))
        assertEquals(0, client.keyHistories("sun 1", listOf("song-1", "song 2"))["song-1"]?.total)
        assertTrue(transport.requests("/api/app/v1/songs/key-history").single().url.endsWith("?role=sun%201&ids=song-1,song%202"))
        assertEquals(emptyMap<String, SongKeyHistory>(), client.keyHistories("sun-1", emptyList()))
        val body = ProposalDraftState.loaded(editor).body(ProposalStatus.Draft)
        assertEquals(ProposalSaveOutcome.Conflict("stale_revision"), client.saveProposal(body))
        assertEquals(body.json(), BackstageJson.parseToJsonElement(transport.requests("/api/app/v1/proposals").single().bodyText!!))
        assertEquals(ProposalMessageOutcome.Closed, client.postProposalMessage("setlistProposal.sun-1", "Hola"))
        assertEquals("a lost save may have landed", ProposalSaveOutcome.Failed, client.saveProposal(body))
    }
}
