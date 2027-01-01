package com.owtbackstage.app

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as Pixel
import android.graphics.RectF
import android.os.Bundle
import android.os.Looper
import android.util.SizeF
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.DarkColors
import com.owtbackstage.app.ui.LightColors
import com.owtbackstage.core.AppPerson
import com.owtbackstage.core.AppSection
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.LaunchSnapshot
import com.owtbackstage.core.NextUp
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.ServicesResponse
import java.io.File
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.withLock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Invented services and songs, the ones of the drawing Frank chose. The phone's day is Monday 28 December 2026. */
private object Invented {
    // 18:00 UTC: noon in Mexico City.
    const val NOW = 1_798_480_800_000L

    val songs = listOf(
        AppSong(slug = "luz", title = "Luz de la mañana", key = "A", bpm = 72, author = "Coro Ladera"),
        AppSong(slug = "alto", title = "Alto y claro", key = "D", bpm = 128, author = "Voces del Valle"),
        AppSong(slug = "rio", title = "Río adentro", key = "E", bpm = 84, author = "Voces del Valle"),
        AppSong(slug = "aqui", title = "Aquí estoy", key = "D", bpm = 66, author = "Coro Ladera"),
        AppSong(slug = "buenas", title = "Buenas noticias", key = "G", bpm = 96, author = "Coro Ladera"),
    )
    val four = listOf(
        AppSong(slug = "canto", title = "Canto nuevo", key = "G", bpm = 120, author = "Norte Vivo"),
        AppSong(slug = "nada", title = "Nada me falta aquí", key = "A", bpm = 76, author = "Trío Alameda"),
        AppSong(slug = "cerca", title = "Cerca", key = "D", bpm = 64, author = "Norte Vivo"),
        AppSong(slug = "casa", title = "Casa abierta", key = "E", bpm = 92, author = "Coro Ladera"),
    )
    val nine = listOf(
        four[0],
        AppSong(slug = "noche", title = "Cuando la noche se acaba y vuelve la mañana", key = "Bb", bpm = 132, author = "Voces del Valle"),
        four[1].copy(medley = "m"), four[2].copy(medley = "m"),
        songs[0], songs[1], songs[2].copy(key = "F#m"), songs[3], songs[4],
    )

    fun service(date: String, seats: String, kind: ServiceKind = ServiceKind.Sunday, title: String = "Domingo", songs: List<AppSong> = this.songs, time: String? = null) = AppService(
        id = "s-$date", kind = kind, date = date, title = title, seated = true, songs = songs,
        time = time ?: when (kind) { ServiceKind.Sunday -> "11:00"; ServiceKind.Saturday -> "18:00"; else -> "19:30" },
        mySeats = seats.split(", ").filter { it.isNotEmpty() },
        // What a launch copy carries of the others: none of it may be seen.
        sections = listOf(AppSection("voces", "Voces", listOf(AppPerson("Persona Ajena", "Lead")))), teamNotes = "Nota privada", pastorMessage = "Mensaje privado",
    )
    private fun saturday(date: String, seats: String) = service(date, seats, ServiceKind.Saturday, "Sábado", four)

    val dom3 = service("2027-01-03", "EG")
    val sab9 = saturday("2027-01-09", "EG")
    val dom10 = service("2027-01-10", "Lead, Acústica")
    val vie15 = service("2027-01-15", "EG", ServiceKind.Special, "Noche de alabanza")
    val sab16 = saturday("2027-01-16", "EG")
    val dom24 = service("2027-01-24", "BGV")
    val hard = service("2027-01-15", "Lead, Acústica, Coro", ServiceKind.Special, "Noche de alabanza y oración", nine)
    val six = listOf(dom3, sab9, dom10, vie15, sab16, dom24)
    val far = listOf(
        service("2027-01-03", "Lead, Acústica, Coro"), saturday("2027-01-09", "BGV"), service("2027-01-15", "Lead, Acústica, Coro", ServiceKind.Special, "Noche de alabanza y oración"),
        saturday("2027-02-13", "EG"), service("2027-02-21", "FOH: Console"), service("2027-03-07", "BGV"),
    )
    /** The longest weekday there is, a day of two figures, a long key and a seat with no name. */
    val wednesday = service(
        "2027-02-24", "", ServiceKind.Special, "Ensayo general de la conferencia anual", listOf(AppSong(title = "Tan alto", key = "C#m/G#", bpm = 200)) + nine + nine,
    )

    fun next(vararg services: AppService, now: Long = NOW): NextUp = next(services.toList(), now)
    fun next(services: List<AppService>, now: Long = NOW): NextUp =
        NextUp.from(LaunchSnapshot(SampleData.me, ServicesResponse("2026-12-28", services), notInWorship = false, servicesSavedAt = now), now)
}

private val SMALL = SizeF(165f, 165f)
private val WIDE = SizeF(345f, 165f)
private val LARGE = SizeF(345f, 360f)

/** The home screen's widgets, drawn from the same RemoteViews the launcher gets. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class HomeWidgetsTest {
    @get:Rule val compose = createComposeRule()

    private val app: BackstageApplication get() = RuntimeEnvironment.getApplication() as BackstageApplication

    private fun applied(kind: WidgetKind, what: NextUp, size: SizeF, chosen: String? = null, context: Context = app): View =
        HomeWidgets.views(app, kind, what, chosen, listOf(size)).apply(context, FrameLayout(context))

    private fun taps(view: View): List<View> = view.findViewById<ViewGroup>(R.id.widget_taps).let { group -> (0 until group.childCount).map(group::getChildAt) }

    // What is touched and said

    @Test fun theNextServiceIsOneSentenceAndTheOneAfterAnother() {
        val both = Invented.next(Invented.dom3, Invented.sab9)
        assertEquals(
            listOf("Tu próximo servicio: Domingo 3 de enero, en 6 días, a las 11:00, te toca EG"),
            taps(applied(WidgetKind.Next, both, SMALL)).map { it.contentDescription },
        )
        assertEquals(
            listOf("Tu próximo servicio: Domingo 3 de enero, en 6 días, a las 11:00, te toca EG", "Después: Sábado 9 de enero, en 12 días, a las 18:00, te toca EG"),
            taps(applied(WidgetKind.Next, both, WIDE)).map { it.contentDescription },
        )
    }

    @Test fun aWeekendsSetlistHasItsTwoDaysAndEachSong() {
        val weekend = Invented.next(Invented.sab9, Invented.dom10)
        val saturday = taps(applied(WidgetKind.Setlist, weekend, WIDE)).map { it.contentDescription.toString() }
        assertEquals("Setlist. Sábado 9 de enero, en 12 días, a las 18:00, te toca EG. 4 canciones", saturday[0])
        assertEquals(listOf("Sábado 9 de enero, elegido", "Ver el setlist del domingo 10 de enero"), saturday.subList(1, 3))
        assertEquals("1, Canto nuevo, tono G, 120 bpm, Norte Vivo", saturday[3])
        val sunday = taps(applied(WidgetKind.Setlist, weekend, LARGE, chosen = "2027-01-10")).map { it.contentDescription.toString() }
        assertEquals(listOf("Ver el setlist del sábado 9 de enero", "Domingo 10 de enero, elegido"), sunday.subList(1, 3))
        assertEquals(8, sunday.size)
    }

    /** The places to touch stand where the picture shows what they open. */
    @Test fun aPlaceToTouchHasItsSizeAndItsPlace() {
        val song = taps(applied(WidgetKind.Setlist, Invented.next(Invented.dom3), WIDE))[1]
        val at = song.layoutParams as ViewGroup.MarginLayoutParams
        assertTrue("${at.leftMargin} ${at.topMargin} ${at.width} ${at.height}", at.leftMargin == 112 * 3 && at.topMargin in 24..36 && at.width in 696..702 && at.height in 84..90)
        assertTrue(song.isClickable)
    }

    @Test fun nobodyElseIsOnThePhonesScreen() {
        val all = Invented.next(Invented.six)
        for (kind in WidgetKind.entries) for (size in listOf(SMALL, WIDE, LARGE)) {
            val words = mutableListOf<String>()
            val picture = WidgetPicture.draw(app, kind, all, null, size, DarkColors, 0.5f, hears = { words += it.text })
            val said = (words + picture.taps.map { it.says }).joinToString(" ")
            for (private in listOf("Ajena", "privad")) assertFalse("$kind $private", private in said)
        }
    }

    /** Android tells two taps apart by their identifier: one drawn later must not change where the first one goes. */
    @Test fun eachTapKeepsItsOwnPage() {
        val song = HomeWidgets.open(app, "/?service=a&song=luz&place=0")
        val other = HomeWidgets.open(app, "/?service=a&song=rio&place=2")
        fun path(tap: android.app.PendingIntent) = shadowOf(tap).savedIntent.getStringExtra(PushPlatform.PATH_EXTRA)
        assertEquals(listOf("/?service=a&song=luz&place=0", "/?service=a&song=rio&place=2"), listOf(path(song), path(other)))
        assertNotEquals(song, other)
        assertEquals(song, HomeWidgets.open(app, "/?service=a&song=luz&place=0"))
        for (tap in listOf(song, HomeWidgets.choose(app, "2027-01-10"))) assertTrue(tap.isImmutable)
        assertNotEquals(HomeWidgets.choose(app, "2027-01-09"), HomeWidgets.choose(app, "2027-01-10"))
    }

    /** Waits for what the app's one worker already has to do, and for the widgets it set to draw. */
    private fun worker() = runBlocking {
        app.scope.launch {}.join()
        HomeWidgets.turn.withLock {}
    }

    /** The launch copy of somebody who serves on the next Saturday and its Sunday, by the phone's real clock. */
    private fun keepAWeekend(): Pair<LocalDate, LocalDate> {
        val today = LocalDate.now(ZoneId.of("America/Mexico_City"))
        val saturday = today.with(TemporalAdjusters.next(DayOfWeek.SATURDAY))
        fun service(kind: String, date: LocalDate) = """{"id":"$kind-1","kind":"$kind","date":"$date","time":"11:00","title":"Día","seated":true,"mySeats":["EG"]}"""
        app.launchCache.saveMe("""{"id":"m1","role":"member","ministries":["worship"]}""".toByteArray(), "m1")
        app.launchCache.saveServices(
            """{"today":"$today","services":[${service("saturday", saturday)},${service("sunday", saturday.plusDays(1))}]}""".toByteArray(), "m1", System.currentTimeMillis(),
        )
        return saturday to saturday.plusDays(1)
    }

    /** What the phone's own widget says: drawn from the launch copy, changed by its tabs, and empty once the session ends. */
    @Test fun aPlacedWidgetFollowsTheCopyItsTabsAndTheSession() {
        val (saturday, sunday) = keepAWeekend()
        val manager = shadowOf(AppWidgetManager.getInstance(app))
        val id = manager.createWidget(SetlistWidget::class.java, R.layout.home_widget)
        fun first(): String {
            worker()
            return taps(manager.getViewFor(id)).first().contentDescription.toString()
        }
        assertTrue(first(), first().startsWith("Setlist. Sábado ${saturday.dayOfMonth} de "))

        app.sendBroadcast(shadowOf(HomeWidgets.choose(app, "$sunday")).savedIntent)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(first(), first().startsWith("Setlist. Domingo ${sunday.dayOfMonth} de "))

        app.launchCache.clear()
        runBlocking { HomeWidgets.refresh(app) }
        assertEquals(NextUp.NOT_READ, first())
        assertEquals("the choice goes too", null, PrefsKeyValueStore(app, "widgets")["weekend"])
    }

    // Light and dark, and the sizes

    private fun corner(view: View): Int {
        val drawable = view.findViewById<ImageView>(R.id.widget_picture).drawable
        val bitmap = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        drawable.setBounds(0, 0, 40, 40)
        drawable.draw(Canvas(bitmap))
        return bitmap.getPixel(36, 5)
    }

    /** One RemoteViews holds both pictures and the phone's own light or dark picks: nothing of the app runs for it. */
    @Test fun thePhonesLightOrDarkPicksThePicture() {
        fun inMode(night: Int): Context =
            app.createConfigurationContext(Configuration(app.resources.configuration).apply { uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night })
        val views = HomeWidgets.views(app, WidgetKind.Next, NextUp.from(null, 0), null, listOf(SMALL))
        fun shown(night: Int) = inMode(night).let { corner(views.apply(it, FrameLayout(it))) }
        assertEquals(Pixel.rgb(255, 255, 255), shown(Configuration.UI_MODE_NIGHT_NO))
        assertEquals(Pixel.rgb(20, 24, 31), shown(Configuration.UI_MODE_NIGHT_YES))
    }

    @Test fun itIsDrawnForEverySizeTheLauncherNames() {
        fun sizes(options: Bundle?) = HomeWidgets.sizes(app, WidgetKind.Setlist, options)
        assertEquals(listOf(SizeF(345f, 165f)), sizes(null))
        assertEquals(listOf(SizeF(345f, 165f)), sizes(Bundle()))
        val older = Bundle().apply {
            putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 340); putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 210)
            putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 560); putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 120)
        }
        assertEquals(listOf(SizeF(340f, 210f), SizeF(560f, 120f)), sizes(older))
        val named = Bundle(older).apply { putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, arrayListOf(SizeF(600f, 130f), SizeF(380f, 220f), SizeF(380f, 220f))) }
        assertEquals("upright first, as the phone stands", listOf(SizeF(380f, 220f), SizeF(600f, 130f)), sizes(named))
        HomeWidgets.views(app, WidgetKind.Setlist, Invented.next(Invented.dom3), null, sizes(named)).apply(app, FrameLayout(app))
    }

    // Nothing cut, nothing on top of something else

    private val shapes = mapOf(
        WidgetKind.Next to listOf(SMALL, SizeF(110f, 110f), SizeF(140f, 110f), SizeF(181f, 230f), SizeF(270f, 180f), SizeF(270f, 270f), WIDE, SizeF(378f, 210f), SizeF(500f, 110f), SizeF(700f, 300f)),
        WidgetKind.Setlist to listOf(WIDE, SizeF(250f, 110f), SizeF(250f, 200f), SizeF(378f, 210f), SizeF(500f, 110f), LARGE, SizeF(250f, 260f), SizeF(378f, 430f), SizeF(345f, 260f), SizeF(560f, 560f), SizeF(700f, 300f)),
        WidgetKind.Dates to listOf(WIDE, SizeF(250f, 110f), SizeF(250f, 200f), SizeF(378f, 210f), SizeF(500f, 110f), LARGE, SizeF(250f, 260f), SizeF(378f, 430f), SizeF(345f, 260f), SizeF(560f, 560f), SizeF(700f, 300f)),
    )
    private val cases: Map<String, NextUp> = with(Invented) {
        mapOf(
            "the drawing" to next(six), "one" to next(dom3), "two" to next(sab9, dom10), "hard" to next(hard, dom24, wednesday), "far" to next(far), "four" to next(six.take(4)),
            "wednesday" to next(wednesday), "no songs" to next(dom3.copy(songs = emptyList(), time = null)), "nothing" to next(), "signed out" to NextUp.from(null, NOW),
            "today" to next(six.drop(1), NOW + 12 * 24 * 3_600_000L), "tomorrow" to next(six.drop(1), NOW + 11 * 24 * 3_600_000L),
        )
    }

    @Test fun nothingIsCutNorOnTopOfSomethingElse() {
        val wrong = mutableListOf<String>()
        for ((kind, sizes) in shapes) for (size in sizes) for ((name, what) in cases) for (letters in listOf(1f, 1.15f, 2f)) {
            val words = mutableListOf<WidgetWord>()
            val picture = WidgetPicture.draw(app, kind, what, null, size, LightColors, 0.25f, letters) { words += it }
            val where = "$kind ${size.width.toInt()}x${size.height.toInt()} «$name» ×$letters"
            for (word in words) {
                if (word.box.left < 1 || word.box.top < 1 || word.box.right > size.width - 1 || word.box.bottom > size.height - 1) wrong += "$where: «${word.text}» leaves the card ${word.box.toShortString()}"
                if (word.size < 10.99f) wrong += "$where: «${word.text}» at ${word.size}"
            }
            for (i in words.indices) for (j in i + 1 until words.size) {
                val over = RectF(words[i].box)
                if (over.intersect(words[j].box) && over.width() > 0.75f && over.height() > 0.75f) wrong += "$where: «${words[i].text}» over «${words[j].text}» by ${over.width()} x ${over.height()}"
            }
            for (tap in picture.taps) if (tap.box.width() < 20 || tap.box.height() < 18) wrong += "$where: «${tap.says}» is ${tap.box.width()} x ${tap.box.height()} to the finger"
        }
        // The job's log carries this folder, and not what a test says.
        if (wrong.isNotEmpty()) File("build/outputs/roborazzi/widget-words.txt").apply { parentFile.mkdirs(); writeText(wrong.joinToString("\n")) }
        assertEquals(emptyList<String>(), wrong.take(20))
    }

    /** The day, the hour and the key are whole at every size: what gives way is a title or a seat. */
    @Test fun theDayTheHourAndTheKeyAreAlwaysThere() {
        for ((kind, sizes) in shapes) for (size in sizes) for (letters in listOf(1f, 2f)) {
            val words = mutableListOf<WidgetWord>()
            WidgetPicture.draw(app, kind, Invented.next(Invented.hard, Invented.dom24), null, size, LightColors, 0.25f, letters) { words += it }
            val said = words.map { it.text }
            val where = "$kind $size $letters $said"
            assertTrue(where, "15" in said && "19:30" in said && said.any { "VIERNES" in it || "VIE" in it })
            if (kind == WidgetKind.Setlist && size.height >= 360) assertTrue(where, "B♭" in said && "F♯m" in said)
        }
    }

    /** What is written on the card where the day's light is strongest, and on both ends of its block, at 4.5:1 or more. */
    @Test fun theWordsCanBeReadOnTheLight() {
        fun contrast(a: Color, b: Color) = (maxOf(a.luminance(), b.luminance()) + 0.05f) / (minOf(a.luminance(), b.luminance()) + 0.05f)
        for (c in listOf(DarkColors, LightColors)) {
            val days = listOf(
                Triple(c.dayFillSaturday, c.dayFarSaturday, c.dayGlowSaturday), Triple(c.dayFillSunday, c.dayFarSunday, c.dayGlowSunday), Triple(c.dayFillSpecial, c.dayFarSpecial, c.dayGlowSpecial),
            )
            for ((fill, far, glow) in days) {
                val lit = fill.copy(alpha = glow).compositeOver(c.card)
                for (word in listOf(c.ink, c.inkMuted, c.positive)) assertTrue("${c.isDark} on the light ${contrast(word, lit)}", contrast(word, lit) >= 4.5f)
                for (end in listOf(fill, far)) assertTrue("${c.isDark} on the block ${contrast(c.onDay, end)}", contrast(c.onDay, end) >= 4.5f)
            }
            for (word in listOf(c.inkDim, c.accent, c.daySaturday, c.daySunday, c.daySpecial)) assertTrue("${c.isDark} on the card", contrast(word, c.card) >= 4.5f)
            assertTrue(contrast(c.onKey, c.keyFill) >= 4.5f)
        }
    }

    // The pictures

    private class Shown(val kind: WidgetKind, val what: NextUp, val size: SizeF, val chosen: String? = null)

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    private fun Wall(across: Dp, rows: List<Pair<String, List<Shown>>>) {
        val dark = androidx.compose.foundation.isSystemInDarkTheme()
        Column(
            Modifier.width(across).background(if (dark) Color(33, 38, 50) else Color(198, 206, 219)).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            for ((name, widgets) in rows) {
                if (name.isNotEmpty()) Text(name, fontSize = 13.sp, color = if (dark) Color.White else Color.Black)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    for (widget in widgets) {
                        // The launcher cuts it to the phone's corners; here they are a Pixel's.
                        AndroidView(
                            { context -> HomeWidgets.views(context, widget.kind, widget.what, widget.chosen, listOf(widget.size)).apply(context, FrameLayout(context)) },
                            Modifier.size(widget.size.width.dp, widget.size.height.dp).clip(RoundedCornerShape(28.dp)),
                        )
                    }
                }
            }
        }
    }

    private fun shot(name: String, across: Dp, vararg rows: Pair<String, List<Shown>>) {
        compose.setContent { Wall(across, rows.toList()) }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val sheet
        get() = with(Invented) {
            arrayOf(
                "" to listOf(Shown(WidgetKind.Next, next(six), SMALL), Shown(WidgetKind.Next, next(six), WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, next(six), WIDE), Shown(WidgetKind.Dates, next(six), WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, next(six), LARGE), Shown(WidgetKind.Dates, next(six), LARGE)),
            )
        }

    @Config(qualifiers = "w738dp-h800dp-xxhdpi")
    @Test fun light() = shot("153-widget-claro", 738.dp, *sheet)

    @Config(qualifiers = "w738dp-h800dp-night-xxhdpi")
    @Test fun dark() = shot("154-widget", 738.dp, *sheet)

    private val weekend
        get() = Invented.next(Invented.sab9, Invented.dom10).let { both ->
            arrayOf(
                "Sábado y domingo" to listOf(Shown(WidgetKind.Setlist, both, WIDE), Shown(WidgetKind.Setlist, both, WIDE, "2027-01-10")),
                "" to listOf(Shown(WidgetKind.Setlist, both, LARGE), Shown(WidgetKind.Setlist, both, LARGE, "2027-01-10")),
            )
        }

    @Config(qualifiers = "w738dp-h620dp-night-xhdpi")
    @Test fun weekend() = shot("218-widget-fin-de-semana", 738.dp, *weekend)

    @Config(qualifiers = "w738dp-h620dp-xhdpi")
    @Test fun weekendLight() = shot("219-widget-fin-de-semana-claro", 738.dp, *weekend)

    private val hard
        get() = Invented.next(Invented.hard, Invented.dom24, Invented.wednesday).let { all ->
            arrayOf(
                "Datos largos" to listOf(Shown(WidgetKind.Next, all, SMALL), Shown(WidgetKind.Next, all, WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, all, WIDE), Shown(WidgetKind.Dates, all, WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, all, LARGE), Shown(WidgetKind.Dates, all, LARGE)),
                "Un miércoles" to listOf(Shown(WidgetKind.Next, Invented.next(Invented.wednesday), SMALL), Shown(WidgetKind.Next, Invented.next(Invented.wednesday), WIDE)),
            )
        }

    @Config(qualifiers = "w738dp-h1060dp-night-xhdpi")
    @Test fun hard() = shot("220-widget-datos-largos", 738.dp, *hard)

    @Config(qualifiers = "w738dp-h1060dp-xhdpi")
    @Test fun hardLight() = shot("221-widget-datos-largos-claro", 738.dp, *hard)

    private val dates
        get() = with(Invented) {
            arrayOf(
                "Tus fechas" to listOf(Shown(WidgetKind.Dates, next(dom3), WIDE), Shown(WidgetKind.Dates, next(six.drop(1), NOW + 12 * 24 * 3_600_000L), WIDE)),
                "" to listOf(Shown(WidgetKind.Dates, next(far), LARGE), Shown(WidgetKind.Dates, next(six.take(3)), LARGE)),
                "" to listOf(Shown(WidgetKind.Dates, next(dom3), LARGE), Shown(WidgetKind.Dates, next(six.take(4)), LARGE)),
            )
        }

    @Config(qualifiers = "w738dp-h1000dp-night-xhdpi")
    @Test fun dates() = shot("222-widget-fechas", 738.dp, *dates)

    @Config(qualifiers = "w738dp-h1000dp-xhdpi")
    @Test fun datesLight() = shot("223-widget-fechas-claro", 738.dp, *dates)

    private val empty
        get() = with(Invented) {
            val none = next(dom3.copy(songs = emptyList()))
            arrayOf(
                "Sin nada que enseñar" to listOf(Shown(WidgetKind.Next, next(), SMALL), Shown(WidgetKind.Next, NextUp.from(null, NOW), SMALL), Shown(WidgetKind.Dates, next(), WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, NextUp.from(null, NOW), WIDE), Shown(WidgetKind.Setlist, none, WIDE)),
                "" to listOf(Shown(WidgetKind.Setlist, none, LARGE), Shown(WidgetKind.Setlist, NextUp.Words(NextUp.NOT_IN_WORSHIP), LARGE)),
            )
        }

    @Config(qualifiers = "w738dp-h1000dp-night-xhdpi")
    @Test fun empty() = shot("224-widget-vacios", 738.dp, *empty)

    @Config(qualifiers = "w738dp-h1000dp-xhdpi")
    @Test fun emptyLight() = shot("225-widget-vacios-claro", 738.dp, *empty)

    /** The largest letters a phone has: they grow up to 130 % here. */
    @Config(qualifiers = "w738dp-h800dp-night-xhdpi", fontScale = 2f)
    @Test fun largeLetters() = shot("226-widget-letra-grande", 738.dp, *sheet)

    /** A Pixel's cells, a narrow phone's, a phone lying down and a tablet. */
    @Config(qualifiers = "w1160dp-h2000dp-night-hdpi")
    @Test fun otherSizes() = with(Invented) {
        val all = next(six)
        shot(
            "227-widget-tamanos", 1160.dp,
            "Pixel" to listOf(Shown(WidgetKind.Next, all, SizeF(181f, 218f)), Shown(WidgetKind.Next, all, SizeF(378f, 218f)), Shown(WidgetKind.Setlist, all, SizeF(378f, 218f))),
            "" to listOf(Shown(WidgetKind.Dates, all, SizeF(378f, 218f)), Shown(WidgetKind.Setlist, all, SizeF(378f, 440f))),
            "Angosto y acostado" to listOf(Shown(WidgetKind.Next, all, SizeF(110f, 110f)), Shown(WidgetKind.Next, all, SizeF(270f, 180f)), Shown(WidgetKind.Setlist, all, SizeF(250f, 110f)), Shown(WidgetKind.Dates, all, SizeF(250f, 110f))),
            "" to listOf(Shown(WidgetKind.Setlist, all, SizeF(500f, 110f)), Shown(WidgetKind.Dates, all, SizeF(500f, 110f))),
            "Tableta" to listOf(Shown(WidgetKind.Next, all, SizeF(540f, 260f)), Shown(WidgetKind.Setlist, all, SizeF(540f, 260f))),
            "" to listOf(Shown(WidgetKind.Setlist, all, SizeF(540f, 560f)), Shown(WidgetKind.Dates, all, SizeF(540f, 560f))),
        )
    }
}
