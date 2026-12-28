package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.owtbackstage.core.AppService
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.MemberNotice
import com.owtbackstage.core.NoticeGlyph
import com.owtbackstage.core.NoticeLook
import com.owtbackstage.core.NoticeTone
import com.owtbackstage.core.NoticesClock
import com.owtbackstage.core.NoticesCopy
import com.owtbackstage.core.NoticesState

// «Avisos» (N-N1 D8), as on the iPhone: the bell on the top bar and the sheet it opens. One list, newest first,
// every ministry together with a tag per row; a tap reads the aviso and opens what it is about.

/**
 * The bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9). The badge pops when the first
 * one arrives; on a bell that already had some it is simply there.
 */
@Composable
fun NoticesBell(unread: Int, open: () -> Unit) {
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = open)
            .semantics {
                contentDescription = NoticesCopy.BELL
                stateDescription = NoticesCopy.bellValue(unread)
            },
        contentAlignment = Alignment.Center,
    ) {
        LineIcon(LineIcons.bell, 20.dp, BS.ink)
        val badge = NoticesCopy.badge(unread)
        // What it said stays drawn while it leaves.
        var last by remember { mutableStateOf(badge) }
        if (badge != null) last = badge
        AnimatedVisibility(
            badge != null,
            Modifier.align(Alignment.TopEnd).offset(x = (-3).dp, y = 5.dp),
            enter = Motion.PopIn,
            exit = Motion.PopOut,
        ) {
            Box(
                Modifier
                    .defaultMinSize(minWidth = 18.dp, minHeight = 18.dp)
                    .brandFill(CircleShape)
                    .padding(horizontal = 5.dp),
                contentAlignment = Alignment.Center,
            ) { Text(last.orEmpty(), style = bsBody(11, BodyWeight.Extrabold), color = BS.onBrand) }
        }
    }
}

/**
 * The sheet's content: the title with «Listo», the list (or its skeleton, empty state or failure), and «Marcar todo
 * como leído» at the bottom. Apart from the store, so a test can draw it. [refresh] (null in a drawing test) reads the
 * list again on a pull, as the iPhone's sheet does; it calls its `done` once the read has landed.
 */
@Composable
fun NoticesSheet(
    state: NoticesState,
    open: (MemberNotice) -> Unit,
    retry: () -> Unit,
    markAll: () -> Unit,
    close: () -> Unit,
    clock: NoticesClock = NoticesClock(),
    refresh: ((done: () -> Unit) -> Unit)? = null,
) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        NoticesHeader(close)
        NoticesList(state, clock, chosen = null, refresh, retry, Modifier.weight(1f, fill = false), open)
        NoticesFoot(state, markAll)
    }
}

/**
 * A tablet's «Avisos» (the iPad's page-sized sheet): the list on the left and, beside it, the [chosen] aviso whole with
 * what it is about. A tap on a row [choose]s it (which reads it, as opening it does on a phone); its «Abrir…» [open]s
 * what it is about. [service] is the service an aviso opens, when this person's own list holds it.
 */
@Composable
fun NoticesSplit(
    state: NoticesState,
    chosen: MemberNotice?,
    choose: (MemberNotice) -> Unit,
    open: (MemberNotice) -> Unit,
    service: (MemberNotice) -> AppService?,
    today: String,
    retry: () -> Unit,
    markAll: () -> Unit,
    close: () -> Unit,
    clock: NoticesClock = NoticesClock(),
    refresh: ((done: () -> Unit) -> Unit)? = null,
) {
    Column(Modifier.fillMaxSize().padding(top = 12.dp)) {
        NoticesHeader(close)
        Row(Modifier.weight(1f).fillMaxWidth()) {
            NoticesList(state, clock, chosen?.id, refresh, retry, Modifier.width(340.dp).fillMaxHeight(), choose)
            Box(Modifier.fillMaxHeight().width(1.dp).background(BS.ink.copy(alpha = 0.10f)))
            Box(Modifier.weight(1f).fillMaxHeight()) {
                if (chosen == null) {
                    QuietState(NoticesCopy.CHOOSE, LineIcons.bell, Modifier.fillMaxSize())
                } else {
                    key(chosen.id) { NoticeDetail(chosen, service(chosen), today, clock) { open(chosen) } }
                }
            }
        }
        NoticesFoot(state, markAll)
    }
}

/**
 * The page a tablet's «Avisos» opens in: a card in the middle of the screen, as tall as most of it, instead of a sheet
 * from the bottom, whose 640 dp would leave the aviso beside the list a phone's width at best.
 */
@Composable
fun NoticesPage(onDismissRequest: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = onDismissRequest, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val colors = BS.copy(base = BS.sheet)
        Box(
            Modifier
                .fillMaxWidth(0.92f)
                .widthIn(max = 1040.dp)
                .fillMaxHeight(0.9f)
                .clip(RoundedCornerShape(24.dp))
                .background(BS.sheet),
        ) {
            CompositionLocalProvider(LocalBackstageColors provides colors) { content() }
        }
    }
}

@Composable
private fun NoticesHeader(close: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(NoticesCopy.TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f).semantics { heading() })
        TextAction("Listo", close)
    }
}

/** The list, grouped by day; with [refresh], a pull reads it again. [chosen]: the aviso shown beside it, on a tablet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoticesList(
    state: NoticesState,
    clock: NoticesClock,
    chosen: String?,
    refresh: ((done: () -> Unit) -> Unit)?,
    retry: () -> Unit,
    modifier: Modifier,
    onRow: (MemberNotice) -> Unit,
) {
    val list: @Composable () -> Unit = {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            state.line?.let { line ->
                if (state.loaded) Banner(line) else QuietState(line, QuietIcon.Failed, action = NoticesCopy.RETRY, run = retry)
            }
            state.markLine?.let { Banner(it) }
            when {
                state.loaded && state.items.isEmpty() -> QuietState(NoticesCopy.EMPTY, LineIcons.bell)
                !state.loaded && state.line == null -> NoticesSkeleton()
            }
            clock.days(state.items).forEachIndexed { index, day ->
                SheetTitle(day.title, Modifier.padding(top = if (index == 0) 0.dp else 10.dp), hairline = true)
                day.items.forEach { notice ->
                    // Read alone, a row says its day too; on screen the header has it.
                    NoticeRow(notice, clock.time(notice.createdAt), spokenTime = clock.label(notice.createdAt), chosen = notice.id == chosen) { onRow(notice) }
                }
            }
        }
    }
    if (refresh == null) {
        Box(modifier) { list() }
    } else {
        var refreshing by remember { mutableStateOf(false) }
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                refresh { refreshing = false }
            },
            modifier = modifier,
        ) { list() }
    }
}

@Composable
private fun NoticesFoot(state: NoticesState, markAll: () -> Unit) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    val enabled = state.hasUnreadShown && !state.markingAll
    Text(
        NoticesCopy.MARK_ALL,
        style = bsBody(16, BodyWeight.Semibold),
        color = BS.accent,
        modifier = Modifier
            .fillMaxWidth()
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = markAll)
            .defaultMinSize(minHeight = 52.dp)
            .padding(horizontal = 20.dp, vertical = 15.dp),
    )
}

/**
 * One aviso whole, beside the list on a tablet (the iPad's `NoticeDetail`): its icon, ministry and time, its title and
 * words, the service it is about as a day of the Calendario shows it, and the way to open what it is about.
 */
@Composable
fun NoticeDetail(notice: MemberNotice, service: AppService?, today: String, clock: NoticesClock = NoticesClock(), open: () -> Unit) {
    val look = NoticeLook.of(notice)
    val tint = look.tone.color()
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Row(
            Modifier.semantics(mergeDescendants = true) {},
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(tint.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center,
            ) { LineIcon(look.glyph.icon(), 18.dp, tint) }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                notice.ministry?.let { Text(it.label, style = bsLabel(12, 0f), color = BS.accent) }
                Text(clock.label(notice.createdAt), style = bsBody(13), color = BS.inkDim)
            }
        }
        Column(Modifier.readable(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(notice.title, style = bsDisplay(28), color = BS.ink, modifier = Modifier.semantics { heading() })
            if (notice.body.isNotEmpty()) {
                SelectionContainer { Text(notice.body, style = bsBody(17), color = BS.inkMuted) }
            }
        }
        if (service != null) {
            // Whole, as a day of the Calendario shows it: it was chosen, so it counts as opened.
            val opened = LocalServiceOpened.current
            LaunchedEffect(service.id) { opened(service.id) }
            CompositionLocalProvider(LocalPropose provides null, LocalRehearse provides null) { ServiceFullCard(service, today) }
        }
        BrandButton(NoticesCopy.open(notice.path), open, wide = false)
    }
}

@Composable
private fun NoticesSkeleton() {
    Column(
        Modifier.clearAndSetSemantics { contentDescription = "Cargando avisos" },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(3) { index ->
            Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SkeletonBlock(70.dp, 10.dp)
                SkeletonBlock(if (index % 2 == 0) 220.dp else 170.dp, 15.dp)
                SkeletonBlock(250.dp, 12.dp)
            }
        }
    }
}

private fun NoticeGlyph.icon(): ImageVector = when (this) {
    NoticeGlyph.Person -> EditIcons.userPlus
    NoticeGlyph.Setlist -> LineIcons.list
    NoticeGlyph.Proposal -> AdminIcons.send
    NoticeGlyph.Clock -> LineIcons.clock
    NoticeGlyph.Calendar -> LineIcons.calendar
    NoticeGlyph.Lesson -> LineIcons.library
    NoticeGlyph.Kids -> LineIcons.baby
    NoticeGlyph.Bell -> LineIcons.bell
}

/** Good news green, what waits on the reader in the warning tone, the rest in the accent. */
@Composable
private fun NoticeTone.color(): Color = when (this) {
    NoticeTone.Plain -> BS.accent
    NoticeTone.Good -> BS.positive
    NoticeTone.Attention -> BS.warning
}

/** One aviso: what it is about as an icon in its tone, the ministry's tag, its time, title and body, a dot while unread. */
@Composable
fun NoticeRow(notice: MemberNotice, time: String, spokenTime: String = time, chosen: Boolean = false, open: () -> Unit = {}) {
    val look = NoticeLook.of(notice)
    val tone = look.tone.color()
    Row(
        Modifier
            .clickable(onClick = open)
            // [chosen]: the aviso read beside the list, on a tablet.
            .shownBeside(chosen)
            .cardSurface()
            // One element for TalkBack, read as the iPhone's VoiceOver reads it: «Sin leer. Alabanza. …».
            .clearAndSetSemantics {
                contentDescription = NoticesCopy.spoken(notice, spokenTime)
                role = Role.Button
                if (chosen) selected = true
                onClick(label = "Abrir") { open(); true }
            }
            .defaultMinSize(minHeight = 44.dp)
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box {
            IconTile(look.glyph.icon(), tone)
            if (notice.unread) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 3.dp, y = (-3).dp)
                        .size(11.dp)
                        .clip(CircleShape)
                        .background(BS.card)
                        .padding(1.5.dp)
                        .clip(CircleShape)
                        .background(BS.accent),
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                notice.ministry?.let { Text(it.label, style = bsLabel(12, 0f), color = BS.accent) }
                Spacer(Modifier.weight(1f).padding(start = 4.dp))
                Text(time, style = bsBody(12), color = BS.inkDim)
            }
            Text(notice.title, style = bsBody(16, if (notice.unread) BodyWeight.Semibold else BodyWeight.Regular), color = BS.ink)
            if (notice.body.isNotEmpty()) {
                Text(notice.body, style = bsBody(14), color = BS.inkMuted, maxLines = 9, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
