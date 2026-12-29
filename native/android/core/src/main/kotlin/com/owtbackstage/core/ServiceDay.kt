package com.owtbackstage.core

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit

/**
 * Calendar-day arithmetic on `YYYY-MM-DD` strings. `LocalDate` has no time zone, so no device
 * zone or daylight-saving change can move a day (the web's «local noon» rule, in date-only form).
 * The Spanish names are spelled here, not taken from the phone's locale data, so every phone
 * says exactly what the web says.
 */
object ServiceDay {
    fun parse(iso: String): LocalDate? =
        try {
            LocalDate.parse(iso.take(10))
        } catch (e: DateTimeParseException) {
            null
        }

    /** Whole days from [today] to [date]; null when either is not a real date. */
    fun daysBetween(today: String, date: String): Int? {
        val a = parse(today) ?: return null
        val b = parse(date) ?: return null
        return ChronoUnit.DAYS.between(a, b).toInt()
    }

    /** «Hoy», «Mañana», «En 5 días»: the web's `formatCountdown`, word for word. */
    fun countdown(today: String, date: String): String? {
        val days = daysBetween(today, date) ?: return null
        if (days < 0) return null
        return when (days) {
            0 -> TODAY
            1 -> "Mañana"
            else -> "En $days días"
        }
    }

    /** How loud a countdown is: its last hour and the service itself stand out, any other moment is quiet. */
    enum class Look { Quiet, Soon, Running }

    /** A countdown as its chip shows it, and as TalkBack says it («h» is read as a letter). */
    data class Countdown(val text: String, val spoken: String = text, val look: Look = Look.Quiet) {
        /** Inside a sentence: «11:00 · empieza en 2 h». */
        val inline: String get() = text.take(1).lowercase() + text.drop(1)
    }

    private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
    private val CLOCK = Regex("([01]\\d|2[0-3]):[0-5]\\d")

    /**
     * [countdown] with the day itself by the hour (package «Los momentos», A): «Empieza en 3 h», «Empieza en 1 h 20 min»,
     * «Empieza en 5 min», then «En curso» for two hours. «Hoy» stays when the time is unknown, once those two hours
     * pass, and when [nowMillis] is not that day in Mexico City (a list kept from yesterday, a phone with a wrong
     * date). Minutes are the clock's own: at 17:59:30 a service at 18:00 starts in 1 min, never in 0.
     */
    fun countdown(today: String, date: String, time: String?, nowMillis: Long): Countdown? {
        val words = countdown(today, date) ?: return null
        val plain = Countdown(words)
        if (words != TODAY || time == null || !CLOCK.matches(time)) return plain
        val now = Instant.ofEpochMilli(nowMillis).atZone(CDMX)
        if (now.toLocalDate().toString() != date.take(10)) return plain
        val left = time.take(2).toInt() * 60 + time.takeLast(2).toInt() - (now.hour * 60 + now.minute)
        return when {
            left >= 120 -> (left / 60).let { Countdown("Empieza en $it h", "Empieza en $it horas") }
            left == 60 -> Countdown("Empieza en 1 h", "Empieza en 1 hora")
            left > 60 -> Countdown("Empieza en 1 h ${left - 60} min", "Empieza en 1 hora y ${minutes(left - 60)}")
            left > 0 -> Countdown("Empieza en $left min", "Empieza en ${minutes(left)}", Look.Soon)
            left > -120 -> Countdown("En curso", look = Look.Running)
            else -> plain
        }
    }

    private fun minutes(n: Int): String = if (n == 1) "1 minuto" else "$n minutos"

    private const val TODAY = "Hoy"

    private val weekdays = listOf("domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado")
    private val weekdaysShort = listOf("Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb")
    private val monthsShort = listOf("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")
    private val months = listOf(
        "enero", "febrero", "marzo", "abril", "mayo", "junio",
        "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
    )

    /** Sunday = 0, like the web. */
    private fun weekdayIndex(date: LocalDate): Int = if (date.dayOfWeek == DayOfWeek.SUNDAY) 0 else date.dayOfWeek.value

    /** «domingo», for «Te toca el domingo». */
    fun weekday(iso: String): String = parse(iso)?.let { weekdays[weekdayIndex(it)] } ?: ""

    /** The date leaf's three parts, as the web's `DateTile` draws them: («Dom», «29», «nov»). */
    fun leaf(iso: String): Triple<String, String, String> {
        val date = parse(iso) ?: return Triple("", "", "")
        return Triple(weekdaysShort[weekdayIndex(date)], date.dayOfMonth.toString(), monthsShort[date.monthValue - 1])
    }

    /** «domingo 29 de noviembre». */
    fun longLabel(iso: String): String {
        val date = parse(iso) ?: return iso
        return "${weekdays[weekdayIndex(date)]} ${date.dayOfMonth} de ${months[date.monthValue - 1]}"
    }

    /** «Noviembre 2026», the list's month headers. */
    fun monthHeader(iso: String): String {
        val date = parse(iso) ?: return ""
        return "${months[date.monthValue - 1].capitalizedFirst()} ${date.year}"
    }
}

/** «domingo 29 de noviembre» → «Domingo 29 de noviembre». */
fun String.capitalizedFirst(): String = if (isEmpty()) this else substring(0, 1).uppercase() + substring(1)

/** «Jaime», «Jaime y Luli», «Anel, Jaime y Luli»: the web's `joinNames`. */
fun joinNames(names: List<String>): String =
    if (names.size <= 1) names.firstOrNull().orEmpty() else names.dropLast(1).joinToString(", ") + " y " + names.last()

/** The services grouped by month, in order, for the list's section headers. */
data class ServiceMonth(val id: String, val title: String, val services: List<AppService>) {
    companion object {
        fun group(services: List<AppService>): List<ServiceMonth> {
            val months = mutableListOf<ServiceMonth>()
            for (service in services) {
                val key = service.date.take(7)
                val last = months.lastOrNull()
                if (last != null && last.id == key) {
                    months[months.size - 1] = last.copy(services = last.services + service)
                } else {
                    months.add(ServiceMonth(key, ServiceDay.monthHeader(service.date), listOf(service)))
                }
            }
            return months
        }
    }
}

/**
 * Inicio's greeting (the web's `homeGreeting`): «Hola, Frank» over «Te toca el domingo», the day in
 * green; the line under it says the rest when the card below is another service.
 */
data class HomeGreeting(
    val hello: String?,
    val lead: String,
    val day: String,
    val sub: String?,
    /** The service the greeting speaks of, so the page can tell whether it is the card below. */
    val serviceId: String?,
) {
    companion object {
        fun make(name: String?, today: String, services: List<AppService>): HomeGreeting {
            val first = name?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.takeIf { it.isNotEmpty() }
            val hello = first?.let { "Hola, $it" }
            val mine = services.firstOrNull { it.isMine }
            val days = mine?.let { ServiceDay.daysBetween(today, it.date) }
            if (mine == null || days == null) return HomeGreeting(hello, "Esta vez no te toca", "", null, null)
            val (lead, day) = when {
                days == 0 -> "Te toca " to "hoy"
                days == 1 -> "Te toca " to "mañana"
                days in 2..6 -> "Te toca el " to ServiceDay.weekday(mine.date)
                else -> "Te toca el " to "${ServiceDay.weekday(mine.date)} ${ServiceDay.leaf(mine.date).second}"
            }
            // An unknown kind reads like a special one (Fable review 2026-12-23): it names itself.
            val weekend = mine.kind != ServiceKind.Special && mine.kind != ServiceKind.Unknown
            val parts = mutableListOf<String>()
            if (!weekend) parts.add(mine.headline)
            if (mine.mySeats.isNotEmpty()) parts.add(mine.mySeats.joinToString(" · "))
            if (weekend && mine.time != null) parts.add(mine.time)
            if (days >= 2) parts.add("en $days días")
            if (mine.songs.isNotEmpty()) parts.add(if (mine.songs.size == 1) "1 canción" else "${mine.songs.size} canciones")
            return HomeGreeting(hello, lead, day, parts.joinToString(" · "), mine.id)
        }
    }
}

// Inicio's big card on a weekend with two services (the iPhone's `HomeHead`, API/Services.swift).

/**
 * The day the person chose on Inicio's big card. It lives only while the app stays open, and only for the day it was
 * chosen on: tomorrow the card opens by itself again.
 */
data class HomePick(val today: String, val id: String)

/**
 * Which service Inicio shows big. One at a time, always: when the next service is a Saturday with its Sunday the day
 * after, the two take turns on the same card and the person changes between them with one touch (Frank, 2026-12-29:
 * «verlos los dos al mismo tiempo se me hace muy apretado»).
 */
data class HomeHead(
    /** The Saturday and its Sunday, in that order; empty when there is nothing to choose and Inicio is as it always was. */
    val days: List<AppService>,
    /** The one the card opens on. */
    val opens: AppService?,
) {
    /** The service on the card: what the person chose today, while it is still one of the two; if not, [opens]. */
    fun shown(pick: HomePick?, today: String): AppService? {
        if (pick != null && pick.today == today) days.firstOrNull { it.id == pick.id }?.let { return it }
        return opens
    }

    /** «Después»: everything the card does not hold. The other day of the weekend is one touch away, so it is not said twice. */
    fun after(services: List<AppService>): List<AppService> = services.filter { !holds(it.id) }

    /** Whether the card holds this service, showing or one touch away. */
    fun holds(id: String?): Boolean {
        if (id == null) return false
        return if (days.isEmpty()) opens?.id == id else days.any { it.id == id }
    }

    /**
     * The card showing this service counts as «abrió el servicio» at once only for the one it opened on by itself. The
     * other day counts when the person stays on it ([STAY]) or touches something in it: changing day to look is not
     * having seen it. In seconds.
     */
    fun seenAfter(id: String): Double = if (id == opens?.id) 0.0 else STAY

    companion object {
        /** How long the person stays on the day they changed to before it counts as seen («Quién ya lo vio»). */
        const val STAY: Double = 4.0

        /**
         * [services] as the server sends them: from today on, in order.
         *
         * The two share the card only when the Saturday is the next service of all. A special service before them (a
         * Thursday) is the next one, big and alone as today, and the weekend waits in «Después». A second service on one
         * of the two days (a special on the Saturday night, another Sunday) stays in «Después» too: the card never holds
         * more than two.
         */
        fun make(services: List<AppService>): HomeHead {
            val next = services.firstOrNull() ?: return HomeHead(emptyList(), null)
            val sunday = if (next.kind == ServiceKind.Saturday) {
                services.firstOrNull { it.kind == ServiceKind.Sunday && ServiceDay.daysBetween(next.date, it.date) == 1 }
            } else {
                null
            }
            if (sunday == null) return HomeHead(emptyList(), next)
            // The one that is the person's, so the card is the service the greeting speaks of («Te toca el domingo»).
            // Both, or neither: the nearest.
            val opens = if (!next.isMine && sunday.isMine) sunday else next
            return HomeHead(listOf(next, sunday), opens)
        }

        /** What TalkBack says of one of the two days: «Sábado 2 de enero, 18:00, te toca». The whole day first. */
        fun spoken(day: AppService): String =
            listOfNotNull(ServiceDay.longLabel(day.date).capitalizedFirst(), day.time, if (day.isMine) "te toca" else null).joinToString(", ")

        /** The tab's own words: «SÁB 2». */
        fun tab(day: AppService): String {
            val (weekday, number, _) = ServiceDay.leaf(day.date)
            return "${weekday.uppercase()} $number"
        }
    }
}
