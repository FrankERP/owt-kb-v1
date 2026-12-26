package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// A-M1 («Generar mes»), the iPhone's MonthPlanTests.swift case for case: the weekend rule against the planner's
// (native/contract/month-plan-bodies.json), the form, the wire, and every row of the spec's two D5 tables; plus the
// screen's pure pieces, the controller and the doors.

internal object MonthPlanJson {
    val contract: JsonObject by lazy { contract("month-plan-bodies.json") }

    fun door(key: String): ByteArray = contract["door"]!!.jsonObject[key]!!.toString().encodeToByteArray()

    fun solved(key: String): MonthSolveOutcome = MonthSolveOutcome.from(200, door(key))
    fun applied(key: String): MonthApplyOutcome = MonthApplyOutcome.from(200, door(key))

    fun refusal(code: String, detail: String? = null, retry: Boolean? = null, reasons: List<String>? = null, next: String? = null) =
        MonthRefusal(code, detail, retry, reasons, next)

    /** A state with the fixture's stored plan landed. */
    fun planned(current: String = "2026-12"): MonthPlanState {
        val state = MonthPlanState(current)
        val started = state.beginSolve()!!
        state.solveLanded(solved("solveStored"), started.ticket)
        return state
    }
}

class MonthPlanTest {
    private fun bytes(text: String) = text.encodeToByteArray()

    // MARK: The card's rows

    @Test fun plannedRolesPutEachSeatOnItsOwnRow() {
        val service = PlannedService(
            "Domingo 10 de enero", "2027-01-10", "sunday_role", true,
            lead = listOf("Anel"), bgv = listOf("Sara", "Luli"), coro = emptyList(),
            instruments = listOf(SeatPerson("Keys", "Mau"), SeatPerson("EG", "Luis"), SeatPerson("EG", "Beto")),
            foh = listOf(SeatPerson("Console", "Dani")),
        )
        val sections = PlannedRoles.sections(service, listOf("Coro", "Bass", "Video"), setOf("Video"))
        assertEquals(listOf("voces", "banda", "cabina"), sections.map { it.id })
        assertEquals(
            listOf(PlannedRoles.Row("Lead", listOf("Anel"), 0), PlannedRoles.Row("BGV", listOf("Sara", "Luli"), 0), PlannedRoles.Row("Coro", emptyList(), 1)),
            sections[0].rows,
        )
        assertEquals(
            listOf(PlannedRoles.Row("Keys", listOf("Mau"), 0), PlannedRoles.Row("EG", listOf("Luis", "Beto"), 0), PlannedRoles.Row("Bass", emptyList(), 1)),
            sections[1].rows,
        )
        assertEquals(listOf(PlannedRoles.Row("Console", listOf("Dani"), 0), PlannedRoles.Row("Video", emptyList(), 1)), sections[2].rows)
    }

    @Test fun plannedRolesCountRepeatedEmptySeatsBesidePeople() {
        val service = PlannedService("Sábado", "2027-01-09", "saturday_role", true, bgv = listOf("Sara"))
        val sections = PlannedRoles.sections(service, listOf("BGV", "BGV", "Lead"))
        assertEquals(listOf(PlannedRoles.Row("Lead", emptyList(), 1), PlannedRoles.Row("BGV", listOf("Sara"), 2)), sections[0].rows)
    }

    @Test fun plannedRolesLeaveOutEmptySections() {
        val service = PlannedService("Noche", "2027-01-06", "special_role", true, lead = listOf("Frank"))
        val sections = PlannedRoles.sections(service, listOf("bgv"))
        assertEquals(listOf("voces"), sections.map { it.id })
        assertEquals(listOf("Lead", "BGV"), sections[0].rows.map { it.label })
        assertEquals(1, sections[0].rows[1].open)
    }

    // MARK: The calendar and the form

    @Test fun weekendsAreThePlannersOwn() {
        val weekends = MonthPlanJson.contract["weekends"]!!.jsonObject
        assertEquals(24, weekends.size)
        for ((month, dates) in weekends) {
            val mine = MonthCalendar.weekends(month)
            assertEquals(month, dates.jsonObject["sundays"]!!.jsonArray.map { it.jsonPrimitive.content }, mine.sundays)
            assertEquals(month, dates.jsonObject["saturdays"]!!.jsonArray.map { it.jsonPrimitive.content }, mine.saturdays)
        }
        assertEquals("2027-01", MonthCalendar.add("2026-12", 1))
        assertEquals("Enero 2027", MonthCalendar.label("2027-01", "2026-12"))
        assertEquals("Diciembre", MonthCalendar.label("2026-12", "2026-12"))
    }

    @Test fun theFormStartsWithEveryWeekendAndResetsOnAChange() {
        var form = MonthPlanForm("2026-12")
        assertEquals(listOf("2026-12", "2027-01", "2027-02", "2027-03"), form.choices)
        assertEquals(listOf("2027-01"), form.horizon)
        assertEquals(10, form.serviceCount)
        form = form.toggle("2027-01-03")
        form = form.add(MonthPlanSpecial("2027-01-06", "  Reyes  "))
        assertEquals(10, form.serviceCount)
        assertEquals("Reyes", form.specials.first().name)
        form = form.toggle("2027-01-05") // a Tuesday: not a weekend date, ignored
        assertTrue(form.isIncluded("2027-01-05"))

        form = form.chooseLength(2)
        assertEquals(listOf("2027-01", "2027-02"), form.horizon)
        assertTrue(form.excluded.isEmpty())
        assertTrue(form.specials.isEmpty())
        form = form.toggle("2027-02-27")
        form = form.choose("2027-03")
        assertTrue(form.excluded.isEmpty())
        form = form.choose("2027-09") // not offered
        assertEquals("2027-03", form.first)
    }

    @Test fun specialsAreBounded() {
        var form = MonthPlanForm("2026-12")
        form = form.add(MonthPlanSpecial("2027-02-01", "Fuera"))
        form = form.add(MonthPlanSpecial("2027-01-07", "   "))
        form = form.add(MonthPlanSpecial("2027-01-07", "x".repeat(81)))
        assertTrue(form.specials.isEmpty())
        for (day in 1..12) form = form.add(MonthPlanSpecial("2027-01-%02d".format(day), "E$day"))
        assertEquals(MonthPlanForm.MAX_SPECIALS, form.specials.size)
        assertFalse(form.canAddSpecial)
        val first = form.specials.first()
        assertEquals(MonthPlanForm.MAX_SPECIALS - 1, form.remove(first.id).specials.size)
    }

    @Test fun theBodySendsOnlyWhatChanged() {
        var form = MonthPlanForm("2026-12")
        assertEquals(listOf("month"), form.request.json().keys.sorted())
        form = form.chooseLength(2).toggle("2027-01-03").toggle("2027-02-27")
            .add(MonthPlanSpecial("2027-01-07", "Bautizos", true))
            .add(MonthPlanSpecial("2027-01-08", "Ayuno"))
        val json = form.request.json()
        assertEquals(2, json["months"]!!.jsonPrimitive.int)
        assertEquals(listOf("2027-01-03"), json["excludeSundays"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(listOf("2027-02-27"), json["excludeSaturdays"]!!.jsonArray.map { it.jsonPrimitive.content })
        val specials = json["specials"]!!.jsonArray
        assertEquals(2, specials.size)
        assertEquals(true, specials[0].jsonObject["countsForFairness"]!!.jsonPrimitive.boolean)
        assertNull(specials[1].jsonObject["countsForFairness"])
    }

    @Test fun theSolveRequestIsTheContracts() {
        // The fixture's `solveRequest` is what the server's door reads: the same keys the phone sends.
        val request = MonthPlanJson.contract["solveRequest"]?.jsonObject ?: return
        val month = request["month"]?.jsonPrimitive?.content ?: return
        val form = MonthPlanForm(MonthCalendar.add(month, -1))
        assertEquals(month, form.request.json()["month"]!!.jsonPrimitive.content)
    }

    // MARK: The wire

    @Test fun theDoorsAnswersDecode() {
        val plan = (MonthPlanJson.solved("solveStored") as MonthSolveOutcome.Plan).answer
        assertEquals("0123456789abcdefghjkmnpqrs", plan.handle)
        assertEquals(1, plan.creatable.size)
        assertEquals(listOf(SeatPerson("Bajo", "Carla")), plan.services[0].instruments)
        assertEquals(listOf("Coro"), plan.unfilled(plan.services[0]))
        assertEquals("solve_refused", (MonthPlanJson.solved("solveRefused") as MonthSolveOutcome.Refused).refusal.code)
        val a = (MonthPlanJson.applied("applyNothingPending") as MonthApplyOutcome.Answer).answer
        assertNull(a.recordsSaved)
        assertNull(a.retry)
        val partial = (MonthPlanJson.applied("applyPartial") as MonthApplyOutcome.Answer).answer
        assertEquals(listOf("Beto no puede tener BGV y Bajo a la vez."), partial.services.mapNotNull { it.clash })
        assertEquals("stale_revision", partial.services[1].code)
        assertTrue(MonthPlanJson.applied("applyRefused") is MonthApplyOutcome.Refused)
    }

    @Test fun statusesOutsideTheAnswerSettle() {
        assertEquals(MonthSolveOutcome.Failed, MonthSolveOutcome.from(200, bytes("{")))
        assertEquals(MonthSolveOutcome.Failed, MonthSolveOutcome.from(503, ByteArray(0)))
        assertEquals(MonthSolveOutcome.Forbidden, MonthSolveOutcome.from(403, ByteArray(0)))
        assertEquals(MonthSolveOutcome.Invalid, MonthSolveOutcome.from(400, ByteArray(0)))
        assertEquals(MonthApplyOutcome.Unknown, MonthApplyOutcome.from(200, bytes("{\"ok\":true}")))
        assertEquals(MonthApplyOutcome.Unknown, MonthApplyOutcome.from(504, ByteArray(0)))
        assertEquals(MonthApplyOutcome.Forbidden, MonthApplyOutcome.from(403, ByteArray(0)))
        assertEquals(MonthApplyOutcome.Invalid, MonthApplyOutcome.from(404, ByteArray(0)))
    }

    // MARK: The solve (D5's first table)

    @Test fun onlyTheNewestSolveLands() {
        val state = MonthPlanState("2026-12")
        val first = state.beginSolve()!!
        assertNull("one solve at a time", state.beginSolve())
        state.solveLanded(MonthSolveOutcome.Failed, first.ticket + 1)
        assertTrue(state.solving)
        state.solveLanded(MonthPlanJson.solved("solveStored"), first.ticket)
        assertFalse(state.solving)
        assertNotNull(state.plan)
    }

    @Test fun everySolveAnswerHasItsScreen() {
        fun settle(outcome: MonthSolveOutcome): MonthPlanState.SolveProblem? {
            val state = MonthPlanState("2026-12")
            val started = state.beginSolve() ?: return null
            state.solveLanded(outcome, started.ticket)
            return state.problem
        }
        fun refused(code: String, detail: String? = null, retry: Boolean? = null, reasons: List<String>? = null) =
            MonthSolveOutcome.Refused(MonthPlanJson.refusal(code, detail, retry, reasons))
        assertEquals(
            MonthPlanState.SolveProblem(MonthPlanCopy.SOLVE_REFUSED, listOf("Una regla nombra a nadie."), true),
            settle(refused("solve_refused", retry = false, reasons = listOf("Una regla nombra a nadie."))),
        )
        assertEquals(
            MonthPlanState.SolveProblem(MonthPlanCopy.SOLVE_FAILED, listOf("No encontró un plan dentro de su límite."), false),
            settle(refused("solve_failed", retry = false, reasons = listOf("No encontró un plan dentro de su límite."))),
        )
        assertEquals(true, settle(refused("solve_failed", retry = true))?.retry)
        assertEquals(MonthPlanState.SolveProblem(MonthPlanCopy.SOLVE_RETRYABLE, retry = true), settle(refused("integrity_conflict", "sources", retry = true)))
        assertEquals(MonthPlanState.SolveProblem(MonthPlanCopy.SOLVE_RETRYABLE, retry = true), settle(refused("time_budget", retry = true)))
        assertEquals(MonthPlanCopy.NO_COLUMNS, settle(refused("invalid_request", "no_columns"))?.line)
        assertEquals(MonthPlanCopy.SOLVE_INVALID, settle(refused("invalid_request", "month"))?.line)
        assertEquals(MonthPlanCopy.ENGINE, settle(refused("integrity_conflict", "engine_not_v3"))?.line)
        assertEquals(MonthPlanState.SolveProblem(MonthPlanCopy.SOLVE_NETWORK, retry = true), settle(MonthSolveOutcome.Failed))
        assertEquals(MonthPlanCopy.FORBIDDEN, settle(MonthSolveOutcome.Forbidden)?.line)
        assertEquals(MonthPlanCopy.SOLVE_INVALID, settle(MonthSolveOutcome.Invalid)?.line)
    }

    @Test fun thePlansOutcomes() {
        assertNotNull(MonthPlanJson.planned().plan?.handle)
        val state = MonthPlanState("2026-12")
        val started = state.beginSolve()!!
        val stored = (MonthPlanJson.solved("solveStored") as MonthSolveOutcome.Plan).answer
        val failed = stored.copy(outcome = "store_failed", proposal = null, expiresAt = null, unfilled = emptyList())
        state.solveLanded(MonthSolveOutcome.Plan(failed), started.ticket)
        assertNull(state.plan?.handle)
        assertNull("nothing to create without a stored proposal", state.beginCreate())
    }

    // MARK: The create (D5's second table)

    @Test fun aCompleteCreateEndsAndClearsPending() {
        val state = MonthPlanJson.planned()
        val handle = state.beginCreate()!!
        assertEquals(handle, state.pending)
        assertFalse(state.canEdit)
        assertNull(state.createLanded(MonthPlanJson.applied("applyComplete")))
        assertEquals(MonthPlanState.CreateEnd.Done, state.create?.end)
        assertNull(state.pending)
        assertEquals(2, state.create?.createdCount)
    }

    @Test fun theAutomaticContinueStopsAfterThreeCalls() {
        val state = MonthPlanJson.planned()
        val handle = state.beginCreate()!!
        val progress = MonthPlanJson.applied("applyInProgress")
        assertEquals(handle, state.createLanded(progress))
        assertEquals(handle, state.createLanded(progress))
        assertNull("the third call in a row asks the admin", state.createLanded(progress))
        assertEquals(MonthPlanState.CreateEnd.Again(MonthPlanCopy.CONTINUE_NEEDED), state.create?.end)
        assertEquals(handle, state.pending)
        assertEquals(handle, state.continueCreate())
        assertEquals("a tap starts a new run of three", handle, state.createLanded(progress))
        assertNull(state.createLanded(MonthPlanJson.applied("applyComplete")))
        assertEquals(MonthPlanState.CreateEnd.Done, state.create?.end)
    }

    @Test fun everyCreateAnswerHasItsScreen() {
        fun settle(outcome: MonthApplyOutcome): MonthPlanState {
            val state = MonthPlanJson.planned()
            assertNotNull(state.beginCreate())
            state.createLanded(outcome)
            return state
        }
        fun refused(code: String, detail: String? = null, retry: Boolean? = null, next: String? = null) =
            MonthApplyOutcome.Refused(MonthPlanJson.refusal(code, detail, retry, next = next))
        val again = listOf(
            refused("record_unknown", retry = true, next = "apply_schedule") to MonthPlanCopy.RETRY_SAFE,
            refused("read_failed", retry = true) to MonthPlanCopy.RETRY_SAFE,
            refused("integrity_conflict", "sources", retry = true) to MonthPlanCopy.RETRY_SAFE,
            refused("outcome_unknown") to MonthPlanCopy.UNKNOWN,
            MonthApplyOutcome.Unknown to MonthPlanCopy.UNKNOWN,
        )
        for ((outcome, line) in again) {
            val state = settle(outcome)
            assertEquals("$outcome", MonthPlanState.CreateEnd.Again(line), state.create?.end)
            assertNotNull("$outcome keeps the proposal", state.pending)
        }
        val regenerate = listOf(
            MonthPlanJson.applied("applyPartial") to MonthPlanCopy.PARTIAL,
            MonthPlanJson.applied("applyNothingPending") to MonthPlanCopy.PARTIAL,
            refused("stale_revision", "rules_changed", next = "solve_month") to MonthPlanCopy.RULES_CHANGED,
            refused("integrity_conflict", "target_lost", next = "solve_month") to MonthPlanCopy.TARGET_LOST,
            refused("integrity_conflict", "past", next = "solve_month") to MonthPlanCopy.HORIZON_GONE,
            refused("integrity_conflict", "ceiling", next = "solve_month") to MonthPlanCopy.HORIZON_GONE,
            refused("integrity_conflict", "outside_horizon", next = "solve_month") to MonthPlanCopy.HORIZON_GONE,
            refused("invalid_request", "seat_clash") to MonthPlanCopy.SEAT_CLASH,
            refused("record_refused", "month_has_services", next = "solve_month") to MonthPlanCopy.MONTH_HAS_SERVICES,
            refused("record_refused", "tipo_mismatch", next = "solve_month") to MonthPlanCopy.TEAM_CHANGED,
            refused("record_refused", "invalid", next = "solve_month") to MonthPlanCopy.RECORD_REFUSED,
            refused("not_found", "proposal") to MonthPlanCopy.EXPIRED,
            refused("invalid_request", "waivers") to MonthPlanCopy.CREATE_FAILED,
            refused("stale_revision", "superseded") to MonthPlanCopy.SUPERSEDED,
            refused("server_error") to MonthPlanCopy.CREATE_FAILED,
            refused("forbidden", "no_principal") to MonthPlanCopy.CREATE_FAILED,
            refused("integrity_conflict", "engine_not_v3") to MonthPlanCopy.CREATE_FAILED,
            MonthApplyOutcome.Invalid to MonthPlanCopy.CREATE_FAILED,
            MonthApplyOutcome.Forbidden to MonthPlanCopy.FORBIDDEN,
        )
        for ((outcome, line) in regenerate) {
            val state = settle(outcome)
            assertEquals("$outcome", MonthPlanState.CreateEnd.Regenerate(line), state.create?.end)
            assertNull("$outcome clears the proposal", state.pending)
        }
    }

    @Test fun regenerateStartsANewSolveFromTheSameForm() {
        val state = MonthPlanJson.planned()
        state.form = state.form.toggle("2027-01-03")
        assertNotNull(state.beginCreate())
        assertNull("not while a call is on its way", state.regenerate())
        state.createLanded(MonthApplyOutcome.Unknown)
        val handle = state.pending!!
        val again = state.regenerate()!!
        assertEquals(listOf("2027-01-03"), again.request.excludeSundays)
        assertTrue(state.solving)
        assertEquals("the create stays until a new plan lands", handle, state.pending)
        assertNull("no «Continuar» while the new solve is on its way", state.continueCreate())

        // A failed new solve keeps the earlier create, its rows and «Continuar».
        state.solveLanded(MonthSolveOutcome.Failed, again.ticket)
        assertNotNull(state.plan)
        assertEquals(handle, state.pending)
        assertEquals(MonthPlanCopy.SOLVE_NETWORK, state.problem?.line)
        assertNotNull(state.continueCreate())
        state.createLanded(MonthApplyOutcome.Unknown)

        // A new plan replaces it.
        val third = state.regenerate()!!
        state.solveLanded(MonthPlanJson.solved("solveStored"), third.ticket)
        assertNull(state.create)
        assertNull(state.pending)
        assertNull(state.problem)
    }

    @Test fun aFailedFirstSolveShowsTheForm() {
        val state = MonthPlanState("2026-12")
        val started = state.beginSolve()!!
        state.solveLanded(MonthSolveOutcome.Refused(MonthPlanJson.refusal("solve_failed", retry = true)), started.ticket)
        assertNull(state.plan)
        assertNotNull(state.problem)
    }

    @Test fun everyCodeOfTheFixtureHasItsWords() {
        val partial = (MonthPlanJson.applied("applyPartial") as MonthApplyOutcome.Answer).answer
        for (row in partial.services) assertFalse(MonthPlanCopy.status(row.status).isEmpty())
        assertEquals("Sin confirmar", MonthPlanCopy.status("nuevo"))
        val r = (MonthPlanJson.applied("applyRefused") as MonthApplyOutcome.Refused).refusal
        assertEquals(MonthPlanCopy.RULES_CHANGED, MonthPlanCopy.apply(r))
    }

    // MARK: The screen's pure pieces

    @Test fun theBarFollowsTheState() {
        val form = MonthPlanState("2026-12")
        assertEquals(MonthPlanScreen.Bar.Form("10 servicios por planear", true), MonthPlanScreen.bar(form))
        form.beginSolve()
        assertEquals(MonthPlanScreen.Bar.Solving, MonthPlanScreen.bar(form))

        val state = MonthPlanJson.planned()
        assertEquals(MonthPlanScreen.Bar.Plan(emptyList(), MonthPlanScreen.Primary.Create("Crear 1 borrador")), MonthPlanScreen.bar(state))
        assertEquals("Propuesta del solver para Enero 2027. Los servicios ya guardados se respetan tal cual.", MonthPlanScreen.subtitle(state))
        state.beginCreate()
        assertEquals(MonthPlanScreen.Bar.Creating, MonthPlanScreen.bar(state))
        state.createLanded(MonthPlanJson.applied("applyComplete"))
        assertEquals(MonthPlanScreen.Bar.Done("Listo: 2 borradores creados."), MonthPlanScreen.bar(state))

        val stored = (MonthPlanJson.solved("solveStored") as MonthSolveOutcome.Plan).answer
        assertEquals(MonthPlanCopy.STORE_FAILED, MonthPlanScreen.outcomeLine(stored.copy(outcome = "store_failed")))
        assertEquals(MonthPlanCopy.NOTHING_TO_CREATE, MonthPlanScreen.outcomeLine(stored.copy(outcome = "nothing_to_create")))
        assertEquals(MonthPlanCopy.NOTHING_TO_CREATE, MonthPlanScreen.outcomeLine(stored.copy(services = stored.services.map { it.copy(planned = false) })))
    }

    @Test fun theCardsWordsAndGroups() {
        val state = MonthPlanJson.planned()
        val sunday = state.services[0]
        assertEquals("4 personas · 1 lugar sin cubrir", MonthPlanScreen.countLine(sunday, state.unfilled(sunday)))
        assertEquals(MonthPlanScreen.CardStatus.Edit, MonthPlanScreen.cardStatus(state, sunday))
        assertEquals(MonthPlanScreen.CardStatus.NotCreated, MonthPlanScreen.cardStatus(state, state.services[1]))
        assertEquals(listOf("2099-01"), MonthPlanScreen.groups(state.services).map { it.first })
        assertEquals(setOf("Consola"), MonthPlanScreen.fohLabels(state))
        val plan = state.plan!!
        assertEquals(
            listOf("Domingo 11 de enero: Ya existe un servicio guardado para este destino.", "Bautizos (miércoles 7 de enero): Ya hay un servicio ese día."),
            MonthPlanScreen.notPlannedLines(plan),
        )
        assertEquals(listOf("Anel · Domingo 11 ene"), MonthPlanScreen.unavailableLines(plan))
        assertEquals("Lead 2 en este plan · queda a la par", MonthPlanScreen.fairnessLines(plan.fairness[0]))
        assertEquals(listOf("Plan óptimo.", "Etapa 1: probado", "Aviso del plan."), MonthPlanScreen.detailLines(plan))
        assertEquals(MonthPlanScreen.Tone.Negative, MonthPlanScreen.statusTone("blocked"))
        assertEquals(MonthPlanCopy.ENTRY_PENDING, MonthPlanScreen.entrySubtitle(true))
        assertEquals("Coro: un lugar sin cubrir", MonthPlanScreen.accessibility(PlannedRoles.Row("Coro", emptyList(), 1)))
    }

    @Test fun photosOnlyWhereANameHasOne() {
        fun person(name: String, photo: String?) = AppPerson(name = name, seat = "BGV", photo = photo)
        val a = AppService(id = "a", kind = ServiceKind.Sunday, date = "2099-01-04", title = "Domingo", sections = listOf(AppSection("voces", "Voces", listOf(person("Anel", "https://a"), person("Beto", "https://b")))))
        val b = AppService(id = "b", kind = ServiceKind.Sunday, date = "2099-01-11", title = "Domingo", sections = listOf(AppSection("voces", "Voces", listOf(person("Beto", null)))))
        assertEquals(mapOf("Anel" to "https://a"), MonthPlanPhotos.from(listOf(a, b)))
    }

    // MARK: The controller and the doors

    private class Rig(current: String = "2026-12") {
        val solves = mutableListOf<String>()
        val solveReplies = ArrayDeque<MonthSolveOutcome>()
        val applies = mutableListOf<String>()
        val applyReplies = ArrayDeque<MonthApplyOutcome>()
        val saves = mutableListOf<String>()
        val saveReplies = ArrayDeque<MonthProposalSaveOutcome>()
        val changed = mutableListOf<AppToast?>()
        var month = current
        val controller = MonthPlanController(
            MonthPlanController.Calls(
                solve = { solves.add(it); solveReplies.removeFirstOrNull() ?: MonthSolveOutcome.Failed },
                apply = { applies.add(it); applyReplies.removeFirstOrNull() ?: MonthApplyOutcome.Unknown },
                proposalSave = { saves.add(it); saveReplies.removeFirstOrNull() ?: MonthProposalSaveOutcome.Unknown },
                changed = { changed.add(it) },
            ),
            currentMonth = { month },
        )
        val s get() = controller.state.value
    }

    @Test fun theSolvesClockStartsWithItAndEndsWithIt() = runBlocking {
        var clock = 1_000L
        var during: Long? = null
        lateinit var controller: MonthPlanController
        controller = MonthPlanController(
            MonthPlanController.Calls(
                solve = { during = controller.state.value.solvingSince; clock = 90_000L; MonthSolveOutcome.Failed },
                apply = { MonthApplyOutcome.Unknown },
                proposalSave = { MonthProposalSaveOutcome.Unknown },
                changed = {},
            ),
            now = { clock },
            currentMonth = { "2026-12" },
        )
        controller.open()
        controller.generate()
        assertEquals(1_000L, during)
        assertNull(controller.state.value.solvingSince)
        assertEquals("0:00", MonthPlanScreen.elapsed(1_000L, 900L))
        assertEquals("0:09", MonthPlanScreen.elapsed(1_000L, 10_900L))
        assertEquals("1:05", MonthPlanScreen.elapsed(0L, 65_000L))
        assertEquals(MonthPlanCopy.WAIT, MonthPlanScreen.waitLine(0L, 59_999L))
        assertEquals(MonthPlanCopy.LONG_WAIT, MonthPlanScreen.waitLine(0L, 60_000L))
    }

    @Test fun theSeatsFillInOrderInsideOneSequence() {
        for (count in listOf(1, 7, 90)) {
            assertEquals(0f, MonthPlanScreen.fill(count - 1, count, 0f), 0f)
            assertEquals("all of them by its end", 1f, MonthPlanScreen.fill(count - 1, count, 1f), 0.0001f)
            for (i in 1 until count) assertTrue(MonthPlanScreen.fill(i, count, 0.4f) <= MonthPlanScreen.fill(i - 1, count, 0.4f))
        }
    }

    /** «Planear enero» opens on January, whatever month was picked last; a plan already solved stays as it is. */
    @Test fun openingOnAMonthMovesOnlyTheForm() = runBlocking {
        val r = Rig()
        r.controller.open()
        r.controller.chooseMonth("2027-02")
        r.controller.openOn("2027-01")
        assertEquals("2027-01", r.s.plan?.form?.first)
        r.solveReplies.add(MonthPlanJson.solved("solveStored"))
        r.controller.generate()
        r.controller.openOn("2027-02")
        assertEquals("2027-01", r.s.plan?.form?.first)
    }

    @Test fun theControllerGeneratesCreatesAndContinuesByItself() = runBlocking {
        val r = Rig()
        assertNull(r.s.plan)
        r.controller.open()
        r.controller.toggle("2027-01-03")
        r.solveReplies.add(MonthPlanJson.solved("solveStored"))
        r.controller.generate()
        assertEquals("{\"month\":\"2027-01\",\"excludeSundays\":[\"2027-01-03\"]}", r.solves.single())
        assertNotNull(r.s.plan?.plan)
        r.applyReplies.add(MonthPlanJson.applied("applyInProgress"))
        r.applyReplies.add(MonthPlanJson.applied("applyComplete"))
        r.controller.create()
        assertEquals("the automatic continue", 2, r.applies.size)
        assertEquals("{\"proposal\":\"0123456789abcdefghjkmnpqrs\"}", r.applies[0])
        assertEquals(MonthPlanState.CreateEnd.Done, r.s.plan?.create?.end)
        assertEquals(listOf<AppToast?>(AppToast.good("Listo: 2 borradores creados.")), r.changed)
        assertEquals(1, r.s.done)
        assertFalse(r.s.pending)
        r.controller.finish()
        assertNull(r.s.plan?.plan)
    }

    @Test fun aCreateThatMayContinueIsPendingAndKeptAcrossOpenings() = runBlocking {
        val r = Rig()
        r.controller.open()
        r.solveReplies.add(MonthPlanJson.solved("solveStored"))
        r.controller.generate()
        r.controller.create()
        assertTrue("«Creación sin terminar»", r.s.pending)
        assertEquals("Creación sin terminar", AdminOptionsCopy.attention(r.s.pending, null))
        assertEquals(listOf<AppToast?>(null), r.changed)
        // A new CDMX month does not drop a create that may continue.
        r.month = "2027-01"
        r.controller.open()
        assertTrue(r.s.pending)
        r.applyReplies.add(MonthPlanJson.applied("applyComplete"))
        r.controller.continueCreate()
        assertEquals("the SAME proposal", r.applies[0], r.applies[1])
        assertFalse(r.s.pending)
        // Now it starts over in the new month.
        r.controller.finish()
        r.controller.open()
        assertEquals("2027-01", r.s.plan?.form?.current)
    }

    @Test fun anUnsettledEditIsConfirmedWithTheSameBody() = runBlocking {
        val r = Rig("2098-12")
        r.controller.open()
        r.solveReplies.add(MonthPlanJson.solved("solveStored"))
        r.controller.generate()
        val target = r.controller.editTarget(r.s.plan!!.services[0])!!
        assertEquals(TeamEditTarget.Proposal("0123456789abcdefghjkmnpqrs", "d4ene01"), target)
        assertNull("a service that will not be created", r.controller.editTarget(r.s.plan!!.services[1]))
        r.controller.keepUnsettled(target.handle, target.service, "{\"x\":1}")
        assertEquals(MonthPlanScreen.Primary.ConfirmEdit, (MonthPlanScreen.bar(r.s.plan!!) as MonthPlanScreen.Bar.Plan).primary)
        val saved = MonthProposalSaveOutcome.from(200, ProposalEditJson.door("saveAnswer"))
        r.saveReplies.add(saved)
        r.controller.confirmUnsettledEdit()
        assertEquals(listOf("{\"x\":1}"), r.saves)
        // It landed: the version replaces the cards, and «Crear» is back.
        assertNull(r.s.plan?.unsettledEdit)
        assertEquals("1123456789abcdefghjkmnpqrs", r.s.plan?.currentHandle)
        assertEquals(AppToast.good(ProposalEditCopy.SAVED), r.s.toast)
        r.controller.proposalEnded(ProposalEditCopy.SUPERSEDED, "1123456789abcdefghjkmnpqrs")
        assertEquals(MonthPlanScreen.Bar.Plan(listOf(ProposalEditCopy.SUPERSEDED), MonthPlanScreen.Primary.Generate), MonthPlanScreen.bar(r.s.plan!!))
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin/month-plans"
        transport.enqueue(base, ScriptedTransport.Reply(200, MonthPlanJson.door("solveStored").decodeToString()))
        transport.enqueue("$base/apply", ScriptedTransport.Reply(200, MonthPlanJson.door("applyComplete").decodeToString()))
        val client = adminApi(transport)
        val body = MonthPlanForm("2026-12").request.encoded()
        assertTrue(client.solveMonth(body) is MonthSolveOutcome.Plan)
        assertEquals("POST", transport.requests(base).single().method)
        assertEquals(body, transport.requests(base).single().bodyText)
        assertEquals(75_000L, transport.requests(base).single().timeoutMillis)
        val apply = MonthApplyBody("p", listOf(MonthWaiver("domingo 4 ene · Lead", listOf("Anel"), "Regla"))).encoded()
        assertTrue(client.applyMonth(apply) is MonthApplyOutcome.Answer)
        assertEquals(apply, transport.requests("$base/apply").single().bodyText)
        assertEquals("a lost solve stored nothing reachable", MonthSolveOutcome.Failed, client.solveMonth(body))
        assertEquals("a lost create may have written", MonthApplyOutcome.Unknown, client.applyMonth(apply))
    }
}

/** The waivers on the wire, as `apply_schedule` reads them. */
internal fun waiversOf(json: String): JsonArray? = BackstageJson.parseToJsonElement(json).jsonObject["waivers"]?.jsonArray
