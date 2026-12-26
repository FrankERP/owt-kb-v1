package com.owtbackstage.app.ui

import androidx.compose.foundation.background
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

/** The bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9). */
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
        NoticesCopy.badge(unread)?.let { badge ->
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = (-3).dp, y = 5.dp)
                    .defaultMinSize(minWidth = 18.dp, minHeight = 18.dp)
                    .clip(CircleShape)
                    .background(BS.accent)
                    .padding(horizontal = 5.dp),
                contentAlignment = Alignment.Center,
            ) { Text(badge, style = bsBody(11, BodyWeight.Extrabold), color = BS.base) }
        }
    }
}

/**
 * The sheet's content: the title with «Listo», the list (or its skeleton, empty state or failure), and «Marcar todo
 * como leído» at the bottom. Apart from the store, so a test can draw it.
 */
@Composable
fun NoticesSheet(
    state: NoticesState,
    open: (MemberNotice) -> Unit,
    retry: () -> Unit,
    markAll: () -> Unit,
    close: () -> Unit,
    clock: NoticesClock = NoticesClock(),
) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(NoticesCopy.TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f).semantics { heading() })
            TextAction("Listo", close)
        }
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            state.line?.let { line ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Banner(line)
                    if (!state.loaded) TextAction(NoticesCopy.RETRY, retry)
                }
            }
            state.markLine?.let { Banner(it) }
            when {
                state.loaded && state.items.isEmpty() -> NoticesEmpty()
                !state.loaded && state.line == null -> NoticesSkeleton()
            }
            clock.days(state.items).forEachIndexed { index, day ->
                SheetTitle(day.title, Modifier.padding(top = if (index == 0) 0.dp else 10.dp), hairline = true)
                day.items.forEach { notice ->
                    // Read alone, a row says its day too; on screen the header has it.
                    NoticeRow(notice, clock.time(notice.createdAt), spokenTime = clock.label(notice.createdAt)) { open(notice) }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        val enabled = state.hasUnreadShown && !state.markingAll
        Text(
            NoticesCopy.MARK_ALL,
            style = bsBody(16, BodyWeight.Semibold),
            color = BS.accent.copy(alpha = if (enabled) 1f else 0.4f),
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled, role = Role.Button, onClick = markAll)
                .defaultMinSize(minHeight = 52.dp)
                .padding(horizontal = 20.dp, vertical = 15.dp),
        )
    }
}

@Composable
private fun NoticesEmpty() {
    Column(
        Modifier.fillMaxWidth().padding(vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LineIcon(LineIcons.bell, 28.dp, BS.inkDim)
        Text(NoticesCopy.EMPTY, style = bsBody(16), color = BS.inkMuted)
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
fun NoticeRow(notice: MemberNotice, time: String, spokenTime: String = time, open: () -> Unit = {}) {
    val look = NoticeLook.of(notice)
    val tone = look.tone.color()
    Row(
        Modifier
            .cardSurface()
            // One element for TalkBack, read as the iPhone's VoiceOver reads it: «Sin leer. Alabanza. …».
            .clearAndSetSemantics {
                contentDescription = NoticesCopy.spoken(notice, spokenTime)
                role = Role.Button
                onClick(label = "Abrir") { open(); true }
            }
            .clickable(onClick = open)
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
                notice.ministry?.let { Text(it.label.uppercase(), style = bsLabel(10, 0.1f), color = BS.accent) }
                Spacer(Modifier.weight(1f).padding(start = 4.dp))
                Text(time, style = bsBody(12), color = BS.inkDim)
            }
            Text(notice.title, style = bsBody(16, if (notice.unread) BodyWeight.Semibold else BodyWeight.Regular), color = BS.ink)
            if (notice.body.isNotEmpty()) {
                Text(notice.body, style = bsBody(14), color = BS.inkMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
