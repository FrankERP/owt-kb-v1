package com.owtbackstage.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Inicio's big card on a weekend with two services (Frank, 2026-12-29): one service at a time, which two take turns,
 * which one opens, what is left for «Después», and when the other day counts as seen. The iPhone's `HomeHeadTests`.
 */
class HomeHeadTest {
    private fun service(id: String, kind: ServiceKind, date: String, time: String? = "11:00", mine: Boolean = false) = AppService(
        id = id,
        kind = kind,
        date = date,
        time = time,
        title = when (kind) {
            ServiceKind.Saturday -> "Sábado"
            ServiceKind.Sunday -> "Domingo"
            else -> "Vigilia"
        },
        seated = mine,
        mySeats = if (mine) listOf("EG") else emptyList(),
    )

    private val today = "2026-12-29"

    private fun weekend(saturdayMine: Boolean = false, sundayMine: Boolean = false) = listOf(
        service("sat", ServiceKind.Saturday, "2027-01-02", "18:00", mine = saturdayMine),
        service("sun", ServiceKind.Sunday, "2027-01-03", mine = sundayMine),
        service("sat-9", ServiceKind.Saturday, "2027-01-09", "18:00"),
        service("sun-10", ServiceKind.Sunday, "2027-01-10", mine = true),
    )

    @Test
    fun aSaturdayAndItsSundayTakeTurns() {
        val list = weekend()
        val head = HomeHead.make(list)
        assertEquals(listOf("sat", "sun"), head.days.map { it.id }, "Saturday first, wherever the card opens")
        assertEquals(listOf("sat-9", "sun-10"), head.after(list).map { it.id }, "the other day is not said again in «Después»")
    }

    @Test
    fun itOpensOnThePersonsDayAndOnTheNearestWhenBothOrNeither() {
        assertEquals("sun", HomeHead.make(weekend(sundayMine = true)).opens?.id, "the card is the greeting's service")
        assertEquals("sat", HomeHead.make(weekend(saturdayMine = true)).opens?.id)
        assertEquals("sat", HomeHead.make(weekend(saturdayMine = true, sundayMine = true)).opens?.id)
        assertEquals("sat", HomeHead.make(weekend()).opens?.id)
    }

    @Test
    fun theGreetingSpeaksOfTheCardItOpensOn() {
        for ((saturday, sunday) in listOf(true to false, false to true, true to true)) {
            val list = weekend(saturdayMine = saturday, sundayMine = sunday)
            val greeting = HomeGreeting.make("Frank", today, list)
            assertEquals(HomeHead.make(list).opens?.id, greeting.serviceId, "$saturday $sunday")
        }
    }

    @Test
    fun oneServiceLeavesInicioAsItWas() {
        // Only a Sunday this week, then a whole weekend.
        val list = listOf(service("sun", ServiceKind.Sunday, "2027-01-03")) + weekend().drop(2)
        val head = HomeHead.make(list)
        assertEquals(emptyList(), head.days)
        assertEquals("sun", head.opens?.id)
        assertEquals(listOf("sat-9", "sun-10"), head.after(list).map { it.id })
        assertTrue(head.holds("sun"))
        assertFalse(head.holds("sat-9"))
        // A Saturday whose Sunday is not the day after.
        val apart = listOf(service("sat", ServiceKind.Saturday, "2027-01-02"), service("sun-10", ServiceKind.Sunday, "2027-01-10"))
        assertEquals(emptyList(), HomeHead.make(apart).days)
        // Sunday is today and Saturday is gone from the list.
        assertEquals(emptyList(), HomeHead.make(weekend().drop(1)).days)
    }

    @Test
    fun nothingPublished() {
        val head = HomeHead.make(emptyList())
        assertNull(head.opens)
        assertNull(head.shown(null, today))
        assertEquals(emptyList(), head.after(emptyList()))
        assertFalse(head.holds(null))
    }

    @Test
    fun aSpecialBeforeTheWeekendIsTheNextOneAlone() {
        val list = listOf(service("thu", ServiceKind.Special, "2026-12-31", "20:00")) + weekend(sundayMine = true)
        val head = HomeHead.make(list)
        assertEquals(emptyList(), head.days)
        assertEquals("thu", head.opens?.id)
        assertEquals(listOf("sat", "sun", "sat-9", "sun-10"), head.after(list).map { it.id })
    }

    @Test
    fun theCardNeverHoldsMoreThanTwo() {
        // A special on the Saturday night and a second Sunday service.
        val list = weekend().toMutableList()
        list.add(1, service("night", ServiceKind.Special, "2027-01-02", "21:00"))
        list.add(3, service("sun-b", ServiceKind.Sunday, "2027-01-03", "13:00"))
        val head = HomeHead.make(list)
        assertEquals(listOf("sat", "sun"), head.days.map { it.id })
        assertEquals(listOf("night", "sun-b", "sat-9", "sun-10"), head.after(list).map { it.id })
        // The special comes first on the Saturday: it is the next one, alone.
        val early = listOf(service("morning", ServiceKind.Special, "2027-01-02", "09:00")) + weekend()
        assertEquals(emptyList(), HomeHead.make(early).days)
    }

    @Test
    fun theChoiceStaysForTheDayAndOnlyAmongTheTwo() {
        val head = HomeHead.make(weekend(sundayMine = true))
        assertEquals("sun", head.shown(null, today)?.id)
        assertEquals("sat", head.shown(HomePick(today, "sat"), today)?.id)
        assertEquals("sun", head.shown(HomePick(today, "sat"), "2026-12-30")?.id, "not kept from one day to the next")
        assertEquals("sun", head.shown(HomePick(today, "sat-9"), today)?.id, "a service that is not one of the two")
        // The weekend passed with the app open: the old choice says nothing of the next one.
        val later = HomeHead.make(weekend().drop(2))
        // (It opens on its Sunday, the person's day; the iPhone's test says «sat-9» here, against its own rule.)
        assertEquals(listOf("sat-9", "sun-10"), later.days.map { it.id })
        assertEquals("sun-10", later.shown(HomePick(today, "sat"), today)?.id)
    }

    @Test
    fun onlyTheDayItOpensOnIsSeenAtOnce() {
        val head = HomeHead.make(weekend(sundayMine = true))
        assertEquals(0.0, head.seenAfter("sun"))
        assertEquals(HomeHead.STAY, head.seenAfter("sat"), "changing day to look is not having seen it")
        assertEquals(4.0, HomeHead.STAY)
        val alone = HomeHead.make(listOf(service("sun", ServiceKind.Sunday, "2027-01-03")))
        assertEquals(0.0, alone.seenAfter("sun"), "as it always was")
    }

    @Test
    fun talkBackSaysTheWholeDayFirstAndWhetherItIsYours() {
        val list = weekend(sundayMine = true)
        assertEquals("Sábado 2 de enero, 18:00", HomeHead.spoken(list[0]))
        assertEquals("Domingo 3 de enero, 11:00, te toca", HomeHead.spoken(list[1]))
        assertEquals("Domingo 3 de enero", HomeHead.spoken(service("x", ServiceKind.Sunday, "2027-01-03", null)))
        assertEquals("SÁB 2", HomeHead.tab(list[0]))
        assertEquals("DOM 3", HomeHead.tab(list[1]))
    }
}
