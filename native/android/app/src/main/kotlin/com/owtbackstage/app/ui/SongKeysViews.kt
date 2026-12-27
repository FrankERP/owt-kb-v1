package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.DraftSong
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.SongKeyHistory
import com.owtbackstage.core.SongKeyHistoryCopy
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.Transpose

// «Ver tonos», the iPhone's SongKeysViews.swift: the button on a song of a lead's proposal and the sheet it opens. Frank
// chose it on 2026-12-27 over folding this into the key's own menu, which stays as it was and keeps every other key. A
// tap on a key puts it on the song and the sheet stays, so two can be compared.

/** Under the author on a proposal's row: how often the song was played, and the way into its keys. */
@Composable
fun SongKeysButton(title: String, history: SongKeyHistory, open: () -> Unit) {
    if (history.total == 0) {
        Text(SongKeyHistoryCopy.NEVER, style = bsBody(13), color = BS.inkDim)
        return
    }
    // 44 dp under the finger, 32 on screen.
    Box(
        Modifier
            .clickable(role = Role.Button, onClick = open)
            .defaultMinSize(minHeight = 44.dp)
            .clearAndSetSemantics {
                role = Role.Button
                contentDescription = "${SongKeyHistoryCopy.BUTTON} de $title, ${SongKeyHistoryCopy.times(history.total)}"
                onClick { open(); true }
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier
                .defaultMinSize(minHeight = 32.dp)
                .border(1.dp, BS.accent.copy(alpha = 0.45f), CircleShape)
                .padding(horizontal = 11.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(SongKeyHistoryCopy.BUTTON, style = bsBody(13, BodyWeight.Semibold), color = BS.accent, maxLines = 1)
            Text(SongKeyHistoryCopy.times(history.total), style = bsBody(13), color = BS.inkMuted, maxLines = 1)
            LineIcon(LineIcons.chevronRight, 12.dp, BS.accent)
        }
    }
}

/**
 * The sheet. «Ver las últimas veces tocada» opens the song's own section in a sheet over this one, which the back gesture
 * closes by itself: the proposal behind may hold unsaved work, so nothing here opens another page. [library] null (a
 * test) leaves that link out.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SongKeysSheet(song: DraftSong, cover: String?, history: SongKeyHistory, library: LibraryStore?, runner: AdminRunner, pick: (String) -> Unit, close: () -> Unit) {
    var plays by remember { mutableStateOf(false) }
    val slug = history.slug?.takeIf { it.isNotEmpty() && library != null }
    BrandSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            // The head stays while the keys scroll, so «Listo» is always there.
            SheetHead(close) { SongKeysHead(song, cover, Modifier.weight(1f)) }
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 24.dp)) {
                SongKeysContent(song, history, pick, openPlays = if (slug != null) ({ plays = true }) else null)
            }
        }
    }
    if (plays && slug != null && library != null) {
        BrandSheet(onDismissRequest = { plays = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
                SheetHead({ plays = false }) {
                    Text(song.title, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                }
                SongPlaysPage(slug, library, runner)
            }
        }
    }
}

/** What a sheet is about, and «Listo». */
@Composable
private fun SheetHead(close: () -> Unit, title: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        title()
        AdminTextButton(SongKeyHistoryCopy.DONE, close)
    }
}

/** The sheet's body, apart from it so a test can draw it. */
@Composable
fun SongKeysContent(song: DraftSong, history: SongKeyHistory, pick: (String) -> Unit, openPlays: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(SongKeyHistoryCopy.title(history))
            if (history.keys.isNotEmpty()) KeyRows(history.keys, song, pick)
            SongKeyHistoryCopy.unkeyed(history)?.let { KeysNote(it) }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                Modifier.clearAndSetSemantics { heading(); contentDescription = "${SongKeyHistoryCopy.MINE} ${SongKeyHistoryCopy.YOU}" },
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                Text(SongKeyHistoryCopy.MINE.uppercase(), style = bsLabel(12, 0.22f), color = BS.sheetTitle)
                // «Tú» in its green, as everywhere.
                Text(SongKeyHistoryCopy.YOU.uppercase(), style = bsLabel(12, 0.22f), color = BS.positive)
            }
            if (history.mine.plays.isEmpty()) {
                Text(SongKeyHistoryCopy.notMine(history), style = bsBody(15), color = BS.ink)
            } else {
                LedPlays(history.mine)
            }
        }
        history.partners.forEach { partner ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SheetTitle(SongKeyHistoryCopy.partner(partner.name))
                LedPlays(partner.led)
            }
        }
        history.apart?.let { apart ->
            Text(
                apartLine(apart),
                style = bsBody(15),
                color = BS.ink,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(PanelRadius)).background(BS.raised).padding(14.dp),
            )
        }
        SongKeyHistoryCopy.foot(history)?.let { KeysNote(it) }
        if (openPlays != null) {
            Row(
                Modifier.clickable(role = Role.Button, onClick = openPlays).defaultMinSize(minHeight = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(SongKeyHistoryCopy.PLAYS, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
                LineIcon(LineIcons.chevronRight, 14.dp, BS.accent)
            }
        }
    }
}

/** The song, over everything else: its cover, its title, the author and the original key. */
@Composable
fun SongKeysHead(song: DraftSong, cover: String?, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Cover(cover, 52.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(song.title, style = bsDisplay(26), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
            val author = song.author.orEmpty()
            val original = song.key.orEmpty()
            if (author.isNotEmpty() || original.isNotEmpty()) {
                val rose = SpanStyle(color = BS.key)
                Text(
                    buildAnnotatedString {
                        append(author)
                        if (original.isNotEmpty()) {
                            append(if (author.isEmpty()) "original " else " · original ")
                            withStyle(rose) { append(Transpose.shown(original)) }
                        }
                    },
                    style = bsBody(14),
                    color = BS.inkMuted,
                )
            }
        }
    }
}

@Composable
private fun apartLine(apart: SongKeyHistory.Apart): AnnotatedString {
    val rose = SpanStyle(color = BS.key)
    val (before, between, after) = SongKeyHistoryCopy.apart(apart.name)
    return buildAnnotatedString {
        append(before)
        withStyle(rose) { append(Transpose.shown(apart.mine)) }
        append(between)
        withStyle(rose) { append(Transpose.shown(apart.theirs)) }
        append(after)
    }
}

/** One panel of rows with a hairline between two; the chosen one wears a ring instead. */
@Composable
private fun KeyRows(keys: List<SongKeyHistory.Key>, song: DraftSong, pick: (String) -> Unit) {
    val shape = RoundedCornerShape(PanelRadius)
    val most = keys.maxOf { it.count }
    fun chosen(at: Int) = at >= 0 && Transpose.same(keys[at].key, song.playKey)
    Column(Modifier.fillMaxWidth().clip(shape).background(BS.raised).border(1.dp, BS.ink.copy(alpha = 0.08f), shape)) {
        keys.forEachIndexed { index, item ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(if (chosen(index) || chosen(index - 1)) Color.Transparent else BS.ink.copy(alpha = 0.10f)))
            KeyRow(item, song, most, pick)
        }
    }
}

/** A key, how many times, and whether it is the one the song goes in. */
@Composable
private fun KeyRow(item: SongKeyHistory.Key, song: DraftSong, most: Int, pick: (String) -> Unit) {
    val say = rememberHaptics()
    val chosen = Transpose.same(item.key, song.playKey)
    val tag = SongKeyHistoryCopy.tag(item.run, original = Transpose.same(item.key, song.key.orEmpty()))
    val shape = RoundedCornerShape(PanelRadius)
    val take = {
        if (!chosen) {
            say(Haptic.Pick)
            pick(item.key)
        }
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = take)
            .clearAndSetSemantics {
                role = Role.Button
                selected = chosen
                contentDescription = listOfNotNull(Transpose.spoken(item.key), SongKeyHistoryCopy.times(item.count), tag).joinToString(", ")
                onClick(if (chosen) null else SongKeyHistoryCopy.PICK) { take(); true }
            }
            .then(if (chosen) Modifier.border(1.5.dp, BS.accent, shape) else Modifier)
            .defaultMinSize(minHeight = 52.dp)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(Transpose.shown(item.key), style = bsLabel(20, 0f), color = BS.key, maxLines = 1, modifier = Modifier.widthIn(min = 38.dp))
        // Decoration: the number beside it says the same.
        if (LocalDensity.current.fontScale < 1.5f) {
            Box(Modifier.width(104.dp).height(6.dp).clip(CircleShape).background(BS.ink.copy(alpha = 0.10f))) {
                Box(Modifier.width((104f * item.count / most.coerceAtLeast(1)).coerceAtLeast(6f).dp).height(6.dp).clip(CircleShape).background(BS.inkDim))
            }
        }
        Text("${item.count}", style = bsBody(16, BodyWeight.Semibold), color = BS.ink, textAlign = TextAlign.End, maxLines = 1, modifier = Modifier.widthIn(min = 22.dp))
        Text(tag.orEmpty(), style = bsBody(13), color = BS.inkMuted, modifier = Modifier.weight(1f))
        if (chosen) {
            Box(Modifier.size(24.dp).brandFill(CircleShape), contentAlignment = Alignment.Center) { LineIcon(LineIcons.check, 14.dp, BS.onBrand) }
        } else {
            Box(Modifier.size(24.dp).border(1.dp, BS.ink.copy(alpha = 0.28f), CircleShape))
        }
    }
}

/** The days someone led it: the key, the date and with whom; the older ones only counted. */
@Composable
private fun LedPlays(led: SongKeyHistory.Led) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        led.plays.forEach { play ->
            val line = SongKeyHistoryCopy.play(play)
            val spoken = play.key?.let(Transpose::spoken) ?: "sin tono guardado"
            Row(
                Modifier.clearAndSetSemantics { contentDescription = "$spoken, $line" },
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(play.key?.let(Transpose::shown) ?: "—", style = bsLabel(16, 0f), color = BS.key, maxLines = 1, modifier = Modifier.alignByBaseline().widthIn(min = 38.dp))
                Text(line, style = bsBody(15), color = BS.ink, modifier = Modifier.alignByBaseline().weight(1f))
            }
        }
        SongKeyHistoryCopy.more(led.more)?.let { KeysNote(it, Modifier.padding(start = 50.dp)) }
    }
}

@Composable
private fun KeysNote(text: String, modifier: Modifier = Modifier) = Text(text, style = bsBody(13), color = BS.inkDim, modifier = modifier)

/** The song's own «Últimas veces tocada», read inside the sheet; its songs open nothing from here. */
@Composable
private fun SongPlaysPage(slug: String, library: LibraryStore, runner: AdminRunner) {
    var load by remember(slug) { mutableStateOf<SongLoad?>(library.openedSong(slug)?.let { SongLoad.Loaded(it) }) }
    var attempt by remember(slug) { mutableIntStateOf(0) }
    LaunchedEffect(slug, attempt) { runner.perform({ library.loadSong(slug) }) { load = it } }
    when (val now = load) {
        null -> AdminSpinner(top = 48)
        is SongLoad.Loaded -> if (now.detail.history.isEmpty()) {
            QuietState(SongKeyHistoryCopy.NO_PLAYS)
        } else {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp)) {
                CompositionLocalProvider(LocalOpenSong provides null) { SongHistorySection(now.detail.history, slug) }
            }
        }
        SongLoad.Missing -> QuietState(SongKeyHistoryCopy.NO_PLAYS)
        is SongLoad.Failed -> QuietState(now.message.ifEmpty { SongKeyHistoryCopy.PLAYS_FAILED }, QuietIcon.Failed) {
            load = null
            attempt += 1
        }
    }
}
