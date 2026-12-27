package com.owtbackstage.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/**
 * The line icons, drawn from the same 24×24 paths as the web (app/components/ui/icons.tsx) and the
 * iPhone's seat glyphs: a 2px round stroke, no fill. Built in code so there is one place to read
 * them and no material-icons dependency (several megabytes for a dozen glyphs).
 */
object LineIcons {
    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r},${cy}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0"
    private fun ellipse(cx: Float, cy: Float, rx: Float, ry: Float) = "M${cx - rx},${cy}a$rx,$ry 0 1,0 ${2 * rx},0a$rx,$ry 0 1,0 ${-2 * rx},0"
    private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float) =
        "M${x + r},${y}h${w - 2 * r}a$r,$r 0 0 1 $r,$r" + "v${h - 2 * r}a$r,$r 0 0 1 ${-r},$r" + "h${-(w - 2 * r)}a$r,$r 0 0 1 ${-r},${-r}" + "v${-(h - 2 * r)}a$r,$r 0 0 1 $r,${-r}z"

    private fun icon(name: String, vararg paths: String): ImageVector {
        val builder = ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        for (d in paths) {
            builder.addPath(
                pathData = addPathNodes(d),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    val clock = icon("clock", circle(12f, 12f, 9f), "M12 7v5l3 2")
    val chevronRight = icon("chevron-right", "m9 18 6-6-6-6")
    val chevronDown = icon("chevron-down", "m6 9 6 6 6-6")
    val arrowLeft = icon("arrow-left", "M19 12H5", "m12 19-7-7 7-7")
    val close = icon("close", "M18 6 6 18", "m6 6 12 12")
    val metronome = icon("metronome", "M9 3h6l4 18H5L9 3Z", "m12 17 5-11", "M7 15h10")
    val message = icon("message", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z")
    val megaphone = icon("megaphone", "m3 11 18-5v12L3 14v-3z", "M11.6 16.8a3 3 0 1 1-5.8-1.6")
    val link = icon("link", "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71")
    val sparkles = icon("sparkles", "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z")
    val wifiOff = icon("wifi-off", "M12 20h.01", "M8.5 16.4a5 5 0 0 1 7 0", "M2 8.8a15 15 0 0 1 4.2-2.6", "M22 8.8A15 15 0 0 0 11 5", "M5 12.9a10 10 0 0 1 5.2-2.8", "M19 12.9a10 10 0 0 0-2.3-1.6", "m2 2 20 20")
    val warning = icon("warning", "m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z", "M12 9v4", "M12 17h.01")
    val bell = icon("bell", "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0")
    val bellRing = icon("bell-ring", "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0", "M4 2C2.8 3.7 2 5.7 2 8", "M22 8c0-2.3-.8-4.3-2-6")
    val bellOff = icon("bell-off", "M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5", "M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7", "M10.3 21a1.94 1.94 0 0 0 3.4 0", "m2 2 20 20")
    val copy = icon("copy", rect(9f, 9f, 13f, 13f, 2f), "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1")
    val check = icon("check", "M20 6 9 17l-5-5")
    val smartphone = icon("smartphone", rect(5f, 2f, 14f, 20f, 2f), "M12 18h.01")
    val shield = icon("shield", "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z")
    val globe = icon("globe", circle(12f, 12f, 10f), "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", "M2 12h20")
    val users = icon("users", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75")
    val baby = icon("baby", "M9 12h.01", "M15 12h.01", "M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5", "M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1")
    val arrowRight = icon("arrow-right", "M5 12h14", "m12 5 7 7-7 7")
    val logOut = icon("log-out", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9")

    // The tabs and «Mi disponibilidad» (lucide paths, as on the web).
    val home = icon("home", "m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M9 22V12h6v10")
    val calendar = icon("calendar", rect(3f, 4f, 18f, 18f, 2f), "M16 2v4", "M8 2v4", "M3 10h18")
    val calendarMinus = icon("calendar-minus", rect(3f, 4f, 18f, 18f, 2f), "M16 2v4", "M8 2v4", "M3 10h18", "M10 16h4")
    val calendarPlus = icon("calendar-plus", rect(3f, 4f, 18f, 18f, 2f), "M16 2v4", "M8 2v4", "M3 10h18", "M12 14v4", "M10 16h4")
    val calendarRange = icon("calendar-range", rect(3f, 4f, 18f, 18f, 2f), "M16 2v4", "M8 2v4", "M3 10h18", "M7 15h10")
    val chevronLeft = icon("chevron-left", "m15 18-6-6 6-6")
    val chevronUp = icon("chevron-up", "m18 15-6-6-6 6")
    val more = icon("more", circle(5f, 12f, 1f), circle(12f, 12f, 1f), circle(19f, 12f, 1f))
    val repeat = icon("repeat", "m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3")
    val refresh = icon("refresh", "M21 12a9 9 0 1 1-3-6.7L21 8", "M21 3v5h-5")
    val info = icon("info", circle(12f, 12f, 9f), "M12 11v5", "M12 8h.01")
    val help = icon("help", circle(12f, 12f, 10f), "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01")
    val download = icon("download", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5", "M12 15V3")
    val undo = icon("undo", "M3 7v6h6", "M21 17a9 9 0 0 0-15-6.7L3 13")
    val history = icon("history", "M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3 2")
    val trash = icon("trash", "M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2")
    val mapPin = icon("map-pin", "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z", circle(12f, 10f, 3f))
    val noteLines = icon("note-lines", "M4 6h16", "M4 12h16", "M4 18h10")

    // The Biblioteca and a song's page.
    val library = icon("library", "m16 6 4 14", "M12 6v14", "M8 8v12", "M4 4v16")
    val search = icon("search", circle(11f, 11f, 8f), "m21 21-4.3-4.3")
    val clear = icon("x-circle", circle(12f, 12f, 10f), "m15 9-6 6", "m9 9 6 6")
    val plus = icon("plus", "M5 12h14", "M12 5v14")
    val minus = icon("minus", "M5 12h14")
    val filters = icon("filters", "M21 4h-7", "M10 4H3", "M21 12h-9", "M8 12H3", "M21 20h-5", "M12 20H3", "M14 2v4", "M8 10v4", "M16 18v4")
    val headphones = icon("headphones", "M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3")
    val video = icon("video", rect(2f, 5f, 20f, 14f, 3f), "m10 9 5 3-5 3z")
    val tutorial = icon("tutorial", "M22 10 12 5 2 10l10 5 10-5Z", "M6 12v5c3 3 9 3 12 0v-5")
    val arrowUpRight = icon("arrow-up-right", "M7 7h10v10", "M7 17 17 7")
    val waveform = icon("waveform", "M2 10v3", "M6 6v11", "M10 3v18", "M14 8v7", "M18 5v13", "M22 10v3")
    val rewind = icon("rewind", "M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5")
    val skipBack = icon("skip-back", "M19 20 9 12l10-8z", "M5 19V5")
    val skipForward = icon("skip-forward", "m5 4 10 8-10 8z", "M19 5v14")
    val expand = icon("expand", "M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3")
    val lyrics = icon("lyrics", "M15 12H3", "M17 18H3", "M21 6H3")

    // The seats (the iPhone's SeatDrum… assets).
    val drum = icon("seat-drum", ellipse(12f, 10.5f, 8f, 3.2f), "M4 10.5v6c0 1.8 3.6 3.2 8 3.2s8-1.4 8-3.2v-6", "m7 3 4 4.5M17 3l-4 4.5")
    val guitar = icon(
        "seat-guitar",
        "m14.5 9.5 5-5",
        "m18 3 3 3",
        "M13.2 8.3a4.4 4.4 0 0 0-3.4 1.5c-.8.9-2 1-3.1 1.2A4.5 4.5 0 1 0 13 17.3c.2-1.1.3-2.3 1.2-3.1a4.4 4.4 0 0 0 1.5-3.4",
        circle(9.5f, 14.5f, 1.3f),
    )
    val keys = icon("seat-keys", rect(3f, 5f, 18f, 14f, 2f), "M8 5v8h2V5M14 5v8h2V5", "M9 13v6M15 13v6")
    val mic = icon("seat-mic", "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3")
    val note = icon("seat-note", "M9 18V5l12-2v13", circle(6f, 18f, 3f), circle(18f, 16f, 3f))
    val sliders = icon("seat-sliders", "M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M1 14h6", "M9 8h6", "M17 16h6")
    val list = icon("music-list", "M3 6h11", "M3 12h11", "M3 18h7", "M17 18V6l4-1", circle(15f, 18f, 2f))
}

/** The glyph for a seat, as the iPhone's SeatGlyph picks it. */
object SeatGlyph {
    fun forSeat(seat: String, section: String? = null): ImageVector {
        val key = seat.trim().lowercase()
        if (key.startsWith("foh")) return LineIcons.sliders
        return when (key) {
            "lead", "bgv", "bgvs", "coro" -> LineIcons.mic
            "keys" -> LineIcons.keys
            "drums" -> LineIcons.drum
            "eg", "ag", "bass" -> LineIcons.guitar
            "console" -> LineIcons.sliders
            else -> when (section) {
                "voces" -> LineIcons.mic
                "cabina" -> LineIcons.sliders
                else -> LineIcons.note
            }
        }
    }

    fun forSection(id: String): ImageVector = when (id) {
        "voces" -> LineIcons.mic
        "banda" -> LineIcons.guitar
        else -> LineIcons.sliders
    }
}
