package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

// The iPhone's AdminProposalTests.swift case for case (A-W1), the decision bodies of
// native/contract/proposal-decision-bodies.json, the message door's outcomes (ProposalTests.swift), and the store, the
// detail's decision flow and the doors on Android.

internal fun adminProposal(
    id: String = "setlistProposal.a",
    rev: String = "r1",
    status: String = "pending",
    songs: List<AdminProposal.Song> = listOf(adminSong("s1", "D")),
    teamNotes: String? = null,
    threadOpen: Boolean = true,
    messages: List<ThreadMessage> = emptyList(),
    date: String = "2099-01-04",
    serviceId: String? = null,
) = AdminProposal(
    id = id, rev = rev, status = status, service = AdminProposal.Service(ServiceKind.Sunday, date, "Domingo"),
    leadName = "Luis", coLeads = emptyList(), songs = songs, pastorMessage = null, teamNotes = teamNotes,
    messages = messages, earlierMessages = emptyList(), threadOpen = threadOpen, serviceId = serviceId,
)

internal fun adminSong(id: String, key: String, medley: String? = null) =
    AdminProposal.Song(songId = id, title = id, author = null, key = key, playKey = key, medleyTag = medley)

internal fun threadMessage(key: String, at: String?) =
    ThreadMessage(key = key, authorName = "A", authorRole = "admin", kind = null, body = key, at = at, editedAt = null, mine = false)

class AdminProposalTest {
    // Inicio finds the proposal that waits on a service (the card's «Setlist propuesto»)

    @Test fun inicioFindsTheProposalWaitingOnTheNextService() {
        val waiting = adminProposal(id = "p.sun", serviceId = "sun-6")
        val other = adminProposal(id = "p.sat", serviceId = "sat-5")
        assertEquals("p.sun", AdminProposal.pendingReview("sun-6", listOf(other, waiting))?.id)
        assertNull(AdminProposal.pendingReview("sp-12", listOf(other, waiting)))
    }

    @Test fun onlyAProposalWaitingOnTheAdminCounts() {
        val proposals = listOf("draft", "changes_requested", "approved").map { adminProposal(id = "p.$it", status = it, serviceId = "sun-6") } +
            adminProposal(id = "p.legacy", serviceId = null)
        assertNull("a draft, a return to the lead, an approval or a row with no service never shows", AdminProposal.pendingReview("sun-6", proposals))
    }

    @Test fun theRowSaysWhoSentItAndHowManySongs() {
        assertEquals("De Luis · 2 canciones", adminProposal(songs = listOf(adminSong("a", "D"), adminSong("b", "E"))).pendingReviewDetail)
        assertEquals("De Luis · 1 canción", adminProposal(songs = listOf(adminSong("a", "D"))).pendingReviewDetail)
        assertEquals("De Luis", adminProposal(songs = emptyList()).pendingReviewDetail)
    }

    @Test fun aServiceIdDecodesAndAnOlderAnswerWithoutOneStillDoes() {
        fun row(extra: String) = """
            {"id":"p","rev":"r1","status":"pending","service":{"kind":"sunday","date":"2099-01-04","title":"Domingo"},
             "leadName":"Luis","coLeads":[],"songs":[],"pastorMessage":null,"teamNotes":null,
             "messages":[],"earlierMessages":[],"threadOpen":true$extra}
        """
        val json = """{"proposals":[${row(""","serviceId":"sun-6"""")},${row("")}]}"""
        val rows = BackstageJson.decodeFromString(AdminProposalsResponse.serializer(), json).proposals
        assertEquals(listOf("sun-6", null), rows.map { it.serviceId })
    }

    @Test fun anUnknownStatusNeverFailsTheList() {
        val json = """{"proposals":[{"id":"p","rev":"r1","status":"archived_later","service":{"kind":"sunday","date":"2099-01-04","title":"Domingo"},"threadOpen":true}]}"""
        val row = BackstageJson.decodeFromString(AdminProposalsResponse.serializer(), json).proposals.single()
        assertNull(row.proposalStatus)
        assertTrue(row.songs.isEmpty())
    }

    // Which revision a decision carries

    @Test fun aDecisionCarriesTheRevisionOnScreen() {
        val state = ProposalReviewState(adminProposal())
        assertEquals(ProposalReviewState.Begin.Send("r1"), state.beginDecision(ProposalAction.Approve, "r1"))
        assertTrue(state.deciding)
        assertEquals("a second tap sends nothing", ProposalReviewState.Begin.Busy, state.beginDecision(ProposalAction.Approve, "r1"))
    }

    @Test fun aMessageNeverMovesTheHeldRevision() {
        val state = ProposalReviewState(adminProposal())
        assertEquals("setlistProposal.a", state.beginMessage())
        state.finishMessage("setlistProposal.a", "r1", listOf(threadMessage("m1", null)))
        assertEquals("r1", state.heldRev)
        assertFalse(state.locked)
        assertEquals(listOf("m1"), state.proposal.messages.map { it.key })
    }

    @Test fun aMessageWhoseServerSawAnotherRevisionLocks() {
        val state = ProposalReviewState(adminProposal())
        state.beginMessage()
        state.finishMessage("setlistProposal.a", "r0", null)
        assertTrue(state.locked)
        assertFalse(state.canDecide(ProposalAction.Approve))
        assertTrue("a locked card still takes a message", state.canPost)
        assertEquals("r1", state.heldRev)
    }

    @Test fun noObservedRevisionOrAnotherProposalDoesNotLock() {
        val state = ProposalReviewState(adminProposal())
        state.beginMessage()
        state.finishMessage("setlistProposal.a", null, null)
        assertFalse(state.locked)
        state.beginMessage()
        state.finishMessage("setlistProposal.other", "r0", null)
        assertFalse(state.locked)
        assertFalse(state.posting)
    }

    @Test fun aReloadSetsTheRevisionAndTheContentFromOneRow() {
        val state = ProposalReviewState(adminProposal())
        assertTrue(state.apply(listOf(adminProposal(rev = "r2"))))
        assertEquals("r2", state.heldRev)
        assertTrue("only the revision moved", state.changeSeen)
    }

    @Test fun aReloadThatChangesTheSongsHoldsEveryDecision() {
        val state = ProposalReviewState(adminProposal())
        state.apply(listOf(adminProposal(rev = "r2", songs = listOf(adminSong("s1", "E")))))
        assertFalse(state.changeSeen)
        assertFalse(state.canDecide(ProposalAction.Approve))
        assertFalse(state.canDecide(ProposalAction.RequestChanges))
        state.acknowledgeChange()
        assertTrue(state.canDecide(ProposalAction.Approve))
        assertEquals(ProposalReviewState.Begin.Send("r2"), state.beginDecision(ProposalAction.Approve, "r2"))
    }

    @Test fun notesStatusAndMedleysCountAsAChangeButTheThreadDoesNot() {
        for (changed in listOf(
            adminProposal(rev = "r2", teamNotes = "nuevo"),
            adminProposal(rev = "r2", status = "approved"),
            adminProposal(rev = "r2", songs = listOf(adminSong("s1", "D", medley = "A"))),
            adminProposal(rev = "r2", date = "2099-01-11"),
        )) {
            val state = ProposalReviewState(adminProposal())
            state.apply(listOf(changed))
            assertFalse(state.changeSeen)
        }
        val state = ProposalReviewState(adminProposal())
        state.apply(listOf(adminProposal(rev = "r2", messages = listOf(threadMessage("x", null)))))
        assertTrue(state.changeSeen)
    }

    // The admin's own decision

    private fun decided(status: String?): ProposalReviewState {
        val state = ProposalReviewState(adminProposal())
        state.beginDecision(ProposalAction.Approve, "r1")
        state.finishDecision(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = status)))
        return state
    }

    @Test fun theAdminsOwnDecisionChangesTheStatusWithoutANotice() {
        val state = decided("approved")
        state.apply(listOf(adminProposal(rev = "r2", status = "approved")))
        assertTrue(state.changeSeen)
        assertTrue(state.canDecide(ProposalAction.Reopen))
    }

    @Test fun anotherStatusThanTheDecisionReportedStillRaisesTheNotice() {
        val state = decided("approved")
        state.apply(listOf(adminProposal(rev = "r3", status = "changes_requested")))
        assertFalse(state.changeSeen)
    }

    @Test fun theSongsAreComparedEvenAfterTheAdminsOwnDecision() {
        val state = decided("approved")
        state.apply(listOf(adminProposal(rev = "r2", status = "approved", songs = listOf(adminSong("s1", "E")))))
        assertFalse(state.changeSeen)
    }

    @Test fun theExceptionCoversExactlyOneLandedRead() {
        val state = decided("approved")
        state.apply(listOf(adminProposal(rev = "r2", status = "approved")))
        assertNull(state.expectedStatus)
        state.apply(listOf(adminProposal(rev = "r3", status = "changes_requested")))
        assertFalse(state.changeSeen)
    }

    @Test fun aReadThatDoesNotLandKeepsTheExceptionArmed() {
        val state = decided("approved")
        assertEquals("setlistProposal.a", state.beginMessage())
        assertFalse("refused while posting", state.apply(listOf(adminProposal(rev = "r2", status = "approved"))))
        assertEquals("approved", state.expectedStatus)
        state.endMessage()
        state.apply(listOf(adminProposal(rev = "r2", status = "approved")))
        assertTrue(state.changeSeen)
    }

    @Test fun aDoneWithNoStatusArmsNothing() {
        val state = decided(null)
        assertNull(state.expectedStatus)
        state.apply(listOf(adminProposal(rev = "r2", status = "approved")))
        assertFalse(state.changeSeen)
    }

    @Test fun anIdempotentDoneArmsTheStatusAlreadyStored() {
        val state = ProposalReviewState(adminProposal(status = "changes_requested"))
        state.beginDecision(ProposalAction.RequestChanges, "r1")
        state.finishDecision(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "changes_requested", idempotent = true)))
        assertEquals("changes_requested", state.expectedStatus)
        state.apply(listOf(adminProposal(rev = "r1", status = "changes_requested")))
        assertTrue(state.changeSeen)
    }

    @Test fun aSheetOpenedOnARevisionThatMovedSendsNothing() {
        val state = ProposalReviewState(adminProposal())
        val opened = state.heldRev
        state.apply(listOf(adminProposal(rev = "r2")))
        assertEquals(ProposalReviewState.Begin.Moved, state.beginDecision(ProposalAction.RequestChanges, opened))
        assertFalse(state.deciding)
    }

    @Test fun aSheetOverAChangedProposalClosesAsMovedNotSilently() {
        val state = ProposalReviewState(adminProposal())
        val opened = state.heldRev
        state.apply(listOf(adminProposal(rev = "r2", songs = listOf(adminSong("s1", "E")))))
        assertFalse(state.changeSeen)
        assertEquals(ProposalReviewState.Begin.Moved, state.beginDecision(ProposalAction.Approve, opened))
    }

    // Which list read may land

    @Test fun onlyANewerReadLands() {
        val state = ProposalReviewState(adminProposal())
        assertTrue(state.land(listOf(adminProposal(rev = "r2")), 1))
        assertEquals(1, state.appliedRead)
        assertFalse(state.land(listOf(adminProposal(rev = "r2")), 1))
    }

    @Test fun aFailedReloadKeepsTheLockTheThreadAndTheArmedStatus() {
        val state = ProposalReviewState(adminProposal())
        state.passOver(3)
        state.beginMessage()
        state.finishMessage("setlistProposal.a", "r9", listOf(threadMessage("m1", null)))
        assertFalse(state.land(listOf(adminProposal(rev = "r1")), 3))
        assertTrue(state.locked)
        assertEquals(listOf("m1"), state.proposal.messages.map { it.key })
        assertTrue(state.land(listOf(adminProposal(rev = "r9", messages = listOf(threadMessage("m1", null)))), 4))
        assertFalse(state.locked)
    }

    @Test fun aFailedReloadAfterTheAdminsDecisionKeepsTheStatusArmed() {
        val state = decided("approved")
        state.passOver(2)
        assertFalse(state.land(listOf(adminProposal(rev = "r1")), 2))
        assertEquals("approved", state.expectedStatus)
        assertTrue(state.changeSeen)
    }

    @Test fun aReadRefusedInFlightLandsWhenTheFlightEnds() {
        val state = ProposalReviewState(adminProposal())
        state.beginMessage()
        assertFalse(state.land(listOf(adminProposal(rev = "r2")), 1))
        state.endMessage()
        assertTrue(state.land(listOf(adminProposal(rev = "r2")), 1))
        assertEquals("r2", state.heldRev)
    }

    @Test fun aListReadWaitsWhileSomethingIsInFlight() {
        val state = ProposalReviewState(adminProposal())
        state.beginDecision(ProposalAction.Approve, "r1")
        assertFalse(state.apply(listOf(adminProposal(rev = "r9", songs = emptyList()))))
        assertEquals("r1", state.heldRev)
        state.finishDecision(ProposalDecisionOutcome.Failed)
        state.beginMessage()
        assertFalse(state.apply(listOf(adminProposal(rev = "r9"))))
        state.endMessage()
        assertTrue(state.apply(listOf(adminProposal(rev = "r9"))))
    }

    @Test fun aConflictLocksUntilAReload() {
        val state = ProposalReviewState(adminProposal())
        state.beginDecision(ProposalAction.Approve, "r1")
        state.finishDecision(ProposalDecisionOutcome.Conflict)
        assertTrue(state.locked)
        assertEquals(ProposalDecisionOutcome.Conflict, state.lockReason)
        assertFalse(state.canDecide(ProposalAction.Approve))
        state.apply(listOf(adminProposal(rev = "r2")))
        assertFalse(state.locked)
        state.beginDecision(ProposalAction.Approve, "r2")
        state.finishDecision(ProposalDecisionOutcome.Blocked)
        assertEquals(ProposalDecisionOutcome.Blocked, state.lockReason)
    }

    @Test fun aProposalThatLeftTheListTakesNoDecision() {
        val state = ProposalReviewState(adminProposal())
        state.apply(emptyList())
        assertTrue(state.gone)
        assertFalse(state.canDecide(ProposalAction.Approve))
        assertFalse(state.canPost)
    }

    @Test fun aSnapshotIsIndependentOfTheStateItCameFrom() {
        val state = ProposalReviewState(adminProposal())
        val shown = state.copy()
        state.beginDecision(ProposalAction.Approve, "r1")
        assertFalse(shown.deciding)
        assertTrue(state.deciding)
        assertFalse(shown == state)
    }

    // What each action needs

    @Test fun eachActionNeedsItsStatus() {
        val pending = ProposalReviewState(adminProposal())
        assertTrue(pending.canDecide(ProposalAction.Approve))
        assertTrue(pending.canDecide(ProposalAction.RequestChanges))
        assertFalse(pending.canDecide(ProposalAction.Reopen))
        assertFalse("no songs, no approval", ProposalReviewState(adminProposal(songs = emptyList())).canDecide(ProposalAction.Approve))
        val approved = ProposalReviewState(adminProposal(status = "approved"))
        assertTrue(approved.canDecide(ProposalAction.Reopen))
        assertFalse(approved.canDecide(ProposalAction.Approve))
        val draft = ProposalReviewState(adminProposal(status = "draft"))
        assertFalse(ProposalAction.entries.any { draft.canDecide(it) })
        assertFalse(ProposalReviewState(adminProposal(threadOpen = false)).canPost)
    }

    // The wire

    @Test fun theDecisionDoorsAnswersReadAsOutcomes() {
        fun from(status: Int, body: String) = ProposalDecisionOutcome.from(status, body.encodeToByteArray())
        assertEquals(
            ProposalDecisionOutcome.Done(ProposalDecisionResponse("approved", false, "copied")),
            from(200, """{"status":"approved","idempotent":false,"pastorMessage":"copied"}"""),
        )
        assertEquals(ProposalDecisionOutcome.Failed, from(200, "nope"))
        assertEquals(ProposalDecisionOutcome.Conflict, from(409, """{"error":"stale_revision","conflict":true}"""))
        assertEquals(ProposalDecisionOutcome.Conflict, from(409, """{"error":"bootstrap_completed_reload","conflict":true}"""))
        assertEquals(ProposalDecisionOutcome.Blocked, from(409, """{"error":"integrity_conflict","conflict":true}"""))
        assertEquals(ProposalDecisionOutcome.Forbidden, from(403, "{}"))
        assertEquals(ProposalDecisionOutcome.Refused, from(404, "{}"))
        assertEquals(ProposalDecisionOutcome.Invalid, from(400, "{}"))
        assertEquals(ProposalDecisionOutcome.Failed, from(503, "{}"))
        assertEquals("Ya estaba aplicado.", ProposalDecisionOutcome.doneText(ProposalDecisionResponse(idempotent = true), ProposalAction.Approve))
        // «Publicado» only when the team sees the service (the iPhone's AdminProposalTests).
        val approved = ProposalDecisionResponse(status = "approved")
        assertEquals("Setlist publicado.", ProposalDecisionOutcome.doneText(approved, ProposalAction.Approve, published = true))
        assertEquals(
            "Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie.",
            ProposalDecisionOutcome.doneText(approved, ProposalAction.Approve, published = false),
        )
        assertEquals("Setlist aprobado.", ProposalDecisionOutcome.doneText(approved, ProposalAction.Approve))
        assertEquals("¿Aprobar este setlist?", AdminProposalCopy.sheetTitle(ProposalAction.Approve, published = false))
        assertEquals("¿Aprobar y publicar este setlist?", AdminProposalCopy.sheetTitle(ProposalAction.Approve, published = null))
        assertTrue(AdminProposalCopy.approveExplainer(false).endsWith("El servicio sigue en borrador: el equipo lo ve cuando lo publiques."))
        assertTrue(AdminProposalCopy.approveExplainer(true).endsWith("Si el servicio está publicado, el equipo recibe el aviso del setlist."))
        assertEquals("Cambios solicitados.", ProposalDecisionOutcome.doneText(ProposalDecisionResponse(), ProposalAction.RequestChanges))
        assertEquals("Propuesta reabierta.", ProposalDecisionOutcome.doneText(ProposalDecisionResponse(), ProposalAction.Reopen))
    }

    @Test fun theDecisionBodyIsTheWebsSpelling() {
        val body = ProposalDecisionBody(ProposalAction.RequestChanges, "r1", "Otro tono")
        assertEquals(
            BackstageJson.parseToJsonElement("""{"action":"request_changes","rev":"r1","adminNotes":"Otro tono"}"""),
            BackstageJson.parseToJsonElement(body.encoded().decodeToString()),
        )
    }

    /** Each decision body is the contract's, key for key (the iPhone's ProposalTests). */
    @Test fun theDecisionBodiesAreExactlyTheContractsBodies() {
        val contract = BackstageJson.parseToJsonElement(File("../../contract/proposal-decision-bodies.json").readText()).jsonObject
        val cases = contract["cases"]!!.jsonArray
        assertEquals(3, cases.size)
        for (c in cases) {
            val name = c.jsonObject["name"]!!.jsonPrimitive.content
            val theirs = c.jsonObject["body"]!!.jsonObject
            val action = ProposalAction.from(theirs["action"]!!.jsonPrimitive.content)!!
            val ours = ProposalDecisionBody(action, theirs["rev"]!!.jsonPrimitive.content, theirs["adminNotes"]!!.jsonPrimitive.content)
            assertEquals(name, theirs, BackstageJson.parseToJsonElement(ours.encoded().decodeToString()))
        }
    }

    @Test fun theListDecodes() {
        val json = """{"proposals":[{"id":"setlistProposal.a","rev":"r1","status":"pending","service":{"kind":"special","date":"2099-01-04","title":"Noche de alabanza"},"leadName":"Luis","coLeads":["Sara"],"songs":[{"songId":"s1","title":"Gracia","author":null,"key":"G","playKey":"A","medleyTag":null}],"pastorMessage":null,"teamNotes":"Llegar 9:00","messages":[],"earlierMessages":[],"threadOpen":true}]}"""
        val answer = BackstageJson.decodeFromString(AdminProposalsResponse.serializer(), json)
        assertEquals(ServiceKind.Special, answer.proposals.first().service.kind)
        assertEquals("A", answer.proposals.first().songs.first().playKey)
        assertEquals(ProposalStatus.Pending, answer.proposals.first().proposalStatus)
    }

    @Test fun theConversationIsOrderedAsTheWebOrdersIt() {
        val p = adminProposal(
            messages = listOf(threadMessage("late", "2026-11-27T12:00:00Z"), threadMessage("undated", null), threadMessage("early", "2026-11-27T09:00:00.000Z")),
        ).copy(earlierMessages = listOf(threadMessage("before", "2026-11-26T08:00:00Z")))
        assertEquals(listOf("before", "early", "undated", "late"), p.conversation.map { it.key })
    }

    @Test fun theMessageDoorsAnswersReadAsOutcomes() {
        fun from(status: Int, body: String) = ProposalMessageOutcome.from(status, body.encodeToByteArray())
        val ok = from(200, """{"messages":[{"key":"a1","authorName":"Frank","authorRole":"lead","kind":"lead_note","body":"Hola","at":"2026-11-27T19:00:00Z","editedAt":null,"mine":true}],"rev":"r2","observedRev":"r1"}""")
        val answer = (ok as ProposalMessageOutcome.Posted).answer
        assertEquals("r2", answer.rev)
        assertEquals("r1", answer.observedRev)
        assertEquals(listOf("a1"), answer.messages?.map { it.key })
        assertEquals(ProposalMessageOutcome.Posted(ProposalMessageResponse(null, null, "r1")), from(200, """{"messages":null,"rev":null,"observedRev":"r1"}"""))
        assertEquals(ProposalMessageOutcome.Failed, from(200, "nope"))
        assertEquals(ProposalMessageOutcome.Closed, from(400, """{"error":"invalid_request","details":{"issues":["thread_closed"]}}"""))
        assertEquals(ProposalMessageOutcome.Full, from(400, """{"error":"invalid_request","details":{"issues":["messages_full"]}}"""))
        assertEquals(ProposalMessageOutcome.Invalid, from(400, """{"error":"invalid_request","details":{"issues":["notes_length"]}}"""))
        assertEquals(ProposalMessageOutcome.Forbidden, from(403, "{}"))
        assertEquals(ProposalMessageOutcome.Refused, from(404, "{}"))
        assertEquals(ProposalMessageOutcome.Refused, from(409, """{"error":"integrity_conflict"}"""))
        assertEquals(ProposalMessageOutcome.Failed, from(409, """{"error":"stale_revision","conflict":true}"""))
        assertEquals(ProposalMessageOutcome.Failed, from(503, "{}"))
    }

    @Test fun medleyLinksAndTheNoteLimit() {
        assertTrue(MedleyTags.linked(listOf("A", "A", null), 0))
        assertFalse(MedleyTags.linked(listOf("A", "A", null), 1))
        assertFalse(MedleyTags.linked(listOf(null, null), 0))
        assertFalse(MedleyTags.linked(listOf("A"), 0))
        assertTrue(ProposalLimits.fits("x".repeat(4000)))
        assertFalse(ProposalLimits.fits("x".repeat(4001)))
    }

    // «Anteriores»

    @Test fun anArchivedProposalNeitherDecidesNorPosts() {
        val state = ProposalReviewState(adminProposal(status = "approved", threadOpen = true), archived = true)
        assertFalse(state.canDecide(ProposalAction.Reopen))
        assertFalse(state.canPost)
        val live = ProposalReviewState(adminProposal(status = "approved", threadOpen = true))
        assertTrue(live.canDecide(ProposalAction.Reopen))
        assertTrue(live.canPost)
    }

    @Test fun theMonthBeforeRollsOverTheYear() {
        assertEquals("2026-11", ApprovedHistory.monthBefore("2026-12"))
        assertEquals("2025-12", ApprovedHistory.monthBefore("2026-01"))
        assertEquals("2026-09", ApprovedHistory.monthBefore("2026-10"))
    }

    @Test fun theCurrentDayIsMexicoCitys() {
        assertEquals("2026-11-30", ApprovedHistory.currentDay(Instant.parse("2026-12-01T03:00:00Z").toEpochMilli()))
        assertEquals("2026-11", ApprovedHistory("2026-11-30").next)
    }

    @Test fun oneMonthAtATimeNewestFirst() {
        val history = ApprovedHistory("2026-12-01")
        val first = history.begin()
        assertEquals("2026-12", first?.month)
        assertNull("a second read waits for the first", history.begin())
        history.landed(first!!, listOf(adminProposal(id = "a", status = "approved", date = "2026-12-01"), adminProposal(id = "b", status = "approved", date = "2026-12-06")))
        assertEquals(listOf("2026-12"), history.months.map { it.id })
        assertEquals(listOf("b", "a"), history.months.first().proposals.map { it.id })
        assertEquals("Diciembre 2026", history.months.first().title)
        assertEquals("2026-11", history.next)
        assertEquals("Ver noviembre 2026", history.olderLabel)
        assertTrue(history.wantsArrival)
        val second = history.begin()
        assertEquals("2026-11", second?.month)
        history.landed(second!!, emptyList())
        assertFalse(history.wantsArrival)
        assertTrue(history.canLoadOlder)
    }

    @Test fun aReadFromBeforeARestartNeverLands() {
        val history = ApprovedHistory("2026-12-01")
        val stale = history.begin()!!
        history.restart("2026-12-01")
        val fresh = history.begin()!!
        assertEquals(stale.month, fresh.month)
        history.failedRead(stale, "x")
        assertNull(history.failed)
        assertEquals("2026-12", history.loading)
        history.landed(stale, listOf(adminProposal(status = "approved")))
        assertTrue(history.months.isEmpty())
        history.landed(fresh, emptyList())
        assertEquals(listOf("2026-12"), history.months.map { it.id })
    }

    @Test fun aRestartOnAnotherDayStartsFromItsMonth() {
        val history = ApprovedHistory("2026-11-30")
        history.landed(history.begin()!!, emptyList())
        history.restart("2026-12-02")
        assertTrue(history.months.isEmpty())
        assertEquals("2026-12-02", history.day)
        assertEquals("2026-12", history.next)
    }

    @Test fun aFailureKeepsTheMonthToRetry() {
        val history = ApprovedHistory("2026-12-01")
        history.failedRead(history.begin()!!, "Sin conexión")
        assertEquals("Sin conexión", history.failed)
        assertNull(history.loading)
        assertFalse(history.wantsArrival)
        assertEquals("2026-12", history.begin()?.month)
        assertNull(history.failed)
    }

    @Test fun anAbandonedReadShowsNothingAndIsReadAgain() {
        val history = ApprovedHistory("2026-12-01")
        history.abandoned(history.begin()!!)
        assertNull(history.failed)
        assertNull(history.loading)
        assertTrue(history.wantsArrival)
        assertEquals("2026-12", history.begin()?.month)
    }

    @Test fun nothingOlderThanTheFloor() {
        val history = ApprovedHistory(ApprovedHistory.FLOOR + "-15")
        history.landed(history.begin()!!, emptyList())
        assertFalse(history.canLoadOlder)
        assertFalse(history.wantsArrival)
        assertNull(history.begin())
    }

    // The tab's list

    @Test fun theFiltersShowTheirRowsAndCountOnlyTheQueue() {
        val list = listOf(
            adminProposal(id = "a"), adminProposal(id = "b"), adminProposal(id = "c", status = "changes_requested"),
            adminProposal(id = "d", status = "approved"), adminProposal(id = "e", status = "draft"),
        )
        assertEquals(listOf("Pendientes", "En revisión", "Aprobadas", "Borradores"), AdminFilter.entries.map { it.label })
        assertEquals(listOf("a", "b"), AdminFilter.Pending.shown(list).map { it.id })
        assertEquals(listOf("e"), AdminFilter.Draft.shown(list).map { it.id })
        assertEquals(listOf(2, 1, null, null), AdminFilter.entries.map { it.queueCount(list) })
        assertEquals("No hay borradores de aquí en adelante.", AdminFilter.Draft.empty)
        assertEquals(2, AdminProposal.pendingCount(list))
    }

    @Test fun theSheetsWords() {
        assertEquals("¿Aprobar y publicar este setlist?", AdminProposalCopy.sheetTitle(ProposalAction.Approve))
        assertEquals("Enviar", AdminProposalCopy.confirmLabel(ProposalAction.RequestChanges))
        assertFalse("«Pedir cambios» needs a note", AdminProposalCopy.canConfirm(ProposalAction.RequestChanges, "  ", false))
        assertTrue(AdminProposalCopy.canConfirm(ProposalAction.Reopen, "", false))
        assertFalse(AdminProposalCopy.canConfirm(ProposalAction.Approve, "", true))
        assertFalse(AdminProposalCopy.canConfirm(ProposalAction.Reopen, "x".repeat(4001), false))
        assertEquals("—", AdminProposalCopy.sheetKey(""))
        assertEquals("También la editan Anel y Sara", AdminProposalCopy.coLeads(listOf("Anel", "Sara")))
    }
}

/** The store and the detail's flow, with scripted calls. */
class AdminProposalsStoreTest {
    private class Rig {
        val lists = ArrayDeque<AdminRead<List<AdminProposal>>>()
        val decisions = ArrayDeque<ProposalDecisionOutcome>()
        val posts = ArrayDeque<ProposalMessageOutcome>()
        val sentDecisions = mutableListOf<Pair<String, ProposalDecisionBody>>()
        /** Inicio's list as the app holds it, and the list a read of it brings. */
        var services: ServicesState = ServicesState.Loading
        var servicesAfterRead: ServicesState? = null
        var serviceReads = 0
        val store = AdminProposalsStore(
            AdminProposalsStore.Calls(
                list = { lists.removeFirstOrNull() ?: AdminRead.Failed(AppController.NO_CONNECTION) },
                history = { AdminRead.Loaded(emptyList()) },
                decide = { id, body -> sentDecisions.add(id to body); decisions.removeFirst() },
                postMessage = { _, _ -> posts.removeFirst() },
                published = { id, date -> AdminProposalCopy.servicePublished(id, date, services) },
                reloadServices = {
                    serviceReads++
                    servicesAfterRead?.let { services = it }
                },
            ),
        )
    }

    private fun service(id: String) = AppService(id = id, kind = ServiceKind.Sunday, date = "2027-01-03", title = "Domingo")

    /** The iPhone's AppModel `isPublished`: in the list is seen; a day the list covers but lacks is a draft; else unknown. */
    @Test fun whetherTheTeamSeesAService() {
        val list = ServicesState.Loaded("2026-12-27", listOf(service("sun-3")))
        assertEquals(true, AdminProposalCopy.servicePublished("sun-3", "2027-01-03", list))
        assertEquals(false, AdminProposalCopy.servicePublished("sun-10", "2027-01-10", list))
        assertNull("beyond the three months the list covers", AdminProposalCopy.servicePublished("sun-x", "2027-06-06", list))
        assertNull("a day already past", AdminProposalCopy.servicePublished("sun-x", "2026-12-20", list))
        assertNull("an older server's proposal", AdminProposalCopy.servicePublished(null, "2027-01-03", list))
        assertNull(AdminProposalCopy.servicePublished("sun-3", "2027-01-03", ServicesState.NotInWorship))
    }

    @Test fun approvingADraftsSetlistSaysNobodySeesItYet() = runBlocking {
        val r = Rig()
        r.services = ServicesState.Loaded("2026-12-27", emptyList())
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(date = "2027-01-10", serviceId = "sun-10"))))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        assertEquals(false, review.state.value.published)
        val sheet = review.openSheet(ProposalAction.Approve)!!
        r.decisions.add(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "approved")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", status = "approved", date = "2027-01-10", serviceId = "sun-10"))))
        review.decide(sheet, "")
        assertEquals("the approval reads Inicio's list again", 1, r.serviceReads)
        assertEquals("Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie.", review.state.value.note)
    }

    @Test fun approvingAPublishedServicesSetlistSaysPublished() = runBlocking {
        val r = Rig()
        r.services = ServicesState.Loaded("2026-12-27", emptyList())
        // Published by another admin meanwhile: the read after the approval is the one that says it.
        r.servicesAfterRead = ServicesState.Loaded("2026-12-27", listOf(service("sun-10")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(date = "2027-01-10", serviceId = "sun-10"))))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        val sheet = review.openSheet(ProposalAction.Approve)!!
        r.decisions.add(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "approved")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", status = "approved", date = "2027-01-10", serviceId = "sun-10"))))
        review.decide(sheet, "")
        assertEquals("Setlist publicado.", review.state.value.note)
        assertEquals(true, review.state.value.published)
    }

    @Test fun theListLandsNumberedAndAFailedRefreshKeepsIt() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(serviceId = "sun-6"))))
        r.store.load()
        assertEquals(1, r.store.state.value.landed)
        assertEquals(1, r.store.state.value.pendingCount)
        assertEquals("setlistProposal.a", r.store.state.value.pendingProposal("sun-6")?.id)
        r.store.load()
        assertEquals("the list stays", 1, r.store.state.value.proposals?.size)
        assertEquals(1, r.store.state.value.landed)
        assertEquals(AppController.NO_CONNECTION, r.store.state.value.notice)
        r.lists.add(AdminRead.Forbidden)
        r.store.load()
        assertEquals(AdminProposalsLoad.Forbidden, r.store.state.value.load)
        assertEquals(0, r.store.state.value.pendingCount)
    }

    @Test fun aFirstFailureIsTheFailedState() = runBlocking {
        val r = Rig()
        r.store.loadIfIdle()
        assertEquals(AdminProposalsLoad.Failed(AppController.NO_CONNECTION), r.store.state.value.load)
    }

    @Test fun anApprovalSendsTheRevisionOnScreenAndReadsAgain() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal())))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        val sheet = review.openSheet(ProposalAction.Approve)!!
        r.decisions.add(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "approved", pastorMessage = "copied")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", status = "approved"))))
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        assertEquals("setlistProposal.a" to ProposalDecisionBody(ProposalAction.Approve, "r1", ""), r.sentDecisions.single())
        val shown = review.state.value
        assertEquals("Aprobada. El mensaje del pastor quedó en el servicio.", shown.note)
        assertEquals(1, shown.decisions)
        assertEquals("r2", shown.review?.heldRev)
        assertTrue("the admin's own decision raises no notice", shown.review!!.changeSeen)
        assertFalse(shown.reloading)
    }

    @Test fun aSheetOnAMovedProposalKeepsItsNote() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal())))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        val sheet = review.openSheet(ProposalAction.RequestChanges)!!
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2"))))
        r.store.load()
        assertTrue(review.land())
        assertEquals(DecisionNext.Close, review.decide(sheet, "Otro tono"))
        assertEquals(AdminProposalCopy.MOVED, review.state.value.note)
        assertEquals("Otro tono", review.initialNote(ProposalAction.RequestChanges))
        assertTrue(r.sentDecisions.isEmpty())
    }

    @Test fun aLostDecisionStaysOpenAndAConflictLocks() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal())))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        val sheet = review.openSheet(ProposalAction.Approve)!!
        r.decisions.add(ProposalDecisionOutcome.Failed)
        assertEquals(DecisionNext.Stay(AdminProposalCopy.FAILED), review.decide(sheet, ""))
        r.decisions.add(ProposalDecisionOutcome.Conflict)
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        assertTrue(review.state.value.review!!.locked)
        assertFalse(review.state.value.review!!.canDecide(ProposalAction.Approve))
    }

    @Test fun aPostedMessageShowsAtOnceAndAReadFollows() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal())))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        r.posts.add(ProposalMessageOutcome.Posted(ProposalMessageResponse(listOf(threadMessage("m1", null)), "r1", "r1")))
        var followUp: (suspend () -> Unit)? = null
        val outcome = review.postMessage("Hola") { followUp = it }
        assertTrue(outcome is ProposalMessageOutcome.Posted)
        assertEquals(listOf("m1"), review.state.value.review!!.proposal.messages.map { it.key })
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(messages = listOf(threadMessage("m1", null))))))
        followUp!!()
        assertEquals(2, review.state.value.review!!.appliedRead)
    }

    @Test fun aVerifyCountsOnlyAReadThatLandedHere() = runBlocking {
        val r = Rig()
        r.lists.add(AdminRead.Loaded(listOf(adminProposal())))
        r.store.load()
        val review = AdminProposalReview("setlistProposal.a", r.store)
        review.open()
        assertNull("the read failed", review.verifyThread())
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(messages = listOf(threadMessage("m1", "2026-11-27T12:00:00Z"))))))
        assertEquals(listOf("m1"), review.verifyThread()?.map { it.key })
    }

    // Inicio's «Setlist propuesto»: the card's Setlist section for whoever reviews proposals (ProposedSetlist).

    private val four = listOf(adminSong("Uno", "D"), adminSong("Dos", "E", "m"), adminSong("Tres", "E", "m"), adminSong("Cuatro", ""))

    private fun Rig.reviewOf(vararg rows: AdminProposal, id: String = "setlistProposal.a"): AdminProposalReview = runBlocking {
        lists.add(AdminRead.Loaded(rows.toList()))
        store.load()
        AdminProposalReview(id, store).also { it.open() }
    }

    @Test fun aServiceWithNoSetlistShowsTheProposalInItsPlace() {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four, teamNotes = "Ensayo a las 5", serviceId = "sun-6").copy(pastorMessage = "Bienvenidos"))
        val block = ProposedSetlist.make(review.state.value, hasSetlist = false)
        assertEquals("setlistProposal.a", block.proposal?.id)
        assertFalse(block.isEmpty)
        assertEquals("De Luis · 4 canciones", block.detail)
        assertEquals(listOf("Uno", "Dos", "Tres", "Cuatro"), block.rows.map { it.title })
        assertEquals(listOf(1, 2, 3, 4), block.rows.map { it.number })
        assertEquals("the key it is sung in; a dash when the lead left none", listOf("D", "E", "E", "—"), block.rows.map { it.key })
        assertEquals("the medley is marked on its songs, and counted on its first", listOf(false, true, true, false), block.rows.map { it.medley })
        assertEquals(listOf(null, 2, null, null), block.rows.map { it.medleyOpens })
        assertEquals("what approving also does is named", listOf(ProposedSetlist.WITH_PASTOR, ProposedSetlist.WITH_TEAM), block.lines)
        assertNull(block.notice)
        assertEquals(ProposedSetlist.Main.Approve, block.main)
        assertEquals("Aprobar", block.mainLabel)
        assertTrue(block.mainEnabled)
    }

    @Test fun aServiceWithASetlistSaysTheProposalReplacesIt() {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four))
        val block = ProposedSetlist.make(review.state.value, hasSetlist = true)
        assertTrue(block.replaces)
        assertEquals(listOf("Si la apruebas, reemplaza al setlist de arriba."), block.lines)
        assertEquals(ProposedSetlist.Main.Approve, block.main)
    }

    @Test fun aProposalWithNoSongsCannotBeApprovedFromTheCard() {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = emptyList()))
        val block = ProposedSetlist.make(review.state.value, hasSetlist = true)
        assertEquals("setlistProposal.a", block.proposal?.id)
        assertNull("only «Ver propuesta» is left", block.main)
        assertNull(block.mainLabel)
        assertFalse(block.mainEnabled)
        assertEquals("nothing to replace the setlist with", listOf(ProposedSetlist.NO_SONGS), block.lines)
    }

    @Test fun onlyAProposalThatWaitsOnTheAdminIsDrawn() {
        assertTrue("nobody's proposal: the section everybody else sees", ProposedSetlist.make(null, hasSetlist = false).isEmpty)
        for (status in listOf("draft", "changes_requested", "approved", "a_status_from_the_future")) {
            val state = AdminProposalReview.State(ProposalReviewState(adminProposal(status = status)))
            assertTrue(status, ProposedSetlist.make(state, hasSetlist = false).isEmpty)
        }
        val gone = ProposalReviewState(adminProposal()).also { it.apply(emptyList()) }
        assertTrue("it left the list", ProposedSetlist.make(AdminProposalReview.State(gone), hasSetlist = false).isEmpty)
    }

    @Test fun approvingFromTheCardSendsTheRevisionDrawnAndLeavesItsLine() = runBlocking {
        val r = Rig()
        r.services = ServicesState.Loaded("2026-12-27", listOf(service("sun-6")))
        val review = r.reviewOf(adminProposal(songs = four, date = "2027-01-03", serviceId = "sun-6"))
        assertEquals(1, r.store.state.value.pendingCount)
        val sheet = review.openApproval()!!
        assertEquals(DecisionSheet(ProposalAction.Approve, "r1"), sheet)
        assertTrue("opening the sheet sends nothing", r.sentDecisions.isEmpty())
        r.decisions.add(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "approved")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", status = "approved", songs = four, date = "2027-01-03", serviceId = "sun-6"))))
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        assertEquals("setlistProposal.a" to ProposalDecisionBody(ProposalAction.Approve, "r1", ""), r.sentDecisions.single())
        assertEquals("Inicio's services are read again: the card then draws the setlist", 1, r.serviceReads)
        assertEquals("the Admin tab's badge goes down", 0, r.store.state.value.pendingCount)
        assertNull(r.store.state.value.pendingProposal("sun-6"))
        val after = ProposedSetlist.make(review.state.value, hasSetlist = true)
        assertNull("the block is gone", after.proposal)
        assertEquals("and the result stays where the admin is looking", ProposedSetlist.Notice("Setlist publicado.", warns = false), after.notice)
        assertFalse(after.isEmpty)
    }

    @Test fun aProposalThatChangedUnderTheSheetIsNotSentAndTheNewOneIsDrawn() = runBlocking {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four))
        val sheet = review.openApproval()!!
        val shorter = adminProposal(rev = "r2", songs = four.drop(1))
        r.lists.add(AdminRead.Loaded(listOf(shorter)))
        r.store.load()
        assertTrue(review.land())
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        assertTrue("nothing was sent", r.sentDecisions.isEmpty())
        val block = ProposedSetlist.make(review.state.value, hasSetlist = false)
        assertEquals(ProposedSetlist.Notice("La propuesta cambió. Revísala de nuevo.", warns = true), block.notice)
        assertEquals("the new songs are already there", listOf("Dos", "Tres", "Cuatro"), block.rows.map { it.title })
        assertTrue("and can be approved, from a sheet opened on them", block.mainEnabled)
        assertEquals(DecisionSheet(ProposalAction.Approve, "r2"), review.openApproval())
        assertNull("the tap on what is drawn now clears the line", ProposedSetlist.make(review.state.value, hasSetlist = false).notice)
    }

    @Test fun aReadThatChangesTheProposalOnTheCardSaysSo() = runBlocking {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", songs = four.reversed()))))
        r.store.load()
        assertTrue(review.land())
        val block = ProposedSetlist.make(review.state.value, hasSetlist = false)
        assertEquals(ProposedSetlist.Notice(AdminProposalCopy.MOVED, warns = true), block.notice)
        assertEquals(listOf("Cuatro", "Tres", "Dos", "Uno"), block.rows.map { it.title })
        assertEquals(ProposedSetlist.Main.Approve, block.main)
        assertTrue(block.mainEnabled)
        // The decision carries the revision of what is drawn, never the one from before the read.
        val sheet = review.openApproval()!!
        r.decisions.add(ProposalDecisionOutcome.Done(ProposalDecisionResponse(status = "approved")))
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r3", status = "approved", songs = four.reversed()))))
        review.decide(sheet, "")
        assertEquals("r2", r.sentDecisions.single().second.rev)
    }

    @Test fun aConflictOffersToReloadAndAFailureKeepsTheSheet() = runBlocking {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four))
        val sheet = review.openApproval()!!
        r.decisions.add(ProposalDecisionOutcome.Failed)
        assertEquals("the same words as on the proposal's page", DecisionNext.Stay(AdminProposalCopy.FAILED), review.decide(sheet, ""))
        assertNull(ProposedSetlist.make(review.state.value, hasSetlist = false).notice)
        r.decisions.add(ProposalDecisionOutcome.Conflict)
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        val locked = ProposedSetlist.make(review.state.value, hasSetlist = false)
        assertEquals(ProposedSetlist.Notice(AdminProposalCopy.LOCK_CONFLICT_BODY, warns = true), locked.notice)
        assertEquals(ProposedSetlist.Main.Reload, locked.main)
        assertEquals("Recargar", locked.mainLabel)
        assertTrue(locked.mainEnabled)
        r.lists.add(AdminRead.Loaded(listOf(adminProposal(rev = "r2", songs = four.drop(2)))))
        review.reload()
        val reloaded = ProposedSetlist.make(review.state.value, hasSetlist = false)
        assertEquals(ProposedSetlist.Main.Approve, reloaded.main)
        assertEquals(AdminProposalCopy.MOVED, reloaded.notice?.text)
        assertEquals(listOf("Tres", "Cuatro"), reloaded.rows.map { it.title })
    }

    @Test fun someoneWhoMayNoLongerReviewIsToldOnTheCard() = runBlocking {
        val r = Rig()
        val review = r.reviewOf(adminProposal(songs = four))
        val sheet = review.openApproval()!!
        r.decisions.add(ProposalDecisionOutcome.Forbidden)
        assertEquals(DecisionNext.Close, review.decide(sheet, ""))
        assertEquals(ProposedSetlist.Notice(AdminProposalCopy.NO_LONGER_ADMIN, warns = true), ProposedSetlist.make(review.state.value, hasSetlist = false).notice)
    }

    @Test fun eachDayOfTheWeekendHasItsOwnProposalAndItsOwnLine() = runBlocking {
        val r = Rig()
        val saturday = adminProposal(id = "p.sat", songs = four.take(2), serviceId = "sat-5")
        val sunday = adminProposal(id = "p.sun", songs = four, serviceId = "sun-6")
        val onSunday = r.reviewOf(saturday, sunday, id = "p.sun")
        assertEquals("p.sat", r.store.state.value.pendingProposal("sat-5")?.id)
        assertEquals("p.sun", r.store.state.value.pendingProposal("sun-6")?.id)
        val onSaturday = AdminProposalReview("p.sat", r.store).also { it.open() }
        val sheet = onSunday.openApproval()!!
        r.decisions.add(ProposalDecisionOutcome.Forbidden)
        onSunday.decide(sheet, "")
        onSaturday.land()
        val other = ProposedSetlist.make(onSaturday.state.value, hasSetlist = false)
        assertNull("the other tab carries nothing of this one", other.notice)
        assertEquals(listOf("Uno", "Dos"), other.rows.map { it.title })
        assertEquals("p.sat", other.proposal?.id)
    }
}

/** The doors, through the real client and a scripted network. */
class AdminProposalDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theListAndAMonthOfHistory() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/admin/proposals", ScriptedTransport.Reply(200, """{"proposals":[]}"""))
        transport.enqueue("/api/app/v1/admin/proposals", ScriptedTransport.Reply(200, """{"proposals":[]}"""))
        val client = api(transport)
        assertTrue(client.adminProposals().proposals.isEmpty())
        client.approvedHistory("2026-11")
        val requests = transport.requests("/api/app/v1/admin/proposals")
        assertTrue(requests[1].url.endsWith("/api/app/v1/admin/proposals?month=2026-11"))
    }

    @Test fun aDecisionIsOnePatchAndALostAnswerIsFailed() = runBlocking {
        val transport = ScriptedTransport()
        val path = "/api/app/v1/admin/proposals/setlistProposal.a"
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"status":"approved","idempotent":false}"""))
        val client = api(transport)
        val outcome = client.decideProposal("setlistProposal.a", ProposalDecisionBody(ProposalAction.Approve, "r1", ""))
        assertEquals(ProposalDecisionOutcome.Done(ProposalDecisionResponse("approved", false, null)), outcome)
        val request = transport.requests(path).single()
        assertEquals("PATCH", request.method)
        assertEquals(
            BackstageJson.parseToJsonElement("""{"action":"approve","rev":"r1","adminNotes":""}"""),
            BackstageJson.parseToJsonElement(request.bodyText!!),
        )
        assertEquals(ProposalDecisionOutcome.Failed, client.decideProposal("setlistProposal.a", ProposalDecisionBody(ProposalAction.Approve, "r1", "")))
        assertEquals("never resent by itself", 2, transport.requests(path).size)
    }

    @Test fun anAdminMessageGoesToTheAdminDoor() = runBlocking {
        val transport = ScriptedTransport()
        val path = "/api/app/v1/admin/proposal-messages/setlistProposal.a"
        transport.enqueue(path, ScriptedTransport.Reply(400, """{"error":"invalid_request","details":{"issues":["thread_closed"]}}"""))
        val client = api(transport)
        assertEquals(ProposalMessageOutcome.Closed, client.postAdminProposalMessage("setlistProposal.a", "Hola"))
        val request = transport.requests(path).single()
        assertEquals("POST", request.method)
        assertEquals("""{"body":"Hola"}""", request.bodyText)
        assertEquals(ProposalMessageOutcome.Failed, client.postAdminProposalMessage("setlistProposal.a", "Hola"))
    }

    @Test fun aForbiddenListThrowsForbidden() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/admin/proposals", ScriptedTransport.Reply(403, """{"error":"forbidden"}"""))
        val thrown = runCatching { api(transport).adminProposals() }.exceptionOrNull()
        assertTrue(thrown is ApiException.Forbidden)
        assertTrue(AdminRead.failure<Unit>(thrown as Exception) { false } == AdminRead.Forbidden)
    }
}
