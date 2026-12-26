package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Editar mes»'s sheets that write at once (the iPhone's Views/MonthEditSheets.swift without the drawing): «Nuevo
// servicio», «Intercambiar», «Limpiar mes», «Equidad» with «Registrar elegibilidad», «Mover a otro mes», and the words
// and lists the month's screens read (Views/MonthEditViews.swift).

class MonthEditSheetsTest {
    private class Rig {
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
        val controller = MonthEditController(
            "2026-11-01",
            MonthEditController.Calls(
                check = { checks.add(it); replies.removeFirstOrNull() ?: MonthEditJson.answer(removing = listOf("changes")) },
                save = { saves.add(it); saveReplies.removeFirstOrNull() ?: MonthSaveOutcome.Unknown(emptyList()) },
                create = { creates.add(it); createReplies.removeFirstOrNull() ?: MonthCreateOutcome.Unknown },
                swap = { swaps.add(it); swapReplies.removeFirstOrNull() ?: MonthSwapOutcome.Unknown },
                deletesCheck = { deleteChecks.add(it); deleteCheckReplies.removeFirstOrNull() ?: MonthDeletesCheckOutcome.Failed },
                delete = { deletes.add(it); deleteReplies.removeFirstOrNull() ?: MonthDeleteOutcome.RepeatSame },
                fairness = { fairnessReplies.removeFirstOrNull() ?: MonthFairnessOutcome.Failed },
                register = { registers.add(it); registerReplies.removeFirstOrNull() ?: MonthRegisterOutcome.Unknown },
                changed = { changed.add(it) },
            ),
            pause = { },
        )
        val s get() = controller.state.value

        suspend fun opened(): Rig {
            controller.check(emptyList())
            return this
        }
    }

    private fun json(text: String) = BackstageJson.parseToJsonElement(text)

    // MARK: «Nuevo servicio»

    @Test fun createChecksTheFormAndAnUnknownAnswerKeepsTheBody() = runBlocking {
        val r = Rig().opened()
        r.controller.present(MonthSheet.Create)
        val sheet = MonthCreateSheet(r.controller)
        assertEquals("Elige la fecha.", sheet.problem)
        assertTrue(sheet.days.all { MonthCalendar.weekday(it) == 0 && it >= "2026-11-01" })
        sheet.setDate("2026-11-07")
        assertEquals("Esa fecha no es domingo.", sheet.problem)
        sheet.setType(MonthCreateType.Special)
        assertEquals("a special counts for nothing by default", false, sheet.state.value.form.countsForFairness)
        assertEquals("Escribe el nombre del especial.", sheet.problem)
        sheet.setName("Bautizos")
        sheet.setTime("7pm")
        assertEquals("Escribe la hora como 18:30.", sheet.problem)
        sheet.setTime("19:00")
        assertNull(sheet.problem)
        sheet.create()
        assertEquals(json("{\"date\":\"2026-11-07\",\"type\":\"special\",\"name\":\"Bautizos\",\"time\":\"19:00\",\"worshipNight\":false}"), json(r.creates.single()))
        assertEquals(MonthEditCopy.CREATE_UNKNOWN, sheet.state.value.line)
        assertFalse(sheet.state.value.dismissible)
        sheet.setName("Otro")
        assertEquals("the form is locked over an unknown answer", "Bautizos", sheet.state.value.form.name)
        r.createReplies.add(MonthCreateOutcome.Created("new-1", true))
        sheet.createAgain()
        assertEquals("the SAME body", r.creates[0], r.creates[1])
        assertNull(r.s.sheet)
        assertEquals(listOf<AppToast?>(AppToast.info("Ese servicio ya estaba creado")), r.changed)
    }

    @Test fun aRefusedCreateSaysWhy() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthCreateSheet(r.controller)
        sheet.setDate("2026-11-08")
        r.createReplies.add(MonthCreateOutcome.Refused("ambiguous_target", null))
        sheet.create()
        assertEquals("Ya hay un domingo ese día.", sheet.state.value.line)
        assertNull(sheet.state.value.unsettled)
    }

    // MARK: «Intercambiar»

    @Test fun swapPicksTwoServicesPreviewsAndNeverResends() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthSwapSheet(r.controller, "sun1")
        assertTrue(sheet.services.isNotEmpty())
        assertEquals("sun1", sheet.first?.service)
        sheet.toggle("sat7")
        assertEquals(MonthEditCopy.SWAP_SATURDAY_TEAM, sheet.blocked)
        assertFalse(sheet.canSwap)
        sheet.toggle("sat7")
        sheet.toggle("sun8")
        assertFalse("two chosen: a third is off", sheet.enabled("sun15"))
        sheet.setKind(MonthSwapKind.Bgv)
        val preview = sheet.preview!!
        assertEquals(2, preview.sides.size)
        assertTrue(sheet.canSwap)
        sheet.swap()
        val body = json(r.swaps.single()).jsonObject
        assertEquals(JsonPrimitive("section"), body["kind"])
        assertEquals(JsonPrimitive("BGVs"), body["path"])
        assertEquals(MonthEditCopy.SWAP_UNKNOWN, sheet.state.value.line)
        assertTrue(sheet.state.value.settled)
        assertFalse(sheet.canSwap)
        sheet.swap()
        assertEquals("never resent", 1, r.swaps.size)
        sheet.reload()
        assertEquals("the month read again", 2, r.checks.size)
    }

    @Test fun aLandedSwapReadsTheMonthAgain() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthSwapSheet(r.controller, "sun1")
        sheet.toggle("sun8")
        r.swapReplies.add(MonthSwapOutcome.Done)
        sheet.swap()
        assertEquals(listOf<AppToast?>(AppToast.good("Intercambiado")), r.changed)
    }

    // MARK: «Limpiar mes»

    @Test fun deletesHoldOneRepeatThenOnlyAFreshCheck() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthDeletesSheet(r.controller)
        val raw = MonthEditJson.obj("deletesCheckAnswer").toString()
        r.deleteCheckReplies.add(MonthDeletesCheckOutcome.from(200, raw.encodeToByteArray()))
        sheet.runCheck()
        assertEquals(json("{\"month\":\"2026-11\",\"include\":\"drafts\"}"), json(r.deleteChecks.single()))
        val hold = sheet.action as MonthDeletesSheet.Action.Hold
        assertEquals("Mantén para borrar 1 servicio", hold.label)
        assertEquals("Borrar 1 servicio", hold.plain)
        assertEquals("Borrar 4 servicios", MonthDeletesSheet.deleteLabel(4))
        assertEquals(MonthEditJson.obj("deleteBody"), json(hold.body))
        assertEquals("Se borra 1 servicio:", MonthDeletesSheet.headline(1))
        assertEquals("4 publicados se quedan.", MonthDeletesSheet.publishedSkipped(4))
        sheet.delete()
        assertEquals(MonthEditCopy.DELETE_UNKNOWN, sheet.state.value.line)
        assertTrue(sheet.state.value.touched)
        assertEquals(MonthDeletesSheet.Action.DeleteAgain, sheet.action)
        sheet.deleteAgain()
        assertEquals("the SAME body", r.deletes[0], r.deletes[1])
        assertEquals("one «Borrar de nuevo», then a fresh check", MonthDeletesSheet.Action.CheckAgain, sheet.action)
        r.deleteCheckReplies.add(MonthDeletesCheckOutcome.from(200, raw.encodeToByteArray()))
        sheet.runCheck()
        r.deleteReplies.add(MonthDeleteOutcome.Done(1))
        sheet.delete()
        assertEquals(listOf<AppToast?>(AppToast.good("Se borró 1 servicio")), r.changed)
    }

    @Test fun includingPublishedChecksAgain() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthDeletesSheet(r.controller)
        sheet.setIncludePublished(true)
        assertEquals(json("{\"month\":\"2026-11\",\"include\":\"all\"}"), json(r.deleteChecks.single()))
        assertEquals("No se pudo revisar el mes. Intenta de nuevo.", sheet.state.value.line)
        assertNull(sheet.action)
    }

    // MARK: «Equidad»

    @Test fun fairnessRegistersAndReadsAgain() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthFairnessSheet(r.controller)
        val answer = MonthEditJson.obj("fairnessAnswer")
        val registrable = JsonObject(answer + ("recordBinds" to JsonPrimitive(false)) + ("environment" to JsonPrimitive("preview")))
        r.fairnessReplies.add(MonthFairnessOutcome.from(200, registrable.toString().encodeToByteArray()))
        sheet.read()
        val state = sheet.state.value
        assertNotNull(state.fairness)
        assertEquals("DL", state.current?.tab)
        assertEquals(5, state.top)
        assertEquals("Elegibilidad registrada; puedes reemplazarla", sheet.registerLead)
        assertEquals("Equidad · Noviembre", sheet.title)
        assertEquals("¿Registrar la elegibilidad de noviembre?", sheet.confirmTitle)
        assertTrue(sheet.confirmation.contains(MonthEditCopy.registerReplace("2026-11-02")))
        assertTrue(sheet.confirmation.contains(MonthEditCopy.REGISTER_FROZEN))
        assertTrue(sheet.confirmation.contains(MonthEditCopy.REGISTER_DEV))
        assertTrue(sheet.canRegister)
        r.registerReplies.add(MonthRegisterOutcome.Done)
        r.fairnessReplies.add(MonthFairnessOutcome.from(200, registrable.toString().encodeToByteArray()))
        sheet.register()
        assertEquals(json("{\"month\":\"2026-11\",\"expectedRev\":\"rev-2026-11\"}"), json(r.registers.single()))
        assertEquals("Registrado ✓", sheet.state.value.line)
        assertTrue(sheet.state.value.lineIsGood)
        assertEquals("the month read again under the sheet", 2, r.checks.size)
        assertEquals("Le tocaba 2.5 · tuvo 3", MonthFairnessSheet.rowLine(state.current!!.rows[0]))
    }

    // MARK: «Mover a otro mes»

    @Test fun aMoveToAnotherMonthIsCheckedThereAndSavedThere() = runBlocking {
        val r = Rig().opened()
        val sheet = MonthMoveSheet(r.controller, "sat7", "2026-12-05")
        assertEquals("Mover a diciembre", sheet.title)
        r.replies.add(MonthEditJson.answer())
        sheet.start()
        val body = json(r.checks[1]).jsonObject
        assertEquals(JsonPrimitive("2026-12"), body["month"])
        assertEquals(listOf("sat7"), body["incoming"]!!.jsonArray.map { (it as JsonPrimitive).content })
        assertEquals(MonthMoveSheet.Action.Move(true), sheet.action)
        r.saveReplies.add(MonthEditJson.save(MonthEditJson.obj("saveAnswer").toString()))
        sheet.save()
        assertEquals(1, r.saves.size)
        assertEquals("the source month read again", 3, r.checks.size)
        assertTrue(r.changed.single()!!.text.contains("Míralo en diciembre."))
    }

    // MARK: The words and lists

    @Test fun theMonthsListsAndWords() = runBlocking {
        val r = Rig()
        r.replies.add(MonthEditJson.answer())
        r.controller.check(emptyList())
        val edit = r.s.edit
        val services = edit.shown!!.board.services
        val special = edit.board!!.service("esp18")!!
        assertEquals("Noche de alabanza", MonthEditViews.title(special))
        assertEquals("Domingo", MonthEditViews.title(edit.board!!.service("sun1")!!))
        assertTrue(MonthEditViews.facts(special).startsWith("19:00 · "))
        assertTrue(MonthEditViews.facts(special).endsWith("No cuenta para equidad"))
        assertTrue(MonthEditViews.findings(special, edit).contains("No cuenta para equidad"))
        val rows = MonthEditViews.rows(services)
        assertEquals(TeamSection.Voces, rows.first().section)
        assertEquals("voices first", rows.map { it.section }, rows.map { it.section }.sortedBy { it.ordinal })
        assertTrue(MonthEditViews.uncoveredCount(services, "2026-11-01") > 0)
        assertEquals("Sin cubrir · 3", MonthEditViews.uncoveredChip(3))
        val bar = MonthEditViews.bar(edit)
        assertFalse(bar.waiting)
        assertEquals(edit.changes.flatMap { it.lines }.first(), bar.first)
        val actions = MonthEditViews.actions(edit, "Noviembre")
        assertEquals(6, actions.size)
        assertEquals("Y registrar la elegibilidad de noviembre", actions.first { it.action == MonthEditViews.Action.Fairness }.detail)
        assertEquals(MonthEditViews.fillDefault(MonthEditViews.fillable(edit, "2026-11-01")).size <= 10, true)
        assertEquals(setOf("a"), MonthEditViews.fillToggle(emptySet(), "a"))
        val p = edit.answer!!.participation!!
        val load = MonthEditViews.loadRows(p, MonthPeopleGroup.Voces, MonthPeopleSort.Most, true)
        assertEquals(load.sortedByDescending { it.value }.map { it.value }, load.map { it.value })
        assertTrue(MonthEditViews.average(load).startsWith("Promedio "))
        assertEquals(MonthPersonNote.Note("No declara Bass", MonthPersonNote.Tone.Warning), MonthPersonNote.of(MonthBoard.Member("t", "X", undeclared = true), false, "Bass"))
        assertEquals(MonthPersonNote.Note("Entra", MonthPersonNote.Tone.Positive), MonthPersonNote.of(MonthBoard.Member("t", "X"), true, "Bass"))
        assertEquals("¿Descartar los 2 cambios de noviembre?", MonthEditCopy.discard(2, "Noviembre"))
        assertTrue(MonthEditViews.isTime("09:30"))
        assertFalse(MonthEditViews.isTime("24:00"))
    }
}
