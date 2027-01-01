package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId

// The iPhone's NoticesTests.swift, case for case where Android has the same piece, so the bell, the list and the
// marks behave the same on both phones.

private const val NOW_ISO = "2026-12-13T18:00:00Z"
private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

private fun notice(id: String, at: String, unread: Boolean = true, ministry: AppMinistry? = AppMinistry.Worship) =
    MemberNotice(id, ministry, "setlist", "Aviso $id", "", "/?service=role-1", at, unread)

class NoticesWireTest {
    private val contract: JsonObject by lazy {
        BackstageJson.parseToJsonElement(File("../../contract/notices-bodies.json").readText()).jsonObject
    }

    private fun answer(name: String) = contract["answers"]!!.jsonObject[name]!!.jsonObject["body"]!!

    @Test fun decodesTheContractsList() {
        val list = NoticesList.from(answer("list"))!!
        assertEquals(3, list.items.size)
        val first = list.items.first()
        assertEquals(AppMinistry.Worship, first.ministry)
        assertEquals("Setlist de la semana", first.title)
        assertEquals("/?service=role-1", first.path)
        assertTrue(first.unread)
        assertFalse(list.items[1].unread)
        assertEquals(1, list.unread.total)
        assertEquals(NoticeUnread(mapOf(AppMinistry.Worship to 1)), list.unread)
        assertEquals(0, NoticesList.from(answer("listEmpty"))!!.items.size)
        assertEquals(1, NoticeUnread.from(answer("count").jsonObject["unread"]).total)
        assertEquals(0, NoticeUnread.from(answer("read").jsonObject["unread"]).total)
    }

    @Test fun aBadRowNeverLosesTheList() {
        val json = """
        { "items": [ { "id": "a", "title": "Uno", "createdAt": "2026-12-13T17:00:00.000Z", "ministry": "nuevo", "extra": 1 },
                     { "id": "b", "createdAt": "2026-12-13T17:00:00.000Z" },
                     { "id": 3, "title": "x", "createdAt": "2026-12-13T17:00:00.000Z" } ],
          "unread": { "worship": "dos", "kids": 2 } }
        """
        val list = NoticesList.from(BackstageJson.parseToJsonElement(json))!!
        assertEquals(listOf("a"), list.items.map { it.id })
        assertNull(list.items[0].ministry)
        assertEquals("", list.items[0].body)
        assertFalse(list.items[0].unread)
        assertEquals(NoticeUnread(mapOf(AppMinistry.Kids to 2)), list.unread)
        assertNull(NoticesList.from(BackstageJson.parseToJsonElement("""{"error":"x"}""")))
    }

    @Test fun theMarkBodies() {
        assertEquals("""{"ids":["a","b"]}""", NoticesReadBody.Ids(listOf("a", "b")).encoded().decodeToString())
        assertEquals(50, BackstageJson.parseToJsonElement(NoticesReadBody.Ids((1..80).map { "$it" }).encoded().decodeToString())
            .jsonObject["ids"].let { (it as kotlinx.serialization.json.JsonArray).size })
        assertEquals(
            """{"all":true,"through":"2026-12-13T17:00:00.000Z"}""",
            NoticesReadBody.All("2026-12-13T17:00:00.000Z").encoded().decodeToString(),
        )
    }

    @Test fun theClock() {
        val clock = NoticesClock(now = { Instant.parse(NOW_ISO) }, zone = { CDMX })
        assertEquals("Ahora", clock.label("2026-12-13T17:59:30Z"))
        // A server clock a little ahead still reads «Ahora».
        assertEquals("Ahora", clock.label("2026-12-13T18:00:20Z"))
        assertEquals("Hace 12 min", clock.label("2026-12-13T17:48:00.000Z"))
        assertEquals("Hace 2 h", clock.label("2026-12-13T15:30:00Z"))
        assertEquals("Hace 5 h", clock.label("2026-12-13T12:01:00Z"))
        // Six hours and more: by calendar day in the phone's zone (12:00 in CDMX is 06:00 there).
        assertEquals("Hoy 6:00", clock.label("2026-12-13T12:00:00Z"))
        assertEquals("Ayer", clock.label("2026-12-12T15:30:00Z"))
        assertEquals("Hace 3 días", clock.label("2026-12-10T15:30:00Z"))
        assertEquals("12 nov 2026", clock.label("2026-11-12T18:00:00Z"))
        assertEquals("", clock.label("no es fecha"))
        // Under the day's header, the hour alone.
        assertEquals("Hace 2 h", clock.time("2026-12-13T15:30:00Z"))
        assertEquals("6:00", clock.time("2026-12-13T12:00:00Z"))
        assertEquals("9:30", clock.time("2026-12-12T15:30:00Z"))
        assertEquals("", clock.time("no es fecha"))
    }

    private fun aviso(createdAt: String, kind: String = "", title: String = "", body: String = "") =
        MemberNotice(createdAt, AppMinistry.Worship, kind, title, body, null, createdAt, false)

    @Test fun theListGoesByCalendarDayInItsOwnOrder() {
        val clock = NoticesClock(now = { Instant.parse(NOW_ISO) }, zone = { CDMX })
        val days = clock.days(
            listOf(
                aviso("2026-12-13T18:00:20Z"),
                aviso("2026-12-13T06:30:00Z"),
                aviso("2026-12-13T05:30:00Z"), // 23:30 of the 12th in Mexico City
                aviso("2026-11-12T18:00:00Z"),
                                aviso("no es fecha"),
            ),
        )
        assertEquals(listOf("Hoy", "Ayer", "Jueves 12 de noviembre", "Sin fecha"), days.map { it.title })
        assertEquals(2, days.first().items.size)
    }

    @Test fun badNewsNeverLooksGood() {
        fun look(kind: String, title: String, body: String = "") = NoticeLook.of(aviso("x", kind, title, body))
        assertEquals(NoticeLook(NoticeGlyph.Proposal, NoticeTone.Good), look("proposals", "Propuesta aprobada"))
        assertEquals(NoticeLook(NoticeGlyph.Proposal, NoticeTone.Attention), look("proposals", "Cambios solicitados"))
        assertEquals(NoticeLook(NoticeGlyph.Person, NoticeTone.Attention), look("assignments", "Cambió tu participación", "Ya no estás en el servicio del domingo 9 ago."))
        assertEquals(NoticeLook(NoticeGlyph.Kids, NoticeTone.Attention), look("kidsAssigned", "Ya no te toca en Kids"))
        assertEquals(NoticeLook(NoticeGlyph.Kids, NoticeTone.Plain), look("kidsAssigned", "Te toca en Kids"))
        assertEquals(NoticeLook(NoticeGlyph.Clock, NoticeTone.Plain), look("reminders", "Recordatorio de servicio"))
        assertEquals("a kind this build does not know", NoticeLook(NoticeGlyph.Bell, NoticeTone.Plain), look("nuevo", "Algo"))
    }

    @Test fun thePartOfTheServiceItIsAbout() {
        assertEquals(ServicePart.Setlist, ServicePart.of("setlist", null))
        assertEquals(ServicePart.Setlist, ServicePart.of("setlist", "Un título nuevo"))
        assertEquals(ServicePart.Head, ServicePart.of("assignments", "Cambió tu servicio"))
        assertEquals(ServicePart.Messages, ServicePart.of("assignments", "Mensaje para el equipo"))
        assertEquals(ServicePart.Review, ServicePart.of("proposals", "Propuesta reabierta"))
        assertNull(ServicePart.of("proposals", "Propuesta aprobada"))
        assertNull("one kind, several parts: it does not say which", ServicePart.of("assignments", null))
        assertNull(ServicePart.of(null, null))
    }

    @Test fun theBadgeAndWhatTalkBackSays() {
        assertNull(NoticesCopy.badge(0))
        assertEquals("1", NoticesCopy.badge(1))
        assertEquals("9", NoticesCopy.badge(9))
        assertEquals("9+", NoticesCopy.badge(10))
        assertEquals("Ninguno sin leer", NoticesCopy.bellValue(0))
        assertEquals("1 sin leer", NoticesCopy.bellValue(1))
        assertEquals("4 sin leer", NoticesCopy.bellValue(4))
        val n = notice("a", NOW_ISO).copy(body = "Coro, domingo")
        assertEquals("Sin leer. Alabanza. Aviso a. Coro, domingo. Hace 2 h", NoticesCopy.spoken(n, "Hace 2 h"))
        assertEquals("Aviso a", NoticesCopy.spoken(n.copy(unread = false, ministry = null, body = ""), ""))
    }

    @Test fun theRoutes() {
        assertEquals(NoticeRoute.Service("role-1"), NoticeRoute.from("/?service=role-1"))
        assertEquals(NoticeRoute.Proposal("r9"), NoticeRoute.from("/me/propose/r9"))
        assertEquals(NoticeRoute.AdminAvailability, NoticeRoute.from("/admin?panel=disponibilidad"))
        assertEquals(NoticeRoute.Home, NoticeRoute.from(null))
        assertEquals(NoticeRoute.Home, NoticeRoute.from("/?service="))
        assertEquals(NoticeRoute.Home, NoticeRoute.from("/biblioteca"))
        val listed = listOf(AppService(id = "role-1", kind = ServiceKind.Sunday, date = "2026-12-14", title = "Domingo"))
        assertEquals("role-1", NoticeRoute.from("/?service=role-1").serviceId(listed))
        assertEquals("role-1", NoticeRoute.from("/me/propose/role-1").serviceId(listed))
        assertNull(NoticeRoute.from("/?service=gone").serviceId(listed))
        assertNull(NoticeRoute.Admin.serviceId(listed))
    }

    /** A tap on a song of the home screen's «Setlist»: its row while it is still that song, wherever it went, or its service. */
    @Test fun aSongOfAService() {
        fun listed(vararg slugs: String) = listOf(
            AppService(id = "role-1", kind = ServiceKind.Sunday, date = "2026-12-14", title = "Domingo", songs = slugs.map { AppSong(slug = it, title = it, key = "G", songKey = "A") }),
        )
        val route = NoticeRoute.from("/?service=role-1&song=cerca&place=2")
        assertEquals(NoticeRoute.Song("role-1", "cerca", 2), route)
        assertEquals(AppMinistry.Worship, route.ministry)
        assertEquals("role-1", route.serviceId(listed("cerca")))
        assertEquals(2, route.song(listed("cerca", "lejos", "cerca"))?.setIndex)
        assertEquals("moved", 1, route.song(listed("lejos", "cerca"))?.setIndex)
        assertEquals(listOf("G", 2), route.song(listed("cerca", "lejos"))?.let { listOf(it.serviceKey, it.set.size) })
        assertNull("gone", route.song(listed("lejos")))
        assertNull("its service is gone", route.song(emptyList()))
        assertNull(NoticeRoute.Service("role-1").song(listed("cerca")))
        assertEquals(NoticeRoute.Song("role-1", "cerca", null), NoticeRoute.from("/?service=role-1&song=cerca&place=x"))
        assertEquals(NoticeRoute.Service("role-1"), NoticeRoute.from("/?service=role-1&song=&place=2"))
        assertEquals(NoticeRoute.Home, NoticeRoute.from("/?song=cerca"))
    }

    /** A-M5: the push to «Disponibilidad» (the iPhone's `PushRoute.adminAvailability`); any other panel is the Admin tab. */
    @Test fun theAvailabilityPanelRoute() {
        assertEquals(NoticeRoute.AdminAvailability, NoticeRoute.from("/admin?panel=disponibilidad"))
        assertEquals(NoticeRoute.Admin, NoticeRoute.from("/admin"))
        assertEquals(NoticeRoute.Admin, NoticeRoute.from("/admin?panel=reglas"))
        assertEquals(NoticeRoute.Admin, NoticeRoute.from("/admin?panel="))
        assertEquals(NoticeRoute.Home, NoticeRoute.from("/admin/x?panel=disponibilidad"))
        assertEquals(AppMinistry.Worship, NoticeRoute.AdminAvailability.ministry)
        val listed = listOf(AppService(id = "role-1", kind = ServiceKind.Sunday, date = "2026-12-14", title = "Domingo"))
        assertNull(NoticeRoute.AdminAvailability.serviceId(listed))
        assertNull(NoticeRoute.AdminAvailability.proposalService(listed))
    }
}

class NoticesStoreTest {
    private class Rig {
        val lists = ArrayDeque<CompletableDeferred<NoticesListOutcome>>()
        val counts = ArrayDeque<CompletableDeferred<NoticeUnread?>>()
        val reads = ArrayDeque<CompletableDeferred<NoticeUnread?>>()
        val bodies = mutableListOf<NoticesReadBody>()
        val later = mutableListOf<suspend () -> Unit>()
        val store = NoticesStore(
            NoticesStore.Calls(
                list = { CompletableDeferred<NoticesListOutcome>().also { lists.addLast(it) }.await() },
                count = { CompletableDeferred<NoticeUnread?>().also { counts.addLast(it) }.await() },
                read = { body -> bodies.add(body); CompletableDeferred<NoticeUnread?>().also { reads.addLast(it) }.await() },
                after = { _, work -> later.add(work) },
            ),
        )
        val s get() = store.state.value
    }

    private fun worship(n: Int) = NoticeUnread(mapOf(AppMinistry.Worship to n))

    private val three = NoticesList(
        listOf(
            notice("a", "2026-12-13T17:00:00.000Z"),
            notice("b", "2026-12-12T17:00:00.000Z"),
            notice("c", "2026-12-11T17:00:00.000Z", unread = false),
        ),
        worship(2),
    )

    /** Runs [block] on this thread's loop, stepping until it waits on a call. */
    private fun kotlinx.coroutines.CoroutineScope.start(block: suspend () -> Unit) =
        launch(start = CoroutineStart.UNDISPATCHED) { block() }

    private suspend fun Rig.loaded(list: NoticesList = three) = kotlinx.coroutines.coroutineScope {
        val job = launch(start = CoroutineStart.UNDISPATCHED) { store.load() }
        lists.removeFirst().complete(NoticesListOutcome.Loaded(list))
        job.join()
    }

    @Test fun aListLoadsAndAFailureKeepsIt() = runBlocking {
        val r = Rig()
        assertFalse(r.s.loaded)
        r.loaded()
        assertTrue(r.s.loaded)
        assertEquals(2, r.s.totalUnread)
        val job = start { r.store.load() }
        assertTrue(r.s.loading)
        r.lists.removeFirst().complete(NoticesListOutcome.Failed)
        job.join()
        assertEquals(3, r.s.items.size)
        assertEquals(NoticesCopy.LOAD_FAILED, r.s.line)
        assertFalse(r.s.loading)
    }

    @Test fun aMarkIsAtOnceAndComesBackIfItDoesNotLand() = runBlocking {
        val r = Rig()
        r.loaded()
        val job = start { r.store.markRead("a") }
        assertFalse(r.s.items.first { it.id == "a" }.unread)
        assertEquals(1, r.s.totalUnread)
        assertEquals(NoticesReadBody.Ids(listOf("a")), r.bodies.single())
        r.reads.removeFirst().complete(null)
        job.join()
        assertTrue(r.s.items.first { it.id == "a" }.unread)
        assertEquals(2, r.s.totalUnread)
        assertEquals(NoticesCopy.MARK_FAILED, r.s.markLine)
    }

    @Test fun aLandedMarkTakesTheDoorsCounts() = runBlocking {
        val r = Rig()
        r.loaded()
        val job = start { r.store.markRead("a") }
        r.reads.removeFirst().complete(worship(4))
        job.join()
        assertEquals(4, r.s.totalUnread)
        assertNull(r.s.markLine)
        // A row already read sends nothing.
        r.store.markRead("c")
        r.store.markRead("a")
        assertEquals(1, r.bodies.size)
    }

    @Test fun aCountThatStartedBeforeAMarkCannotUndoIt() = runBlocking {
        val r = Rig()
        r.loaded()
        val count = start { r.store.refreshCount() }
        val mark = start { r.store.markRead("a") }
        // The old count (read before the mark) lands: dropped.
        r.counts.removeFirst().complete(worship(2))
        count.join()
        assertEquals(1, r.s.totalUnread)
        r.reads.removeFirst().complete(worship(1))
        mark.join()
        assertEquals(1, r.s.totalUnread)
    }

    @Test fun aListReadDuringAMarkKeepsTheRowRead() = runBlocking {
        val r = Rig()
        r.loaded()
        val mark = start { r.store.markRead("a") }
        val list = start { r.store.load() }
        r.lists.removeFirst().complete(NoticesListOutcome.Loaded(three))
        list.join()
        assertFalse(r.s.items.first { it.id == "a" }.unread)
        // Its counts are dropped too: the mark's answer brings the new ones.
        assertEquals(1, r.s.totalUnread)
        r.reads.removeFirst().complete(worship(1))
        mark.join()
    }

    @Test fun markAllGoesThroughTheNewestShown() = runBlocking {
        val r = Rig()
        r.loaded()
        val job = start { r.store.markAllRead() }
        assertTrue(r.s.markingAll)
        assertFalse(r.s.hasUnreadShown)
        assertEquals(0, r.s.totalUnread)
        assertEquals(NoticesReadBody.All("2026-12-13T17:00:00.000Z"), r.bodies.single())
        // A list read meanwhile: the rows up to «through» stay read; one newer stays as the door says.
        val newer = NoticesList(listOf(notice("z", "2026-12-13T17:30:00.000Z")) + three.items, worship(3))
        val list = start { r.store.load() }
        r.lists.removeFirst().complete(NoticesListOutcome.Loaded(newer))
        list.join()
        assertEquals(listOf("z"), r.s.items.filter { it.unread }.map { it.id })
        r.reads.removeFirst().complete(worship(1))
        job.join()
        assertFalse(r.s.markingAll)
        assertEquals(1, r.s.totalUnread)
    }

    @Test fun aFailedMarkAllPutsBackOnlyWhatItChanged() = runBlocking {
        val r = Rig()
        r.loaded()
        val all = start { r.store.markAllRead() }
        r.reads.removeFirst().complete(null)
        all.join()
        assertEquals(listOf("a", "b"), r.s.items.filter { it.unread }.map { it.id })
        assertEquals(2, r.s.totalUnread)
        assertEquals(NoticesCopy.MARK_FAILED, r.s.markLine)
    }

    @Test fun nothingToMarkSendsNothing() = runBlocking {
        val r = Rig()
        r.store.markAllRead()
        assertTrue(r.bodies.isEmpty())
    }

    @Test fun signingOutDropsLateAnswers() = runBlocking {
        val r = Rig()
        r.loaded()
        val count = start { r.store.refreshCount() }
        val list = start { r.store.load() }
        r.store.reset()
        r.counts.removeFirst().complete(worship(7))
        r.lists.removeFirst().complete(NoticesListOutcome.Loaded(three))
        count.join()
        list.join()
        assertEquals(NoticesState(), r.s)
    }

    @Test fun aPushAsksNowAndAgainLater() = runBlocking {
        val r = Rig()
        val now = start { r.store.pushArrived() }
        r.counts.removeFirst().complete(worship(1))
        now.join()
        assertEquals(1, r.s.totalUnread)
        assertEquals(1, r.later.size)
        val again = start { r.later.single()() }
        r.counts.removeFirst().complete(worship(2))
        again.join()
        assertEquals(2, r.s.totalUnread)
        // After «Cerrar sesión», the later ask belongs to nobody.
        r.store.reset()
        r.later.clear()
        val next = start { r.store.pushArrived() }
        r.counts.removeFirst().complete(worship(1))
        next.join()
        r.store.reset()
        start { r.later.single()() }
        yield()
        assertTrue(r.counts.isEmpty())
        assertEquals(0, r.s.totalUnread)
    }
}

class NoticesDoorTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun readsTheListAndTheCount() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(
            "/api/app/v1/me/notices",
            ScriptedTransport.Reply(200, """{"items":[{"id":"a","title":"T","createdAt":"2026-12-13T17:00:00.000Z","unread":true,"ministry":"kids"}],"unread":{"kids":1}}"""),
        )
        transport.enqueue("/api/app/v1/me/notices/count", ScriptedTransport.Reply(200, """{"unread":{"worship":3}}"""))
        val list = api(transport).notices()
        assertEquals(AppMinistry.Kids, list.items.single().ministry)
        assertEquals(3, api(transport).noticesCount().total)
    }

    @Test fun aMarkAnswersTheCountsOrNothing() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/notices/read", ScriptedTransport.Reply(200, """{"unread":{"worship":0,"kids":1}}"""))
        transport.enqueue("/api/app/v1/me/notices/read", ScriptedTransport.Reply(400, """{"error":"Solicitud no válida."}"""))
        transport.enqueue("/api/app/v1/me/notices/read", ScriptedTransport.Reply(503, """{}"""))
        val door = api(transport)
        assertEquals(NoticeUnread(mapOf(AppMinistry.Kids to 1)), door.markNoticesRead(NoticesReadBody.Ids(listOf("a"))))
        assertNull(door.markNoticesRead(NoticesReadBody.Ids(listOf("a"))))
        assertNull(door.markNoticesRead(NoticesReadBody.Ids(listOf("a"))))
        // No network at all: nothing landed that the phone knows of.
        assertNull(door.markNoticesRead(NoticesReadBody.Ids(listOf("a"))))
        val sent = transport.requests("/api/app/v1/me/notices/read").first()
        assertEquals("POST", sent.method)
        assertEquals("""{"ids":["a"]}""", sent.bodyText)
    }
}

/** The tablet's aviso read whole: its button says where it leads, as on the iPad. */
class NoticeOpenWordsTest {
    @Test fun theButtonSaysWhereItLeads() {
        assertEquals("Abrir el servicio", NoticesCopy.open("/?service=role-1"))
        assertEquals("Abrir la propuesta", NoticesCopy.open("/me/propose/role-1"))
        assertEquals("Abrir la reunión", NoticesCopy.open("/jovenes/reunion/tok"))
        assertEquals("Abrir en Admin", NoticesCopy.open("/admin"))
        assertEquals("Abrir en Admin", NoticesCopy.open("/admin?panel=disponibilidad"))
        assertEquals("Abrir", NoticesCopy.open("/jovenes"))
        assertEquals("Abrir", NoticesCopy.open("/kids"))
        assertEquals("Abrir", NoticesCopy.open(null))
        assertEquals("Abrir", NoticesCopy.open("/algo"))
    }
}
