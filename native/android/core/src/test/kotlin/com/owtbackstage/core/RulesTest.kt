package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// A-M4 («Reglas del planeador»), the iPhone's RulesTests.swift case for case: the draft's op derivation against the
// golden the server suite rebuilds (native/contract/rules-bodies.json), every answer the phone decodes, the rebase cases
// of the spec's Tests list, and the controller's state machine over fake calls; plus the screens' pure pieces and the
// doors over a scripted transport.

internal object RulesJson {
    val contract: JsonObject by lazy { contract("rules-bodies.json") }

    fun obj(key: String): JsonObject = contract[key]!!.jsonObject
    fun bytes(element: JsonElement): ByteArray = element.toString().encodeToByteArray()

    /** The golden's view, with [patch] run over its JSON first. */
    fun view(patch: (MutableMap<String, JsonElement>) -> Unit = {}): RulesView {
        val read = obj("readAnswer").toMutableMap()
        val v = read["view"]!!.jsonObject.toMutableMap()
        patch(v)
        read["view"] = JsonObject(v)
        val decoded = RulesRead.decode(bytes(JsonObject(read)))
        return (decoded as RulesRead.Present).view
    }

    /** Edits every card whose `person` is [person]. */
    fun editCard(v: MutableMap<String, JsonElement>, person: String, edit: (MutableMap<String, JsonElement>) -> Unit) {
        v["cards"] = JsonArray(
            v["cards"]!!.jsonArray.map { card ->
                val c = card.jsonObject.toMutableMap()
                if (c["person"]?.jsonPrimitive?.contentOrNull == person) edit(c)
                JsonObject(c)
            },
        )
    }

    fun pattern(raw: JsonElement?): RulePattern {
        val p = raw!!.jsonObject
        return RulePattern(p["day"]!!.jsonPrimitive.content, p["seat"]!!.jsonPrimitive.content)
    }

    /** The golden's draft entries as keys and values. */
    fun goldenChanges(): Map<RuleKey, RuleValue> {
        val out = LinkedHashMap<RuleKey, RuleValue>()
        for (entry in contract["draft"]!!.jsonArray) {
            val k = entry.jsonObject["key"]!!.jsonObject
            val v = entry.jsonObject["value"]!!.jsonObject
            val pkey = k["pkey"]?.jsonPrimitive?.contentOrNull ?: ""
            val key: RuleKey = when (k["kind"]!!.jsonPrimitive.content) {
                "pool" -> RuleKey.Pool(k["list"]!!.jsonPrimitive.content, pkey)
                "never" -> RuleKey.Never(pkey, pattern(k["pattern"]))
                "week" -> RuleKey.Week(pkey, k["week"]!!.jsonPrimitive.int, pattern(k["pattern"]))
                "count" -> RuleKey.Count(pkey, pattern(k["pattern"]), k["limit"]!!.jsonPrimitive.content)
                "cadence" -> RuleKey.Cadence(pkey)
                "balance" -> RuleKey.Balance(pkey)
                "pair" -> {
                    val keys = k["pkeys"]!!.jsonArray.map { it.jsonPrimitive.content }
                    RuleKey.pair(keys[0], keys[1], pattern(k["pattern"]))
                }
                else -> RuleKey.group(k["pkeys"]!!.jsonArray.map { it.jsonPrimitive.content }, pattern(k["pattern"]))
            }
            val value: RuleValue = when {
                v["on"]?.jsonPrimitive?.booleanOrNull != null -> RuleValue.Flag(v["on"]!!.jsonPrimitive.booleanOrNull!!)
                v["value"]?.jsonPrimitive?.intOrNull != null -> RuleValue.Amount(RuleAmount.Value(v["value"]!!.jsonPrimitive.int))
                v["minus"]?.jsonPrimitive?.intOrNull != null -> RuleValue.Amount(RuleAmount.Minus(v["minus"]!!.jsonPrimitive.int))
                v["none"] != null -> RuleValue.Amount(null)
                else -> RuleValue.Balance(if (v["balance"]?.jsonPrimitive?.contentOrNull == "exempt") RuleBalance.Exempt else RuleBalance.Plain)
            }
            out[key] = value
        }
        return out
    }

    fun goldenDraft(base: RulesView): RulesDraft = RulesDraft().apply(goldenChanges(), base)

    fun pkey(name: String, v: RulesView): String = v.voices.first { it.name == name }.pkey

    fun pkey(name: String, v: RulesView, orKey: String): String = v.voices.firstOrNull { it.name == name }?.pkey ?: orKey

    fun json(body: ByteArray): JsonElement = BackstageJson.parseToJsonElement(body.decodeToString())

    fun checkAnswer(): RulesCheckResult = (RulesCheckOutcome.from(200, bytes(obj("checkAnswer"))) as RulesCheckOutcome.Changed).result

    val lines: List<String> get() = contract["lines"]!!.jsonArray.map { it.jsonPrimitive.content }
}

class RulesTest {
    private val j = RulesJson

    // MARK: The golden (D6c)

    @Test fun derivesTheGoldensOpsInOrder() {
        val base = j.view()
        val derived = j.goldenDraft(base).ops(base)
        assertEquals(j.obj("checkBody"), j.json(RulesBody.check(derived.ops)))
        val blocked = j.contract["blocked"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(blocked.map { listOf(it) }, derived.blocked.map { it.key.people })
        assertEquals(setOf(j.pkey("Lia Chen", base)), derived.removedCards)
    }

    @Test fun theSaveSendsTheSameOpsWithTheToken() {
        val base = j.view()
        val derived = j.goldenDraft(base).ops(base)
        assertEquals(j.obj("saveBody"), j.json(RulesBody.save(derived.ops, "1765000000.sample-token")))
    }

    @Test fun theBodiesAreKeySortedLikeTheIPhones() {
        val op = RuleOp(op = "count", person = "Gali", limit = "al menos", value = 2, pattern = RulePattern("domingo", "líder"))
        assertEquals("""{"edits":[{"limit":"al menos","op":"count","pattern":{"day":"domingo","seat":"líder"},"person":"Gali","value":2}]}""", RulesBody.check(listOf(op)).decodeToString())
        assertEquals(
            """{"edits":[{"alternate":false,"op":"cadence","person":"X"}],"token":"t"}""",
            RulesBody.save(listOf(RuleOp(op = "cadence", person = "X", alternate = false)), "t").decodeToString(),
        )
        assertEquals("""{"op":"count","relative":{"minus":1}}""", RuleOp(op = "count", relativeMinus = 1).json().toString())
    }

    @Test fun aKeyEqualToItsBaseNeverEntersTheMap() {
        val base = j.view()
        val draft = j.goldenDraft(base)
        assertNull(draft.values[RuleKey.Pool("líder domingo", j.pkey("Mau", base))])
    }

    // MARK: Answers

    @Test fun decodesTheReadAndAnAbsentDocument() {
        val base = j.view()
        assertEquals(listOf("líder domingo", "líder sábado", "soporte"), base.lists.map { it.list })
        assertEquals(11, base.vocabulary.patterns.size)
        assertEquals(RulesRead.Absent, RulesRead.decode(j.bytes(j.obj("readAbsent"))))
        val soporte = base.list("soporte")!!
        assertTrue(soporte.candidates.any { it.isIn })
        assertEquals(RuleToggle.Ok, soporte.members.first().toggle)
        assertEquals(RulesReadOutcome.Loaded(RulesRead.Absent), RulesReadOutcome.from(200, j.bytes(j.obj("readAbsent"))))
        assertEquals(RulesReadOutcome.Forbidden, RulesReadOutcome.from(403, ByteArray(0)))
        assertEquals(RulesReadOutcome.Failed, RulesReadOutcome.from(503, ByteArray(0)))
        assertEquals(RulesReadOutcome.Failed, RulesReadOutcome.from(200, "<html>".encodeToByteArray()))
        // A present read with no view is unreadable.
        assertNull(RulesRead.decode("""{"present":true}""".encodeToByteArray()))
    }

    @Test fun aToggleIsTrueOrAReason() {
        val v = j.view { view ->
            val lists = view["lists"]!!.jsonArray.map { it.jsonObject.toMutableMap() }
            val members = lists[2]["members"]!!.jsonArray.map { it.jsonObject.toMutableMap() }
            members[0]["toggle"] = JsonObject(mapOf("why" to JsonPrimitive("No canta.")))
            lists[2]["members"] = JsonArray(members.map { JsonObject(it) })
            view["lists"] = JsonArray(lists.map { JsonObject(it) })
        }
        assertEquals(RuleToggle.No("No canta."), v.list("soporte")!!.members[0].toggle)
        assertEquals("No canta.", v.list("soporte")!!.members[0].toggle.why)
        assertNull(RuleToggle.Ok.why)
    }

    @Test fun decodesTheCheckAnswerWithEveryLine() {
        val result = j.checkAnswer()
        assertEquals(j.lines, result.items.map { it.line })
        assertEquals("rev-2", result.rev)
        assertFalse(result.notes.isEmpty())
        assertEquals(1, result.existing.size)
        assertNull(result.after.card(j.pkey("Lia Chen", j.view())))
    }

    @Test fun decodesUnchangedRefusalsAndSaves() {
        assertEquals(
            RulesCheckOutcome.Unchanged("rev-1", listOf("Tito Ruiz ya estaba en la lista líder sábado."), emptyList(), emptyList()),
            RulesCheckOutcome.from(200, j.bytes(j.obj("unchangedAnswer"))),
        )
        assertEquals(RulesCheckOutcome.Refused("edit", "Diego Bat no canta en Alabanza."), RulesCheckOutcome.from(422, j.bytes(j.obj("refusalAnswer"))))
        assertEquals(RulesCheckOutcome.Invalid, RulesCheckOutcome.from(400, ByteArray(0)))
        assertEquals(RulesCheckOutcome.Forbidden, RulesCheckOutcome.from(403, ByteArray(0)))
        assertEquals(RulesCheckOutcome.Failed, RulesCheckOutcome.from(503, ByteArray(0)))
        val saved = RulesSaveOutcome.from(200, j.bytes(j.obj("saveAnswer")))
        assertEquals(j.lines.size, (saved as RulesSaveOutcome.Saved).items.size)
        assertEquals(RulesSaveOutcome.Unchanged, RulesSaveOutcome.from(200, j.bytes(j.obj("saveUnchanged"))))
        assertEquals(RulesSaveOutcome.Refused("expired", "La revisión venció: revísalos otra vez."), RulesSaveOutcome.from(409, j.bytes(j.obj("expiredAnswer"))))
        assertEquals(RulesSaveOutcome.Unknown, RulesSaveOutcome.from(500, """{"error":"unknown"}""".encodeToByteArray()))
        assertEquals(RulesSaveOutcome.Failed, RulesSaveOutcome.from(503, ByteArray(0)))
        assertEquals(RulesSaveOutcome.Unknown, RulesSaveOutcome.from(200, "<html>".encodeToByteArray()))
        assertEquals(RulesSaveOutcome.Unknown, RulesSaveOutcome.from(502, ByteArray(0)))
    }

    @Test fun theLinesShortForms() {
        val items = j.checkAnswer().items
        assertEquals("Líder Sábado: + Tito Ruiz", items[0].short)
        val changed = items.first { it.kind == "changed" }
        assertEquals(changed.after, changed.short)
        assertEquals("Se quita: x", RuleLineItem(kind = "removed", text = "x").short)
        assertEquals("y", RuleLineItem(kind = "new", text = "y").short)
    }

    // MARK: The draft (D6b)

    @Test fun editingBackCancelsAndUndoRestores() {
        val base = j.view()
        val gali = j.pkey("Gali", base)
        val sunLead = RulePattern("domingo", "líder")
        var draft = RulesDraft()
        var next = draft.apply(mapOf(RuleKey.Never(gali, sunLead) to RuleValue.Flag(true)), base)
        assertTrue(next != draft)
        draft = next
        assertEquals(listOf("never"), draft.ops(base).ops.map { it.op })
        next = draft.apply(mapOf(RuleKey.Never(gali, sunLead) to RuleValue.Flag(false)), base)
        assertTrue(next != draft)
        draft = next
        assertTrue(draft.isEmpty)
        assertSame(draft, draft.apply(mapOf(RuleKey.Never(gali, sunLead) to RuleValue.Flag(false)), base))
        draft = draft.undo()
        assertEquals(1, draft.values.size)
        draft = draft.undo()
        assertTrue(draft.isEmpty)
        assertFalse(draft.canUndo)
    }

    @Test fun ticksInOneListBecomeOnePoolOp() {
        val base = j.view()
        val draft = RulesDraft().apply(
            mapOf(
                RuleKey.Pool("soporte", j.pkey("Anel Paz", base)) to RuleValue.Flag(true),
                RuleKey.Pool("soporte", j.pkey("Gali", base)) to RuleValue.Flag(false),
            ),
            base,
        )
        assertEquals(listOf(RuleOp(op = "pool", pool = "soporte", add = listOf("Anel Paz"), remove = listOf("Gali"))), draft.ops(base).ops)
    }

    @Test fun theSheetTurnsTheCardBackIntoKeys() {
        val base = j.view()
        val gali = j.pkey("Gali", base)
        val shown = RulesPersonDraft.shown(gali, base, RulesDraft())
        assertEquals(setOf(RulePattern("sábado", "todo")), shown.never)
        val edit = shown.copy(cadence = true)
        val draft = RulesDraft().apply(edit.changes(gali, shown), base)
        assertEquals(mapOf<RuleKey, RuleValue>(RuleKey.Cadence(gali) to RuleValue.Flag(true)), draft.values)
        // «Quitar todas»: one removePerson, never clause ops.
        val cleared = RulesDraft().apply(shown.cleared().changes(gali, shown), base)
        assertEquals(listOf(RuleOp.named("removePerson", "Gali")), cleared.ops(base).ops)
    }

    @Test fun anAddForSomeoneWhoDoesNotSingIsListedNotSent() {
        val base = j.view()
        val lia = j.pkey("Lia Chen", base)
        // Lia loses «Voz» between the «Listo» and the derivation.
        val after = j.view { v ->
            v["voices"] = JsonArray(
                v["voices"]!!.jsonArray.map { voice ->
                    val m = voice.jsonObject.toMutableMap()
                    if (m["name"]?.jsonPrimitive?.contentOrNull == "Lia Chen") {
                        m["addable"] = JsonPrimitive(false)
                        m["why"] = JsonPrimitive("Lia Chen ya no canta en Alabanza.")
                    }
                    JsonObject(m)
                },
            )
        }
        val draft = RulesDraft().apply(mapOf(RuleKey.Cadence(lia) to RuleValue.Flag(true)), base)
        val derived = draft.ops(after)
        assertTrue(derived.ops.isEmpty())
        assertEquals(listOf("Lia Chen ya no canta en Alabanza."), derived.blocked.map { it.why })
    }

    @Test fun pairsAndGroupsSortTheirKeys() {
        val p = RulePattern("ambos", "BGV")
        assertEquals(RuleKey.PairKey("a", "b", p), RuleKey.pair("b", "a", p))
        assertEquals(RuleKey.GroupKey(listOf("a", "b", "c"), p), RuleKey.group(listOf("c", "a", "b"), p))
        assertEquals(listOf("a", "b"), RuleKey.pair("b", "a", p).people)
        assertNull(RuleKey.Pool("l", "x").cardPkey)
        assertEquals("x", RuleKey.Balance("x").cardPkey)
    }

    // MARK: Rebase (D6g)

    @Test fun aClauseRemovalForACardAnotherAdminDeletedDrops() {
        val base = j.view()
        val lia = j.pkey("Lia Chen", base)
        val draft = RulesDraft().apply(mapOf(RuleKey.Never(lia, RulePattern("domingo", "coro")) to RuleValue.Flag(false)), base)
        val gone = j.view { v -> v["cards"] = JsonArray(v["cards"]!!.jsonArray.filter { it.jsonObject["person"]?.jsonPrimitive?.contentOrNull != "Lia Chen" }) }
        assertTrue(draft.ops(gone).ops.isEmpty())
    }

    @Test fun aClauseAnotherAdminAddedKeepsTheCard() {
        val base = j.view()
        val lia = j.pkey("Lia Chen", base)
        val draft = RulesDraft().apply(mapOf(RuleKey.Never(lia, RulePattern("domingo", "coro")) to RuleValue.Flag(false)), base)
        assertEquals(listOf(RuleOp.named("removePerson", "Lia Chen")), draft.ops(base).ops)
        val more = j.view { v ->
            j.editCard(v, "Lia Chen") { c ->
                val clauses = c["clauses"]!!.jsonObject.toMutableMap()
                clauses["cadence"] = JsonPrimitive(true)
                c["clauses"] = JsonObject(clauses)
            }
        }
        assertEquals(listOf(RuleOp.named("allowAgain", "Lia Chen", RulePattern("domingo", "coro"))), draft.ops(more).ops)
    }

    @Test fun aRenameKeepsTheKeyAndSendsTheNewName() {
        val base = j.view()
        val gali = j.pkey("Gali", base)
        val draft = RulesDraft().apply(mapOf(RuleKey.Never(gali, RulePattern("sábado", "todo")) to RuleValue.Flag(false)), base)
        val renamed = j.view { v -> j.editCard(v, "Gali") { c -> c["person"] = JsonPrimitive("Galatea Soto") } }
        assertEquals(listOf(RuleOp.named("allowAgain", "Galatea Soto", RulePattern("sábado", "todo"))), draft.ops(renamed).ops)
    }

    @Test fun aKeylessCardIsNeverRemovedWhole() {
        val base = j.view { v -> j.editCard(v, "Lia Chen") { c -> c["keyless"] = JsonPrimitive(true) } }
        val lia = j.pkey("Lia Chen", base)
        val draft = RulesDraft().apply(mapOf(RuleKey.Never(lia, RulePattern("domingo", "coro")) to RuleValue.Flag(false)), base)
        assertEquals(listOf("allowAgain"), draft.ops(base).ops.map { it.op })
    }

    @Test fun aLockedCardBlocksEveryKey() {
        val base = j.view { v -> j.editCard(v, "Gali") { c -> c["locked"] = JsonPrimitive("Su nombre se repite.") } }
        val gali = j.pkey("Gali", base)
        val draft = RulesDraft().apply(mapOf(RuleKey.Cadence(gali) to RuleValue.Flag(true)), base)
        val derived = draft.ops(base)
        assertTrue(derived.ops.isEmpty())
        assertEquals(listOf(RuleBlocked(RuleKey.Cadence(gali), "Gali", "Su nombre se repite.")), derived.blocked)
    }

    // MARK: The controller

    private class Fake {
        val reads = ArrayDeque<RulesReadOutcome>()
        val checks = ArrayDeque<RulesCheckOutcome>()
        val saves = ArrayDeque<RulesSaveOutcome>()
        val checked = mutableListOf<List<RuleOp>>()
        val saved = mutableListOf<Pair<List<RuleOp>, String>>()
        var readCount = 0

        val calls = RulesController.Calls(
            read = {
                readCount++
                reads.removeFirstOrNull() ?: RulesReadOutcome.Failed
            },
            check = { ops ->
                checked.add(ops)
                checks.removeFirstOrNull() ?: RulesCheckOutcome.Failed
            },
            save = { ops, token ->
                saved.add(ops to token)
                saves.removeFirstOrNull() ?: RulesSaveOutcome.Unknown
            },
        )
    }

    private fun read(v: RulesView, rev: String = "rev-1"): RulesReadOutcome = RulesReadOutcome.Loaded(RulesRead.Present(true, null, rev, v))

    private fun changed(rev: String = "rev-1", token: String = "t1"): RulesCheckOutcome {
        val r = j.checkAnswer()
        return RulesCheckOutcome.Changed(r.copy(rev = rev, token = token))
    }

    private suspend fun loaded(fake: Fake, now: () -> Long = { 0L }): Pair<RulesController, RulesView> {
        val base = j.view()
        fake.reads.add(read(base))
        val controller = RulesController(fake.calls, now)
        controller.load()
        assertEquals(RulesController.Phase.Ready, controller.state.value.phase)
        return controller to base
    }

    @Test fun aListoChecksTheWholeDraft() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(j.goldenChanges(), null)
        assertEquals(1, fake.checked.size)
        assertEquals(j.goldenDraft(base).ops(base).ops, fake.checked.first())
        // The golden carries one blocked key (Drum), so the answer shows but «Guardar» stays shut (M1).
        val st = controller.state.value
        assertEquals(1, st.derivation.blocked.size)
        assertFalse(st.canSave)
        assertEquals(j.lines.size, st.changeCount)
    }

    @Test fun nothingIsSentForAMapWithNoOps() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Diego Bat", base, "_yTw6-8L-EglP8Ur")) to RuleValue.Flag(true)), null)
        assertTrue(fake.checked.isEmpty())
        assertFalse(controller.state.value.canSave)
        assertEquals(1, controller.state.value.derivation.blocked.size)
    }

    /** M1: a blocked key keeps «Guardar» shut even when the rest checked fine. */
    @Test fun aBlockedKeyKeepsTheSaveShut() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(
            mapOf(
                RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true),
                RuleKey.Cadence(j.pkey("Diego Bat", base, "_yTw6-8L-EglP8Ur")) to RuleValue.Flag(true),
            ),
            null,
        )
        assertEquals(1, fake.checked.size)
        assertEquals(1, controller.state.value.derivation.blocked.size)
        assertFalse(controller.state.value.canSave)
        assertFalse(controller.save())
        assertTrue(fake.saved.isEmpty())
    }

    @Test fun aSaveWhoseRereadFailsSaysSo() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        fake.saves.add(RulesSaveOutcome.Saved(emptyList()))
        assertTrue(controller.save())
        assertTrue(controller.state.value.draft.isEmpty)
        assertEquals(AppToast.info(RulesCopy.SAVED_STALE), controller.state.value.toast)
    }

    @Test fun aRefusalAfterAListoRereadsOnceThenShowsTheStrip() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(RulesCheckOutcome.Refused("edit", "No se puede."))
        fake.reads.add(read(base))
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), RulesOpen.Person("x"))
        assertEquals(2, fake.readCount)
        assertEquals(RulesController.Strip.Refused("No se puede.", true), controller.state.value.strip)
        assertFalse(controller.state.value.canSave)
        // The strip offers «Deshacer ese cambio» and «Abrir» on what the «Listo» touched.
        val line = RulesScreen.strip(controller.state.value)!!
        assertEquals(listOf(RulesCopy.UNDO_THAT, "Abrir"), line.actions.map { it.first })
        assertEquals(RulesScreen.StripAction.Open(RulesOpen.Person("x")), line.actions[1].second)
    }

    @Test fun anAnswerOnOtherRulesRereadsAtMostOnce() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed(rev = "rev-9"))
        fake.checks.add(changed(rev = "rev-10"))
        fake.reads.add(read(base, rev = "rev-2"))
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        assertEquals(2, fake.checked.size)
        assertEquals(RulesController.Strip.Churning, controller.state.value.strip)
        assertTrue(controller.state.value.rebased)
        assertFalse(controller.state.value.draft.isEmpty)
    }

    @Test fun overThirtyOpsSendsNothing() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val anel = j.pkey("Anel Paz", base)
        val changes = LinkedHashMap<RuleKey, RuleValue>()
        for (week in 1..5) for (p in base.vocabulary.patterns.take(7)) changes[RuleKey.Week(anel, week, p.wire)] = RuleValue.Flag(true)
        controller.commit(changes, null)
        assertTrue(fake.checked.isEmpty())
        assertEquals(RulesController.Strip.OverCap(35), controller.state.value.strip)
        assertTrue(controller.state.value.atCap)
        assertEquals(RulesCopy.overCap(35), RulesScreen.strip(controller.state.value)!!.text)
    }

    @Test fun anExpiredTokenWithTheSameLinesKeepsTheReview() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed(token = "t1"))
        fake.checks.add(changed(token = "t2"))
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        fake.saves.add(RulesSaveOutcome.Refused("expired", "venció"))
        assertFalse(controller.save())
        assertNull(controller.state.value.saveLine)
        val answer = controller.state.value.answer as RulesController.Answer.Changed
        assertEquals("t2", answer.result.token)
        assertEquals("t1", fake.saved.first().second)
    }

    @Test fun anUnknownSaveIsSettledByAReread() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val anel = j.pkey("Anel Paz", base)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(anel) to RuleValue.Flag(true)), null)
        fake.saves.add(RulesSaveOutcome.Unknown)
        controller.save()
        assertTrue(controller.state.value.unknownSave)
        assertFalse(controller.state.value.draft.isEmpty)
        assertTrue(RulesScreen.reviewLocked(controller.state.value))
        // The save landed: Anel's card has «Mes por medio» now.
        val landed = j.view { v ->
            val cards = v["cards"]!!.jsonArray.toMutableList()
            val gali = cards[0].jsonObject.toMutableMap()
            gali["id"] = JsonPrimitive("r-anel")
            gali["pkey"] = JsonPrimitive(anel)
            gali["person"] = JsonPrimitive("Anel Paz")
            gali["clauses"] = JsonObject(
                mapOf("never" to JsonArray(emptyList()), "weeks" to JsonArray(emptyList()), "counts" to JsonArray(emptyList()), "cadence" to JsonPrimitive(true), "exempt" to JsonPrimitive(false)),
            )
            cards.add(JsonObject(gali))
            v["cards"] = JsonArray(cards)
        }
        fake.reads.add(read(landed, rev = "rev-3"))
        controller.verifyUnknown()
        assertTrue(controller.state.value.draft.isEmpty)
        assertFalse(controller.state.value.unknownSave)
        assertEquals(AppToast.good(RulesCopy.VERIFIED), controller.state.value.toast)
    }

    @Test fun aFailedComprobarSaysSo() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        controller.save()
        controller.verifyUnknown()
        assertEquals(RulesCopy.CHECK_FAILED, controller.state.value.saveLine)
        assertTrue(controller.state.value.unknownSave)
        assertEquals(1, fake.saved.size)
    }

    @Test fun aSavedDraftClearsAndRereads() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        controller.open(RulesOpen.Review)
        fake.saves.add(RulesSaveOutcome.Saved(emptyList()))
        fake.reads.add(read(base, rev = "rev-2"))
        assertTrue(controller.save())
        val st = controller.state.value
        assertTrue(st.draft.isEmpty)
        assertEquals(AppToast.good(RulesCopy.SAVED), st.toast)
        assertEquals("rev-2", st.rev)
        assertEquals(1, st.saves)
        assertNull(st.sheet)
        controller.clearToast()
        assertNull(controller.state.value.toast)
    }

    @Test fun aRefusedSaveShowsTheServersLine() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        fake.saves.add(RulesSaveOutcome.Refused("edit", "Anel Paz no canta."))
        assertFalse(controller.save())
        assertEquals("Anel Paz no canta.", controller.state.value.saveLine)
        assertEquals(1, controller.state.value.refusals)
        fake.saves.add(RulesSaveOutcome.Failed)
        assertFalse(controller.save())
        assertEquals(RulesCopy.SAVE_FAILED, controller.state.value.saveLine)
    }

    @Test fun anOldAnswerIsCheckedAgainBeforeTheReview() = runBlocking {
        val fake = Fake()
        var clock = 0L
        val (controller, base) = loaded(fake) { clock }
        fake.checks.add(changed(token = "t1"))
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        controller.openReview()
        assertEquals(RulesOpen.Review, controller.state.value.sheet)
        assertEquals(1, fake.checked.size)
        clock += 26 * 60 * 1000L
        fake.checks.add(changed(token = "t2"))
        controller.openReview()
        assertEquals(2, fake.checked.size)
        assertEquals("t2", (controller.state.value.answer as RulesController.Answer.Changed).result.token)
    }

    @Test fun aReadOnlyReadEditsNothing() = runBlocking {
        val fake = Fake()
        val base = j.view()
        fake.reads.add(RulesReadOutcome.Loaded(RulesRead.Present(false, "Las reglas tienen algo que la app no sabe editar.", "rev-1", base)))
        val controller = RulesController(fake.calls)
        controller.load()
        val st = controller.state.value
        assertFalse(st.editable)
        assertEquals("Las reglas tienen algo que la app no sabe editar.", st.readOnly)
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        assertTrue(controller.state.value.draft.isEmpty)
        assertTrue(fake.checked.isEmpty())
    }

    @Test fun anAbsentOrFailedReadHasItsPhase() = runBlocking {
        val fake = Fake()
        fake.reads.add(RulesReadOutcome.Loaded(RulesRead.Absent))
        val controller = RulesController(fake.calls)
        controller.load()
        assertEquals(RulesController.Phase.Absent, controller.state.value.phase)
        val failed = RulesController(Fake().calls)
        failed.load()
        assertEquals(RulesController.Phase.Failed, failed.state.value.phase)
        val forbidden = Fake().also { it.reads.add(RulesReadOutcome.Forbidden) }
        val c3 = RulesController(forbidden.calls)
        c3.load()
        assertEquals(RulesController.Phase.Failed, c3.state.value.phase)
        assertEquals(RulesCopy.FORBIDDEN, c3.state.value.readOnly)
    }

    @Test fun discardClearsTheDraftAndUndoChecksAgain() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val anel = j.pkey("Anel Paz", base)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(anel) to RuleValue.Flag(true)), null)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Balance(anel) to RuleValue.Balance(RuleBalance.Exempt)), null)
        assertEquals(2, controller.state.value.derivation.ops.size)
        fake.checks.add(changed())
        controller.undo()
        assertEquals(3, fake.checked.size)
        assertEquals(1, fake.checked.last().size)
        assertEquals(3, controller.state.value.taps)
        controller.discard()
        val st = controller.state.value
        assertTrue(st.draft.isEmpty)
        assertNull(st.answer)
        assertTrue(st.derivation.ops.isEmpty())
        assertEquals(RulesCopy.NOTHING, RulesScreen.summary(st).title)
    }

    @Test fun aFailedCheckShowsTheNetworkStripAndRetries() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        assertEquals(RulesController.Strip.Network, controller.state.value.strip)
        assertEquals(RulesCopy.CHECK_FAILED, RulesScreen.strip(controller.state.value)!!.text)
        fake.checks.add(changed())
        controller.retry()
        assertNull(controller.state.value.strip)
        assertTrue(controller.state.value.canSave)
    }

    // MARK: The screens' pieces

    @Test fun theMarksComeFromTheMap() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val gali = j.pkey("Gali", base)
        val mau = j.pkey("Mau", base)
        val pair = base.pairs.first().key!!
        val added = RuleKey.pair(j.pkey("Anel Paz", base), j.pkey("Tito Ruiz", base), RulePattern("domingo", "BGV"))
        controller.commit(
            mapOf(
                RuleKey.Cadence(gali) to RuleValue.Flag(true),
                pair to RuleValue.Flag(false),
                added to RuleValue.Flag(true),
                RuleKey.Pool("soporte", j.pkey("Anel Paz", base)) to RuleValue.Flag(true),
            ),
            null,
        )
        val st = controller.state.value
        assertTrue(st.touches(gali))
        assertFalse(st.touches(mau))
        assertTrue(st.removes(pair))
        assertFalse(st.removes(added))
        assertEquals(listOf(added), st.addedPairs)
        assertTrue(st.inList("soporte", j.pkey("Anel Paz", base)))
        assertTrue(st.listChanged("soporte", j.pkey("Anel Paz", base)))
        assertEquals(listOf<RuleKey>(RuleKey.Cadence(gali)), st.cardKeys(gali))
        // The pair rows: the stored one marked removed, the added one pending until a check draws it.
        val rows = RulesScreen.pairs(st, base, "", false)
        assertEquals(RulesScreen.RuleRowState.Removed, (rows[0] as RulesScreen.RuleRow.Pair).state)
        val pending = rows[1] as RulesScreen.RuleRow.Pending
        assertEquals("Anel Paz, Tito Ruiz · BGV en domingo", pending.line)
        // «Con cambios» keeps the touched lists and cards only.
        assertEquals(listOf("soporte"), RulesScreen.lists(st, base, "", true).map { it.list })
        assertEquals(listOf(gali), RulesScreen.cards(st, base, "", true).map { it.pkey })
    }

    @Test fun theSearchFoldsAccentsAndCase() {
        assertTrue(RulesScreen.matches("", listOf("x")))
        assertTrue(RulesScreen.matches(" lia ", listOf("Lia Chen")))
        assertTrue(RulesScreen.matches("jose", listOf("José")))
        assertFalse(RulesScreen.matches("anel", listOf("Gali")))
    }

    @Test fun aWarningOpensWhatItNames() {
        val base = j.view()
        assertEquals(RulesScreen.Target.List("soporte"), RulesScreen.target("list:soporte", base))
        assertEquals(RulesScreen.Target.Person(j.pkey("Gali", base)), RulesScreen.target("card:r-gali", base))
        assertNull(RulesScreen.target("card:gone", base))
        assertNull(RulesScreen.target(null, base))
    }

    @Test fun aNewCardShowsWhileItsCheckRuns() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val anel = j.pkey("Anel Paz", base)
        controller.commit(mapOf(RuleKey.Cadence(anel) to RuleValue.Flag(true)), null)
        val rows = RulesScreen.cards(controller.state.value, base, "", false)
        val row = rows.last()
        assertEquals(anel, row.pkey)
        assertEquals("Anel Paz", row.name)
        assertTrue(row.pending)
        assertEquals("Sin guardar", row.pill)
        assertEquals("Nadie se llama así.", RulesScreen.noCards("x"))
        assertEquals("3 personas", RulesScreen.listCount(base.lists[0].copy(members = base.lists[2].members + base.lists[2].members.take(1))))
    }

    @Test fun theBarSummarisesTheServersLines() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        fake.checks.add(changed())
        controller.commit(mapOf(RuleKey.Cadence(j.pkey("Anel Paz", base)) to RuleValue.Flag(true)), null)
        val summary = RulesScreen.summary(controller.state.value)
        assertEquals(RulesCopy.changes(j.lines.size), summary.title)
        assertEquals("Líder Sábado: + Tito Ruiz", summary.first)
        assertEquals("y ${j.lines.size - 1} más", summary.more)
        assertNotNull(summary.notesLabel)
        assertNull(summary.capLine)
        assertTrue(RulesScreen.reviewLit(controller.state.value))
        assertTrue(RulesScreen.canPressSave(controller.state.value))
        val result = j.checkAnswer()
        assertEquals(3, RulesScreen.reviewLists(result).size)
        assertEquals(j.lines.size - 3, RulesScreen.reviewRules(result).size)
        assertEquals("Cambia · Gali", RulesScreen.ruleEyebrow(result.items.first { it.kind == "changed" }))
        assertEquals("Soporte: + Anel Paz", RulesScreen.poolHead(result.items[1]))
        assertEquals("${j.lines.size} cambios", RulesScreen.reviewCount(result))
        assertEquals("Te quedan 5 cambios antes de guardar.", RulesCopy.remaining(5))
    }

    @Test fun theListsScreenHoldsItsTicksUntilListo() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val st = controller.state.value
        val soporte = base.list("soporte")!!
        val anel = j.pkey("Anel Paz", base)
        var edit = RulesListsEdit().set(st, "soporte", anel, true)
        assertTrue(edit.isIn(st, "soporte", anel))
        assertEquals("Entra · sin guardar", edit.mark(st, soporte, soporte.candidates.first { it.pkey == anel }))
        assertEquals("Pueden estar · 3 de 3", edit.tickedTitle(st, soporte))
        // Ticking back to what the draft wants leaves the map.
        assertTrue(edit.set(st, "soporte", anel, false).isEmpty)
        edit = edit.setAll(st, soporte, false)
        assertEquals(mapOf<RuleKey, RuleValue>(RuleKey.Pool("soporte", j.pkey("Gali", base)) to RuleValue.Flag(false), RuleKey.Pool("soporte", j.pkey("Lia Chen", base)) to RuleValue.Flag(false)), edit.changes)
        assertTrue(edit.canCommit(st))
        assertNull(edit.footNote(st))
        fake.checks.add(changed())
        controller.commit(edit.changes, null)
        assertEquals(listOf(RuleOp(op = "pool", pool = "soporte", remove = listOf("Gali", "Lia Chen"))), fake.checked.single())
        // The rows: ticked-as-read first, then by name.
        assertEquals(listOf("Gali", "Lia Chen", "Anel Paz"), edit.candidates(soporte, "").map { it.name })
        assertEquals("Hoy: Soporte", edit.whereNow(base, j.pkey("Lia Chen", base)))
        assertEquals("Hoy: en ninguna lista", edit.whereNow(base, anel))
        assertNull(edit.outsideLine(soporte))
        assertEquals("1 persona de la lista ya no está en Alabanza; Auto no la toma en cuenta.", edit.outsideLine(soporte.copy(outside = 1)))
    }

    @Test fun thePersonSheetSaysWhatItsListoDoes() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val st = controller.state.value
        val gali = j.pkey("Gali", base)
        var sheet = RulesPersonSheet.open(gali, st, base)
        assertEquals("Sin cambios", sheet.footNote(st, base))
        assertFalse(sheet.canCommit(st, base))
        sheet = sheet.with(sheet.edit.cleared())
        assertEquals(RulesCopy.emptied("Gali"), sheet.footNote(st, base))
        assertEquals(RulesPersonSheet.Tone.Negative, sheet.footTone(st, base))
        assertTrue(sheet.canCommit(st, base))
        // A new card needs at least one rule: Anel's cadence in the draft, then switched off on the sheet.
        val anel = j.pkey("Anel Paz", base)
        val withAnel = st.copy(draft = RulesDraft().apply(mapOf(RuleKey.Cadence(anel) to RuleValue.Flag(true)), base))
        val fresh = RulesPersonSheet.open(anel, withAnel, base)
        assertTrue(fresh.edit.cadence)
        val off = fresh.with(fresh.edit.copy(cadence = false))
        assertEquals("Elige al menos una regla.", off.footNote(withAnel, base))
        assertFalse(off.canCommit(withAnel, base))
        // Counts and weeks read as the iPhone words them.
        val gs = RulesPersonSheet.open(gali, st, base)
        val ids = gs.countIds(base)
        assertEquals(listOf("Líder en domingo", "Líder en sábado"), ids.map { base.label(it.pattern) })
        assertEquals("al menos 1 al mes", gs.countDetail(ids[0]))
        assertEquals(listOf("Semana 3 libre"), gs.weeks(base).map { gs.weekTitle(it) })
        assertEquals("No le toca nada esa semana", gs.weekDetail(gs.weeks(base)[0], base))
        assertEquals("Holgura 2", RulesPersonSheet.slackLine(2.0))
        assertEquals("Holgura 1.5", RulesPersonSheet.slackLine(1.5))
    }

    @Test fun theCountAndWeekEditorsWriteIntoTheSheet() {
        val base = j.view()
        val gali = j.pkey("Gali", base)
        val shown = RulesPersonDraft.shown(gali, base, RulesDraft())
        val id = RulesCountID(RulePattern("domingo", "líder"), "al menos")
        val editor = RulesCountEditor.open(id, shown)
        assertEquals(1, editor.number)
        assertFalse(editor.changed(shown))
        val raised = editor.withNumber(3)
        assertTrue(raised.canCommit(shown))
        assertEquals(RuleAmount.Value(3), raised.commit(shown).counts[id])
        // Moving to a place that already has that limit is a duplicate.
        val dup = editor.copy(pattern = RulePattern("sábado", "líder"), limit = "como máximo")
        assertTrue(dup.duplicate(shown))
        val minus = RulesCountEditor.open(null, shown).copy(bySundays = true).withMinus(9)
        assertEquals(5, minus.minus)
        assertEquals("En un mes de 4 domingos: 0. En uno de 5: 0.", minus.sundaysLine)
        assertFalse(editor.remove(shown).counts.containsKey(id))
        val week = RulesWeekEditor.open(null)
        assertEquals(RulesWeekEditor.WHOLE, week.pattern)
        assertTrue(week.copy(week = 3).duplicate(shown))
        val moved = week.copy(week = 2).commit(shown)
        assertTrue(RulesView.Week(2, RulesWeekEditor.WHOLE) in moved.weeks)
    }

    @Test fun thePairAndGroupSheetsSwapTheOldRuleForTheNew() = runBlocking {
        val fake = Fake()
        val (controller, base) = loaded(fake)
        val st = controller.state.value
        val stored = base.pairs.first().key!!
        val sheet = RulesPairSheet.open(stored)
        assertTrue(sheet.changes.isEmpty())
        assertFalse(sheet.canCommit(st, base))
        val moved = sheet.copy(pattern = RulePattern("domingo", "BGV"))
        assertEquals(mapOf(moved.newKey!! to RuleValue.Flag(true), stored to RuleValue.Flag(false)), moved.changes)
        assertEquals("Se quita la regla anterior y se añade esta.", moved.note(st, base))
        assertTrue(moved.canCommit(st, base))
        assertEquals("Gali y Mau no tienen otra regla entre ellos.", sheet.noneBetween(base))
        val group = RulesGroupSheet.open(null).toggle(j.pkey("Anel Paz", base))
        assertNull(group.newKey)
        assertEquals("Elige al menos dos.", group.sizeLine)
        val two = group.toggle(j.pkey("Gali", base))
        assertNotNull(two.newKey)
        assertEquals("Añadir a mis cambios", two.doneLabel)
        assertEquals(base.voices.size, two.rows(st, base, "").size)
        assertEquals(2, RulesPicker.groups(base, "", newCard = true).size)
        assertEquals("Ya está en esta regla", RulesPicker.why(base.voices[0], setOf(base.voices[0].pkey), false))
    }

    @Test fun thePlacesGroupTheVocabulary() {
        val sections = RulesPlaces.sections(j.view().vocabulary)
        assertEquals(listOf("Días completos", "En domingo", "En sábado", "Cualquier día"), sections.map { it.title })
        assertEquals(11, sections.sumOf { it.patterns.size })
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
        transport.enqueue("/api/app/v1/admin/rules", ScriptedTransport.Reply(200, j.obj("readAnswer").toString()))
        val read = api.rulesRead()
        assertTrue((read as RulesReadOutcome.Loaded).read is RulesRead.Present)
        val base = j.view()
        val ops = j.goldenDraft(base).ops(base).ops
        transport.enqueue("/api/app/v1/admin/rules/check", ScriptedTransport.Reply(200, j.obj("checkAnswer").toString()))
        assertTrue(api.rulesCheck(ops) is RulesCheckOutcome.Changed)
        val sent = transport.requests("/api/app/v1/admin/rules/check").single()
        assertEquals("POST", sent.method)
        assertEquals(j.obj("checkBody"), BackstageJson.parseToJsonElement(sent.bodyText!!))
        transport.enqueue("/api/app/v1/admin/rules/save", ScriptedTransport.Reply(200, j.obj("saveAnswer").toString()))
        assertTrue(api.rulesSave(ops, "1765000000.sample-token") is RulesSaveOutcome.Saved)
        assertEquals(j.obj("saveBody"), BackstageJson.parseToJsonElement(transport.requests("/api/app/v1/admin/rules/save").single().bodyText!!))
        // No answer: a check is `Failed`, a save `Unknown`, a read `Failed`.
        assertEquals(RulesCheckOutcome.Failed, api.rulesCheck(ops))
        assertEquals(RulesSaveOutcome.Unknown, api.rulesSave(ops, "t"))
        assertEquals(RulesReadOutcome.Failed, api.rulesRead())
    }
}
