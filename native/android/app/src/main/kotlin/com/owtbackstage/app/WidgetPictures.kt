package com.owtbackstage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint.Align
import android.graphics.RectF
import android.util.SizeF
import com.owtbackstage.app.ui.BackstageColors
import com.owtbackstage.core.FaderScale
import com.owtbackstage.core.NextUp
import com.owtbackstage.core.RowsShown
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.capitalizedFirst
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * The three widgets of the home screen as pictures (ADR-0116): «Cartel», where the day is a block of its colour that reaches
 * the edge, and for «Tus fechas» the faders, higher the nearer. The numbers are the drawing's, for the sizes it was made in
 * (165 by 165, 345 by 165, 345 by 360); [WidgetPen.k] takes them to whatever size the launcher gives, and what is left over
 * goes where the drawing leaves air.
 */
internal class WidgetPicture(val bitmap: Bitmap, val taps: List<WidgetTap>) {
    companion object {
        fun draw(
            context: Context, kind: WidgetKind, what: NextUp, chosen: String?, size: SizeF, colors: BackstageColors, density: Float,
            fontScale: Float = context.resources.configuration.fontScale, hears: ((WidgetWord) -> Unit)? = null,
        ): WidgetPicture {
            val bitmap = Bitmap.createBitmap(max(1, ceil(size.width * density).toInt()), max(1, ceil(size.height * density).toInt()), Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap).apply { scale(density, density) }
            val pen = WidgetPen(context, canvas, size.width, size.height, colors, fontScale, hears)
            pen.fill(RectF(0f, 0f, size.width + 1, size.height + 1), colors.card)
            when (what) {
                is NextUp.Words -> pen.sentence(what)
                is NextUp.Mine -> when (kind) {
                    WidgetKind.Next -> if (size.width >= 250 && size.width / size.height >= 1.35f) pen.nextWide(what) else pen.nextSmall(what.next)
                    WidgetKind.Setlist -> if (size.height >= 250 && size.width / size.height < 1.5f) pen.setlistTall(what, what.setlist(chosen)) else pen.setlistWide(what, what.setlist(chosen))
                    WidgetKind.Dates -> if (size.height >= 250) pen.fadersTall(what.services.take(6)) else pen.fadersWide(what.services.take(3))
                }
            }
            return WidgetPicture(bitmap, pen.taps)
        }
    }
}

private fun WidgetPen.all() = RectF(0f, 0f, width, height)

private fun weekdayOf(service: NextUp.Service) = ServiceDay.weekday(service.date).uppercase()
private fun shortOf(service: NextUp.Service) = ServiceDay.leaf(service.date).first.uppercase()
private fun dayOf(service: NextUp.Service) = ServiceDay.leaf(service.date).second
private fun monthOf(service: NextUp.Service) = ServiceDay.leaf(service.date).third.uppercase()

// The inks that repeat

private fun WidgetPen.number(size: Float) = Ink(WidgetFace.Display, size, colors.onDay, line = 0.78f, tracking = -0.01f)
private fun WidgetPen.weekday(size: Float) = Ink(WidgetFace.Display, size, colors.onDay, line = 0.9f, tracking = 0.02f)
private fun WidgetPen.dayLabel(tracking: Float = 0.16f) = Ink(WidgetFace.Label, 11f, colors.onDay, tracking = tracking)
private fun WidgetPen.seat(size: Float, line: Float = 1.2f) = Ink(WidgetFace.Semibold, size, colors.positive, line)
/** On the lit part `inkMuted` and never `inkDim`, which the day's light leaves at 4.2:1. */
private fun WidgetPen.quiet(size: Float, line: Float = 1f) = Ink(WidgetFace.Semibold, size, colors.inkMuted, line)

// Nothing to show

/** With no day there is no colour: a sentence at the foot of the card. */
private fun WidgetPen.sentence(words: NextUp.Words) {
    k = min(width, height).div(165f).coerceIn(0.7f, 1.4f)
    val pad = dp(16f)
    val room = width - 2 * pad
    val more = Ink(WidgetFace.Regular, 13f, colors.inkDim, 1.3f)
    val open = Ink(WidgetFace.Semibold, 13f, colors.accent)
    val second = words.more?.takeIf { width >= 250 }
    val foot = (if (second != null) dp(6f) + tall(more) else 0f) + (if (words.opens) dp(10f) + tall(open) else 0f)
    // As large as it fits whole: «Abre Backstage para ver tu próximo servicio» takes four lines or five on the small one.
    val title = (24 downTo 11).map { Ink(WidgetFace.Display, it.toFloat(), colors.ink, 1.02f, 0.01f) }.let { inks ->
        inks.firstOrNull { ink ->
            val lines = wrapped(words.text, ink, room)
            lines.size * tall(ink) + foot <= height - 1.6f * pad && lines.all { wide(it, ink) <= room }
        } ?: inks.last()
    }
    val lines = wrapped(words.text, title, room)
    var y = height - pad - foot - lines.size * tall(title)
    for (row in lines) y = line(row, title, pad, y)
    second?.let { y = line(it, more, pad, y + dp(6f), room) }
    if (words.opens) line(NextUp.OPEN, open, pad, y + dp(10f))
    taps += WidgetTap(all(), listOfNotNull(words.text, second).joinToString(". "))
}

/** «Aún no hay setlist», from [top] down. */
private fun WidgetPen.noSetlist(x: Float, top: Float, bottom: Float, room: Float, atFoot: Boolean) {
    val title = Ink(WidgetFace.Display, 24f, colors.ink, 1.02f, 0.01f)
    val more = Ink(WidgetFace.Regular, 13f, colors.inkMuted, 1.3f)
    val titleSize = fitted(NextUp.NO_SETLIST, title, room, floor = 15f)
    val titles = wrapped(NextUp.NO_SETLIST, title, room, 2, titleSize)
    val mores = wrapped(NextUp.NO_SETLIST_MORE, more, room, 3)
    val all = titles.size * tall(title, titleSize) + dp(6f) + mores.size * tall(more)
    var y = if (atFoot) bottom - all else (top + bottom - all) / 2
    for (row in titles) y = line(row, title, x, y, room, titleSize)
    y += dp(6f)
    for (row in mores) y = line(row, more, x, y, room)
}

// «Tu próximo servicio»

private fun WidgetPen.nextSmall(service: NextUp.Service) {
    k = (min(width, height) / 165f).coerceIn(0.62f, 1.7f)
    val pad = dp(16f)
    val room = width - 2 * pad
    val title = quiet(12f, 1.15f)
    val left = Ink(WidgetFace.Extrabold, 17f, colors.ink, 1.1f)
    val time = Ink(WidgetFace.Display, 19f, colors.inkMuted)
    val seat = seat(13f)
    // Both whole, whatever the letters: how long until it, and the hour.
    val gap = if (service.time == null) 0f else dp(8f)
    val share = min(1f, (room - gap) / (wide(service.countdown, left) + (service.time?.let { wide(it, time) } ?: 0f)))
    val (leftSize, timeSize) = max(WidgetPen.MIN_SIZE, size(left) * share) to max(WidgetPen.MIN_SIZE, size(time) * share)
    val words = (if (service.title != null) tall(title) + dp(4f) else 0f) + tall(left, leftSize) + dp(4f) + tall(seat)
    val low = max(height * 76 / 165, words + dp(9f))
    val edge = height - low

    block(RectF(0f, 0f, width, edge), service.kind, 100f)
    light(RectF(0f, edge, width, height), service.kind)
    val number = number(74f)
    val numberSize = min(size(number) * (height / width).coerceIn(1f, 1.15f), (edge - dp(20f)) / number.line)
    val foot = edge - min(dp(14f), (edge - tall(number, numberSize)) / 2)
    line(dayOf(service), number, pad, foot - tall(number, numberSize), size = numberSize, whole = true)
    val x = pad + wide(dayOf(service), number, numberSize) + dp(9f)
    val weekday = weekday(22f)
    val beside = width - pad * 0.75f - x
    // «MIÉRCOLES» beside a 24 does not fit the smallest widget there is: there it is «MIÉ».
    val name = weekdayOf(service).takeIf { wide(it, weekday, fitted(it, weekday, beside)) <= beside } ?: shortOf(service)
    val weekdaySize = fitted(name, weekday, beside)
    val weekdayTop = foot - dp(1f) - tall(weekday, weekdaySize)
    line(name, weekday, x, weekdayTop, size = weekdaySize, whole = true)
    line(monthOf(service), dayLabel(), x, weekdayTop - dp(5f) - tall(dayLabel()), whole = true)

    var y = edge + (low - dp(3f) - words) / 2
    service.title?.let { y = line(it, title, pad, y, room) + dp(4f) }
    val base = baseline(left, leftSize, y)
    write(service.countdown, left, pad, base, size = leftSize, whole = true)
    service.time?.let { write(it, time, width - pad, base, size = timeSize, align = Align.RIGHT, whole = true) }
    line(service.seat, seat, pad, y + tall(left, leftSize) + dp(4f), room)
    taps += WidgetTap(all(), "Tu próximo servicio: ${service.spoken}", service.path)
}

private fun WidgetPen.nextWide(mine: NextUp.Mine) {
    val service = mine.next
    k = min(width / 345, height / 165).coerceIn(0.62f, 1.7f)
    val pad = dp(16f)
    val side = (width * 146 / 345).coerceIn(dp(146f), dp(190f))
    block(RectF(0f, 0f, side, height), service.kind, 170f)
    light(RectF(side, 0f, width, height), service.kind)

    val hour = Ink(WidgetFace.Display, 21f, colors.onDay)
    val row = tall(hour) - dp(3f)
    line(monthOf(service), dayLabel(), pad, pad + (row - tall(dayLabel())) / 2, whole = true)
    service.time?.let { line(it, hour, side - pad, pad - dp(3f), align = Align.RIGHT, whole = true) }
    val weekday = weekday(25f)
    val weekdaySize = fitted(weekdayOf(service), weekday, side - pad * 1.75f)
    val weekdayTop = height - pad - tall(weekday, weekdaySize)
    line(weekdayOf(service), weekday, pad, weekdayTop, size = weekdaySize, whole = true)
    val number = number(96f)
    val numberFoot = weekdayTop - dp(9f)
    val numberSize = min(size(number) * (height / dp(165f)).coerceIn(1f, 1.15f), (numberFoot - pad - row - dp(5f)) / number.line)
    line(dayOf(service), number, pad, numberFoot - tall(number, numberSize), size = numberSize, whole = true)

    val x = side + dp(18f)
    val room = width - dp(14f) - x
    var y = dp(15f)
    service.title?.let { y = line(it, quiet(13f, 1.15f), x, y, room) + dp(4f) }
    val left = Ink(WidgetFace.Display, 44f, colors.ink, 0.95f, 0.005f)
    y = line(service.countdown, left, x, y, size = fitted(service.countdown, left, room), whole = true)
    line(service.seat, seat(14f), x, y + dp(8f), room)
    taps += WidgetTap(all(), "Tu próximo servicio: ${service.spoken}", service.path)
    mine.services.getOrNull(1)?.let { after(it, x, room) }
}

/** «Después  Sáb 9 · 18:00 · EG»: the day and the hour always; the seat gives way first. */
private fun WidgetPen.after(service: NextUp.Service, x: Float, room: Float) {
    val (weekday, number, _) = ServiceDay.leaf(service.date)
    val day = "$weekday $number"
    val seats = service.seats
    val tails = listOfNotNull(
        listOfNotNull(service.time, seats.joinToString(", ").ifEmpty { null }),
        seats.takeIf { it.size > 1 }?.let { listOfNotNull(service.time, "${it[0]} +${it.size - 1}") },
        listOfNotNull(service.time),
    ).map { tail -> tail.joinToString("") { " · $it" } }
    val looks = listOf(0.16f to 13f, 0.08f to 13f, 0.04f to 12f)
    fun label(tracking: Float) = Ink(WidgetFace.Label, 11f, colors.inkMuted, tracking = tracking)
    fun length(tail: String, look: Pair<Float, Float>) = wide(AFTER, label(look.first)) + dp(8f) + wide(day + tail, quiet(look.second))
    val (tail, look) = tails.firstNotNullOfOrNull { tail -> looks.firstOrNull { length(tail, it) <= room }?.let { tail to it } } ?: (tails.last() to looks.last())
    val ink = quiet(look.second)
    val top = height - dp(13f) - tall(ink)
    val base = baseline(ink, size(ink), top)
    val edge = top - dp(9f)
    fill(RectF(x, edge - 1, x + room, edge), hair)
    write(AFTER, label(look.first), x, base)
    val start = x + wide(AFTER, label(look.first)) + dp(8f)
    write(day, ink.copy(color = wordOf(service.kind)), start, base, whole = true)
    write(tail, ink, start + wide(day, ink), base, whole = true)
    taps += WidgetTap(RectF(x - dp(18f), edge - dp(4f), width, height), "Después: ${service.spoken}", service.path)
}

private const val AFTER = "DESPUÉS"

// «Setlist»

/** SÁB and DOM over the block: the chosen one is the top of it. */
private fun WidgetPen.tabs(days: List<NextUp.Service>, shown: NextUp.Service, across: Float, deep: Float, letters: Float) {
    days.forEachIndexed { i, day ->
        val box = RectF(across * i / 2, 0f, across * (i + 1) / 2, deep)
        val chosen = day.date == shown.date
        if (chosen) tab(box, day.kind)
        val ink = Ink(WidgetFace.Label, letters, if (chosen) colors.onDay else wordOf(day.kind), tracking = 0.1f)
        val room = box.width() - dp(6f)
        // Tighter before smaller, and the weekday alone where both do not fit: its number is on the block once it is chosen.
        val whole = "${shortOf(day)} ${dayOf(day)}"
        val tight = ink.copy(tracking = 0.02f)
        val (text, look) = when {
            wide(whole, ink, fitted(whole, ink, room)) <= room -> whole to ink
            wide(whole, tight, fitted(whole, tight, room)) <= room -> whole to tight
            else -> shortOf(day) to tight
        }
        val wordSize = fitted(text, look, room)
        line(text, look, box.centerX(), (deep - wordSize) / 2, size = wordSize, align = Align.CENTER, whole = true)
        val named = ServiceDay.longLabel(day.date)
        taps += WidgetTap(box, if (chosen) "${named.capitalizedFirst()}, elegido" else "Ver el setlist del $named", day = day.date)
    }
}

private fun WidgetPen.openSetlist(service: NextUp.Service) {
    val count = when (service.songs.size) { 0 -> NextUp.NO_SETLIST; 1 -> "1 canción"; else -> "${service.songs.size} canciones" }
    taps += WidgetTap(all(), "Setlist. ${service.spoken}. $count", service.path)
}

/** One song on a row: its place, its title (with the artist under it, or the tempo at its side) and its key, which is never cut. */
private fun WidgetPen.song(service: NextUp.Service, song: NextUp.Song, box: RectF, x: Float, right: Float, look: SongLook) {
    val middle = box.centerY()
    val place = Ink(WidgetFace.Display, look.place, colors.inkMuted)
    val column = max(dp(look.place * 0.85f), wide("${song.number}", place))
    write("${song.number}", place, x + column / 2, baseline(place, size(place), middle - size(place) / 2), align = Align.CENTER)
    var end = song.key?.let { key(it, right, middle, look.keyWide, look.keyTall, look.keySize) } ?: (right - dp(look.keyWide))
    if (look.tempo) {
        val tempo = Ink(WidgetFace.Display, 13f, colors.inkMuted)
        val tempoColumn = max(dp(24f), wide("188", tempo))
        song.bpm?.let { write("$it", tempo, end - dp(9f), baseline(tempo, size(tempo), middle - size(tempo) / 2), align = Align.RIGHT, whole = true) }
        end -= dp(9f) + tempoColumn
    }
    var start = x + column + dp(look.gap)
    val title = Ink(WidgetFace.Semibold, look.title, colors.ink, 1.18f)
    val under = Ink(WidgetFace.Regular, 12f, colors.inkMuted, 1.25f)
    val artist = song.line.takeIf { look.artist && it.isNotEmpty() }
    val top = middle - (tall(title) + (if (artist != null) tall(under) else 0f)) / 2
    artist?.let { line(it, under, start, top + tall(title), end - dp(look.gap) - start) }
    if (song.follows) start += turn(start, top + tall(title) / 2, size(title), colors.inkMuted)
    line(song.title, title, start, top, end - dp(look.gap) - start)
    taps += WidgetTap(box, song.spoken, service.path(song))
}

private data class SongLook(
    val title: Float, val place: Float, val gap: Float, val keyWide: Float, val keyTall: Float, val keySize: Float, val artist: Boolean = false, val tempo: Boolean = false,
)

private val SideSong = SongLook(title = 14f, place = 13f, gap = 9f, keyWide = 28f, keyTall = 21f, keySize = 15f)
private val RoomySong = SongLook(title = 16f, place = 15f, gap = 11f, keyWide = 36f, keyTall = 26f, keySize = 17f, artist = true)
private val CloseSong = SongLook(title = 14f, place = 15f, gap = 11f, keyWide = 30f, keyTall = 21f, keySize = 15f, tempo = true)

private fun WidgetPen.moreSongs(more: Int, x: Float, middle: Float) {
    val ink = quiet(12f)
    line("y $more más", ink, x, middle - tall(ink) / 2)
}

/** The block at the side and the songs beside it. */
private fun WidgetPen.setlistWide(mine: NextUp.Mine, service: NextUp.Service) {
    k = min(width / 345, height / 165).coerceIn(0.62f, 1.7f)
    openSetlist(service)
    val days = mine.weekend
    val side = max(dp(112f), if (days.isEmpty()) 84f else 104f).coerceAtMost(width * 0.44f)
    val pad = dp(14f)
    val tabFoot = if (days.isEmpty()) 0f else max(dp(40f), 28f)
    block(RectF(0f, tabFoot, side, height), service.kind, 170f)
    light(RectF(side, 0f, width, height), service.kind)
    if (days.isNotEmpty()) tabs(days, service, side, tabFoot, 12f)

    val hour = Ink(WidgetFace.Display, 20f, colors.onDay)
    val hourTop = height - dp(13f) - tall(hour)
    service.time?.let { line(it, hour, pad, hourTop, whole = true) }
    val number = number(if (days.isEmpty()) 64f else 50f)
    if (days.isEmpty()) {
        val label = "${shortOf(service)} · ${monthOf(service)}"
        val labelFoot = line(label, dayLabel(), pad, pad, size = fitted(label, dayLabel(), side - pad * 1.5f), whole = true)
        val numberSize = min(size(number) * (height / dp(165f)).coerceIn(1f, 1.15f), (hourTop - labelFoot - dp(10f)) / number.line)
        line(dayOf(service), number, pad, (labelFoot + hourTop - tall(number, numberSize)) / 2, size = numberSize, whole = true)
    } else {
        val top = tabFoot + min(dp(18f), (hourTop - tabFoot) * 0.28f)
        line(dayOf(service), number, pad, top, size = min(size(number), (hourTop - top - dp(6f)) / number.line), whole = true)
    }

    val x = side + dp(14f)
    val right = width - dp(14f)
    if (service.songs.isEmpty()) return noSetlist(x + dp(4f), 0f, height, right - x - dp(4f), atFoot = false)
    val air = height - dp(20f)
    val least = max(dp(29f), size(Ink(WidgetFace.Semibold, SideSong.title, colors.ink)) * 1.5f)
    val (shown, more) = RowsShown.of(service.songs.size, (air / least + 0.01f).toInt())
    val rows = shown + (if (more > 0) 1 else 0)
    val row = min(air / rows, max(least, dp(34f)))
    var y = (height - row * rows) / 2
    for (song in service.songs.take(shown)) {
        song(service, song, RectF(side, y, width, y + row), x, right, SideSong)
        y += row
    }
    if (more > 0) moreSongs(more, x + dp(20f), y + row / 2)
}

/** The block across the top and the songs under it, with their artist and tempo while there is room. */
private fun WidgetPen.setlistTall(mine: NextUp.Mine, service: NextUp.Service) {
    k = min(width / 345, height / 360).coerceIn(0.9f, 1.7f)
    openSetlist(service)
    val days = mine.weekend
    val tabFoot = if (days.isEmpty()) 0f else dp(40f)
    val edge = tabFoot + dp(if (days.isEmpty()) 84f else 70f)
    block(RectF(0f, tabFoot, width, edge), service.kind, 100f)
    light(RectF(0f, edge, width, height), service.kind)
    if (days.isNotEmpty()) tabs(days, service, width, tabFoot, 13f)

    val pad = dp(18f)
    val middle = (tabFoot + edge) / 2
    val number = number(if (days.isEmpty()) 66f else 54f)
    line(dayOf(service), number, pad, middle + dp(1f) - tall(number) / 2, whole = true)
    val hour = Ink(WidgetFace.Display, 24f, colors.onDay)
    service.time?.let { line(it, hour, width - pad, middle - tall(hour) / 2, align = Align.RIGHT, whole = true) }
    val x = pad + wide(dayOf(service), number) + dp(11f)
    val weekday = weekday(26f)
    val weekdaySize = fitted(weekdayOf(service), weekday, width - pad - (service.time?.let { wide(it, hour) + dp(10f) } ?: 0f) - x)
    val names = tall(dayLabel()) + dp(6f) + tall(weekday, weekdaySize)
    val monthFoot = line(monthOf(service), dayLabel(), x, middle - names / 2, whole = true)
    line(weekdayOf(service), weekday, x, monthFoot + dp(6f), size = weekdaySize, whole = true)

    val head = max(dp(36f), tall(seat(13f)) + dp(14f))
    val label = Ink(WidgetFace.Label, 11f, colors.inkMuted, tracking = 0.16f)
    val count = if (service.songs.isEmpty()) "SETLIST" else "SETLIST · ${service.songs.size}"
    line(count, label, pad, edge + (head - tall(label)) / 2)
    line(service.seat, seat(13f), width - pad, edge + (head - tall(seat(13f))) / 2, min(dp(190f), width - 2 * pad - wide(count, label) - dp(12f)), align = Align.RIGHT)

    val left = dp(14f)
    val right = width - dp(16f)
    val top = edge + head
    val foot = height - dp(12f)
    if (service.songs.isEmpty()) return noSetlist(pad, top, height - dp(16f), width - 2 * pad, atFoot = true)
    fun least(look: SongLook) = size(Ink(WidgetFace.Semibold, look.title, colors.ink)) * 1.18f
    val (shown, more) = RowsShown.of(service.songs.size, ((foot - top) / max(dp(25f), least(CloseSong) + dp(6f)) + 0.01f).toInt())
    val rows = shown + (if (more > 0) 1 else 0)
    val row = min(dp(56f), (foot - top) / rows)
    val look = if (row >= least(RoomySong) + tall(Ink(WidgetFace.Regular, 12f, colors.ink, 1.25f)) + dp(6f)) RoomySong else CloseSong
    var y = top
    for (song in service.songs.take(shown)) {
        song(service, song, RectF(0f, y, width, y + row), left, right, look)
        y += row
    }
    if (more > 0) moreSongs(more, left + dp(23f), y + row / 2)
}

// «Tus fechas»

/** Three faders with what is under them, in the low widget; there the rails are short and carry no lines. */
private fun WidgetPen.fadersWide(dates: List<NextUp.Service>) {
    k = min(width / 345, height / 165).coerceIn(0.62f, 1.7f)
    val stand = FaderStand(
        dates, columns = 3, left = dp(14f), right = width - dp(14f), top = dp(12f), foot = height - dp(12f), gap = dp(10f),
        // Two names one over the other, with air around them.
        block = max(dp(42f), 2 * tall(dayLabel()) + dp(4f) + 6), leastFoot = 0f,
    )
    faders(stand, number = 36f, weeks = false)
}

/** Up to six, over the weeks: the top line is today. */
private fun WidgetPen.fadersTall(all: List<NextUp.Service>) {
    k = min(width / 345, height / 360).coerceIn(0.85f, 1.7f)
    val label = Ink(WidgetFace.Label, 11f, colors.inkDim, tracking = 0.06f)
    // Fewer where a knob would be too narrow for its own words.
    val dates = all.take(((width - dp(28f + 44f + 4f)) / (LEAST_KNOB + dp(5f))).toInt().coerceIn(3, 6))
    val scale = FaderScale.of(dates.map { it.days })
    val names = scale.weeks.map { FaderScale.label(it).uppercase() }
    val stand = FaderStand(
        dates, columns = max(3, dates.size), left = dp(14f), right = width - dp(14f) - max(dp(44f), names.maxOf { wide(it, label) } + dp(4f)),
        top = dp(16f), foot = height - dp(14f), gap = dp(5f), block = dp(78f), leastFoot = dp(66f),
    )
    val (first, last) = lines(stand)
    scale.weeks.forEachIndexed { i, week ->
        val y = first + (last - first) * scale.place(week * 7)
        fill(RectF(dp(14f), y, width - dp(14f), y + 1), if (week == 0) colors.inkDim else hair)
        line(names[i], if (week == 0) label.copy(color = colors.ink) else label, width - dp(14f), y + dp(5f), align = Align.RIGHT)
    }
    faders(stand, number = if (stand.columns == 3) 44f else 34f, weeks = true)
}

/** The narrowest a knob may be, in dp: «DOM» and «18:00» fit in it. */
private const val LEAST_KNOB = 36f

/** Where the faders stand. [block]: the knob's height; [leastFoot]: the least that is kept for the hour and the seat. */
private class FaderStand(
    val dates: List<NextUp.Service>, val columns: Int, val left: Float, val right: Float, val top: Float, val foot: Float, val gap: Float, val block: Float, val leastFoot: Float,
) {
    val wide: Float get() = (right - left - gap * (columns - 1)) / columns
    fun x(column: Int): Float = left + (wide + gap) * column
}

private fun WidgetPen.away() = Ink(WidgetFace.Semibold, 12f, colors.inkMuted, 14 / 12f)
private fun WidgetPen.awayTall() = max(dp(17f), tall(away()) + dp(2f))
private fun WidgetPen.faderHour() = Ink(WidgetFace.Display, 20f, colors.ink)
private fun WidgetPen.faderSeat(stand: FaderStand) = if (stand.leastFoot > 0) seat(12f, 14 / 12f) else seat(13f, 15 / 13f)

/** Three to a row have room for «Tú · EG»; more, only for the seat. */
private fun WidgetPen.seatLines(stand: FaderStand, service: NextUp.Service): List<String> = when {
    stand.columns > 3 -> service.narrowSeat
    // A low widget (a phone lying down) keeps one line, so its fader still has somewhere to move.
    else -> wrapped(service.seat, faderSeat(stand), stand.wide, if (stand.leastFoot == 0f && height < 140) 1 else 2)
}

private fun WidgetPen.titleOf(stand: FaderStand, service: NextUp.Service) = service.title?.takeIf { stand.leastFoot > 0 && stand.columns == 3 }

/** The end of the rails: under them go the hour, the seat and, where it fits, a special service's name. */
private fun WidgetPen.railFoot(stand: FaderStand): Float {
    val words = stand.dates.maxOf { service ->
        dp(6f) + tall(faderHour()) + dp(2f) + seatLines(stand, service).size * tall(faderSeat(stand)) + (if (titleOf(stand, service) != null) tall(quiet(12f, 14 / 12f)) + dp(2f) else 0f)
    }
    return stand.foot - max(stand.leastFoot, words)
}

/** The height of today's line and of the scale's last one: where a knob's top edge stands on each. */
private fun WidgetPen.lines(stand: FaderStand): Pair<Float, Float> {
    val first = stand.top + awayTall()
    return first to max(first, railFoot(stand) - stand.block)
}

private fun WidgetPen.faders(stand: FaderStand, number: Float, weeks: Boolean) {
    val scale = FaderScale.of(stand.dates.map { it.days })
    val (first, last) = lines(stand)
    val rail = railFoot(stand)
    val none = stand.dates.size < stand.columns
    taps += WidgetTap(all(), if (none) "Tus fechas. ${NextUp.NO_MORE_DATES}" else "Tus fechas")

    // One size for all of a kind: the one that fits the widest of them.
    val away = away()
    val hour = faderHour()
    val seat = faderSeat(stand)
    val seatRoom = stand.wide + (if (weeks) stand.gap - 1 else 0f)
    fun shared(ink: Ink, room: Float, words: (NextUp.Service) -> List<String>) = stand.dates.flatMap(words).minOfOrNull { fitted(it, ink, room) } ?: size(ink)
    val awaySize = shared(away, stand.wide + stand.gap - dp(4f)) { listOf(it.away) }
    val hourSize = shared(hour, stand.wide - dp(3f)) { listOfNotNull(it.time) }
    val seatSize = shared(seat, seatRoom) { seatLines(stand, it) }
    val numberSize = stand.dates.minOf { numberFor(it, stand, number(number)) }

    fun knob(i: Int): RectF {
        val y = first + (last - first) * scale.place(stand.dates[i].days)
        return RectF(stand.x(i), y, stand.x(i) + stand.wide, min(y + stand.block, rail))
    }
    // Everything that lies behind, before any word: a knob's label may reach over its neighbour's column.
    stand.dates.forEachIndexed { i, service ->
        val knob = knob(i)
        val middle = knob.centerX()
        fill(RectF(middle - 1, stand.top, middle + 1, rail), hair, 1f)
        lightDown(RectF(knob.left, knob.bottom - dp(14f), knob.right, max(rail, knob.bottom)), service.kind)
        val half = wide(service.away, away, awaySize) / 2 + dp(3f)
        fill(RectF(middle - half, knob.top - awayTall(), middle + half, knob.top - dp(2f)), colors.card, dp(4f))
    }
    stand.dates.forEachIndexed { i, service ->
        val knob = knob(i)
        val middle = knob.centerX()
        line(service.away, away, middle, knob.top - awayTall(), size = awaySize, align = Align.CENTER, whole = true)
        block(knob, service.kind, 160f, dp(13f))
        if (stand.columns == 3) knobWide(service, knob, number(number), numberSize) else knobNarrow(service, knob, number(number), numberSize)

        var foot = rail + dp(6f)
        // The hour's line stays empty for a service without one, so the seats stand level.
        service.time?.let { line(it, hour, middle, foot, size = hourSize, align = Align.CENTER, whole = true) }
        foot += tall(hour) + dp(2f)
        titleOf(stand, service)?.let { title -> foot = line(title, Ink(WidgetFace.Semibold, 12f, colors.ink, 14 / 12f), middle, foot, stand.wide, align = Align.CENTER) + dp(2f) }
        for (row in seatLines(stand, service)) foot = line(row, seat, middle, foot, seatRoom, seatSize, Align.CENTER)
        taps += WidgetTap(RectF(knob.left - stand.gap / 2, 0f, knob.right + stand.gap / 2, height), service.spoken, service.path)
    }
    if (none) {
        val ink = Ink(WidgetFace.Regular, 13f, colors.inkDim, 1.3f)
        val from = stand.x(stand.dates.size)
        val room = stand.right - from - dp(28f)
        val lines = wrapped(NextUp.NO_MORE_DATES, ink, room)
        val middle = (from + stand.right) / 2
        var y = (stand.top + stand.foot - lines.size * tall(ink)) / 2
        if (weeks) {
            // The weeks' lines pass behind it.
            val half = lines.maxOf { wide(it, ink) } / 2 + dp(6f)
            fill(RectF(middle - half, y - dp(3f), middle + half, y + lines.size * tall(ink) + dp(3f)), colors.card, dp(4f))
        }
        for (row in lines) y = line(row, ink, middle, y, align = Align.CENTER)
    }
}

private fun WidgetPen.namesWide(service: NextUp.Service) = dayLabel(0.12f).let { max(wide(shortOf(service), it), wide(monthOf(service), it)) }

/** As large as the number may be in this knob, beside its names or between them. */
private fun WidgetPen.numberFor(service: NextUp.Service, stand: FaderStand, number: Ink): Float =
    if (stand.columns == 3) {
        min(fitted(dayOf(service), number, stand.wide - namesWide(service) - dp(9f + 14f), floor = 18f), stand.block * 0.8f / number.line)
    } else {
        min(fitted(dayOf(service), number, stand.wide - dp(4f)), (stand.block - 2 * tall(dayLabel()) - dp(25f)) / number.line)
    }

/** «3 DOM ENE» side by side: the number, and the weekday over the month. */
private fun WidgetPen.knobWide(service: NextUp.Service, knob: RectF, number: Ink, size: Float) {
    val label = dayLabel(0.12f)
    val x = knob.centerX() - (wide(dayOf(service), number, size) + dp(9f) + namesWide(service)) / 2
    line(dayOf(service), number, x, knob.centerY() - tall(number, size) / 2, size = size, whole = true)
    val namesX = x + wide(dayOf(service), number, size) + dp(9f)
    val gap = min(dp(5f), knob.height() - 2 * tall(label))
    val foot = line(shortOf(service), label, namesX, knob.centerY() - tall(label) - gap / 2, whole = true)
    line(monthOf(service), label, namesX, foot + gap, whole = true)
}

/** The weekday, the number and the month, one under the other. */
private fun WidgetPen.knobNarrow(service: NextUp.Service, knob: RectF, number: Ink, size: Float) {
    val label = dayLabel(0.1f)
    val room = knob.width() - dp(5f)
    val top = line(shortOf(service), label, knob.centerX(), knob.top + dp(10f), size = fitted(shortOf(service), label, room), align = Align.CENTER, whole = true)
    val monthSize = fitted(monthOf(service), label, room)
    val foot = knob.bottom - dp(9f) - tall(label, monthSize)
    line(monthOf(service), label, knob.centerX(), foot, size = monthSize, align = Align.CENTER, whole = true)
    line(dayOf(service), number, knob.centerX(), (top + foot - tall(number, size)) / 2, size = size, align = Align.CENTER, whole = true)
}
