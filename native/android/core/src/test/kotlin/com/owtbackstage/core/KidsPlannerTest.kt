package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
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
import java.io.File

// «Planear Kids» (K2): the golden the server suite builds from the real doors (native/contract/kids-bodies.json), the
// web's own planner view over fixed cases (kids-planner-cases.json), the tabs (D0, A1), the board's save rules (D4a, A9)
// and the controller's save loop: the iPhone's KidsTests, planner parts.

internal fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(File("../../contract/$name").readText()).jsonObject

private val kidsBodies: JsonObject by lazy { contract("kids-bodies.json") }

private fun kidsRaw(name: String): ByteArray = kidsBodies[name]!!.toString().encodeToByteArray()

private fun kidsPlanner(): KidsPlannerBody = BackstageJson.decodeFromJsonElement(KidsPlannerBody.serializer(), kidsBodies["planner"]!!)

private fun kidsProposal(name: String): KidsProposal = BackstageJson.decodeFromJsonElement(KidsProposal.serializer(), kidsBodies[name]!!)

private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

class KidsPlannerTest {
    // The golden (D2–D4)

    @Test fun theGoldenDecodes() {
        val planner = kidsPlanner()
        assertEquals(4, planner.sundays.size)
        assertEquals(null, planner.pairs.first { it.id == "Ab1" }.members.last())
        assertEquals("null:Ab1", planner.pairs.first { it.id == "Ab1" }.memberKeys.last())
        val proposal = kidsProposal("proposal")
        assertEquals("null:Ab1", proposal.warnings.last().memberKey)
        assertTrue(kidsProposal("exhausted").exhausted)
        val member = BackstageJson.decodeFromJsonElement(KidsMemberBody.serializer(), kidsBodies["member"]!!)
        assertTrue(member.canPlan)
    }

    @Test fun aPublishedSundayTellsEachPersonOnce() {
        val body = KidsPlannerBody(
            "2026-12", today = "2026-12-10",
            pairs = listOf(KidsWirePair("p1", "Uno", members = listOf("a", "b")), KidsWirePair("p2", "Dos", members = listOf("b", null))),
        )
        val seats = mapOf("grandes" to "p1", "chiquitos" to "p2", "ensenanza" to "p1")
        assertEquals("b is in two pairs, and somebody left Kids", 2, body.told("2026-12-13", seats))
        assertEquals("a day that has gone", 0, body.told("2026-12-06", seats))
        assertEquals(0, body.told("2026-12-13", emptyMap()))
    }

    @Test fun theAnswers() {
        assertEquals(KidsWrite.Done(KidsSavedState(mapOf("chiquitos" to "aB2"), true)), KidsAnswers.sunday(200, kidsRaw("saved")))
        assertEquals(KidsWrite.Changed(KidsSavedState(mapOf("grandes" to "c5"), true)), KidsAnswers.sunday(409, kidsRaw("changed")))
        assertEquals(KidsWrite.Refused("Una de esas parejas está retirada. Reactívala en Parejas o elige otra."), KidsAnswers.sunday(400, kidsRaw("refused")))
        assertEquals(KidsWrite.Refused("Kids solo se planea en domingo."), KidsAnswers.sunday(400, kidsRaw("notSunday")))
        assertEquals(KidsWrite.Done("p-new"), KidsAnswers.created(201, kidsRaw("created")))
        assertEquals(KidsWrite.Refused("Elige dos personas distintas de Oasis Kids."), KidsAnswers.created(400, kidsRaw("badMember")))
        assertEquals(KidsWrite.Done(true), KidsAnswers.edited(200, kidsRaw("edited")))
        assertEquals(KidsWrite.Done(listOf("2026-12-13", "2026-12-20")), KidsAnswers.away(200, kidsRaw("absences")))
        assertEquals(KidsWrite.Busy("Alguien más está guardando estos días. Intenta de nuevo."), KidsAnswers.away(409, kidsRaw("busy")))
        assertEquals(KidsWrite.Unknown, KidsAnswers.sunday(503, kidsRaw("unknown")))
        assertEquals(KidsWrite.NotRun, KidsAnswers.sunday(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()))
        assertEquals(KidsWrite.NoAccess, KidsAnswers.sunday(403, ByteArray(0)))
        assertEquals(KidsWrite.Unknown, KidsAnswers.sunday(200, "{}".encodeToByteArray()))
        assertEquals(KidsWrite.Refused(KidsCopy.GONE), KidsAnswers.sunday(404, """{"error":"gone"}""".encodeToByteArray()))
        assertEquals(KidsWrite.NoAccess, KidsAnswers.sunday(404, """{"error":"not_found"}""".encodeToByteArray()))
        assertEquals(CalendarRead.NoAccess, CalendarRead.from(403, ByteArray(0), KidsPlannerBody.serializer()))
        assertEquals(CalendarRead.Failed, CalendarRead.from(503, ByteArray(0), KidsPlannerBody.serializer()))
    }

    @Test fun theSundayBodySaysWhatItSaw() {
        val fresh = KidsSundayBody(mapOf("chiquitos" to "aB2"), null, null).encoded().decodeToString()
        assertTrue(fresh, fresh.contains(""""seen":null"""))
        assertFalse(fresh, fresh.contains("published"))
        val publish = BackstageJson.parseToJsonElement(KidsSundayBody(emptyMap(), true, KidsSavedState(emptyMap(), false)).encoded().decodeToString()).jsonObject
        assertEquals(true, (publish["published"] as JsonPrimitive).booleanOrNull)
        assertTrue(publish["seen"] is JsonObject)
        assertEquals("""{"active":false}""", KidsPairPatchBody(active = false).encoded().decodeToString())
        assertEquals(
            BackstageJson.parseToJsonElement("""{"name":"Anel y Luis","room":"medianos","members":["a","b"]}"""),
            BackstageJson.parseToJsonElement(KidsPairCreateBody("Anel y Luis", KidsSeat.Medianos, listOf("a", "b")).encoded().decodeToString()),
        )
        assertEquals(
            BackstageJson.parseToJsonElement("""{"changes":[{"date":"2026-12-13","away":true}]}"""),
            BackstageJson.parseToJsonElement(KidsAbsencesBody(listOf(KidsAwayChange("2026-12-13", true))).encoded().decodeToString()),
        )
    }

    // The planner's view (D6, D7, A8)

    @Test fun theViewMatchesTheWeb() {
        val all = contract("kids-planner-cases.json")
        val cases = all["cases"]!!.jsonArray
        assertEquals(4, cases.size)
        for (c in cases.map { it.jsonObject }) {
            val name = c["name"].string() ?: "?"
            val input = BackstageJson.decodeFromJsonElement(KidsViewInput.serializer(), c["input"]!!)
            val expected = BackstageJson.decodeFromJsonElement(KidsPlannerView.serializer(), c["view"]!!)
            val view = KidsPlannerViewBuilder.build(input)
            assertEquals(name, expected.seats, view.seats)
            assertEquals(name, expected.bench, view.bench)
            assertEquals(name, expected.monthLoad, view.monthLoad)
            for (p in c["placements"]!!.jsonArray.map { it.jsonObject }) {
                val seat = KidsSeat.from(p["seat"].string())!!
                val pairId = p["pairId"].string()!!
                val from = (p["from"] as? JsonObject)?.let { f -> KidsSeat.from(f["seat"].string())?.let { KidsBenchSeat(f["date"].string() ?: "", it) } }
                val verdict = p["verdict"]!!.jsonObject
                val got = KidsLabels.canPlace(view.seat(input.sundays[0], seat)!!, pairId, from)
                assertEquals("$name $seat $pairId", (verdict["ok"] as JsonPrimitive).booleanOrNull, got.ok)
                assertEquals("$name $seat $pairId", verdict["reason"].string(), got.reason)
            }
        }
    }

    @Test fun theLabelsMatchTheWeb() {
        val labels = contract("kids-planner-cases.json")["labels"]!!.jsonObject
        for (b in labels["blocks"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(b["label"].string(), KidsLabels.block(BackstageJson.decodeFromJsonElement(KidsBlock.serializer(), b["block"]!!)))
        }
        for (o in labels["overlap"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(o["label"].string(), KidsLabels.overlap(o["names"]!!.jsonArray.map { it.string()!! }))
        }
        for (o in labels["load"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(o["label"].string(), KidsLabels.load((o["count"] as JsonPrimitive).intOrNull ?: -1))
        }
        for (o in labels["absence"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(o["label"].string(), KidsLabels.absence((o["count"] as JsonPrimitive).intOrNull ?: -1))
        }
        for (o in labels["monthSeats"]!!.jsonArray.map { it.jsonObject }) {
            val seats = BackstageJson.decodeFromJsonElement(ListSerializer(KidsBenchSeat.serializer()), o["seats"]!!)
            assertEquals(o["label"].string(), KidsLabels.monthSeats(seats))
        }
    }

    @Test fun aBlockRoundTrips() {
        val block: KidsBlock = KidsBlock.WrongRoom(KidsSeat.Medianos)
        val text = BackstageJson.encodeToString(KidsBlock.serializer(), block)
        assertEquals(BackstageJson.parseToJsonElement("""{"kind":"wrong-room","room":"medianos"}"""), BackstageJson.parseToJsonElement(text))
        assertEquals(block, BackstageJson.decodeFromString(KidsBlock.serializer(), text))
    }

    @Test fun weeksAndDays() {
        assertEquals(0, KidsPlannerViewBuilder.epochDay("1970-01-01"))
        assertEquals(java.time.LocalDate.parse("2026-12-13").toEpochDay().toInt(), KidsPlannerViewBuilder.epochDay("2026-12-13"))
        assertEquals(java.time.LocalDate.parse("1969-02-28").toEpochDay().toInt(), KidsPlannerViewBuilder.epochDay("1969-02-28"))
        assertEquals(1, KidsPlannerViewBuilder.weeksBetween("2026-12-06", "2026-12-13"))
        assertEquals("10 days round to 1 week", 1, KidsPlannerViewBuilder.weeksBetween("2026-12-06", "2026-12-16"))
        assertEquals("11 days round to 2 weeks (half up)", 2, KidsPlannerViewBuilder.weeksBetween("2026-12-06", "2026-12-17"))
        assertEquals("nunca", KidsPlannerViewBuilder.weeksSinceLabel(null))
        assertEquals("hace 1 semana", KidsPlannerViewBuilder.weeksSinceLabel(1))
        assertEquals("hace 3 semanas", KidsPlannerViewBuilder.weeksSinceLabel(3))
    }

    // Tabs (D0, D6, A1, A2)

    private fun me(role: String = "member", ministries: List<String>, manages: List<String> = emptyList()) =
        Me(id = "m1", name = "Pau", role = role, ministries = ministries, managesMinistries = manages)

    @Test fun theKidsTab() {
        assertEquals(listOf(Destination.Kids), MainDestinations.of(me(ministries = listOf("kids"))))
        assertEquals(listOf(Destination.Kids), MainDestinations.of(me(ministries = emptyList(), manages = listOf("kids"))))
        assertEquals(
            listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Kids),
            MainDestinations.of(me(ministries = listOf("worship"), manages = listOf("kids"))),
        )
        assertEquals(listOf(Destination.Kids), MainDestinations.of(me(ministries = listOf("kids"), manages = listOf("kids"))))
        assertEquals(listOf(Destination.Home), MainDestinations.of(me(ministries = emptyList())))
        assertEquals(
            listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Kids),
            MainDestinations.of(me(ministries = listOf("worship", "kids"))),
        )
        assertEquals(
            listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin, Destination.Jovenes, Destination.Kids),
            MainDestinations.of(me(role = "super-admin", ministries = emptyList())),
        )

        assertTrue(MainDestinations.kidsOpensPlanner(me(ministries = listOf("worship"), manages = listOf("kids"))))
        assertFalse(MainDestinations.kidsOpensPlanner(me(ministries = listOf("kids"), manages = listOf("kids"))))
        assertFalse(MainDestinations.kidsOpensPlanner(me(role = "super-admin", ministries = emptyList())))

        assertEquals(Destination.Kids, MainDestinations.availabilityIn(listOf(Destination.Kids)))
        assertEquals(Destination.Jovenes, MainDestinations.availabilityIn(listOf(Destination.Jovenes, Destination.Kids)))
        assertEquals(Destination.Home, MainDestinations.availabilityIn(listOf(Destination.Home, Destination.Kids, Destination.Library)))
    }

    @Test fun aManagerInAlabanzaSwitchesToKids() {
        val manager = me(role = "admin", ministries = listOf("worship"), manages = listOf("kids"))
        assertEquals(listOf(AppMinistry.Worship, AppMinistry.Kids), MainDestinations.ministries(manager))
        assertEquals(listOf(Destination.Kids), MainDestinations.of(manager, AppMinistry.Kids))
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin), MainDestinations.of(manager, AppMinistry.Worship))
        assertFalse("a manager who is not a member gets no Kids push invite", MainDestinations.invitesPush(me(ministries = emptyList(), manages = listOf("kids")), AppMinistry.Kids))
    }

    @Test fun meDecodesManagementAndDefaultsIt() {
        val with = """{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"],"managesMinistries":["kids"]}"""
        assertEquals(listOf("kids"), BackstageJson.decodeFromString(Me.serializer(), with).managesMinistries)
        val without = """{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"""
        assertEquals(emptyList<String>(), BackstageJson.decodeFromString(Me.serializer(), without).managesMinistries)
    }

    // The board (D4a, A9, A17)

    private fun board() = KidsBoard(kidsPlanner())

    @Test fun anEmptyNeverSavedSundayIsNotDirty() {
        var b = board()
        assertEquals(emptyList<String>(), b.dirtyDates)
        b = b.choose("2026-12-20", KidsSeat.Chiquitos, "aB2")
        assertEquals(listOf("2026-12-20"), b.dirtyDates)
        assertNull(b.request("2026-12-20").seen)
        b = b.choose("2026-12-20", KidsSeat.Chiquitos, null)
        assertEquals("an emptied never-saved Sunday is skipped, never minted", emptyList<String>(), b.dirtyDates)
        b = b.choose("2026-12-13", KidsSeat.Ensenanza, null)
        assertEquals("emptying a SAVED Sunday is a change", listOf("2026-12-13"), b.dirtyDates)
        assertEquals(KidsSavedState(mapOf("ensenanza" to "Ab1", "chiquitos" to "aB2"), true), b.request("2026-12-13").seen)
        assertEquals(listOf("2026-12-13"), b.dirtyPublished)
    }

    @Test fun changedKeepsTheScreenAndARereadNeverDiscardsIt() {
        var b = board().choose("2026-12-13", KidsSeat.Grandes, "aB2")
        val shown = b.seats("2026-12-13")
        b = b.changed("2026-12-13", KidsSavedState(mapOf("grandes" to "c5"), true))
        assertEquals(shown, b.seats("2026-12-13"))
        assertEquals(KidsSavedState(mapOf("grandes" to "c5"), true), b.request("2026-12-13").seen)
        b = b.reread(kidsPlanner(), keepScreen = true)
        assertEquals(shown, b.seats("2026-12-13"))
        assertTrue(b.isDirty("2026-12-13"))
        b = b.changed("2026-12-20", null)
        assertNull("a Sunday that is no longer stored is seen as never saved", b.request("2026-12-20").seen)
    }

    @Test fun theGeneratorsState() {
        var b = board()
        assertEquals(KidsGenerateBody("2026-12", 0, emptyList()), b.generateRequest(fresh = true))
        val proposal = kidsProposal("proposal")
        val adoption = b.adopt(proposal, fresh = true)
        assertTrue(adoption.adopted)
        b = adoption.board
        assertEquals(1, b.option)
        assertEquals(mapOf("ensenanza" to "aB2", "chiquitos" to "Ab1"), b.seats("2026-12-06"))
        assertEquals(KidsGenerateBody("2026-12", 4, listOf(proposal.fingerprint!!)), b.generateRequest(fresh = false))
        assertTrue(KidsSlot("2026-12-06", KidsSeat.Grandes) in b.unfillable)
        // No Grandes pair at all: the view's own reason wins over the generator's miss, as on the web's `noteFor`.
        assertEquals("Sin parejas disponibles para RG Grandes", b.note(b.view, "2026-12-06", KidsSeat.Grandes))
        assertEquals(listOf(proposal.warnings[0].member!!, "null:Ab1"), b.viewInput.worshipAssignments?.get("2026-12-06"))
        val exhausted = b.adopt(kidsProposal("exhausted"), fresh = false)
        assertFalse(exhausted.adopted)
        b = exhausted.board
        assertEquals(1, b.option)
        assertEquals(25, b.generateRequest(fresh = false).seed)
    }

    @Test fun theExcludeListIsTheLastFifty() {
        var b = board()
        for (i in 0 until 60) {
            b = b.adopt(KidsProposal(seed = i, fingerprint = "f$i"), fresh = i == 0).board
        }
        val exclude = b.generateRequest(fresh = false).exclude
        assertEquals(50, exclude.size)
        assertEquals("f10", exclude.first())
        assertEquals("f59", exclude.last())
    }

    @Test fun anotherMonthForgetsTheGenerator() {
        val b = board().adopt(kidsProposal("proposal"), fresh = true).board
        val january = kidsPlanner().copy(month = "2027-01", sundays = listOf("2027-01-03"), saved = emptyList())
        val moved = b.reread(january, keepScreen = true)
        assertEquals(0, moved.option)
        assertEquals(1, moved.nextSeed)
        assertTrue(moved.warnings.isEmpty())
        assertEquals(emptyList<String>(), moved.dirtyDates)
    }

    // The save loop (D4a, D5)

    private class Rig(planner: (String) -> CalendarRead<KidsPlannerBody>, save: (String, KidsSundayBody) -> KidsWrite<KidsSavedState>) {
        val sent = mutableListOf<String>()
        val toasts = mutableListOf<AppToast>()
        var refreshed = 0
        val controller = KidsPlannerController(
            KidsPlannerController.Calls(
                planner = { planner(it) },
                generate = { CalendarRead.Failed },
                saveSunday = { date, body -> sent.add(date); save(date, body) },
                createPair = { KidsWrite.Unknown },
                editPair = { _, _ -> KidsWrite.Unknown },
                saveAway = { _, _ -> KidsWrite.Unknown },
                refreshMe = { refreshed++ },
                toast = { toasts.add(it) },
            ),
            "2026-12",
        )
    }

    @Test fun theSaveLoopContinuesAndKeepsTheScreen() = runBlocking {
        val planner = kidsPlanner()
        val r = Rig({ CalendarRead.Loaded(planner) }) { date, body ->
            if (date == "2026-12-20") KidsWrite.Unknown else KidsWrite.Done(KidsSavedState(body.seats, false))
        }
        r.controller.loadIfNeeded()
        r.controller.choose("2026-12-20", KidsSeat.Chiquitos, "aB2")
        r.controller.choose("2026-12-27", KidsSeat.Chiquitos, "aB2")
        r.controller.save()
        val s = r.controller.state.value
        assertEquals("a failed Sunday does not stop the rest", listOf("2026-12-20", "2026-12-27"), r.sent)
        assertEquals(listOf("2026-12-20"), s.board?.dirtyDates)
        assertEquals("the re-read kept the seats on screen", mapOf("chiquitos" to "aB2"), s.board?.seats("2026-12-20"))
        assertTrue(s.message.orEmpty(), s.message?.startsWith("No se guardaron 1 domingo(s)") == true)
        assertTrue(s.message!!.endsWith(KidsCopy.UNKNOWN))
        assertTrue(r.toasts.isEmpty())
        assertFalse(s.saving)
    }

    @Test fun aSaveThatLandsSaysHowMany() = runBlocking {
        val r = Rig({ CalendarRead.Loaded(kidsPlanner()) }) { _, body -> KidsWrite.Done(KidsSavedState(body.seats, false)) }
        r.controller.loadIfNeeded()
        r.controller.choose("2026-12-20", KidsSeat.Chiquitos, "aB2")
        r.controller.save()
        assertEquals(listOf(AppToast.good("Borradores guardados (1 domingo(s)).")), r.toasts)
        assertFalse(r.controller.state.value.board!!.isDirty)
    }

    @Test fun aChangedSundayKeepsTheSeatsAndSaysSo() = runBlocking {
        val r = Rig({ CalendarRead.Loaded(kidsPlanner()) }) { _, _ -> KidsWrite.Changed(KidsSavedState(mapOf("grandes" to "c5"), true)) }
        r.controller.loadIfNeeded()
        r.controller.choose("2026-12-13", KidsSeat.Grandes, "aB2")
        r.controller.save()
        val s = r.controller.state.value
        assertEquals("No se guardaron 1 domingo(s): Domingo 13 de diciembre. ${KidsCopy.CHANGED}", s.message)
        assertEquals(KidsSavedState(mapOf("grandes" to "c5"), true), s.board!!.request("2026-12-13").seen)
        assertEquals("aB2", s.board.seats("2026-12-13")["grandes"])
    }

    @Test fun publishingSendsTheFlag() = runBlocking {
        var seen: KidsSundayBody? = null
        val r = Rig({ CalendarRead.Loaded(kidsPlanner()) }) { _, body -> seen = body; KidsWrite.Done(KidsSavedState(body.seats, body.published == true)) }
        r.controller.loadIfNeeded()
        r.controller.publish("2026-12-13", false)
        assertEquals(false, seen?.published)
        assertEquals(listOf(AppToast.good(KidsCopy.BACK_TO_DRAFT)), r.toasts)
        assertNull("going back to a draft has nothing to announce", r.controller.state.value.published)
        assertNull(r.controller.state.value.publishing)
        // Published: the result says which Sunday, and how many people its pairs are.
        r.controller.publish("2026-12-13", true)
        val published = r.controller.state.value.published!!
        assertEquals("Domingo publicado", published.title)
        assertEquals("Domingo 13 de diciembre", published.what)
        assertEquals(kidsPlanner().told("2026-12-13", r.controller.state.value.board!!.seats("2026-12-13")), published.told)
        assertEquals(1, r.toasts.size)
        r.controller.resultSeen()
        assertNull(r.controller.state.value.published)
    }

    @Test fun aNoAccessAnswerClosesThePlanner() = runBlocking {
        val r = Rig({ CalendarRead.NoAccess }) { _, _ -> KidsWrite.Unknown }
        r.controller.loadIfNeeded()
        assertEquals(KidsPlannerPhase.NoAccess, r.controller.state.value.phase)
        assertEquals(1, r.refreshed)
    }

    @Test fun aFailedFirstReadIsFailedAndALaterOneKeepsTheBoard() = runBlocking {
        var answer: CalendarRead<KidsPlannerBody> = CalendarRead.Failed
        val r = Rig({ answer }) { _, _ -> KidsWrite.Unknown }
        r.controller.loadIfNeeded()
        assertEquals(KidsPlannerPhase.Failed, r.controller.state.value.phase)
        answer = CalendarRead.Loaded(kidsPlanner())
        r.controller.retry()
        assertEquals(KidsPlannerPhase.Loaded, r.controller.state.value.phase)
        answer = CalendarRead.Failed
        r.controller.show("2027-01")
        val s = r.controller.state.value
        assertTrue(s.reloadFailed)
        assertEquals("2026-12", s.board?.month)
        assertFalse(s.moving)
    }

    @Test fun theGeneratorAdoptsAndToasts() = runBlocking {
        val toasts = mutableListOf<AppToast>()
        var asked: KidsGenerateBody? = null
        val controller = KidsPlannerController(
            KidsPlannerController.Calls(
                planner = { CalendarRead.Loaded(kidsPlanner()) },
                generate = { asked = it; CalendarRead.Loaded(kidsProposal("proposal")) },
                saveSunday = { _, _ -> KidsWrite.Unknown },
                createPair = { KidsWrite.Unknown },
                editPair = { _, _ -> KidsWrite.Unknown },
                saveAway = { _, _ -> KidsWrite.Unknown },
                refreshMe = {},
                toast = { toasts.add(it) },
            ),
            "2026-12",
        )
        controller.loadIfNeeded()
        controller.generate(fresh = true)
        assertEquals(0, asked?.seed)
        assertEquals(listOf(AppToast.good(KidsCopy.PROPOSED)), toasts)
        assertEquals(1, controller.state.value.board?.option)
        controller.generate(fresh = false)
        assertEquals(4, asked?.seed)
        assertEquals(AppToast.good(KidsCopy.ANOTHER), toasts.last())
    }

    // Parejas (D4b, D4c)

    private fun pairController(create: KidsWrite<String> = KidsWrite.Unknown, edit: KidsWrite<Boolean> = KidsWrite.Unknown): Pair<KidsPlannerController, MutableList<AppToast>> {
        val toasts = mutableListOf<AppToast>()
        val controller = KidsPlannerController(
            KidsPlannerController.Calls(
                planner = { CalendarRead.Loaded(kidsPlanner()) },
                generate = { CalendarRead.Failed },
                saveSunday = { _, _ -> KidsWrite.Unknown },
                createPair = { create },
                editPair = { _, _ -> edit },
                saveAway = { _, _ -> KidsWrite.Done(listOf("2026-12-13")) },
                refreshMe = {},
                toast = { toasts.add(it) },
            ),
            "2026-12",
        )
        return controller to toasts
    }

    @Test fun aLostCreateClosesTheSheetAndSaysToLook() = runBlocking {
        val (controller, toasts) = pairController()
        controller.loadIfNeeded()
        val sheet = KidsPairSheet(controller, null)
        sheet.save()
        assertEquals(KidsCopy.PAIR_NEEDS_NAME, sheet.state.value.message)
        sheet.setName("  Anel y Luis ")
        sheet.save()
        assertEquals(KidsCopy.PAIR_NEEDS_TWO, sheet.state.value.message)
        sheet.setFirst("a")
        sheet.setSecond("a")
        sheet.save()
        assertEquals(KidsCopy.PAIR_NEEDS_TWO, sheet.state.value.message)
        sheet.setSecond("b")
        sheet.save()
        assertTrue("a lost create closes so the re-read list shows", sheet.state.value.closed)
        assertEquals(listOf(AppToast.bad(KidsCopy.UNKNOWN_CREATE)), toasts)
    }

    @Test fun anEditSendsOnlyWhatChanged() {
        val pair = kidsPlanner().pairs.first()
        val draft = KidsPairDraft.edit(pair)
        assertFalse(draft.dirty)
        assertTrue(draft.patch.isEmpty)
        val renamed = draft.copy(name = pair.name + " ")
        assertTrue("trailing spaces are not a change", renamed.patch.isEmpty)
        val moved = draft.copy(room = KidsSeat.Grandes, first = "zz")
        assertEquals(KidsPairPatchBody(room = KidsSeat.Grandes, members = listOf("zz", pair.members[1]!!)), moved.patch)
        assertTrue(moved.dirty)
    }

    @Test fun anEditThatIsRefusedStaysOpen() = runBlocking {
        val (controller, _) = pairController(edit = KidsWrite.Refused("No."))
        controller.loadIfNeeded()
        val pair = controller.state.value.board!!.body.pairs.first()
        val sheet = KidsPairSheet(controller, pair)
        sheet.setActive(false)
        assertEquals("No.", sheet.state.value.message)
        assertFalse(sheet.state.value.closed)
    }

    // Disponibilidad (D4d)

    @Test fun aVolunteersChangesAreEndStates() {
        var edit = KidsAwayEdit("t", listOf("2026-12-20"))
        assertFalse(edit.isDirty)
        edit = edit.toggle("2026-12-13").toggle("2026-12-20")
        assertEquals(listOf(KidsAwayChange("2026-12-13", true), KidsAwayChange("2026-12-20", false)), edit.changes)
        edit = edit.landed(listOf("2026-12-13"))
        assertFalse(edit.isDirty)
        assertEquals(1, edit.upcoming("2026-12-10"))
    }

    @Test fun theAvailabilitySectionSavesAndAsksBeforeSwitching() = runBlocking {
        val (controller, toasts) = pairController()
        controller.loadIfNeeded()
        val body = controller.state.value.board!!.body
        val people = body.people
        val section = KidsAvailability(controller, "2026-12")
        section.pick(people[0].token, people)
        section.toggle("2026-12-13")
        if (people.size > 1) {
            section.pick(people[1].token, people)
            assertEquals(people[1].token, section.state.value.switchTo)
            section.cancelSwitch()
        }
        section.save(body)
        assertEquals(listOf("2026-12-13"), section.state.value.edit?.screen?.toList())
        assertFalse(section.state.value.edit!!.isDirty)
        assertEquals(AppToast.good(KidsCopy.awaySaved(people[0].name)), toasts.last())
        section.shiftMonth(1)
        assertEquals("2027-01", section.state.value.month)
    }

    @Test fun theMonthGridIsMondayFirst() {
        val december = KidsMonthGrid.cells("2026-12")
        assertEquals("1 December 2026 is a Tuesday", listOf(null, "2026-12-01"), december.take(2))
        assertEquals("2026-12-31", december.last())
        assertEquals("1 February 2027 is a Monday", "2027-02-01", KidsMonthGrid.cells("2027-02").first())
        assertEquals("2025-12", KidsMonthGrid.shift("2026-01", -1))
        assertEquals("2027-01", KidsMonthGrid.shift("2026-12", 1))
    }

    @Test fun theWords() {
        assertEquals("Domingo 13 de diciembre", KidsCopy.sunday("2026-12-13"))
        assertEquals("Diciembre 2026", KidsCopy.monthTitle("2026-12"))
        assertEquals(
            "1 domingo ya está publicado: los voluntarios verán el cambio al momento, y a quien entra o sale le llega una notificación.",
            KidsCopy.publishedWarning(1),
        )
        assertEquals("No se guardaron 2 domingo(s): Domingo 13 de diciembre, Domingo 20 de diciembre.", KidsCopy.notSavedSundays(listOf("2026-12-13", "2026-12-20")))
        assertEquals("Sin fechas próximas marcadas como no disponible.", KidsCopy.upcomingAway(0))
    }

    /** Since 2026-12-21 a published Kids Sunday tells its people: no words may say «sin aviso» (the iPhone's KidsTests). */
    @Test fun theWordsSayWhoHearsAboutASunday() {
        val day = "2026-12-27"
        assertEquals("¿Publicar el domingo 27 de diciembre?", KidsCopy.askPublish(day, next = true))
        assertEquals("¿Despublicar el domingo 27 de diciembre?", KidsCopy.askPublish(day, next = false))
        assertTrue(KidsCopy.publishNotice(day, next = true, today = "2026-12-23").contains("les llega una notificación"))
        assertTrue(KidsCopy.publishNotice(day, next = true, today = "2026-12-28").contains("no se avisa a nadie"))
        assertTrue(KidsCopy.publishNotice(day, next = false, today = "2026-12-23").contains("no se avisa a nadie"))
        for (text in listOf(KidsCopy.publishedWarning(1), KidsCopy.publishedWarning(3), KidsCopy.MEMBERS_CHANGE)) {
            assertFalse(text, text.contains("sin aviso"))
        }
        assertEquals("Borradores guardados (2 domingo(s)).", KidsCopy.saved(2))
        assertEquals("Cambios guardados (2 domingo(s)).", KidsCopy.saved(2, published = true))
    }
}

/** The Kids doors, through the real client and a scripted network. */
class KidsPlannerDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theMonthAndTheWrites() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/kids/planner", ScriptedTransport.Reply(200, kidsBodies["planner"]!!.toString()))
        transport.enqueue("/api/app/v1/kids/sundays/2026-12-13", ScriptedTransport.Reply(200, kidsBodies["saved"]!!.toString()))
        transport.enqueue("/api/app/v1/kids/pairs/Ab1", ScriptedTransport.Reply(200, kidsBodies["edited"]!!.toString()))
        transport.enqueue("/api/app/v1/kids/people/Xx6eOcnsLxOSx1YsNn3l0w/availability", ScriptedTransport.Reply(200, kidsBodies["absences"]!!.toString()))
        val client = api(transport)
        val read = client.kidsPlanner("2026-12")
        assertTrue(read is CalendarRead.Loaded)
        assertTrue(transport.requests("/api/app/v1/kids/planner").single().url.endsWith("/kids/planner?month=2026-12"))
        assertEquals(KidsWrite.Done(KidsSavedState(mapOf("chiquitos" to "aB2"), true)), client.kidsSaveSunday("2026-12-13", KidsSundayBody(mapOf("chiquitos" to "aB2"), null, null)))
        val put = transport.requests("/api/app/v1/kids/sundays/2026-12-13").single()
        assertEquals("PUT", put.method)
        assertEquals(BackstageJson.parseToJsonElement("""{"seats":{"chiquitos":"aB2"},"seen":null}"""), BackstageJson.parseToJsonElement(put.bodyText!!))
        assertEquals(KidsWrite.Done(true), client.kidsEditPair("Ab1", KidsPairPatchBody(active = false)))
        assertEquals("PATCH", transport.requests("/api/app/v1/kids/pairs/Ab1").single().method)
        assertEquals(KidsWrite.Done(listOf("2026-12-13", "2026-12-20")), client.kidsSaveAway("Xx6eOcnsLxOSx1YsNn3l0w", KidsAbsencesBody(listOf(KidsAwayChange("2026-12-13", true)))))
    }

    @Test fun aLostWriteIsUnknownAndALostGenerateIsFailed() = runBlocking {
        val transport = ScriptedTransport()
        val client = api(transport)
        assertEquals(KidsWrite.Unknown, client.kidsCreatePair(KidsPairCreateBody("A", KidsSeat.Chiquitos, listOf("a", "b"))))
        assertEquals(1, transport.requests("/api/app/v1/kids/pairs").size)
        assertEquals(CalendarRead.Failed, client.kidsGenerate(KidsGenerateBody("2026-12", 0, emptyList())))
        assertEquals(CalendarRead.Failed, client.kidsPlanner("2026-12"))
        transport.enqueue("/api/app/v1/kids/generate", ScriptedTransport.Reply(200, kidsBodies["proposal"]!!.toString()))
        val proposal = client.kidsGenerate(KidsGenerateBody("2026-12", 4, listOf("f")))
        assertTrue(proposal is CalendarRead.Loaded)
        assertEquals(
            BackstageJson.parseToJsonElement("""{"month":"2026-12","seed":4,"exclude":["f"]}"""),
            BackstageJson.parseToJsonElement(transport.requests("/api/app/v1/kids/generate").last().bodyText!!),
        )
    }
}
