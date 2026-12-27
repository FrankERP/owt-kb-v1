package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// The Calendario tab (N-C1): the web's `/schedule`, as on the iPhone. A three-month window that starts at any
// month (`?month=` on the services, Kids and Jóvenes doors), Agenda and Mes, the «Ministerio» filter for someone
// in Kids or Jóvenes too, the count line and the legend. Everything here is pure: the controller reads, the
// screens draw.

// The wire: only what the Calendario draws. The full Kids and Jóvenes pages come later and read more.

@Serializable
data class KidsMemberSeat(
    val seat: String,
    val label: String,
    /** The pair's name, or null for «Sin asignar». */
    val pair: String? = null,
    val mine: Boolean = false,
)

@Serializable
data class KidsMemberSunday(
    val date: String,
    /** The viewer's seats that Sunday, as labels («RG Medianos»). */
    val mine: List<String> = emptyList(),
    val seats: List<KidsMemberSeat> = emptyList(),
)

@Serializable
data class KidsMemberBody(val today: String, val canPlan: Boolean = false, val sundays: List<KidsMemberSunday> = emptyList())

@Serializable
data class JovenesSeat(
    val key: String,
    val label: String,
    val name: String? = null,
    val photo: String? = null,
    val mine: Boolean = false,
)

@Serializable
data class JovenesAudience(val key: String, val label: String, val monogram: String? = null)

@Serializable
data class JovenesPerson(val name: String? = null, val photo: String? = null, val mine: Boolean = false)

@Serializable
data class JovenesSong(val title: String, val key: String? = null)

/** A program line: a fixed part (`part`) or a free line. */
@Serializable
data class JovenesStep(
    val key: String,
    val label: String,
    val name: String? = null,
    val photo: String? = null,
    val mine: Boolean = false,
    val note: String? = null,
    val part: String? = null,
    val people: List<JovenesPerson> = emptyList(),
    /** The music chip in words, or null. */
    val music: String? = null,
    val helpers: String? = null,
    /** Alabanza only: the Saturday's songs; null when none are published. */
    val songs: List<JovenesSong>? = null,
    /** A part of the reader's that still owes something: «Llenar mi parte» rather than «Editar mi parte». */
    val pending: Boolean = false,
) {
    /** The reader is one of this fixed part's people. */
    val isMyPart: Boolean get() = part != null && people.any { it.mine }

    /**
     * Everyone the step names. The server fills `people` for a part or for several people; one person on a free line
     * comes only as the step's own `name`.
     */
    val everyone: List<JovenesPerson>
        get() = when {
            people.isNotEmpty() -> people
            part == null && name != null -> listOf(JovenesPerson(name, photo, mine))
            else -> emptyList()
        }
}

/** A part the reader may fill: their own, or (an editor of the program) anyone's. */
@Serializable
data class JovenesForm(
    val part: String,
    val label: String,
    val mine: Boolean = false,
    val who: String? = null,
    val note: String? = null,
    /** `track`, `alabanza`, or null. */
    val music: String? = null,
    val helpers: String? = null,
    /** It still lacks what the reminder emails ask for (the server's one rule). */
    val owes: Boolean = false,
) {
    val values: JovenesPartValues get() = JovenesPartValues(note.orEmpty(), music, helpers.orEmpty()).trimmed
}

@Serializable
data class JovenesMeeting(
    val token: String,
    /** The revision a form sends; null when the meeting has no form for this reader. */
    val rev: String? = null,
    val date: String,
    val time: String? = null,
    val arrival: String? = null,
    val place: String? = null,
    val heading: String,
    val published: Boolean = false,
    val audience: List<JovenesAudience> = emptyList(),
    val seats: List<JovenesSeat> = emptyList(),
    val program: List<JovenesStep> = emptyList(),
    val notes: String? = null,
    /** What the reader holds there («Encargado», «Oración»). */
    val mine: List<String> = emptyList(),
    val editsProgram: Boolean = false,
    val programEditable: Boolean = false,
    val forms: List<JovenesForm> = emptyList(),
) {
    val isMine: Boolean get() = mine.isNotEmpty()
    /** «Tu parte» first, then the parts the reader fills for someone else. */
    val myForms: List<JovenesForm> get() = forms.filter { it.mine }
    val othersForms: List<JovenesForm> get() = forms.filterNot { it.mine }
}

@Serializable
data class JovenesLede(val count: String = "", val mine: String? = null)

@Serializable
data class JovenesGroup(val id: String, val name: String, val monogram: String)

@Serializable
data class JovenesMusicChoice(
    val value: String,
    /** The segment's words («Track»). */
    val short: String,
    /** The full words, for TalkBack («Con track»). */
    val option: String,
    /** What the program step shows once chosen («Pide alabanza»). */
    val chip: String,
)

/** One fixed part's form words, from the server's one table. */
@Serializable
data class JovenesPartWords(
    val id: String,
    val label: String,
    val ask: String = "",
    val noteLabel: String = "Nota",
    val notePlaceholder: String = "",
    val noteLimit: Int = 300,
    val helpers: Boolean = false,
    val helpersLabel: String = "",
    val helpersPlaceholder: String = "",
    val helpersLimit: Int = 120,
    val musicLabel: String = "Música",
    val music: List<JovenesMusicChoice>? = null,
)

@Serializable
data class JovenesFilter(val value: String, val label: String, val count: Int = 0)

/** Inicio's sections, by token, for the server's `today` (the web's `homeSections`). */
@Serializable
data class JovenesHomeSections(
    val next: String? = null,
    val upcoming: List<String> = emptyList(),
    val later: Int = 0,
    val turns: List<String> = emptyList(),
    val turnsTotal: Int = 0,
    val previous: String? = null,
)

@Serializable
data class JovenesBody(
    val today: String,
    val plans: Boolean = false,
    val lede: JovenesLede = JovenesLede(),
    val groups: List<JovenesGroup> = emptyList(),
    val parts: List<JovenesPartWords> = emptyList(),
    val filters: List<JovenesFilter> = emptyList(),
    val home: JovenesHomeSections = JovenesHomeSections(),
    val meetings: List<JovenesMeeting> = emptyList(),
) {
    fun meeting(token: String): JovenesMeeting? = meetings.firstOrNull { it.token == token }
    fun words(part: String): JovenesPartWords? = parts.firstOrNull { it.id == part }
}

/** One read of a ministry's door: 403/404 = not there (or the door not open yet); anything unreadable = failed. */
sealed interface CalendarRead<out T> {
    data class Loaded<T>(val body: T) : CalendarRead<T>
    data object NoAccess : CalendarRead<Nothing>
    /** Offline, 503, or an answer the app cannot read: its own state, never an empty list. */
    data object Failed : CalendarRead<Nothing>

    companion object {
        fun <T> from(status: Int, body: ByteArray, deserializer: KSerializer<T>): CalendarRead<T> = when (status) {
            200 -> try {
                Loaded(BackstageJson.decodeFromString(deserializer, body.decodeToString()))
            } catch (e: Exception) {
                Failed
            }
            403, 404 -> NoAccess
            else -> Failed
        }
    }
}

/** A day's colour (the web's `TONE_RAIL`). Green is «Te toca», never a tone. */
enum class CalendarTone(val label: String) {
    Saturday("Sábado"),
    Sunday("Domingo"),
    Special("Especial"),
    Kids("Oasis Kids"),
    Jovenes("Jóvenes"),
}

/** The «Ministerio» filter (the web's `calendarViewOptions`), offered only to someone with another ministry's days. */
enum class CalendarMinistry(val label: String) {
    All("Todos"),
    Worship("Alabanza"),
    Kids("Oasis Kids"),
    Jovenes("Jóvenes"),
    ;

    companion object {
        /** The options for the ministries this person has beside Alabanza; empty = no filter. */
        fun options(kids: Boolean, jovenes: Boolean): List<CalendarMinistry> {
            if (!kids && !jovenes) return emptyList()
            return listOf(All, Worship) + (if (kids) listOf(Kids) else emptyList()) + (if (jovenes) listOf(Jovenes) else emptyList())
        }

        /** A remembered value that is no longer offered reads as «Todos». */
        fun valid(value: CalendarMinistry, options: List<CalendarMinistry>): CalendarMinistry = if (value in options) value else All
    }
}

/** One day's entry: a worship service, an Oasis Kids Sunday, or a Jóvenes meeting. */
sealed interface CalendarEntry {
    val id: String
    val date: String
    /** `HH:mm` where the entry has one. */
    val time: String?
    /** The reader serves there (decided on the server by member id). */
    val isMine: Boolean
    val ministry: CalendarMinistry
    val tone: CalendarTone
    /** The entry's name in a day's spoken label. */
    val spoken: String

    data class Service(val service: AppService) : CalendarEntry {
        override val id get() = "s-${service.id}"
        override val date get() = service.date
        override val time get() = service.time
        override val isMine get() = service.isMine
        override val ministry get() = CalendarMinistry.Worship
        override val tone get() = when (service.kind) {
            ServiceKind.Sunday -> CalendarTone.Sunday
            ServiceKind.Saturday -> CalendarTone.Saturday
            // A kind this build does not know is drawn like a special service (Fable review 2026-12-23).
            ServiceKind.Special, ServiceKind.Unknown -> CalendarTone.Special
        }
        override val spoken get() = service.title
    }

    data class Kids(val sunday: KidsMemberSunday) : CalendarEntry {
        override val id get() = "k-${sunday.date}"
        override val date get() = sunday.date
        override val time: String? get() = null
        override val isMine get() = sunday.mine.isNotEmpty()
        override val ministry get() = CalendarMinistry.Kids
        override val tone get() = CalendarTone.Kids
        override val spoken get() = "Oasis Kids"
    }

    data class Jovenes(val meeting: JovenesMeeting) : CalendarEntry {
        override val id get() = "j-${meeting.token}"
        override val date get() = meeting.date
        override val time get() = meeting.time
        override val isMine get() = meeting.isMine
        override val ministry get() = CalendarMinistry.Jovenes
        override val tone get() = CalendarTone.Jovenes
        override val spoken get() = meeting.heading
    }
}

/** One window's answer: the services always; Kids and Jóvenes only for their members (null = not asked). */
data class CalendarWindow(
    val month: String,
    val today: String,
    val services: List<AppService>,
    val kids: List<KidsMemberSunday>? = null,
    val jovenes: List<JovenesMeeting>? = null,
    /** A ministry asked for and not read (offline, 503): said under the calendar, never «no meetings». */
    val kidsFailed: Boolean = false,
    val jovenesFailed: Boolean = false,
) {
    /** Every entry, filtered, in date order (a day's specials and meetings by time, untimed first). */
    fun entries(filter: CalendarMinistry): List<CalendarEntry> {
        var out: List<CalendarEntry> = services.map { CalendarEntry.Service(it) } +
            kids.orEmpty().map { CalendarEntry.Kids(it) } +
            jovenes.orEmpty().filter { it.published }.map { CalendarEntry.Jovenes(it) }
        if (filter != CalendarMinistry.All) out = out.filter { it.ministry == filter }
        // One day reads as the web's: Alabanza, then Oasis Kids (no time), then Jóvenes; by time within each.
        // `sortedWith` is stable, so equal entries keep the order they came in.
        return out.sortedWith(compareBy<CalendarEntry>({ it.date }, { rank(it) }, { it.time ?: "" }))
    }

    private fun rank(entry: CalendarEntry): Int = when (entry) {
        is CalendarEntry.Service -> 0
        is CalendarEntry.Kids -> 1
        is CalendarEntry.Jovenes -> 2
    }
}

/**
 * What was chosen in a tablet's Calendario, to stand beside the list (the iPhone's `CalendarPick`): a day of «Mes», or
 * one entry by its [CalendarEntry.id]. [wire] keeps it in the saved state across a rotation.
 */
sealed interface CalendarPick {
    data class Day(val date: String) : CalendarPick
    data class Entry(val id: String) : CalendarPick

    val wire: String
        get() = when (this) {
            is Day -> "d:$date"
            is Entry -> "e:$id"
        }

    companion object {
        /** A service's entry, or a Jóvenes meeting's, by the same id the list gives it ([CalendarEntry.id]). */
        fun service(roleId: String): CalendarPick = Entry("s-$roleId")
        fun meeting(token: String): CalendarPick = Entry("j-$token")

        fun from(wire: String?): CalendarPick? = when {
            wire == null -> null
            wire.startsWith("d:") && wire.length > 2 -> Day(wire.drop(2))
            wire.startsWith("e:") && wire.length > 2 -> Entry(wire.drop(2))
            else -> null
        }
    }
}

object CalendarMath {
    const val WINDOW_MONTHS = 3
    const val MIN_YEAR = 2000
    const val MAX_YEAR = 2100

    /**
     * The entries beside the list (the iPhone's `CalendarMath.beside`): the chosen one, the chosen day's, or, with nothing
     * chosen (or nothing left of it in this window and filter), the next day that has any; past the last one, that one.
     * Never what the list does not hold.
     */
    fun beside(pick: CalendarPick?, entries: List<CalendarEntry>, today: String): List<CalendarEntry> {
        when (pick) {
            is CalendarPick.Entry -> entries.firstOrNull { it.id == pick.id }?.let { return listOf(it) }
            is CalendarPick.Day -> entries.filter { it.date == pick.date }.takeIf { it.isNotEmpty() }?.let { return it }
            null -> Unit
        }
        val next = entries.firstOrNull { it.date >= today } ?: entries.lastOrNull() ?: return emptyList()
        return entries.filter { it.date == next.date }
    }

    /**
     * Whether what [beside] answered counts as opened («Quién ya lo vio»): it was chosen, or it is what comes next from
     * today. What another month shows by itself was opened by nobody.
     */
    fun opened(pick: CalendarPick?, shown: List<CalendarEntry>, window: CalendarWindow): Boolean {
        val first = shown.firstOrNull() ?: return false
        return when {
            pick is CalendarPick.Entry && pick.id == first.id -> true
            pick is CalendarPick.Day && pick.date == first.date -> true
            else -> window.month == window.today.take(7) && first.date >= window.today
        }
    }

    val monthNames = listOf(
        "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
        "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
    )

    /** `YYYY-MM` plus whole months. */
    fun addMonths(month: String, by: Int): String {
        val y = month.take(4).toIntOrNull() ?: 2000
        val m = month.drop(5).take(2).toIntOrNull() ?: 1
        val total = y * 12 + (m - 1) + by
        return "%04d-%02d".format(Math.floorDiv(total, 12), Math.floorMod(total, 12) + 1)
    }

    /** The window's three months, from the anchor. */
    fun months(anchor: String): List<String> = (0 until WINDOW_MONTHS).map { addMonths(anchor, it) }

    fun monthName(month: String): String {
        val m = month.takeLast(2).toIntOrNull() ?: 1
        return monthNames[(m - 1).coerceIn(0, 11)]
    }

    /** «Diciembre 2026». */
    fun monthTitle(month: String): String = "${monthName(month)} ${month.take(4)}"

    /** A `YYYY-MM` the doors accept (the web's `parseMonthParam`). */
    fun isValid(month: String): Boolean {
        val parts = month.split("-")
        if (parts.size != 2 || parts[0].length != 4 || parts[1].length != 2) return false
        val y = parts[0].toIntOrNull() ?: return false
        val m = parts[1].toIntOrNull() ?: return false
        return y in MIN_YEAR..MAX_YEAR && m in 1..12
    }

    data class CountLine(val services: String, val mine: String?)

    /**
     * The header's line (the web's `calendarCountLine`): in today's month the entries still ahead in the window
     * («8 servicios por venir»), in a browsed month that month's («8 servicios»); and «te toca en N», or null.
     */
    fun countLine(entries: List<CalendarEntry>, anchor: String, today: String): CountLine {
        val current = anchor == today.take(7)
        val counted = entries.filter { if (current) it.date >= today else it.date.startsWith(anchor) }
        val n = counted.size
        val mine = counted.count { it.isMine }
        val services = if (n == 0) {
            if (current) "Sin servicios por venir" else "Sin servicios"
        } else {
            (if (n == 1) "1 servicio" else "$n servicios") + if (current) " por venir" else ""
        }
        return CountLine(services, if (mine > 0) "te toca en $mine" else null)
    }

    data class AgendaMonth(val id: String, val title: String, val entries: List<CalendarEntry>)

    data class Agenda(val months: List<AgendaMonth>, val past: Int)

    /** The agenda's rows by month, and how many entries are already past (folded in today's month). */
    fun agenda(entries: List<CalendarEntry>, today: String, showPast: Boolean): Agenda {
        val past = entries.count { it.date < today }
        val shown = if (showPast) entries else entries.filter { it.date >= today }
        val out = mutableListOf<AgendaMonth>()
        for (entry in shown) {
            val key = entry.date.take(7)
            val last = out.lastOrNull()
            if (last != null && last.id == key) {
                out[out.size - 1] = last.copy(entries = last.entries + entry)
            } else {
                out.add(AgendaMonth(key, ServiceDay.monthHeader(entry.date), listOf(entry)))
            }
        }
        return Agenda(out, past)
    }

    /** A day on the month grid: its dots (one per entry, by tone), and whether the reader serves. */
    data class DayMark(val tones: List<CalendarTone> = emptyList(), val mine: Boolean = false, val labels: List<String> = emptyList())

    fun dayMarks(entries: List<CalendarEntry>): Map<String, DayMark> {
        val out = LinkedHashMap<String, DayMark>()
        for (e in entries) {
            val mark = out[e.date] ?: DayMark()
            out[e.date] = DayMark(mark.tones + e.tone, mark.mine || e.isMine, mark.labels + e.spoken)
        }
        return out
    }

    data class Legend(val tones: List<CalendarTone>, val mine: Boolean)

    /** The legend's dots: only the tones the window shows, in the week's order, then «Te toca» when the reader serves. */
    fun legend(entries: List<CalendarEntry>): Legend {
        val shown = entries.map { it.tone }.toSet()
        return Legend(CalendarTone.entries.filter { it in shown }, entries.any { it.isMine })
    }

    /**
     * A month's grid, Monday first: rows of seven, null for the blanks before the first and after the last day.
     */
    fun grid(month: String): List<List<String?>> {
        val first = ServiceDay.parse("$month-01") ?: return emptyList()
        val lead = first.dayOfWeek.value - 1
        val days = first.lengthOfMonth()
        val cells = MutableList<String?>(lead) { null }
        for (d in 1..days) cells.add("%s-%02d".format(month, d))
        while (cells.size % 7 != 0) cells.add(null)
        return cells.chunked(7)
    }

    /** «No hay servicios en Diciembre – Febrero 2027» (years on each side when they differ). */
    fun emptyWindow(anchor: String): String {
        val last = addMonths(anchor, WINDOW_MONTHS - 1)
        val span = if (anchor.take(4) == last.take(4)) {
            "${monthName(anchor)} – ${monthName(last)} ${last.take(4)}"
        } else {
            "${monthName(anchor)} ${anchor.take(4)} – ${monthName(last)} ${last.take(4)}"
        }
        return "No hay servicios en $span."
    }

    /** «Ver 1 anterior de este mes», «Ver 3 anteriores de este mes», «Ocultar los anteriores». */
    fun pastToggle(past: Int, showing: Boolean): String = when {
        showing -> "Ocultar los anteriores"
        past == 1 -> "Ver 1 anterior de este mes"
        else -> "Ver $past anteriores de este mes"
    }
}

// The Kids card's words («Domingo 14 de diciembre», «Te toca — RG Medianos») are in [KidsCopy] (KidsPlanner.kt).

/** «Hoy», «Mañana», «En N días», «Hace 1 día», «Hace N días»: Jóvenes counts both ways. */
fun jovenesCountdown(today: String, date: String): String? {
    val days = ServiceDay.daysBetween(today, date) ?: return null
    return when {
        days == 0 -> "Hoy"
        days == 1 -> "Mañana"
        days == -1 -> "Hace 1 día"
        days < 0 -> "Hace ${-days} días"
        else -> "En $days días"
    }
}

/** [jovenesCountdown] with the day itself by the hour, in a service's own words ([ServiceDay.countdown]). */
fun jovenesCountdown(today: String, date: String, time: String?, nowMillis: Long): ServiceDay.Countdown? =
    if (ServiceDay.daysBetween(today, date) == 0) ServiceDay.countdown(today, date, time, nowMillis) else jovenesCountdown(today, date)?.let { ServiceDay.Countdown(it) }
