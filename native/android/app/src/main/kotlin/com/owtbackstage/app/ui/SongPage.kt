package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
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
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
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
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.app.Metronome
import com.owtbackstage.core.ChartLine
import com.owtbackstage.core.ChordPro
import com.owtbackstage.core.Mixes
import com.owtbackstage.core.Practice
import com.owtbackstage.core.ServiceTone
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongDetail
import com.owtbackstage.core.SongLink
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongEditFinish
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.following
import com.owtbackstage.core.stage

// A song's page, as the iPhone and the web draw it (ADR-0102): the cover and the facts with play at their end, then the
// chart under its one row of controls, or the lyric, and «Sigue» when a service's set opened it; then the mixes, the
// links to listen and learn, and the last times it was played.

/**
 * The page with its own scroll and its own read: what was read before shows at once, the fresh read replaces it.
 * [next] opens the set's next song in this one's place; null where the page has no set under it.
 */
@Composable
fun SongScreen(seed: SongSeed, actions: AppActions, close: () -> Unit = {}, next: ((SongSeed) -> Unit)? = null) {
    var load by remember(seed.slug) { mutableStateOf(actions.library.openedSong(seed.slug)?.let { SongLoad.Loaded(it) } as SongLoad?) }
    var attempt by remember(seed.slug) { mutableIntStateOf(0) }
    LaunchedEffect(seed.slug, attempt) {
        // The copy kept on the phone draws at once, and stays when there is no signal; the fresh read replaces it.
        if (load == null) actions.perform({ actions.library.keptSong(seed.slug) }) { kept -> if (load == null && kept != null) load = SongLoad.Loaded(kept) }
        actions.perform({ actions.library.loadSong(seed.slug) }) { load = it }
    }
    KeepScreenOn()
    val scroll = rememberScrollState()
    val auto = remember(scroll) { Autoscroll(scroll) }
    // A manager's «Editar», once the page has read its song: a fresh editor each time it opens.
    val songId = (load as? SongLoad.Loaded)?.detail?.song?.id
    var editing by remember(seed.slug) { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .watchedBy(auto)
                .verticalScroll(scroll)
                .onGloballyPositioned { auto.page = it }
                .navigationBarsPadding(),
        ) {
            ReadingColumn {
                SongPage(
                    seed,
                    load,
                    retry = { attempt += 1 },
                    next = next,
                    edit = if (actions.managesSongs && songId != null) ({ editing = true }) else null,
                    auto = auto,
                )
            }
        }
        val bpm = (load as? SongLoad.Loaded)?.detail?.song?.bpm ?: seed.bpm
        AutoscrollBar(auto, bpm, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 12.dp))
    }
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

/** How many song pages (and Atril over them) are on screen now; main thread only. */
private var screenOnHolders = 0

/**
 * The screen stays on while a song page shows (Fable review 2026-12-23): a musician reads chords with both hands on
 * the instrument, and the phone dimming mid-song is the worst moment to have to touch it. Counted, not toggled, so
 * two pages crossing in the page animation (or the tablet's split) never switch it off under the one that stays.
 */
@Composable
internal fun KeepScreenOn() {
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

/**
 * The page itself; `load` null = still reading. [edit]: a manager's «Editar». [auto]: moves the scroll the page stands
 * in; null in a drawing test.
 */
@Composable
internal fun SongPage(
    seed: SongSeed,
    load: SongLoad?,
    retry: () -> Unit,
    next: ((SongSeed) -> Unit)? = null,
    edit: (() -> Unit)? = null,
    auto: Autoscroll? = null,
) {
    val detail = (load as? SongLoad.Loaded)?.detail
    val stand: (() -> Unit)? = LocalOpenStage.current?.let { open ->
        {
            // Atril covers the page, and with it the only way to stop either of them.
            auto?.stop()
            Metronome.stop()
            open(seed.stage())
        }
    }
    Column(Modifier.fillMaxWidth()) {
        Hero(seed, detail, edit)
        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 56.dp), verticalArrangement = Arrangement.spacedBy(36.dp)) {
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
                    val lyrics = song.lyrics
                    val following = if (next != null) seed.following else null
                    // The words first: play stands in the hero, and the first chord shows without scrolling.
                    if (song.charts.isNotEmpty() || lyrics != null || song.mixes.isEmpty() || following != null) {
                        Column(Modifier.onGloballyPositioned { auto?.place(it) }, verticalArrangement = Arrangement.spacedBy(24.dp)) {
                            // A filled chart replaces the lyric, as on the web (ADR-0018 keeps both stored).
                            if (song.charts.isNotEmpty()) {
                                ChartSection(song.charts, song.song.key, seed.serviceKey, stand, auto)
                            } else if (lyrics != null) {
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    val reading = rememberSongReading()
                                    SideEffect { auto?.lines = Practice.countLines(lyrics) }
                                    ReadingHeader("Letra", LineIcons.lyrics, reading, chords = false, auto = auto)
                                    stand?.let { StageButton(it) }
                                    LyricsView(lyrics, reading.textScale)
                                }
                            } else if (song.mixes.isEmpty()) {
                                PageQuiet("Esta canción todavía no tiene letra ni acordes.")
                            }
                            if (next != null && following != null) NextInSet(following) { next(following) }
                        }
                    }
                    if (song.mixes.isNotEmpty()) MixSection(song, seed.serviceKey)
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

/** «Atril»: this song on the whole screen, with the rest of its set behind it when it was opened from one. */
@Composable
private fun StageButton(onClick: () -> Unit) = SongPill("Atril", onClick, icon = LineIcons.expand)

/** «Sigue: Casa de luz · G»: on Sunday there is one right answer to «what now», and it used to take three taps. */
@Composable
private fun NextInSet(song: SongSeed, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    val key = song.serviceKey
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .clip(shape)
            .background(BS.accent.copy(alpha = 0.10f))
            .border(1.dp, BS.accent.copy(alpha = 0.30f), shape)
            .clickable(role = Role.Button, onClickLabel = "Abrir la canción que sigue", onClick = onClick)
            .semantics { contentDescription = "Sigue: ${song.title}" + if (key != null) ", tono ${Transpose.spoken(key)}" else "" }
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(color = BS.inkMuted, fontFamily = BackstageFonts.body)) { append("Sigue: ") }
                append(song.title)
            },
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.ink,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        key?.let { Text(Transpose.shown(it), style = bsLabel(17), color = BS.key, maxLines = 1) }
        LineIcon(LineIcons.chevronRight, 16.dp, BS.accent)
    }
}

/** On a phone one row, the sleeve beside the name, then the pills: it used to take half the screen before the first chord. */
@Composable
private fun Hero(seed: SongSeed, detail: SongDetail?, edit: (() -> Unit)?) {
    val song = detail?.song
    val title = song?.title ?: seed.title
    val byline = song?.byline ?: seed.byline
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val compact = maxWidth < 600.dp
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
        Column(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = if (compact) 12.dp else 20.dp),
            verticalArrangement = Arrangement.spacedBy(if (compact) 8.dp else 18.dp),
        ) {
            Row(verticalAlignment = if (compact) Alignment.CenterVertically else Alignment.Top, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.shadow(if (compact) 8.dp else 18.dp, RoundedCornerShape(10.dp)).background(BS.base, RoundedCornerShape(10.dp))) {
                    Cover(seed.coverLarge ?: seed.cover, if (compact) 72.dp else 168.dp)
                }
                if (compact) HeroTitle(title, byline, 28, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
                edit?.let { SongEditButton(it) }
            }
            if (!compact) HeroTitle(title, byline, 44)
            HeroPills(seed, detail)
        }
    }
}

@Composable
private fun HeroTitle(title: String, byline: String?, size: Int, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(if (size > 30) 8.dp else 4.dp)) {
        Text(title, style = bsDisplay(size).copy(lineHeight = (size * 0.96f).sp), color = BS.ink, modifier = Modifier.semantics { heading() })
        byline?.let { Text(it, style = bsBody(if (size > 30) 17 else 15), color = BS.inkMuted) }
    }
}

/** The key, the tempo and the bar, and play at their end. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroPills(seed: SongSeed, detail: SongDetail?) {
    val song = detail?.song
    val written = song?.key ?: seed.key
    // From a setlist the pill says the key the team plays it in, with the song's own beside it, as the setlist's row.
    val key = seed.serviceKey ?: written
    val original = ServiceTone.original(seed.serviceKey, written)
    val bpm = song?.bpm ?: seed.bpm
    val timeSig = song?.timeSig ?: seed.timeSig
    val mix = detail?.let { Mixes.first(it, seed.serviceKey) }
    if (key == null && bpm == null && timeSig == null && mix == null) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            Modifier.weight(1f).heightIn(min = 48.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            key?.let { KeyPill(it, large = true) }
            original?.let { Text("orig. ${Transpose.shown(it)}", style = bsBody(14), color = BS.inkDim, maxLines = 1) }
            bpm?.let { TempoPill(it, timeSig) }
            timeSig?.let { FactPill(it) }
        }
        if (detail != null && mix != null) SongPlayButton(detail, mix)
    }
}

@Composable
private fun FactPill(text: String) {
    Text(
        text,
        style = bsLabel(13),
        color = BS.inkMuted,
        modifier = Modifier.border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape).padding(horizontal = 12.dp, vertical = 7.dp),
    )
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
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) { LyricLines(text, scale) }
    }
}

/** The lyric's lines, one after another, for whatever holds them ([ChartLines]). */
@Composable
internal fun LyricLines(text: String, scale: Float) {
    text.replace("\r\n", "\n").split("\n").forEachIndexed { index, line ->
        when {
            line.startsWith("# ") -> LyricEyebrow(line.drop(2), Modifier.layoutId(ReadingLine.Heading).padding(top = if (index == 0) 0.dp else 16.dp), scale)
            line.isBlank() -> Spacer(Modifier.height(8.dp))
            else -> Text(marked(line), style = bsBody(17).scaled(scale), color = BS.ink, modifier = Modifier.layoutId(ReadingLine.Words))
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
 * The chart under ONE row of controls: − key + ([KeyStepper]) and [stand]'s «Atril». The rest of what can be set folds
 * into «Aa». [serviceKey]: opened from a setlist, so it starts in that key ([ServiceTone]).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChartSection(charts: List<SongChart>, songKey: String?, serviceKey: String? = null, stand: (() -> Unit)? = null, auto: Autoscroll? = null) {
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
    // Only a key the transposer can read gets the dial: «Do» would move the chords and leave the key still.
    val moves = chart.chordPro && showChords && written != null && Transpose.rootIndex(written) != null
    SideEffect { auto?.lines = Practice.countLines(chart.content) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ReadingHeader("Acordes", LineIcons.guitar, reading, chords = chart.chordPro, auto = auto)
        if (charts.size > 1) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                charts.forEachIndexed { index, option ->
                    val on = index == selected
                    SongPill(
                        option.key?.let { "Tono ${Transpose.shown(it)}" } ?: "Versión ${index + 1}",
                        onClick = {
                            selected = index
                            semitones = 0
                        },
                        modifier = Modifier.semantics { this.selected = on },
                        active = on,
                        label = (option.key?.let { "Tono ${Transpose.spoken(it)}, versión" } ?: "Versión") + " ${index + 1} de ${charts.size}",
                    )
                }
            }
        }
        val fixed = if (chart.chordPro) null else written
        if (moves || fixed != null || stand != null) {
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                if (moves) KeyStepper(written, semitones) { semitones = it }
                // A chart in plain text cannot be moved; the key it is written in still stands here.
                fixed?.let { Text("Tono ${Transpose.shown(it)}", style = bsBody(15), color = BS.inkMuted) }
                stand?.let { StageButton(it) }
            }
        }
        if (chart.chordPro) {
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
                        style = plainChartStyle.scaled(reading.textScale),
                        color = BS.ink,
                        softWrap = false,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
        }
    }
}

/** A chart in plain text: its chords line up with the words only in a fixed width. */
internal val plainChartStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 14.sp, lineHeight = 20.sp)

/**
 * The key a chart is read in, and the two half steps. Under the key, the capo that plays it with open chords; once moved,
 * the key it was written in, and the key itself is the way back to it.
 */
@Composable
internal fun KeyStepper(written: String, semitones: Int, set: (Int) -> Unit) {
    val moved = semitones.mod(12) != 0
    val sounding = Transpose.key(written, semitones)
    val capo = Transpose.rootIndex(written)?.let { Transpose.capo(it + semitones) }
    val capoText = capo?.let { (fret, shape) -> if (fret == 0) "sin capo" else "capo $fret · ${Transpose.shown(shape)}" }
    val caption = if (moved) "orig. ${Transpose.shown(written)}" else capoText
    val capoSpoken = capo?.let { (fret, shape) -> if (fret == 0) "sin capo" else "capo en el traste $fret con formas de $shape" }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Step(LineIcons.minus, "Bajar medio tono") { set(semitones - 1) }
        Column(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .clickable(enabled = moved, role = Role.Button) { set(0) }
                .semantics {
                    contentDescription = listOfNotNull("Tono ${Transpose.spoken(sounding)}", capoSpoken).joinToString(", ")
                    if (moved) stateDescription = "Toca para volver al tono original, ${Transpose.spoken(written)}"
                    // The buttons beside it change it: TalkBack says the new key without leaving them.
                    liveRegion = LiveRegionMode.Polite
                }
                .defaultMinSize(minWidth = 76.dp, minHeight = 48.dp)
                .padding(horizontal = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Text(Transpose.shown(sounding), style = bsLabel(19), color = BS.key, maxLines = 1)
            caption?.let { Text(it, style = bsBody(12), color = BS.inkMuted, maxLines = 1) }
        }
        Step(LineIcons.plus, "Subir medio tono") { set(semitones + 1) }
        // With the key moved its caption names the original, so the capo steps beside it.
        if (moved && capoText != null) Text(capoText, style = bsBody(12), color = BS.inkMuted, maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
    }
}

@Composable
private fun Step(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .padding(3.dp)
            .border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape),
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 15.dp, BS.ink) }
}

/**
 * A ChordPro chart: every chord sits over the word it falls on, and a long line wraps between words with its
 * chords still over them. [sounding]: the key it is heard in, which names every moved chord (ADR-0101).
 */
@Composable
fun ChordProView(content: String, semitones: Int, sounding: String?, showChords: Boolean = true, scale: Float = 1f) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        ChartLines(content, semitones, sounding, showChords, scale)
    }
}

/** The step the chords take when the key changes: up from below for a higher key, down for a lower one, none at first. */
private class ChordStep(val direction: Int) {
    val shown = Animatable(if (direction == 0) 1f else 0f)
}

@Composable
private fun rememberChordStep(content: String, semitones: Int): ChordStep {
    val last = remember(content) { intArrayOf(semitones) }
    val step = remember(content, semitones) {
        // With the phone's animations off the new chords are simply there.
        val still = !ValueAnimator.areAnimatorsEnabled()
        ChordStep(if (still) 0 else Transpose.direction(last[0], semitones)).also { last[0] = semitones }
    }
    LaunchedEffect(step) { step.shown.animateTo(1f, tween(200)) }
    return step
}

/** What a line is to Atril's pages, as its `layoutId` ([StageLines]): it starts on one, and a heading stays with its words. */
internal enum class ReadingLine { Heading, Words }

/** The chart's lines, one after another, for whatever holds them: the page's column or Atril's pages. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChartLines(content: String, semitones: Int, sounding: String?, showChords: Boolean, scale: Float) {
    // The brand's own face: a fixed-width one is only for charts that place their chords with spaces.
    val chordStyle = bsBody(15, BodyWeight.Semibold).copy(lineHeight = 18.sp).scaled(scale)
    val wordStyle = bsBody(16).scaled(scale)
    // Only the chords move with the key; the words stay where the eye left them.
    val step = rememberChordStep(content, semitones)
    val stepping = Modifier.graphicsLayer {
        alpha = step.shown.value
        translationY = (1f - step.shown.value) * step.direction * 6.dp.toPx()
    }
    ChordPro.lines(content, showChords).forEachIndexed { index, line ->
        when (line) {
            is ChartLine.Heading -> LyricEyebrow(line.text, Modifier.layoutId(ReadingLine.Heading).padding(top = if (index == 0) 0.dp else 14.dp), scale)
            ChartLine.Blank -> Spacer(Modifier.height(6.dp))
            is ChartLine.Text -> Text(line.text, style = wordStyle, color = BS.ink, modifier = Modifier.layoutId(ReadingLine.Words))
            is ChartLine.Chords -> {
                val units = ChordPro.units(line.segments)
                val wordless = units.all { it.words.isBlank() }
                FlowRow(
                    Modifier.layoutId(ReadingLine.Words).clearAndSetSemantics { contentDescription = line.segments.joinToString("") { it.lyric } },
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    units.forEach { unit ->
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            // A word with no chord keeps the row's height and takes no width of its own, or a
                            // short word («a», «y») would be pushed away from the next one.
                            val chord = unit.chord
                            if (chord != null) {
                                Text(
                                    Transpose.shownChord(Transpose.chord(chord, semitones, sounding)),
                                    style = chordStyle,
                                    color = BS.accent,
                                    softWrap = false,
                                    modifier = Modifier.padding(end = 6.dp).then(stepping),
                                )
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
