package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Part 5: the ministry switch, Jóvenes and Kids for a member, against the server's own contract
// (native/contract/jovenes-bodies.json, kids-bodies.json), the same bodies the iPhone's tests read.

private val jovenesContract: JsonObject by lazy {
    BackstageJson.parseToJsonElement(File("../../contract/jovenes-bodies.json").readText()).jsonObject
}

private fun jovenesBody(): JovenesBody =
    BackstageJson.decodeFromJsonElement(JovenesBody.serializer(), jovenesContract["list"]!!.jsonObject["body"]!!)

private fun person(role: String = "member", vararg ministries: String) = Me(id = "m1", role = role, ministries = ministries.toList())

class MainDestinationsTest {
    @Test fun oneMinistryShowsItsOwnScreensWithNoSwitch() {
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library), MainDestinations.of(person("member", "worship")))
        assertEquals(listOf(Destination.Jovenes), MainDestinations.of(person("member", "jovenes")))
        assertEquals(listOf(Destination.Kids), MainDestinations.of(person("member", "kids")))
        assertEquals(listOf(Destination.Home), MainDestinations.of(person("member")))
        assertEquals(1, MainDestinations.ministries(person("member", "jovenes")).size)
    }

    @Test fun moreThanOneShowsOneAtATimeInTheWebsOrder() {
        val me = person("member", "worship", "jovenes", "kids")
        assertEquals(listOf(AppMinistry.Worship, AppMinistry.Kids, AppMinistry.Jovenes), MainDestinations.ministries(me))
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library), MainDestinations.of(me, AppMinistry.Worship))
        assertEquals(listOf(Destination.Jovenes), MainDestinations.of(me, AppMinistry.Jovenes))
        assertEquals(listOf(Destination.Kids), MainDestinations.of(me, AppMinistry.Kids))
        assertEquals(listOf(Destination.Jovenes, Destination.Kids), MainDestinations.of(person("member", "jovenes", "kids")))
    }

    @Test fun aStoredChoiceCountsOnlyWhileThePersonHasIt() {
        val options = listOf(AppMinistry.Kids, AppMinistry.Jovenes)
        assertEquals(AppMinistry.Jovenes, MainDestinations.showing("jovenes", options))
        assertEquals(AppMinistry.Kids, MainDestinations.showing("worship", options))
        assertEquals(AppMinistry.Kids, MainDestinations.showing(null, options))
        val memory = MemoryKeyValueStore()
        val choice = MinistryChoice(memory)
        choice.keep("m1", AppMinistry.Jovenes)
        assertEquals("jovenes", choice.stored("m1"))
        assertNull(choice.stored("m2"))
    }

    @Test fun aKidsManagerWhoIsNotAMemberGetsKidsAndOpensThePlanner() {
        // K2 (the iPhone's `MainDestinations`, K D0/A1): a Kids manager gets the Kids section too, landing on the planner.
        val manager = Me(id = "m1", role = "admin", ministries = listOf("worship"), managesMinistries = listOf("kids"))
        assertEquals(listOf(AppMinistry.Worship, AppMinistry.Kids), MainDestinations.ministries(manager))
        assertTrue(MainDestinations.kidsOpensPlanner(manager))
        assertFalse(MainDestinations.kidsOpensPlanner(person("member", "kids")))
    }

    @Test fun availabilityAndThePushInviteGoWhereTheIphonePutsThem() {
        assertEquals(Destination.Calendar, MainDestinations.availabilityIn(listOf(Destination.Home, Destination.Calendar)))
        assertEquals(Destination.Jovenes, MainDestinations.availabilityIn(listOf(Destination.Jovenes)))
        assertEquals(Destination.Kids, MainDestinations.availabilityIn(listOf(Destination.Kids)))
        val both = person("member", "jovenes", "kids")
        assertTrue(MainDestinations.invitesPush(both, AppMinistry.Jovenes))
        assertFalse("never twice", MainDestinations.invitesPush(both, AppMinistry.Kids))
        assertTrue(MainDestinations.invitesPush(person("member", "kids"), AppMinistry.Kids))
        assertFalse("Inicio has its own", MainDestinations.invitesPush(person("member", "worship", "jovenes"), AppMinistry.Jovenes))
    }

    @Test fun anAdminInAlabanzaGetsAdminAfterBiblioteca() {
        val admin = person("admin", "worship")
        assertTrue(admin.reviewsProposals)
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin), MainDestinations.of(admin))
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library), MainDestinations.of(person("member", "worship")))
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library), MainDestinations.of(person("content-editor", "worship")))
        val superAdmin = person("super-admin")
        assertEquals(
            listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin, Destination.Jovenes, Destination.Kids),
            MainDestinations.of(superAdmin),
        )
        assertEquals(listOf(Destination.Home, Destination.Calendar, Destination.Library, Destination.Admin), MainDestinations.of(superAdmin, AppMinistry.Worship))
        assertEquals("Admin is Alabanza's", listOf(Destination.Jovenes), MainDestinations.of(superAdmin, AppMinistry.Jovenes))
        assertEquals(listOf(Destination.Kids), MainDestinations.of(superAdmin, AppMinistry.Kids))
    }

    @Test fun anAdminOutsideAlabanzaKeepsAdminInEveryMinistry() {
        assertEquals(listOf(Destination.Jovenes, Destination.Admin), MainDestinations.of(person("admin", "jovenes")))
        val both = person("admin", "jovenes", "kids")
        assertEquals(listOf(Destination.Jovenes, Destination.Kids, Destination.Admin), MainDestinations.of(both))
        assertEquals(listOf(Destination.Jovenes, Destination.Admin), MainDestinations.of(both, AppMinistry.Jovenes))
        assertEquals(listOf(Destination.Kids, Destination.Admin), MainDestinations.of(both, AppMinistry.Kids))
        assertEquals("no ministry at all", listOf(Destination.Home, Destination.Admin), MainDestinations.of(person("admin")))
        assertEquals("a member outside Alabanza gets no Admin", listOf(Destination.Jovenes, Destination.Kids), MainDestinations.of(person("member", "jovenes", "kids")))
    }

    @Test fun theMenuRowsCountAvisos() {
        assertEquals("Alabanza", MinistryCopy.row(AppMinistry.Worship, 0))
        assertEquals("Jóvenes · 1 aviso", MinistryCopy.row(AppMinistry.Jovenes, 1))
        assertEquals("Oasis Kids · 3 avisos", MinistryCopy.row(AppMinistry.Kids, 3))
    }

    /** iOS MinistrySwitch.row: each count with its own word, a part at zero left out. */
    @Test fun theMenuRowsCountProposalsApart() {
        assertEquals("Alabanza · 2 avisos · 3 propuestas", MinistryCopy.row(AppMinistry.Worship, 2, 3))
        assertEquals("Alabanza · 3 propuestas", MinistryCopy.row(AppMinistry.Worship, 0, 3))
        assertEquals("Alabanza · 1 aviso · 1 propuesta", MinistryCopy.row(AppMinistry.Worship, 1, 1))
        assertEquals("Alabanza", MinistryCopy.row(AppMinistry.Worship, 0, 0))
        assertEquals(mapOf(AppMinistry.Worship to 3), MinistryCopy.proposals(reviews = true, pending = 3))
        assertEquals("someone who does not review counts none", emptyMap<AppMinistry, Int>(), MinistryCopy.proposals(reviews = false, pending = 3))
        assertEquals(emptyMap<AppMinistry, Int>(), MinistryCopy.proposals(reviews = true, pending = 0))
    }
}

class MinistryRoutesTest {
    @Test fun jovenesAndKidsPathsOpenTheirMinistry() {
        assertEquals(NoticeRoute.JovenesMeeting("tok-1"), NoticeRoute.from("/jovenes/reunion/tok-1"))
        assertEquals(NoticeRoute.Jovenes, NoticeRoute.from("/jovenes/calendario"))
        assertEquals(NoticeRoute.Kids, NoticeRoute.from("/kids"))
        assertEquals(AppMinistry.Jovenes, NoticeRoute.from("/jovenes/reunion/tok-1").ministry)
        assertEquals(AppMinistry.Kids, NoticeRoute.from("/kids").ministry)
        assertEquals(AppMinistry.Worship, NoticeRoute.from("/?service=r1").ministry)
        assertNull(NoticeRoute.from("/me").ministry)
    }
}

class KidsPageTest {
    @Test fun theLedeCountsSundaysAndNamesTheReadersNext() {
        val body = KidsMemberBody(
            today = "2026-12-10",
            sundays = listOf(KidsMemberSunday("2026-12-13"), KidsMemberSunday("2026-12-20", mine = listOf("RG Medianos"))),
        )
        assertEquals("2 domingos publicados", KidsLede.count(body))
        assertEquals("Te toca el 20", KidsLede.turn(body))
        assertNull(KidsLede.count(KidsMemberBody("2026-12-10")))
        assertNull(KidsLede.turn(KidsMemberBody("2026-12-10", sundays = listOf(KidsMemberSunday("2026-12-13")))))
    }
}

class JovenesWireTest {
    @Test fun decodesTheContractsList() {
        val body = jovenesBody()
        assertEquals("2026-12-10", body.today)
        assertEquals("3 reuniones por venir", body.lede.count)
        assertEquals(4, body.meetings.size)
        assertEquals(5, body.groups.size)
        val next = body.meeting(body.home.next!!)!!
        assertTrue(next.program.isNotEmpty())
        val oracion = body.words("oracion")!!
        assertEquals(2, oracion.music!!.size)
        assertFalse(oracion.helpers)
        assertTrue(body.words("dinamica1")!!.helpers)
        assertEquals(2, body.home.turnsTotal)
    }

    @Test fun theDoorsAnswersReadAsOnTheIphone() {
        fun case(name: String): JovenesPartSave {
            val c = (if (name == "save") jovenesContract["save"] else jovenesContract["errors"]!!.jsonObject[name])!!.jsonObject
            return JovenesPartSave.from(c["status"]!!.toString().toInt(), c["body"]!!.toString().encodeToByteArray())
        }
        assertEquals(JovenesPartSave.Saved("rev-2"), case("save"))
        assertEquals(JovenesPartSave.Gone, case("gone"))
        assertEquals(JovenesPartSave.Stale, case("stale"))
        assertEquals(JovenesPartSave.PartForbidden("No puedes editar esta parte."), case("forbidden"))
        assertEquals(JovenesPartSave.Refused("Revisa lo que escribiste."), case("invalid"))
        assertEquals(JovenesPartSave.Unknown, case("unknown"))
        assertEquals(JovenesPartSave.NoAccess, JovenesPartSave.from(404, "{}".encodeToByteArray()))
        assertEquals(JovenesPartSave.Unknown, JovenesPartSave.from(200, "{}".encodeToByteArray()))
    }

    @Test fun theBodySendsTrimmedTextOrNullAndOnlyThePartsFields() {
        val body = jovenesBody()
        val oracion = body.words("oracion")!!
        val dinamica = body.words("dinamica1")!!
        assertEquals(
            """{"_rev":"r1","note":"Hola","music":"track"}""",
            JovenesPartValues("  Hola \n", "track", "x").body("r1", oracion).decodeToString(),
        )
        assertEquals(
            """{"_rev":"r1","note":null,"helpers":"Pau"}""",
            JovenesPartValues(" ", null, " Pau ").body("r1", dinamica).decodeToString(),
        )
    }
}

class JovenesTextTest {
    @Test fun trimAndLengthAreJavascripts() {
        assertEquals("a b", JovenesText.trim("\u00a0\u2028 a b \uFEFF"))
        // U+0085 is not JS whitespace.
        assertEquals("\u0085a", JovenesText.trim("\u0085a "))
        assertEquals(2, JovenesText.length("😀"))
        assertEquals("ab", JovenesText.clip("abc", 2))
        assertEquals("a", JovenesText.clip("a😀", 2))
        assertEquals("a b c", JovenesText.oneLine("a\nb\r\nc").replace("  ", " "))
    }

    @Test fun reconcileComparesTrimmed() {
        val base = JovenesPartValues("viejo")
        val typed = JovenesPartValues("nuevo ")
        assertEquals(JovenesReconcile.Landed, JovenesReconcile.compare(JovenesPartValues("nuevo"), base, typed))
        assertEquals(JovenesReconcile.Untouched, JovenesReconcile.compare(JovenesPartValues(" viejo"), base, typed))
        assertEquals(JovenesReconcile.Other, JovenesReconcile.compare(JovenesPartValues("otro"), base, typed))
    }
}

/** A form over a store whose reads and the part door are scripted. */
private class FormRig(var reads: MutableList<CalendarRead<JovenesBody>> = mutableListOf()) {
    val body = jovenesBody()
    val meeting = body.meetings.first { it.forms.any { f -> f.mine } }
    val form = meeting.myForms.first()
    val words = body.words(form.part)!!
    val store = MinistryStore<JovenesBody>({ reads.removeFirstOrNull() ?: CalendarRead.Failed }, { it.today })
    var answer: JovenesPartSave = JovenesPartSave.Saved("rev-2")
    val sent = mutableListOf<String>()
    val part = PartForm(meeting.token, form, words, meeting.rev ?: "rev-1", store) { _, _, b -> sent += b.decodeToString(); answer }

    fun bodyWith(note: String?, rev: String = "rev-3"): JovenesBody = body.copy(
        meetings = body.meetings.map { m ->
            if (m.token != meeting.token) m else m.copy(rev = rev, forms = m.forms.map { if (it.part == form.part) it.copy(note = note) else it })
        },
    )
}

class PartFormTest {
    @Test fun aSaveClosesTheFormAndPutsWhatWasSentOnScreen() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.reads += CalendarRead.Loaded(rig.bodyWith("Hola"))
        rig.part.type { it.copy(note = "  Hola ") }
        assertTrue(rig.part.state.value.changed)
        rig.part.save()
        assertTrue(rig.part.state.value.closed)
        assertTrue(rig.sent.single().contains("\"note\":\"Hola\""))
        assertEquals("Hola", rig.store.state.value.body!!.meeting(rig.meeting.token)!!.forms.first { it.part == rig.form.part }.note)
    }

    @Test fun anUnknownAnswerThatLandedReadsAsGuardado() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.answer = JovenesPartSave.Unknown
        rig.reads += CalendarRead.Loaded(rig.bodyWith("Hola"))
        rig.part.type { it.copy(note = "Hola") }
        rig.part.save()
        val s = rig.part.state.value
        assertTrue(s.landed)
        assertNull(s.message)
        assertEquals("rev-3", s.rev)
        assertFalse(s.closed)
    }

    @Test fun aStaleSaveThatChangedNothingKeepsTheTextAndSaysSo() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.answer = JovenesPartSave.Stale
        rig.reads += CalendarRead.Loaded(rig.bodyWith(rig.form.note))
        rig.part.type { it.copy(note = "Hola") }
        rig.part.save()
        val s = rig.part.state.value
        assertEquals(JovenesCopy.STALE, s.message)
        assertEquals("Hola", s.typed.note)
        assertEquals("rev-3", s.rev)
    }

    @Test fun someoneElsesSaveShowsTheirsAsTheNewBase() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.answer = JovenesPartSave.Stale
        rig.reads += CalendarRead.Loaded(rig.bodyWith("De otra persona"))
        rig.part.type { it.copy(note = "Hola") }
        rig.part.save()
        val s = rig.part.state.value
        assertEquals(JovenesCopy.STALE, s.message)
        assertEquals("De otra persona", s.base.note)
    }

    @Test fun aPartThatIsGoneAfterTheReloadLocksTheForm() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.answer = JovenesPartSave.PartForbidden("No puedes editar esta parte.")
        rig.reads += CalendarRead.Loaded(rig.body.copy(meetings = rig.body.meetings.map { if (it.token == rig.meeting.token) it.copy(forms = emptyList()) else it }))
        rig.part.save()
        assertTrue(rig.part.state.value.partLost)
        assertEquals(JovenesCopy.PART_LOST, rig.part.state.value.message)
        rig.part.save()
        assertEquals(1, rig.sent.size)
    }

    @Test fun noAccessTellsTheStore() = runBlocking {
        val rig = FormRig()
        rig.reads += CalendarRead.Loaded(rig.body)
        rig.store.loadIfNeeded()
        rig.answer = JovenesPartSave.NoAccess
        rig.part.save()
        assertEquals(MinistryPhase.Unavailable, rig.store.state.value.phase)
        assertEquals(JovenesCopy.UNAVAILABLE, rig.part.state.value.message)
    }

    @Test fun theNoteStopsAtItsLimitAndHelpersStayOnOneLine() {
        val rig = FormRig()
        rig.part.type { it.copy(note = "x".repeat(rig.words.noteLimit + 20), helpers = "a\nb") }
        assertEquals(rig.words.noteLimit, rig.part.state.value.typed.note.length)
        assertEquals("a b", rig.part.state.value.typed.helpers)
    }
}

class MinistryStoreTest {
    @Test fun aFailedReloadKeepsTheListAndSaysSo() = runBlocking {
        val reads = mutableListOf<CalendarRead<KidsMemberBody>>(CalendarRead.Loaded(KidsMemberBody("2026-12-10")), CalendarRead.Failed)
        val store = MinistryStore({ reads.removeFirst() }, { it.today })
        store.loadIfNeeded()
        store.loadIfNeeded()
        assertTrue(store.state.value.phase is MinistryPhase.Loaded)
        store.reload()
        assertTrue(store.state.value.phase is MinistryPhase.Loaded)
        assertTrue(store.state.value.reloadFailed)
    }

    @Test fun onlyTheNewestReadLands() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        var first = true
        val store = MinistryStore<KidsMemberBody>({
            if (first) {
                first = false
                gate.await()
                CalendarRead.Loaded(KidsMemberBody("old"))
            } else {
                CalendarRead.Loaded(KidsMemberBody("new"))
            }
        }, { it.today })
        val slow = launch(start = CoroutineStart.UNDISPATCHED) { store.reload() }
        store.reload()
        gate.complete(Unit)
        slow.join()
        assertEquals("new", store.state.value.body!!.today)
    }

    @Test fun staleAfterFiveMinutesOrAnotherDay() = runBlocking {
        var now = 1_797_530_400_000L // 2026-12-17 12:00 CDMX
        var count = 0
        val store = MinistryStore<KidsMemberBody>({ count++; CalendarRead.Loaded(KidsMemberBody("2026-12-17")) }, { it.today }, { now })
        store.reload()
        now += 60_000
        store.refreshIfStale()
        assertEquals(1, count)
        now += MinistryStore.STALE_MILLIS
        store.refreshIfStale()
        assertEquals(2, count)
        // The answer's day is not CDMX's day any more: read again at once.
        val yesterday = MinistryStore<KidsMemberBody>({ count++; CalendarRead.Loaded(KidsMemberBody("2026-12-16")) }, { it.today }, { now })
        yesterday.reload()
        yesterday.refreshIfStale()
        assertEquals(4, count)
    }

    @Test fun aNoAccessAnswerIsUnavailableAndResetForgets() = runBlocking {
        val store = MinistryStore<KidsMemberBody>({ CalendarRead.NoAccess }, { it.today })
        store.reload()
        assertEquals(MinistryPhase.Unavailable, store.state.value.phase)
        store.reset()
        assertEquals(MinistryPhase.Loading, store.state.value.phase)
    }

    /** A program mixes parts and free lines in any order (ADR-0104), so both list their people the same way. */
    @Test fun everyoneOnAStep() {
        val anel = JovenesPerson("Anel")
        val caro = JovenesPerson("Caro", mine = true)
        fun step(part: String?, name: String?, people: List<JovenesPerson>) = JovenesStep(key = "k", label = "L", name = name, part = part, people = people)
        assertEquals(listOf(anel), step(null, "Anel", emptyList()).everyone)
        assertEquals(listOf(anel, caro), step(null, "Anel", listOf(anel, caro)).everyone)
        assertEquals(emptyList<JovenesPerson>(), step(null, null, emptyList()).everyone)
        assertEquals(listOf(anel), step("oracion", "Anel", listOf(anel)).everyone)
        assertEquals(emptyList<JovenesPerson>(), step("oracion", null, emptyList()).everyone)
    }
}
