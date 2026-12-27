package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Planear Jóvenes» (J2a): the golden the server suite builds from the real doors (native/contract/jovenes-planner-bodies.json),
// the web's own checks over fixed cases (jovenes-planner-cases.json), the wire the phone sends (D4) and D5's answer table:
// the iPhone's JovenesPlannerTests, plus the controller, the sheets and the program editor.

private val plannerBodies: JsonObject by lazy { contract("jovenes-planner-bodies.json") }
private val plannerCases: JsonObject by lazy { contract("jovenes-planner-cases.json") }

private data class Entry(val status: Int, val body: ByteArray)

private fun entry(value: JsonElement?): Entry {
    val e = value!!.jsonObject
    return Entry((e["status"] as JsonPrimitive).intOrNull!!, e["body"]!!.toString().encodeToByteArray())
}

internal fun goldenPlanner(name: String = "adminPlanner"): PlannerBody {
    val e = entry(plannerBodies[name])
    return (PlannerRead.from(e.status, e.body, PlannerBody.serializer()) as PlannerRead.Loaded).body
}

private fun goldenProgram(): PlannerProgram {
    val e = entry(plannerBodies["program"])
    return (PlannerRead.from(e.status, e.body, PlannerProgram.serializer()) as PlannerRead.Loaded).body
}

private fun bytes(text: String) = text.encodeToByteArray()

private fun obj(bytes: ByteArray): JsonObject = BackstageJson.parseToJsonElement(bytes.decodeToString()).jsonObject

private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

class JovenesPlannerTest {
    // The reads

    @Test fun theAdminPlannerDecodes() {
        val body = goldenPlanner("adminPlanner")
        assertEquals("2026-12", body.month)
        assertEquals("Diciembre", body.title.name)
        assertTrue(body.viewer.isManager)
        assertEquals(5, body.viewer.groups.size)
        assertEquals("ON", body.viewer.groups.first().monogram)
        assertEquals(listOf("2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"), body.saturdays.map { it.date })
        val first = body.saturdays.first().meetings.first()
        assertTrue(first.isWide)
        assertEquals(listOf("Encargado", "Apoyo", "Comparte"), first.columns.map { it.label })
        val form = (first.form as PlannerForm.Saturday).form
        assertEquals("Anel", form.picks.encargado.storedName)
        assertTrue(form.picks.encargado.member != null)
        assertNull(form.picks.apoyo.key)
        // An admin receives the marked days; the person picker says so on that date.
        val anel = body.people.first { it.name == "Anel" }
        assertTrue(anel.isAway("2026-12-12"))
        assertFalse(anel.isAway("2026-12-19"))
        assertFalse(anel.isAway(null))
        // The shared junta of the golden, in its group form.
        val junta = body.groupMeetings.first()
        assertTrue(junta.isJoint)
        assertEquals("Frank", junta.createdByName)
        assertEquals(listOf("otro-nivel", "invencibles"), (junta.form as PlannerForm.Group).form.groups)
        assertEquals(listOf("ON", "IN"), body.badges(junta.audience).map { it.monogram })
        assertEquals(listOf("Todo Jóvenes"), body.badges(first.audience).map { it.label })
        assertEquals("/jovenes/admin?mes=2026-12", body.classesHref)
        assertTrue(body.whatsapp.startsWith("*Rol de Jóvenes"))
        assertTrue(body.hasWideMeeting("2026-12-12"))
        assertFalse(body.hasWideMeeting("2026-12-19"))
        assertEquals("Otro Nivel", body.groupName("otro-nivel"))
    }

    @Test fun theLeaderPlannerCarriesNoMarkedDays() {
        val body = goldenPlanner("leaderPlanner")
        assertFalse(body.viewer.isManager)
        assertEquals(listOf("otro-nivel"), body.viewer.led)
        assertTrue("away crosses only to an admin (ADR-0090)", body.people.all { it.away == null })
        assertTrue(body.saturdays.flatMap { it.meetings }.all { it.awayNames.isEmpty() })
        assertTrue(body.saturdays.flatMap { it.meetings }.all { !it.canEdit })
        assertEquals(listOf("otro-nivel"), body.newGroup.groups)
        val junta = body.groupMeetings.first()
        assertTrue(junta.createdByMe)
        assertTrue(junta.canEdit)
        assertEquals(PlannerSection.Classes, PlannerSection.first(body))
        assertEquals(PlannerSection.Saturday, PlannerSection.first(goldenPlanner()))
    }

    @Test fun theProgramDecodes() {
        val program = goldenProgram()
        assertEquals(listOf("oracion", "dinamica1", "dinamica2", null), program.lines.map { it.part })
        assertEquals(2, program.spec("dinamica1")?.people)
        assertEquals(1, program.spec("oracion")?.people)
        assertEquals("Carrera de relevos · Apoyan: Toño", program.spec("dinamica1")?.filled)
        assertNull(program.spec(null))
        assertEquals("Mau", program.lines[1].storedName2)
        assertEquals(20, program.max)
        assertEquals(listOf("Pau"), program.speakers)
    }

    @Test fun theMeetingByTokenIsJ1sBody() {
        val e = entry(plannerBodies["meeting"])
        val read = PlannerRead.from(e.status, e.body, JovenesBody.serializer())
        val body = ((read.asCalendarRead()) as CalendarRead.Loaded).body
        assertTrue(body.meetings.first().programEditable)
        assertEquals(PlannerRead.Gone, PlannerRead.from(404, bytes("""{"ok":false,"error":"gone"}"""), JovenesBody.serializer()))
        assertEquals(PlannerRead.Unavailable, PlannerRead.from(404, bytes("""{"error":"not_found"}"""), JovenesBody.serializer()))
        assertEquals(PlannerRead.Failed, PlannerRead.from(503, ByteArray(0), JovenesBody.serializer()))
        assertEquals(CalendarRead.NoAccess, PlannerRead.Unavailable.asCalendarRead())
    }

    @Test fun readRefusals() {
        assertEquals(PlannerRead.NotAllowed("No."), PlannerRead.from(403, bytes("""{"ok":false,"error":"not_allowed","message":"No."}"""), PlannerProgram.serializer()))
        assertEquals(PlannerRead.NotAllowed(PlannerCopy.NOT_ALLOWED), PlannerRead.from(403, bytes("""{"error":"not_allowed"}"""), PlannerProgram.serializer()))
        assertEquals(PlannerRead.Unavailable, PlannerRead.from(403, bytes("""{"error":"forbidden"}"""), PlannerBody.serializer()))
        assertEquals(PlannerRead.Failed, PlannerRead.from(200, bytes("{}"), PlannerBody.serializer()))
    }

    // D5's table

    @Test fun writeAnswers() {
        val created = entry(plannerBodies["created"])
        assertEquals(PlannerWrite.Saved("rev-2"), PlannerWrite.from(created.status, created.body))
        val errors = plannerBodies["errors"]!!.jsonObject
        fun answer(name: String): PlannerWrite = entry(errors[name]).let { PlannerWrite.from(it.status, it.body) }
        assertEquals(PlannerWrite.AlreadyCreated, answer("already_created"))
        assertEquals(PlannerWrite.Stale, answer("stale"))
        assertEquals(PlannerWrite.Gone, answer("gone"))
        assertEquals(PlannerWrite.NotAllowed("No puedes crear este evento."), answer("not_allowed"))
        assertEquals(PlannerWrite.Refused("Alguna persona elegida ya no está en Jóvenes (o en ese grupo)."), answer("invalid_member"))
        assertEquals(PlannerWrite.Refused("La hora debe ser HH:mm (por ejemplo 18:10)."), answer("invalid_form"))
        assertEquals(PlannerWrite.Unknown, answer("unknown"))
        // The guard's answers (J1's codes).
        assertEquals(PlannerWrite.NotRun, PlannerWrite.from(503, bytes("""{"error":"temporarily_unavailable"}""")))
        assertEquals(PlannerWrite.NoAccess, PlannerWrite.from(403, bytes("""{"error":"forbidden"}""")))
        assertEquals(PlannerWrite.NoAccess, PlannerWrite.from(404, bytes("""{"error":"not_found"}""")))
        assertEquals(PlannerWrite.Unknown, PlannerWrite.from(200, bytes("{}")))
        assertEquals(PlannerWrite.Unknown, PlannerWrite.from(502, ByteArray(0)))
        // A3: only a 400 is a refusal; any other unlisted status may have run.
        assertEquals(PlannerWrite.Unknown, PlannerWrite.from(405, ByteArray(0)))
        assertEquals(PlannerWrite.Unknown, PlannerWrite.from(429, bytes("""{"message":"Espera."}""")))
        assertEquals(PlannerWrite.Saved(null), PlannerWrite.from(200, bytes("""{"ok":true}""")))
    }

    @Test fun sheetEnds() {
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Reunión creada"), null), PlannerSheetEnd.of(PlannerWrite.Saved("r"), true, false, "2026-12-19", "2026-12"))
        assertEquals(
            PlannerSheetEnd.Close(AppToast.good("Reunión guardada para el sábado 2 de enero"), "2027-01"),
            PlannerSheetEnd.of(PlannerWrite.Saved("r"), false, false, "2027-01-02", "2026-12"),
        )
        // A draft says nobody sees it yet (the iPhone's JovenesPlannerTests).
        assertEquals(
            PlannerSheetEnd.Close(AppToast.good("Reunión guardada como borrador: todavía no la ve nadie"), null),
            PlannerSheetEnd.of(PlannerWrite.Saved("r"), true, false, "2026-12-19", "2026-12", published = false),
        )
        assertEquals(
            PlannerSheetEnd.Close(AppToast.good("Reunión guardada como borrador para el sábado 2 de enero: todavía no la ve nadie"), "2027-01"),
            PlannerSheetEnd.of(PlannerWrite.Saved("r"), false, false, "2027-01-02", "2026-12", published = false),
        )
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Reunión borrada"), null), PlannerSheetEnd.of(PlannerWrite.Saved(null), false, true, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Close(AppToast.info(PlannerCopy.ALREADY_CREATED), null), PlannerSheetEnd.of(PlannerWrite.AlreadyCreated, true, false, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Close(AppToast.info(PlannerCopy.ALREADY_CREATED), "2027-01"), PlannerSheetEnd.of(PlannerWrite.AlreadyCreated, true, false, "2027-01-09", "2026-12"))
        assertEquals(PlannerSheetEnd.Frozen(PlannerCopy.UNKNOWN_CREATE), PlannerSheetEnd.of(PlannerWrite.Unknown, true, false, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Settled(PlannerCopy.UNKNOWN_EDIT), PlannerSheetEnd.of(PlannerWrite.Unknown, false, false, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Settled(PlannerCopy.UNKNOWN_EDIT), PlannerSheetEnd.of(PlannerWrite.Unknown, false, true, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Stay("No."), PlannerSheetEnd.of(PlannerWrite.NotAllowed("No."), false, false, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Stay(PlannerCopy.NOT_RUN), PlannerSheetEnd.of(PlannerWrite.NotRun, true, false, "2026-12-19", "2026-12"))
        assertEquals(PlannerSheetEnd.Lost, PlannerSheetEnd.of(PlannerWrite.NoAccess, true, false, "2026-12-19", "2026-12"))
    }

    // The wire the phone sends (D4)

    @Test fun theCreateBodyIsTheWebsFormWithTokens() {
        val body = goldenPlanner("adminPlanner")
        val sent = obj(PlannerCreateBody("4FC06D82-5E6F-4071-8283-9E0F1A2B3C45", PlannerForm.Saturday(body.newSaturday)).encoded())
        assertEquals(setOf("token", "kind", "form"), sent.keys)
        assertEquals("lower-case (the door's schema)", "4fc06d82-5e6f-4071-8283-9e0f1a2b3c45", sent["token"].text())
        assertEquals("saturday", sent["kind"].text())
        val form = sent["form"]!!.jsonObject
        assertEquals(setOf("kind", "date", "time", "arrival", "title", "place", "notes", "published", "picks", "extra"), form.keys)
        val picks = form["picks"]!!.jsonObject
        assertEquals(setOf("encargado", "apoyo", "comparte", "comparte2"), picks.keys)
        val encargado = picks["encargado"]!!.jsonObject
        assertEquals("nulls are sent, not dropped", setOf("key", "member", "name", "storedName"), encargado.keys)
        assertTrue(encargado["member"] is JsonNull)
    }

    @Test fun theUpdateAndProgramBodies() {
        val body = goldenPlanner("leaderPlanner")
        val junta = body.groupMeetings.first()
        val update = obj(PlannerUpdateBody("rev-junta", junta.date, junta.form).encoded())
        assertEquals(setOf("rev", "seenDate", "kind", "form"), update.keys)
        assertEquals("group", update["kind"].text())
        assertEquals(setOf("date", "time", "title", "place", "notes", "groups", "published"), update["form"]!!.jsonObject.keys)
        val program = goldenProgram()
        val sent = obj(PlannerProgramBody("rev-sat", program.date, program.lines).encoded())
        assertEquals(setOf("rev", "seenDate", "lines"), sent.keys)
        assertEquals(setOf("rev", "seenDate", "lines", "order"), obj(PlannerProgramBody("rev-sat", program.date, program.lines, ProgramOrder.opened(program)).encoded()).keys)
        val lines = sent["lines"]!!.jsonArray.map { it.jsonObject }
        assertEquals(4, lines.size)
        assertEquals(setOf("key", "label", "part", "member", "member2", "note", "music", "helpers", "storedName", "storedName2"), lines[2].keys)
        assertTrue(lines[2]["key"] is JsonNull)
        assertEquals("a part's filled text rides along untouched", "Carrera de relevos", lines[1]["note"].text())
        assertEquals(listOf("rev"), obj(PlannerDeleteBody("r").encoded()).keys.sorted())
    }

    // The web's checks (jovenes-planner-cases.json)

    @Test fun saturdayProblemMatchesTheWeb() {
        for (c in plannerCases["saturdayProblem"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals("$c", c["problem"].text(), PlannerChecks.saturdayProblem(c["date"].text()!!, c["time"].text()!!, c["arrival"].text()!!))
        }
    }

    private fun viewer(name: JsonElement?): Pair<Boolean, List<String>> = if (name.text() == "admin") true to emptyList() else false to listOf("otro-nivel")

    @Test fun groupEventProblemMatchesTheWeb() {
        for (c in plannerCases["groupEventProblem"]!!.jsonArray.map { it.jsonObject }) {
            val form = BackstageJson.decodeFromJsonElement(PlannerGroupForm.serializer(), c["form"]!!)
            val (isManager, led) = viewer(c["viewer"])
            assertEquals("$c", c["problem"].text(), PlannerChecks.groupEventProblem(form, isManager, led))
        }
    }

    @Test fun editLosesAccessMatchesTheWeb() {
        for (c in plannerCases["editLosesAccess"]!!.jsonArray.map { it.jsonObject }) {
            val (isManager, led) = viewer(c["viewer"])
            val loses = PlannerChecks.editLosesAccess(
                stored = (c["stored"] as? JsonArray)?.map { it.text()!! },
                createdByMe = (c["createdByMe"] as? JsonPrimitive)?.booleanOrNull == true,
                groups = c["groups"]!!.jsonArray.map { it.text()!! },
                isManager = isManager,
                led = led,
            )
            assertEquals("$c", (c["loses"] as JsonPrimitive).booleanOrNull, loses)
        }
        assertFalse("a new meeting loses nothing", PlannerChecks.editLosesAccess(null, true, listOf("invencibles"), false, listOf("otro-nivel")))
    }

    @Test fun isSaturdayMatchesTheWeb() {
        for (c in plannerCases["isSaturday"]!!.jsonArray.map { it.jsonObject }) {
            val date = c["date"].text()!!
            assertEquals(date, (c["saturday"] as JsonPrimitive).booleanOrNull, PlannerChecks.isSaturday(date))
        }
    }

    @Test fun clocksAndDays() {
        assertTrue(PlannerChecks.isClock("00:00"))
        assertTrue(PlannerChecks.isClock("23:59"))
        assertFalse(PlannerChecks.isClock("24:00"))
        assertFalse(PlannerChecks.isClock("7:30"))
        assertFalse("only ASCII digits, as JavaScript's \\d", PlannerChecks.isClock("٠٧:٣٠"))
        assertTrue(PlannerChecks.isIsoDay("2028-02-29"))
        assertFalse(PlannerChecks.isIsoDay("2027-02-29"))
        assertFalse(PlannerChecks.isIsoDay("2026-1-05"))
    }

    // The program editor

    private fun line(label: String, part: String? = null, member: String? = null, member2: String? = null) =
        PlannerLine(label = label, part = part, member = member, member2 = member2)

    @Test fun theSamePersonTwiceOnAPart() {
        assertEquals(
            "Dinámica 1: elige a dos personas distintas, o deja la segunda sin asignar.",
            PlannerChecks.twice(listOf(line("Dinámica 1", part = "dinamica1", member = "a", member2 = "a"))),
        )
        assertNull(PlannerChecks.twice(listOf(line("Dinámica 1", part = "dinamica1", member = "a", member2 = "b"))))
        assertNull("only a part", PlannerChecks.twice(listOf(line("Anuncios", member = "a", member2 = "a"))))
        assertNull(PlannerChecks.twice(listOf(line("Oración", part = "oracion"))))
    }

    @Test fun theOrderMovesAsOnTheWeb() {
        fun kotlinx.serialization.json.JsonObject.list(key: String) = this[key]!!.jsonArray.map { it.text()!! }
        fun kotlinx.serialization.json.JsonObject.int(key: String) = this[key].toString().toInt()
        for (c in plannerCases["moveStep"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals("$c", c.list("moved"), ProgramOrder.move(c.list("order"), c.int("from"), c.int("to")))
        }
        for (c in plannerCases["addLineStep"]!!.jsonArray.map { it.jsonObject }) assertEquals(c.list("added"), ProgramOrder.adding(c.int("line"), c.list("order")))
        for (c in plannerCases["removeLineStep"]!!.jsonArray.map { it.jsonObject }) assertEquals("$c", c.list("left"), ProgramOrder.removing(c.int("line"), c.list("order")))
    }

    @Test fun words() {
        assertNull(PlannerCopy.awayLine(emptyList()))
        assertEquals("Anel: no disponible ese día", PlannerCopy.awayLine(listOf("Anel")))
        assertEquals("Anel, Pau y Lu: no disponibles ese día", PlannerCopy.awayLine(listOf("Anel", "Pau", "Lu")))
        assertEquals("Pau (ya no está en Jóvenes)", PlannerCopy.unknownPerson("Pau"))
        assertEquals("Persona anterior (ya no está en Jóvenes)", PlannerCopy.unknownPerson(null))
    }

    @Test fun thePickerSearchesWithoutAccents() {
        val people = listOf(PlannerPerson("a", "Ángel"), PlannerPerson("b", "Toño"), PlannerPerson("c", "Pau"))
        assertEquals(listOf("Ángel"), PlannerPeople.search(people, "angel").map { it.name })
        assertEquals(listOf("Toño"), PlannerPeople.search(people, "TONO").map { it.name })
        assertEquals(people, PlannerPeople.search(people, "  "))
        assertEquals(PlannerPick(member = "t"), PlannerPick(name = "x").picked(PlannerChoice.Member("t")))
        assertEquals(PlannerPick(name = ""), PlannerPick(member = "t").picked(PlannerChoice.Typed))
        assertEquals(PlannerChoice.Typed, PlannerChoice.of("t", ""))
    }
}

/** The month controller, the meeting sheets and the program editor, over stand-in calls. */
class JovenesPlannerControllerTest {
    private class Rig(var answer: (String?) -> PlannerRead<PlannerBody> = { PlannerRead.Loaded(goldenPlanner()) }, var write: (PlannerWriteRequest) -> PlannerWrite = { PlannerWrite.Unknown }) {
        val asked = mutableListOf<String?>()
        val writes = mutableListOf<PlannerWriteRequest>()
        var refreshed = 0
        val controller = JovenesPlannerController(
            JovenesPlannerController.Calls(
                load = { asked.add(it); answer(it) },
                program = { _, _ -> PlannerRead.Loaded(goldenProgram()) },
                write = { writes.add(it); write(it) },
                refreshMe = { refreshed++ },
            ),
        )
        val toasts = mutableListOf<AppToast>()
        val launched = mutableListOf<suspend () -> Unit>()
        val launch: (suspend () -> Unit) -> Unit = { launched.add(it) }
    }

    @Test fun theMonthLoadsAndTheArrowsMove() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        r.controller.loadIfNeeded()
        assertEquals(listOf<String?>(null), r.asked)
        assertEquals("2026-12", r.controller.body?.month)
        r.controller.show("2026-12")
        assertEquals("the month on screen is not read again", 1, r.asked.size)
        r.answer = { PlannerRead.Failed }
        r.controller.show("2027-01")
        assertTrue(r.controller.state.value.reloadFailed)
        assertFalse(r.controller.state.value.moving)
        r.answer = { PlannerRead.Loaded(goldenPlanner()) }
        r.controller.reload()
        assertEquals("a failed move keeps the month asked for before", "2026-12", r.asked.last())
    }

    @Test fun aClosedDoorIsUnavailableAndReadsMeAgain() = runBlocking {
        val r = Rig(answer = { PlannerRead.Unavailable })
        r.controller.loadIfNeeded()
        assertEquals(JovenesPlannerPhase.Unavailable, r.controller.state.value.phase)
        assertEquals(1, r.refreshed)
        val f = Rig(answer = { PlannerRead.Failed })
        f.controller.loadIfNeeded()
        assertEquals(JovenesPlannerPhase.Failed, f.controller.state.value.phase)
    }

    /** «Intentar de nuevo» on a failed first load has no month read to lean on (review MEDIUM). */
    @Test fun retryAndMonthNeedNoBody() {
        assertFalse(PlannerAction.Retry.needsBody)
        assertFalse(PlannerAction.Month("2027-01").needsBody)
        assertTrue(PlannerAction.Copy.needsBody)
        assertTrue(PlannerAction.NewGroup.needsBody)
        val body = goldenPlanner()
        val sheet = PlannerSheet.newSaturday(body, "2026-12-19") as PlannerSheet.Saturday
        assertEquals("2026-12-19", sheet.form.date)
        assertNull(sheet.stored)
        assertEquals(36, sheet.token.length)
        assertEquals(sheet.token.lowercase(), sheet.token)
        val junta = body.groupMeetings.first()
        assertEquals(PlannerSheet.Group((junta.form as PlannerForm.Group).form, junta, junta.token), PlannerSheet.edit(junta))
    }

    @Test fun aNewSaturdayCreatesWithItsTokenAndMovesToItsMonth() = runBlocking {
        val r = Rig(write = { PlannerWrite.Saved("rev-1") })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val open = PlannerSheet.newSaturday(body, "2027-01-02") as PlannerSheet.Saturday
        val sheet = PlannerSaturdaySheet(r.controller, body, open.form, null, open.token, { r.toasts.add(it) }, r.launch)
        sheet.edit { it.copy(time = " 18:10 ") }
        sheet.pick(PlannerPickRole.Encargado, PlannerChoice.Typed)
        sheet.type(PlannerPickRole.Encargado, "Emprendedores\nde la casa")
        sheet.save()
        val sent = (r.writes.single() as PlannerWriteRequest.Create).body
        assertEquals(open.token, sent.token)
        val form = (sent.form as PlannerForm.Saturday).form
        assertEquals("18:10", form.time)
        assertEquals("Emprendedores de la casa", form.picks.encargado.name)
        assertEquals(listOf(AppToast.good("Reunión guardada como borrador para el sábado 2 de enero: todavía no la ve nadie")), r.toasts)
        assertTrue(sheet.state.value.status.closed)
        r.launched.single().invoke()
        assertEquals("2027-01", r.asked.last())
    }

    @Test fun publishingAMeetingEndsOnWhatWasPublished() = runBlocking {
        val r = Rig(write = { PlannerWrite.Saved("rev-1") })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = PlannerSaturdaySheet(r.controller, body, body.newSaturday.copy(date = "2026-12-19", title = "Posada", published = false), null, "tok-1", { r.toasts.add(it) }, r.launch)
        sheet.edit { it.copy(published = true) }
        sheet.save()
        val status = sheet.state.value.status
        assertEquals(PublishedResult("Reunión publicada", "Posada · Sábado 19 de diciembre · 18:10", told = null), status.published)
        assertFalse("it stays until «Listo»", status.closed)
        assertTrue(status.locked)
        assertTrue("the sheet already says it", r.toasts.isEmpty())
        assertEquals("the month is read again meanwhile", 1, r.launched.size)
        assertEquals("nothing to discard", SheetClose.Close, sheet.close())
        // One that was public already only saves.
        val card = body.saturdays.flatMap { it.meetings }.first().copy(published = true)
        val again = PlannerSaturdaySheet(r.controller, body, (card.form as PlannerForm.Saturday).form.copy(published = true), card, card.token, { r.toasts.add(it) }, r.launch)
        again.edit { it.copy(notes = "Nueva") }
        again.save()
        assertNull(again.state.value.status.published)
        assertTrue(again.state.value.status.closed)
        assertEquals(1, r.toasts.size)
    }

    @Test fun aSaturdayWithNoDateSaysSoAndSendsNothing() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = PlannerSaturdaySheet(r.controller, body, body.newSaturday.copy(date = ""), null, newPlannerToken(), {}, r.launch)
        sheet.save()
        assertEquals("Elige la fecha.", sheet.state.value.status.message)
        assertTrue(r.writes.isEmpty())
    }

    @Test fun anUnknownCreateFreezesAndRepeatsTheSameToken() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = PlannerSaturdaySheet(r.controller, body, body.newSaturday, null, "tok-1", {}, r.launch)
        sheet.save()
        assertTrue(sheet.state.value.status.frozen)
        assertEquals(PlannerCopy.UNKNOWN_CREATE, sheet.state.value.status.message)
        sheet.edit { it.copy(title = "cambio") }
        assertEquals("a frozen form does not change", "", sheet.state.value.form.title)
        r.write = { PlannerWrite.AlreadyCreated }
        sheet.save()
        assertEquals(listOf("tok-1", "tok-1"), r.writes.map { (it as PlannerWriteRequest.Create).body.token })
        assertTrue(sheet.state.value.status.closed)
    }

    @Test fun anUnknownEditSettlesAndReads() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val card = body.saturdays[1].meetings.first()
        val open = PlannerSheet.edit(card) as PlannerSheet.Saturday
        val sheet = PlannerSaturdaySheet(r.controller, body, open.form, card, card.token, {}, r.launch)
        sheet.edit { it.copy(notes = "Nueva nota") }
        sheet.save()
        val sent = r.writes.single() as PlannerWriteRequest.Update
        assertEquals(card.rev, sent.body.rev)
        assertEquals(card.date, sent.body.seenDate)
        assertTrue(sheet.state.value.status.settled)
        assertEquals(1, r.launched.size)
        assertEquals("a settled sheet closes without asking", SheetClose.Close, sheet.close())
    }

    @Test fun aDeleteNeedsARevision() = runBlocking {
        val r = Rig(write = { PlannerWrite.Saved(null) })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val card = body.saturdays[1].meetings.first()
        val sheet = PlannerSaturdaySheet(r.controller, body, (card.form as PlannerForm.Saturday).form, card, card.token, { r.toasts.add(it) }, r.launch)
        sheet.remove()
        assertTrue(r.writes.single() is PlannerWriteRequest.Delete)
        assertEquals(listOf(AppToast.good(PlannerCopy.DELETED)), r.toasts)
        val noRev = card.copy(rev = null)
        val other = PlannerSaturdaySheet(r.controller, body, (card.form as PlannerForm.Saturday).form, noRev, card.token, {}, r.launch)
        other.remove()
        assertEquals(PlannerCopy.REOPEN_TO_DELETE, other.state.value.status.message)
    }

    @Test fun theGroupSheetWarnsALeaderAndChecks() = runBlocking {
        val r = Rig(answer = { PlannerRead.Loaded(goldenPlanner("leaderPlanner")) })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = PlannerGroupSheet(r.controller, body, body.newGroup, null, newPlannerToken(), {}, r.launch)
        assertFalse(sheet.shared)
        sheet.toggleGroup("otro-nivel")
        sheet.save()
        assertEquals("Elige al menos un grupo.", sheet.state.value.status.message)
        sheet.toggleGroup("invencibles")
        sheet.save()
        assertEquals("Incluye uno de los grupos que lideras.", sheet.state.value.status.message)
        val stored = body.groupMeetings.first().copy(createdByMe = false, audience = PlannerAudience("groups", listOf("otro-nivel")))
        val edit = PlannerGroupSheet(r.controller, body, PlannerGroupForm(date = "2026-12-17", groups = listOf("otro-nivel")), stored, stored.token, {}, r.launch)
        assertFalse(edit.losing)
        edit.toggleGroup("invencibles")
        assertTrue(edit.losing)
        assertTrue(edit.shared)
    }

    @Test fun aLostAccountOnAWriteLeaves() = runBlocking {
        val r = Rig(write = { PlannerWrite.NoAccess })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = PlannerSaturdaySheet(r.controller, body, body.newSaturday, null, newPlannerToken(), {}, r.launch)
        sheet.save()
        assertEquals(JovenesCopy.UNAVAILABLE, sheet.state.value.status.message)
        assertEquals(JovenesPlannerPhase.Unavailable, r.controller.state.value.phase)
        assertEquals(1, r.refreshed)
    }

    // The program editor (D3, D7)

    private class EditorRig(var load: PlannerRead<PlannerProgram> = PlannerRead.Loaded(goldenProgram()), var write: PlannerWrite = PlannerWrite.Saved("r2")) {
        val writes = mutableListOf<PlannerWriteRequest>()
        val toasts = mutableListOf<AppToast>()
        var after = 0
        var lost = 0
        val launched = mutableListOf<suspend () -> Unit>()
        val editor = ProgramEditor(
            ProgramEditor.Calls(load = { _, _ -> load }, write = { writes.add(it); write }, after = { after++ }, lostAccess = { lost++ }),
            "0b8c2f4e-1a2b-4c3d-8e4f-5a6b7c8d9e01",
            "2026-12-12",
            { toasts.add(it) },
            { launched.add(it) },
        )
    }

    @Test fun theEditorEditsAndSaves() = runBlocking {
        val r = EditorRig()
        r.editor.loadIfNeeded()
        val s = r.editor.state.value
        assertEquals(ProgramEditor.Phase.Loaded, s.phase)
        assertEquals(listOf(0, 1, 2), s.partIndices)
        assertEquals(listOf(3), s.freeIndices)
        assertFalse(s.dirty)
        r.editor.addLine()
        r.editor.setLabel(4, "Anuncios")
        assertEquals(listOf("part-alabanza", "part-oracion", "part-dinamica1", "part-dinamica2", "part-platica", "line-3", "line-4"), r.editor.state.value.order)
        // The welcome of the picture: from the end to the first place, past parts and lines alike.
        repeat(6) { r.editor.step("line-4", -1) }
        r.editor.step("line-4", -1)
        r.editor.moveStep("line-3", "part-dinamica1")
        val order = listOf("line-4", "part-alabanza", "part-oracion", "line-3", "part-dinamica1", "part-dinamica2", "part-platica")
        assertEquals(order, r.editor.state.value.order)
        assertEquals("the forms follow the order", listOf(4, 3), r.editor.state.value.freeIndices)
        assertEquals(PlannerStep("line-4", "Anuncios"), r.editor.state.value.steps.first())
        r.editor.pick(1, PlannerChoice.Member("x"))
        r.editor.pickSecond(1, PlannerChoice.Member("x"))
        r.editor.save()
        assertEquals("Dinámica 1: elige a dos personas distintas, o deja la segunda sin asignar.", r.editor.state.value.message)
        r.editor.pickSecond(1, PlannerChoice.Nobody)
        assertEquals(SheetClose.AskDiscard, r.editor.close())
        r.editor.save()
        val sent = (r.writes.single() as PlannerWriteRequest.Program).body
        assertEquals("rev-sat", sent.rev)
        assertEquals(5, sent.lines.size)
        assertEquals(order, sent.order)
        assertEquals(listOf(AppToast.good(PlannerCopy.PROGRAM_SAVED)), r.toasts)
        assertTrue(r.editor.state.value.closed)
        r.launched.single().invoke()
        assertEquals(1, r.after)
    }

    @Test fun onlyMovingAStepIsAChangeAndRemovingALineTakesItsStep() = runBlocking {
        val r = EditorRig()
        r.editor.load()
        r.editor.step("line-3", -1)
        assertEquals(SheetClose.AskDiscard, r.editor.close())
        r.editor.step("line-3", 1)
        assertEquals("back where it was", SheetClose.Close, r.editor.close())
        r.editor.addLine()
        r.editor.removeLine(3)
        assertEquals("line-3", r.editor.state.value.order.last())
        assertEquals(6, r.editor.state.value.order.size)
    }

    @Test fun aServerWithoutTheOrderShowsNoneAndIsSentNone() = runBlocking {
        val r = EditorRig(load = PlannerRead.Loaded(goldenProgram().copy(steps = null)))
        r.editor.load()
        assertEquals(emptyList<PlannerStep>(), r.editor.state.value.steps)
        assertEquals("its lines keep their forms", listOf(3), r.editor.state.value.freeIndices)
        r.editor.save()
        assertNull((r.writes.single() as PlannerWriteRequest.Program).body.order)
    }

    @Test fun anUnknownSaveSettlesAndAGoneProgramCloses() = runBlocking {
        val r = EditorRig(write = PlannerWrite.Unknown)
        r.editor.load()
        r.editor.removeLine(3)
        r.editor.save()
        assertTrue(r.editor.state.value.settled)
        assertEquals(PlannerCopy.UNKNOWN_EDIT, r.editor.state.value.message)
        assertEquals(1, r.after)
        r.editor.save()
        assertEquals("never repeated blindly", 1, r.writes.size)

        val gone = EditorRig(load = PlannerRead.Gone)
        gone.editor.load()
        assertTrue(gone.editor.state.value.closed)
        assertEquals(listOf(AppToast.bad(PlannerCopy.GONE)), gone.toasts)

        val lost = EditorRig(load = PlannerRead.Unavailable)
        lost.editor.load()
        assertEquals(ProgramEditor.Phase.Failed(JovenesCopy.UNAVAILABLE), lost.editor.state.value.phase)
        assertEquals(1, lost.lost)

        val failed = EditorRig(load = PlannerRead.Failed)
        failed.editor.load()
        assertEquals(ProgramEditor.Phase.Failed(PlannerCopy.PROGRAM_FAILED), failed.editor.state.value.phase)
    }

    @Test fun aMeetingByTokenSaysWhenItIsGone() = runBlocking {
        var answer: PlannerRead<JovenesBody> = PlannerRead.Gone
        val meeting = PlannedMeeting({ answer })
        meeting.store.loadIfNeeded()
        assertTrue(meeting.gone.value)
        val e = entry(plannerBodies["meeting"])
        answer = PlannerRead.from(e.status, e.body, JovenesBody.serializer())
        meeting.store.reload()
        assertFalse(meeting.gone.value)
        assertTrue(meeting.store.state.value.body!!.meetings.first().programEditable)
    }
}

/** The J2a doors, through the real client and a scripted network. */
class JovenesPlannerDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theReads() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/jovenes/planner", ScriptedTransport.Reply(200, plannerBodies["adminPlanner"]!!.jsonObject["body"].toString()))
        transport.enqueue("/api/app/v1/jovenes/planner", ScriptedTransport.Reply(200, plannerBodies["adminPlanner"]!!.jsonObject["body"].toString()))
        val token = "0b8c2f4e-1a2b-4c3d-8e4f-5a6b7c8d9e01"
        transport.enqueue("/api/app/v1/jovenes/meetings/$token/program", ScriptedTransport.Reply(200, plannerBodies["program"]!!.jsonObject["body"].toString()))
        transport.enqueue("/api/app/v1/jovenes/meetings/$token", ScriptedTransport.Reply(404, """{"ok":false,"error":"gone"}"""))
        val client = api(transport)
        assertTrue(client.jovenesPlanner(null) is PlannerRead.Loaded)
        assertTrue(client.jovenesPlanner("2027-01") is PlannerRead.Loaded)
        val urls = transport.requests("/api/app/v1/jovenes/planner").map { it.url }
        assertTrue(urls[0].endsWith("/jovenes/planner"))
        assertTrue(urls[1].endsWith("/jovenes/planner?month=2027-01"))
        assertTrue(client.jovenesProgram(token.uppercase(), "2026-12-12") is PlannerRead.Loaded)
        assertTrue(transport.requests("/api/app/v1/jovenes/meetings/$token/program").single().url.endsWith("/program?date=2026-12-12"))
        assertEquals(PlannerRead.Gone, client.jovenesMeeting(token, "2026-12-12"))
        assertEquals("a read with no answer is failed", PlannerRead.Failed, client.jovenesPlanner(null))
    }

    @Test fun theWritesGoOnceToTheirDoors() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/jovenes/meetings", ScriptedTransport.Reply(200, """{"ok":true,"rev":"rev-2"}"""))
        transport.enqueue("/api/app/v1/jovenes/meetings/abc", ScriptedTransport.Reply(409, """{"ok":false,"error":"stale"}"""))
        val client = api(transport)
        val body = goldenPlanner()
        assertEquals(PlannerWrite.Saved("rev-2"), client.jovenesPlannerWrite(PlannerWriteRequest.Create(PlannerCreateBody("T", PlannerForm.Group(body.newGroup)))))
        assertEquals("POST", transport.requests("/api/app/v1/jovenes/meetings").single().method)
        assertEquals(PlannerWrite.Stale, client.jovenesPlannerWrite(PlannerWriteRequest.Delete("ABC", PlannerDeleteBody("r"))))
        val delete = transport.requests("/api/app/v1/jovenes/meetings/abc").single()
        assertEquals("DELETE", delete.method)
        assertEquals("""{"rev":"r"}""", delete.bodyText)
        assertEquals(PlannerWrite.Unknown, client.jovenesPlannerWrite(PlannerWriteRequest.Program("abc", PlannerProgramBody("r", "2026-12-12", emptyList()))))
        assertEquals("never resent by itself", 1, transport.requests("/api/app/v1/jovenes/meetings/abc/program").size)
        assertEquals("PATCH", transport.requests("/api/app/v1/jovenes/meetings/abc/program").single().method)
    }
}
