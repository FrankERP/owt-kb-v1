package com.owtbackstage.core

import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// 2026-12-17 18:00 UTC: noon in Mexico City.
private const val NOON = 1_797_530_400_000L
private const val DOOR = "/api/app/v1/me/availability"

private fun read(days: List<MyAvailabilityDay>, readAt: String = "2026-12-17T18:00:00.000Z") = MyAvailabilityRead(
    readAt = readAt,
    today = "2026-12-17",
    until = "2027-12-17",
    days = days,
    upcoming = days.size,
)

private fun saved(days: List<MyAvailabilityDay>, droppedPast: List<String> = emptyList()) =
    MyAvailabilitySaved(ok = true, days = days, upcoming = days.size, droppedPast = droppedPast)

// The server suite's own golden (native/contract/my-availability-bodies.json), the same file the iPhone's tests read,
// instead of hand-typed bodies that could drift from the server (Fable review 2026-12-23).
private val contract: JsonObject by lazy {
    BackstageJson.parseToJsonElement(File("../../contract/my-availability-bodies.json").readText()).jsonObject
}

private fun group(name: String): JsonObject = contract[name]!!.jsonObject

/** A contract answer (`status` + `body`) as the door's outcome. */
private fun outcome(key: String, inGroup: String = "answers"): MyAvailabilitySaveOutcome {
    val answer = group(inGroup)[key]!!.jsonObject
    val body: JsonElement = answer["body"]!!
    return MyAvailabilitySaveOutcome.from(answer["status"]!!.jsonPrimitive.int, body.toString().toByteArray())
}

class MyAvailabilityRulesTest {
    @Test fun trimIsJavaScripts() {
        assertEquals("viaje", JSTrim.trim("\u00A0\u2003viaje\uFEFF\n"))
        assertEquals("\u0085x", JSTrim.trim("\u0085x"))
        assertEquals(2, JSTrim.length(" 😀 "))
    }

    @Test fun labels() {
        assertEquals("Sábado 19 de diciembre", DayMath.dayLabel("2026-12-19"))
        assertEquals("Del 12 al 15 de diciembre", DayMath.rangeLabel("2026-12-12", "2026-12-15"))
        assertEquals("Del 30 de diciembre de 2026 al 2 de enero de 2027", DayMath.rangeLabel("2026-12-30", "2027-01-02"))
        assertEquals("14 y 21 de diciembre, 3 de enero", DayMath.listLabel(listOf("2026-12-21", "2027-01-03", "2026-12-14")))
        assertEquals("1, 2, 3, 4 y 5 de enero y 2 más", DayMath.listLabel((1..7).map { "2027-01-0$it" }))
        assertEquals("13 dic", DayMath.chipLabel("2026-12-13"))
    }

    @Test fun dayArithmetic() {
        assertFalse(DayMath.isRealDay("2026-02-30"))
        assertEquals("2027-01-01", DayMath.add("2026-12-31", 1))
        assertEquals(6, DayMath.weekday("2026-12-20")) // a Sunday
        assertEquals(listOf("2026-12-20", "2026-12-27"), DayMath.firstDates(6, 2, "2026-12-17"))
        assertEquals(listOf("2026-12-20", "2027-01-03"), DayMath.series("2026-12-20", 2, "2027-01-10"))
        assertEquals(3, DayMath.run("2026-12-30", "2027-01-01").size)
        assertEquals("2027-11", DayMath.months("2026-12-17").last())
    }

    @Test fun theReadDecodes() {
        val body = group("readAnswer").toString().toByteArray()
        val read = (MyAvailabilityReadOutcome.from(200, body) as MyAvailabilityReadOutcome.Loaded).read
        assertEquals("2026-12-08", read.today)
        assertEquals("2027-12-08", read.until)
        assertEquals(MyAvailabilityDay("2026-12-13", "Viaje"), read.days.first())
        assertEquals(listOf("sat"), read.services.first().tones)
        assertTrue(read.rehearsal)
    }

    /** The golden's fixed edit list: 10 held (reason untouched), 20's reason cleared, 24 «Boda», 27 removed. */
    @Test fun bodyIsTheGoldensBytes() {
        val body = MyAvailabilityBody.of(
            mapOf(
                "2026-12-27" to DayEnd.Cleared,
                "2026-12-24" to DayEnd.Marked(NoteValue.Set("Boda")),
                "2026-12-10" to DayEnd.Marked(NoteValue.Keep),
                "2026-12-20" to DayEnd.Marked(NoteValue.Set("")),
            ),
        )
        assertEquals(group("bodies")["changes"].toString(), body.encoded().decodeToString())
    }

    @Test fun everyContractAnswerMapsToItsOutcome() {
        for (key in listOf("saved", "savedMerged", "nothingToDo", "droppedPast", "droppedOutside")) {
            assertTrue(key, outcome(key) is MyAvailabilitySaveOutcome.Saved)
        }
        assertEquals(MyAvailabilitySaveOutcome.Busy, outcome("busy"))
        assertEquals(MyAvailabilitySaveOutcome.Invalid, outcome("invalid"))
        assertEquals(MyAvailabilitySaveOutcome.Unavailable, outcome("unavailable"))
        assertEquals(MyAvailabilitySaveOutcome.Unknown, outcome("unknown"))
        assertEquals(MyAvailabilitySaveOutcome.Refused, outcome("forbidden", inGroup = "guard"))
        assertEquals(MyAvailabilitySaveOutcome.Refused, outcome("notFound", inGroup = "guard"))
        // Only the door's own JSON is known (D5 «Outcomes»): anything else is Unknown.
        assertEquals(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.from(409, "<html>".toByteArray()))
        assertEquals(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.from(502, "{}".toByteArray()))
        assertEquals(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.from(200, "<html>".toByteArray()))
        assertEquals(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.from(503, "{}".toByteArray()))
    }

    @Test fun mergedWords() {
        assertEquals("Guardado. Además cambió 1 día desde otro lugar: 20 de diciembre.", MyAvailabilityCopy.merged(listOf("2026-12-20"), true))
        assertEquals("Cambiaron 2 días desde otro lugar: 20 y 21 de diciembre.", MyAvailabilityCopy.merged(listOf("2026-12-20", "2026-12-21"), false))
    }
}

class MyAvailabilityStoreTest {
    private class Rig(var clock: Long = NOON) {
        val reads = ArrayDeque<MyAvailabilityReadOutcome>()
        val saves = ArrayDeque<MyAvailabilitySaveOutcome>()
        val sent = mutableListOf<MyAvailabilityBody>()
        val later = mutableListOf<Pair<Long, suspend () -> Unit>>()
        var member: String? = "m1"
        val store = MyAvailabilityStore(
            MyAvailabilityCalls(
                read = { reads.removeFirstOrNull() ?: MyAvailabilityReadOutcome.Failed },
                save = { body -> sent.add(body); saves.removeFirstOrNull() ?: MyAvailabilitySaveOutcome.NotSent },
                memberId = { member },
                now = { clock },
                after = { delay, work -> later.add(delay to work) },
            ),
        )
        val s get() = store.state.value
    }

    private suspend fun ready(r: Rig, days: List<MyAvailabilityDay> = emptyList()) {
        r.reads.add(MyAvailabilityReadOutcome.Loaded(read(days)))
        r.store.loadIfNeeded()
    }

    @Test fun aFailedFirstReadIsNotAnEmptyCalendar() = runBlocking {
        val r = Rig()
        r.store.loadIfNeeded()
        assertEquals(AvailabilityPhase.Failed, r.s.phase)
        assertEquals(AvailabilitySummary.Unknown, r.s.summary)
    }

    @Test fun markAndUnmarkAgainCountsZero() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-20"))
        assertEquals(AvailabilitySummary.Unsaved(1), r.s.summary)
        assertTrue(r.s.isUnsaved("2026-12-20"))
        r.store.unmark(listOf("2026-12-20"))
        assertEquals(0, r.s.pendingCount)
        assertFalse(r.s.canSave)
        // A past day and a day past `until` cannot be edited.
        assertEquals(0, r.store.mark(listOf("2026-12-16", "2027-12-18")).count)
    }

    @Test fun undoPutsBackWhatWasThere() = runBlocking {
        val r = Rig()
        ready(r, listOf(MyAvailabilityDay("2026-12-24", "Navidad")))
        val undo = r.store.unmark(listOf("2026-12-24"))
        assertFalse(r.s.isMarked("2026-12-24"))
        r.store.restore(undo)
        assertEquals("Navidad", r.s.shown("2026-12-24"))
        assertTrue(r.s.pending.isEmpty())
    }

    @Test fun aSaveLandsAndSaysGuardado() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-20"))
        r.store.setReason(listOf("2026-12-20"), "Viaje")
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(MyAvailabilityDay("2026-12-20", "Viaje")))))
        r.store.save()
        assertEquals(1, r.sent.size)
        assertEquals("""{"changes":[{"date":"2026-12-20","marked":true,"note":"Viaje"}]}""", r.sent[0].encoded().decodeToString())
        assertTrue(r.s.pending.isEmpty())
        assertEquals(AppToast.good(MyAvailabilityCopy.SAVED), r.s.toast)
        assertEquals(AvailabilitySummary.Days(1), r.s.summary)
        assertNull(r.s.saveLine)
    }

    @Test fun aChangeFromElsewhereIsNamedAfterTheSave() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-20"))
        r.saves.add(
            MyAvailabilitySaveOutcome.Saved(saved(listOf(MyAvailabilityDay("2026-12-20", null), MyAvailabilityDay("2026-12-31", null)))),
        )
        r.store.save()
        assertEquals("Guardado. Además cambió 1 día desde otro lugar: 31 de diciembre.", r.s.mergeNotice)
        assertEquals(setOf("2026-12-31"), r.s.mergePulse)
    }

    @Test fun aRefusedSaveKeepsTheEdits() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-20"))
        r.saves.add(MyAvailabilitySaveOutcome.Busy)
        r.store.save()
        assertEquals(SaveLine.NotSaved, r.s.saveLine)
        assertEquals(1, r.s.pendingCount)
        assertFalse(r.s.locked)
        // Editing again clears the line.
        r.store.mark(listOf("2026-12-21"))
        assertNull(r.s.saveLine)
    }

    @Test fun twoLostAnswersLockUntilAReadAfterTheExpiry() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-20"))
        r.saves.add(MyAvailabilitySaveOutcome.Unknown)
        r.saves.add(MyAvailabilitySaveOutcome.Unknown)
        r.store.save()
        assertEquals(2, r.sent.size)
        assertTrue(r.s.locked)
        assertEquals(SaveLine.Unconfirmed, r.s.saveLine)
        // A different body is refused while locked; the same one may go again.
        r.store.mark(listOf("2026-12-21"))
        assertFalse(r.s.canSave)
        r.store.unmark(listOf("2026-12-21"))
        // While locked the reference is base ⊕ sent: 21 dashed until the store settles, the pending 20 kept.
        assertTrue(r.s.pending.containsKey("2026-12-20"))
        // The confirming read, started after the expiry, settles it whatever the request did.
        r.clock = NOON + MyAvailabilityStore.LOCK_MILLIS
        r.reads.add(MyAvailabilityReadOutcome.Loaded(read(listOf(MyAvailabilityDay("2026-12-20", null)))))
        val confirm = r.later.last { it.first == MyAvailabilityStore.LOCK_MILLIS }.second
        confirm()
        assertFalse(r.s.locked)
        assertNull(r.s.saveLine)
        assertTrue(r.s.isMarked("2026-12-20"))
        assertEquals(0, r.s.pendingCount)
        assertNull("its own day is not «changed elsewhere»", r.s.mergeNotice)
    }

    @Test fun aReadNamesWhatChangedElsewhere() = runBlocking {
        val r = Rig()
        ready(r, listOf(MyAvailabilityDay("2026-12-20", null)))
        r.reads.add(MyAvailabilityReadOutcome.Loaded(read(listOf(MyAvailabilityDay("2026-12-20", null), MyAvailabilityDay("2026-12-27", null)))))
        r.store.read()
        assertEquals("Cambió 1 día desde otro lugar: 27 de diciembre.", r.s.mergeNotice)
    }

    @Test fun pastChangesAreDroppedBeforeSending() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.mark(listOf("2026-12-17", "2026-12-20"))
        r.clock = NOON + 24 * 3_600_000L // the next day
        r.saves.add(MyAvailabilitySaveOutcome.Busy)
        r.store.save()
        assertEquals(listOf("2026-12-20"), r.sent[0].changes.map { it.date })
        assertEquals(listOf(MyAvailabilityCopy.pastDropped(1)), r.s.notes)
    }

    // A tap marks and saves (package «Los momentos», C)

    private val sat = "2026-12-19"
    private val sun = "2026-12-20"
    private fun day(date: String) = MyAvailabilityDay(date)

    /** What the store left for its own scope runs now, in order (with what that leaves in turn). */
    private suspend fun Rig.settle() {
        while (later.any { it.first == 0L }) later.removeAt(later.indexOfFirst { it.first == 0L }).second()
    }

    @Test fun aTapSavesOnlyThatDayAndLeavesTheDraftAlone() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.markSeries(listOf("2026-12-24"), "Viaje")
        assertTrue(r.store.markNow(sat))
        assertTrue("its six seconds wait for the answer", r.s.tapsWait)
        assertTrue("on screen at once", r.s.isMarked(sat))
        assertTrue("and not saved yet", r.s.isUnsaved(sat))
        assertEquals("the bar counts only the draft", 1, r.s.pendingCount)
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sat)))))
        r.settle()
        assertEquals(listOf(MyAvailabilityBody(listOf(MyAvailabilityChange(sat, true)))), r.sent)
        assertFalse(r.s.isUnsaved(sat))
        assertEquals(mapOf("2026-12-24" to DayEnd.Marked(NoteValue.Set("Viaje"))), r.s.pending)
        assertNull("the day's own line says it, not «Guardado»", r.s.toast)
        assertEquals(0, r.s.savedCount)
        assertEquals(1, r.s.tapsSaved)
        assertFalse(r.s.auto)
        assertEquals(listOf(QuickTap(sat, null)), r.s.taps)
        assertFalse(r.s.tapsWait)
    }

    @Test fun undoingATapTakesTheDayOffTheServer() = runBlocking {
        val r = Rig()
        ready(r)
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sat)))))
        r.store.markNow(sat)
        r.settle()
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(emptyList())))
        r.store.undoTaps()
        assertFalse(r.s.isMarked(sat))
        r.settle()
        assertEquals(MyAvailabilityBody(listOf(MyAvailabilityChange(sat, false))), r.sent.last())
        assertTrue(r.s.base.isEmpty() && r.s.pending.isEmpty() && r.s.quick.isEmpty())
    }

    @Test fun aRefusedTapGoesBackAndSaysSo() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.markNow(sat)
        r.saves.add(MyAvailabilitySaveOutcome.Unavailable)
        r.settle()
        assertFalse(r.s.isMarked(sat))
        assertEquals(AppToast.bad("No se pudo guardar. 19 de diciembre sigue sin marcar."), r.s.toast)
        assertNull("nothing is left to try again from the bar", r.s.saveLine)
        assertEquals(1, r.s.failedCount)
        assertTrue("and nothing says it was marked", r.s.taps.isEmpty())
        // «Quitar», refused, leaves the day marked.
        ready(r.also { it.store.reset() }, listOf(day(sat)))
        r.store.removeNow(sat)
        r.settle()
        assertTrue(r.s.isMarked(sat))
        assertEquals(AppToast.bad("No se pudo guardar. 19 de diciembre sigue marcado."), r.s.toast)
    }

    /** The server applies each body in turn, so what it holds at the end is what the taps said, in their order. */
    private class SlowDoor {
        val gates = ArrayDeque<kotlinx.coroutines.CompletableDeferred<Unit>>()
        val held = sortedSetOf<String>()
        val bodies = mutableListOf<MyAvailabilityBody>()
        var inFlight = 0
        var most = 0
        lateinit var scope: kotlinx.coroutines.CoroutineScope
        val store = MyAvailabilityStore(
            MyAvailabilityCalls(
                read = { MyAvailabilityReadOutcome.Loaded(read(held.map { MyAvailabilityDay(it) })) },
                save = { body ->
                    bodies.add(body)
                    most = maxOf(most, ++inFlight)
                    kotlinx.coroutines.CompletableDeferred<Unit>().also(gates::add).await()
                    inFlight--
                    body.changes.forEach { if (it.marked) held.add(it.date) else held.remove(it.date) }
                    MyAvailabilitySaveOutcome.Saved(saved(held.map { MyAvailabilityDay(it) }))
                },
                memberId = { "m1" },
                now = { NOON },
                after = { delay, work -> scope.launch { delay(delay); work() } },
            ),
        )
        suspend fun answer() {
            repeat(5) { yield() }
            gates.removeFirst().complete(Unit)
            repeat(5) { yield() }
        }
    }

    @Test fun fastTapsGoOneSaveAtATimeInOrder() = runBlocking {
        val d = SlowDoor()
        d.scope = this
        d.store.loadIfNeeded()
        d.store.markNow(sat)
        yield()
        d.store.undoTaps() // undone while its own save is still out
        d.store.markNow(sun)
        d.store.markNow("2026-12-26")
        d.answer()
        d.answer()
        assertEquals(1, d.most)
        assertEquals(
            listOf(
                MyAvailabilityBody(listOf(MyAvailabilityChange(sat, true))),
                MyAvailabilityBody(listOf(MyAvailabilityChange(sat, false), MyAvailabilityChange(sun, true), MyAvailabilityChange("2026-12-26", true))),
            ),
            d.bodies,
        )
        assertEquals(setOf(sun, "2026-12-26"), d.held.toSet())
        assertEquals(listOf(sun, "2026-12-26"), d.store.state.value.markedDays)
        assertTrue(d.store.state.value.pending.isEmpty() && d.store.state.value.quick.isEmpty())
    }

    @Test fun guardarWaitsForTheTapsSaveInsteadOfBeingDropped() = runBlocking {
        val d = SlowDoor()
        d.scope = this
        d.store.loadIfNeeded()
        d.store.mark(listOf(sun))
        d.store.markNow(sat)
        yield()
        assertTrue(d.store.state.value.canSave)
        val saving = launch { d.store.save() }
        d.answer()
        d.answer()
        saving.join()
        assertEquals(1, d.most)
        assertEquals(setOf(sat, sun), d.held.toSet())
        assertEquals(1, d.store.state.value.savedCount)
    }

    @Test fun aDayTappedWhileASaveIsUnconfirmedGoesOnceItIsSettled() = runBlocking {
        val r = Rig()
        ready(r)
        r.saves.addAll(listOf(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.Unknown))
        r.store.markNow(sat)
        r.settle()
        assertEquals(SaveLine.Unconfirmed, r.s.saveLine)
        r.store.markNow(sun)
        r.settle()
        assertEquals("only the same body may go while locked", 2, r.sent.size)
        // The lost save never got there: that day goes back, and the one that waited is sent.
        r.clock += MyAvailabilityStore.LOCK_MILLIS
        r.reads.add(MyAvailabilityReadOutcome.Loaded(read(emptyList())))
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sun)))))
        r.store.confirmIfDue()
        assertFalse(r.s.isMarked(sat))
        assertEquals(AppToast.bad("No se pudo guardar. 19 de diciembre sigue sin marcar."), r.s.toast)
        assertEquals("once for the lost answer, once for the day that went back", 2, r.s.failedCount)
        assertEquals("only the other day is offered back", listOf(QuickTap(sun, null)), r.s.taps)
        assertEquals(MyAvailabilityBody(listOf(MyAvailabilityChange(sun, true))), r.sent.last())
        assertTrue(r.s.isMarked(sun) && !r.s.isUnsaved(sun))
        assertNull(r.s.saveLine)
    }

    @Test fun aReasonWrittenOverATappedDayStaysInTheDraft() = runBlocking {
        val r = Rig()
        ready(r)
        r.store.markNow(sat)
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sat)))))
        r.settle()
        r.store.setReason(listOf(sat), "Boda")
        assertEquals(1, r.s.pendingCount)
        r.store.discard()
        assertTrue(r.s.isMarked(sat))
        // Over a removal not saved yet, a tap only takes the removal back.
        r.store.unmark(listOf(sat))
        assertTrue(r.store.markNow(sat))
        assertTrue(r.s.isMarked(sat) && r.s.pending.isEmpty())
        assertTrue("nothing went, so there is nothing to undo", r.s.taps.isEmpty())
        assertEquals(1, r.sent.size)
    }

    @Test fun severalTapsAreOneUndo() = runBlocking {
        val r = Rig()
        ready(r, listOf(MyAvailabilityDay(sat, "Boda")))
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(emptyList())))
        assertTrue(r.s.removesNow(sat))
        r.store.removeNow(sat)
        r.settle()
        assertEquals("Quitaste el 19 de diciembre", MyAvailabilityCopy.taps(r.s.taps, r.s.tapsWait))
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sun)))))
        r.store.markNow(sun)
        assertTrue("a second tap starts the wait again", r.s.tapsWait)
        r.settle()
        assertEquals("2 días cambiados", MyAvailabilityCopy.taps(r.s.taps, r.s.tapsWait))
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(MyAvailabilityDay(sat, "Boda")))))
        r.store.undoTaps()
        r.settle()
        assertEquals("the reason comes back with its day", MyAvailabilityBody(listOf(MyAvailabilityChange(sat, true, "Boda"), MyAvailabilityChange(sun, false))), r.sent.last())
        assertTrue(r.s.taps.isEmpty())
        assertEquals(mapOf(sat to "Boda"), r.s.base)
    }

    /** Marking it again would tell the admins again, so there is nothing to press. */
    @Test fun removingADayTheyServeSavesAndOffersNoUndo() = runBlocking {
        val r = Rig()
        ready(r, listOf(day(sat)))
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sat), day(sun)))))
        r.store.markNow(sun)
        r.settle()
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(day(sun)))))
        assertTrue(r.store.removeNow(sat, offersUndo = false))
        r.settle()
        assertEquals(MyAvailabilityBody(listOf(MyAvailabilityChange(sat, false))), r.sent.last())
        assertEquals("only the other day can still be undone", listOf(QuickTap(sun, null)), r.s.taps)
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(emptyList())))
        r.store.undoTaps()
        r.settle()
        assertTrue("and its undo leaves this one alone", r.sent.last().changes.none { it.date == sat })
        assertFalse(r.s.isMarked(sat))
    }

    @Test fun undoNeverErasesAReasonWrittenSomewhereElse() = runBlocking {
        val r = Rig()
        ready(r)
        r.saves.add(MyAvailabilitySaveOutcome.Saved(saved(listOf(MyAvailabilityDay(sat, "Boda")))))
        r.store.markNow(sat)
        r.settle()
        assertTrue(r.s.taps.isEmpty())
    }

    @Test fun anUnconfirmedTapIsNotOfferedBack() = runBlocking {
        val r = Rig()
        ready(r)
        r.saves.addAll(listOf(MyAvailabilitySaveOutcome.Unknown, MyAvailabilitySaveOutcome.Unknown))
        r.store.markNow(sat)
        r.settle()
        assertEquals(SaveLine.Unconfirmed, r.s.saveLine)
        assertTrue(r.s.taps.isEmpty())
    }

    @Test fun theTapsLine() {
        fun line(vararg was: String?, saving: Boolean = false) = MyAvailabilityCopy.taps(was.mapIndexed { i, it -> QuickTap("2026-12-1${i + 3}", it) }, saving)
        assertEquals("Guardando el 13 de diciembre…", line(null, saving = true))
        assertEquals("Marcaste el 13 de diciembre", line(null))
        assertEquals("Quitaste el 13 de diciembre", line(""))
        assertEquals("3 días marcados", line(null, null, null))
        assertEquals("2 días quitados", line("", "Boda"))
    }

    /** Marking a day someone serves tells the admins at once: that one asks first. */
    @Test fun aDayTheyServeAsksFirst() {
        fun asks(vararg tones: String, services: List<AppService> = emptyList()) = MyAvailabilityTapRule.asks(sat, tones.toList(), services)
        val theirs = AppService(id = "a", date = sat, title = "Sábado", seated = true)
        assertFalse(asks())
        assertFalse(asks("jovenes"))
        assertTrue("a day Inicio's list does not reach", asks("sat"))
        assertTrue(asks("jovenes", "sat", services = listOf(theirs)))
        assertFalse("others serve that day", asks("sat", services = listOf(theirs.copy(seated = false))))
        assertTrue(asks("sat", services = listOf(theirs.copy(seated = false), theirs)))
    }

    @Test fun anotherMemberStartsClean() = runBlocking {
        val r = Rig()
        ready(r, listOf(MyAvailabilityDay("2026-12-20", null)))
        r.member = "m2"
        r.reads.add(MyAvailabilityReadOutcome.Loaded(read(emptyList())))
        r.store.loadIfNeeded()
        assertFalse(r.s.isMarked("2026-12-20"))
        assertNull(r.s.mergeNotice)
    }

    // The door

    private fun api(transport: ScriptedTransport, tokens: TokenSet? = TokenSet("a0", "r0", NOON + 3_600_000)): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(tokens), transport, now = { NOON })
        return ApiClient(config, authority, transport)
    }

    @Test fun aLostAnswerMayHaveLanded() = runBlocking {
        val transport = ScriptedTransport()
        val outcome = api(transport).myAvailabilitySave(MyAvailabilityBody(emptyList()))
        assertEquals(MyAvailabilitySaveOutcome.Unknown, outcome)
        val request = transport.requests(DOOR).single()
        assertEquals("POST", request.method)
        assertEquals("application/json", request.headers["Content-Type"])
        assertEquals(75_000L, request.timeoutMillis)
    }

    @Test fun aSaveThatNeverLeftIsNotSent() = runBlocking {
        // An expired token whose refresh finds no network: nothing reached the door.
        val transport = ScriptedTransport()
        val outcome = api(transport, TokenSet("a0", "r0", NOON - 1)).myAvailabilitySave(MyAvailabilityBody(emptyList()))
        assertEquals(MyAvailabilitySaveOutcome.NotSent, outcome)
        assertTrue(transport.requests(DOOR).isEmpty())
    }

    @Test fun theReadDecodes() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(DOOR, ScriptedTransport.Reply(200, group("readAnswer").toString()))
        val loaded = api(transport).myAvailabilityRead() as MyAvailabilityReadOutcome.Loaded
        assertEquals(listOf("sat"), loaded.read.services[0].tones)
        assertTrue(loaded.read.rehearsal)
    }
}
