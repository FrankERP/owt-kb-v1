package com.owtbackstage.core

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// «Mi disponibilidad» (ADR-0091 M-D1), as on the iPhone: the days the signed-in person cannot serve, read whole
// and saved as CHANGES (each change a day's end state) to `/api/app/v1/me/availability`. The server applies them
// to a fresh read, so a repeat writes nothing and a change made elsewhere to another day is kept. This file is
// the wire and the pure rules; the state machine is `MyAvailabilityStore`.

// The read (D3)

@Serializable
data class MyAvailabilityDay(val date: String, val note: String? = null)

@Serializable
data class MyAvailabilityServiceDay(
    val date: String,
    /** `sun`, `sat`, `special`, `jovenes`, in the order the dots are drawn. */
    val tones: List<String> = emptyList(),
)

@Serializable
data class MyAvailabilityRead(
    val readAt: String,
    /** CDMX today and today + 365: the window a day can be marked in. */
    val today: String,
    val until: String,
    /** Every stored day, past included, sorted; `note` null = no reason. */
    val days: List<MyAvailabilityDay>,
    val services: List<MyAvailabilityServiceDay> = emptyList(),
    /** «el viernes es ensayo» (an Alabanza member). */
    val rehearsal: Boolean = false,
    /** «Quien planea en Jóvenes ve estos días, sin tu nota.» */
    val jovenesNotice: Boolean = false,
    val upcoming: Int = 0,
)

sealed interface MyAvailabilityReadOutcome {
    data class Loaded(val read: MyAvailabilityRead) : MyAvailabilityReadOutcome
    data object Failed : MyAvailabilityReadOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MyAvailabilityReadOutcome {
            if (status !in 200..299) return Failed
            return try {
                Loaded(BackstageJson.decodeFromString(MyAvailabilityRead.serializer(), body.decodeToString()))
            } catch (e: Exception) {
                Failed
            }
        }
    }
}

// The save (D4)

/** A pending day: removed, or marked with its reason untouched (`Keep`) or set (D5 «Values»). */
sealed interface DayEnd {
    data object Cleared : DayEnd
    data class Marked(val note: NoteValue) : DayEnd
}

sealed interface NoteValue {
    /** A mark the person did not annotate: sent with `note` absent, so a reason written elsewhere survives. */
    data object Keep : NoteValue
    /** The reason field as shown (`""` removes a stored reason). */
    data class Set(val text: String) : NoteValue
}

@Serializable
data class MyAvailabilityChange(
    val date: String,
    val marked: Boolean,
    /** Absent for a removal and for a `Keep` mark (the JSON leaves nulls out). */
    val note: String? = null,
) {
    companion object {
        fun of(date: String, end: DayEnd): MyAvailabilityChange = when (end) {
            DayEnd.Cleared -> MyAvailabilityChange(date, false, null)
            is DayEnd.Marked -> when (val v = end.note) {
                NoteValue.Keep -> MyAvailabilityChange(date, true, null)
                is NoteValue.Set -> MyAvailabilityChange(date, true, JSTrim.trim(v.text))
            }
        }
    }
}

@Serializable
data class MyAvailabilityBody(val changes: List<MyAvailabilityChange>) {
    /** Keys in the order the iPhone sorts them (`changes`; `date`, `marked`, `note`), so both send the same bytes. */
    fun encoded(): ByteArray = BackstageJson.encodeToString(serializer(), this).encodeToByteArray()

    companion object {
        /** The changes in date order (the same pending set always makes the same bytes). */
        fun of(ends: Map<String, DayEnd>): MyAvailabilityBody =
            MyAvailabilityBody(ends.keys.sorted().map { MyAvailabilityChange.of(it, ends.getValue(it)) })
    }
}

@Serializable
data class MyAvailabilitySaved(
    val ok: Boolean,
    val days: List<MyAvailabilityDay>,
    val upcoming: Int = 0,
    val droppedPast: List<String> = emptyList(),
    val droppedOutside: List<String> = emptyList(),
)

/** What a save's answer means (D5 «Outcomes», A2). Only the door's own JSON is KNOWN; anything else may still commit. */
sealed interface MyAvailabilitySaveOutcome {
    data class Saved(val saved: MyAvailabilitySaved) : MyAvailabilitySaveOutcome
    /** 400 `invalid_request`: a bug, not the person's input (the phone validates every note). */
    data object Invalid : MyAvailabilitySaveOutcome
    /** 409 `busy`: two conflicts in a row; nothing was written. */
    data object Busy : MyAvailabilitySaveOutcome
    /** 503 `temporarily_unavailable`: nothing was written. */
    data object Unavailable : MyAvailabilitySaveOutcome
    /** The guard's own 403/404 JSON: answered before any write. */
    data object Refused : MyAvailabilitySaveOutcome
    /** The request never left (no token): nothing was written. */
    data object NotSent : MyAvailabilitySaveOutcome
    /** No answer, a timeout, a 500, a 502/504, or any body that is not the door's: it may have landed. */
    data object Unknown : MyAvailabilitySaveOutcome

    @Serializable
    private data class Answer(val ok: Boolean? = null, val code: String? = null, val error: String? = null)

    companion object {
        fun from(status: Int, body: ByteArray): MyAvailabilitySaveOutcome {
            val text = body.decodeToString()
            val answer = try {
                BackstageJson.decodeFromString(Answer.serializer(), text)
            } catch (e: Exception) {
                null
            }
            return when (status) {
                200 -> {
                    val saved = try {
                        BackstageJson.decodeFromString(MyAvailabilitySaved.serializer(), text)
                    } catch (e: Exception) {
                        null
                    }
                    if (saved != null && saved.ok) Saved(saved) else Unknown
                }
                400 -> if (answer?.error == "invalid_request") Invalid else Unknown
                409 -> if (answer?.ok == false && answer.code == "busy") Busy else Unknown
                503 -> if (answer?.error == "temporarily_unavailable") Unavailable else Unknown
                403 -> if (answer?.error == "forbidden") Refused else Unknown
                404 -> if (answer?.error == "not_found") Refused else Unknown
                else -> Unknown
            }
        }
    }
}

// Pure rules

/**
 * JavaScript's `String.prototype.trim` set (Unicode `White_Space` plus U+FEFF, not U+0085), so the phone's length
 * check and equality match the server's (D5 «Trim»). Kotlin's own `trim()` would also cut U+0085 and miss U+FEFF.
 */
object JSTrim {
    fun isTrimmed(code: Int): Boolean = when (code) {
        0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF -> true
        in 0x2000..0x200A -> true
        else -> false
    }

    fun trim(text: String): String {
        var start = 0
        var end = text.length
        // Every trimmed character is one UTF-16 unit, so a surrogate is never cut in half.
        while (start < end && isTrimmed(text[start].code)) start++
        while (end > start && isTrimmed(text[end - 1].code)) end--
        return text.substring(start, end)
    }

    /** The server's length rule: UTF-16 units after trimming (a Kotlin String's own length). */
    fun length(text: String): Int = trim(text).length
}

/** Calendar arithmetic on `YYYY-MM-DD` strings: `LocalDate`, no time zone to shift (the dates are already CDMX days). */
object DayMath {
    const val MAX_NOTE = 2000

    data class YMD(val y: Int, val m: Int, val d: Int)

    fun parts(iso: String): YMD? {
        val p = iso.split("-")
        if (p.size != 3 || p[0].length != 4 || p[1].length != 2 || p[2].length != 2) return null
        val y = p[0].toIntOrNull() ?: return null
        val m = p[1].toIntOrNull() ?: return null
        val d = p[2].toIntOrNull() ?: return null
        return YMD(y, m, d)
    }

    fun date(iso: String): LocalDate? {
        val p = parts(iso) ?: return null
        return try {
            LocalDate.of(p.y, p.m, p.d)
        } catch (e: Exception) {
            null
        }
    }

    /** A real calendar day (2026-02-30 is not). */
    fun isRealDay(iso: String): Boolean = date(iso) != null

    fun add(iso: String, days: Int): String = date(iso)?.plusDays(days.toLong())?.toString() ?: iso

    /** Monday = 0 … Sunday = 6. */
    fun weekday(iso: String): Int = (date(iso)?.dayOfWeek?.value ?: 1) - 1

    /** Every day from [from] to [to] inclusive (empty when reversed; at most 400). */
    fun run(from: String, to: String): List<String> {
        if (from > to) return emptyList()
        val out = mutableListOf<String>()
        var day = from
        while (day <= to && out.size < 400) {
            out.add(day)
            val next = add(day, 1)
            if (next == day) break
            day = next
        }
        return out
    }

    private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

    /** Today in Mexico City from the phone's clock. */
    fun cdmxToday(millis: Long): String = Instant.ofEpochMilli(millis).atZone(CDMX).toLocalDate().toString()

    /** The first [count] dates of a weekday on or after [today] (the «A partir del» chips). */
    fun firstDates(weekday: Int, count: Int, today: String): List<String> {
        var day = today
        var guard = 0
        while (weekday(day) != weekday && guard < 7) {
            day = add(day, 1)
            guard++
        }
        return (0 until count).map { add(day, 7 * it) }
    }

    /** «Repetir»: from [start], every [weeks] weeks, through [until] inclusive (the web's `applyRecurring`). */
    fun series(start: String, weeks: Int, until: String): List<String> {
        val out = mutableListOf<String>()
        var day = start
        while (day <= until && out.size < 400) {
            out.add(day)
            val next = add(day, 7 * maxOf(1, weeks))
            if (next == day) break
            day = next
        }
        return out
    }

    /** The twelve months shown, from today's: `YYYY-MM`. */
    fun months(today: String, count: Int = 12): List<String> {
        val p = parts(today) ?: return emptyList()
        return (0 until count).map { i ->
            val total = (p.m - 1) + i
            "%04d-%02d".format(p.y + total / 12, total % 12 + 1)
        }
    }

    val monthNames = listOf("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre")
    val weekdayNames = listOf("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")

    private fun valid(p: YMD?): YMD? = p?.takeIf { it.m in 1..12 }

    /** «Sábado 12 de diciembre». */
    fun dayLabel(iso: String): String {
        val p = valid(parts(iso)) ?: return iso
        return "${weekdayNames[weekday(iso)].capitalizedFirst()} ${p.d} de ${monthNames[p.m - 1]}"
    }

    /** «12 de diciembre», with the year when [withYear]. */
    fun shortLabel(iso: String, withYear: Boolean = false): String {
        val p = valid(parts(iso)) ?: return iso
        return if (withYear) "${p.d} de ${monthNames[p.m - 1]} de ${p.y}" else "${p.d} de ${monthNames[p.m - 1]}"
    }

    /** «13 dic». */
    fun chipLabel(iso: String): String {
        val p = valid(parts(iso)) ?: return iso
        return "${p.d} ${monthNames[p.m - 1].take(3)}"
    }

    /** The web's `rangeLabel`: «Del 12 al 15 de diciembre» / «Del 30 de octubre al 1 de noviembre». */
    fun rangeLabel(from: String, to: String): String {
        val a = valid(parts(from))
        val b = valid(parts(to))
        if (from == to || a == null || b == null) return dayLabel(from)
        if (a.y == b.y && a.m == b.m) return "Del ${a.d} al ${b.d} de ${monthNames[b.m - 1]}"
        if (a.y == b.y) return "Del ${a.d} de ${monthNames[a.m - 1]} al ${b.d} de ${monthNames[b.m - 1]}"
        return "Del ${a.d} de ${monthNames[a.m - 1]} de ${a.y} al ${b.d} de ${monthNames[b.m - 1]} de ${b.y}"
    }

    /** «14 y 21 de diciembre» / «14 de diciembre, 3 y 5 de enero»: at most [limit], then «y N más». */
    fun listLabel(dates: List<String>, limit: Int = 5): String {
        val shown = dates.sorted().take(limit)
        val months = mutableListOf<Int>()
        val daysByMonth = mutableListOf<MutableList<Int>>()
        for (iso in shown) {
            val p = valid(parts(iso)) ?: continue
            if (months.lastOrNull() == p.m) {
                daysByMonth.last().add(p.d)
            } else {
                months.add(p.m)
                daysByMonth.add(mutableListOf(p.d))
            }
        }
        val pieces = months.mapIndexed { i, m ->
            val nums = daysByMonth[i].map { it.toString() }
            val joined = if (nums.size > 1) nums.dropLast(1).joinToString(", ") + " y " + nums.last() else nums.firstOrNull().orEmpty()
            "$joined de ${monthNames[m - 1]}"
        }
        val text = pieces.joinToString(", ")
        val extra = dates.size - shown.size
        return if (extra > 0) "$text y $extra más" else text
    }
}

/** Whether a tap may save a day by itself. */
object MyAvailabilityTapRule {
    /**
     * The server tells the admins (mail and push) the moment someone marks a day they are seated on, and undoing cannot
     * call that back: such a day asks first, in its sheet. [services] is Inicio's list: where it reaches the day, only the
     * days with a seat of the person's own ask; anywhere else, any day with a service.
     */
    fun asks(date: String, tones: List<String>, services: List<AppService>): Boolean {
        if (tones.all { it == "jovenes" }) return false
        val known = services.filter { it.date == date }
        return known.isEmpty() || known.any { it.isMine }
    }
}

/** The phone's own words, the iPhone's. */
object MyAvailabilityCopy {
    const val TITLE = "Mi disponibilidad"
    const val ENTRY_SUBTITLE = "Los días que no puedes servir"
    const val NOT_SAVED = "No se pudo guardar."
    const val UNCONFIRMED = "No pudimos confirmar el guardado."
    const val INVALID = "No se pudo enviar. Actualiza la app o avísale a un administrador."
    const val CONFIRMING = "Confirmando el guardado anterior…"
    const val SAVED = "Guardado"
    const val READ_FAILED = "No se pudo cargar tu disponibilidad. No sabemos qué días tienes marcados."
    const val JOVENES_NOTICE = "Quien planea en Jóvenes ve estos días, sin tu nota."
    const val HINT = "Toca un día para marcar que no puedes; se guarda solo. Tócalo otra vez para escribir la razón o quitarlo."
    const val TOO_LONG = "Máximo 2 000 caracteres"

    fun days(n: Int) = if (n == 1) "1 día marcado" else "$n días marcados"
    fun changes(n: Int) = if (n == 1) "1 cambio sin guardar" else "$n cambios sin guardar"
    /** The line beside «Deshacer»: one tapped day by its date, several by how many; it says «marcado» only once saved. */
    fun taps(taps: List<QuickTap>, saving: Boolean): String {
        val one = taps.singleOrNull()
        return when {
            one != null -> {
                val day = DayMath.shortLabel(one.date)
                if (saving) "Guardando el $day…" else if (one.was == null) "Marcaste el $day" else "Quitaste el $day"
            }
            saving -> "Guardando ${taps.size} días…"
            taps.all { it.was == null } -> "${taps.size} días marcados"
            taps.all { it.was != null } -> "${taps.size} días quitados"
            else -> "${taps.size} días cambiados"
        }
    }

    /** Tapped days (or their «Deshacer») that could not be saved, and what they went back to. */
    fun wentBack(marks: List<String>, removals: List<String>): String {
        fun line(dates: List<String>, one: String, more: String) =
            if (dates.isEmpty()) null else "${DayMath.listLabel(dates).capitalizedFirst()} ${if (dates.size == 1) one else more}."
        return listOfNotNull(NOT_SAVED, line(marks, "sigue sin marcar", "siguen sin marcar"), line(removals, "sigue marcado", "siguen marcados")).joinToString(" ")
    }

    fun pastDropped(n: Int) = if (n == 1) "1 cambio era de un día que ya pasó." else "$n cambios eran de días que ya pasaron."
    fun droppedPast(n: Int) =
        if (n == 1) "1 cambio no se aplicó porque ese día ya pasó." else "$n cambios no se aplicaron porque esos días ya pasaron."

    fun droppedOutside(n: Int) = if (n == 1) {
        "1 cambio no se aplicó porque está fuera de los próximos 12 meses."
    } else {
        "$n cambios no se aplicaron porque están fuera de los próximos 12 meses."
    }

    /** «Guardado. Además cambiaron 2 días desde otro lugar: 14 y 21 de diciembre.» */
    fun merged(dates: List<String>, afterSave: Boolean): String {
        val n = dates.size
        val lead = if (n == 1) "cambió 1 día desde otro lugar" else "cambiaron $n días desde otro lugar"
        val body = "$lead: ${DayMath.listLabel(dates)}."
        return if (afterSave) "Guardado. Además $body" else body.capitalizedFirst()
    }

    fun staleLine(time: String) = "No se pudo actualizar. Lo que ves es de las $time."
}
