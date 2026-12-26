package com.owtbackstage.app.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.core.ChartLine
import com.owtbackstage.core.ChordPro
import com.owtbackstage.core.ServiceTone
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongLink
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongEditFinish
import com.owtbackstage.core.Transpose

// A song's page, as the iPhone draws it (LibraryViews.swift `SongPage`): the cover and the facts, then the chart
// (with its transposer and capo) or the lyric, then the links to listen and learn, and the last times it was played.

/** The page with its own read: what was read before shows at once, the fresh read replaces it. */
@Composable
fun SongScreen(seed: SongSeed, actions: AppActions, close: () -> Unit = {}) {
    var load by remember(seed.slug) { mutableStateOf(actions.library.openedSong(seed.slug)?.let { SongLoad.Loaded(it) } as SongLoad?) }
    var attempt by remember(seed.slug) { mutableIntStateOf(0) }
    LaunchedEffect(seed.slug, attempt) {
        // The copy kept on the phone draws at once, and stays when there is no signal; the fresh read replaces it.
        if (load == null) actions.perform({ actions.library.keptSong(seed.slug) }) { kept -> if (load == null && kept != null) load = SongLoad.Loaded(kept) }
        actions.perform({ actions.library.loadSong(seed.slug) }) { load = it }
    }
    KeepScreenOn()
    // A manager's «Editar», once the page has read its song: a fresh editor each time it opens.
    val songId = (load as? SongLoad.Loaded)?.detail?.song?.id
    var editing by remember(seed.slug) { mutableStateOf(false) }
    if (actions.managesSongs && songId != null) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 8.dp), horizontalArrangement = Arrangement.End) {
            SongEditButton { editing = true }
        }
    }
    SongPage(seed, load, retry = { attempt += 1 })
    if (editing && songId != null) {
        val runner = remember(actions) { actions.adminRunner() }
        val editor = remember(songId) { actions.songEditor(songId) }
        if (editor != null) {
            SongEditorSheet(editor, runner, toast = {}, close = { editing = false }, finished = { done ->
                editing = false
                when (done) {
                    is SongEditFinish.Saved -> attempt += 1
                    is SongEditFinish.Created -> attempt += 1
                    SongEditFinish.Deleted, SongEditFinish.Missing -> close()
                }
            })
        }
    }
}

/** How many song pages are on screen now; main thread only. */
private var screenOnHolders = 0

/**
 * The screen stays on while a song page shows (Fable review 2026-12-23): a musician reads chords with both hands on
 * the instrument, and the phone dimming mid-song is the worst moment to have to touch it. Counted, not toggled, so
 * two pages crossing in the page animation (or the tablet's split) never switch it off under the one that stays.
 */
@Composable
private fun KeepScreenOn() {
    val view = LocalView.current
    DisposableEffect(view) {
        screenOnHolders += 1
        view.keepScreenOn = true
        onDispose {
            screenOnHolders -= 1
            if (screenOnHolders <= 0) {
                screenOnHolders = 0
                view.keepScreenOn = false
            }
        }
    }
}

/** The page itself; `load` null = still reading. */
@Composable
fun SongPage(seed: SongSeed, load: SongLoad?, retry: () -> Unit) {
    val detail = (load as? SongLoad.Loaded)?.detail
    Column(Modifier.fillMaxWidth()) {
        Hero(seed, detail?.song)
        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 28.dp, bottom = 56.dp), verticalArrangement = Arrangement.spacedBy(36.dp)) {
            when (load) {
                null -> Column(
                    Modifier.clearAndSetSemantics { contentDescription = "Cargando la canción" },
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) { repeat(7) { SkeletonBlock(if (it % 3 == 0) 150.dp else 250.dp, 13.dp) } }
                SongLoad.Missing -> PageQuiet("Esta canción ya no está en la Biblioteca.")
                is SongLoad.Failed -> if (load.message.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        PageQuiet(load.message)
                        BrandButton("Intentar de nuevo", retry)
                    }
                }
                is SongLoad.Loaded -> {
                    val song = load.detail
                    // The mixes first, as on the web and the iPhone: a musician presses play, then reads.
                    if (song.mixes.isNotEmpty()) MixSection(song, seed.serviceKey)
                    // A filled chart replaces the lyric, as on the web (ADR-0018 keeps both stored).
                    if (song.charts.isNotEmpty()) {
                        ChartSection(song.charts, song.song.key, seed.serviceKey)
                    } else if (song.lyrics != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                            val reading = rememberSongReading()
                            ReadingTitle("Letra", LineIcons.lyrics, reading)
                            LyricsView(song.lyrics.orEmpty(), reading.textScale)
                        }
                    } else if (song.mixes.isEmpty()) {
                        PageQuiet("Esta canción todavía no tiene letra ni acordes.")
                    }
                    if (song.links.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            SongSectionTitle("Para escuchar y aprender", LineIcons.headphones, Modifier.padding(bottom = 6.dp))
                            song.links.forEach { SongLinkRow(it) }
                        }
                    }
                    if (song.history.isNotEmpty()) SongHistorySection(song.history, song.song.slug)
                }
            }
        }
    }
}

@Composable
private fun Hero(seed: SongSeed, song: com.owtbackstage.core.LibrarySong?) {
    val byline = song?.byline ?: seed.byline
    val written = song?.key ?: seed.key
    // From a setlist the pill says the key the team plays it in, with the song's own beside it, as the setlist's row.
    val key = seed.serviceKey ?: written
    val original = ServiceTone.original(seed.serviceKey, written)
    val bpm = song?.bpm ?: seed.bpm
    val timeSig = song?.timeSig ?: seed.timeSig
    Box(Modifier.fillMaxWidth()) {
        // The record's own colours behind the head: the small tile, blurred past recognition and faded into
        // the page (ADR-0088). An atmosphere, never a picture.
        if (!seed.cover.isNullOrBlank()) {
            Box(
                Modifier
                    .matchParentSize()
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawWithContent {
                        drawContent()
                        drawRect(
                            Brush.verticalGradient(0.25f to Color.Black, 1f to Color.Transparent),
                            blendMode = BlendMode.DstIn,
                        )
                    },
            ) {
                RemoteImage(seed.cover, Modifier.matchParentSize().blur(60.dp).alpha(0.30f)) {}
            }
        }
        Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Box(Modifier.shadow(18.dp, RoundedCornerShape(10.dp)).background(BS.base, RoundedCornerShape(10.dp))) { Cover(seed.coverLarge ?: seed.cover, 168.dp) }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    song?.title ?: seed.title,
                    style = bsDisplay(44).copy(lineHeight = 42.sp),
                    color = BS.ink,
                    modifier = Modifier.semantics { heading() },
                )
                byline?.let { Text(it, style = bsBody(17), color = BS.inkMuted) }
            }
            if (key != null || bpm != null || timeSig != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    key?.let { KeyPill(it, large = true) }
                    original?.let { Text("orig. ${Transpose.shown(it)}", style = bsBody(14), color = BS.inkDim, maxLines = 1) }
                    bpm?.let { FactPill("$it bpm", LineIcons.metronome) }
                    timeSig?.let { FactPill(it, null) }
                }
            }
        }
    }
}

@Composable
private fun FactPill(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector?) {
    Row(
        Modifier.border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape).padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        icon?.let { LineIcon(it, 12.dp, BS.inkMuted) }
        Text(text, style = bsLabel(13), color = BS.inkMuted)
    }
}

/** A section's title on the song page: an accent icon tile, the small caps, a hairline. */
@Composable
internal fun SongSectionTitle(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(BS.accent.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) { LineIcon(icon, 13.dp, BS.accent) }
        Box(Modifier.weight(1f)) { SheetTitle(text, hairline = true) }
    }
}

@Composable
internal fun PageQuiet(text: String) {
    Text(text, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.fillMaxWidth())
}

// Lyrics

/** The lyric in the editor's plain format: `# Coro` an eyebrow, a blank line a breath. [scale]: «A−» / «A+». */
@Composable
fun LyricsView(text: String, scale: Float = 1f) {
    SelectionContainer {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            text.replace("\r\n", "\n").split("\n").forEachIndexed { index, line ->
                when {
                    line.startsWith("# ") -> LyricEyebrow(line.drop(2), Modifier.padding(top = if (index == 0) 0.dp else 16.dp), scale)
                    line.isBlank() -> Spacer(Modifier.height(8.dp))
                    else -> Text(marked(line), style = bsBody(17).scaled(scale), color = BS.ink)
                }
            }
        }
    }
}

/** `**fuerte**` and `*énfasis*`, as the editor writes them; anything else as typed. */
fun marked(line: String): AnnotatedString = buildAnnotatedString {
    var i = 0
    while (i < line.length) {
        val bold = line.startsWith("**", i)
        val mark = if (bold) "**" else if (line[i] == '*') "*" else null
        val close = mark?.let { line.indexOf(it, i + it.length) } ?: -1
        if (mark != null && close > i + mark.length) {
            val style = if (bold) SpanStyle(fontWeight = FontWeight.SemiBold, fontFamily = BackstageFonts.bodySemibold) else SpanStyle(fontStyle = FontStyle.Italic)
            pushStyle(style)
            append(line.substring(i + mark.length, close))
            pop()
            i = close + mark.length
        } else {
            append(line[i])
            i += 1
        }
    }
}

@Composable
private fun LyricEyebrow(text: String, modifier: Modifier = Modifier, scale: Float = 1f) {
    Text(text.uppercase(), style = bsLabel(12, 0.22f).scaled(scale), color = BS.inkMuted, modifier = modifier.semantics { heading() })
}

// Chords

/**
 * The chart, with the key it is shown in: − and + move every chord a semitone, and the pill in the middle
 * returns to the key it was written in. [serviceKey]: opened from a setlist, so it starts in that key ([ServiceTone]).
 */
@Composable
fun ChartSection(charts: List<SongChart>, songKey: String?, serviceKey: String? = null) {
    // Started again when the charts themselves change (the fresh read after the kept copy): the same index and the
    // same semitones over another chart would be another key.
    val keys = charts.map { it.key }
    var selected by rememberSaveable(keys, songKey, serviceKey) { mutableIntStateOf(ServiceTone.opening(charts, songKey, serviceKey).chart) }
    var semitones by rememberSaveable(keys, songKey, serviceKey) { mutableIntStateOf(ServiceTone.opening(charts, songKey, serviceKey).semitones) }
    // The letter size, and «Acordes» off for someone who only sings (the chart's words alone): both kept on the phone.
    val reading = rememberSongReading()
    val showChords = reading.chordsOn
    val chart = charts[selected.coerceIn(0, charts.size - 1)]
    val written = chart.key ?: songKey
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        ReadingTitle("Acordes", LineIcons.guitar, reading)
        if (charts.size > 1) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                charts.forEachIndexed { index, option ->
                    val on = index == selected
                    Text(
                        // Never upper-cased whole: «F♯m» would read «F♯M», the other key.
                        option.key?.let { "TONO ${Transpose.shown(it)}" } ?: "VERSIÓN ${index + 1}",
                        style = bsLabel(11, 0.09f),
                        color = if (on) BS.accent else BS.inkDim,
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(if (on) BS.accent.copy(alpha = 0.12f) else Color.Transparent)
                            .border(1.dp, if (on) BS.accent.copy(alpha = 0.35f) else BS.ink.copy(alpha = 0.12f), CircleShape)
                            .clickable(role = Role.Tab) {
                                selected = index
                                semitones = 0
                            }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }
        }
        if (chart.chordPro) {
            // The switch first: what it hides sits below it, so it never moves under the finger.
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Switch) { reading.turnChords(!showChords) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Acordes", style = bsBody(15, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
                Switch(
                    checked = showChords,
                    onCheckedChange = reading::turnChords,
                    colors = SwitchDefaults.colors(checkedTrackColor = BS.accent, checkedThumbColor = BS.base),
                )
            }
            // Only a key the transposer can read gets the dial: «Do» would move the chords and leave the pill still.
            val root = written?.let(Transpose::rootIndex)
            if (showChords && written != null && root != null) {
                Transposer(written, semitones) { semitones = it }
                Transpose.capo(root + semitones)?.let { CapoHint(it) }
            }
            ChordProView(chart.content, semitones, written?.let { Transpose.key(it, semitones) }, showChords, reading.textScale)
        } else {
            // Plain text places its chords with spaces: one fixed-width block, scrolled sideways.
            Box(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(BS.accent.copy(alpha = 0.05f))
                    .border(1.dp, BS.accent.copy(alpha = 0.18f), RoundedCornerShape(12.dp))
                    .horizontalScroll(rememberScrollState()),
            ) {
                SelectionContainer {
                    Text(
                        chart.content,
                        style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 14.sp, lineHeight = 20.sp).scaled(reading.textScale),
                        color = BS.ink,
                        softWrap = false,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun Transposer(written: String, semitones: Int, set: (Int) -> Unit) {
    val atRest = semitones % 12 == 0
    val shown = Transpose.key(written, semitones)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Step(LineIcons.minus, "Bajar medio tono") { set(semitones - 1) }
        Column(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .clickable(enabled = !atRest, role = Role.Button) { set(0) }
                .semantics {
                    contentDescription = "Tono ${Transpose.spoken(shown)}"
                    if (!atRest) stateDescription = "Toca para volver al tono original, ${Transpose.spoken(written)}"
                }
                .padding(4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            KeyPill(shown, large = true)
            Text(if (atRest) "ORIGINAL" else "ORIG. ${Transpose.shown(written)}", style = bsLabel(9, 0.11f), color = BS.inkDim)
        }
        Step(LineIcons.plus, "Subir medio tono") { set(semitones + 1) }
    }
}

@Composable
private fun Step(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 15.dp, BS.ink) }
}

/** Where a guitar puts the capo to play this key with open chords. */
@Composable
private fun CapoHint(capo: Pair<Int, String>) {
    val (fret, shape) = capo
    val words = if (fret == 0) "Acordes abiertos ($shape)" else "Capo $fret · formas de $shape"
    Text(
        words.uppercase(),
        style = bsLabel(11, 0.09f),
        color = BS.accent,
        modifier = Modifier
            .border(1.dp, BS.accent.copy(alpha = 0.30f), CircleShape)
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .semantics { contentDescription = if (fret == 0) "Acordes abiertos en $shape" else "Capo en el traste $fret, con formas de $shape" },
    )
}

/**
 * A ChordPro chart: every chord sits over the word it falls on, and a long line wraps between words with its
 * chords still over them. [sounding]: the key it is heard in, which names every moved chord (ADR-0101).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ChordProView(content: String, semitones: Int, sounding: String?, showChords: Boolean = true, scale: Float = 1f) {
    // The brand's own face: a fixed-width one is only for charts that place their chords with spaces.
    val chordStyle = bsBody(15, BodyWeight.Semibold).copy(lineHeight = 18.sp).scaled(scale)
    val wordStyle = bsBody(16).scaled(scale)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        ChordPro.lines(content, showChords).forEachIndexed { index, line ->
            when (line) {
                is ChartLine.Heading -> LyricEyebrow(line.text, Modifier.padding(top = if (index == 0) 0.dp else 14.dp), scale)
                ChartLine.Blank -> Spacer(Modifier.height(6.dp))
                is ChartLine.Text -> Text(line.text, style = wordStyle, color = BS.ink)
                is ChartLine.Chords -> {
                    val units = ChordPro.units(line.segments)
                    val wordless = units.all { it.words.isBlank() }
                    FlowRow(
                        Modifier.clearAndSetSemantics { contentDescription = line.segments.joinToString("") { it.lyric } },
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        units.forEach { unit ->
                            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                // A word with no chord keeps the row's height and takes no width of its own, or a
                                // short word («a», «y») would be pushed away from the next one.
                                val chord = unit.chord
                                if (chord != null) {
                                    Text(Transpose.shownChord(Transpose.chord(chord, semitones, sounding)), style = chordStyle, color = BS.accent, softWrap = false, modifier = Modifier.padding(end = 6.dp))
                                } else {
                                    Text(" ", style = chordStyle, modifier = Modifier.width(0.dp))
                                }
                                if (!wordless) {
                                    // A plain space at a word's edge would be trimmed away and close the gap.
                                    Text(unit.words.replace(' ', '\u00A0'), style = wordStyle, color = BS.ink, softWrap = false)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

// Links

@Composable
private fun SongLinkRow(link: SongLink) {
    val uri = LocalUriHandler.current
    val parsed = runCatching { Uri.parse(link.url) }.getOrNull()
    // Only an https address opens: a link is typed by hand in the admin.
    val safe = parsed?.scheme == "https"
    val host = parsed?.host?.removePrefix("www.")
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = safe, role = Role.Button, onClickLabel = "Abrir fuera de Backstage") { uri.openUri(link.url) }
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(BS.ink.copy(alpha = 0.07f)),
            contentAlignment = Alignment.Center,
        ) {
            LineIcon(
                when (link.kind) {
                    "video" -> LineIcons.video
                    "tutorial" -> LineIcons.tutorial
                    else -> LineIcons.headphones
                },
                15.dp,
                BS.inkMuted,
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(link.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            host?.let { Text(it, style = bsBody(13), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        LineIcon(LineIcons.arrowUpRight, 13.dp, BS.inkDim)
    }
}
