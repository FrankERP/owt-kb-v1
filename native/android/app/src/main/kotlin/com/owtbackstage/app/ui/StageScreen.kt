package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.owtbackstage.app.PrefsKeyValueStore
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.ServiceTone
import com.owtbackstage.core.SongDetail
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongReading
import com.owtbackstage.core.Stage
import com.owtbackstage.core.StageLine
import com.owtbackstage.core.StagePages
import com.owtbackstage.core.StageTextScale
import com.owtbackstage.core.Transpose
import kotlinx.coroutines.launch
import android.view.KeyEvent as AndroidKey

// Atril: a set on a music stand (ADR-0102, the web's StageMode.tsx). One song at a time, in large letters over the whole
// screen; a tap or a pedal turns the page, and after the last page comes the next song. Nothing else is on screen,
// because nothing else is needed with both hands on an instrument.
//
// It is drawn over the app in the activity's own window, not in a dialog: the system's bars and the pedal's keys belong
// to that window, and the page under it keeps its place.

/** Atril with its own reads: the whole set at once, since a church's Wi-Fi fails during the service, not before it. */
@Composable
internal fun StageScreen(stage: Stage, actions: AppActions, go: (Int) -> Unit, close: () -> Unit) {
    val loads = remember(stage.songs) { mutableStateMapOf<String, SongLoad>() }
    fun read(slug: String) {
        actions.perform({ actions.library.loadSong(slug) }) { fresh ->
            // A song already on the stand stays there whatever a later answer says.
            if (fresh is SongLoad.Loaded || loads[slug] !is SongLoad.Loaded) loads[slug] = fresh
        }
    }
    LaunchedEffect(stage.songs) {
        val slugs = stage.songs.mapNotNull { it.slug?.takeIf(String::isNotEmpty) }.distinct()
        for (slug in slugs) {
            // What the phone holds draws at once, and stays when there is no signal.
            actions.perform({ actions.library.keptSong(slug) }) { kept -> if (kept != null && slug !in loads) loads[slug] = SongLoad.Loaded(kept) }
        }
        slugs.forEach { read(it) }
    }
    val slug = stage.songs.getOrNull(stage.index)?.slug.orEmpty()
    StageView(
        stage,
        load = if (slug.isEmpty()) SongLoad.Missing else loads[slug],
        retry = {
            loads.remove(slug)
            read(slug)
        },
        go = go,
        close = close,
    )
}

private val NEXT_KEYS = setOf(
    AndroidKey.KEYCODE_PAGE_DOWN, AndroidKey.KEYCODE_DPAD_RIGHT, AndroidKey.KEYCODE_DPAD_DOWN,
    AndroidKey.KEYCODE_SPACE, AndroidKey.KEYCODE_ENTER, AndroidKey.KEYCODE_NUMPAD_ENTER, AndroidKey.KEYCODE_DPAD_CENTER,
)
private val PREVIOUS_KEYS = setOf(AndroidKey.KEYCODE_PAGE_UP, AndroidKey.KEYCODE_DPAD_LEFT, AndroidKey.KEYCODE_DPAD_UP)

/** The keys that press a button: one reached with Tab keeps them. */
private val PRESS_KEYS = setOf(AndroidKey.KEYCODE_SPACE, AndroidKey.KEYCODE_ENTER, AndroidKey.KEYCODE_NUMPAD_ENTER, AndroidKey.KEYCODE_DPAD_CENTER)

/** The stand itself; `load` null = the song on it is still being read. */
@Composable
internal fun StageView(stage: Stage, load: SongLoad?, retry: () -> Unit, go: (Int) -> Unit, close: () -> Unit) {
    val index = stage.index
    val song = stage.songs.getOrNull(index) ?: return
    val context = LocalContext.current
    val reading = remember { SongReading(PrefsKeyValueStore(context, "song")) }
    var letters by remember { mutableFloatStateOf(reading.stageScale) }
    // The key each song was moved to by hand, by its place in the set: the one that changes on the spot.
    val moved = remember { mutableStateMapOf<Int, Int>() }
    // The song was reached backwards: it opens on its last page.
    var fromTheEnd by remember { mutableStateOf(false) }
    val detail = (load as? SongLoad.Loaded)?.detail
    val ready = detail != null
    val opening = remember(detail, song.key) {
        detail?.let { ServiceTone.opening(it.charts, it.song.key, song.key?.takeIf(String::isNotBlank)) } ?: ServiceTone.Opening()
    }
    val semitones = moved[index] ?: opening.semitones
    // The song's own scroll, started again when its words arrive. As far as it goes IS the last page ([StageLines]).
    val pager = remember(index, ready) { StagePager(ScrollState(if (fromTheEnd) Int.MAX_VALUE else 0)) }
    val scope = rememberCoroutineScope()

    fun show(to: Int, end: Boolean) {
        if (to !in stage.songs.indices) return
        fromTheEnd = end
        go(to)
    }
    fun turn(by: Int) {
        val top = pager.turn(by) ?: return show(index + by, end = by < 0)
        scope.launch { pager.slide(top) }
    }

    val place = if (stage.songs.size > 1) "${index + 1} de ${stage.songs.size}" else null
    KeepScreenOn()
    HideSystemBars()
    BackHandler { close() }

    // Keys go to whatever holds the focus, so the words take it when Atril opens, and again whenever it leaves Atril: a
    // pedal must still turn the page after a tap on a button.
    val words = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var onWords by remember { mutableStateOf(false) }
    LaunchedEffect(focused) { if (!focused) runCatching { words.requestFocus() } }

    Column(
        Modifier
            .fillMaxSize()
            .background(BS.base)
            // A touch between two buttons stays here, and never reaches the page under it.
            .pointerInput(Unit) { }
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .onFocusChanged { focused = it.hasFocus }
            .onPreviewKeyEvent { event ->
                val key = event.nativeKeyEvent
                if (key.isAltPressed || key.isCtrlPressed || key.isMetaPressed) return@onPreviewKeyEvent false
                if (!onWords && key.keyCode in PRESS_KEYS) return@onPreviewKeyEvent false
                // A held key is a foot resting on the pedal, not ten pages.
                val pressed = key.action == AndroidKey.ACTION_DOWN && key.repeatCount == 0
                when (key.keyCode) {
                    in NEXT_KEYS -> { if (pressed) turn(1); true }
                    in PREVIOUS_KEYS -> { if (pressed) turn(-1); true }
                    AndroidKey.KEYCODE_ESCAPE -> { if (pressed) close(); true }
                    else -> false
                }
            },
    ) {
        StageHead(song.title, listOfNotNull(soundingKey(song, detail, opening.chart, semitones), place), letters, close) {
            letters = it
            reading.stageScale = it
        }
        StageRule()
        val tapped by rememberUpdatedState<(Int) -> Unit>({ by -> turn(by) })
        BoxWithConstraints(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .focusRequester(words)
                .onFocusChanged { onWords = it.isFocused }
                .focusable()
                .pointerInput(Unit) { detectTapGestures { tapped(if (it.x < size.width / 3f) -1 else 1) } }
                .semantics {
                    contentDescription = "${song.title}. Toca a la derecha para avanzar, a la izquierda para volver."
                    customActions = listOf(
                        CustomAccessibilityAction("Avanzar") { turn(1); true },
                        CustomAccessibilityAction("Volver") { turn(-1); true },
                    )
                }
                .padding(horizontal = 20.dp, vertical = 14.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            val screen = constraints.maxHeight
            Box(Modifier.widthIn(max = 900.dp).fillMaxSize().verticalScroll(pager.scroll)) {
                when {
                    detail != null -> StageWords(detail, opening.chart, semitones, { moved[index] = it }, letters, reading.showChords, pager, screen)
                    load == null -> StageNote("Cargando la canción…")
                    load is SongLoad.Failed -> Column(Modifier.widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        StageNote(load.message.ifEmpty { "No se pudo cargar la canción." })
                        BrandButton("Intentar de nuevo", retry)
                    }
                    else -> StageNote("Esta canción ya no está en la Biblioteca.")
                }
            }
        }
        if (stage.songs.size > 1) {
            StageRule()
            StageFoot(stage.songs.getOrNull(index - 1), stage.songs.getOrNull(index + 1), { show(index - 1, end = false) }) { show(index + 1, end = false) }
        }
    }
}

/** Where the song stands and where its lines are, for one turn after another. */
private class StagePager(val scroll: ScrollState) {
    /** Written each time the words are laid out ([StageLines]). */
    var lines: List<StageLine> = emptyList()

    /** A turn still sliding: a second press counts from where it is going, not from where it is. */
    private var going: Int? = null

    /** Where a turn lands; null when it leaves the song. With nothing laid out (a song that failed) every turn does. */
    fun turn(by: Int): Int? {
        val at = going ?: scroll.value
        return (if (by > 0) StagePages.next(lines, at, scroll.viewportSize) else StagePages.previous(lines, at, scroll.viewportSize)).also { going = it }
    }

    suspend fun slide(top: Int) {
        try {
            // With the phone's animations off it is there at once.
            scroll.animateScrollTo(top, tween(280))
        } finally {
            if (going == top) going = null
        }
    }
}

/**
 * The words one line after another. What marks itself a [ReadingLine] is a line a page may start on, and the song ends
 * exactly one screen after its last page starts, so that page too begins on a whole line.
 */
@Composable
private fun StageLines(pager: StagePager, screen: Int, gap: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Layout(content, modifier) { measurables, constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val space = gap.roundToPx()
        val lines = mutableListOf<StageLine>()
        var y = 0
        val placed = measurables.map { measurable ->
            val item = measurable.measure(loose)
            val top = y
            y += item.height + space
            (measurable.layoutId as? ReadingLine)?.let { lines += StageLine(top, top + item.height, heading = it == ReadingLine.Heading) }
            item to top
        }
        pager.lines = lines
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth else maxOf(constraints.minWidth, placed.maxOfOrNull { it.first.width } ?: 0)
        layout(width, StagePages.last(lines, screen) + screen) {
            placed.forEach { (item, top) -> item.placeRelative(0, top) }
        }
    }
}

/** The song's chart in the key that sounds, with the dial to move it; or its lyric. */
@Composable
private fun StageWords(
    detail: SongDetail,
    opening: Int,
    semitones: Int,
    move: (Int) -> Unit,
    size: Float,
    showChords: Boolean,
    pager: StagePager,
    screen: Int,
) {
    val chart = detail.charts.getOrNull(opening)
    val lyrics = detail.lyrics
    when {
        chart != null && chart.chordPro -> {
            val written = chart.key ?: detail.song.key
            StageLines(pager, screen, 8.dp, Modifier.fillMaxWidth()) {
                if (showChords && written != null && Transpose.rootIndex(written) != null) {
                    // Its own touches: a tap on the key at rest is not a turn of the page.
                    Box(Modifier.pointerInput(Unit) { detectTapGestures { } }) { KeyStepper(written, semitones, move) }
                }
                ChartLines(chart.content, semitones, written?.let { Transpose.key(it, semitones) }, showChords, size)
            }
        }
        chart != null -> StageLines(pager, screen, 0.dp, Modifier.horizontalScroll(rememberScrollState())) {
            // Plain text places its chords with spaces, so it moves sideways before it wraps.
            chart.content.replace("\r\n", "\n").trimEnd().split("\n").forEach { line ->
                Text(line.ifEmpty { " " }, style = plainChartStyle.scaled(size), color = BS.ink, softWrap = false, modifier = Modifier.layoutId(ReadingLine.Words))
            }
        }
        lyrics != null -> StageLines(pager, screen, 6.dp, Modifier.fillMaxWidth()) { LyricLines(lyrics, size) }
        else -> StageNote("Esta canción todavía no tiene letra ni acordes.")
    }
}

/** «Tono G»: the chart's as it sounds now, else the one the set or the Biblioteca gives. */
private fun soundingKey(song: AppSong, detail: SongDetail?, opening: Int, semitones: Int): String? {
    val chart = detail?.charts?.getOrNull(opening)?.takeIf { it.chordPro }
    val written = if (chart == null) null else chart.key ?: detail.song.key
    val key = if (written != null) Transpose.key(written, semitones) else song.key?.takeIf(String::isNotBlank) ?: song.songKey
    return key?.takeIf(String::isNotBlank)?.let { "Tono ${Transpose.shown(it)}" }
}

/** The way out, the song with its key and place in the set ([facts]), and the letters' size. */
@Composable
private fun StageHead(title: String, facts: List<String>, letters: Float, close: () -> Unit, resize: (Float) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        StageStep(LineIcons.close, "Cerrar Atril", onClick = close)
        Column(Modifier.weight(1f)) {
            Text(
                title,
                style = bsBody(17, BodyWeight.Semibold),
                color = BS.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() },
            )
            if (facts.isNotEmpty()) Text(facts.joinToString(" · "), style = bsBody(13), color = BS.inkMuted, maxLines = 1)
        }
        SizeSteps(StageTextScale, letters, resize)
    }
}

/** The song before, and «Sigue: Casa de luz · G». */
@Composable
private fun StageFoot(before: AppSong?, after: AppSong?, back: () -> Unit, next: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        StageStep(LineIcons.chevronLeft, before?.let { "Canción anterior: ${it.title}" } ?: "Canción anterior", enabled = before != null, onClick = back)
        if (after == null) {
            Text("Última canción", style = bsBody(15), color = BS.inkMuted, textAlign = TextAlign.End, modifier = Modifier.weight(1f).padding(end = 12.dp))
        } else {
            val key = after.key?.takeIf { it.isNotBlank() }
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = next)
                    .semantics { contentDescription = "Sigue: ${after.title}" + if (key != null) ", tono ${Transpose.spoken(key)}" else "" }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            ) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = BS.inkMuted)) { append("Sigue: ") }
                        append(after.title)
                    },
                    style = bsBody(15),
                    color = BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                key?.let { Text(Transpose.shown(it), style = bsLabel(15), color = BS.key, maxLines = 1) }
                LineIcon(LineIcons.chevronRight, 18.dp, BS.ink)
            }
        }
    }
}

@Composable
private fun StageStep(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .alpha(if (enabled) 1f else 0.35f)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 20.dp, BS.ink) }
}

@Composable
private fun StageRule() = Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))

/** A line in the words' place: a song still on its way, one that could not be read, one with nothing to read. */
@Composable
private fun StageNote(text: String) =
    Text(text, style = bsBody(17), color = BS.inkMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp).announced())

/** The clock and the phone's buttons go while Atril is open; a swipe from the edge shows them for a moment. */
@Composable
private fun HideSystemBars() {
    val view = LocalView.current
    val window = LocalActivity.current?.window
    DisposableEffect(window, view) {
        val bars = window?.let { WindowCompat.getInsetsController(it, view) }
        bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose { bars?.show(WindowInsetsCompat.Type.systemBars()) }
    }
}
