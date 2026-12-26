package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The shape `GET /api/app/v1/services` answers (app/utils/appServices.ts), nulls included. */
internal val servicesJson = """
{
  "today": "2026-11-28",
  "services": [
    {
      "id": "sun-2026-11-29", "kind": "sunday", "date": "2026-11-29", "time": "11:00",
      "title": "Domingo", "worshipNight": false, "seated": true, "mySeats": ["Keys", "BGV"],
      "sections": [
        { "id": "voces", "label": "Voces", "people": [
          { "name": "Lia", "seat": "Lead", "photo": "https://cdn.sanity.io/x.jpg?w=144", "mine": false },
          { "name": "Frank", "seat": "BGV", "photo": null, "mine": true }
        ] },
        { "id": "banda", "label": "Banda", "people": [] },
        { "id": "cabina", "label": "Cabina", "people": [] }
      ],
      "songs": [
        { "id": "s1", "slug": "gracia", "title": "Gracia sublime", "author": null, "key": "G", "songKey": "A",
          "bpm": 72, "timeSig": null, "cover": null, "coverLarge": null, "medley": "A", "leads": [] }
      ],
      "teamNotes": null, "pastorMessage": "Dios es fiel"
    },
    {
      "id": "sp-1", "kind": "special", "date": "2026-12-05", "time": null, "title": "Servicio especial",
      "worshipNight": true, "seated": false, "mySeats": [], "sections": [], "songs": [], "teamNotes": null, "pastorMessage": null,
      "someFutureField": {"x": 1}
    }
  ]
}
"""

class ServicesDecodingTest {
    private val answer = BackstageJson.decodeFromString<ServicesResponse>(servicesJson)

    @Test fun decodesTheServerShape() {
        assertEquals("2026-11-28", answer.today)
        assertEquals(2, answer.services.size)
        val sunday = answer.services[0]
        assertEquals(ServiceKind.Sunday, sunday.kind)
        assertTrue(sunday.isMine)
        assertEquals(listOf("Keys", "BGV"), sunday.mySeats)
        assertEquals(listOf("Lia", "Frank"), sunday.people.map { it.name })
        assertEquals(listOf("Lia"), sunday.leads.map { it.name })
        assertEquals(72, sunday.songs.first().bpm)
        assertEquals("Domingo · 11:00", sunday.headline)
        val special = answer.services[1]
        assertFalse(special.isMine)
        assertTrue(special.worshipNight)
        assertNull(special.time)
        assertEquals("Servicio especial", special.headline)
    }

    @Test fun groupsByMonthInOrder() {
        val months = ServiceMonth.group(answer.services)
        assertEquals(listOf("2026-11", "2026-12"), months.map { it.id })
        assertEquals(listOf("Noviembre 2026", "Diciembre 2026"), months.map { it.title })
    }
}

/** Fable review 2026-12-23: a newer server's service must not fail the whole `/services` read. */
class ServicesLossyDecodingTest {
    @Test fun anUnknownKindDecodesAsUnknown() {
        val json = """
        { "today": "2026-11-28", "services": [
          { "id": "a", "kind": "conference", "date": "2026-11-29", "title": "Conferencia" },
          { "id": "b", "kind": "sunday", "date": "2026-11-30", "title": "Domingo" }
        ] }
        """
        val answer = BackstageJson.decodeFromString(ServicesResponse.serializer(), json)
        assertEquals(listOf(ServiceKind.Unknown, ServiceKind.Sunday), answer.services.map { it.kind })
        // Drawn and named like a special service.
        assertEquals(CalendarTone.Special, CalendarEntry.Service(answer.services[0]).tone)
    }

    @Test fun anUnreadableServiceDropsOnlyThatRow() {
        val json = """
        { "today": "2026-11-28", "services": [
          { "id": "a", "kind": "sunday", "date": "2026-11-29", "title": "Domingo" },
          { "id": "b", "kind": "sunday", "title": "Sin fecha" },
          { "id": "c", "kind": "sunday", "date": "2026-12-06", "title": "Domingo", "sections": "no" },
          42,
          { "id": "d", "kind": "saturday", "date": "2026-12-12", "title": "Sábado" }
        ] }
        """
        val answer = BackstageJson.decodeFromString(ServicesResponse.serializer(), json)
        assertEquals(listOf("a", "d"), answer.services.map { it.id })
    }

    @Test fun servicesThatAreNotAListStillFail() {
        val failed = runCatching { BackstageJson.decodeFromString(ServicesResponse.serializer(), """{ "today": "2026-11-28", "services": null }""") }
        assertTrue(failed.isFailure)
    }

    @Test fun aServiceListStillEncodesForTheLaunchCopy() {
        val answer = BackstageJson.decodeFromString(ServicesResponse.serializer(), servicesJson)
        val again = BackstageJson.decodeFromString(ServicesResponse.serializer(), BackstageJson.encodeToString(ServicesResponse.serializer(), answer))
        assertEquals(answer, again)
    }
}

class ServiceDayTest {
    @Test fun countsCalendarDaysAcrossMonthsAndYears() {
        assertEquals(0, ServiceDay.daysBetween("2026-11-28", "2026-11-28"))
        assertEquals(1, ServiceDay.daysBetween("2026-11-30", "2026-12-01"))
        assertEquals(3, ServiceDay.daysBetween("2026-12-31", "2027-01-03"))
        assertNull(ServiceDay.daysBetween("2026-02-30", "2026-03-01"))
        assertNull(ServiceDay.daysBetween("", "2026-03-01"))
    }

    @Test fun countdownWords() {
        assertEquals("Hoy", ServiceDay.countdown("2026-11-28", "2026-11-28"))
        assertEquals("Mañana", ServiceDay.countdown("2026-11-28", "2026-11-29"))
        assertEquals("En 7 días", ServiceDay.countdown("2026-11-28", "2026-12-05"))
        assertNull(ServiceDay.countdown("2026-11-28", "2026-11-27"))
    }

    /** The day itself by the hour (package «Los momentos», A). 18:00 in Mexico City is 00:00 UTC of the next day. */
    @Test fun theDayOfTheServiceCountsTheHours() {
        fun at(clock: String, time: String? = "18:00", date: String = "2026-11-28", today: String = "2026-11-28") =
            ServiceDay.countdown(today, date, time, java.time.OffsetDateTime.parse("2026-11-28T$clock-06:00").toInstant().toEpochMilli())?.text
        assertEquals("Empieza en 9 h", at("08:59:59"))
        assertEquals("Empieza en 2 h", at("15:01:00"))
        assertEquals("Empieza en 2 h", at("16:00:00"))
        assertEquals("Empieza en 1 h 59 min", at("16:01:00"))
        assertEquals("Empieza en 1 h 1 min", at("16:59:00"))
        assertEquals("Empieza en 1 h", at("17:00:59"))
        assertEquals("Empieza en 59 min", at("17:01:00"))
        assertEquals("Empieza en 1 min", at("17:59:59"))
        assertEquals("En curso", at("18:00:00"))
        assertEquals("En curso", at("19:59:59"))
        assertEquals("Hoy", at("20:00:00"))
        assertEquals("Hoy", at("23:59:00"))
        // An unknown time, one that is not a time, and another day keep the day's word.
        assertEquals("Hoy", at("12:00:00", time = null))
        assertEquals("Hoy", at("12:00:00", time = "6 pm"))
        assertEquals("Mañana", at("12:00:00", date = "2026-11-29"))
        assertNull(at("12:00:00", date = "2026-11-27"))
        // A list kept from another day: the clock in Mexico City says it is not today.
        assertEquals("Hoy", at("12:00:00", date = "2026-11-27", today = "2026-11-27"))
        val spoken = ServiceDay.countdown("2026-11-28", "2026-11-28", "18:00", java.time.OffsetDateTime.parse("2026-11-28T16:59:00-06:00").toInstant().toEpochMilli())
        assertEquals("Empieza en 1 hora y 1 minuto", spoken?.spoken)
        assertEquals("empieza en 1 h 1 min", spoken?.inline)
    }

    @Test fun theLastHourAndTheServiceItselfStandOut() {
        fun millis(clock: String) = java.time.OffsetDateTime.parse("2026-11-28T$clock-06:00").toInstant().toEpochMilli()
        fun look(clock: String) = ServiceDay.countdown("2026-11-28", "2026-11-28", "18:00", millis(clock))?.look
        assertEquals(ServiceDay.Look.Quiet, look("17:00:59"))
        assertEquals(ServiceDay.Look.Soon, look("17:01:00"))
        assertEquals(ServiceDay.Look.Soon, look("17:59:59"))
        assertEquals(ServiceDay.Look.Running, look("18:00:00"))
        assertEquals(ServiceDay.Look.Quiet, look("20:00:00"))
        // A Jóvenes meeting's own day speaks like a service's; its other days count both ways.
        assertEquals("Empieza en 2 h", jovenesCountdown("2026-11-28", "2026-11-28", "18:00", millis("16:00:00"))?.text)
        assertEquals("Hoy", jovenesCountdown("2026-11-28", "2026-11-28", null, millis("16:00:00"))?.text)
        assertEquals("Hace 1 día", jovenesCountdown("2026-11-28", "2026-11-27", "18:00", millis("16:00:00"))?.text)
    }

    @Test fun theTeamOpensWhereTheCallerServes() {
        fun section(id: String, vararg people: AppPerson) = AppSection(id, id, people.toList())
        val service = AppService(
            id = "s", date = "2026-11-28", title = "Domingo",
            sections = listOf(
                section("voces", AppPerson("Anel", "Lead"), AppPerson("Beto", "BGV")),
                section("banda", AppPerson("Tú", "Keys", mine = true)),
                section("cabina", AppPerson("Caro", "Console"), AppPerson("caro ", "Slides")),
            ),
        )
        assertEquals("mine, and a person seated twice", setOf("banda", "cabina"), service.openSections(all = false))
        assertEquals(setOf("voces", "banda", "cabina"), service.openSections(all = true))
    }

    @Test fun labelsAreSpanish() {
        assertEquals("domingo 29 de noviembre", ServiceDay.longLabel("2026-11-29"))
        assertEquals("Domingo 29 de noviembre", ServiceDay.longLabel("2026-11-29").capitalizedFirst())
        assertEquals(Triple("Dom", "29", "nov"), ServiceDay.leaf("2026-11-29"))
        assertEquals("sábado", ServiceDay.weekday("2026-11-28"))
        assertEquals("miércoles", ServiceDay.weekday("2026-12-02"))
        assertEquals("Jaime", joinNames(listOf("Jaime")))
        assertEquals("Jaime y Luli", joinNames(listOf("Jaime", "Luli")))
        assertEquals("Anel, Jaime y Luli", joinNames(listOf("Anel", "Jaime", "Luli")))
    }
}

class HomeGreetingTest {
    private fun service(date: String, kind: ServiceKind = ServiceKind.Sunday, seated: Boolean = true, songs: Int = 0) = AppService(
        id = date, kind = kind, date = date, time = "11:00", title = if (kind == ServiceKind.Special) "Noche" else "Domingo",
        seated = seated, mySeats = if (seated) listOf("Keys") else emptyList(), songs = List(songs) { AppSong(title = "S$it") },
    )

    @Test fun notServingSaysSo() {
        val g = HomeGreeting.make("Frank Rocha", "2026-11-28", listOf(service("2026-11-29", seated = false)))
        assertEquals("Hola, Frank", g.hello)
        assertEquals("Esta vez no te toca", g.lead)
        assertNull(g.serviceId)
    }

    @Test fun theDayWordFollowsTheDistance() {
        assertEquals("hoy", HomeGreeting.make(null, "2026-11-29", listOf(service("2026-11-29"))).day)
        assertEquals("mañana", HomeGreeting.make(null, "2026-11-28", listOf(service("2026-11-29"))).day)
        val soon = HomeGreeting.make(null, "2026-11-26", listOf(service("2026-11-29", songs = 3)))
        assertEquals("Te toca el ", soon.lead)
        assertEquals("domingo", soon.day)
        assertEquals("Keys · 11:00 · en 3 días · 3 canciones", soon.sub)
        assertEquals("domingo 6", HomeGreeting.make(null, "2026-11-28", listOf(service("2026-12-06"))).day)
    }

    @Test fun aSpecialServiceNamesItself() {
        val g = HomeGreeting.make(null, "2026-11-28", listOf(service("2026-11-29", kind = ServiceKind.Special, songs = 1)))
        assertEquals("Noche · 11:00 · Keys · 1 canción", g.sub)
    }
}

class SongRunTest {
    @Test fun medleysGroupOnlyWhenAdjacent() {
        val songs = listOf(
            AppSong(title = "A", medley = "m1"), AppSong(title = "B", medley = "m1"),
            AppSong(title = "C"), AppSong(title = "D", medley = "m1"),
        )
        val runs = SongRun.runs(songs)
        assertEquals(listOf(2, 1, 1), runs.map { it.songs.size })
        assertEquals(listOf(1, 2), runs[0].songs.map { it.first })
        assertEquals(4, runs[2].songs.single().first)
    }

    @Test fun facesAreUniqueByName() {
        val people = listOf(AppPerson("Anel", "Lead"), AppPerson("anel ", "BGV"), AppPerson("Lia", "Keys"))
        assertEquals(listOf("Anel", "Lia"), uniqueFaces(people).map { it.name })
    }
}

class OfflineCopyTest {
    @Test fun agoReadsLikeThePhone() {
        val now = 10_000_000_000L
        assertEquals("hace un momento", OfflineCopy.ago(now - 30_000, now))
        assertEquals("hace 5 min", OfflineCopy.ago(now - 5 * 60_000, now))
        assertEquals("hace 2 h", OfflineCopy.ago(now - 2 * 3_600_000, now))
        assertEquals("hace 1 día", OfflineCopy.ago(now - 30 * 3_600_000L, now))
        assertEquals("hace 3 días", OfflineCopy.ago(now - 3 * 86_400_000L, now))
        assertEquals(OfflineCopy.NOTHING_SHOWN, OfflineCopy.detail(null, now))
    }
}
