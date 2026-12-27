package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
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

// «Clases del grupo» (J2b): the golden the server suite builds from the real doors (native/contract/jovenes-classes-bodies.json),
// the web's own checks and «Nuevo libro» rows over fixed cases (jovenes-classes-cases.json), the wire the phone sends, D5's
// answers and the book's run (A2): the iPhone's JovenesClassesTests, plus the controller and the sheets.

private val classesBodies: JsonObject by lazy { contract("jovenes-classes-bodies.json") }
private val classesCases: JsonObject by lazy { contract("jovenes-classes-cases.json") }

private fun classEntry(name: String): Pair<Int, ByteArray> {
    val e = classesBodies[name]!!.jsonObject
    return (e["status"] as JsonPrimitive).intOrNull!! to e["body"]!!.toString().encodeToByteArray()
}

internal fun goldenClasses(): ClassesBody {
    val (status, body) = classEntry("classes")
    return (PlannerRead.from(status, body, ClassesBody.serializer()) as PlannerRead.Loaded).body
}

private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun json(bytes: ByteArray): JsonObject = BackstageJson.parseToJsonElement(bytes.decodeToString()).jsonObject

private fun tokens(n: Int) = (0 until n).map { java.util.UUID.randomUUID().toString().lowercase() }

class JovenesClassesTest {
    // The reads (D1, D3)

    @Test fun theClassesBodyDecodes() {
        val body = goldenClasses()
        assertEquals("2026-12-10", body.today)
        assertEquals("otro-nivel", body.group)
        assertEquals("Otro Nivel", body.groupName)
        assertEquals(listOf("ON", "IN", "EM", "AD", "GU"), body.groups.map { it.monogram })
        val roster = body.rosters.first()
        assertEquals("Romanos", roster.series)
        assertEquals("1 de 4 clases hechas", ClassesCopy.held(roster.held, roster.total))
        assertEquals(listOf("Cap 1"), roster.past.map { it.title })
        assertEquals(listOf("2026-12", "2027-01"), roster.months.map { it.month })
        assertEquals("diciembre de 2026", roster.months.first().label)
        assertEquals(5, roster.all.size)
        val held = roster.past.first()
        assertTrue(held.done)
        assertFalse(held.open)
        assertEquals(true, held.responsable?.mine)
        val first = roster.months.first().classes.first()
        assertTrue(first.open)
        assertEquals(ClassTrack.Libro, first.track)
        assertEquals(listOf("Anel"), first.awayNames)
        assertEquals("Anel", first.form.responsable.storedName)
        assertTrue(first.form.responsable.member != null)
        assertNull(first.form.responsable.name)
        val gap = roster.months.first().classes[1]
        assertTrue(gap.isGap)
        assertEquals("No hubo clase", gap.heading)
        assertNull(gap.responsable)
        assertFalse(gap.published)
        // The group's people; their marked days reach this admin (D2).
        val anel = body.pickerPeople.first { it.name == "Anel" }
        assertTrue(anel.isAway("2026-12-15"))
        assertEquals(listOf("otro-nivel"), anel.groups)
        assertEquals("Anel", body.personName(anel.token))
        assertEquals("", body.newClass.series)
        assertEquals("11:40", body.newClass.time)
        assertEquals(listOf(ClassPick.NOBODY), body.newBook.rotation)
        assertEquals(10, body.newBook.count)
    }

    @Test fun theRosterOnScreen() {
        val body = goldenClasses()
        assertEquals("Romanos", body.roster(null)?.series)
        assertEquals("Romanos", body.roster("Romanos")?.series)
        assertEquals("a picked roster that went falls back to the first", "Romanos", body.roster("Ya no existe")?.series)
    }

    @Test fun swapCandidatesAreTheRostersOtherOpenClasses() {
        val roster = goldenClasses().rosters.first()
        val first = roster.months.first().classes.first()
        assertEquals(listOf("Cap 3", "Cap 4"), ClassesChecks.swapCandidates(roster, first).map { it.title })
        val held = roster.past.first()
        assertFalse(ClassesChecks.swapCandidates(roster, held).any { it.token == held.token })
    }

    @Test fun theShiftPreviewDecodes() {
        val (status, body) = classEntry("shiftPreview")
        val p = (ClassesAnswer.preview(status, body) as PlannerRead.Loaded).body
        assertEquals("rev-1", p.rev)
        assertEquals(listOf("Cap 2", "Cap 3", "Cap 4"), p.moves.map { it.title })
        assertEquals("the «No hubo clase» date is skipped", "2026-12-29", p.moves.first().to)
        assertEquals(listOf("2026-12-29"), p.collisions)
        assertTrue(p.marker.isNotEmpty())
        assertEquals(
            "El martes 15 de diciembre queda como «No hubo clase» (solo lo ven los líderes), y estas 3 clases se mueven una semana, cada una con su responsable:",
            ClassesCopy.shiftLead("2026-12-15", 3),
        )
        assertEquals("Ojo: martes 29 de diciembre ya tiene otra reunión del grupo.", ClassesCopy.collisions(p.collisions))
        assertNull(ClassesCopy.collisions(emptyList()))
    }

    @Test fun readRefusals() {
        val (status, body) = classEntry("notPlannable")
        assertEquals(PlannerRead.NotAllowed("No planeas las clases de este grupo."), PlannerRead.from(status, body, ClassesBody.serializer()))
        val invalid = """{"ok":false,"error":"invalid_shift","message":"Esta clase ya no se puede recorrer."}""".encodeToByteArray()
        assertEquals(PlannerRead.NotAllowed("Esta clase ya no se puede recorrer."), ClassesAnswer.preview(400, invalid))
        assertEquals(PlannerRead.Gone, ClassesAnswer.preview(404, """{"error":"gone"}""".encodeToByteArray()))
        assertEquals(PlannerRead.Failed, ClassesAnswer.preview(503, ByteArray(0)))
    }

    // The answers (D5)

    @Test fun writeAnswers() {
        fun answer(name: String) = classEntry(name).let { ClassesAnswer.write(it.first, it.second) }
        assertEquals(PlannerWrite.Saved("rev-new"), answer("saved"))
        assertEquals("a held later class stays on the preview", PlannerWrite.Refused(ClassesCopy.SHIFT_DONE), answer("shiftDone"))
        assertEquals(PlannerWrite.Stale, answer("shiftChanged"))
        assertEquals(PlannerWrite.NotAllowed("No planeas las clases de este grupo."), answer("notPlannable"))
        assertEquals(PlannerWrite.Stale, ClassesAnswer.write(409, """{"error":"stale"}""".encodeToByteArray()))
    }

    @Test fun bookAnswers() {
        fun answer(name: String) = classEntry(name).let { BookAnswer.from(it.first, it.second) }
        assertEquals(BookAnswer.Progress(12), answer("bookFull"))
        assertEquals(BookAnswer.Stopped(1, "El lugar es demasiado largo o tiene saltos de línea."), answer("bookPartial"))
        assertEquals(BookAnswer.Refused("Escribe el nombre del libro."), answer("bookInvalid"))
        assertEquals(BookAnswer.NotRun, BookAnswer.from(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()))
        assertEquals(BookAnswer.Unknown, BookAnswer.from(503, """{"error":"unknown"}""".encodeToByteArray()))
        assertEquals(BookAnswer.NoAccess, BookAnswer.from(403, """{"error":"forbidden"}""".encodeToByteArray()))
        assertEquals(BookAnswer.NoAccess, BookAnswer.from(404, ByteArray(0)))
        assertEquals("an ok with no count is not progress", BookAnswer.Unknown, BookAnswer.from(200, """{"ok":true}""".encodeToByteArray()))
        assertEquals(BookAnswer.Unknown, BookAnswer.from(500, ByteArray(0)))
    }

    @Test fun sheetEnds() {
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Clase creada"), null), ClassesEnd.sheet(PlannerWrite.Saved("r"), true, false))
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Clase guardada"), null), ClassesEnd.sheet(PlannerWrite.Saved("r"), false, false))
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Clase borrada"), null), ClassesEnd.sheet(PlannerWrite.Saved(null), false, true))
        assertEquals(
            PlannerSheetEnd.Close(AppToast.good("Clase guardada como borrador: todavía no la ve nadie"), null),
            ClassesEnd.sheet(PlannerWrite.Saved("r"), true, false, published = false),
        )
        assertEquals(PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.STALE), null), ClassesEnd.sheet(PlannerWrite.Stale, false, false))
        assertEquals(PlannerSheetEnd.Stay("x"), ClassesEnd.sheet(PlannerWrite.Refused("x"), true, false))
        assertEquals(PlannerSheetEnd.Frozen(PlannerCopy.UNKNOWN_CREATE), ClassesEnd.sheet(PlannerWrite.Unknown, true, false))
        assertEquals(PlannerSheetEnd.Settled(PlannerCopy.UNKNOWN_EDIT), ClassesEnd.sheet(PlannerWrite.Unknown, false, false))
        assertEquals(PlannerSheetEnd.Settled(PlannerCopy.UNKNOWN_EDIT), ClassesEnd.sheet(PlannerWrite.Unknown, false, true))
        assertEquals(PlannerSheetEnd.Lost, ClassesEnd.sheet(PlannerWrite.NoAccess, true, false))
        // «Recorrer» / «Cambiar con…»: words stay; a changed roster or a lost answer closes and reads, never repeats.
        assertEquals(PlannerSheetEnd.Close(AppToast.good("Rol recorrido una semana"), null), ClassesEnd.action(PlannerWrite.Saved(null), ClassesCopy.SHIFTED))
        assertEquals(PlannerSheetEnd.Stay(ClassesCopy.SHIFT_DONE), ClassesEnd.action(PlannerWrite.Refused(ClassesCopy.SHIFT_DONE), ""))
        assertEquals(PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.SHIFT_CHANGED), null), ClassesEnd.action(PlannerWrite.Stale, ""))
        assertEquals(PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.UNKNOWN_WRITE), null), ClassesEnd.action(PlannerWrite.Unknown, ""))
        assertEquals(PlannerSheetEnd.Stay(PlannerCopy.NOT_RUN), ClassesEnd.action(PlannerWrite.NotRun, ""))
        assertEquals(PlannerSheetEnd.Lost, ClassesEnd.action(PlannerWrite.NoAccess, ""))
    }

    // «Nuevo libro»'s run (A2–A4): only an untouched run may unfreeze

    @Test fun aBookRunsChunkByChunkToTheEnd() {
        val r = BookRun(tokens(25))
        assertEquals(BookRun.Step.Next(10), r.land(BookAnswer.Progress(10)))
        assertEquals(BookRun.Step.Next(20), r.land(BookAnswer.Progress(20)))
        assertEquals(BookRun.Step.Finished(25), r.land(BookAnswer.Progress(25)))
        assertEquals(25, r.created)
    }

    @Test fun aRefusalBeforeAnyRowUnfreezes() {
        assertEquals(BookRun.Step.Unfrozen("Escribe el nombre del libro."), BookRun(tokens(5)).land(BookAnswer.Refused("Escribe el nombre del libro.")))
        assertEquals("A4: row 0 of the first chunk wrote nothing", BookRun.Step.Unfrozen("No."), BookRun(tokens(5)).land(BookAnswer.Stopped(0, "No.")))
        assertEquals(BookRun.Step.Unfrozen(ClassesCopy.BOOK_NOT_RUN), BookRun(tokens(5)).land(BookAnswer.NotRun))
    }

    @Test fun afterARowLandedTheFormStaysFrozen() {
        val r = BookRun(tokens(12))
        assertEquals(BookRun.Step.Next(10), r.land(BookAnswer.Progress(10)))
        assertEquals(BookRun.Step.Stopped("Se crearon 11 de 12. No."), r.land(BookAnswer.Stopped(11, "No.")))
        assertEquals(11, r.created)
        assertEquals(BookRun.Step.Stopped("Se crearon 11 de 12. Otra cosa."), r.land(BookAnswer.Refused("Otra cosa.")))
        assertEquals(BookRun.Step.Stopped(ClassesCopy.BOOK_NOT_RUN), r.land(BookAnswer.NotRun))
        assertEquals(BookRun.Step.Finished(12), r.land(BookAnswer.Progress(12)))
    }

    @Test fun afterALostAnswerNothingUnfreezes() {
        val r = BookRun(tokens(5))
        assertEquals(BookRun.Step.Stopped(ClassesCopy.BOOK_UNKNOWN), r.land(BookAnswer.Unknown))
        assertTrue(r.sawUnknown)
        assertEquals("the repeat sends the SAME chunk (from 0) with the same tokens", 0, r.created)
        assertEquals(BookRun.Step.Stopped("x"), r.land(BookAnswer.Refused("x")))
        assertEquals(BookRun.Step.Stopped("Se crearon 0 de 5. y"), r.land(BookAnswer.Stopped(0, "y")))
        assertEquals(BookRun.Step.Stopped(ClassesCopy.BOOK_NOT_RUN), r.land(BookAnswer.NotRun))
        assertEquals("rows that landed answer already_created and count", BookRun.Step.Finished(5), r.land(BookAnswer.Progress(5)))
    }

    @Test fun anAnswerThatDoesNotMoveForwardStopsTheLoop() {
        val r = BookRun(tokens(25))
        assertEquals(BookRun.Step.Next(10), r.land(BookAnswer.Progress(10)))
        assertEquals("A3 broken: never send the same chunk forever", BookRun.Step.Stopped(ClassesCopy.BOOK_UNKNOWN), r.land(BookAnswer.Progress(10)))
        assertTrue(r.sawUnknown)
        assertEquals("and it never unfreezes", BookRun.Step.Stopped("Se crearon 10 de 25. x"), r.land(BookAnswer.Refused("x")))
    }

    @Test fun aBookThatLostAccessStops() {
        assertEquals(BookRun.Step.Lost, BookRun(tokens(3)).land(BookAnswer.NoAccess))
    }

    // The wire (D4)

    @Test fun theClassBodiesCarryExactKeys() {
        val body = goldenClasses()
        val create = json(ClassCreateBody("A1000000-0000-4000-8000-0000000000AA", body.newClass).encoded())
        assertEquals(setOf("token", "form"), create.keys)
        assertEquals("a1000000-0000-4000-8000-0000000000aa", create["token"].str())
        val form = create["form"]!!.jsonObject
        assertEquals(setOf("group", "series", "date", "time", "place", "title", "track", "done", "responsable", "notes", "published"), form.keys)
        val r = form["responsable"]!!.jsonObject
        assertEquals("null keys are sent, not dropped", setOf("member", "name", "storedName"), r.keys)
        assertTrue(r["member"] is JsonNull)

        val card = body.rosters.first().months.first().classes.first()
        assertEquals(setOf("rev", "seenDate", "form"), json(ClassUpdateBody("rev-1", card.date, card.form).encoded()).keys)
        assertEquals(setOf("rev", "seenDate", "done"), json(ClassDoneBody("rev-1", card.date, true).encoded()).keys)
        assertEquals(setOf("rev", "seenDate", "marker", "moves"), json(ClassShiftBody("rev-1", card.date, "m", listOf("a")).encoded()).keys)
        val swap = json(ClassSwapBody("rev-1", card.date, ClassSwapBody.Other("t", "r", "2026-12-29")).encoded())
        assertEquals(setOf("rev", "seenDate", "with"), swap.keys)
        assertEquals(setOf("token", "rev", "seenDate"), swap["with"]!!.jsonObject.keys)

        val book = body.newBook.copy(series = "Romanos", rotation = listOf(ClassPick(name = "Todos"), ClassPick.NOBODY))
        val chunk = json(BookChunkBody(book, listOf("a", "b"), 0).encoded())
        assertEquals(setOf("form", "tokens", "from"), chunk.keys)
        val sent = chunk["form"]!!.jsonObject
        assertEquals(listOf(setOf("member", "name"), setOf("member", "name")), sent["rotation"]!!.jsonArray.map { it.jsonObject.keys })
        assertEquals(1, (sent["firstChapter"] as JsonPrimitive).intOrNull)
        assertEquals("sin_clase", PlannerWireJson.encodeToJsonElement(ClassForm.serializer(), ClassForm(track = ClassTrack.SinClase)).jsonObject["track"].str())
    }

    // The web's checks (jovenes-classes-cases.json)

    @Test fun classProblemMatchesTheWeb() {
        val all = classesCases["classProblem"]!!.jsonArray.map { it.jsonObject }
        assertTrue(all.isNotEmpty())
        for (c in all) {
            val form = BackstageJson.decodeFromJsonElement(ClassForm.serializer(), c["form"]!!)
            assertEquals("${c["form"]}", c["problem"].str(), ClassesChecks.classProblem(form))
        }
    }

    @Test fun bookProblemMatchesTheWeb() {
        val all = classesCases["bookProblem"]!!.jsonArray.map { it.jsonObject }
        assertTrue(all.isNotEmpty())
        for (c in all) {
            val form = runCatching { BackstageJson.decodeFromJsonElement(BookForm.serializer(), c["form"]!!) }.getOrNull()
            if (form == null) {
                // 1.5 chapters: a whole-number field on the phone cannot hold it; the web refuses it as a chapter.
                assertEquals("${c["form"]}", "El primer capítulo debe ser un número.", c["problem"].str())
                continue
            }
            assertEquals("${c["form"]}", c["problem"].str(), ClassesChecks.bookProblem(form))
        }
    }

    @Test fun bookRowsMatchTheWeb() {
        val all = classesCases["bookRows"]!!.jsonArray.map { it.jsonObject }
        assertEquals(4, all.size)
        for (c in all) {
            val form = BackstageJson.decodeFromJsonElement(BookForm.serializer(), c["form"]!!)
            val expected = c["rows"]!!.jsonArray.map { it.jsonObject }
            val rows = ClassesChecks.bookRows(form)
            assertEquals(expected.size, rows.size)
            for ((row, want) in rows.zip(expected)) {
                assertEquals(want["date"].str(), row.date)
                assertEquals(want["title"].str(), row.title)
                assertEquals((want["published"] as JsonPrimitive).booleanOrNull, row.published)
                assertEquals(want["time"].str(), row.time)
                assertEquals(want["place"].str(), row.place)
                val r = want["responsable"]!!.jsonObject
                assertEquals(r["member"].str(), row.responsable.member)
                assertEquals(r["name"].str(), row.responsable.name)
                assertEquals(ClassTrack.Libro, row.track)
                assertEquals(JovenesText.trim(form.series), row.series)
            }
        }
    }

    // Words

    @Test fun words() {
        assertEquals("1 de 1 clase hecha", ClassesCopy.held(1, 1))
        assertEquals("1 clase creada", ClassesCopy.booked(1))
        assertEquals("10 clases creadas", ClassesCopy.booked(10))
        assertEquals("Se crearán 1 clase (máximo 60)", ClassesCopy.willCreate(1))
        assertEquals("Se crearán 10 clases (máximo 60)", ClassesCopy.willCreate(10))
        assertEquals("Otro Nivel todavía no tiene clases. Empieza con «Nuevo libro».", ClassesCopy.empty("Otro Nivel"))
        assertEquals(listOf("Libro", "Corazón", "No hubo clase"), ClassTrack.entries.map { it.label })
        assertEquals("Todos", ClassesCopy.rowName(ClassResponsable(name = " Todos "), emptyMap()))
        assertEquals("Anel", ClassesCopy.rowName(ClassResponsable(member = "t"), mapOf("t" to "Anel")))
        assertEquals("Sin responsable", ClassesCopy.rowName(ClassResponsable(), emptyMap()))
    }
}

/** The classes controller and its sheets, over stand-in calls. */
class JovenesClassesControllerTest {
    private class Rig(
        var load: (String?) -> PlannerRead<ClassesBody> = { PlannerRead.Loaded(goldenClasses()) },
        var write: (ClassWriteRequest) -> PlannerWrite = { PlannerWrite.Unknown },
        var book: (BookChunkBody) -> BookAnswer = { BookAnswer.Unknown },
    ) {
        val asked = mutableListOf<String?>()
        val writes = mutableListOf<ClassWriteRequest>()
        val chunks = mutableListOf<BookChunkBody>()
        val toasts = mutableListOf<AppToast>()
        val launched = mutableListOf<suspend () -> Unit>()
        var refreshed = 0
        val controller = JovenesClassesController(
            JovenesClassesController.Calls(
                load = { asked.add(it); load(it) },
                preview = { val (s, b) = classEntry("shiftPreview"); ClassesAnswer.preview(s, b) },
                write = { writes.add(it); write(it) },
                book = { chunks.add(it); book(it) },
                refreshMe = { refreshed++ },
            ),
        )
        val launch: (suspend () -> Unit) -> Unit = { launched.add(it) }
    }

    @Test fun aGroupThatIsNoLongerPlannableFallsBackToTheFirst() = runBlocking {
        val r = Rig(load = { g -> if (g == "invencibles") PlannerRead.NotAllowed("No.") else PlannerRead.Loaded(goldenClasses()) })
        r.controller.loadIfNeeded()
        r.controller.pick("Romanos")
        r.controller.show("invencibles")
        assertEquals(listOf(null, "invencibles", null), r.asked)
        val s = r.controller.state.value
        assertEquals("otro-nivel", s.body?.group)
        assertNull("a landed group starts on its first roster", s.picked)
        assertFalse(s.moving)
        val n = Rig(load = { PlannerRead.NotAllowed("No planeas.") })
        n.controller.loadIfNeeded()
        assertEquals(JovenesClassesPhase.NotAllowed("No planeas."), n.controller.state.value.phase)
        val u = Rig(load = { PlannerRead.Unavailable })
        u.controller.loadIfNeeded()
        assertEquals(JovenesClassesPhase.Unavailable, u.controller.state.value.phase)
        assertEquals(1, u.refreshed)
    }

    @Test fun hechoIsOneDoorAndALostAnswerReads() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        val card = r.controller.body!!.rosters.first().months.first().classes.first()
        r.controller.toggleDone(card) { r.toasts.add(it) }
        val sent = r.writes.single() as ClassWriteRequest.Done
        assertEquals(card.rev, sent.body.rev)
        assertEquals(!card.done, sent.body.done)
        assertEquals(listOf(AppToast.bad(ClassesCopy.UNKNOWN_WRITE)), r.toasts)
        assertEquals("the roster is read instead of repeating", 2, r.asked.size)
        assertNull(r.controller.state.value.ticking)
        val gap = r.controller.body!!.rosters.first().months.first().classes[1]
        r.controller.toggleDone(gap) {}
        assertEquals("a «No hubo clase» has no «Hecho»", 1, r.writes.size)
    }

    @Test fun aNewClassUsesTheRosterOnScreenAndShowsItWhenSaved() = runBlocking {
        val r = Rig(write = { PlannerWrite.Saved("r") })
        r.controller.loadIfNeeded()
        val open = r.controller.newClassSheet() as ClassesSheet.Klass
        assertEquals("Romanos", open.form.series)
        val sheet = ClassSheet(r.controller, open.body, open.form, null, open.token, { r.toasts.add(it) }, r.launch)
        sheet.edit { it.copy(series = " Hechos ", date = "2026-12-22", time = "11:40") }
        sheet.pick(PlannerChoice.Typed)
        sheet.save()
        assertEquals("Escribe el nombre o elige a una persona.", sheet.state.value.status.message)
        sheet.type("Todos")
        sheet.save()
        val sent = (r.writes.single() as ClassWriteRequest.Create).body
        assertEquals(open.token, sent.token)
        assertEquals("11:40", sent.form.time)
        assertEquals(listOf(AppToast.good(ClassesCopy.SAVED_DRAFT)), r.toasts)
        assertEquals("Hechos", r.controller.state.value.picked)
        assertTrue(sheet.state.value.status.closed)
        assertEquals(1, r.launched.size)
    }

    @Test fun anUnknownCreateFreezesAndAnEditWithoutRevisionSaysSo() = runBlocking {
        val r = Rig()
        r.controller.loadIfNeeded()
        val open = r.controller.newClassSheet() as ClassesSheet.Klass
        val sheet = ClassSheet(r.controller, open.body, open.form, null, open.token, {}, r.launch)
        sheet.save()
        assertTrue(sheet.state.value.status.frozen)
        assertEquals(SheetClose.Close, sheet.close())
        assertEquals("a frozen create reads the roster as it closes", 1, r.launched.size)
        val card = r.controller.body!!.rosters.first().months.first().classes.first().copy(rev = null)
        val edit = ClassSheet(r.controller, open.body, card.form, card, card.token, {}, r.launch)
        edit.save()
        assertEquals(ClassesCopy.NO_REV, edit.state.value.status.message)
    }

    @Test fun aBookRunsToTheEndWithTheSameTokens() = runBlocking {
        var calls = 0
        val r = Rig(book = { b -> calls++; if (calls == 1) BookAnswer.Unknown else BookAnswer.Progress(minOf(b.from + 10, b.tokens.size)) })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        var minted = 0
        val sheet = BookSheet(r.controller, body, body.newBook.copy(series = "Romanos", count = 12, firstDate = "2026-12-15", time = "11:40"), { r.toasts.add(it) }, r.launch) { "t${minted++}" }
        assertEquals(12, sheet.state.value.rows.size)
        sheet.create()
        assertEquals(ClassesCopy.BOOK_UNKNOWN, sheet.state.value.message)
        assertTrue(sheet.state.value.frozen)
        sheet.edit { it.copy(series = "Otro") }
        assertEquals("a frozen book keeps its form", "Romanos", sheet.state.value.form.series)
        sheet.create()
        assertEquals(listOf(0, 0, 10), r.chunks.map { it.from })
        assertTrue("every chunk names the same rows", r.chunks.all { it.tokens == r.chunks.first().tokens })
        assertEquals(12, minted)
        assertEquals(listOf(AppToast.good(ClassesCopy.booked(12))), r.toasts)
        assertTrue(sheet.state.value.closed)
        assertEquals("Romanos", r.controller.state.value.picked)
    }

    @Test fun aRefusedBookOpensTheFormAgain() = runBlocking {
        val r = Rig(book = { BookAnswer.Refused("Escribe el nombre del libro.") })
        r.controller.loadIfNeeded()
        val body = r.controller.body!!
        val sheet = BookSheet(r.controller, body, body.newBook.copy(series = "Romanos", firstDate = "2026-12-15"), {}, r.launch)
        sheet.create()
        assertFalse(sheet.state.value.frozen)
        assertEquals("Escribe el nombre del libro.", sheet.state.value.message)
        sheet.addResponsable()
        sheet.pick(1, PlannerChoice.Typed)
        sheet.type(1, "Todos")
        sheet.moveUp(1)
        assertEquals(listOf(ClassPick(name = "Todos"), ClassPick.NOBODY), sheet.state.value.form.rotation)
        sheet.remove(0)
        assertEquals(listOf(ClassPick.NOBODY), sheet.state.value.form.rotation)
        sheet.remove(0)
        assertEquals("the last responsable stays", 1, sheet.state.value.form.rotation.size)
    }

    @Test fun shiftAndSwap() = runBlocking {
        val r = Rig(write = { if (it is ClassWriteRequest.Shift) PlannerWrite.Refused(ClassesCopy.SHIFT_DONE) else PlannerWrite.Saved("r") })
        r.controller.loadIfNeeded()
        val roster = r.controller.body!!.rosters.first()
        val first = roster.months.first().classes.first()
        val shift = ShiftSheet(r.controller, first, { r.toasts.add(it) }, r.launch)
        shift.load()
        shift.confirm()
        val sent = (r.writes.single() as ClassWriteRequest.Shift).body
        assertEquals("rev-1", sent.rev)
        assertEquals(3, sent.moves.size)
        assertEquals(ClassesCopy.SHIFT_DONE, shift.state.value.message)
        assertFalse(shift.state.value.closed)

        val open = r.controller.swapSheet(first) as ClassesSheet.Swap
        assertEquals(listOf("Cap 3", "Cap 4"), open.candidates.map { it.title })
        val swap = SwapSheet(r.controller, first, open.candidates, { r.toasts.add(it) }, r.launch)
        swap.confirm()
        assertEquals("nothing chosen, nothing sent", 1, r.writes.size)
        swap.choose(open.candidates.first())
        swap.confirm()
        val trade = (r.writes.last() as ClassWriteRequest.Swap).body
        assertEquals(open.candidates.first().token, trade.with.token)
        assertEquals(listOf(AppToast.good(ClassesCopy.SWAPPED)), r.toasts)
        assertTrue(swap.state.value.closed)
    }
}

/** The J2b doors, through the real client and a scripted network. */
class JovenesClassesDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        val classes = classesBodies["classes"]!!.jsonObject["body"].toString()
        transport.enqueue("/api/app/v1/jovenes/classes", ScriptedTransport.Reply(200, classes))
        transport.enqueue("/api/app/v1/jovenes/classes", ScriptedTransport.Reply(200, """{"ok":true,"rev":"r"}"""))
        transport.enqueue("/api/app/v1/jovenes/classes/abc/shift", ScriptedTransport.Reply(400, """{"error":"invalid_shift"}"""))
        transport.enqueue("/api/app/v1/jovenes/classes/abc/done", ScriptedTransport.Reply(200, """{"ok":true,"rev":"r2"}"""))
        transport.enqueue("/api/app/v1/jovenes/classes/book", ScriptedTransport.Reply(200, """{"ok":true,"created":10}"""))
        transport.enqueue("/api/app/v1/jovenes/meetings/abc", ScriptedTransport.Reply(200, """{"ok":true}"""))
        val client = api(transport)
        assertTrue(client.jovenesClasses("otro-nivel") is PlannerRead.Loaded)
        assertTrue(transport.requests("/api/app/v1/jovenes/classes").first().url.endsWith("/classes?group=otro-nivel"))
        val body = goldenClasses()
        assertEquals(PlannerWrite.Saved("r"), client.jovenesClassWrite(ClassWriteRequest.Create(ClassCreateBody("T", body.newClass))))
        assertEquals("POST", transport.requests("/api/app/v1/jovenes/classes").last().method)
        assertEquals(PlannerRead.NotAllowed(ClassesCopy.CANNOT_SHIFT), client.jovenesShiftPreview("ABC"))
        assertEquals("GET", transport.requests("/api/app/v1/jovenes/classes/abc/shift").single().method)
        assertEquals(PlannerWrite.Saved("r2"), client.jovenesClassWrite(ClassWriteRequest.Done("abc", ClassDoneBody("r", "2026-12-15", true))))
        assertEquals(BookAnswer.Progress(10), client.jovenesBookChunk(BookChunkBody(body.newBook, listOf("a"), 0)))
        assertEquals(PlannerWrite.Saved(null), client.jovenesClassWrite(ClassWriteRequest.Delete("abc", PlannerDeleteBody("r"))))
        assertEquals("a delete is J2a's meeting door", "DELETE", transport.requests("/api/app/v1/jovenes/meetings/abc").single().method)
        assertEquals(PlannerWrite.Unknown, client.jovenesClassWrite(ClassWriteRequest.Swap("abc", ClassSwapBody("r", "d", ClassSwapBody.Other("x", "r", "d")))))
        assertEquals(BookAnswer.Unknown, client.jovenesBookChunk(BookChunkBody(body.newBook, listOf("a"), 0)))
        assertEquals(PlannerRead.Failed, client.jovenesClasses(null))
    }
}
