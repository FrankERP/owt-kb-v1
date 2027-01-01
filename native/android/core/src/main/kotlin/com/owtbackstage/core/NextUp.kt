package com.owtbackstage.core

import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.math.sqrt

// What the home screen's three widgets say («Tu próximo servicio», «Setlist», «Tus fechas»). The app's own part only draws it.

/**
 * What there is to show: the person's own services from the next one on, or one sentence. Read from the copy the phone
 * already keeps to open with no signal ([LaunchSnapshot]), so the widgets put nothing more on disk and empty with it when
 * the session ends. Only published services are in that copy, and nobody else's name, note or message leaves it for here:
 * [Service] and [Song] have no place to put one.
 */
sealed interface NextUp {
    /** One sentence. [more] is a second one, where there is room; [opens]: with «Abrir» under it. */
    data class Words(val text: String, val more: String? = null, val opens: Boolean = false) : NextUp

    /** At least one, in order. */
    data class Mine(val services: List<Service>) : NextUp {
        val next: Service get() = services.first()

        /**
         * The Saturday and its Sunday when the person serves on both and the Saturday is the next one; empty otherwise.
         * Inicio's own rule ([HomeHead]): a special service before them is the next one, alone.
         */
        val weekend: List<Service>
            get() {
                val saturday = next.takeIf { it.kind == ServiceKind.Saturday } ?: return emptyList()
                val sunday = services.firstOrNull { it.kind == ServiceKind.Sunday && it.days == saturday.days + 1 } ?: return emptyList()
                return listOf(saturday, sunday)
            }

        /** The service whose songs are showing: the day chosen while it is one of this weekend's two, else the next. */
        fun setlist(chosen: String?): Service = weekend.firstOrNull { it.date == chosen } ?: next
    }

    data class Service(
        val id: String,
        val kind: ServiceKind,
        val date: String,
        /** Calendar days from Mexico City's today. */
        val days: Int,
        /** «En 6 días». By days and never by the hour: a widget is redrawn every half hour at most. */
        val countdown: String,
        val time: String?,
        /** Only a service with a name of its own: «Domingo» beside a Sunday is the day twice. */
        val title: String?,
        val seats: List<String>,
        val songs: List<Song>,
    ) {
        /** Over a fader: «6 días». */
        val away: String get() = countdown.removePrefix("En ")

        /** «Tú · BGV», or «Te toca» for a seat with no name. */
        val seat: String get() = if (seats.isEmpty()) NO_SEAT else "Tú · " + seats.joinToString(", ")

        /** The seat under a narrow fader, where «Tú» is understood: «EG», each of two on its line, and from three on «Lead» over «+2 más». */
        val narrowSeat: List<String>
            get() = when (seats.size) {
                0 -> listOf(NO_SEAT)
                1 -> seats[0].split(": ", limit = 2)
                2 -> seats.map { it.substringAfter(": ") }
                else -> listOf(seats[0].substringAfter(": "), "+${seats.size - 1} más")
            }

        /** Where a tap opens: the address a push for this service carries ([NoticeRoute]), and one of its songs by its place. */
        val path: String get() = "/?service=" + URLEncoder.encode(id, "UTF-8")
        fun path(song: Song): String =
            if (song.slug == null) path else path + "&song=" + URLEncoder.encode(song.slug, "UTF-8") + "&place=" + (song.number - 1)

        /** One sentence for TalkBack: «Domingo 3 de enero, en 6 días, a las 11:00, te toca Lead y Acústica». */
        val spoken: String
            get() = listOfNotNull(
                ServiceDay.longLabel(date).capitalizedFirst(),
                title,
                countdown.replaceFirstChar(Char::lowercase),
                time?.let { "a las $it" },
                if (seats.isEmpty()) "te toca" else "te toca " + joinNames(seats),
            ).joinToString(", ")
    }

    data class Song(
        /** Its place in the set, from 1. */
        val number: Int,
        val slug: String?,
        val title: String,
        val artist: String?,
        val bpm: Int?,
        val key: String?,
        /** It is part of a medley, and it goes on from the one before. */
        val medley: Boolean,
        val follows: Boolean,
    ) {
        /** Under the title: «Medley · Trío Alameda · 76 bpm». */
        val line: String get() = listOfNotNull("Medley".takeIf { medley }, artist, bpm?.let { "$it bpm" }).joinToString(" · ")
        val spoken: String
            get() = listOfNotNull(
                "$number, $title", key?.let { "tono ${Transpose.spoken(it)}" }, bpm?.let { "$it bpm" }, artist,
                if (follows) "sigue en el medley" else if (medley) "abre un medley" else null,
            ).joinToString(", ")
    }

    companion object {
        const val NOT_READ = "Abre Backstage para ver tu próximo servicio"
        const val NOT_IN_WORSHIP = "Aquí aparece tu próximo servicio de Alabanza"
        const val NONE = "No tienes servicios próximos"
        const val NONE_MORE = "Cuando te toque, aparece aquí."
        const val OPEN = "Abrir"
        const val NO_SETLIST = "Aún no hay setlist"
        const val NO_SETLIST_MORE = "Aparece aquí en cuanto lo publiquen."
        const val NO_MORE_DATES = "No hay más fechas publicadas."
        private const val NO_SEAT = "Te toca"

        /** With the app unopened this long the team has changed without this phone knowing: better to say nothing of it. */
        private const val OLD_DAYS = 14L

        /** [kept] null: signed out, or nothing kept yet. */
        fun from(kept: LaunchSnapshot?, now: Long): NextUp {
            val closed = Words(NOT_READ, opens = true)
            if (kept == null) return closed
            if (kept.notInWorship) return Words(NOT_IN_WORSHIP)
            val (today, services) = kept.shownServices(AppController.cdmxDay(now)) ?: return closed
            val read = kept.servicesSavedAt ?: return closed
            if (TimeUnit.MILLISECONDS.toDays(now - read) >= OLD_DAYS) return closed
            val mine = services.filter { it.isMine }.mapNotNull { service(it, today) }
                // One with no hour lasts its whole day: first, as the list brings it, it would hide the one that has its own.
                .sortedWith(compareBy<Service>({ it.date }, { it.time == null }))
            return if (mine.isEmpty()) Words(NONE, NONE_MORE) else Mine(mine)
        }

        private fun service(service: AppService, today: String): Service? {
            val weekend = service.kind == ServiceKind.Sunday || service.kind == ServiceKind.Saturday
            return Service(
                id = service.id,
                kind = service.kind,
                date = service.date.take(10),
                days = ServiceDay.daysBetween(today, service.date) ?: return null,
                countdown = ServiceDay.countdown(today, service.date) ?: return null,
                time = service.time?.takeIf(String::isNotBlank),
                title = service.title.trim().takeIf { !weekend && it.isNotEmpty() },
                seats = service.mySeats,
                songs = SongRun.runs(service.songs).flatMap { run ->
                    val medley = run.medley != null && run.songs.size > 1
                    run.songs.mapIndexed { i, (number, song) ->
                        Song(
                            number, song.slug?.takeIf(String::isNotBlank), SongTitle.main(song.title), song.author?.takeIf(String::isNotBlank), song.bpm,
                            (song.key ?: song.songKey)?.takeIf(String::isNotBlank), medley, follows = medley && i > 0,
                        )
                    }
                },
            )
        }
    }
}

/** How many of [total] rows are shown where [room] fit, and what «y 5 más» counts: that line takes the place of a row. */
data class RowsShown(val shown: Int, val more: Int) {
    companion object {
        fun of(total: Int, room: Int): RowsShown =
            if (total <= room) RowsShown(total, 0) else (room - 1).coerceAtLeast(0).let { RowsShown(it, total - it) }
    }
}

/**
 * «Tus fechas»: where each date stands between today (0, the top line) and the last line (1). Three weeks at least, so two
 * near dates do not look far apart; with dates further away it stretches, and its lines go by two, three or four weeks.
 */
data class FaderScale(val days: Int, private val step: Int) {
    /** The lines, in weeks: 0 is today. */
    val weeks: List<Int> get() = (0..days / 7 step step).toList()

    fun place(days: Int): Float = (days.toFloat() / this.days).coerceIn(0f, 1f)

    companion object {
        fun of(dates: List<Int>): FaderScale {
            val weeks = (maxOf(21, dates.maxOrNull() ?: 0) + 6) / 7
            val step = when { weeks <= 4 -> 1; weeks <= 8 -> 2; weeks <= 12 -> 3; else -> 4 }
            return FaderScale((weeks + step - 1) / step * step * 7, step)
        }

        /** «Hoy», «3 sem». */
        fun label(weeks: Int): String = if (weeks == 0) "Hoy" else "$weeks sem"
    }
}

/**
 * The day chosen on «Setlist» when the person serves both Saturday and Sunday: one for every copy of the widget. It lasts
 * the day it is made, which is Inicio's own rule ([HomePick]): a look at Sunday's songs on Thursday does not hide
 * Saturday's on Saturday. Kept as those two dates and nothing else; it also goes with the session.
 */
class WeekendPick(private val store: KeyValueStore) {
    fun choose(date: String, today: String) { store[KEY] = "$date $today" }
    fun clear() { store[KEY] = null }

    /** The chosen date while it is one of this weekend's two and it is still [today]; anything else is let go. */
    fun current(next: NextUp, today: String): String? {
        val kept = store[KEY] ?: return null
        val date = kept.substringBefore(' ')
        if (kept.substringAfter(' ') == today && (next as? NextUp.Mine)?.weekend.orEmpty().any { it.date == date }) return date
        clear()
        return null
    }

    private companion object { const val KEY = "weekend" }
}

/**
 * How sharp the widgets' pictures may be. Android refuses a widget whose pictures weigh over a screen and a half, and one
 * carries four: light and dark, for the phone upright and lying down.
 */
object PictureBudget {
    /** In screens, under Android's 1.5. */
    private const val SCREENS = 1.2

    /**
     * What to multiply the phone's density by for each of [pixels] (one picture each, drawn twice). The first is the one
     * that shows now, so it stays whole while the others give way, down to half.
     */
    fun sharpness(pixels: List<Long>, screen: Long): List<Float> {
        if (pixels.isEmpty()) return emptyList()
        val budget = screen * SCREENS / 2
        val rest = pixels.drop(1).sum()
        val first = fit((budget - rest / 4.0).coerceAtLeast(budget / 2), pixels[0])
        val others = if (rest == 0L) 1f else fit((budget - pixels[0] * first * first).coerceAtLeast(0.0), rest)
        return listOf(first) + List(pixels.size - 1) { others }
    }

    private fun fit(room: Double, pixels: Long): Float = sqrt(room / pixels.coerceAtLeast(1)).coerceAtMost(1.0).toFloat()
}
