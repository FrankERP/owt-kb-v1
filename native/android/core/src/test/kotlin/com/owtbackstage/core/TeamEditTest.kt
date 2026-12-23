package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's TeamEditTests.swift case for case (A-W4): the wire (D8, the contract fixture), the phone's words (D10),
// every rule of `TeamEditState` (D6, D8, A7) and the redesigned editor's pure pieces; plus the controller and the doors.

internal object TeamEditJson {
    const val BOARD = """
    [{"service":"sun-8","label":"domingo 11 ene","date":"2099-01-11","type":"sunday_role","editable":true,"seats":[
      {"row":"lead","label":"Lead","target":1,"members":[{"token":"tokC","name":"Carlos","unavailable":false}]},
      {"row":"bgv","label":"BGV","target":2,"members":[{"token":"tokA","name":"Anel","unavailable":true}]}
    ]}]
    """

    const val BOARD_WITHOUT_CARLOS = """
    [{"service":"sun-8","label":"domingo 11 ene","date":"2099-01-11","type":"sunday_role","editable":true,"seats":[
      {"row":"lead","label":"Lead","target":1,"members":[]},
      {"row":"bgv","label":"BGV","target":2,"members":[{"token":"tokA","name":"Anel","unavailable":true}]}
    ]}]
    """

    const val CHANGE = """
    {"service":"sun-8","baseRev":"r1","target":{"_type":"sunday_role","date":"2099-01-11","countsForFairness":true,"leads":["tokC"],"bgvs":["tokA"],"chorus":[],"instruments":[],"foh":[]},"diff":{"removed":[],"added":[{"row":"bgv","member":"tokA"}]},"mac":"m","unit":["sun-8"],"lines":["domingo 11 ene · BGV: entra Anel"]}
    """

    const val CANDIDATES = """
    [{"token":"tokB","name":"Bruno","available":true,"alreadyAssigned":false,"undeclared":false,"blocked":null,"rule":null,"load":1},
     {"token":"tokD","name":"Dani","available":false,"alreadyAssigned":false,"undeclared":false,"blocked":null,"rule":"Anel y Dani no juntos","load":0},
     {"token":"tokC","name":"Carlos","available":true,"alreadyAssigned":true,"undeclared":false,"blocked":"Ya está en Lead","rule":null,"load":3}]
    """

    fun answerJson(changes: Int = 1, extra: String = "", board: String = BOARD): String {
        val list = List(changes) { CHANGE }.joinToString(",")
        return "{\"ok\":true,\"month\":\"2099-01\",\"board\":$board,\"changes\":[$list]${if (extra.isEmpty()) "" else ",$extra"}}"
    }

    fun answer(changes: Int = 1, extra: String = "", board: String = BOARD): TeamCheckOutcome =
        TeamCheckOutcome.from(200, answerJson(changes, extra, board).encodeToByteArray())

    fun candidates(json: String = CANDIDATES): TeamCheckOutcome =
        TeamCheckOutcome.from(200, "{\"ok\":true,\"month\":\"2099-01\",\"board\":$BOARD,\"changes\":[],\"candidates\":$json}".encodeToByteArray())

    fun save(json: String, status: Int = 200): TeamSaveOutcome = TeamSaveOutcome.from(status, json.encodeToByteArray())

    fun fixture(): JsonObject = BackstageJson.parseToJsonElement(File("../../contract/team-edit-bodies.json").readText()).jsonObject
}

class TeamEditTest {
    private val place = TeamEdit.Place("bgv", "tokA", false)
    private val clear = TeamEdit.Clear("lead", "tokC")
    private val swap = TeamEdit.Exchange(TeamSeatRef("lead", "tokC"), TeamSeatRef("bgv", "tokA"), false)

    private fun landed(edits: List<TeamEdit>, outcome: TeamCheckOutcome = TeamEditJson.answer()): TeamEditState {
        val state = TeamEditState("sun-8", "2099-01")
        val ticket = state.begin(edits)!!
        assertNull(state.land(ticket, outcome))
        return state
    }

    private fun members(shown: TeamEditState.Shown?, row: String): List<String> =
        shown?.service?.seats?.firstOrNull { it.row == row }?.members?.map { it.name } ?: listOf("<no row>")

    private fun edit(o: JsonObject): TeamEdit {
        fun str(key: String) = o[key]?.jsonPrimitive?.contentOrNull
        fun seat(key: String) = o[key]!!.jsonObject.let { TeamSeatRef(it["row"]!!.jsonPrimitive.content, it["member"]!!.jsonPrimitive.content) }
        val force = o["force"]?.jsonPrimitive?.booleanOrNull == true
        return when (str("op")) {
            "place" -> TeamEdit.Place(str("row")!!, str("member")!!, force)
            "clear" -> TeamEdit.Clear(str("row")!!, str("member")!!)
            else -> TeamEdit.Exchange(seat("a"), seat("b"), force)
        }
    }

    // MARK: The wire

    @Test fun everyCheckBodyIsTheContractsKeyForKey() {
        val raw = TeamEditJson.fixture()
        val month = raw["month"]!!.jsonPrimitive.content
        val service = raw["service"]!!.jsonPrimitive.content
        val cases = raw["checkBodies"]!!.jsonArray
        assertEquals(3, cases.size)
        for (item in cases.map { it.jsonObject }) {
            val edits = item["edits"]!!.jsonArray.map { edit(it.jsonObject) }
            val body = TeamEditBodies.check(month, service, edits, item["seatRow"]?.jsonPrimitive?.contentOrNull)
            assertEquals(item["name"].toString(), item["body"], BackstageJson.parseToJsonElement(body))
        }
    }

    @Test fun theCheckAnswerDecodesAndItsRawChangesBecomeTheSaveBody() {
        val raw = TeamEditJson.fixture()
        val outcome = TeamCheckOutcome.from(200, raw["checkAnswer"].toString().encodeToByteArray()) as TeamCheckOutcome.Answer
        val answer = outcome.answer
        val service = answer.service!!
        assertEquals("sun-8", service.service)
        assertEquals(listOf("lead", "bgv", "coro"), service.seats.map { it.row })
        assertEquals(listOf(TeamCheckAnswer.Member("tokA", "Anel", true)), service.seats[1].members)
        assertNull(service.seats[2].target)
        assertEquals(listOf("domingo 11 ene · BGV: entra Anel (asignado de todos modos: Anel y Dani no juntos)"), answer.changes?.first()?.lines)
        assertEquals(1, answer.warnings?.size)
        assertEquals(TeamCheckAnswer.MonthCheck(true, listOf("Anel y Dani no juntos (domingo 11 ene)")), answer.monthCheck)

        // The save body is built from the RAW value: the MAC'd target and the waivers as they came.
        val state = TeamEditState("sun-8", "2099-01")
        val ticket = state.begin(listOf(TeamEdit.Place("bgv", "tokA", true)))!!
        state.land(ticket, outcome)
        assertTrue(state.canSave)
        val body = state.beginSave()!!
        assertEquals(raw["saveBody"], BackstageJson.parseToJsonElement(body))

        assertEquals(TeamSaveOutcome.Done(false), TeamSaveOutcome.from(200, raw["saveAnswer"].toString().encodeToByteArray()))
    }

    /** D10's third guard: every code the editor answers has the phone's own words. */
    @Test fun everyRefusalCodeHasThePhonesWords() {
        val raw = TeamEditJson.fixture()
        val codes = (raw["replayCodes"]!!.jsonArray + raw["judgeCodes"]!!.jsonArray).map { it.jsonPrimitive.content }
        assertTrue(codes.isNotEmpty())
        for (code in codes) assertNotNull(code, TeamEditCopy.byCode[code])
        for (line in TeamEditCopy.byCode.values + TeamEditCopy.saveDetail.values) {
            for (word in listOf("check_service_edits", "save_service_edits", "llamada", "conector", "tarjeta", "chat", "/admin")) {
                assertFalse(line, line.lowercase().contains(word))
            }
        }
    }

    @Test fun aHumanRefusalKeepsItsSentenceAndAnyOtherUsesThePhonesWords() {
        assertEquals("Anel y Dani no juntos", TeamEditCopy.refusal(TeamCheckAnswer.Refusal(0, "hard_rule", "Anel y Dani no juntos")))
        assertEquals("Ese lugar no existe en este servicio.", TeamEditCopy.refusal(TeamCheckAnswer.Refusal(0, "unknown_row", "desde el chat…")))
        assertEquals(TeamEditCopy.FALLBACK, TeamEditCopy.refusal(TeamCheckAnswer.Refusal(null, "something_new")))
    }

    @Test fun onlyTodayOrLaterIsOffered() {
        assertTrue(TeamEditState.offered("2099-01-11", "2099-01-11"))
        assertTrue(TeamEditState.offered("2099-01-12", "2099-01-11"))
        assertFalse(TeamEditState.offered("2099-01-10", "2099-01-11"))
        assertFalse(TeamEditState.offered("", "2099-01-11"))
    }

    // MARK: Board checks (D8)

    @Test fun onlyTheNewestBoardCheckLands() {
        val state = TeamEditState("sun-8", "2099-01")
        val first = state.begin(listOf(place))!!
        val second = state.begin(listOf(place, clear))!!
        assertNull(state.land(first, TeamEditJson.answer()))
        assertNull("an older answer is dropped", state.landed)
        assertTrue(state.checking)
        state.land(second, TeamEditJson.answer())
        assertEquals(listOf(place, clear), state.landed?.edits)
        assertFalse(state.checking)
    }

    @Test fun aCandidateAnswerNeverLandsOnTheBoard() {
        val state = landed(listOf(place))
        val number = state.beginSeat()
        val json = """[{"token":"tokZ","name":"Zoe","available":false,"alreadyAssigned":true,"undeclared":false,"blocked":null,"rule":"Zoe no los domingos","load":2,"recent":[]}]"""
        val before = state.landed
        val list = (state.landSeat(number, TeamEditJson.candidates(json)) as TeamEditState.SeatAnswer.Candidates).list
        assertEquals(listOf("Zoe"), list.map { it.name })
        assertEquals("Zoe no los domingos", list.first().rule)
        assertNull(list.first().blocked)
        assertEquals(before, state.landed)
        assertTrue("the board's own answer still stands", state.canSave)
    }

    @Test fun aLateCandidateAnswerIsDroppedAndAFailedOneClosesWithItsLine() {
        val state = landed(listOf(place))
        val number = state.beginSeat()
        state.closeSeat()
        assertNull(state.landSeat(number, TeamEditJson.answer()))
        val again = state.beginSeat()
        assertEquals(TeamEditState.SeatAnswer.Closed, state.landSeat(again, TeamCheckOutcome.Failed))
        assertEquals(TeamEditCopy.CHECK_FAILED, state.notice)
        assertNull("one answer per sheet", state.landSeat(again, TeamCheckOutcome.Failed))
    }

    @Test fun aRefusalWithAnIndexDropsThatEditAndChecksTheRest() {
        val state = TeamEditState("sun-8", "2099-01")
        val ticket = state.begin(listOf(place, clear))!!
        val refused = TeamEditJson.answer(0, "\"refusal\":{\"index\":0,\"code\":\"already_in_cell\"}")
        assertEquals(listOf(clear), state.land(ticket, refused))
        assertEquals("Esa persona ya está en ese lugar.", state.notice)
        assertNull(state.ask)
    }

    @Test fun aHardRuleOnTheLastEditAsksAndAsignarForcesExactlyThatEdit() {
        for (last in listOf(place, swap)) {
            val state = TeamEditState("sun-8", "2099-01")
            val ticket = state.begin(listOf(clear, last))!!
            val refused = TeamEditJson.answer(0, "\"refusal\":{\"index\":1,\"code\":\"hard_rule\",\"sentence\":\"Anel y Dani no juntos\",\"prompt\":{\"rules\":[{\"sentence\":\"Anel y Dani no juntos\"},{\"sentence\":\"Anel máximo 2\"}]}}")
            assertNull(state.land(ticket, refused))
            assertEquals(TeamEditState.ForceAsk("Anel y Dani no juntos", listOf("Anel y Dani no juntos", "Anel máximo 2")), state.ask)
            assertFalse(state.canEdit)
            assertFalse(state.canSave)
            val forcing = state.copy()
            assertEquals(listOf(clear, last.forced), forcing.answerAsk(true))
            assertNull(forcing.ask)
            assertEquals("«Cancelar» drops it", listOf(clear), state.answerAsk(false))
        }
    }

    @Test fun aHardRuleOnAnEarlierEditIsDroppedNotAsked() {
        val state = TeamEditState("sun-8", "2099-01")
        val ticket = state.begin(listOf(place, clear))!!
        val refused = TeamEditJson.answer(0, "\"refusal\":{\"index\":0,\"code\":\"hard_rule\",\"sentence\":\"Anel y Dani no juntos\"}")
        assertEquals(listOf(clear), state.land(ticket, refused))
        assertNull(state.ask)
        assertEquals("Anel y Dani no juntos", state.notice)
    }

    @Test fun anIndexlessRefusalLandsItsBoardAndKeepsDeshacer() {
        val state = landed(listOf(place, clear), TeamEditJson.answer(0, "\"refusal\":{\"code\":\"not_editable\"}"))
        assertNotNull(state.board)
        assertFalse(state.canSave)
        assertEquals(TeamEditCopy.READ_ONLY, state.notice)
        assertEquals(listOf(place), state.undoing)
    }

    @Test fun aBoardlessRefusedCheckKeepsTheLastAnswerAndDropsTheEdit() {
        val state = landed(listOf(place))
        val ticket = state.begin(listOf(place, clear))!!
        val refused = TeamCheckOutcome.from(200, "{\"refused\":true,\"code\":\"integrity_conflict\",\"detail\":\"sources\",\"retry\":true}".encodeToByteArray())
        assertNull(state.land(ticket, refused))
        assertEquals(listOf(place), state.edits)
        assertEquals(listOf(place), state.landed?.edits)
        assertEquals("No se pudo leer el mes. Intenta de nuevo.", state.notice)
        assertTrue(state.canSave)
    }

    @Test fun aFailedCheckRevertsToTheLandedListAndAFailedOpeningOffersARetry() {
        val state = landed(listOf(place))
        val ticket = state.begin(listOf(place, clear))!!
        state.land(ticket, TeamCheckOutcome.Failed)
        assertEquals(listOf(place), state.edits)
        assertEquals(TeamEditCopy.CHECK_FAILED, state.notice)
        assertFalse(state.openFailed)

        val opening = TeamEditState("sun-8", "2099-01")
        opening.land(opening.begin(emptyList())!!, TeamCheckOutcome.Invalid)
        assertTrue(opening.openFailed)
        assertEquals(TeamEditCopy.CHECK_INVALID, opening.notice)
    }

    @Test fun a404MeansGoneAndA403Forbidden() {
        val state = TeamEditState("sun-8", "2099-01")
        state.land(state.begin(emptyList())!!, TeamCheckOutcome.NotFound)
        assertTrue(state.gone)
        assertFalse(state.canEdit)
        val other = TeamEditState("sun-8", "2099-01")
        other.land(other.begin(emptyList())!!, TeamCheckOutcome.Forbidden)
        assertTrue(other.forbidden)
    }

    @Test fun guardarGating() {
        assertTrue(landed(listOf(place)).canSave)
        assertFalse("no change", landed(listOf(place), TeamEditJson.answer(0)).canSave)
        assertFalse("two changes", landed(listOf(place), TeamEditJson.answer(2)).canSave)
        assertFalse("needsCard", landed(listOf(place), TeamEditJson.answer(extra = "\"needsCard\":true")).canSave)
        val moving = landed(listOf(place))
        assertNotNull(moving.begin(listOf(place, clear)))
        assertFalse("a check on its way, for another list", moving.canSave)
        val undone = landed(listOf(place, clear))
        assertNotNull(undone.begin(listOf(place)))
        assertNotEquals(undone.edits, undone.landed?.edits)
        assertFalse(undone.canSave)
    }

    @Test fun theFortyEditCap() {
        val state = TeamEditState("sun-8", "2099-01")
        assertNotNull(state.begin(List(TeamEditState.MAX_EDITS) { clear }))
        assertNull(state.begin(List(TeamEditState.MAX_EDITS + 1) { clear }))
    }

    // MARK: Save (D8's table)

    @Test fun everyRowOfTheSaveTable() {
        val save = TeamEditJson::save
        assertEquals(TeamSaveOutcome.Done(false), save("{\"ok\":true,\"services\":[{\"service\":\"sun-8\",\"status\":\"saved\"}]}", 200))
        assertEquals(TeamSaveOutcome.Done(true), save("{\"ok\":true,\"services\":[{\"service\":\"sun-8\",\"status\":\"already\"}],\"noticesUnconfirmed\":true}", 200))
        assertEquals(TeamSaveOutcome.Changed, save("{\"refused\":true,\"code\":\"stale_revision\",\"detail\":\"changed\",\"services\":[\"sun-8\"]}", 200))
        assertEquals(TeamSaveOutcome.Retry, save("{\"refused\":true,\"code\":\"integrity_conflict\",\"detail\":\"sources\",\"retry\":true}", 200))
        for ((code, detail) in listOf(
            "invalid_request" to "not_the_checked", "invalid_request" to "needs_card", "invalid_request" to "not_editable",
            "invalid_request" to "target", "invalid_request" to "service", "invalid_request" to "unit_incomplete",
            "invalid_request" to "group_too_big", "integrity_conflict" to "engine_not_v3", "integrity_conflict" to "no_secret",
        )) {
            assertEquals(detail, TeamSaveOutcome.Refused(code, detail), save("{\"refused\":true,\"code\":\"$code\",\"detail\":\"$detail\"}", 200))
        }
        assertEquals(TeamSaveOutcome.Refused("forbidden", null), save("{\"refused\":true,\"code\":\"forbidden\"}", 200))
        assertEquals(TeamSaveOutcome.Recheck, save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedRecheck\"}],\"next\":\"check_again\"}", 200))
        assertEquals(TeamSaveOutcome.Recheck, save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedGroup\"}]}", 200))
        assertEquals(TeamSaveOutcome.Invalid, save("{}", 400))
        assertEquals(TeamSaveOutcome.NotFound, save("{}", 404))
        assertEquals(TeamSaveOutcome.Forbidden, save("{}", 403))
        // Unknown: a lost or unreadable answer, the door's «outcome_unknown», or a save left open.
        assertEquals(TeamSaveOutcome.Unknown, save("{\"refused\":true,\"code\":\"outcome_unknown\"}", 200))
        assertEquals(TeamSaveOutcome.Unknown, save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"unknown\"}],\"next\":\"repeat_same_call\"}", 200))
        assertEquals(TeamSaveOutcome.Unknown, save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"pending\"}]}", 200))
        assertEquals(TeamSaveOutcome.Unknown, save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedRepeat\"}]}", 200))
        assertEquals(TeamSaveOutcome.Unknown, save("{}", 503))
        assertEquals(TeamSaveOutcome.Unknown, save("not json", 200))
    }

    @Test fun eachSaveOutcomeSettlesToItsScreen() {
        val cases = listOf(
            Triple(TeamSaveOutcome.Done(true), TeamEditState.SaveResult.Done(true), false),
            Triple(TeamSaveOutcome.Changed, TeamEditState.SaveResult.Changed, false),
            Triple(TeamSaveOutcome.Retry, TeamEditState.SaveResult.Retry, true),
            Triple(TeamSaveOutcome.Refused("invalid_request", "not_the_checked"), TeamEditState.SaveResult.Refused(TeamEditCopy.saveDetail.getValue("not_the_checked")), false),
            Triple(TeamSaveOutcome.Recheck, TeamEditState.SaveResult.Recheck, false),
            Triple(TeamSaveOutcome.Unknown, TeamEditState.SaveResult.Unknown, true),
            Triple(TeamSaveOutcome.Invalid, TeamEditState.SaveResult.Failed(TeamEditCopy.INVALID), false),
            Triple(TeamSaveOutcome.NotFound, TeamEditState.SaveResult.Failed(TeamEditCopy.GONE), false),
            Triple(TeamSaveOutcome.Forbidden, TeamEditState.SaveResult.Forbidden, false),
        )
        for ((outcome, screen, keepsBody) in cases) {
            val state = landed(listOf(place))
            val body = state.beginSave()!!
            assertFalse("no edit while a save is on its way", state.canEdit)
            assertNull("no check while a save is on its way", state.begin(listOf(place, clear)))
            state.settle(outcome)
            assertEquals("$outcome", screen, state.saveResult)
            assertEquals("$outcome", if (keepsBody) body else null, state.pending)
            assertFalse(state.saving)
        }
    }

    @Test fun anUnknownSaveResendsTheSameBodyAndNeverAnother() {
        val state = landed(listOf(place))
        val body = state.beginSave()!!
        state.settle(TeamSaveOutcome.Unknown)
        assertFalse("only «Guardar de nuevo»", state.canSave)
        assertNull(state.beginSave())
        assertEquals(body, state.resendSave())
        assertNull("one at a time", state.resendSave())
        state.settle(TeamSaveOutcome.Done(false))
        assertNull(state.pending)
    }

    @Test fun afterARecheckTheListIsDroppedNeverReplayed() {
        val state = landed(listOf(place))
        assertNotNull(state.beginSave())
        state.settle(TeamSaveOutcome.Recheck)
        state.dropEdits()
        assertEquals(emptyList<TeamEdit>(), state.edits)
        assertNull(state.saveResult)

        val refused = landed(listOf(place))
        assertNotNull(refused.beginSave())
        refused.settle(TeamSaveOutcome.Refused("invalid_request", "not_the_checked"))
        refused.clearSaveResult()
        assertEquals("a refusal checks the same list again", listOf(place), refused.edits)
        assertNotNull(refused.begin(refused.edits))
    }

    // MARK: Review fixes

    @Test fun aFailedReopenNeverShowsTheOldBoardOrItsChangeAgain() {
        val state = landed(listOf(place))
        assertNotNull(state.beginSave())
        state.settle(TeamSaveOutcome.Changed)
        assertFalse("a settled «changed» never saves the stale body", state.canSave)
        state.dropEdits()
        assertNull(state.landed)
        state.land(state.begin(emptyList())!!, TeamCheckOutcome.Failed)
        assertNull(state.board)
        assertTrue(state.openFailed)
        assertEquals(emptyList<TeamEdit>(), state.edits)
        assertFalse(state.canSave)
    }

    @Test fun aRefusedEditIsNotPutBackWhenTheNextCheckFails() {
        val state = TeamEditState("sun-8", "2099-01")
        val ticket = state.begin(listOf(place, clear))!!
        val rest = state.land(ticket, TeamEditJson.answer(0, "\"refusal\":{\"index\":0,\"code\":\"already_in_cell\"}"))!!
        state.land(state.begin(rest)!!, TeamCheckOutcome.Failed)
        assertEquals(listOf(clear), state.edits)
    }

    @Test fun theFortyFirstEditSaysWhy() {
        val state = TeamEditState("sun-8", "2099-01")
        assertNull(state.begin(List(TeamEditState.MAX_EDITS + 1) { clear }))
        assertEquals(TeamEditCopy.byCode["too_many_edits"], state.notice)
    }

    @Test fun aSettledRefusalHoldsGuardarUntilTheListIsCheckedAgain() {
        val state = landed(listOf(place))
        assertNotNull(state.beginSave())
        state.settle(TeamSaveOutcome.Refused("invalid_request", "not_the_checked"))
        assertFalse(state.canSave)
        state.clearSaveResult()
        assertTrue(state.canSave)
    }

    @Test fun discardingAnUnknownSaveReopensFromTheStoredState() {
        val state = landed(listOf(place))
        assertNotNull(state.beginSave())
        state.settle(TeamSaveOutcome.Unknown)
        state.discardPending()
        assertNull(state.pending)
        assertNull(state.saveResult)
        assertNull(state.landed)
        assertEquals(emptyList<TeamEdit>(), state.edits)
        assertNotNull("a fresh opening check may start", state.begin(emptyList()))
    }

    // MARK: A7: the change shows at once, the server still decides

    @Test fun withNothingOnItsWayTheLandedBoardShows() {
        val state = landed(emptyList())
        assertEquals(state.board, state.shown?.service)
        assertEquals(emptySet<String>(), state.shown?.revising)
    }

    @Test fun aRemovalAndASwapShowAtOnceMarkedRevising() {
        val state = landed(emptyList())
        state.begin(listOf(clear))
        assertEquals(emptyList<String>(), members(state.shown, "lead"))
        assertEquals(setOf("lead"), state.shown?.revising)
        assertEquals("the other row is untouched", listOf("Anel"), members(state.shown, "bgv"))

        val swapping = landed(emptyList())
        swapping.begin(listOf(swap))
        assertEquals(listOf("Anel"), members(swapping.shown, "lead"))
        assertEquals(listOf("Carlos"), members(swapping.shown, "bgv"))
        assertEquals(setOf("lead", "bgv"), swapping.shown?.revising)
        assertFalse("a preview is never saved", swapping.canSave)
    }

    @Test fun aPlacedPersonShowsOnlyOnceTheirNameIsKnown() {
        val state = landed(emptyList())
        state.begin(listOf(TeamEdit.Place("bgv", "tokB", false)))
        assertEquals("an unknown token is never guessed", listOf("Anel"), members(state.shown, "bgv"))
        assertEquals(emptySet<String>(), state.shown?.revising)

        val named = landed(emptyList())
        val number = named.beginSeat("bgv")
        named.landSeat(number, TeamEditJson.candidates())
        named.begin(listOf(TeamEdit.Place("bgv", "tokB", false)))
        assertEquals(listOf("Anel", "Bruno"), members(named.shown, "bgv"))
        assertEquals(setOf("bgv"), named.shown?.revising)
    }

    @Test fun anEditThatDoesNotFitShowsTheLandedBoard() {
        val state = landed(emptyList())
        state.begin(listOf(TeamEdit.Clear("bgv", "tokC")))
        assertEquals(state.board, state.shown?.service)
        assertEquals(emptySet<String>(), state.shown?.revising)
    }

    @Test fun deshacerShowsTheBoardThatListLandedBefore() {
        val state = landed(emptyList())
        val ticket = state.begin(listOf(clear))!!
        assertNull(state.land(ticket, TeamEditJson.answer(board = TeamEditJson.BOARD_WITHOUT_CARLOS)))
        assertEquals(emptyList<String>(), members(state.shown, "lead"))
        state.begin(state.undoing)
        assertEquals(listOf("Carlos"), members(state.shown, "lead"))
        assertEquals(setOf("lead"), state.shown?.revising)
    }

    @Test fun aForcedResendPreviewsTheEditItForces() {
        val state = landed(emptyList())
        val ticket = state.begin(listOf(swap))!!
        val refusal = "\"refusal\":{\"index\":0,\"code\":\"hard_rule\",\"sentence\":\"Anel y Carlos no juntos\",\"prompt\":{\"rules\":[]}}"
        assertNull(state.land(ticket, TeamEditJson.answer(0, refusal)))
        assertNotNull(state.ask)
        val next = state.answerAsk(true)!!
        state.begin(next)
        assertEquals(listOf("Anel"), members(state.shown, "lead"))
    }

    @Test fun aRowsCandidatesAreKeptForTheSameListOnly() {
        val state = landed(emptyList())
        val number = state.beginSeat("bgv")
        assertNull(state.cachedCandidates("bgv"))
        state.landSeat(number, TeamEditJson.candidates())
        assertEquals(listOf("tokB", "tokD", "tokC"), state.cachedCandidates("bgv")?.map { it.token })
        assertNull(state.cachedCandidates("lead"))

        val ticket = state.begin(listOf(clear))!!
        assertNull("another list may answer other candidates", state.cachedCandidates("bgv"))
        assertNull(state.land(ticket, TeamEditJson.answer(board = TeamEditJson.BOARD_WITHOUT_CARLOS)))
        val back = state.begin(emptyList())!!
        assertNull("not while a check is on its way", state.cachedCandidates("bgv"))
        assertNull(state.land(back, TeamEditJson.answer()))
        assertNotNull("back to the list and the board they were asked over", state.cachedCandidates("bgv"))

        val moved = state.begin(emptyList())!!
        assertNull(state.land(moved, TeamEditJson.answer(board = TeamEditJson.BOARD_WITHOUT_CARLOS)))
        assertNull("the same list over another read asks again", state.cachedCandidates("bgv"))
    }

    @Test fun aNewSittingOrARefusedSaveAsksTheCandidatesAgain() {
        val state = landed(emptyList())
        state.landSeat(state.beginSeat("bgv"), TeamEditJson.candidates())
        assertNotNull(state.cachedCandidates("bgv"))
        state.forgetCandidates()
        assertNull(state.cachedCandidates("bgv"))
    }

    @Test fun aRefusedEditsLineStaysThroughTheCheckOfTheRest() {
        val state = landed(emptyList())
        val ticket = state.begin(listOf(clear, place))!!
        val refused = TeamEditJson.answer(0, "\"refusal\":{\"index\":1,\"code\":\"already_in_cell\"}")
        assertEquals(listOf(clear), state.land(ticket, refused))
        assertEquals(1, state.sentBack)
        val rest = state.begin(listOf(clear))!!
        assertNull(state.land(rest, TeamEditJson.answer(board = TeamEditJson.BOARD_WITHOUT_CARLOS)))
        assertEquals("the admin reads why the person went", "Esa persona ya está en ese lugar.", state.notice)
        assertEquals(1, state.sentBack)
        val next = state.begin(state.undoing)!!
        assertNull(state.land(next, TeamEditJson.answer()))
        assertNull("the next clean answer clears it", state.notice)
    }

    @Test fun applyRefusesWhatTheBoardCannotShow() {
        val board = ((TeamEditJson.answer() as TeamCheckOutcome.Answer).answer.service)!!
        val known = mapOf("tokA" to TeamCheckAnswer.Member("tokA", "Anel", true))
        assertNull("already there", TeamEditState.apply(TeamEdit.Place("bgv", "tokA"), board, known))
        assertNull("no such row", TeamEditState.apply(TeamEdit.Place("coro", "tokA"), board, known))
        assertNull("same row", TeamEditState.apply(TeamEdit.Exchange(TeamSeatRef("lead", "tokC"), TeamSeatRef("lead", "tokC")), board, known))
        assertNull("not seated", TeamEditState.apply(TeamEdit.Exchange(TeamSeatRef("lead", "tokZ"), TeamSeatRef("bgv", "tokA")), board, known))
        assertNull("not in that row", TeamEditState.apply(TeamEdit.Clear("lead", "tokA"), board, known))
    }

    @Test fun aCleanForcedListPreviewsForItsUnforcedTwin() {
        val state = landed(emptyList())
        val forced = state.begin(listOf(swap.forced))!!
        // A board the local swap would never draw: only the lookup, `force` aside, can show it.
        assertNull(state.land(forced, TeamEditJson.answer(board = TeamEditJson.BOARD_WITHOUT_CARLOS)))
        val undo = state.begin(emptyList())!!
        assertNull(state.land(undo, TeamEditJson.answer()))
        state.begin(listOf(swap))
        assertEquals("the landed board of the forced list", emptyList<String>(), members(state.shown, "lead"))
    }

    @Test fun aReopenFromTheStoredStateForgetsThePreviewsAndTheCandidates() {
        val state = landed(listOf(clear))
        state.landSeat(state.beginSeat("bgv"), TeamEditJson.candidates())
        assertNotNull(state.beginSave())
        state.settle(TeamSaveOutcome.Recheck)
        state.dropEdits()
        assertNull(state.shown)
        state.begin(listOf(clear))
        assertNull(state.cachedCandidates("bgv"))
        assertNull("nothing is drawn before the re-open lands", state.shown)
    }

    // MARK: The redesigned editor's pure pieces (2026-12)

    @Test fun theChangesDiffMarksWhoComesIn() {
        assertEquals(setOf(TeamSeatRef("bgv", "tokA")), TeamEditBoard.entering(landed(listOf(place))))
        assertEquals(emptySet<TeamSeatRef>(), TeamEditBoard.entering(landed(emptyList(), TeamEditJson.answer(0))))
    }

    @Test fun anUnreadableDiffDrawsNoMarksAndNeverFailsTheAnswer() {
        val decoded = BackstageJson.decodeFromString(TeamCheckAnswer.Change.serializer(), """{"service":"sun-8","lines":["x"],"diff":{"added":"nope"}}""")
        assertEquals(listOf("x"), decoded.lines)
        assertNull(decoded.diff)
        assertNull(BackstageJson.decodeFromString(TeamCheckAnswer.Change.serializer(), """{"service":"sun-8","lines":[]}""").diff)
    }

    @Test fun rowsFallIntoTheCardsThreeParts() {
        assertEquals(TeamSection.Voces, TeamSection.of("lead"))
        assertEquals(TeamSection.Voces, TeamSection.of("coro"))
        assertEquals(TeamSection.Banda, TeamSection.of("instrumento:Bass"))
        assertEquals(TeamSection.Cabina, TeamSection.of("foh:Console"))
        assertNull(TeamSection.Voces.badge("Lead"))
        assertEquals("the app turns the seat into its glyph", "Drums", TeamSection.Banda.badge("Drums"))
    }

    private fun candidateList() = BackstageJson.decodeFromString(
        kotlinx.serialization.builtins.ListSerializer(TeamCheckAnswer.Candidate.serializer()), TeamEditJson.CANDIDATES,
    )

    @Test fun candidatesGroupByWhatStopsThem() {
        val list = candidateList()
        assertEquals(listOf(TeamCandidateKind.Can, TeamCandidateKind.Warned, TeamCandidateKind.Blocked), list.map { TeamCandidateKind.of(it) })
        val undeclared = BackstageJson.decodeFromString(
            TeamCheckAnswer.Candidate.serializer(),
            """{"token":"t","name":"Eli","available":true,"alreadyAssigned":true,"undeclared":true,"blocked":null,"rule":null,"load":0}""",
        )
        assertEquals(TeamCandidateKind.Warned, TeamCandidateKind.of(undeclared))
        assertEquals(listOf(TeamCandidateKind.Can, TeamCandidateKind.Warned, TeamCandidateKind.Blocked), TeamCandidateKind.groups(list).map { it.first })
        assertEquals(listOf(TeamCandidateKind.Note("Ya está en Lead", TeamCandidateKind.Note.Tone.Dim)), TeamCandidateKind.notes(list[2]))
        assertEquals(listOf("Anel y Dani no juntos", "No disponible ese día"), TeamCandidateKind.notes(list[1]).map { it.text })
    }

    @Test fun theSearchFoldsCaseAndAccents() {
        val list = candidateList()
        assertEquals(listOf("Bruno", "Dani", "Carlos"), TeamCandidateKind.matching(list, "  ").map { it.name })
        assertEquals(listOf("Dani"), TeamCandidateKind.matching(list, "DÁN").map { it.name })
        assertEquals(emptyList<TeamCheckAnswer.Candidate>(), TeamCandidateKind.matching(list, "zz"))
    }

    @Test fun theBarDropsTheServiceItIsAlreadyIn() {
        assertEquals("BGV: entra Anel", TeamEditBar.trim("domingo 11 ene · BGV: entra Anel", "domingo 11 ene"))
        assertEquals("Anel y Dani no juntos (domingo 11 ene)", TeamEditBar.trim("Anel y Dani no juntos (domingo 11 ene)", "domingo 11 ene"))
        assertEquals("x", TeamEditBar.trim("x", ""))
        val state = landed(listOf(place), TeamEditJson.answer(extra = "\"monthCheck\":{\"checked\":false,\"rules\":[\"Anel y Dani no juntos (domingo 11 ene)\"]}"))
        assertEquals(listOf("BGV: entra Anel"), TeamEditBar.lines(state))
        assertEquals("1 cambio por guardar", TeamEditBar.summary(state))
        assertEquals(listOf("Anel y Dani no juntos (domingo 11 ene)"), TeamEditBar.warnings(state))
        assertTrue(TeamEditBar.unchecked(state))
        assertEquals(TeamEditCopy.NO_CHANGES_YET, TeamEditBar.summary(landed(emptyList(), TeamEditJson.answer(0))))
    }

    @Test fun aRowsCountSaysHowFullItIs() {
        val board = ((TeamEditJson.answer() as TeamCheckOutcome.Answer).answer.service)!!
        assertEquals("1 de 2" to true, TeamEditCopy.count(board.seats[1]))
        assertEquals("1 de 1" to false, TeamEditCopy.count(board.seats[0]))
        assertNull(TeamEditCopy.count(TeamCheckAnswer.Seat("coro", "Coro", null, emptyList())))
    }

    @Test fun aPhotoGoesOnlyWhereTheNameHasOne() {
        val people = listOf(
            AppPerson("Anel", "BGV", "https://a"),
            AppPerson("Anel", "Keys", "https://a"),
            AppPerson("Leo", "Lead", "https://l"),
            AppPerson("Leo", "Coro", null),
            AppPerson("Sol", "Bass", null),
        )
        val service = AppService(
            id = "x", kind = ServiceKind.Saturday, date = "2099-01-10", time = "18:00", title = "Sábado",
            sections = listOf(AppSection("voces", "Voces", people)),
        )
        val context = TeamEditContext.of("2099-01-10", service)
        assertEquals(mapOf("Anel" to "https://a"), context.photos)
        assertEquals(ServiceKind.Saturday, context.tone)
        assertEquals("Sábado 10 ene, 18:00", context.dayLine)
        val bare = TeamEditContext.of("2099-01-11")
        assertEquals("Domingo", bare.title)
        assertEquals(ServiceKind.Sunday, bare.tone)
        assertEquals("Domingo 11 ene", bare.dayLine)
    }
}

class TeamEditControllerTest {
    private class Rig {
        val checks = mutableListOf<String>()
        val replies = ArrayDeque<TeamCheckOutcome>()
        val saves = mutableListOf<String>()
        val saveReplies = ArrayDeque<TeamSaveOutcome>()
        var saved: Boolean? = null
        val controller = TeamEditController(
            "sun-8", "2099-01-11",
            TeamEditController.Calls(
                check = { _, body -> checks.add(body); replies.removeFirstOrNull() ?: TeamCheckOutcome.Failed },
                save = { _, body -> saves.add(body); saveReplies.removeFirstOrNull() ?: TeamSaveOutcome.Unknown },
                saved = { saved = it },
            ),
        )
        val s get() = controller.state.value

        fun sentEdits(index: Int): JsonArray = BackstageJson.parseToJsonElement(checks[index]).jsonObject["edits"]!!.jsonArray
    }

    private val bgv get() = ((TeamEditJson.answer() as TeamCheckOutcome.Answer).answer.service)!!.seats[1]
    private val lead get() = ((TeamEditJson.answer() as TeamCheckOutcome.Answer).answer.service)!!.seats[0]

    @Test fun openingChecksTheEmptyListAndARefusedEditIsCheckedAgainWithoutIt() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer(0))
        r.controller.open()
        assertEquals(1, r.checks.size)
        assertEquals("{\"month\":\"2099-01\",\"edits\":[]}", r.checks[0])
        assertNotNull(r.s.edit.board)
        // A removal refused by the server: dropped, the rest judged again.
        r.replies.add(TeamEditJson.answer(0, "\"refusal\":{\"index\":0,\"code\":\"member_not_in_cell\"}"))
        r.replies.add(TeamEditJson.answer(0))
        r.controller.person(TeamEditController.PersonAction.Remove("lead", "tokC"))
        assertEquals(3, r.checks.size)
        assertEquals(0, r.sentEdits(2).size)
        assertEquals("Esa persona ya no está en ese lugar.", r.s.edit.notice)
        assertEquals(1, r.s.taps)
    }

    @Test fun aReplacementWhosePlacingIsRefusedTakesItsClearingWithIt() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer(0))
        r.controller.open()
        // «Cambiar por otra persona» on Carlos in Lead: the candidates come with him already out.
        r.replies.add(TeamEditJson.candidates())
        r.controller.person(TeamEditController.PersonAction.Change(lead, lead.members[0]))
        assertEquals("lead", BackstageJson.parseToJsonElement(r.checks[1]).jsonObject["seat"]!!.jsonObject["row"]!!.jsonPrimitive.content)
        assertEquals(1, r.sentEdits(1).size)
        assertEquals(listOf("tokB", "tokD", "tokC"), r.s.seat?.candidates?.map { it.token })
        val bruno = r.s.seat!!.candidates!!.first()
        // The placing is refused: both edits go, Carlos stays.
        r.replies.add(TeamEditJson.answer(0, "\"refusal\":{\"index\":1,\"code\":\"member_not_eligible\"}"))
        r.replies.add(TeamEditJson.answer(0))
        r.controller.pick(bruno)
        assertNull(r.s.seat)
        assertEquals(2, r.sentEdits(2).size)
        assertEquals("no plain removal is left behind", 0, r.sentEdits(3).size)
        assertEquals(emptyList<TeamEdit>(), r.s.edit.edits)
    }

    @Test fun aPickWithARuleAsksFirstAndAsignarSendsItForced() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer(0))
        r.controller.open()
        r.replies.add(TeamEditJson.candidates())
        r.controller.openSeat(bgv)
        val dani = r.s.seat!!.candidates!![1]
        assertEquals(listOf("tokB", "tokD", "tokC"), r.s.seat!!.offered?.map { it.token })
        r.controller.pick(dani)
        val prompt = r.s.prompt as TeamEditController.RulePrompt.Pick
        assertEquals("Poner a Dani en BGV rompe una regla del planeador.", prompt.lead)
        assertEquals(listOf("Anel y Dani no juntos"), prompt.rules)
        assertEquals("Lleva 0 veces este mes.", prompt.load)
        assertEquals("nothing sent before the answer", 2, r.checks.size)
        r.replies.add(TeamEditJson.answer())
        r.controller.answerPrompt(true)
        assertNull(r.s.prompt)
        assertEquals(true, r.sentEdits(2).single().jsonObject["force"]?.jsonPrimitive?.booleanOrNull)
        // A blocked candidate does nothing.
        r.replies.add(TeamEditJson.candidates())
        r.controller.openSeat(bgv)
        r.controller.pick(r.s.seat!!.candidates!![2])
        assertEquals(4, r.checks.size)
    }

    @Test fun theServersPromptOpensTheRuleSheetAndNoAsignarDropsTheEdit() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer(0))
        r.controller.open()
        r.replies.add(TeamEditJson.answer(0, "\"refusal\":{\"index\":0,\"code\":\"hard_rule\",\"sentence\":\"Carlos máximo 2\",\"prompt\":{\"rules\":[{\"sentence\":\"Carlos máximo 2\"}]}}"))
        r.controller.person(TeamEditController.PersonAction.Swap(TeamSeatRef("lead", "tokC"), TeamSeatRef("bgv", "tokA")))
        val prompt = r.s.prompt as TeamEditController.RulePrompt.Ask
        assertEquals(TeamEditCopy.RULE_LEAD_ASK, prompt.lead)
        assertEquals(listOf("Carlos máximo 2"), prompt.rules)
        r.replies.add(TeamEditJson.answer(0))
        r.controller.answerPrompt(false)
        assertNull(r.s.prompt)
        assertEquals(0, r.sentEdits(2).size)
    }

    @Test fun aSaveThatLandedStartsAFreshEditorAndSaysSo() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer(0))
        r.controller.open()
        r.replies.add(TeamEditJson.answer())
        r.controller.person(TeamEditController.PersonAction.Remove("lead", "tokC"))
        assertTrue(r.s.edit.canSave)
        r.saveReplies.add(TeamSaveOutcome.Unknown)
        r.controller.save()
        assertEquals(TeamEditCopy.UNKNOWN, r.s.entrySubtitle)
        r.saveReplies.add(TeamSaveOutcome.Done(true))
        r.controller.resend()
        assertEquals("the SAME body", r.saves[0], r.saves[1])
        assertEquals(1, r.s.closed)
        assertEquals(true, r.saved)
        assertNull(r.s.edit.board)
        assertEquals(TeamEditCopy.ENTRY_SUBTITLE, r.s.entrySubtitle)
    }

    @Test fun reopeningOverAnUnknownSaveKeepsItsBody() = runBlocking {
        val r = Rig()
        r.replies.add(TeamEditJson.answer())
        r.controller.open()
        r.controller.save()
        assertEquals(TeamEditState.SaveResult.Unknown, r.s.edit.saveResult)
        r.controller.open()
        assertEquals("no check over an unsettled save", 1, r.checks.size)
        r.replies.add(TeamEditJson.answer(0))
        r.controller.discardAndReload()
        assertNull(r.s.edit.pending)
        assertEquals(2, r.checks.size)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin/team-edits/sun-8"
        transport.enqueue("$base/check", ScriptedTransport.Reply(200, TeamEditJson.answerJson()))
        transport.enqueue("$base/save", ScriptedTransport.Reply(200, "{\"ok\":true,\"services\":[{\"service\":\"sun-8\",\"status\":\"saved\"}]}"))
        val client = adminApi(transport)
        val body = TeamEditBodies.check("2099-01", "sun-8", emptyList())
        assertTrue(client.teamEditCheck("sun-8", body) is TeamCheckOutcome.Answer)
        assertEquals("POST", transport.requests("$base/check").single().method)
        assertEquals(body, transport.requests("$base/check").single().bodyText)
        assertEquals(TeamSaveOutcome.Done(false), client.teamEditSave("sun-8", "{}"))
        assertEquals(75_000L, transport.requests("$base/save").single().timeoutMillis)
        assertEquals("a lost check writes nothing", TeamCheckOutcome.Failed, client.teamEditCheck("sun-8", body))
        assertEquals("a lost save may have landed", TeamSaveOutcome.Unknown, client.teamEditSave("sun-8", "{}"))
    }
}

/** An ApiClient over a script, signed in. */
internal fun adminApi(transport: ScriptedTransport): ApiClient {
    val noon = 1_797_530_400_000L
    val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
    val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
    return ApiClient(config, authority, transport)
}
