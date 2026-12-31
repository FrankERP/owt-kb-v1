package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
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
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.app.Metronome
import com.owtbackstage.core.ChartLine
import com.owtbackstage.core.ChordPro
import com.owtbackstage.core.Mixes
import com.owtbackstage.core.Practice
import com.owtbackstage.core.ServiceTone
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongColumnRule
import com.owtbackstage.core.SongPartIndex
import com.owtbackstage.core.SongDetail
import com.owtbackstage.core.SongLink
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongTitle
import com.owtbackstage.core.SongEditFinish
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.following
import com.owtbackstage.core.lyricLines
import com.owtbackstage.core.songParts
import com.owtbackstage.core.stage
import kotlin.math.roundToInt

// A song's page, as the iPhone and the web draw it (ADR-0102): the cover and the facts with play at their end, then the
// chart under its one row of controls, or the lyric, and «Sigue» when a service's set opened it; then the mixes, the
// links to listen and learn, and the last times it was played.

/**
 * The page with its own scroll and its own read: what was read before shows at once, the fresh read replaces it.
 * [next] goes on to the set's next song ([SongSet]); null where the page has no set under it.
 */
@Composable
fun SongScreen(seed: SongSeed, actions: AppActions, close: () -> Unit = {}, next: ((SongSeed) -> Unit)? = null) {
    var load by remember(seed.slug) { mutableStateOf(actions.library.openedSong(seed.slug)?.let { SongLoad.Loaded(it) } as SongLoad?) }
    var attempt by remember(seed.slug) { mutableIntStateOf(0) }
    val inFront = LocalSongInFront.current
    LaunchedEffect(seed.slug, attempt, inFront) {
        // The copy kept on the phone draws at once, and stays when there is no signal; the fresh read replaces it.
        if (load == null) actions.perform({ actions.library.keptSong(seed.slug) }) { kept -> if (load == null && kept != null) load = SongLoad.Loaded(kept) }
        // Beside the song on screen the phone's copy is enough; with none, its words are asked for now.
        actions.perform({
            val kept = if (inFront) null else actions.library.keptSong(seed.slug)
            kept?.let { SongLoad.Loaded(it) } ?: actions.library.loadSong(seed.slug)
        }) { load = it }
    }
    KeepScreenOn()
    val scroll = rememberScrollState()
    val auto = remember(scroll) { Autoscroll(scroll) }
    // Another song took its place: coming back to it is opening it again, from the top.
    LaunchedEffect(inFront) {
        if (!inFront) {
            auto.stop()
            scroll.scrollTo(0)
        }
    }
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
            // As wide as two columns of words: the rest of the page keeps the reading column ([columnWide]).
            ReadingColumn(max = SONG_WIDE) {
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
    val reading = rememberSongReading()
    // The chart and the key it is read in: what was picked here or in Atril, else what the song opens on.
    val opening = detail?.let { reading.picks.shown(seed.slug, seed.serviceKey, it.charts, it.song.key) }
    val stand: (() -> Unit)? = LocalOpenStage.current?.let { open ->
        {
            // Atril covers the page, and with it the only way to stop either of them.
            auto?.stop()
            Metronome.stop()
            open(seed.stage())
        }
    }
    // The menu's sections: only what this song has, in the order it is drawn. One alone needs no menu.
    val chart = detail?.charts?.getOrNull(opening?.chart ?: 0)
    val words = when {
        detail == null -> null
        detail.charts.isNotEmpty() -> "Acordes"
        detail.lyrics != null -> "Letra"
        else -> null
    }
    val sections = if (detail == null) emptyList() else listOfNotNull(
        words,
        "Ensayo".takeIf { detail.mixes.isNotEmpty() },
        "Escuchar".takeIf { detail.links.isNotEmpty() },
        "Historial".takeIf { detail.history.isNotEmpty() },
    )
    val menu = sections.size > 1
    // A chart in plain text is one block, with no headings to go to.
    val text = if (chart != null) chart.content.takeIf { chart.chordPro } else detail?.lyrics
    val parts = remember(text) { songParts(text.orEmpty()) }
    val air = with(LocalDensity.current) { MENU_AIR.roundToPx() }
    val places = auto?.let { remember(it, seed.slug, air) { SongPlaces(it, air) } }
    fun Modifier.section(name: String) = onGloballyPositioned { places?.sectionStands(sections.indexOf(name), it) }
    CompositionLocalProvider(LocalSongPlaces provides places) {
        Column(Modifier.fillMaxWidth()) {
            Hero(seed, detail, opening, edit)
            if (menu) SongMenu(sections, if (words != null) parts else emptyList(), places, Modifier.padding(top = 8.dp))
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = if (menu) MENU_AIR else 20.dp, bottom = 56.dp), verticalArrangement = Arrangement.spacedBy(36.dp)) {
                when (load) {
                    null -> Column(
                        Modifier.clearAndSetSemantics { contentDescription = "Cargando la canción" },
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) { repeat(7) { SkeletonBlock(if (it % 3 == 0) 150.dp else 250.dp, 13.dp) } }
                    SongLoad.Missing -> QuietState("Esta canción ya no está en la Biblioteca.")
                    is SongLoad.Failed -> if (load.message.isNotEmpty()) {
                        QuietState(load.message, QuietIcon.Failed, run = retry)
                    }
                    is SongLoad.Loaded -> {
                        val song = load.detail
                        val shown = opening ?: ServiceTone.Opening()
                        val lyrics = song.lyrics
                        // The words first: play stands in the hero, and the first chord shows without scrolling.
                        if (song.charts.isNotEmpty() || lyrics != null || song.mixes.isEmpty()) {
                            Column(
                                Modifier.onGloballyPositioned {
                                    auto?.place(it)
                                    if (words != null) places?.sectionStands(0, it)
                                },
                                verticalArrangement = Arrangement.spacedBy(24.dp),
                            ) {
                                // A filled chart replaces the lyric, as on the web (ADR-0018 keeps both stored).
                                if (song.charts.isNotEmpty()) {
                                    ChartSection(song.charts, song.song.key, seed.serviceKey, shown, reading, named = menu, stand = stand, auto = auto) { picked ->
                                        reading.picks = reading.picks.with(seed.slug, seed.serviceKey, song.charts, song.song.key, picked)
                                    }
                                } else if (lyrics != null) {
                                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                        SideEffect { auto?.lines = Practice.countLines(lyrics) }
                                        Box(Modifier.columnWide()) {
                                            ReadingHeader("Letra", LineIcons.lyrics, reading, chords = false, named = menu, stand = stand, auto = auto)
                                        }
                                        LyricsView(lyrics, reading.textScale, auto)
                                    }
                                } else if (song.mixes.isEmpty()) {
                                    QuietState("Esta canción todavía no tiene letra ni acordes.", LineIcons.note)
                                }
                            }
                        }
                    }
                }
                // Whatever this song's own read said, even with no signal and nothing kept: on Sunday there is one right
                // answer to «what now», and a song that will not open must not leave the set stuck on it.
                val following = if (load != null && next != null) seed.following else null
                if (next != null && following != null) Box(Modifier.columnWide()) { NextInSet(following) { next(following) } }
                if (detail != null) {
                    if (detail.mixes.isNotEmpty()) Box(Modifier.section("Ensayo").columnWide()) { MixSection(detail, seed.serviceKey) }
                    if (detail.links.isNotEmpty()) {
                        Column(Modifier.section("Escuchar").columnWide(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            SongSectionTitle("Para escuchar y aprender", LineIcons.headphones, Modifier.padding(bottom = 6.dp))
                            detail.links.forEach { SongLinkRow(it) }
                        }
                    }
                    if (detail.history.isNotEmpty()) Box(Modifier.section("Historial")) { SongHistorySection(detail.history, detail.song.slug) }
                }
            }
        }
    }
}

/** «Atril»: this song on the whole screen, with the rest of its set behind it when it was opened from one. */
@Composable
internal fun StageButton(onClick: () -> Unit) = SongPill("Atril", onClick, icon = LineIcons.expand)

/** «Sigue: Casa de luz · G»: on Sunday there is one right answer to «what now», and it used to take three taps. */
@Composable
private fun NextInSet(song: SongSeed, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    val title = SongTitle.main(song.title)
    val key = song.serviceKey
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .clickable(role = Role.Button, onClickLabel = "Abrir la canción que sigue", onClick = onClick)
            .clip(shape)
            .background(BS.accent.copy(alpha = 0.10f))
            .border(1.dp, BS.accent.copy(alpha = 0.30f), shape)
            .semantics { contentDescription = "Sigue: $title" + if (key != null) ", tono ${Transpose.spoken(key)}" else "" }
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(color = BS.inkMuted, fontFamily = BackstageFonts.body)) { append("Sigue: ") }
                append(title)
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

/**
 * On a phone one row, the sleeve beside the name, then the pills: it used to take half the screen before the first chord.
 * A tablet on its side is wide and low, so there too the name stands beside the sleeve.
 */
@Composable
private fun Hero(seed: SongSeed, detail: SongDetail?, opening: ServiceTone.Opening?, edit: (() -> Unit)?) {
    val song = detail?.song
    val title = song?.title ?: seed.title
    val byline = song?.byline ?: seed.byline
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val compact = maxWidth < 600.dp
        val low = !compact && LocalConfiguration.current.screenHeightDp < 900
        val beside = compact || low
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
            Row(
                verticalAlignment = if (beside) Alignment.CenterVertically else Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(if (low) 20.dp else 14.dp),
            ) {
                Box(Modifier.shadow(if (compact) 8.dp else 18.dp, RoundedCornerShape(10.dp)).background(BS.base, RoundedCornerShape(10.dp))) {
                    Cover(seed.coverLarge ?: seed.cover, if (compact) 72.dp else if (low) 120.dp else 168.dp)
                }
                if (beside) HeroTitle(title, byline, if (compact) 28 else 44, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
                edit?.let { SongEditButton(it) }
            }
            if (!beside) HeroTitle(title, byline, 44)
            HeroPills(seed, detail, opening)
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
private fun HeroPills(seed: SongSeed, detail: SongDetail?, opening: ServiceTone.Opening?) {
    val song = detail?.song
    val written = song?.key ?: seed.key
    // The key that sounds, which moves with the dial, and the song's own beside it while they differ. With no chart that
    // can move it is the key the team plays it in: the words under it are read in that key all the same.
    val charts = detail?.charts.orEmpty()
    val sounding = opening?.takeIf { charts.getOrNull(it.chart)?.chordPro == true }?.let { ServiceTone.sounding(charts, written, it) }
    val key = sounding ?: seed.serviceKey ?: written
    val original = ServiceTone.original(key, written)
    val bpm = song?.bpm ?: seed.bpm
    val timeSig = song?.timeSig ?: seed.timeSig
    val mix = detail?.let { Mixes.first(it, seed.serviceKey) }
    // A mix of this song loaded from another row (another key) keeps its pause here, offered or not.
    val loaded = detail?.loadedMix()
    if (key == null && bpm == null && timeSig == null && mix == null && loaded == null) return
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
        if (detail != null && (mix != null || loaded != null)) SongPlayButton(detail, mix)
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

// Lyrics

/**
 * The lyric in the editor's plain format: `# Coro` an eyebrow, a blank line a breath. [scale]: «A−» / «A+». In two
 * columns where there is room ([SongColumns]); [auto] is told, since it only moves one.
 */
@Composable
internal fun LyricsView(text: String, scale: Float = 1f, auto: Autoscroll? = null) {
    val lines = remember(text) { lyricLines(text) }
    SelectionContainer {
        SongColumns(lines, scale, auto) { column, before ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) { LyricLines(column, scale, before) }
        }
    }
}

/** The lyric's lines, one after another, for whatever holds them ([ChartLines]). */
@Composable
internal fun LyricLines(text: String, scale: Float) {
    LyricLines(remember(text) { lyricLines(text) }, scale, 0)
}

/** A column of the lyric's lines. [partsBefore]: the words' parts in an earlier column. */
@Composable
internal fun LyricLines(lines: List<ChartLine>, scale: Float, partsBefore: Int) {
    lines.forEachIndexed { index, line ->
        when (line) {
            is ChartLine.Heading -> LyricEyebrow(line.text, if (index == 0) 0.dp else 16.dp, scale, SongPartIndex.at(index, lines, partsBefore))
            is ChartLine.Text -> Text(marked(line.text), style = bsBody(17).scaled(scale), color = BS.ink, modifier = Modifier.layoutId(ReadingLine.Words))
            ChartLine.Blank, is ChartLine.Chords -> Spacer(Modifier.height(8.dp))
        }
    }
}

/** A song page's widest: two columns of words side by side ([SongColumns]), as the iPad's page. */
internal val SONG_WIDE = 1120.dp

/** What reads best at the reading column's width (the mixes, the links, «Sigue») keeps it, at the start of a wider page. */
internal fun Modifier.columnWide(): Modifier = widthIn(max = 760.dp).fillMaxWidth()

/** The space between the two columns of words. */
private val COLUMN_GAP = 36.dp

/**
 * A song's lines in two columns on a tablet with room for them, else in one. Each column keeps at least a phone's width
 * for the letter in use, so a bigger «A+» or the phone's larger text falls back to one. A phone on its side is wide but
 * low, and stays in one column, as an iPhone does: there the page moving by itself is worth more than a second column.
 * [column]: a column's lines, and how many of the words' parts stand before it. [auto] stops and steps aside in two
 * columns: scrolling down one would leave the other behind (as on the iPad).
 */
@Composable
internal fun SongColumns(lines: List<ChartLine>, scale: Float, auto: Autoscroll?, column: @Composable (List<ChartLine>, Int) -> Unit) {
    val cut = remember(lines) { SongColumnRule.split(lines) }
    // In sp: with the phone's text larger, a column needs more room.
    val phone = with(LocalDensity.current) { 330.sp.toDp() } * scale
    val screen = LocalConfiguration.current
    val tablet = screen.screenWidthDp >= 600 && screen.screenHeightDp >= 480
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val two = tablet && cut != null && maxWidth >= phone * 2 + COLUMN_GAP
        if (auto != null) {
            DisposableEffect(auto, two) {
                auto.drawn(inTwoColumns = two)
                onDispose { auto.drawn(inTwoColumns = false) }
            }
        }
        if (two && cut != null) {
            val left = lines.subList(0, cut)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(COLUMN_GAP)) {
                Box(Modifier.weight(1f)) { column(left, 0) }
                Box(Modifier.weight(1f)) { column(lines.subList(cut, lines.size), SongPartIndex.count(left)) }
            }
        } else {
            column(lines, 0)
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

/** «CORO». [part]: which of the words' parts it opens, where the page's menu jumps to; null for one with no name. */
@Composable
private fun LyricEyebrow(text: String, top: Dp, scale: Float, part: Int?) {
    Text(
        text.uppercase(),
        style = bsLabel(12, 0.22f).scaled(scale),
        color = headingInk(part),
        modifier = Modifier.layoutId(ReadingLine.Heading).padding(top = top).songPart(part).semantics { heading() },
    )
}

// Chords

/**
 * The chart under ONE row of controls: − key + ([KeyStepper]). «Atril» ([stand]) and «Aa», with the rest of what can be
 * set, stand in the head. [named]: the page's menu already says what this is. [shown]: which chart and how far it is
 * moved ([SongPicks]); [pick] keeps another.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChartSection(
    charts: List<SongChart>,
    songKey: String?,
    serviceKey: String?,
    shown: ServiceTone.Opening,
    reading: SongReadingState,
    named: Boolean = false,
    stand: (() -> Unit)? = null,
    auto: Autoscroll? = null,
    pick: (ServiceTone.Opening) -> Unit,
) {
    // The letter size, and «Acordes» off for someone who only sings (the chart's words alone): both kept on the phone.
    val showChords = reading.chordsOn
    val selected = shown.chart.coerceIn(0, charts.size - 1)
    val chart = charts[selected]
    val semitones = shown.semitones
    val written = chart.key ?: songKey
    // Only a key the transposer can read gets the dial: «Do» would move the chords and leave the key still.
    val moves = chart.chordPro && showChords && written != null && Transpose.rootIndex(written) != null
    val hidden = !showChords && chart.chordPro && remember(chart.content) { ChordPro.hasChords(chart.content) }
    SideEffect { auto?.lines = Practice.countLines(chart.content) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.columnWide()) {
            ReadingHeader("Acordes", LineIcons.guitar, reading, chords = chart.chordPro, named = named, stand = stand, auto = auto)
        }
        if (charts.size > 1) {
            Row(Modifier.slidesSideways(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                charts.forEachIndexed { index, option ->
                    val on = index == selected
                    SongPill(
                        option.key?.let { "Tono ${Transpose.shown(it)}" } ?: "Versión ${index + 1}",
                        onClick = { pick(ServiceTone.Opening(index)) },
                        modifier = Modifier.semantics { this.selected = on },
                        active = on,
                        label = (option.key?.let { "Tono ${Transpose.spoken(it)}, versión" } ?: "Versión") + " ${index + 1} de ${charts.size}",
                    )
                }
            }
        }
        val fixed = if (chart.chordPro) null else written
        // One of the three at most, at the start of its row as on the iPhone: «Atril» and «Aa» stand in the head.
        when {
            moves -> KeyStepper(written, semitones, serviceKey) { pick(ServiceTone.Opening(selected, it)) }
            hidden -> HiddenChords({ reading.turnChords(true) })
            // A chart in plain text cannot be moved; the key it is written in still stands here.
            fixed != null -> Text("Tono ${Transpose.shown(fixed)}", style = bsBody(15), color = BS.inkMuted)
        }
        if (chart.chordPro) {
            ChordProView(chart.content, semitones, written?.let { Transpose.key(it, semitones) }, showChords, reading.textScale, auto)
        } else {
            // Plain text places its chords with spaces: one fixed-width block, scrolled sideways.
            Box(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(BS.accent.copy(alpha = 0.05f))
                    .border(1.dp, BS.accent.copy(alpha = 0.18f), RoundedCornerShape(12.dp))
                    .slidesSideways(),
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
 * The key a chart is read in, in the rose key pill the rest of the app draws keys with (as the iPhone's KeyStepper), and the
 * two half steps. Under the key, the capo that plays it with open chords. Once moved a ↺ stands in the pill: the key itself
 * is the way back to [serviceKey], or to the one it was written in when the song was not opened from a service. Its width
 * is the same in every key, so nothing beside it moves under the finger.
 */
@Composable
internal fun KeyStepper(written: String, semitones: Int, serviceKey: String?, set: (Int) -> Unit) {
    val home = ServiceTone.home(written, serviceKey)
    val moved = (semitones - home).mod(12) != 0
    val sounding = Transpose.key(written, semitones)
    val capo = Transpose.rootIndex(written)?.let { Transpose.capo(it + semitones) }
    val capoText = capo?.let { (fret, shape) -> if (fret == 0) "sin capo" else "capo $fret · ${Transpose.shown(shape)}" }
    val capoSpoken = capo?.let { (fret, shape) -> if (fret == 0) "sin capo" else "capo en el traste $fret con formas de $shape" }
    // In sp: with the phone's text larger, the widest pill («↺ G♯m») still fits.
    val width = with(LocalDensity.current) { 96.sp.toDp() }
    val say = rememberHaptics()
    val moveTo = { to: Int ->
        say(Haptic.Pick)
        set(to)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Step(LineIcons.minus, "Bajar medio tono") { moveTo(semitones - 1) }
        Column(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .clickable(enabled = moved, role = Role.Button) { moveTo(home) }
                .semantics {
                    contentDescription = listOfNotNull("Tono ${Transpose.spoken(sounding)}", capoSpoken).joinToString(", ")
                    if (moved) stateDescription = "Toca para volver al tono ${if (serviceKey?.let(Transpose::rootIndex) != null) "del servicio" else "original"}, ${Transpose.spoken(Transpose.key(written, home))}"
                    // The buttons beside it change it: TalkBack says the new key without leaving them.
                    liveRegion = LiveRegionMode.Polite
                }
                .width(width)
                .heightIn(min = 52.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        ) {
            // KeyPill's large size, with the way back inside it.
            Row(
                Modifier
                    .defaultMinSize(minWidth = 44.dp)
                    // The key as a block, as everywhere: rose behind, its dark words on it.
                    .clip(RoundedCornerShape(10.dp))
                    .background(BS.keyFill)
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            ) {
                if (moved) LineIcon(LineIcons.rewind, 11.dp, BS.onKey)
                Text(Transpose.shown(sounding), style = bsLabel(16), color = BS.onKey, maxLines = 1, modifier = Modifier.seated(bsLabel(16)))
            }
            Text(capoText ?: " ", style = bsBody(12), color = BS.inkMuted, maxLines = 1)
        }
        Step(LineIcons.plus, "Subir medio tono") { moveTo(semitones + 1) }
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
internal fun ChordProView(content: String, semitones: Int, sounding: String?, showChords: Boolean = true, scale: Float = 1f, auto: Autoscroll? = null) {
    val lines = remember(content, showChords) { ChordPro.lines(content, showChords) }
    // One step for both columns: their chords move together.
    val step = rememberChordStep(content, semitones)
    SongColumns(lines, scale, auto) { column, before ->
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ChartLines(column, semitones, sounding, scale, step, before)
        }
    }
}

/**
 * One line of exactly its style's height, its words always at the same place in it. The brand's faces carry no
 * ♯ or ♭, and the phone's own face that lends them is taller: without this, a word under «F♯m» sits lower than
 * the word beside it, and the key's row grows when the key reads «F♯».
 */
private fun Modifier.seated(style: TextStyle) = layout { measurable, constraints ->
    val text = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val height = style.lineHeight.roundToPx()
    layout(text.width, height) { text.place(0, (height * 0.8f).roundToInt() - text[FirstBaseline]) }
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
    LaunchedEffect(step) { step.shown.animateTo(1f, Motion.enter()) }
    return step
}

/** What a line is to Atril's pages, as its `layoutId` ([StageLines]): it starts on one, and a heading stays with its words. */
internal enum class ReadingLine { Heading, Words }

/** The chart's lines, one after another, for whatever holds them: the page's column or Atril's pages. */
@Composable
internal fun ChartLines(content: String, semitones: Int, sounding: String?, showChords: Boolean, scale: Float) {
    ChartLines(remember(content, showChords) { ChordPro.lines(content, showChords) }, semitones, sounding, scale, rememberChordStep(content, semitones), 0)
}

/** A column of the chart's lines. [step]: how the chords move to a new key. [partsBefore]: the parts in an earlier column. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChartLines(lines: List<ChartLine>, semitones: Int, sounding: String?, scale: Float, step: ChordStep, partsBefore: Int) {
    // The brand's own face: a fixed-width one is only for charts that place their chords with spaces.
    val chordStyle = bsBody(16, BodyWeight.Semibold).copy(lineHeight = 19.sp).scaled(scale)
    val wordStyle = bsBody(16).scaled(scale)
    // Only the chords move with the key; the words stay where the eye left them.
    val stepping = Modifier.graphicsLayer {
        alpha = step.shown.value
        translationY = (1f - step.shown.value) * step.direction * 6.dp.toPx()
    }
    lines.forEachIndexed { index, line ->
        when (line) {
            is ChartLine.Heading -> LyricEyebrow(line.text, if (index == 0) 0.dp else 14.dp, scale, SongPartIndex.at(index, lines, partsBefore))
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
                                    color = BS.chord,
                                    softWrap = false,
                                    modifier = Modifier.padding(end = 6.dp).seated(chordStyle).then(stepping),
                                )
                            } else {
                                Text(" ", style = chordStyle, modifier = Modifier.width(0.dp).seated(chordStyle))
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
