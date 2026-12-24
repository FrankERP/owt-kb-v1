package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// A-M2 («Editar la propuesta»), the iPhone's ProposalEditTests.swift case for case: the sheet on a proposal's service
// (the bodies of native/contract/proposal-edit-bodies.json, the save's outcome by code AND detail, the version that
// ends), and the plan's side (the edited version, «Sin cubrir» from the solve's baseline, the unsettled save, the
// waivers on every create call); plus the sheet's controller on a proposal and the doors.

internal object ProposalEditJson {
    val contract: JsonObject by lazy { contract("proposal-edit-bodies.json") }

    fun door(key: String): ByteArray = contract[key]!!.toString().encodeToByteArray()

    val target = TeamEditTarget.Proposal("0123456789abcdefghjkmnpqrs", "d8nov03")

    fun edit(o: JsonObject): TeamEdit {
        fun str(obj: JsonObject, key: String) = obj[key]?.jsonPrimitive?.contentOrNull
        val force = o["force"]?.jsonPrimitive?.booleanOrNull == true
        return when (str(o, "op")) {
            "place" -> TeamEdit.Place(str(o, "row")!!, str(o, "member")!!, force)
            "clear" -> TeamEdit.Clear(str(o, "row")!!, str(o, "member")!!)
            else -> {
                val a = o["a"]!!.jsonObject
                val b = o["b"]!!.jsonObject
                TeamEdit.Exchange(TeamSeatRef(str(a, "row")!!, str(a, "member")!!), TeamSeatRef(str(b, "row")!!, str(b, "member")!!), force)
            }
        }
    }

    /** The sheet with the fixture's forced check landed on it. */
    fun landedSheet(): TeamEditState {
        val state = TeamEditState(target)
        val ticket = state.begin(listOf(TeamEdit.Place("lead", "tokA", true)))!!
        assertNull(state.land(ticket, TeamCheckOutcome.from(200, door("checkAnswer"))))
        return state
    }
}

class ProposalEditTest {
    private val target get() = ProposalEditJson.target

    private fun json(text: String) = BackstageJson.parseToJsonElement(text)

    // MARK: The sheet's wire

    @Test fun everyCheckBodyIsTheContractsKeyForKey() {
        val f = ProposalEditJson.contract
        val bodies = f["checkBodies"]!!.jsonArray
        val target = TeamEditTarget.Proposal(f["proposal"]!!.jsonPrimitive.content, f["service"]!!.jsonPrimitive.content)
        assertTrue(bodies.isNotEmpty())
        for (item in bodies) {
            val o = item.jsonObject
            val edits = o["edits"]!!.jsonArray.map { ProposalEditJson.edit(it.jsonObject) }
            val seatRow = o["seatRow"]?.jsonPrimitive?.contentOrNull
            assertEquals(o["name"]!!.jsonPrimitive.content, o["body"], json(TeamEditBodies.check(target, edits, seatRow)))
        }
        // A saved service's bodies are A-W4's, unchanged.
        assertEquals(json("{\"month\":\"2099-01\",\"edits\":[]}"), json(TeamEditBodies.check(TeamEditTarget.Service("2099-01", "sun-8"), emptyList())))
    }

    @Test fun theCheckAnswerLandsAndItsChangesBecomeTheSaveBody() {
        val state = ProposalEditJson.landedSheet()
        val service = state.board!!
        assertEquals("d8nov03", service.service)
        assertEquals(listOf("lead", "bgv", "coro", "instrumento:Keys", "foh:Console"), service.seats.map { it.row })
        assertEquals(listOf("domingo 8 nov · Lead: entra Anel"), state.confirmationLines)
        assertTrue(state.canSave)
        // A2: a save that confirms findings lists them, then says nobody is told.
        assertEquals(ProposalEditCopy.CONFIRM_TITLE, state.confirmationTitle)
        assertEquals("only what the save confirms (A11)", listOf("domingo 8 nov · Lead: Regla: excluido de Sun.Lead"), state.confirmedSentences)
        assertTrue(state.confirmationMessage.contains(ProposalEditCopy.FORCED_HEADER))
        assertTrue(state.confirmationMessage.contains("Regla: excluido de Sun.Lead"))
        assertTrue(state.confirmationMessage.endsWith(ProposalEditCopy.NOBODY_NOTIFIED))
        val body = state.beginSave()!!
        assertEquals(ProposalEditJson.contract["saveBody"], json(body))
    }

    @Test fun aFreshSheetHasNothingToSave() {
        val opening = JsonObject(ProposalEditJson.contract["checkAnswer"]!!.jsonObject + ("changes" to JsonArray(emptyList())))
        val state = TeamEditState(target)
        val ticket = state.begin(emptyList())!!
        state.land(ticket, TeamCheckOutcome.from(200, opening.toString().encodeToByteArray()))
        assertNotNull(state.board)
        assertFalse("no change spends no revision (D4)", state.canSave)
    }

    @Test fun theSaveAnswerAndEveryRefusalHaveTheirOutcome() {
        val saved = (MonthProposalSaveOutcome.from(200, ProposalEditJson.door("saveAnswer")) as MonthProposalSaveOutcome.Saved).answer
        assertEquals("1123456789abcdefghjkmnpqrs", saved.proposal)
        assertEquals(2, saved.revision)
        assertEquals(listOf("s7nov02", "d8nov03"), saved.services.map { it.draftId })
        assertEquals(listOf(SeatPerson("Keys", "Carla")), saved.services[1].instruments)
        assertEquals(listOf(MonthWaiver("domingo 8 nov · Lead", listOf("Anel"), "Regla: excluido de Sun.Lead")), saved.waivers)

        val rows = ProposalEditJson.contract["saveRefusals"]!!.jsonArray
        assertTrue(rows.isNotEmpty())
        for (row in rows) {
            val o = row.jsonObject
            val outcome = MonthProposalSaveOutcome.from(200, o["door"]!!.toString().encodeToByteArray())
            val tag = when (outcome) {
                is MonthProposalSaveOutcome.Saved -> "saved"
                MonthProposalSaveOutcome.Unknown -> "unknown"
                MonthProposalSaveOutcome.Retry -> "retry"
                is MonthProposalSaveOutcome.Gone -> "gone"
                MonthProposalSaveOutcome.Recheck -> "recheck"
                is MonthProposalSaveOutcome.Refused -> "refused"
                MonthProposalSaveOutcome.Forbidden -> "forbidden"
            }
            assertEquals("${o["door"]}", o["phone"]!!.jsonPrimitive.content, tag)
        }
        assertEquals(MonthProposalSaveOutcome.Unknown, MonthProposalSaveOutcome.from(200, "{".encodeToByteArray()))
        assertEquals(MonthProposalSaveOutcome.Unknown, MonthProposalSaveOutcome.from(502, ByteArray(0)))
        assertEquals(MonthProposalSaveOutcome.Forbidden, MonthProposalSaveOutcome.from(403, ByteArray(0)))
        assertEquals(MonthProposalSaveOutcome.Refused(ProposalEditCopy.FAILED), MonthProposalSaveOutcome.from(400, ByteArray(0)))
    }

    @Test fun theWordsForEveryCode() {
        assertEquals(ProposalEditCopy.SUPERSEDED, ProposalEditCopy.gone("stale_revision", "superseded"))
        assertEquals(ProposalEditCopy.STARTED_APPLYING, ProposalEditCopy.gone("stale_revision", "started_applying"))
        assertEquals(ProposalEditCopy.CHANGED_SINCE, ProposalEditCopy.gone("stale_revision", "target_lost"))
        assertEquals(ProposalEditCopy.CHANGED_SINCE, ProposalEditCopy.gone("stale_revision", "rules_changed"))
        assertEquals(ProposalEditCopy.EXPIRED, ProposalEditCopy.gone("not_found", "proposal"))
        assertEquals(ProposalEditCopy.REVISION_LIMIT, ProposalEditCopy.gone("invalid_request", "revision_limit"))
        // A1: the detail decides, never the code alone.
        assertNull(ProposalEditCopy.gone("invalid_request", "needs_confirmation"))
        assertNull(ProposalEditCopy.gone("integrity_conflict", "sources"))
        assertEquals(MonthProposalSaveOutcome.Refused(ProposalEditCopy.FAILED), MonthProposalSaveOutcome.fromRefusal("integrity_conflict", "engine_not_v3"))
        assertEquals(MonthProposalSaveOutcome.Retry, MonthProposalSaveOutcome.fromRefusal("integrity_conflict", "sources"))

        assertNull(ProposalEditCopy.remaining(26))
        assertEquals("Te quedan 3 cambios en esta propuesta.", ProposalEditCopy.remaining(27))
        assertEquals("Te queda 1 cambio en esta propuesta.", ProposalEditCopy.remaining(29))
        assertEquals("Ya no quedan cambios en esta propuesta.", ProposalEditCopy.remaining(30))
    }

    // MARK: The sheet's rules (D6)

    @Test fun aCheckThatEndsTheVersionClosesTheSheet() {
        val rows = ProposalEditJson.contract["checkRefusals"]!!.jsonArray
        assertTrue(rows.isNotEmpty())
        for (row in rows) {
            val o = row.jsonObject
            val state = ProposalEditJson.landedSheet()
            val ticket = state.begin(emptyList())!!
            state.land(ticket, TeamCheckOutcome.from(200, o["door"]!!.toString().encodeToByteArray()))
            val ended = o["phone"]!!.jsonPrimitive.content == "ended"
            assertEquals("${o["door"]}", ended, state.ended != null)
            if (ended) assertFalse(state.canEdit)
        }
        // The same answer on a saved service keeps A-W4's line in the sheet.
        val service = TeamEditState("sun-8", "2099-01")
        val ticket = service.begin(emptyList())!!
        service.land(ticket, TeamCheckOutcome.from(200, "{\"refused\":true,\"code\":\"stale_revision\",\"detail\":\"superseded\"}".encodeToByteArray()))
        assertNull(service.ended)
    }

    @Test fun aCandidateCheckThatEndsTheVersionClosesThePicker() {
        val state = ProposalEditJson.landedSheet()
        val number = state.beginSeat("bgv")
        val answer = state.landSeat(number, TeamCheckOutcome.from(200, "{\"refused\":true,\"code\":\"not_found\",\"detail\":\"proposal\"}".encodeToByteArray()))
        assertEquals(TeamEditState.SeatAnswer.Closed, answer)
        assertEquals(ProposalEditCopy.EXPIRED, state.ended)
    }

    @Test fun anUnknownSaveKeepsItsBodyAndCannotBeDiscarded() {
        val state = ProposalEditJson.landedSheet()
        val body = state.beginSave()!!
        state.settleProposal(MonthProposalSaveOutcome.Unknown)
        assertEquals(body, state.pending)
        assertEquals(TeamEditState.SaveResult.Unknown, state.saveResult)
        state.discardPending()
        assertEquals("only «Generar de nuevo» / «Cambiar fechas» drop it", body, state.pending)
        assertEquals("«Guardar de nuevo» sends the SAME body", body, state.resendSave())
        state.settleProposal(MonthProposalSaveOutcome.Retry)
        assertEquals(body, state.pending)
        assertEquals(body, state.resendSave())
        state.settleProposal(MonthProposalSaveOutcome.Gone(ProposalEditCopy.SUPERSEDED))
        assertNull(state.pending)
        assertEquals(ProposalEditCopy.SUPERSEDED, state.ended)
    }

    @Test fun aSavedOrRefusedSaveSettles() {
        val saved = ProposalEditJson.landedSheet()
        assertNotNull(saved.beginSave())
        val answer = MonthProposalSaveOutcome.from(200, ProposalEditJson.door("saveAnswer")) as MonthProposalSaveOutcome.Saved
        saved.settleProposal(answer)
        assertNull(saved.pending)
        assertEquals(TeamEditState.SaveResult.Done(false), saved.saveResult)

        val recheck = ProposalEditJson.landedSheet()
        assertNotNull(recheck.beginSave())
        recheck.settleProposal(MonthProposalSaveOutcome.Recheck)
        assertNull(recheck.pending)
        assertEquals("«Revisar de nuevo» checks the same edits again", TeamEditState.SaveResult.Refused(ProposalEditCopy.RECHECK), recheck.saveResult)
        assertEquals(listOf<TeamEdit>(TeamEdit.Place("lead", "tokA", true)), recheck.edits)
    }

    // MARK: The plan (D6)

    private fun planned(): MonthPlanState = MonthPlanJson.planned("2098-12")

    /** The solve's «Domingo 4 de enero» (d4ene01) with another team. */
    private fun sunday(lead: List<String> = listOf("Anel"), bgv: List<String> = listOf("Beto"), coro: List<String> = emptyList(), bass: List<String> = listOf("Carla")) =
        PlannedService(
            "Domingo 4 de enero", "2099-01-04", "sunday_role", true, lead, bgv, coro,
            bass.map { SeatPerson("Bajo", it) }, listOf(SeatPerson("Consola", "Dani")), "d4ene01",
        )

    private val saturday = PlannedService(
        "Sábado 10 de enero", "2099-01-10", "saturday_role", false, listOf("Anel"), listOf("Beto"), emptyList(),
        listOf(SeatPerson("Bajo", "Carla")), listOf(SeatPerson("Consola", "Dani")), "s10ene2",
    )

    private val waiver = MonthWaiver("domingo 4 ene · Lead", listOf("Anel"), "Regla: excluido de Sun.Lead")

    private fun edited(handle: String, sunday: PlannedService, revision: Int = 2, checked: Boolean = true, waivers: List<MonthWaiver>? = null) =
        // The save's order is the board's; the phone puts it back in the solve's (A10).
        ProposalEdited(handle, revision, null, checked, listOf(saturday, sunday), waivers ?: listOf(waiver))

    @Test fun theSolveNamesEachServiceForTheEditor() {
        val state = planned()
        assertEquals(listOf("d4ene01", "s10ene2"), state.plan?.services?.map { it.draftId })
        assertTrue(state.canEdit(state.services[0]))
        assertFalse("a service that will not be created is not edited", state.canEdit(state.services[1]))
        assertFalse("an older server's answer offers no «Editar»", state.canEdit(state.services[0].copy(draftId = null)))
    }

    @Test fun aSavedVersionReplacesTheCardsAndTheHandle() {
        val state = planned()
        val handle = state.currentHandle!!
        assertNull(state.pending)
        assertTrue(state.proposalEdited(edited("child-1", sunday(lead = listOf("Eva"))), handle))
        assertEquals("child-1", state.currentHandle)
        assertEquals("the solve's order (A10)", listOf("d4ene01", "s10ene2"), state.services.map { it.draftId })
        assertEquals(listOf("Eva"), state.services[0].lead)
        assertEquals(listOf(waiver), state.waivers)
        assertNull("a save never starts a create", state.pending)
        assertTrue(state.createConfirmation.contains(ProposalEditCopy.CREATE_FORCED))
        assertTrue(state.createConfirmation.contains(waiver.line))
        // The solve's panels stay; the cards are the new version's.
        assertEquals(listOf("Anel"), state.plan?.services?.get(0)?.lead)
        assertEquals(ProposalEditCopy.BEFORE_EDITS, MonthPlanScreen.before(state))

        // A late answer for the version before is dropped.
        assertFalse(state.proposalEdited(edited("child-0", sunday(lead = listOf("Toño"))), handle))
        assertEquals("child-1", state.currentHandle)
        // A new solve drops the edited version.
        val again = state.regenerate()!!
        state.solveLanded(MonthPlanJson.solved("solveStored"), again.ticket)
        assertNull(state.edited)
        assertEquals(handle, state.currentHandle)
    }

    @Test fun openSeatsComeFromTheSolvesBaseline() {
        val state = planned()
        val handle = state.currentHandle!!
        assertEquals(listOf("Coro"), state.unfilled(state.services[0]))

        // Filling the open seat closes it.
        state.proposalEdited(edited("c1", sunday(coro = listOf("Eva"))), handle)
        assertEquals(emptyList<String>(), state.unfilled(state.services[0]))
        // Emptying a seat opens it; the solver's own stays.
        state.proposalEdited(edited("c2", sunday(bass = emptyList())), "c1")
        assertEquals(listOf("Coro", "Bajo"), state.unfilled(state.services[0]))
        // A second Bajo, then back: the solve's list again, never a phantom seat.
        state.proposalEdited(edited("c3", sunday(bass = listOf("Carla", "Fito"))), "c2")
        assertEquals(listOf("Coro"), state.unfilled(state.services[0]))
        state.proposalEdited(edited("c4", sunday()), "c3")
        assertEquals("no net change: the solve's", listOf("Coro"), state.unfilled(state.services[0]))
        // A swap between rows moves nothing open.
        state.proposalEdited(edited("c5", sunday(lead = listOf("Beto"), bgv = listOf("Anel"))), "c4")
        assertEquals(listOf("Coro"), state.unfilled(state.services[0]))
    }

    @Test fun anUnsettledSaveBlocksCreateAndHidesEdit() {
        val state = planned()
        val handle = state.currentHandle!!
        val body = "{\"proposal\":\"x\"}"
        state.keepUnsettled(handle, "d4ene01", body)
        assertFalse(state.canEditProposal)
        assertFalse(state.canEdit(state.services[0]))
        assertNull("never «Crear» over a save that may have landed", state.beginCreate())

        // «Confirmar cambio» sends the same body; an unknown answer keeps it.
        val sent = state.beginConfirmEdit()!!
        assertEquals(body, sent.body)
        assertNull("one at a time", state.beginConfirmEdit())
        assertNull("nothing new while it is on its way", state.regenerate())
        state.confirmEditLanded(MonthProposalSaveOutcome.Unknown, sent)
        assertEquals(sent, state.unsettledEdit)

        // It landed: the version replaces the cards and «Crear» is back.
        val again = state.beginConfirmEdit()!!
        state.confirmEditLanded(MonthProposalSaveOutcome.Saved(edited("child-1", sunday(lead = listOf("Eva")))), again)
        assertNull(state.unsettledEdit)
        assertEquals("child-1", state.currentHandle)
        assertTrue(state.canEditProposal)
        assertEquals("child-1", state.beginCreate())
        assertFalse("no «Editar» once a create started", state.canEditProposal)
    }

    @Test fun aVersionThatEndedOffersOnlyANewSolve() {
        val state = planned()
        val handle = state.currentHandle!!
        state.keepUnsettled(handle, "d4ene01", "{}")
        val sent = state.beginConfirmEdit()!!
        state.confirmEditLanded(MonthProposalSaveOutcome.Gone(ProposalEditCopy.SUPERSEDED), sent)
        assertNull(state.unsettledEdit)
        assertEquals(ProposalEditCopy.SUPERSEDED, state.ended)
        assertNull(state.beginCreate())
        assertFalse(state.canEditProposal)

        // A refused «Confirmar cambio» ends it too: the first attempt may have landed (A11).
        val refused = planned()
        refused.keepUnsettled(handle, "d4ene01", "{}")
        val tried = refused.beginConfirmEdit()!!
        refused.confirmEditLanded(MonthProposalSaveOutcome.Refused(ProposalEditCopy.FAILED), tried)
        assertEquals(ProposalEditCopy.UNSETTLED_REFUSED, refused.ended)
        assertNull(refused.beginCreate())

        // The sheet's own end (a check refused as superseded) does the same.
        val other = planned()
        other.editEnded(ProposalEditCopy.STARTED_APPLYING, handle)
        assertEquals(ProposalEditCopy.STARTED_APPLYING, other.ended)
        assertNull(other.beginCreate())
        // «Cambiar fechas» is a way out.
        other.backToForm()
        assertNull(other.ended)
    }

    @Test fun aNewSolveIsTheWayOutOfAnUnsettledSave() {
        val state = planned()
        val handle = state.currentHandle!!
        state.keepUnsettled(handle, "d4ene01", "{}")
        val again = state.regenerate()!!
        assertNotNull("A7: kept until a new plan lands", state.unsettledEdit)
        state.solveLanded(MonthSolveOutcome.Failed, again.ticket)
        assertNull("A8: a failed solve with no create leaves no plan", state.plan)
        assertNull(state.unsettledEdit)
    }

    @Test fun theWaiversGoOnEveryApplyCall() {
        val state = planned()
        val handle = state.currentHandle!!
        state.proposalEdited(edited("child-1", sunday()), handle)
        assertEquals("child-1", state.beginCreate())
        assertEquals(listOf(waiver), state.create?.waivers)
        val progress = MonthPlanJson.applied("applyInProgress")
        assertEquals("the automatic continue", "child-1", state.createLanded(progress))
        assertEquals(listOf(waiver), state.create?.waivers)
        state.createLanded(progress)
        state.createLanded(progress)
        assertEquals("«Continuar»", "child-1", state.continueCreate())
        assertEquals(listOf(waiver), state.create?.waivers)

        // The body carries them; a version with none sends A-M1's body (A5).
        val with = waiversOf(MonthApplyBody("child-1", listOf(waiver)).encoded())
        assertEquals(waiver.rule, with?.first()?.jsonObject?.get("rule")?.jsonPrimitive?.content)
        assertEquals(listOf("proposal"), MonthApplyBody("p", emptyList()).json().keys.sorted())
        val plain = planned()
        plain.beginCreate()
        assertEquals(emptyList<MonthWaiver>(), plain.create?.waivers)
    }

    @Test fun expectedWaiversAreConfirmedThenResent() {
        val refusal = MonthPlanJson.applied("applyWaivers")
        val renamed = (refusal as MonthApplyOutcome.Refused).refusal.expectedWaivers!!
        assertEquals(listOf(waiver), renamed)

        // On the first call.
        val state = planned()
        val handle = state.currentHandle!!
        state.proposalEdited(edited("child-1", sunday(), waivers = listOf(MonthWaiver("domingo 4 ene · Lead", listOf("Anita"), waiver.rule))), handle)
        assertNotNull(state.beginCreate())
        assertNull(state.createLanded(refusal))
        assertEquals(MonthPlanState.CreateEnd.WaiversChanged(renamed), state.create?.end)
        assertEquals("the create is kept, never `Regenerate`", "child-1", state.pending)
        assertEquals(ProposalEditCopy.WAIVERS_CHANGED + "\n" + waiver.line, MonthPlanScreen.waiversMessage(state))
        assertEquals(MonthPlanScreen.Bar.WaiversChanged, MonthPlanScreen.bar(state))
        assertEquals("child-1", state.acceptWaivers())
        assertEquals(renamed, state.create?.waivers)
        assertNull("once", state.acceptWaivers())

        // Mid-create: the rows so far stay.
        val progress = MonthPlanJson.applied("applyInProgress")
        assertEquals("child-1", state.createLanded(progress))
        assertNull(state.createLanded(refusal))
        assertEquals(MonthPlanState.CreateEnd.WaiversChanged(renamed), state.create?.end)
        assertFalse(state.create?.rows.isNullOrEmpty())
        assertEquals("child-1", state.acceptWaivers())

        // An apply refused as superseded: the version changed elsewhere.
        val other = planned()
        assertNotNull(other.beginCreate())
        other.createLanded(MonthApplyOutcome.Refused(MonthRefusal("stale_revision", "superseded", next = "solve_month")))
        assertEquals(MonthPlanState.CreateEnd.Regenerate(MonthPlanCopy.SUPERSEDED), other.create?.end)
    }

    // MARK: The sheet's controller on a proposal

    private class Rig {
        val checks = mutableListOf<String>()
        val replies = ArrayDeque<TeamCheckOutcome>()
        val saves = mutableListOf<Pair<String, String>>()
        val saveReplies = ArrayDeque<MonthProposalSaveOutcome>()
        val ended = mutableListOf<Pair<String, String>>()
        val kept = mutableListOf<Triple<String, String, String>>()
        var savedCalled = false
        val planned = PlannedService("domingo 8 nov", "2099-11-08", "sunday_role", true, draftId = "d8nov03")
        val controller = TeamEditController(
            ProposalEditJson.target, planned, mapOf("Anel" to "https://a"),
            TeamEditController.Calls(
                check = { _, body -> checks.add(body); replies.removeFirstOrNull() ?: TeamCheckOutcome.Failed },
                save = { _, _ -> error("a proposal never uses the saved service's door") },
                saved = { savedCalled = true },
                saveProposal = { handle, body -> saves.add(handle to body); saveReplies.removeFirstOrNull() ?: MonthProposalSaveOutcome.Unknown },
                ended = { line, handle -> ended.add(line to handle) },
                keepUnsettled = { handle, service, body -> kept.add(Triple(handle, service, body)) },
            ),
        )
        val s get() = controller.state.value
    }

    @Test fun theSheetChecksAndSavesAtTheProposalsDoors() = runBlocking {
        val r = Rig()
        assertEquals("domingo 8 nov", r.s.context.title)
        assertEquals(ServiceKind.Sunday, r.s.context.tone)
        r.replies.add(TeamCheckOutcome.from(200, ProposalEditJson.door("checkAnswer")))
        r.controller.open()
        assertEquals(json("{\"proposal\":\"0123456789abcdefghjkmnpqrs\",\"service\":\"d8nov03\",\"edits\":[]}"), json(r.checks[0]))
        assertTrue(r.s.edit.canSave)
        // A save whose answer is lost: the sheet keeps it, cannot be swiped away, and offers no «Descartar».
        r.controller.save()
        assertEquals("0123456789abcdefghjkmnpqrs", r.saves.single().first)
        assertEquals(ProposalEditJson.contract["saveBody"], json(r.saves.single().second))
        assertFalse(r.s.dismissible)
        assertFalse(r.s.canDiscard)
        r.controller.dismissed()
        assertEquals(Triple("0123456789abcdefghjkmnpqrs", "d8nov03", r.saves.single().second), r.kept.single())
        // «Guardar de nuevo» lands it: the sheet closes, and nothing reads the services lists.
        r.saveReplies.add(MonthProposalSaveOutcome.from(200, ProposalEditJson.door("saveAnswer")))
        r.controller.resend()
        assertEquals("the SAME body", r.saves[0].second, r.saves[1].second)
        assertEquals(1, r.s.closed)
        assertFalse(r.savedCalled)
    }

    @Test fun aVersionThatIsOverClosesTheSheetAndTellsThePlanOnce() = runBlocking {
        val r = Rig()
        r.replies.add(TeamCheckOutcome.from(200, "{\"refused\":true,\"code\":\"stale_revision\",\"detail\":\"superseded\"}".encodeToByteArray()))
        r.controller.open()
        assertEquals(ProposalEditCopy.SUPERSEDED, r.s.ended)
        assertEquals(listOf(ProposalEditCopy.SUPERSEDED to "0123456789abcdefghjkmnpqrs"), r.ended)
        assertEquals(1, r.s.closed)
        r.controller.open()
        assertEquals("told once", 1, r.ended.size)
    }

    @Test fun theLiveProposalCallsReachThePlan() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin/month-plans/edits"
        transport.enqueue("$base/check", ScriptedTransport.Reply(200, ProposalEditJson.contract["checkAnswer"].toString()))
        transport.enqueue("$base/save", ScriptedTransport.Reply(200, ProposalEditJson.contract["saveAnswer"].toString()))
        val client = adminApi(transport)
        val body = TeamEditBodies.check(target, emptyList())
        assertTrue(client.proposalEditCheck(body) is TeamCheckOutcome.Answer)
        assertEquals(body, transport.requests("$base/check").single().bodyText)
        assertEquals(75_000L, transport.requests("$base/check").single().timeoutMillis)
        assertTrue(client.proposalEditSave("{}") is MonthProposalSaveOutcome.Saved)
        assertEquals(75_000L, transport.requests("$base/save").single().timeoutMillis)
        assertEquals("a lost check writes nothing", TeamCheckOutcome.Failed, client.proposalEditCheck(body))
        assertEquals("a lost save may have landed", MonthProposalSaveOutcome.Unknown, client.proposalEditSave("{}"))
    }

    @Test fun theWaiverLineReadsAsTheConfirmationShowsIt() {
        assertEquals("domingo 4 ene · Lead: Anel — Regla: excluido de Sun.Lead", waiver.line)
        assertEquals(JsonPrimitive("Anel"), BackstageJson.encodeToJsonElement(MonthWaiver.serializer(), waiver).jsonObject["members"]!!.jsonArray[0])
    }
}
