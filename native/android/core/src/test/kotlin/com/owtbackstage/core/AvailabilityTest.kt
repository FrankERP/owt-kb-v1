package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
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

// A-M5 («Disponibilidad»), the iPhone's AvailabilityTests.swift case for case: every body the phone sends against the
// golden the server suite rebuilds (native/contract/availability-bodies.json), every answer it decodes, and the
// controller's rules over fake calls (spec D8, D9; amendments A3, A9); plus the lenses' pure pieces and the doors.

internal object AvailabilityJson {
    val contract: JsonObject by lazy { contract("availability-bodies.json") }

    fun obj(key: String, parent: JsonObject = contract): JsonObject = parent[key]!!.jsonObject
    fun bytes(element: JsonElement): ByteArray = element.toString().encodeToByteArray()
    fun json(body: ByteArray): JsonElement = BackstageJson.parseToJsonElement(body.decodeToString())

    fun answer(key: String = "readAnswer", patch: (MutableMap<String, JsonElement>) -> Unit = {}): AvailabilityAnswer {
        val raw = obj(key).toMutableMap()
        patch(raw)
        return (AvailabilityReadOutcome.from(200, bytes(JsonObject(raw))) as AvailabilityReadOutcome.Loaded).answer
    }

    fun reply(name: String): Pair<Int, ByteArray> {
        val entry = obj(name, obj("answers"))
        return entry["status"]!!.jsonPrimitive.int to bytes(entry["body"]!!)
    }

    fun body(name: String): JsonObject = obj(name, obj("bodies"))
}

class AvailabilityTest {
    private val j = AvailabilityJson

    // MARK: The wire

    @Test fun theReadDecodes() {
        val a = j.answer()
        assertNull(a.blocked)
        assertEquals(2, a.open.size)
        assertEquals(1, a.kept.size)
        assertFalse(a.open[0].options.isEmpty())
        assertNotNull(a.open[1].none)
        assertEquals(1, a.open[1].fallbacks?.size)
        assertFalse(a.overview.services.isEmpty())
        // Every token the answer names has a name in `people`.
        for (conflict in a.open) assertNotNull(conflict.key.person, a.person(conflict.key.person))
    }

    @Test fun theBlockedReadDecodes() {
        val a = j.answer("blockedAnswer")
        assertEquals("incoherent", a.blocked)
        assertNotNull(a.blockedMessage)
    }

    @Test fun theApplyBodyIsTheGoldens() {
        val a = j.answer()
        val body = AvailabilityApplyBody.of(a.open[0], a.open[0].options[0])
        assertEquals(j.body("apply"), j.json(body.encoded()))
    }

    @Test fun theFallbackBodyCarriesTheReadsSeal() {
        val a = j.answer()
        val conflict = a.open[1]
        val fallback = conflict.fallbacks!!.first()
        val body = AvailabilityApplyBody.of(conflict, fallback)
        assertEquals(fallback.waive, body.waive)
        assertEquals(j.body("applyFallback"), j.json(body.encoded()))
    }

    @Test fun theKeepBodiesAreTheGoldens() {
        val a = j.answer()
        assertEquals(j.body("keep"), j.json(AvailabilityKeepBody.keep(a.open[0]).encoded()))
        // No record yet: no `rev` at all, never `null`.
        assertEquals(j.body("keepNoRecord"), j.json(AvailabilityKeepBody.keep(a.open[1]).encoded()))
        assertEquals(j.body("undo"), j.json(AvailabilityKeepBody.undo(a.kept[0]).encoded()))
    }

    @Test fun aReplacementAlwaysWritesTo() {
        val json = AvailabilityReplacement("coro", null).json().toString()
        assertTrue(json, json.contains("\"to\":null"))
        // Keys sorted, as the iPhone's encoder sends them.
        val a = j.answer()
        assertTrue(AvailabilityKeepBody.keep(a.open[0]).encoded().decodeToString().startsWith("""{"kept":true,"key":{"date":"""))
    }

    @Test fun everyAnswerMapsToItsOutcome() {
        fun write(name: String): AvailabilityWriteOutcome = j.reply(name).let { AvailabilityWriteOutcome.from(it.first, it.second) }
        assertEquals(AvailabilityWriteOutcome.Done, write("applied"))
        assertEquals(AvailabilityWriteOutcome.Done, write("kept"))
        assertEquals(AvailabilityWriteOutcome.Changed("El servicio cambió; vuelve a revisar."), write("changed"))
        val unjudgeable = write("unjudgeable") as AvailabilityWriteOutcome.Refused
        assertTrue(unjudgeable.message.startsWith("No se pudo revisar"))
        assertEquals(AvailabilityWriteOutcome.Refused("Caro ya está en Bass ese día."), write("clash"))
        assertEquals(AvailabilityWriteOutcome.Refused("No se pudo guardar. Intenta de nuevo."), write("refused"))
        assertEquals(AvailabilityWriteOutcome.NotSaved, write("unavailable"))
        assertEquals(AvailabilityWriteOutcome.Unknown, write("unknown"))
        // Not the door's body, or a gateway: only a reread can tell.
        assertEquals(AvailabilityWriteOutcome.Unknown, AvailabilityWriteOutcome.from(200, "<html>".encodeToByteArray()))
        assertEquals(AvailabilityWriteOutcome.Unknown, AvailabilityWriteOutcome.from(413, "<html>".encodeToByteArray()))
        assertEquals(AvailabilityWriteOutcome.Unknown, AvailabilityWriteOutcome.from(504, ByteArray(0)))
        assertEquals(AvailabilityWriteOutcome.Forbidden, AvailabilityWriteOutcome.from(403, ByteArray(0)))

        fun sweep(name: String): AvailabilitySweepOutcome = j.reply(name).let { AvailabilitySweepOutcome.from(it.first, it.second) }
        assertTrue(sweep("sweepDry") is AvailabilitySweepOutcome.Done)
        assertEquals(AvailabilitySweepOutcome.Done("Revisado."), sweep("sweepDone"))
        val blocked = sweep("sweepBlocked") as AvailabilitySweepOutcome.Failed
        assertTrue(blocked.message.startsWith("No se pudo revisar"))
        assertEquals(AvailabilitySweepOutcome.Forbidden, AvailabilitySweepOutcome.from(403, ByteArray(0)))
        assertEquals(AvailabilitySweepOutcome.Failed(AvailabilityCopy.SWEEP_FAILED), AvailabilitySweepOutcome.from(502, ByteArray(0)))

        val unavailable = j.reply("unavailable")
        assertEquals(
            AvailabilityReadOutcome.Unavailable("No se pudieron leer los servicios o las reglas."),
            AvailabilityReadOutcome.from(unavailable.first, unavailable.second),
        )
        assertEquals(AvailabilityReadOutcome.Forbidden, AvailabilityReadOutcome.from(403, ByteArray(0)))
        assertEquals(AvailabilityReadOutcome.Unavailable(null), AvailabilityReadOutcome.from(503, ByteArray(0)))
        assertEquals(AvailabilityReadOutcome.Failed, AvailabilityReadOutcome.from(200, "<html>".encodeToByteArray()))
        assertEquals(AvailabilityReadOutcome.Failed, AvailabilityReadOutcome.from(500, ByteArray(0)))
    }

    @Test fun theGridStateOfAPerson() {
        val a = j.answer()
        for (service in a.overview.services) {
            for (marked in service.marked) {
                assertEquals(if (marked.assigned) AvailabilityMark.Conflict else AvailabilityMark.Away, a.state(marked.person, service))
            }
            for (assigned in service.assigned.filter { s -> service.marked.none { it.person == s.person } }) {
                assertEquals(AvailabilityMark.Assigned, a.state(assigned.person, service))
            }
        }
        assertEquals("Aplicado en el sábado 12 dic.", AvailabilityCopy.applied("Sábado 12 dic"))
    }

    @Test fun theCopysCountedLines() {
        assertEquals("Anel no puede", AvailabilityCopy.cannot(listOf("Anel")))
        assertEquals("Anel y Lia no pueden", AvailabilityCopy.cannot(listOf("Anel", "Lia")))
        assertEquals("Anel, Lia y Beto no pueden", AvailabilityCopy.cannot(listOf("Anel", "Lia", "Beto")))
        assertEquals("Anel, Lia y 2 más no pueden", AvailabilityCopy.cannot(listOf("Anel", "Lia", "Beto", "Caro")))
        assertEquals("1 conflicto", AvailabilityCopy.conflicts(1))
        assertEquals("Los otros 2 no están asignados ni marcaron este día.", AvailabilityCopy.otherPeople(2))
        assertEquals("Otra persona no está asignada ni marcó este día.", AvailabilityCopy.otherPeople(1))
        assertEquals("Anel sirve el domingo 13 dic aunque lo marcó como no disponible.", AvailabilityCopy.keptRow("Anel", "Domingo 13 dic"))
    }

    // MARK: The controller

    private class Fake {
        val reads = ArrayDeque<AvailabilityReadOutcome>()
        val applies = ArrayDeque<AvailabilityWriteOutcome>()
        val keeps = ArrayDeque<AvailabilityWriteOutcome>()
        val sweeps = ArrayDeque<AvailabilitySweepOutcome>()
        val applied = mutableListOf<AvailabilityApplyBody>()
        val kept = mutableListOf<AvailabilityKeepBody>()
        var readCount = 0
        /** Runs during the next write, before it answers (what the screen could do meanwhile). */
        var during: (suspend () -> Unit)? = null

        val calls = AvailabilityController.Calls(
            read = {
                readCount++
                reads.removeFirstOrNull() ?: AvailabilityReadOutcome.Failed
            },
            apply = { body ->
                applied.add(body)
                during?.let { during = null; it() }
                applies.removeFirstOrNull() ?: AvailabilityWriteOutcome.Unknown
            },
            keep = { body ->
                kept.add(body)
                during?.let { during = null; it() }
                keeps.removeFirstOrNull() ?: AvailabilityWriteOutcome.Unknown
            },
            sweep = { sweeps.removeFirstOrNull() ?: AvailabilitySweepOutcome.Failed("x") },
        )
    }

    private suspend fun loaded(fake: Fake): Pair<AvailabilityController, AvailabilityAnswer> {
        val a = j.answer()
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        val controller = AvailabilityController(fake.calls)
        controller.load()
        assertEquals(AvailabilityController.Phase.Ready, controller.state.value.phase)
        assertTrue(controller.state.value.canWrite)
        return controller to a
    }

    private fun noOpen(): AvailabilityAnswer = j.answer { it["open"] = JsonArray(emptyList()) }

    @Test fun aFailedFirstReadShowsNoData() = runBlocking {
        val fake = Fake()
        fake.reads.add(AvailabilityReadOutcome.Unavailable("No se pudieron leer los servicios o las reglas."))
        val controller = AvailabilityController(fake.calls)
        controller.load()
        assertEquals(AvailabilityController.Phase.Failed("No se pudieron leer los servicios o las reglas."), controller.state.value.phase)
        assertFalse(controller.state.value.canWrite)
    }

    @Test fun aForbiddenFirstReadSaysSo() = runBlocking {
        val fake = Fake()
        fake.reads.add(AvailabilityReadOutcome.Forbidden)
        val controller = AvailabilityController(fake.calls)
        controller.load()
        assertEquals(AvailabilityController.Phase.Failed(AvailabilityCopy.FORBIDDEN), controller.state.value.phase)
    }

    @Test fun aFailedRefreshKeepsTheContentAndStopsWrites() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.reads.add(AvailabilityReadOutcome.Failed)
        controller.load()
        val st = controller.state.value
        assertEquals(AvailabilityController.Phase.Ready, st.phase)
        assertTrue(st.stale)
        assertNotNull(st.answer)
        assertFalse(st.canWrite)
        assertNotNull(AvailabilityScreen.staleLine(st))
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        assertTrue(fake.applied.isEmpty())
    }

    @Test fun aBlockedReadHidesEveryWrite() = runBlocking {
        val fake = Fake()
        fake.reads.add(AvailabilityReadOutcome.Loaded(j.answer("blockedAnswer")))
        val controller = AvailabilityController(fake.calls)
        controller.load()
        val st = controller.state.value
        assertEquals(AvailabilityController.Phase.Ready, st.phase)
        assertFalse(st.canWrite)
        assertTrue(st.canSweep)
        assertFalse(st.bareConflicts.isEmpty())
        val status = AvailabilityScreen.status(st, st.answer!!)
        assertEquals(AvailabilityCopy.conflicts(st.bareConflicts.size), status.head)
        assertEquals(" · sin propuestas", status.tail)
    }

    @Test fun aWriteSendsTheCapturedOptionAndRereads() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val body = AvailabilityApplyBody.of(a.open[0], a.open[0].options[1])
        fake.applies.add(AvailabilityWriteOutcome.Done)
        fake.reads.add(AvailabilityReadOutcome.Loaded(noOpen()))
        controller.apply(body, a.open[0].service)
        assertEquals(listOf(body), fake.applied)
        assertEquals(2, fake.readCount)
        val st = controller.state.value
        assertEquals(AppToast.good(AvailabilityCopy.applied(a.open[0].service)), st.toast)
        assertTrue(st.answer?.open?.isEmpty() ?: false)
        assertEquals(1, st.successes)
    }

    @Test fun oneWriteAtATime() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.applies.add(AvailabilityWriteOutcome.Done)
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        fake.during = {
            assertFalse(controller.state.value.canWrite)
            // A second tap meanwhile sends nothing.
            controller.keep(a.open[1])
        }
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        assertEquals(1, fake.applied.size)
        assertTrue(fake.kept.isEmpty())
        assertNull(controller.state.value.busy)
    }

    @Test fun aRefusalShowsOnTheCardAndRereads() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.keeps.add(AvailabilityWriteOutcome.Changed("El servicio cambió; vuelve a revisar."))
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.keep(a.open[0])
        assertEquals(AvailabilityController.Strip.Refused("El servicio cambió; vuelve a revisar."), controller.state.value.strips[a.open[0].id])
        assertEquals(2, fake.readCount)
        assertEquals(1, controller.state.value.refusals)
    }

    @Test fun aRefusalWhoseCardIsGoneMovesToTheTop() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.applies.add(AvailabilityWriteOutcome.Refused("Caro ya está en Bass ese día."))
        fake.reads.add(AvailabilityReadOutcome.Loaded(noOpen()))
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        assertNull(controller.state.value.strips[a.open[0].id])
        assertEquals(AvailabilityController.Strip.Refused("Caro ya está en Bass ese día."), controller.state.value.strips[AvailabilityController.TOP])
        controller.dismissTop()
        assertNull(controller.state.value.strips[AvailabilityController.TOP])
    }

    @Test fun anUnknownWriteDoesNotRereadOrRetry() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.applies.add(AvailabilityWriteOutcome.Unknown)
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        assertEquals(1, fake.applied.size)
        assertEquals(1, fake.readCount)
        assertEquals(AvailabilityController.Strip.Unknown, controller.state.value.strips[a.open[0].id])
        assertEquals(AvailabilityController.Pending.Apply(a.open[0].key), controller.state.value.pending[a.open[0].id])
    }

    @Test fun anUnknownCardStaysShutUntilComprobar() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val conflict = a.open[0]
        fake.applies.add(AvailabilityWriteOutcome.Unknown)
        controller.apply(AvailabilityApplyBody.of(conflict, conflict.options[0]), conflict.service)
        assertFalse(controller.state.value.canWrite(conflict.id))
        assertTrue(controller.state.value.canWrite(a.open[1].id))
        // A second tap on that card sends nothing until «Comprobar».
        controller.keep(conflict)
        assertTrue(fake.kept.isEmpty())
        // «Comprobar»: still open, so the card is ready to try again.
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.check(conflict.id)
        assertNull(controller.state.value.pending[conflict.id])
        assertTrue(controller.state.value.canWrite(conflict.id))
        fake.applies.add(AvailabilityWriteOutcome.Done)
        fake.reads.add(AvailabilityReadOutcome.Loaded(noOpen()))
        controller.apply(AvailabilityApplyBody.of(conflict, conflict.options[0]), conflict.service)
        assertEquals(2, fake.applied.size)
        assertTrue(controller.state.value.pending.isEmpty())
        assertNull(controller.state.value.strips[AvailabilityController.TOP])
    }

    @Test fun aFailedComprobarMarksTheAnswerStale() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.applies.add(AvailabilityWriteOutcome.Unknown)
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        fake.reads.add(AvailabilityReadOutcome.Failed)
        controller.check(a.open[0].id)
        val st = controller.state.value
        assertTrue(st.stale)
        assertFalse(st.canWrite)
        assertFalse(st.refreshing)
    }

    @Test fun aRefusedUndoStaysOnItsRow() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.keeps.add(AvailabilityWriteOutcome.Changed("El servicio cambió; vuelve a revisar."))
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.undo(a.kept[0])
        assertEquals(AvailabilityController.Strip.Refused("El servicio cambió; vuelve a revisar."), controller.state.value.strips[a.kept[0].id])
        assertNull(controller.state.value.strips[AvailabilityController.TOP])
        assertEquals(j.body("undo"), j.json(fake.kept.single().encoded()))
    }

    @Test fun checkSettlesAnApplyWhenTheConflictIsGone() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.applies.add(AvailabilityWriteOutcome.Unknown)
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)
        fake.reads.add(AvailabilityReadOutcome.Loaded(noOpen()))
        controller.check(a.open[0].id)
        val st = controller.state.value
        assertNull(st.pending[a.open[0].id])
        assertNull(st.strips[a.open[0].id])
        assertEquals(AvailabilityController.Strip.Settled(AvailabilityCopy.SETTLED), st.strips[AvailabilityController.TOP])
        // «Comprobar» never writes.
        assertEquals(1, fake.applied.size)
    }

    @Test fun checkOnABlockedOrFailedRereadKeepsTheUnknown() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val id = a.open[0].id
        fake.applies.add(AvailabilityWriteOutcome.Unknown)
        controller.apply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0]), a.open[0].service)

        fake.reads.add(AvailabilityReadOutcome.Loaded(j.answer("blockedAnswer")))
        controller.check(id)
        assertEquals(AvailabilityController.Pending.Apply(a.open[0].key), controller.state.value.pending[id])
        assertEquals(AvailabilityController.Strip.Unknown, controller.state.value.strips[id])

        fake.reads.add(AvailabilityReadOutcome.Failed)
        controller.check(id)
        assertEquals(AvailabilityController.Pending.Apply(a.open[0].key), controller.state.value.pending[id])
        assertEquals(AvailabilityController.Strip.Unknown, controller.state.value.strips[id])
    }

    @Test fun checkSettlesAKeepThatLanded() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val conflict = a.open[0]
        fake.keeps.add(AvailabilityWriteOutcome.Unknown)
        controller.keep(conflict)
        // The reread shows it in «Se queda así»: the keep landed.
        val keptJson = JsonObject(
            mapOf(
                "key" to JsonObject(mapOf("roleId" to JsonPrimitive(conflict.key.roleId), "date" to JsonPrimitive(conflict.key.date), "person" to JsonPrimitive(conflict.key.person))),
                "recordRev" to JsonPrimitive("rec-rev-9"),
                "serviceKind" to JsonPrimitive(conflict.serviceKind),
                "published" to JsonPrimitive(conflict.published),
                "service" to JsonPrimitive(conflict.service),
                "note" to JsonNull,
            ),
        )
        fake.reads.add(
            AvailabilityReadOutcome.Loaded(
                j.answer { raw ->
                    raw["open"] = JsonArray(raw["open"]!!.jsonArray.filter { it.jsonObject["key"]!!.jsonObject["person"]?.jsonPrimitive?.contentOrNull != conflict.key.person })
                    raw["kept"] = JsonArray(raw["kept"]!!.jsonArray + keptJson)
                },
            ),
        )
        controller.check(conflict.id)
        assertNull(controller.state.value.pending[conflict.id])
        assertEquals(AppToast.good(AvailabilityCopy.KEPT_TOAST), controller.state.value.toast)
    }

    @Test fun checkSettlesAnUndoThatLanded() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val kept = a.kept[0]
        fake.keeps.add(AvailabilityWriteOutcome.Unknown)
        controller.undo(kept)
        assertEquals(AvailabilityController.Pending.Undo(kept.key), controller.state.value.pending[kept.id])
        // Gone from both lists: settled at the top.
        fake.reads.add(AvailabilityReadOutcome.Loaded(j.answer { it["kept"] = JsonArray(emptyList()) }))
        controller.check(kept.id)
        assertEquals(AvailabilityController.Strip.Settled(AvailabilityCopy.SETTLED), controller.state.value.strips[AvailabilityController.TOP])
    }

    @Test fun aLateReadIsDropped() = runBlocking {
        val fake = Fake()
        val stale = j.answer()
        val fresh = noOpen()
        var racing: AvailabilityController? = null
        var first = true
        // The first read's answer arrives only after a newer read (a pull to refresh) has landed.
        val slow = AvailabilityController.Calls(
            read = {
                if (first) {
                    first = false
                    racing?.load()
                    AvailabilityReadOutcome.Loaded(stale)
                } else {
                    AvailabilityReadOutcome.Loaded(fresh)
                }
            },
            apply = fake.calls.apply,
            keep = fake.calls.keep,
            sweep = fake.calls.sweep,
        )
        val controller = AvailabilityController(slow)
        racing = controller
        controller.load()
        assertEquals(0, controller.state.value.answer?.open?.size)
    }

    @Test fun theForegroundRereadIsThrottled() = runBlocking {
        val fake = Fake()
        var clock = 1_000_000_000L
        val a = j.answer()
        repeat(3) { fake.reads.add(AvailabilityReadOutcome.Loaded(a)) }
        val controller = AvailabilityController(fake.calls) { clock }
        controller.load()
        controller.foreground()
        assertEquals(2, fake.readCount)
        clock += 30_000
        controller.foreground()
        assertEquals(2, fake.readCount)
        clock += 31_000
        controller.foreground()
        assertEquals(3, fake.readCount)
    }

    @Test fun theConfirmKeepsItsSealAfterARereadWithOtherBreaks() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        val conflict = a.open[1]
        val fallback = conflict.fallbacks!!.first()
        val confirm = AvailabilityConfirm.of(conflict, fallback, a.name(conflict.key.person))
        controller.open(AvailabilitySheet.Confirm(confirm))
        // A reread lands with a different fallback (another seal, other breaks).
        fake.reads.add(
            AvailabilityReadOutcome.Loaded(
                j.answer { raw ->
                    val open = raw["open"]!!.jsonArray.toMutableList()
                    val second = open[1].jsonObject.toMutableMap()
                    val fallbacks = second["fallbacks"]!!.jsonArray.map { it.jsonObject.toMutableMap() }
                    fallbacks[0]["waive"] = JsonPrimitive("another-seal")
                    fallbacks[0]["breaks"] = JsonArray(listOf(JsonObject(mapOf("line" to JsonPrimitive("Otra regla")))))
                    second["fallbacks"] = JsonArray(fallbacks.map { JsonObject(it) })
                    open[1] = JsonObject(second)
                    raw["open"] = JsonArray(open)
                },
            ),
        )
        controller.load()
        assertEquals("another-seal", controller.state.value.answer?.open?.get(1)?.fallbacks?.first()?.waive)
        val shown = (controller.state.value.sheet as AvailabilitySheet.Confirm).confirm
        assertEquals(fallback.waive, shown.body.waive)
        fake.applies.add(AvailabilityWriteOutcome.Done)
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.apply(shown.body, shown.service)
        assertEquals(fallback.waive, fake.applied.last().waive)
        assertTrue(AvailabilityScreen.confirmCloses(controller.state.value, shown))
    }

    @Test fun theSweepRereadsAndShowsItsLine() = runBlocking {
        val fake = Fake()
        val (controller, a) = loaded(fake)
        fake.sweeps.add(AvailabilitySweepOutcome.Failed("No se pudo revisar: X"))
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.sweep()
        assertEquals("No se pudo revisar: X", controller.state.value.sweepLine)
        assertEquals(2, fake.readCount)
        fake.sweeps.add(AvailabilitySweepOutcome.Done("Revisado."))
        fake.reads.add(AvailabilityReadOutcome.Loaded(a))
        controller.sweep()
        assertNull(controller.state.value.sweepLine)
        assertEquals(AppToast.good("Revisado."), controller.state.value.toast)
        assertEquals(AvailabilityCopy.SWEEP_TITLE, AvailabilityScreen.sweepLabel(controller.state.value))
    }

    // MARK: The lenses and sheets

    @Test fun theStatusLineIsAlwaysFromTheRead() {
        val st = AvailabilityController.State()
        val a = j.answer()
        assertEquals(AvailabilityScreen.Status("2 por resolver", " · 1 se queda así", true), AvailabilityScreen.status(st, a))
        val none = j.answer { it["counts"] = JsonObject(mapOf("toResolve" to JsonPrimitive(0), "kept" to JsonPrimitive(0))) }
        assertEquals(AvailabilityScreen.Status("Sin conflictos", " en los próximos servicios", false), AvailabilityScreen.status(st, none))
        val kept = j.answer { it["counts"] = JsonObject(mapOf("toResolve" to JsonPrimitive(0), "kept" to JsonPrimitive(2))) }
        assertEquals(AvailabilityScreen.Status("Nada por resolver", " · 2 se quedan así", false), AvailabilityScreen.status(st, kept))
        assertEquals(listOf("Conflictos", "Fechas", "Personas"), AvailabilityScreen.lenses(st, a).map { it.second })
    }

    @Test fun theConflictCardsBodies() {
        val a = j.answer()
        val first = AvailabilityScreen.cardBody(a.open[0]) as AvailabilityScreen.CardBody.Proposal
        assertEquals("Otras opciones", first.moreLabel)
        assertEquals("no puede el sábado 12 dic", AvailabilityScreen.cannotLine(a.open[0]))
        val second = AvailabilityScreen.cardBody(a.open[1]) as AvailabilityScreen.CardBody.Fallbacks
        assertEquals(1, second.fallbacks.size)
        assertNull(AvailabilityScreen.moreFallbacks(second.fallbacks))
        assertEquals("Ver 1 opción más", AvailabilityScreen.moreFallbacks(List(3) { second.fallbacks[0] }))
        assertEquals("Tiene: Coro", AvailabilityScreen.noneSeats(a.open[1].none!!))
        val seat = a.open[0].options[0].seats[0]
        assertTrue(AvailabilityScreen.seatLabel(a, seat).endsWith(", pasa de BGV"))
        assertEquals("Bass, queda vacío", AvailabilityScreen.seatLabel(a, AvailabilitySeat("x", "Bass", null)))
        // S1: the second option puts someone else on «lead»; it names no other seat.
        assertEquals(setOf("lead"), AvailabilityScreen.differing(a.open[0], a.open[0].options[1]))
        assertEquals(1, AvailabilityScreen.others(a.open[0]).size)
        assertEquals("Bass: Caro → queda vacío", AvailabilityScreen.appliedSeat(a.applied[0].seats[0]))
    }

    @Test fun theDatesAndPeopleLenses() {
        val a = j.answer()
        val months = AvailabilityScreen.months(a.overview.services)
        assertEquals(a.overview.services.size, months.sumOf { it.services.size })
        assertEquals("Diciembre 2026", months.first().title)
        val sat = a.overview.services.first { it.roleId == "role-sat-1212" }
        assertEquals("4 asignados · 1 no puede", AvailabilityScreen.countLine(sat))
        assertEquals(AvailabilityTone.Saturday, sat.tone)
        assertEquals(listOf("Voces", "Banda", "Cabina"), AvailabilityScreen.groups(sat).map { it.title })
        assertEquals("— Lead", AvailabilityScreen.seatsLine(sat, "w_Sfg6egzoO5SD9Yv_I0RA"))
        assertTrue(AvailabilityScreen.cardFlagged(sat))
        assertNull(AvailabilityScreen.othersLine(a, "role-sat-1212"))
        assertEquals(AvailabilityCopy.otherPeople(1), AvailabilityScreen.othersLine(a, "role-sun-1213"))
        assertEquals(1, AvailabilityScreen.conflictCount(a, "w_Sfg6egzoO5SD9Yv_I0RA"))
        assertEquals(AvailabilityCopy.conflicts(1), AvailabilityScreen.personBadge(a, "w_Sfg6egzoO5SD9Yv_I0RA"))
        val row = a.overview.people.first { it.person == "w_Sfg6egzoO5SD9Yv_I0RA" }
        val run = AvailabilityScreen.run(a, row)
        assertEquals("No puede: " to false, run[0])
        assertEquals("12" to true, run[1])
        assertEquals("26" to false, run[3])
        assertTrue(AvailabilityScreen.people(a, "", AvailabilityScreen.PeopleFilter.Conflict).all { AvailabilityScreen.conflictCount(a, it.person) > 0 })
        assertEquals(a.overview.services.size, AvailabilityScreen.marks(a, row.person).size)
        val services = AvailabilityScreen.personServices(a, row.person)
        val conflictRow = services.first { it.service.roleId == "role-sat-1212" }
        assertEquals(AvailabilityMark.Conflict, conflictRow.mark)
        assertEquals("Asignado y no disponible · Lead", conflictRow.words)
        assertEquals("Viaje", conflictRow.note)
        assertTrue(conflictRow.hasProposal)
        assertTrue(AvailabilityScreen.services(a, AvailabilityScreen.DatesFilter.Away).all { it.marked.isNotEmpty() })
    }

    @Test fun theTeamSheetEditsThatServicesMonth() {
        val sheet = AvailabilitySheet.Team("role-sat-1212", "2026-12-12")
        assertEquals(TeamEditTarget.Service("2026-12", "role-sat-1212"), sheet.target)
        assertEquals("team|role-sat-1212", sheet.id)
    }

    @Test fun seeProposalClosesTheSheetOnConflicts() = runBlocking {
        val fake = Fake()
        val (controller, _) = loaded(fake)
        controller.choose(AvailabilityLens.People)
        controller.open(AvailabilitySheet.Person("x"))
        controller.seeProposal()
        assertNull(controller.state.value.sheet)
        assertEquals(AvailabilityLens.Conflicts, controller.state.value.lens)
    }

    // MARK: The doors

    private val noon = 1_797_530_400_000L

    private fun client(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theDoorsSendTheBodiesAndReadTheAnswers() = runBlocking {
        val transport = ScriptedTransport()
        val api = client(transport)
        transport.enqueue("/api/app/v1/admin/availability", ScriptedTransport.Reply(200, j.obj("readAnswer").toString()))
        val a = (api.availabilityRead() as AvailabilityReadOutcome.Loaded).answer
        val (status, body) = j.reply("applied")
        transport.enqueue("/api/app/v1/admin/availability/apply", ScriptedTransport.Reply(status, body.decodeToString()))
        assertEquals(AvailabilityWriteOutcome.Done, api.availabilityApply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0])))
        assertEquals(j.body("apply"), BackstageJson.parseToJsonElement(transport.requests("/api/app/v1/admin/availability/apply").single().bodyText!!))
        transport.enqueue("/api/app/v1/admin/availability/keep", ScriptedTransport.Reply(200, """{"ok":true}"""))
        assertEquals(AvailabilityWriteOutcome.Done, api.availabilityKeep(AvailabilityKeepBody.keep(a.open[1])))
        assertEquals(j.body("keepNoRecord"), BackstageJson.parseToJsonElement(transport.requests("/api/app/v1/admin/availability/keep").single().bodyText!!))
        transport.enqueue("/api/app/v1/admin/availability/sweep", ScriptedTransport.Reply(200, """{"ok":true,"mode":"act","message":"Revisado."}"""))
        assertEquals(AvailabilitySweepOutcome.Done("Revisado."), api.availabilitySweep())
        assertEquals("{}", transport.requests("/api/app/v1/admin/availability/sweep").single().bodyText)
        // No answer: the writes are `Unknown`, the sweep a failed review, the read `Failed`.
        assertEquals(AvailabilityWriteOutcome.Unknown, api.availabilityApply(AvailabilityApplyBody.of(a.open[0], a.open[0].options[0])))
        assertEquals(AvailabilityWriteOutcome.Unknown, api.availabilityKeep(AvailabilityKeepBody.undo(a.kept[0])))
        assertEquals(AvailabilitySweepOutcome.Failed(AvailabilityCopy.SWEEP_FAILED), api.availabilitySweep())
        assertEquals(AvailabilityReadOutcome.Failed, api.availabilityRead())
    }
}
