package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// A-M3 («Editar mes»), the iPhone's MonthEditTests.swift case for case: every body the phone sends against the golden
// the server suite rebuilds (native/contract/month-edit-bodies.json), every answer it decodes, and the rows of the
// spec's D6 table that the draft's state machine owns; plus the controller, the sheets that write, and the doors.

internal object MonthEditJson {
    val contract: JsonObject by lazy { contract("month-edit-bodies.json") }

    fun obj(key: String): JsonObject = contract[key]!!.jsonObject

    fun lookup(name: String): JsonObject = contract["lookups"]!!.jsonArray.map { it.jsonObject }.first { it["name"]!!.jsonPrimitive.content == name }

    /** A check answer built from the golden's, with [patch] laid over it. */
    fun answerJson(patch: Map<String, JsonElement> = emptyMap(), removing: List<String> = emptyList()): String =
        JsonObject(obj("checkAnswer") - removing.toSet() + patch).toString()

    fun answer(patch: Map<String, JsonElement> = emptyMap(), removing: List<String> = emptyList()): MonthCheckOutcome =
        MonthCheckOutcome.from(200, answerJson(patch, removing).encodeToByteArray())

    fun save(json: String, status: Int = 200): MonthSaveOutcome = MonthSaveOutcome.from(status, json.encodeToByteArray())

    /** A lookup's answer as the door sends it: the golden keeps only the lookup's own fields, the board is the check's. */
    fun lookupAnswer(name: String): MonthCheckOutcome = answer(lookup(name)["answer"]!!.jsonObject)
}

class MonthEditTest {
    private val violin = "Violín"

    private fun json(text: String): JsonElement = BackstageJson.parseToJsonElement(text)
    private fun bytes(e: JsonElement) = e.toString().encodeToByteArray()

    private fun place(service: String, row: String, member: String) =
        MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Place(service, row, member, false)))

    /** A state with [steps] checked and landed on [outcome]. */
    private fun landed(steps: List<MonthStep>, outcome: MonthCheckOutcome): Pair<MonthEditState, List<MonthStep>?> {
        val state = MonthEditState("2026-11", "2026-11-01")
        val ticket = state.begin(steps)!!
        val again = state.land(ticket, outcome)
        return state to again
    }

    private fun refusal(vararg pairs: Pair<String, Any>): Map<String, JsonElement> = mapOf(
        "refusal" to JsonObject(pairs.associate { (k, v) -> k to if (v is Int) JsonPrimitive(v) else JsonPrimitive(v as String) }),
    )

    // MARK: Bodies

    @Test fun checkBodyCarriesEveryOpAsTheGolden() {
        val checkBody = MonthEditJson.obj("checkBody")
        val wireEdits = checkBody["edits"]!!.jsonArray
        val confirms = wireEdits.last().jsonObject["confirms"]!!.jsonArray.toList()
        val edits = listOf(
            MonthEdit.Place("sun15", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ", false),
            MonthEdit.Place("sun15", "lead", "6846Dh98wFZRF_zp45dKbw", true),
            MonthEdit.Move(MonthSeatRef("sun1", "coro", "yiZfg8-I44X36Xlpok3ryQ"), "esp18", "coro", false),
            MonthEdit.Exchange(MonthSeatRef("sun1", "lead", "I9w7JmLeRc6Q7R89AjMb7A"), MonthSeatRef("sun1", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ"), false),
            MonthEdit.Clear("sun1", "instrumento:Bass", "IB4FK894DrdLNhtBNkX48Q"),
            MonthEdit.Row("instrument", violin),
            MonthEdit.Place("sun15", "instrumento:$violin", "IB4FK894DrdLNhtBNkX48Q", false),
            MonthEdit.Header(MonthHeader("sat7", date = "2026-11-28", confirms = confirms)),
        )
        assertEquals(wireEdits.size, edits.size)
        assertEquals(checkBody, json(MonthEditBodies.check("2026-11", edits)))
    }

    @Test fun lookupBodiesMatchTheGolden() {
        assertEquals(MonthEditJson.lookup("seat")["body"], json(MonthEditBodies.check("2026-11", emptyList(), MonthLookup.Seat("sun15", "bgv"))))
        assertEquals(
            MonthEditJson.lookup("targets")["body"],
            json(MonthEditBodies.check("2026-11", emptyList(), MonthLookup.Targets("yiZfg8-I44X36Xlpok3ryQ", "coro"))),
        )
        assertEquals(MonthEditJson.lookup("fill")["body"], json(MonthEditBodies.check("2026-11", emptyList(), MonthLookup.Fill(listOf("esp18")))))
        val rowId = "instrumento:$violin"
        val edits = listOf(MonthEdit.Row("instrument", violin), MonthEdit.Place("sun15", rowId, "IB4FK894DrdLNhtBNkX48Q", false))
        assertEquals(MonthEditJson.lookup("copy")["body"], json(MonthEditBodies.check("2026-11", edits, MonthLookup.Copy("sun15", rowId))))
        assertEquals(
            MonthEditJson.lookup("unconfirmed move")["body"],
            json(MonthEditBodies.check("2026-11", listOf(MonthEdit.Header(MonthHeader("sat7", date = "2026-11-28"))))),
        )
    }

    @Test fun incomingGoesAsAOneItemList() {
        val body = MonthEditBodies.check("2026-12", listOf(MonthEdit.Header(MonthHeader("sun29", date = "2026-12-06"))), incoming = "sun29")
        assertEquals(listOf("sun29"), json(body).jsonObject["incoming"]!!.jsonArray.map { it.jsonPrimitive.content })
    }

    @Test fun saveBodyIsTheCheckChangesAsTheyCame() {
        val changes = (MonthEditJson.answer() as MonthCheckOutcome.Answer).changes!!
        assertEquals(MonthEditJson.obj("saveBody"), json(MonthEditBodies.save("2026-11", changes)))
    }

    @Test fun createSwapDeleteAndRegisterBodies() {
        val form = MonthCreateForm(MonthCreateType.Special, "2026-11-21", "  Bautizos ", "17:00", worshipNight = false, countsForFairness = false)
        assertEquals(MonthEditJson.obj("createBody"), json(MonthEditBodies.create(form)))

        // A Sunday sends only date and type; a counted special sends its choice.
        assertEquals(json("{\"date\":\"2026-11-22\",\"type\":\"sunday\"}"), json(MonthEditBodies.create(MonthCreateForm(date = "2026-11-22"))))
        assertEquals(JsonPrimitive(true), json(MonthEditBodies.create(form.copy(countsForFairness = true))).jsonObject["countsForFairness"])

        assertEquals(MonthEditJson.obj("swapBody"), json(MonthEditBodies.swap("2026-11", MonthSwapKind.Bgv, "sun8" to "sun8-r1", "sun15" to "sun15-r2")))
        val team = json(MonthEditBodies.swap("2026-11", MonthSwapKind.Team, "a" to "1", "b" to "2")).jsonObject
        assertEquals("team", team["kind"]!!.jsonPrimitive.content)
        assertNull(team["path"])

        assertEquals(MonthEditJson.obj("deletesCheckBody"), json(MonthEditBodies.deletesCheck("2026-11", false)))
        assertEquals(MonthEditJson.obj("deleteBody"), json(MonthEditBodies.delete("2026-11", MonthEditJson.obj("deletesCheckAnswer").toString())!!))
        assertNull(MonthEditBodies.delete("2026-11", "{\"ok\":true}"))

        assertEquals(MonthEditJson.obj("registerBody"), json(MonthEditBodies.register("2026-11", "rev-2026-11")))
        assertEquals(JsonNull, json(MonthEditBodies.register("2026-11", null)).jsonObject["expectedRev"])
    }

    @Test fun theHumanCodesAreTheGoldens() {
        assertEquals(MonthEditJson.contract["humanRefusalCodes"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet(), TeamEditCopy.humanCodes)
    }

    // MARK: Answers

    @Test fun checkAnswerDecodesTheMonthBoard() {
        val outcome = MonthEditJson.answer() as MonthCheckOutcome.Answer
        assertNotNull(outcome.changes)
        val answer = outcome.answer
        val board = answer.month!!
        assertEquals(listOf("sun1", "sat7", "sun8", "sun15", "esp18"), board.services.map { it.service })
        assertEquals(4, answer.changes?.size)
        assertEquals(listOf(listOf("sun1", "sun15", "esp18"), listOf("sat7")), answer.groups.orEmpty())
        assertNull(answer.refusal)
        assertNotNull(answer.participation)
        val special = board.service("esp18")!!
        assertEquals("Noche de alabanza", special.name)
        assertEquals("19:00", special.time)
        assertFalse(special.countsForFairness)
        val moved = board.service("sat7")!!
        assertEquals("2026-11-07", moved.storedDate)
        assertEquals("2026-11-28", moved.date)
        assertTrue(moved.moved)
    }

    @Test fun lookupAnswersDecode() {
        fun decode(name: String): MonthCheckAnswer = BackstageJson.decodeFromJsonElement(MonthCheckAnswer.serializer(), MonthEditJson.lookup(name)["answer"]!!)
        assertFalse(decode("seat").candidates.isNullOrEmpty())
        assertFalse(decode("targets").targets.isNullOrEmpty())
        assertNotNull(decode("fill").fill?.monthEdits)
        assertNotNull(decode("copy").copy?.monthEdits)
        val move = decode("unconfirmed move")
        assertEquals(true, move.needsCard)
        assertEquals("sat7", move.unconfirmed?.first()?.service)
        assertNotNull(decode("date refused").refusal)
    }

    @Test fun writeAnswersDecode() {
        val done = MonthEditJson.save(MonthEditJson.obj("saveAnswer").toString()) as MonthSaveOutcome.Done
        assertFalse(done.noticesUnconfirmed)
        assertEquals(4, done.statuses.size)

        assertEquals(MonthDeleteOutcome.Done(1), MonthDeleteOutcome.from(200, bytes(MonthEditJson.obj("deleteAnswer"))))
        assertEquals(MonthCreateOutcome.Created("new-1", false), MonthCreateOutcome.from(200, bytes(MonthEditJson.obj("createAnswer"))))
        assertEquals(MonthSwapOutcome.Done, MonthSwapOutcome.from(200, bytes(MonthEditJson.obj("swapAnswer"))))
        assertEquals(MonthRegisterOutcome.Done, MonthRegisterOutcome.from(200, bytes(MonthEditJson.obj("registerAnswer"))))

        val check = (MonthDeletesCheckOutcome.from(200, bytes(MonthEditJson.obj("deletesCheckAnswer"))) as MonthDeletesCheckOutcome.Listed).check
        assertEquals(listOf("esp18"), check.deletes.map { it.service })
        assertEquals(4, check.publishedSkipped)

        val fairness = (MonthFairnessOutcome.from(200, bytes(MonthEditJson.obj("fairnessAnswer"))) as MonthFairnessOutcome.Loaded).fairness
        assertEquals("2026-11", fairness.month)
        assertFalse("the record binds: the web offers no «Registrar»", fairness.offersRegister)
    }

    @Test fun saveAnswersByTheTable() {
        assertEquals(MonthSaveOutcome.Unknown(emptyList()), MonthEditJson.save("{\"refused\":true,\"code\":\"outcome_unknown\"}"))
        assertEquals(MonthSaveOutcome.Stale(listOf("sun1")), MonthEditJson.save("{\"refused\":true,\"code\":\"stale_revision\",\"services\":[\"sun1\"]}"))
        assertEquals(MonthSaveOutcome.Retry, MonthEditJson.save("{\"refused\":true,\"code\":\"sanity_read_failed\",\"retry\":true}"))
        assertEquals(
            MonthSaveOutcome.CheckAgain(listOf(MonthSaveStatus("sun1", "saved"), MonthSaveStatus("sun15", "notSaved"))),
            MonthEditJson.save("{\"ok\":true,\"services\":[{\"service\":\"sun1\",\"status\":\"saved\"},{\"service\":\"sun15\",\"status\":\"notSaved\"}],\"next\":\"check_again\"}"),
        )
        assertTrue(MonthEditJson.save("{\"ok\":true,\"services\":[{\"service\":\"sun1\",\"status\":\"saved\"},{\"service\":\"sun15\",\"status\":\"pending\"}],\"next\":\"repeat_same_call\"}") is MonthSaveOutcome.RepeatSame)
        assertTrue(MonthEditJson.save("{\"ok\":true,\"services\":[{\"service\":\"sun1\",\"status\":\"saved\"},{\"service\":\"sun15\",\"status\":\"unknown\"}],\"next\":\"repeat_same_call\"}") is MonthSaveOutcome.Unknown)
        assertEquals(MonthSaveOutcome.Unknown(emptyList()), MonthEditJson.save("{}", 502))
        assertEquals(MonthSaveOutcome.Invalid, MonthEditJson.save("{}", 400))
        assertEquals(MonthSaveOutcome.Forbidden, MonthEditJson.save("{}", 403))
    }

    @Test fun deleteAnswersByTheTable() {
        fun delete(text: String) = MonthDeleteOutcome.from(200, text.encodeToByteArray())
        assertEquals(MonthDeleteOutcome.Recheck(MonthEditCopy.DELETE_CHANGED), delete("{\"refused\":true,\"code\":\"invalid_input\",\"detail\":\"not_the_checked\"}"))
        assertEquals(MonthDeleteOutcome.Recheck(MonthEditCopy.DELETE_PAST), delete("{\"refused\":true,\"code\":\"invalid_input\",\"detail\":\"past\"}"))
        assertEquals(MonthDeleteOutcome.RepeatSame, delete("{\"refused\":true,\"code\":\"outcome_unknown\"}"))
        assertEquals(MonthDeleteOutcome.RepeatSame, delete("{\"ok\":true,\"services\":[{\"service\":\"a\",\"status\":\"pending\"}]}"))
        assertEquals(MonthDeleteOutcome.RepeatSame, MonthDeleteOutcome.from(502, ByteArray(0)))
    }

    @Test fun theOtherWritesSettleOutsideTheirAnswers() {
        assertEquals(MonthCreateOutcome.Unknown, MonthCreateOutcome.from(200, "{\"refused\":true,\"code\":\"outcome_unknown\"}".encodeToByteArray()))
        assertEquals(MonthCreateOutcome.Refused("ambiguous_target", null), MonthCreateOutcome.from(200, "{\"refused\":true,\"code\":\"ambiguous_target\"}".encodeToByteArray()))
        assertEquals(MonthSwapOutcome.Refused("stale_revision", null, "sun8"), MonthSwapOutcome.from(200, "{\"refused\":true,\"code\":\"stale_revision\",\"service\":\"sun8\"}".encodeToByteArray()))
        assertEquals(MonthSwapOutcome.Unknown, MonthSwapOutcome.from(200, "{\"ok\":false}".encodeToByteArray()))
        assertEquals(MonthRegisterOutcome.Eligibility(listOf("Lead: nadie")), MonthRegisterOutcome.from(200, "{\"refused\":\"eligibility\",\"lines\":[\"Lead: nadie\"]}".encodeToByteArray()))
        assertEquals(MonthRegisterOutcome.Unknown, MonthRegisterOutcome.from(200, "{\"ok\":true}".encodeToByteArray()))
        assertEquals(MonthDeletesCheckOutcome.Refused("read_failed", null, true), MonthDeletesCheckOutcome.from(200, "{\"refused\":true,\"code\":\"read_failed\",\"retry\":true}".encodeToByteArray()))
        assertEquals(MonthFairnessOutcome.Failed, MonthFairnessOutcome.from(200, "{\"month\":\"2026-11\"}".encodeToByteArray()))
        assertEquals(MonthCheckOutcome.Failed, MonthCheckOutcome.from(200, "{".encodeToByteArray()))
        assertEquals(MonthCheckOutcome.Invalid, MonthCheckOutcome.from(400, ByteArray(0)))
    }

    // MARK: The draft (D6)

    @Test fun aLandedCheckCanSaveAndTheBodyIsTheChanges() {
        val (state, again) = landed(listOf(place("sun15", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ")), MonthEditJson.answer())
        assertNull(again)
        assertTrue(state.canSave)
        assertNull(state.saveBlocker)
        assertEquals(MonthEditJson.obj("saveBody"), json(state.beginSave()!!))
        assertTrue(state.saving)
        assertFalse(state.canEdit)
    }

    @Test fun aRuleOnTheLastStepAsksToForce() {
        val steps = listOf(place("sun15", "lead", "6846Dh98wFZRF_zp45dKbw"))
        val rule = refusal("index" to 0, "code" to "hard_rule", "sentence" to "Anel ya dirige dos domingos.")
        val (state, again) = landed(steps, MonthEditJson.answer(rule))
        assertNull(again)
        val ask = state.ask as MonthEditState.Ask.Force
        assertEquals(MonthEditState.ForceKind.Assign, ask.kind)
        assertFalse(ask.sentence.isEmpty())
        assertFalse(state.canSave)
        val next = state.answerAsk(true)!!
        assertEquals(listOf<MonthEdit>(MonthEdit.Place("sun15", "lead", "6846Dh98wFZRF_zp45dKbw", true)), next.last().edits)

        // «No»: the step goes.
        val (other, _) = landed(steps, MonthEditJson.answer(rule))
        assertEquals(emptyList<MonthStep>(), other.answerAsk(false))
    }

    @Test fun aMoveOrAReplaceAsksInItsOwnWords() {
        val move = MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Move(MonthSeatRef("sun1", "coro", "a"), "esp18", "coro")))
        val (moved, _) = landed(listOf(move), MonthEditJson.answer(refusal("index" to 0, "code" to "hard_rule")))
        assertEquals(MonthEditState.ForceKind.Move, (moved.ask as MonthEditState.Ask.Force).kind)
        val replace = MonthStep(MonthStep.Kind.Replace, listOf(MonthEdit.Clear("sun1", "lead", "b"), MonthEdit.Place("sun1", "lead", "a")))
        val (replaced, _) = landed(listOf(replace), MonthEditJson.answer(refusal("index" to 1, "code" to "hard_rule")))
        assertEquals(MonthEditState.ForceKind.Replace, (replaced.ask as MonthEditState.Ask.Force).kind)
        // A copy that breaks a rule is never forced as a whole: it goes, with its own sentence.
        val copy = MonthStep(MonthStep.Kind.Copy, listOf(MonthEdit.Place("sun1", "instrumento:Bass", "a"), MonthEdit.Place("sun8", "instrumento:Bass", "a")))
        val (copied, again) = landed(listOf(copy), MonthEditJson.answer(refusal("index" to 1, "code" to "hard_rule", "sentence" to "Regla X.")))
        assertNull(copied.ask)
        assertEquals(MonthEditCopy.copyBreaks("Regla X."), copied.notice)
        assertEquals(emptyList<MonthStep>(), again)
    }

    @Test fun aRefusedEarlierStepIsDroppedAndTheRestCheckedAgain() {
        val steps = listOf(place("sun15", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ"), place("sun8", "bgv", "yiZfg8-I44X36Xlpok3ryQ"))
        val (state, again) = landed(steps, MonthEditJson.answer(refusal("index" to 0, "code" to "same_category_double")))
        assertNull(state.ask)
        assertNotNull(state.notice)
        assertEquals(listOf(steps[1]), again)
    }

    @Test fun aRefusedDateStepTakesTheLaterStepsOfItsServiceWithIt() {
        val date = MonthStep(MonthStep.Kind.Date, listOf(MonthEdit.Header(MonthHeader("sat7", date = "2026-11-28"))))
        val seat = place("sat7", "bgv", "x")
        val other = place("sun8", "bgv", "y")
        val (_, again) = landed(listOf(date, seat, other), MonthEditJson.answer(refusal("index" to 0, "code" to "date_invalid")))
        assertEquals(listOf(other), again)
        // A judge refusal on a moved service drops its date step too (D4b).
        val stranded = mapOf("refusal" to JsonObject(mapOf("code" to JsonPrimitive("member_not_eligible"), "service" to JsonPrimitive("sat7"))))
        val (_, rest) = landed(listOf(date, other), MonthEditJson.answer(stranded))
        assertEquals(listOf(other), rest)
    }

    @Test fun anUnconfirmedDateMoveAsksAndConfirmsTheKeys() {
        val move = MonthEditJson.lookup("unconfirmed move")["answer"]!!.jsonObject
        val steps = listOf(MonthStep(MonthStep.Kind.Date, listOf(MonthEdit.Header(MonthHeader("sat7", date = "2026-11-28")))))
        val (state, _) = landed(steps, MonthEditJson.answer(mapOf("needsCard" to JsonPrimitive(true), "unconfirmed" to move["unconfirmed"]!!)))
        val ask = state.ask as MonthEditState.Ask.Confirm
        assertEquals("sat7", ask.service)
        assertFalse(state.canSave)
        val next = state.answerAsk(true)!!
        val header = (next[0].edits[0] as MonthEdit.Header).header
        assertEquals(ask.findings.map { it.key }, header.confirms)
    }

    @Test fun onlyTheNewestCheckLands() {
        val state = MonthEditState("2026-11", "2026-11-01")
        val old = state.begin(listOf(place("sun15", "bgv", "a")))!!
        val new = state.begin(emptyList())!!
        assertNull(state.land(old, MonthEditJson.answer()))
        assertTrue(state.checking)
        state.land(new, MonthEditJson.answer())
        assertFalse(state.checking)
        assertTrue(state.steps.isEmpty())
    }

    @Test fun aFailedCheckPutsTheLandedStepsBack() {
        val (state, _) = landed(emptyList(), MonthEditJson.answer())
        val ticket = state.begin(listOf(place("sun15", "bgv", "a")))!!
        state.land(ticket, MonthCheckOutcome.Failed)
        assertTrue(state.steps.isEmpty())
        assertEquals(MonthEditCopy.CHECK_FAILED, state.notice)
    }

    @Test fun saveLimits() {
        val (grouped, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer(mapOf("maxGroup" to JsonPrimitive(32))))
        assertFalse(grouped.canSave)
        assertEquals(MonthEditCopy.MAX_GROUP, grouped.saveBlocker)
        assertNull(grouped.beginSave())

        val one = MonthEditJson.obj("checkAnswer")["changes"]!!.jsonArray.first().jsonObject
        val many = (0 until 32).map { i -> JsonObject(one + ("service" to JsonPrimitive("s$i"))) }
        val (crowded, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer(mapOf("changes" to JsonArray(many))))
        assertFalse(crowded.canSave)
        assertEquals(MonthEditCopy.OVER_CHANGES, crowded.saveBlocker)
        val (thirtyOne, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer(mapOf("changes" to JsonArray(many.take(31)))))
        assertTrue(thirtyOne.canSave)
    }

    @Test fun tooManyEditsAreNeverSent() {
        val state = MonthEditState("2026-11", "2026-11-01")
        val steps = List(MonthEditState.MAX_EDITS + 1) { place("sun15", "bgv", "m$it") }
        assertNull(state.begin(steps))
        assertEquals(MonthEditCopy.TOO_MANY_EDITS, state.notice)
    }

    @Test fun aDateStepMayNotFollowASeatStepOfTheSameService() {
        val state = MonthEditState("2026-11", "2026-11-01")
        state.begin(listOf(place("sun15", "bgv", "a")))
        assertNotNull(state.dateBlocker("sun15", "domingo 15 nov"))
        assertNull(state.dateBlocker("sat7", "sábado 7 nov"))
    }

    @Test fun aHeaderStepIsOnePerService() {
        val state = MonthEditState("2026-11", "2026-11-01")
        state.begin(state.withHeader(MonthHeader("esp18", name = "Bautizos")))
        val next = state.withHeader(MonthHeader("esp18", name = "Bautizos", time = "18:00"))
        assertEquals(1, next.size)
        assertEquals(emptyList<MonthStep>(), state.withHeader(MonthHeader("esp18")))
    }

    @Test fun anUnknownSaveResendsTheSameBodyAndALaterRefusalDropsTheDraft() {
        val (state, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        val body = state.beginSave()!!
        state.settle(MonthSaveOutcome.Unknown(emptyList()))
        assertEquals(MonthEditState.SaveResult.Unknown, state.saveResult)
        assertTrue(state.mayHaveWritten)
        assertFalse(state.canEdit)
        assertEquals(body, state.resendSave())
        assertEquals(2, state.attempts)
        state.settle(MonthSaveOutcome.Refused("invalid_input", null))
        assertEquals(MonthEditState.SaveResult.Dropped, state.saveResult)
        assertTrue(state.steps.isEmpty())
        assertNull(state.pending)
    }

    @Test fun aFirstAttemptRefusalKeepsTheSteps() {
        val (state, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        state.beginSave()
        state.settle(MonthSaveOutcome.Stale(listOf("sun15")))
        assertEquals(MonthEditState.SaveResult.Stale("Domingo 15 nov cambió mientras editabas. No se guardó nada."), state.saveResult)
        assertEquals(1, state.steps.size)
        state.clearSaveResult()
        assertNull(state.saveResult)
    }

    @Test fun aRetryKeepsTheBodyEvenAfterAPossibleWrite() {
        val (state, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        val body = state.beginSave()!!
        state.settle(MonthSaveOutcome.Unknown(emptyList()))
        state.resendSave()
        state.settle(MonthSaveOutcome.Retry)
        assertEquals(MonthEditState.SaveResult.Retry, state.saveResult)
        assertEquals(body, state.pending)
    }

    @Test fun aPartialSaveDropsTheStepsAndRepeatSameKeepsTheBody() {
        val (partial, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        partial.beginSave()
        partial.settle(MonthSaveOutcome.CheckAgain(listOf(MonthSaveStatus("sun1", "saved"), MonthSaveStatus("sun15", "notSaved"))))
        val result = partial.saveResult as MonthEditState.SaveResult.Partial
        assertEquals(listOf("Domingo 1 nov: guardado", "Domingo 15 nov: no se guardó"), result.lines)
        assertEquals("Se guardaron 1 de 2.", result.headline)
        assertFalse(result.rereadLater)
        assertTrue(partial.steps.isEmpty())
        assertNull(partial.pending)

        val (unfinished, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        val body = unfinished.beginSave()!!
        unfinished.settle(MonthSaveOutcome.RepeatSame(listOf(MonthSaveStatus("sun1", "saved"), MonthSaveStatus("sun15", "pending"))))
        assertTrue(unfinished.saveResult is MonthEditState.SaveResult.Unfinished)
        assertEquals(body, unfinished.resendSave())
    }

    @Test fun aFailedRereadAfterASaveNeverBringsTheDraftBack() {
        val (state, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        assertNotNull(state.beginSave())
        state.settle(MonthSaveOutcome.CheckAgain(listOf(MonthSaveStatus("sun1", "saved"), MonthSaveStatus("sun15", "notSaved"))))
        // The month re-opens from stored, and that read fails.
        state.forgetBoards()
        val ticket = state.begin(emptyList())!!
        state.land(ticket, MonthCheckOutcome.Failed)
        assertTrue(state.steps.isEmpty())
        assertNull(state.board)
        assertTrue(state.openFailed)
        assertFalse(state.canSave)
        // «Intentar de nuevo» reads it again from stored.
        val retry = state.begin(state.steps)!!
        state.land(retry, MonthEditJson.answer())
        assertFalse(state.openFailed)
        assertTrue(state.steps.isEmpty())
    }

    @Test fun aFailedUndoStillPutsTheDraftBack() {
        val steps = listOf(place("sun15", "bgv", "a"))
        val (state, _) = landed(steps, MonthEditJson.answer())
        val ticket = state.begin(state.undoing)!!
        state.land(ticket, MonthCheckOutcome.Failed)
        assertEquals(steps, state.steps)
        assertNotNull(state.board)
    }

    @Test fun aHeaderStepKeepsItsOtherFieldsWhenMerged() {
        val state = MonthEditState("2026-11", "2026-11-01")
        state.begin(state.withHeader(MonthHeader("esp18", name = "Vigilia")))
        val next = state.header("esp18")!!.copy(countsForFairness = true)
        val steps = state.withHeader(next)
        assertEquals(1, steps.size)
        val merged = (steps[0].edits[0] as MonthEdit.Header).header
        assertEquals("Vigilia", merged.name)
        assertEquals(true, merged.countsForFairness)
    }

    @Test fun theImmediateWritesWaitForAnEmptyDraft() {
        assertTrue(landed(emptyList(), MonthEditJson.answer()).first.canWriteNow)
        assertFalse(landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer()).first.canWriteNow)
    }

    @Test fun aLateLookupIsDropped() {
        val state = MonthEditState("2026-11", "2026-11-01")
        val first = state.beginLookup()
        state.closeLookup()
        assertNull(state.landLookup(first, MonthEditJson.answer()))
        val second = state.beginLookup()
        assertNotNull(state.landLookup(second, MonthEditJson.answer()))
    }

    @Test fun fillAndCopyEditsReadOnlyPlainOps() {
        val edits = listOf(json("{\"op\":\"place\",\"service\":\"esp18\",\"row\":\"coro\",\"member\":\"x\"}"))
        assertEquals(listOf<MonthEdit>(MonthEdit.Place("esp18", "coro", "x", false)), MonthCheckAnswer.plainEdits(edits))
        assertNull(MonthCheckAnswer.plainEdits(listOf(json("{\"op\":\"header\",\"service\":\"a\"}"))))
    }

    @Test fun thePreviewDrawsAStepOverTheCleanBoard() {
        val (state, _) = landed(emptyList(), MonthEditJson.answer())
        val anel = "6846Dh98wFZRF_zp45dKbw"
        state.begin(listOf(MonthStep(MonthStep.Kind.Seat, listOf(MonthEdit.Place("sun1", "coro", anel)))))
        val shown = state.shown!!
        assertEquals(setOf(MonthCell("sun1", "coro")), shown.revising)
        assertTrue(shown.board.service("sun1")!!.seats.first { it.row == "coro" }.members.any { it.token == anel })
        // Someone nobody named cannot be drawn: the landed board shows.
        state.begin(listOf(place("sun1", "coro", "nobody")))
        assertEquals(emptySet<MonthCell>(), state.shown!!.revising)
    }

    @Test fun whoIsToldAndWhatTheConfirmationLists() {
        val (state, _) = landed(listOf(place("sun15", "bgv", "a")), MonthEditJson.answer())
        assertEquals(state.changes.map { it.service }.toSet(), state.confirmationGroups.map { it.id }.toSet())
        val order = state.board!!.services.map { it.service }
        assertEquals(state.confirmationGroups.map { it.id }, state.confirmationGroups.map { it.id }.sortedBy { order.indexOf(it) })
        assertTrue(state.notified.all { n -> state.board!!.services.first { it.label == n.label }.published })
        assertEquals(state.changes.associate { it.service to it.lines.size }, state.changedServices)
    }

    // MARK: The controller

    private class Rig(today: String = "2026-11-01") {
        val checks = mutableListOf<String>()
        val replies = ArrayDeque<MonthCheckOutcome>()
        val saves = mutableListOf<String>()
        val saveReplies = ArrayDeque<MonthSaveOutcome>()
        val creates = mutableListOf<String>()
        val createReplies = ArrayDeque<MonthCreateOutcome>()
        val swaps = mutableListOf<String>()
        val swapReplies = ArrayDeque<MonthSwapOutcome>()
        val deleteChecks = mutableListOf<String>()
        val deleteCheckReplies = ArrayDeque<MonthDeletesCheckOutcome>()
        val deletes = mutableListOf<String>()
        val deleteReplies = ArrayDeque<MonthDeleteOutcome>()
        val fairnessReplies = ArrayDeque<MonthFairnessOutcome>()
        val registers = mutableListOf<String>()
        val registerReplies = ArrayDeque<MonthRegisterOutcome>()
        val changed = mutableListOf<AppToast?>()
        val pauses = mutableListOf<Long>()
        val controller = MonthEditController(
            today,
            MonthEditController.Calls(
                check = { checks.add(it); replies.removeFirstOrNull() ?: MonthCheckOutcome.Failed },
                save = { saves.add(it); saveReplies.removeFirstOrNull() ?: MonthSaveOutcome.Unknown(emptyList()) },
                create = { creates.add(it); createReplies.removeFirstOrNull() ?: MonthCreateOutcome.Unknown },
                swap = { swaps.add(it); swapReplies.removeFirstOrNull() ?: MonthSwapOutcome.Unknown },
                deletesCheck = { deleteChecks.add(it); deleteCheckReplies.removeFirstOrNull() ?: MonthDeletesCheckOutcome.Failed },
                delete = { deletes.add(it); deleteReplies.removeFirstOrNull() ?: MonthDeleteOutcome.RepeatSame },
                fairness = { fairnessReplies.removeFirstOrNull() ?: MonthFairnessOutcome.Failed },
                register = { registers.add(it); registerReplies.removeFirstOrNull() ?: MonthRegisterOutcome.Unknown },
                changed = { changed.add(it) },
            ),
            pause = { pauses.add(it) },
        )
        val s get() = controller.state.value

        fun sentEdits(index: Int): JsonArray = BackstageJson.parseToJsonElement(checks[index]).jsonObject["edits"]!!.jsonArray
        fun board(): MonthBoard = s.edit.board!!

        suspend fun opened() {
            replies.add(MonthEditJson.answer())
            controller.check(emptyList())
        }
    }

    private val clean get() = MonthEditJson.answer(removing = listOf("changes"))

    @Test fun theMonthOpensFromStoredAndAStepIsChecked() = runBlocking {
        val r = Rig()
        assertEquals("2026-11", r.s.month)
        assertEquals(listOf("2026-11", "2026-12", "2027-01", "2027-02"), r.controller.months)
        assertEquals("Noviembre", r.controller.monthLabel("2026-11"))
        r.opened()
        assertEquals(json("{\"month\":\"2026-11\",\"edits\":[]}"), json(r.checks[0]))
        assertNotNull(r.s.edit.board)
        assertFalse("no steps, nothing to show on the bar", r.s.showsBar)
        r.replies.add(MonthEditJson.answer())
        assertTrue(r.controller.add(place("sun15", "bgv", "a")))
        assertEquals(1, r.s.taps)
        assertEquals(1, r.sentEdits(1).size)
        assertTrue(r.s.edit.canSave)
        assertTrue(r.s.showsBar)
        assertTrue(r.s.asksBeforeLeaving)
        assertEquals(MonthTap.Ask("2026-12"), MonthEditViews.monthTap(r.s, "2026-12"))
        // «Deshacer».
        r.replies.add(MonthEditJson.answer())
        r.controller.undo()
        assertEquals(0, r.sentEdits(2).size)
        assertEquals(MonthTap.Open("2026-12"), MonthEditViews.monthTap(r.s, "2026-12"))
        // Another month starts over.
        r.replies.add(MonthEditJson.answer())
        r.controller.open("2026-12")
        assertEquals("2026-12", r.s.month)
        assertEquals("2026-12", json(r.checks[3]).jsonObject["month"]!!.jsonPrimitive.content)
    }

    @Test fun aRefusedStepIsCheckedAgainWithoutItAndARuleAsksFirst() = runBlocking {
        val r = Rig()
        r.opened()
        r.replies.add(MonthEditJson.answer(refusal("index" to 0, "code" to "member_not_in_cell")))
        r.replies.add(MonthEditJson.answer())
        r.controller.add(place("sun15", "bgv", "a"))
        assertEquals(3, r.checks.size)
        assertEquals(0, r.sentEdits(2).size)
        assertEquals("Esa persona ya no está en ese lugar.", r.s.edit.notice)
        // A rule on the last step opens the state's question; «Sí» sends it forced.
        r.replies.add(MonthEditJson.answer(refusal("index" to 0, "code" to "hard_rule", "sentence" to "Regla.")))
        r.controller.add(place("sun15", "lead", "b"))
        assertEquals(MonthSheet.Ask, r.s.sheet)
        r.replies.add(MonthEditJson.answer())
        r.controller.answerAsk(true)
        assertNull(r.s.sheet)
        assertEquals(JsonPrimitive(true), r.sentEdits(4).single().jsonObject["force"])
    }

    @Test fun thePickerAsksWithTheLeavingPersonOutAndARuleAsksBeforeTheStep() = runBlocking {
        val r = Rig()
        r.opened()
        val service = r.board().service("sun1")!!
        val lead = service.seats.first { it.row == "lead" }
        val carla = lead.members.first()
        r.replies.add(MonthEditJson.lookupAnswer("seat"))
        r.controller.change(MonthPersonOpen(service, lead, carla))
        val sent = json(r.checks[1]).jsonObject
        assertEquals(json("{\"service\":\"sun1\",\"row\":\"lead\"}"), sent["seat"])
        assertEquals("the leaving person already out", "clear", r.sentEdits(1).single().jsonObject["op"]!!.jsonPrimitive.content)
        val open = (r.s.sheet as MonthSheet.Candidates).open
        assertEquals(carla, open.replacing)
        val candidates = r.s.candidates!!
        assertTrue(candidates.isNotEmpty())
        // A candidate with a rule asks first; «No» adds nothing.
        val ruled = candidates.first().copy(rule = "Regla.", blocked = null, load = 1)
        r.controller.pick(ruled, open)
        val question = (r.s.sheet as MonthSheet.Question).question
        assertEquals(MonthEditCopy.FORCE_TITLE, question.title)
        assertEquals("Poner a ${ruled.name} en Lead en lugar de Carla rompe una regla del planeador. Lleva 1 vez este mes.", question.lead)
        assertEquals(MonthStep.Kind.Replace, question.step.kind)
        assertNull("the picker's lookup is closed", r.s.candidates)
        r.controller.answerQuestion(question, false)
        assertEquals(2, r.checks.size)
        // «Sí» adds the replacement, forced.
        r.controller.pick(ruled, open)
        r.replies.add(MonthEditJson.answer())
        r.controller.answerQuestion((r.s.sheet as MonthSheet.Question).question, true)
        assertEquals(listOf("clear", "place"), r.sentEdits(2).map { it.jsonObject["op"]!!.jsonPrimitive.content })
        assertEquals(JsonPrimitive(true), r.sentEdits(2)[1].jsonObject["force"])
        // A blocked candidate does nothing.
        r.controller.pick(ruled.copy(blocked = "Ya está ahí"), open)
        assertEquals(3, r.checks.size)
    }

    @Test fun aFailedLookupClosesItsSheet() = runBlocking {
        val r = Rig()
        r.opened()
        val service = r.board().service("sun1")!!
        r.controller.openSeat(MonthSeatOpen.of(service, service.seats.first { it.row == "coro" }))
        assertNull(r.s.sheet)
        assertEquals(MonthEditCopy.CHECK_FAILED, r.s.edit.notice)
    }

    @Test fun targetsMoveAndAKnownRuleAsksWithTheStepForced() = runBlocking {
        val r = Rig()
        r.opened()
        val service = r.board().service("sun1")!!
        val lead = service.seats.first { it.row == "lead" }
        val open = MonthPersonOpen(service, lead, lead.members.first())
        r.replies.add(MonthEditJson.lookupAnswer("targets"))
        r.controller.openTargets(open)
        assertEquals(json("{\"member\":\"${open.member.token}\",\"row\":\"lead\"}"), json(r.checks[1]).jsonObject["targets"])
        assertTrue(r.s.sheet is MonthSheet.Targets)
        assertNotNull(r.s.targets)
        val target = MonthCheckAnswer.Target("sun8", "lead", rule = "Regla Y.")
        r.controller.move(open, target, null, false)
        val question = (r.s.sheet as MonthSheet.Question).question
        assertEquals(MonthEditCopy.MOVE_FORCE_TITLE, question.title)
        assertEquals("Llevar a Carla a domingo 8 nov rompe una regla del planeador.", question.lead)
        assertEquals(listOf<MonthEdit>(MonthEdit.Move(MonthSeatRef("sun1", "lead", open.member.token), "sun8", "lead", true)), question.step.edits)
        // «Reemplazarlo» with no rule goes straight in.
        r.replies.add(MonthEditJson.answer())
        r.controller.move(open, target.copy(rule = null), "occupant", true)
        assertEquals(listOf("clear", "move"), r.sentEdits(2).map { it.jsonObject["op"]!!.jsonPrimitive.content })
    }

    @Test fun aSaveThatLandedReadsTheMonthAgainAndTellsTheApp() = runBlocking {
        val r = Rig()
        r.opened()
        r.replies.add(MonthEditJson.answer())
        r.controller.add(place("sun15", "bgv", "a"))
        r.controller.present(MonthSheet.ConfirmSave)
        r.saveReplies.add(MonthEditJson.save(MonthEditJson.obj("saveAnswer").toString()))
        r.replies.add(clean)
        r.controller.save()
        assertEquals(MonthEditJson.obj("saveBody"), json(r.saves.single()))
        assertNull("the confirmation closes", r.s.sheet)
        assertEquals(listOf<AppToast?>(AppToast.good("Se guardaron 4 servicios")), r.changed)
        assertEquals("read again from stored", 0, r.sentEdits(2).size)
        assertTrue(r.s.edit.steps.isEmpty())
        assertTrue(r.s.edit.saveResult is MonthEditState.SaveResult.Done)
        assertFalse(MonthEditViews.bannerShows(r.s.edit.saveResult!!))
    }

    @Test fun anUnknownSaveResendsTheSameBodyOrDiscards() = runBlocking {
        val r = Rig()
        r.opened()
        r.replies.add(MonthEditJson.answer())
        r.controller.add(place("sun15", "bgv", "a"))
        r.controller.save()
        assertEquals(MonthEditState.SaveResult.Unknown, r.s.edit.saveResult)
        assertEquals(listOf(MonthEditViews.BannerAction.SaveAgain, MonthEditViews.BannerAction.DiscardPending), MonthEditViews.bannerActions(r.s.edit.saveResult!!))
        assertTrue(r.s.asksBeforeLeaving)
        r.saveReplies.add(MonthSaveOutcome.Retry)
        r.controller.resend()
        assertEquals("the SAME body", r.saves[0], r.saves[1])
        r.replies.add(clean)
        r.controller.discardPending()
        assertNull(r.s.edit.pending)
        assertTrue(r.s.edit.steps.isEmpty())
        assertEquals(0, r.sentEdits(2).size)
    }

    @Test fun aPartialSaveWithAnUnknownPartReadsAgainAfterAPause() = runBlocking {
        val r = Rig()
        r.opened()
        r.replies.add(MonthEditJson.answer())
        r.controller.add(place("sun15", "bgv", "a"))
        r.saveReplies.add(MonthSaveOutcome.CheckAgain(listOf(MonthSaveStatus("sun1", "saved"), MonthSaveStatus("sun15", "unknown"))))
        r.replies.add(clean)
        r.replies.add(clean)
        r.controller.save()
        assertEquals(listOf(10_000L), r.pauses)
        assertEquals("the reopen and one more read", 4, r.checks.size)
        val result = r.s.edit.saveResult as MonthEditState.SaveResult.Partial
        assertEquals("Se guardaron 1 de 2; de domingo 15 nov no sabemos todavía.", result.headline)
        assertEquals(listOf<AppToast?>(null), r.changed)
    }

    @Test fun aStaleSaveIsCheckedAgainWithTheSameSteps() = runBlocking {
        val r = Rig()
        r.opened()
        r.replies.add(MonthEditJson.answer())
        r.controller.add(place("sun15", "bgv", "a"))
        r.saveReplies.add(MonthSaveOutcome.Stale(listOf("sun15")))
        r.controller.save()
        assertEquals(listOf(MonthEditViews.BannerAction.CheckAgain, MonthEditViews.BannerAction.Discard), MonthEditViews.bannerActions(r.s.edit.saveResult!!))
        r.replies.add(MonthEditJson.answer())
        r.controller.checkAgain()
        assertNull(r.s.edit.saveResult)
        assertEquals(1, r.sentEdits(2).size)
    }

    @Test fun copyAndFillBecomeOneStepToReview() = runBlocking {
        val r = Rig()
        r.opened()
        val service = r.board().service("sun1")!!
        val bass = service.seats.first { it.row == "instrumento:Bass" }
        r.replies.add(MonthEditJson.lookupAnswer("copy"))
        r.controller.copy(service, bass)
        val open = (r.s.sheet as MonthSheet.Copy).open
        assertEquals("Bass de domingo 1 nov", open.label)
        assertTrue(open.edits.isNotEmpty())
        r.replies.add(MonthEditJson.answer())
        r.controller.confirmCopy(open)
        assertEquals(MonthStep.Kind.Copy, r.s.edit.steps.single().kind)

        r.replies.add(MonthEditJson.answer())
        r.controller.undo()
        r.replies.add(MonthEditJson.lookupAnswer("fill"))
        r.replies.add(MonthEditJson.answer())
        r.controller.fill(listOf("esp18"))
        assertEquals(MonthStep.Kind.Fill, r.s.edit.steps.single().kind)
        assertTrue(r.s.info!!.startsWith("Propuesta lista: revisa y guarda."))
    }

    @Test fun theHeaderSheetMergesOnlyWhatChangedAndAnotherMonthLeavesTheDraft() = runBlocking {
        val r = Rig()
        r.opened()
        val special = r.board().service("esp18")!!
        val form = MonthHeaderForm.of(special)
        assertTrue(form.valid(special))
        assertFalse(form.copy(time = "7pm").valid(special))
        assertFalse(form.copy(name = " ").valid(special))
        val renamed = form.copy(name = "Vigilia ")
        assertEquals(MonthHeaderForm.Done.Header(MonthHeader("esp18", name = "Vigilia")), renamed.done(special, r.s.edit, r.s.month))
        r.replies.add(MonthEditJson.answer())
        r.controller.headerDone(special, renamed)
        assertEquals(MonthStep.Kind.Header, r.s.edit.steps.single().kind)
        // A date in another month waits for an empty draft.
        val moved = form.copy(date = "2026-12-09")
        assertEquals(MonthHeaderForm.Done.Info(MonthEditCopy.finishFirst(1, "moverlo a otro mes")), moved.done(special, r.s.edit, r.s.month))
        val empty = MonthEditState("2026-11", "2026-11-01")
        assertEquals(MonthHeaderForm.Done.MoveMonth("2026-12-09"), moved.done(special, empty, "2026-11"))
        // The days a Sunday may move to: Sundays from today, the taken ones left out, the stored date always there.
        val sunday = r.board().service("sun8")!!
        val days = MonthHeaderForm.choices(sunday, r.board(), r.controller.months, "2026-11-01")
        assertTrue(days.all { MonthCalendar.weekday(it) == 0 })
        assertFalse("sun15 holds it", "2026-11-15" in days)
        assertTrue(sunday.storedDate in days)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin"
        transport.enqueue("$base/month-edits/check", ScriptedTransport.Reply(200, MonthEditJson.answerJson()))
        transport.enqueue("$base/month-edits/save", ScriptedTransport.Reply(200, MonthEditJson.obj("saveAnswer").toString()))
        transport.enqueue("$base/month-services", ScriptedTransport.Reply(200, MonthEditJson.obj("createAnswer").toString()))
        transport.enqueue("$base/month-swaps", ScriptedTransport.Reply(200, MonthEditJson.obj("swapAnswer").toString()))
        transport.enqueue("$base/month-deletes/check", ScriptedTransport.Reply(200, MonthEditJson.obj("deletesCheckAnswer").toString()))
        transport.enqueue("$base/month-deletes/delete", ScriptedTransport.Reply(200, MonthEditJson.obj("deleteAnswer").toString()))
        transport.enqueue("$base/fairness", ScriptedTransport.Reply(200, MonthEditJson.obj("fairnessAnswer").toString()))
        transport.enqueue("$base/fairness/register", ScriptedTransport.Reply(200, MonthEditJson.obj("registerAnswer").toString()))
        val client = adminApi(transport)
        assertTrue(client.monthEditCheck("{}") is MonthCheckOutcome.Answer)
        assertTrue(client.monthEditSave("{}") is MonthSaveOutcome.Done)
        assertEquals(MonthCreateOutcome.Created("new-1", false), client.monthCreate("{}"))
        assertEquals(MonthSwapOutcome.Done, client.monthSwap("{}"))
        assertTrue(client.monthDeletesCheck("{}") is MonthDeletesCheckOutcome.Listed)
        assertEquals(MonthDeleteOutcome.Done(1), client.monthDelete("{}"))
        assertTrue(client.monthFairness("2026-11") is MonthFairnessOutcome.Loaded)
        assertEquals(MonthRegisterOutcome.Done, client.monthRegister("{}"))
        assertEquals("month=2026-11", java.net.URI(transport.requests("$base/fairness").single().url).query)
        assertEquals("GET", transport.requests("$base/fairness").single().method)
        for (path in listOf("month-edits/check", "month-edits/save", "month-services", "month-swaps", "month-deletes/check", "month-deletes/delete", "fairness/register")) {
            val request = transport.requests("$base/$path").single()
            assertEquals(path, "POST", request.method)
            assertEquals(path, 75_000L, request.timeoutMillis)
        }
        // Lost answers: a check writes nothing; a write may have landed, and is never repeated here.
        assertEquals(MonthCheckOutcome.Failed, client.monthEditCheck("{}"))
        assertEquals(MonthSaveOutcome.Unknown(emptyList()), client.monthEditSave("{}"))
        assertEquals(MonthCreateOutcome.Unknown, client.monthCreate("{}"))
        assertEquals(MonthSwapOutcome.Unknown, client.monthSwap("{}"))
        assertEquals(MonthDeletesCheckOutcome.Failed, client.monthDeletesCheck("{}"))
        assertEquals(MonthDeleteOutcome.RepeatSame, client.monthDelete("{}"))
        assertEquals(MonthFairnessOutcome.Failed, client.monthFairness("2026-11"))
        assertEquals(MonthRegisterOutcome.Unknown, client.monthRegister("{}"))
        assertEquals("each write went once", 2, transport.requests("$base/month-swaps").size)
    }
}
