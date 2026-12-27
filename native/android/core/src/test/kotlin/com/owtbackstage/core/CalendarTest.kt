package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 2026-12-17 18:00 UTC: noon in Mexico City.
private const val NOON = 1_797_530_400_000L

private fun service(id: String, date: String, kind: ServiceKind = ServiceKind.Sunday, time: String? = null, seated: Boolean = false) =
    AppService(id = id, kind = kind, date = date, time = time, title = id, seated = seated)

class CalendarTest {
    @Test fun monthsAddAcrossYears() {
        assertEquals("2027-01", CalendarMath.addMonths("2026-12", 1))
        assertEquals("2026-11", CalendarMath.addMonths("2027-01", -2))
        assertEquals(listOf("2026-12", "2027-01", "2027-02"), CalendarMath.months("2026-12"))
        assertTrue(CalendarMath.isValid("2026-12"))
        assertFalse(CalendarMath.isValid("2101-01"))
        assertFalse(CalendarMath.isValid("2026-13"))
        assertFalse(CalendarMath.isValid("2026-1"))
    }

    @Test fun aDayReadsAlabanzaThenKidsThenJovenesByTime() {
        val window = CalendarWindow(
            month = "2026-12",
            today = "2026-12-17",
            services = listOf(service("noche", "2026-12-20", ServiceKind.Special, "19:00"), service("dom", "2026-12-20", time = "11:00")),
            kids = listOf(KidsMemberSunday("2026-12-20", mine = listOf("RG Medianos"))),
            jovenes = listOf(
                JovenesMeeting(token = "t1", date = "2026-12-20", time = "17:00", heading = "Reunión", published = true),
                JovenesMeeting(token = "t2", date = "2026-12-19", heading = "Borrador", published = false),
            ),
        )
        assertEquals(listOf("s-dom", "s-noche", "k-2026-12-20", "j-t1"), window.entries(CalendarMinistry.All).map { it.id })
        assertEquals(listOf("k-2026-12-20"), window.entries(CalendarMinistry.Kids).map { it.id })
    }

    @Test fun countLineCountsWhatIsAheadInTodaysMonth() {
        val entries = listOf(
            service("a", "2026-12-06"),
            service("b", "2026-12-20", seated = true),
            service("c", "2027-01-03"),
        ).map { CalendarEntry.Service(it) }
        assertEquals(CalendarMath.CountLine("2 servicios por venir", "te toca en 1"), CalendarMath.countLine(entries, "2026-12", "2026-12-17"))
        assertEquals(CalendarMath.CountLine("1 servicio", null), CalendarMath.countLine(entries, "2027-01", "2026-12-17"))
        assertEquals(CalendarMath.CountLine("Sin servicios", null), CalendarMath.countLine(emptyList(), "2027-01", "2026-12-17"))
    }

    @Test fun agendaFoldsThePastAndGroupsByMonth() {
        val entries = listOf(service("a", "2026-12-06"), service("b", "2026-12-20"), service("c", "2027-01-03")).map { CalendarEntry.Service(it) }
        val folded = CalendarMath.agenda(entries, "2026-12-17", showPast = false)
        assertEquals(1, folded.past)
        assertEquals(listOf("Diciembre 2026", "Enero 2027"), folded.months.map { it.title })
        assertEquals("Ver 1 anterior de este mes", CalendarMath.pastToggle(1, false))
        assertEquals("No hay servicios en Enero – Marzo 2027.", CalendarMath.emptyWindow("2027-01"))
        assertEquals("No hay servicios en Diciembre 2026 – Febrero 2027.", CalendarMath.emptyWindow("2026-12"))
    }

    @Test fun gridStartsOnMonday() {
        val grid = CalendarMath.grid("2026-12") // 1 Dec 2026 is a Tuesday
        assertEquals(listOf(null, "2026-12-01"), grid[0].take(2))
        assertTrue(grid.all { it.size == 7 })
        assertEquals("2026-12-31", grid.flatten().filterNotNull().last())
    }

    @Test fun legendFollowsTheWeekOrder() {
        val entries = listOf(service("a", "2026-12-20"), service("b", "2026-12-19", ServiceKind.Saturday, seated = true)).map { CalendarEntry.Service(it) }
        assertEquals(CalendarMath.Legend(listOf(CalendarTone.Saturday, CalendarTone.Sunday), true), CalendarMath.legend(entries))
    }

    @Test fun ministryOptionsOnlyWithAnotherMinistry() {
        assertEquals(emptyList<CalendarMinistry>(), CalendarMinistry.options(kids = false, jovenes = false))
        assertEquals(
            listOf(CalendarMinistry.All, CalendarMinistry.Worship, CalendarMinistry.Jovenes),
            CalendarMinistry.options(kids = false, jovenes = true),
        )
        assertEquals(CalendarMinistry.All, CalendarMinistry.valid(CalendarMinistry.Kids, CalendarMinistry.options(false, true)))
    }

    // The controller

    private class Fake {
        val asked = mutableListOf<String>()
        var services: (String) -> CalendarRead<ServicesResponse> = { CalendarRead.Loaded(ServicesResponse("2026-12-17", listOf(service("dom", "$it-20")))) }
        var kids: (String) -> CalendarRead<KidsMemberBody> = { CalendarRead.Loaded(KidsMemberBody("2026-12-17", sundays = listOf(KidsMemberSunday("$it-27")))) }
        var jovenes: (String) -> CalendarRead<JovenesBody> = { CalendarRead.NoAccess }
        var refreshed = 0
        fun calls() = CalendarController.Calls(
            services = { asked.add("s:$it"); services(it) },
            kids = { asked.add("k:$it"); kids(it) },
            jovenes = { asked.add("j:$it"); jovenes(it) },
            refreshMe = { refreshed++ },
        )
    }

    @Test fun firstReadIsTodaysMonthWithKidsBesideIt() = runBlocking {
        val fake = Fake()
        val c = CalendarController(fake.calls(), now = { NOON })
        c.attach(CalendarController.Reads(kids = true, jovenes = true))
        c.loadIfNeeded()
        val state = c.state.value
        assertEquals("2026-12", state.anchor)
        val window = state.window!!
        assertEquals(1, window.kids!!.size)
        assertTrue("Jóvenes said 403: the filter drops it", state.jovenesClosed)
        assertEquals(listOf(CalendarMinistry.All, CalendarMinistry.Worship, CalendarMinistry.Kids), state.ministries)
        // A month already read comes from memory.
        c.show("2027-01")
        c.show("2026-12")
        assertEquals(setOf("s:2026-12", "k:2026-12", "j:2026-12", "s:2027-01", "k:2027-01"), fake.asked.toSet())
        assertEquals("Jóvenes is not asked again once closed", 5, fake.asked.size)
    }

    @Test fun notInAlabanzaReadsMeAgain() = runBlocking {
        val fake = Fake().apply { services = { CalendarRead.NoAccess } }
        val c = CalendarController(fake.calls(), now = { NOON })
        c.loadIfNeeded()
        assertEquals(CalendarController.Phase.Unavailable, c.state.value.phase)
        assertEquals(1, fake.refreshed)
    }

    @Test fun aFailedRefreshKeepsTheWindow() = runBlocking {
        val fake = Fake()
        val c = CalendarController(fake.calls(), now = { NOON })
        c.loadIfNeeded()
        fake.services = { CalendarRead.Failed }
        c.reload()
        assertTrue(c.state.value.reloadFailed)
        assertTrue(c.state.value.phase is CalendarController.Phase.Loaded)
        val first = CalendarController(Fake().apply { services = { CalendarRead.Failed } }.calls(), now = { NOON })
        first.loadIfNeeded()
        assertEquals(CalendarController.Phase.Failed, first.state.value.phase)
    }

    @Test fun kidsThatFailSaySoUnderTheCalendar() = runBlocking {
        val fake = Fake().apply { kids = { CalendarRead.Failed } }
        val c = CalendarController(fake.calls(), now = { NOON })
        c.attach(CalendarController.Reads(kids = true))
        c.loadIfNeeded()
        val window = c.state.value.window!!
        assertTrue(window.kidsFailed)
        assertNull(window.kids)
    }

    // The doors

    @Test fun kidsDoorReadsItsStatus() = runBlocking {
        val transport = ScriptedTransport()
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", NOON + 3_600_000)), transport, now = { NOON })
        val api = ApiClient(config, authority, transport)
        transport.enqueue("/api/app/v1/kids", ScriptedTransport.Reply(403, """{"error":"forbidden"}"""))
        assertEquals(CalendarRead.NoAccess, api.kidsForMonth("2026-12"))
        transport.enqueue("/api/app/v1/kids", ScriptedTransport.Reply(200, """{"today":"2026-12-17","canPlan":false,"sundays":[{"date":"2026-12-20","mine":[],"seats":[{"seat":"rg-m","label":"RG Medianos","pair":null,"mine":false}]}]}"""))
        val loaded = api.kidsForMonth("2026-12") as CalendarRead.Loaded
        assertEquals("RG Medianos", loaded.body.sundays[0].seats[0].label)
        assertTrue(transport.requests("/api/app/v1/kids")[0].url.endsWith("/api/app/v1/kids?month=2026-12"))
        transport.enqueue("/api/app/v1/jovenes", ScriptedTransport.Reply(503, "{}"))
        assertEquals(CalendarRead.Failed, api.jovenesForMonth("2026-12"))
    }

    // A tablet's Calendario: what stands beside the list (iOS CalendarMath.beside / opened).

    private val besideWindow = CalendarWindow(
        month = "2026-12",
        today = "2026-12-17",
        services = listOf(service("pasado", "2026-12-13"), service("dom", "2026-12-20", time = "11:00"), service("ene", "2027-01-03")),
        kids = listOf(KidsMemberSunday("2026-12-20")),
        jovenes = listOf(JovenesMeeting(token = "t1", date = "2026-12-19", time = "17:00", heading = "Reunión", published = true)),
    )

    @Test fun besideShowsWhatWasChosen() {
        val entries = besideWindow.entries(CalendarMinistry.All)
        assertEquals(listOf("j-t1"), CalendarMath.beside(CalendarPick.Entry("j-t1"), entries, "2026-12-17").map { it.id })
        assertEquals(listOf("s-dom", "k-2026-12-20"), CalendarMath.beside(CalendarPick.Day("2026-12-20"), entries, "2026-12-17").map { it.id })
        assertEquals(listOf("s-pasado"), CalendarMath.beside(CalendarPick.Entry("s-pasado"), entries, "2026-12-17").map { it.id })
    }

    @Test fun besideFallsBackToTheNextDay() {
        val entries = besideWindow.entries(CalendarMinistry.All)
        assertEquals("nothing chosen: the next day", listOf("j-t1"), CalendarMath.beside(null, entries, "2026-12-17").map { it.id })
        assertEquals("a choice the filter hides: the next day of what shows", listOf("s-dom"),
            CalendarMath.beside(CalendarPick.Entry("j-t1"), besideWindow.entries(CalendarMinistry.Worship), "2026-12-17").map { it.id })
        assertEquals("an empty day: the next day", listOf("j-t1"), CalendarMath.beside(CalendarPick.Day("2026-12-18"), entries, "2026-12-17").map { it.id })
        assertEquals("past the last one: that one", listOf("s-ene"), CalendarMath.beside(null, entries, "2027-02-01").map { it.id })
        assertEquals(emptyList<String>(), CalendarMath.beside(null, emptyList(), "2026-12-17").map { it.id })
    }

    @Test fun onlyAChoiceOrWhatComesNextCountsAsOpened() {
        val entries = besideWindow.entries(CalendarMinistry.All)
        val next = CalendarMath.beside(null, entries, "2026-12-17")
        assertTrue("the next day of today's month", CalendarMath.opened(null, next, besideWindow))
        val later = besideWindow.copy(month = "2027-01")
        assertFalse("what another month shows by itself", CalendarMath.opened(null, listOf(CalendarEntry.Service(service("ene", "2027-01-03"))), later))
        val chosen = CalendarMath.beside(CalendarPick.Entry("s-pasado"), entries, "2026-12-17")
        assertTrue("a past service chosen", CalendarMath.opened(CalendarPick.Entry("s-pasado"), chosen, besideWindow))
        assertFalse("a past service shown by nobody's choice", CalendarMath.opened(null, chosen, besideWindow))
        assertTrue(CalendarMath.opened(CalendarPick.Day("2026-12-13"), chosen, besideWindow))
        assertFalse(CalendarMath.opened(null, emptyList(), besideWindow))
    }

    @Test fun aPickKeepsAcrossARotation() {
        assertEquals(CalendarPick.Day("2026-12-05"), CalendarPick.from(CalendarPick.Day("2026-12-05").wire))
        assertEquals(CalendarPick.Entry("s-abc"), CalendarPick.from(CalendarPick.Entry("s-abc").wire))
        assertNull(CalendarPick.from(null))
        assertNull(CalendarPick.from("x:1"))
        assertNull(CalendarPick.from("d:"))
        val entries = besideWindow.entries(CalendarMinistry.All)
        assertEquals(listOf("s-dom"), CalendarMath.beside(CalendarPick.service("dom"), entries, "2026-12-17").map { it.id })
        assertEquals(listOf("j-t1"), CalendarMath.beside(CalendarPick.meeting("t1"), entries, "2026-12-17").map { it.id })
    }
}
