package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NextUpTest {
    // 2026-12-12 18:00 UTC: Saturday at noon in Mexico City.
    private val noon = 1_797_098_400_000L
    private val day = 24 * 3_600_000L
    private val me = Me("m1", role = "member", ministries = listOf("worship"))

    private fun service(
        id: String, date: String, mine: Boolean = true, seats: List<String> = listOf("BGV"), time: String? = "11:00",
        kind: ServiceKind = ServiceKind.Sunday, title: String = "Domingo",
    ) = AppService(id = id, kind = kind, date = date, time = time, title = title, seated = mine, mySeats = if (mine) seats else emptyList())

    private fun kept(vararg services: AppService, at: Long = noon) =
        LaunchSnapshot(me, ServicesResponse("2026-12-12", services.toList()), notInWorship = false, servicesSavedAt = at)

    @Test
    fun itIsThisPersonsNextServiceNotTheTeams() {
        val next = NextUp.from(kept(service("a", "2026-12-13", mine = false), service("b", "2026-12-20"), service("c", "2026-12-27")), noon)
        assertEquals(NextUp.Service("b", "2026-12-20", "En 8 días", "11:00", "Tú · BGV", null), next)
        assertEquals("Tu próximo servicio, En 8 días, domingo 20 de diciembre, 11:00, Tú · BGV", (next as NextUp.Service).spoken)
    }

    /** The day is on its leaf, so only a service with a name of its own says it; and a line is never left empty. */
    @Test
    fun onlyASpecialSaysItsName() {
        fun line(service: AppService) = (NextUp.from(kept(service), noon) as NextUp.Service).time
        assertEquals("Nochebuena · 20:00", line(service("a", "2026-12-24", time = "20:00", kind = ServiceKind.Special, title = "Nochebuena")))
        assertEquals("Nochebuena", line(service("a", "2026-12-24", time = null, kind = ServiceKind.Special, title = "Nochebuena")))
        assertEquals("19:00", line(service("a", "2026-12-19", time = "19:00", kind = ServiceKind.Saturday, title = "Sábado")))
        assertEquals("Sábado", line(service("a", "2026-12-19", time = null, kind = ServiceKind.Saturday, title = "Sábado")))
    }

    /** With the app closed the days go on: each redraw counts from Mexico City's today, and a service that passed makes way. */
    @Test
    fun theDaysMoveWithTheAppClosed() {
        val copy = kept(service("a", "2026-12-13"), service("b", "2026-12-20", seats = emptyList(), time = null))
        fun at(now: Long) = NextUp.from(copy, now) as NextUp.Service
        assertEquals("Mañana", at(noon).countdown)
        assertEquals("Hoy", at(noon + day).countdown)
        // 23:30 on Sunday there is already Monday in UTC.
        assertEquals("a", at(noon + day + 11 * 3_600_000L + 1_800_000L).id)
        val after = at(noon + 2 * day)
        assertEquals(listOf("b", "En 6 días", "Te toca"), listOf(after.id, after.countdown, after.seat))
        assertEquals(NextUp.Words(NextUp.NONE), NextUp.from(copy, noon + 9 * day))
    }

    @Test
    fun anOldCopySaysHowOldItIs() {
        val service = service("a", "2027-01-10")
        assertNull((NextUp.from(kept(service), noon + 6 * day) as NextUp.Service).note)
        assertEquals("Actualizado hace 7 días", (NextUp.from(kept(service), noon + 7 * day) as NextUp.Service).note)
    }

    @Test
    fun withNothingToShowItSaysWhy() {
        assertEquals(NextUp.Words(NextUp.SIGNED_OUT), NextUp.from(null, noon))
        assertEquals(NextUp.Words(NextUp.NOT_READ), NextUp.from(LaunchSnapshot(me, null, notInWorship = false, servicesSavedAt = null), noon))
        assertEquals(NextUp.Words(NextUp.NOT_IN_WORSHIP), NextUp.from(LaunchSnapshot(me, null, notInWorship = true, servicesSavedAt = noon), noon))
        assertEquals(NextUp.Words(NextUp.NONE), NextUp.from(kept(service("a", "2026-12-13", mine = false)), noon))
    }

    /** A tap goes the way of a push for that service. */
    @Test
    fun aTapOpensThatService() {
        val next = NextUp.from(kept(service("drafts.a 1", "2026-12-13")), noon) as NextUp.Service
        assertEquals(NoticeRoute.Service("drafts.a 1"), NoticeRoute.from(next.path))
    }

    /** What clears the copy clears the widget: there is no other. */
    @Test
    fun aSignOutLeavesNothing() {
        val cache = LaunchCache(MemoryLaunchStorage())
        cache.saveMe("""{"id":"m1","role":"member","ministries":["worship"]}""".encodeToByteArray(), "m1")
        cache.saveServices(
            """{"today":"2026-12-12","services":[{"id":"a","kind":"sunday","date":"2026-12-13","title":"Domingo","seated":true}]}""".encodeToByteArray(), "m1", noon,
        )
        assertEquals("a", (NextUp.from(cache.load(), noon) as NextUp.Service).id)
        cache.clear()
        assertEquals(NextUp.Words(NextUp.SIGNED_OUT), NextUp.from(cache.load(), noon))
    }
}
