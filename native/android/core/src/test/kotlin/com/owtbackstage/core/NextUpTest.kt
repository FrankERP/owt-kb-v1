package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NextUpTest {
    // 2026-12-12 18:00 UTC: Saturday at noon in Mexico City.
    private val noon = 1_797_098_400_000L
    private val day = 24 * 3_600_000L
    private val me = Me("m1", role = "member", ministries = listOf("worship"))

    private fun service(
        id: String, date: String, mine: Boolean = true, seats: List<String> = listOf("BGV"), time: String? = "11:00",
        kind: ServiceKind = ServiceKind.Sunday, title: String = "Domingo", songs: List<AppSong> = emptyList(),
    ) = AppService(id = id, kind = kind, date = date, time = time, title = title, seated = mine, mySeats = if (mine) seats else emptyList(), songs = songs)

    private fun saturday(id: String, date: String, mine: Boolean = true) = service(id, date, mine, time = "18:00", kind = ServiceKind.Saturday, title = "Sábado")

    private fun kept(vararg services: AppService, at: Long = noon) =
        LaunchSnapshot(me, ServicesResponse("2026-12-12", services.toList()), notInWorship = false, servicesSavedAt = at)

    private fun mine(vararg services: AppService, now: Long = noon) = NextUp.from(kept(*services), now) as NextUp.Mine

    @Test
    fun itIsThisPersonsServicesNotTheTeams() {
        val next = mine(service("a", "2026-12-13", mine = false), service("b", "2026-12-20"), service("c", "2026-12-27", seats = listOf("Lead", "Acústica")))
        assertEquals(listOf("b", "c"), next.services.map { it.id })
        assertEquals(listOf("En 8 días", "8 días", "11:00", "Tú · BGV", null), next.next.run { listOf(countdown, away, time, seat, title) })
        assertEquals("Domingo 20 de diciembre, en 8 días, a las 11:00, te toca BGV", next.next.spoken)
        assertEquals("Domingo 27 de diciembre, en 15 días, a las 11:00, te toca Lead y Acústica", next.services[1].spoken)
    }

    /** The day is on its block, so only a service with a name of its own says it. */
    @Test
    fun onlyASpecialSaysItsName() {
        fun title(kind: ServiceKind, title: String) = mine(service("a", "2026-12-24", kind = kind, title = title)).next.title
        assertEquals("Nochebuena", title(ServiceKind.Special, "Nochebuena"))
        assertEquals("Nochebuena", title(ServiceKind.Unknown, "Nochebuena"))
        assertNull(title(ServiceKind.Saturday, "Sábado"))
        assertNull(title(ServiceKind.Special, " "))
        assertNull(mine(service("a", "2026-12-24", time = "")).next.time)
    }

    /** With the app closed the days go on: each redraw counts from Mexico City's today, and a service that passed makes way. */
    @Test
    fun theDaysMoveWithTheAppClosed() {
        val copy = kept(service("a", "2026-12-13"), service("b", "2026-12-20", seats = emptyList(), time = null))
        fun at(now: Long) = (NextUp.from(copy, now) as NextUp.Mine).next
        assertEquals(listOf("Mañana", "Mañana"), at(noon).run { listOf(countdown, away) })
        assertEquals("Hoy", at(noon + day).countdown)
        // 23:30 on Sunday there is already Monday in UTC.
        assertEquals("a", at(noon + day + 11 * 3_600_000L + 1_800_000L).id)
        val after = at(noon + 2 * day)
        assertEquals(listOf("b", "En 6 días", "Te toca", "Domingo 20 de diciembre, en 6 días, te toca"), listOf(after.id, after.countdown, after.seat, after.spoken))
        assertEquals(NextUp.Words(NextUp.NONE, NextUp.NONE_MORE), NextUp.from(copy, noon + 9 * day))
    }

    /** Fourteen days without reading: the team may have changed without this phone knowing. */
    @Test
    fun anOldCopySaysNothingOfTheTeam() {
        val copy = kept(service("a", "2027-01-10"))
        assertEquals("a", (NextUp.from(copy, noon + 14 * day - 1) as NextUp.Mine).next.id)
        assertEquals(NextUp.Words(NextUp.NOT_READ, opens = true), NextUp.from(copy, noon + 14 * day))
    }

    @Test
    fun withNothingToShowItSaysWhy() {
        val closed = NextUp.Words(NextUp.NOT_READ, opens = true)
        assertEquals(closed, NextUp.from(null, noon))
        assertEquals(closed, NextUp.from(LaunchSnapshot(me, null, notInWorship = false, servicesSavedAt = null), noon))
        assertEquals(NextUp.Words(NextUp.NOT_IN_WORSHIP), NextUp.from(LaunchSnapshot(me, null, notInWorship = true, servicesSavedAt = noon), noon))
        assertEquals(NextUp.Words(NextUp.NONE, NextUp.NONE_MORE), NextUp.from(kept(service("a", "2026-12-13", mine = false)), noon))
    }

    /** The phone's screen is anybody's to read: other people, the notes and the messages never leave the copy. */
    @Test
    fun nothingOfAnybodyElseIsInIt() {
        val full = service("a", "2026-12-13", songs = listOf(AppSong(slug = "cerca", title = "Cerca", author = "Norte Vivo", key = "D", leads = listOf("Persona Dirige")))).copy(
            sections = listOf(AppSection("voces", "Voces", listOf(AppPerson("Persona Ajena", "Lead", photo = "foto-ajena"), AppPerson("Yo Misma", "BGV", mine = true)))),
            teamNotes = "nota privada", pastorMessage = "mensaje privado", canPropose = true, proposalStatus = "pending",
        )
        val said = mine(full, service("b", "2026-12-20", mine = false, title = "servicio ajeno")).let { next ->
            next.toString() + next.services.flatMap { s -> listOf(s.spoken, s.path, s.seat) + s.songs.flatMap { listOf(it.spoken, it.line, s.path(it)) } }
        }
        for (private in listOf("Ajena", "Misma", "Dirige", "foto", "nota", "mensaje", "ajeno", "pending")) assertFalse(private, private in said)
        assertTrue("Norte Vivo" in said)
    }

    /** A tap goes the way of a push for that service, and a song's opens it in that service's set. */
    @Test
    fun aTapOpensThatServiceOrThatSong() {
        val songs = listOf(AppSong(slug = "cerca", title = "Cerca", key = "D"), AppSong(slug = "río", title = "Río"), AppSong(slug = "cerca", title = "Cerca", key = "D"), AppSong(title = "Sin ficha"))
        val service = service("drafts.a 1", "2026-12-13", songs = songs)
        val next = mine(service).next
        assertEquals(NoticeRoute.Service("drafts.a 1"), NoticeRoute.from(next.path))
        assertEquals(NoticeRoute.Song("drafts.a 1", "río", 1), NoticeRoute.from(next.path(next.songs[1])))
        assertEquals(2, NoticeRoute.from(next.path(next.songs[2])).song(listOf(service))?.setIndex)
        assertEquals(NoticeRoute.Service("drafts.a 1"), NoticeRoute.from(next.path(next.songs[3])))
    }

    /** What clears the copy clears the widgets: there is no other. */
    @Test
    fun aSignOutLeavesNothing() {
        val cache = LaunchCache(MemoryLaunchStorage())
        cache.saveMe("""{"id":"m1","role":"member","ministries":["worship"]}""".encodeToByteArray(), "m1")
        cache.saveServices(
            """{"today":"2026-12-12","services":[{"id":"a","kind":"sunday","date":"2026-12-13","title":"Domingo","seated":true}]}""".encodeToByteArray(), "m1", noon,
        )
        assertEquals("a", (NextUp.from(cache.load(), noon) as NextUp.Mine).next.id)
        cache.clear()
        assertEquals(NextUp.Words(NextUp.NOT_READ, opens = true), NextUp.from(cache.load(), noon))
    }

    @Test
    fun theSetKeepsItsOrderItsKeysAndItsMedleys() {
        val songs = mine(
            service(
                "a", "2026-12-13",
                songs = listOf(
                    AppSong(slug = "nada", title = "Nada me falta (I Lack Nothing)", author = "Trío Alameda", key = "Bb", songKey = "A", bpm = 76, medley = "m"),
                    AppSong(slug = "cerca", title = "Cerca", author = " ", songKey = "F#m", medley = "m"),
                    AppSong(slug = "sola", title = "Sola", key = " ", medley = "otro"),
                ),
            ),
        ).next.songs
        assertEquals(listOf(1, 2, 3), songs.map { it.number })
        assertEquals(listOf("Nada me falta", "Cerca", "Sola"), songs.map { it.title })
        assertEquals(listOf("Bb", "F#m", null), songs.map { it.key })
        assertEquals(listOf(true to false, true to true, false to false), songs.map { it.medley to it.follows })
        assertEquals(listOf("Medley · Trío Alameda · 76 bpm", "Medley", ""), songs.map { it.line })
        assertEquals("1, Nada me falta, tono B bemol, 76 bpm, Trío Alameda, abre un medley", songs[0].spoken)
        assertEquals("2, Cerca, tono F sostenido menor, sigue en el medley", songs[1].spoken)
        assertEquals("3, Sola", songs[2].spoken)
    }

    // The two tabs

    @Test
    fun theTabsAreASaturdayAndItsSundayAndNothingElse() {
        fun weekend(vararg services: AppService) = mine(*services).weekend.map { it.id }
        assertEquals(listOf("sab", "dom"), weekend(saturday("sab", "2026-12-19"), service("dom", "2026-12-20")))
        assertEquals("the Sunday is another week's", emptyList<String>(), weekend(saturday("sab", "2026-12-19"), service("dom", "2026-12-27")))
        assertEquals("the Sunday is not theirs", emptyList<String>(), weekend(saturday("sab", "2026-12-19"), service("dom", "2026-12-20", mine = false)))
        assertEquals("Saturday is over", emptyList<String>(), weekend(service("dom", "2026-12-13"), saturday("sab", "2026-12-19"), service("dom2", "2026-12-20")))
        assertEquals(
            "a special comes first", emptyList<String>(),
            weekend(service("vie", "2026-12-18", kind = ServiceKind.Special, title = "Noche"), saturday("sab", "2026-12-19"), service("dom", "2026-12-20")),
        )
    }

    @Test
    fun theChosenDayLastsTheDayItIsMade() {
        val pick = WeekendPick(MemoryKeyValueStore())
        val today = "2026-12-12"
        val weekend = mine(saturday("sab", "2026-12-12"), service("dom", "2026-12-13"), saturday("sab2", "2026-12-19"), service("dom2", "2026-12-20"))
        assertEquals("sab", weekend.setlist(pick.current(weekend, today)).id)
        pick.choose("2026-12-13", today)
        assertEquals("dom", weekend.setlist(pick.current(weekend, today)).id)
        // Inicio forgets it the next day, and so does this; it does not come back either.
        assertNull(pick.current(weekend, "2026-12-13"))
        assertNull(pick.current(weekend, today))
        // Another weekend has its own two days.
        pick.choose("2026-12-13", today)
        assertNull(pick.current(mine(saturday("sab2", "2026-12-19"), service("dom2", "2026-12-20")), today))
        pick.choose("2026-12-13", today)
        assertNull("signed out", pick.current(NextUp.from(null, noon), today))
        pick.choose("2026-12-13", today)
        pick.clear()
        assertNull(pick.current(weekend, today))
    }

    /** The list brings a special with no hour first in its day. It must not hide the service that has one. */
    @Test
    fun oneWithNoHourDoesNotHideTheOthersOfItsDay() {
        val next = mine(
            service("todo el día", "2026-12-19", time = null, kind = ServiceKind.Special, title = "Retiro"), saturday("sab", "2026-12-19"), service("dom", "2026-12-20"),
        )
        assertEquals(listOf("sab", "todo el día", "dom"), next.services.map { it.id })
        assertEquals(listOf("sab", "dom"), next.weekend.map { it.id })
    }

    // What fits

    @Test
    fun theLastRowCountsTheOnesThatDoNotFit() {
        assertEquals(RowsShown(5, 0), RowsShown.of(5, 5))
        assertEquals(RowsShown(4, 5), RowsShown.of(9, 5))
        assertEquals(RowsShown(6, 3), RowsShown.of(9, 7))
        assertEquals(RowsShown(0, 2), RowsShown.of(2, 1))
        assertEquals(RowsShown(0, 2), RowsShown.of(2, 0))
    }

    @Test
    fun underANarrowFaderTheSeatIsShort() {
        fun seat(vararg seats: String) = mine(service("a", "2026-12-13", seats = seats.toList())).next.narrowSeat
        assertEquals(listOf("EG"), seat("EG"))
        assertEquals(listOf("FOH", "Console"), seat("FOH: Console"))
        assertEquals(listOf("Lead", "Acústica"), seat("Lead", "Acústica"))
        assertEquals(listOf("Lead", "Console"), seat("Lead", "FOH: Console"))
        assertEquals(listOf("Lead", "+2 más"), seat("Lead", "Acústica", "Coro"))
        assertEquals(listOf("Te toca"), seat())
    }

    /** Three weeks at least, and the lines never crowd: the same numbers as the drawing Frank chose. */
    @Test
    fun theFaderStretchesWithFarDates() {
        fun scale(vararg days: Int) = FaderScale.of(days.toList()).let { it.days to it.weeks }
        assertEquals(21 to listOf(0, 1, 2, 3), scale(6))
        assertEquals(21 to listOf(0, 1, 2, 3), scale(0, 21))
        assertEquals(28 to listOf(0, 1, 2, 3, 4), scale(6, 12, 13, 18, 19, 27))
        assertEquals(42 to listOf(0, 2, 4, 6), scale(29, 36))
        assertEquals(84 to listOf(0, 3, 6, 9, 12), scale(6, 69))
        assertEquals(112 to listOf(0, 4, 8, 12, 16), scale(95))
        val scale = FaderScale.of(listOf(0, 7, 21))
        assertEquals(listOf(0f, 1 / 3f, 1f, 1f), listOf(0, 7, 21, 40).map(scale::place))
        assertEquals(listOf("Hoy", "3 sem"), listOf(0, 3).map(FaderScale::label))
    }

    /** Two themes for the phone upright and lying down, under Android's screen and a half, and the one that shows stays whole. */
    @Test
    fun thePicturesStayUnderAndroidsLimit() {
        fun screens(pixels: List<Long>, screen: Long) = PictureBudget.sharpness(pixels, screen).zip(pixels) { s, p -> 2.0 * p * s * s }.sum() / screen
        val phone = 1080L * 2400
        val large = listOf(1035L * 1080, 1650L * 540)
        assertEquals(1f, PictureBudget.sharpness(large, phone)[0], 0f)
        assertTrue(PictureBudget.sharpness(large, phone)[1] >= 0.5f)
        for (pixels in listOf(large, listOf(495L * 495), listOf(phone), listOf(phone, phone), listOf(1000L * 1000, 1500L * 900, 1200L * 1200, 900L * 900))) {
            assertTrue("$pixels", screens(pixels, phone) <= 1.25)
        }
        assertEquals(emptyList<Float>(), PictureBudget.sharpness(emptyList(), phone))
    }
}
