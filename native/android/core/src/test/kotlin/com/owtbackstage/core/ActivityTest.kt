package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

// N-A1 («Actividad»), as the iPhone's ActivityTests: the golden the server suite builds
// (native/contract/activity-bodies.json), D5's status, counts and filters by CALENDAR day on the device's clock, MA1's
// detail, MA2's avisos and the words; plus the controller and the door.

private val activityBodies: JsonObject by lazy { contract("activity-bodies.json") }

private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

/** Noon in Mexico City on 2026-12-10. */
private val noonClock = ActivityClock(Instant.parse("2026-12-10T18:00:00Z"), CDMX)

private fun goldenActivity(): ActivityRead =
    (ActivityLoad.from(200, activityBodies["answer"].toString().encodeToByteArray()) as ActivityLoad.Loaded).read

private fun activityPerson(lastActive: String?, loginCount: Int = 0, lastSeen: String? = null, lastAppUse: String? = null) =
    ActivityPerson(key = java.util.UUID.randomUUID().toString(), name = "P", lastSeen = lastSeen, lastAppUse = lastAppUse, lastActive = lastActive, loginCount = loginCount)

class ActivityWireTest {
    @Test fun goldenDecodes() {
        val read = goldenActivity()
        assertEquals(listOf("Beto Soto", "Anita", "Carla", "Dani"), read.people.map { it.name })
        val anita = read.people[1]
        assertEquals("Anel Ruiz", anita.fullName)
        assertEquals(2, anita.loginCount)
        assertEquals(listOf("google", "credentials"), anita.events.map { it.via })
        assertNotNull(anita.photoUrl)
        assertEquals(read.people[0].lastActive, read.people[0].lastAppUse)
    }

    @Test fun goldenDecodesTheDetailedFields() {
        val people = goldenActivity().people
        val anita = people[1]
        assertEquals(2, anita.webDays30)
        assertEquals(1, anita.appDays30)
        assertEquals(2, anita.activeDays30)
        assertEquals("2026-12-13T08:00:00.000Z", anita.countingSince)
        assertEquals("2026-12-13T08:30:00.000Z", anita.availabilityChangedAt)
        val history = anita.history!!
        assertEquals(listOf("availability", "service", "notice", "message", "proposal", "notice", "login", "login"), history.map { it.kind })
        assertEquals("Abrió el servicio: Domingo 20 dic", history[1].text)
        assertEquals("bf8a09a3694fd603", history[1].id)
        assertEquals(history.size, history.map { it.id }.toSet().size)
        assertTrue(anita.hasDays)
        // No record: the counts are zero, the dates null, the history empty (never absent).
        val beto = people[0]
        assertEquals(0, beto.activeDays30)
        assertNull(beto.countingSince)
        assertNull(beto.availabilityChangedAt)
        assertEquals(emptyList<ActivityHistoryItem>(), beto.history)
        assertEquals("Entró con Google (app anterior)", people[2].history?.first()?.text)
    }

    @Test fun goldenDecodesTheAvisos() {
        val people = goldenActivity().people
        val anita = people[1]
        val n = (anita.noticesState as ActivityNoticesState.Shown).notices
        assertEquals(3, n.total)
        assertEquals(2, n.read)
        assertEquals("2 de 3 leídos (últimos 60 días)", ActivityCopy.noticeCount(2, 3))
        assertEquals("Asignaciones 1 de 1 · Setlist 1 de 1 · Recordatorios 0 de 1", ActivityCopy.noticeKinds(n.byKind.orEmpty()))
        val items = n.items!!
        assertEquals(listOf("tap", null, "mark"), items.map { it.readBy })
        assertEquals("Llegó el 13 dic, 01:00", ActivityCopy.noticeArrived(items[0]))
        assertEquals("Leído el 13 dic, 01:10", ActivityCopy.noticeRead(items[0]))
        assertEquals("Sin leer", ActivityCopy.noticeRead(items[1]))
        assertEquals("Marcado como leído el 11 dic, 06:00", ActivityCopy.noticeRead(items[2]))
        assertFalse(items.any { it.id.startsWith("memberNotice") })
        // Beto has no app on this origin, Carla's avisos could not be read, Dani is not in Alabanza.
        assertEquals(ActivityNoticesState.NoApp, people[0].noticesState)
        assertEquals(ActivityNoticesState.Failed, people[2].noticesState)
        assertEquals(true, people[2].historyMissesNotices)
        assertEquals(ActivityNoticesState.Hidden, people[3].noticesState)
    }

    @Test fun avisoReadWithoutATime() {
        val item = ActivityNoticeItem(id = "h", kind = "proposals", title = "T", body = "", createdAt = "2026-12-14T15:30:00.000Z", read = true)
        assertEquals("Leído (sin hora)", ActivityCopy.noticeRead(item))
        assertEquals("Propuestas", ActivityCopy.noticeKind(item.kind))
        assertEquals("0 de 1 leído (últimos 60 días)", ActivityCopy.noticeCount(0, 1))
    }

    @Test fun anOlderServerBodyStillDecodes() {
        val body = """{"people":[{"key":"k","name":"N","fullName":null,"photoUrl":null,"lastSeen":null,"lastLogin":null,"lastAppUse":null,"lastActive":null,"loginCount":0,"events":[]}]}"""
        val only = (ActivityLoad.from(200, body.encodeToByteArray()) as ActivityLoad.Loaded).read.people.single()
        assertNull(only.activeDays30)
        assertNull(only.history)
        assertEquals(ActivityNoticesState.Hidden, only.noticesState)
        assertFalse(only.hasDays)
        assertNull(ActivityCopy.availability(only, noonClock))
    }

    @Test fun detailedWords() {
        val people = goldenActivity().people
        assertEquals("Días activos (últimos 30): 12 · Web 9 · iPhone 5", ActivityCopy.days(12, 9, 5))
        assertEquals("Días activos: sin registro todavía", ActivityCopy.DAYS_NOT_YET)
        // Counting started on Dec 13 (CDMX), inside the window of a clock on Dec 15: «desde el 13 dic».
        val later = ActivityClock(Instant.parse("2026-12-15T18:00:00Z"), CDMX)
        val anita = people[1]
        assertTrue(later.countingIsRecent(anita))
        val since = later.day(anita.countingSince)!!
        assertTrue(since, since.startsWith("13 "))
        assertFalse(since, since.contains("."))
        assertEquals("13 dic", since)
        assertEquals("desde el 13 dic", ActivityCopy.countingSince("13 dic"))
        assertTrue(ActivityCopy.availability(anita, later)!!.startsWith("Disponibilidad actualizada: "))
        // A record and no change: «Sin cambios desde el 13 dic».
        assertEquals("Sin cambios desde el $since", ActivityCopy.availability(anita.copy(availabilityChangedAt = null), later))
        // Neither: nothing.
        assertNull(ActivityCopy.availability(people[0], later))
        assertFalse(later.countingIsRecent(people[0]))
        // Forty days later the counts are a whole window's: no «desde».
        assertFalse(ActivityClock(Instant.parse("2027-01-25T18:00:00Z"), CDMX).countingIsRecent(anita))
    }

    @Test fun errorsAndUnreadableAnswersAreTheirOwnStates() {
        val errors = activityBodies["errors"] as JsonObject
        assertEquals(ActivityLoad.Forbidden, ActivityLoad.from(403, errors["forbidden"].toString().encodeToByteArray()))
        assertEquals(ActivityLoad.Failed, ActivityLoad.from(503, errors["unavailable"].toString().encodeToByteArray()))
        assertEquals(ActivityLoad.Failed, ActivityLoad.from(200, """{"nope":1}""".encodeToByteArray()))
        assertEquals(ActivityLoad.Failed, ActivityLoad.from(500, ByteArray(0)))
    }
}

class ActivityRulesTest {
    @Test fun goldenStatusesCountsAndFilters() {
        val people = goldenActivity().people
        assertEquals(listOf(ActivityStatus.Active, ActivityStatus.Active, ActivityStatus.Inactive, ActivityStatus.Never), people.map { noonClock.status(it) })
        val summary = ActivitySummary.of(people, noonClock)
        assertEquals(4, summary.total)
        assertEquals(2, summary.week)
        assertEquals(2, summary.month)
        assertEquals(1, summary.never)
        assertEquals(2, summary.inactive)
        assertEquals(listOf("Beto Soto", "Anita"), ActivitySummary.filter(people, ActivityScope.Active, noonClock).map { it.name })
        // «Inactivos» counts the never-seen too, as the web.
        assertEquals(listOf("Carla", "Dani"), ActivitySummary.filter(people, ActivityScope.Inactive, noonClock).map { it.name })
        assertEquals(4, ActivitySummary.filter(people, ActivityScope.All, noonClock).size)
        assertEquals(listOf(4, 2, 2), ActivityScope.entries.map(summary::count))
    }

    @Test fun elevenPmYesterdayIsAyerNotHoy() {
        // 15:00 today in Mexico City; 23:00 yesterday is 16 hours ago, but another calendar day.
        val afternoon = ActivityClock(Instant.parse("2026-12-10T21:00:00Z"), CDMX)
        assertEquals(1, afternoon.daysAgo("2026-12-10T05:00:00.000Z"))
        assertEquals("Ayer", afternoon.short("2026-12-10T05:00:00.000Z"))
        assertTrue(afternoon.short("2026-12-10T15:05:00.000Z").startsWith("Hoy 9:05"))
    }

    @Test fun sevenDaysIsActiveEightIsRecentThirtyOneIsInactive() {
        // Dec 3, 23:59 in Mexico City is seven calendar days before Dec 10.
        assertEquals(ActivityStatus.Active, noonClock.status(activityPerson("2026-12-04T05:59:00.000Z")))
        assertEquals(ActivityStatus.Recent, noonClock.status(activityPerson("2026-12-03T05:59:00.000Z")))
        assertEquals(ActivityStatus.Recent, noonClock.status(activityPerson("2026-11-10T18:00:00.000Z")))
        assertEquals(ActivityStatus.Inactive, noonClock.status(activityPerson("2026-11-09T18:00:00.000Z")))
        assertEquals(ActivityStatus.Never, noonClock.status(activityPerson(null)))
        // An unreadable instant reads as no activity, never as a crash.
        assertEquals(ActivityStatus.Never, noonClock.status(activityPerson("ayer")))
    }

    @Test fun shortLabels() {
        assertEquals("Hace 3 días", noonClock.short("2026-12-07T18:00:00.000Z"))
        val old = noonClock.short("2026-11-12T18:00:00.000Z")
        assertTrue(old, old.startsWith("12 "))
        assertTrue(old, old.endsWith(" 2026"))
        assertFalse(old, old.contains("."))
        assertEquals("—", noonClock.long(null))
        assertTrue(noonClock.long("2026-12-09T15:20:00.000Z").endsWith("2026, 09:20"))
        assertEquals("ayer", noonClock.short("ayer"))
    }

    @Test fun detailOpensOnlyWithSomethingToShow() {
        val people = goldenActivity().people
        // App use alone still opens the row (D5b).
        assertEquals(listOf(true, true, true, false), people.map { it.hasDetail })
        assertTrue(activityPerson(null, lastSeen = "2026-12-01T00:00:00Z").hasDetail)
    }

    @Test fun words() {
        val summary = ActivitySummary.of(goldenActivity().people, noonClock)
        assertEquals("2 activos esta semana · 2 este mes · 1 sin entrar", ActivityCopy.lede(summary))
        assertTrue(ActivityCopy.of(4).startsWith("De 4 personas con acceso."))
        assertTrue(ActivityCopy.of(1).startsWith("De 1 persona con acceso."))
        assertEquals("1 acceso", ActivityCopy.accesses(1))
        assertEquals("42 accesos", ActivityCopy.accesses(42))
        assertEquals("Google", ActivityCopy.via("google"))
        assertEquals("Email", ActivityCopy.via("credentials"))
        assertEquals("Microsoft", ActivityCopy.via("azure"))
        assertEquals("Google (app anterior)", ActivityCopy.via("google-native"))
        assertEquals("otro", ActivityCopy.via("otro"))
        assertEquals("Ver los 12", ActivityCopy.showAll(12, 12))
        assertEquals("Ver los últimos 20", ActivityCopy.showAll(20, 85))
        assertEquals("Historial de accesos · 85", ActivityCopy.history(85))
        assertEquals(listOf("Todos", "Activos", "Inactivos"), ActivityScope.entries.map(ActivityCopy::scope))
        assertEquals("Sin actividad", ActivityCopy.status(ActivityStatus.Never))
    }
}

class ActivityControllerTest {
    @Test fun aFailedRefreshKeepsTheListAndTheDetailListsGrow() = runBlocking {
        var answer: ActivityLoad = ActivityLoad.Failed
        val controller = ActivityController(ActivityController.Calls { answer }) { noonClock }
        assertFalse(controller.reload())
        assertEquals(ActivityLoad.Failed, controller.state.value.load)
        answer = ActivityLoad.Loaded(goldenActivity())
        controller.refresh()
        assertEquals(1, controller.state.value.refreshes)
        assertEquals(noonClock, controller.state.value.clock)
        answer = ActivityLoad.Failed
        assertFalse(controller.reload())
        assertEquals(ActivityCopy.FAILED, controller.state.value.banner)
        assertNotNull(controller.state.value.read)

        controller.setScope(ActivityScope.Inactive)
        assertEquals(listOf("Carla", "Dani"), controller.state.value.shown.map { it.name })
        val people = goldenActivity().people
        controller.open(people[3]) // nothing to show: stays shut
        assertNull(controller.state.value.detail)
        controller.open(people[1])
        val anita = controller.state.value.opened!!
        assertEquals(ActivityCopy.MOVES_PREVIEW, controller.state.value.moves(anita).size)
        controller.showAllMoves()
        assertEquals(anita.history!!.size, controller.state.value.moves(anita).size)
        assertEquals(2, controller.state.value.events(anita).size)
        controller.close()
        assertNull(controller.state.value.opened)
    }

    @Test fun theDoorReadsAndALostAnswerIsFailed() = runBlocking {
        val noon = 1_797_530_400_000L
        val transport = ScriptedTransport()
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val api = ApiClient(config, SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon }), transport)
        transport.enqueue("/api/app/v1/admin/activity", ScriptedTransport.Reply(200, activityBodies["answer"].toString()))
        transport.enqueue("/api/app/v1/admin/activity", ScriptedTransport.Reply(403, """{"error":"forbidden"}"""))
        assertTrue(api.activity() is ActivityLoad.Loaded)
        assertEquals(ActivityLoad.Forbidden, api.activity())
        assertEquals(ActivityLoad.Failed, api.activity())
    }
}
