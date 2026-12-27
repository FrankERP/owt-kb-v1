package com.owtbackstage.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.RehearsalCopy
import com.owtbackstage.core.RehearsalList
import com.owtbackstage.core.RehearsalLoad
import com.owtbackstage.core.RehearsalRun
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.capitalizedFirst

// «Ensayar el setlist», the iPhone's RehearsalViews.swift and the web's `PracticePlaylistButton`: the set's mixes one after
// another, or its videos as a YouTube list. A sheet and not the web's little menu, because it also says, before anything
// sounds, which songs have no mix and which sound in another key.

/** The sheet over the page: reads when it opens, and closes as soon as something was chosen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RehearsalSheet(service: AppService, actions: AppActions, player: MixPlayer, said: (AppToast) -> Unit, close: () -> Unit) {
    var load by remember(service.id) { mutableStateOf<RehearsalLoad>(RehearsalLoad.Loading) }
    var attempt by remember(service.id) { mutableIntStateOf(0) }
    LaunchedEffect(service.id, attempt) {
        load = RehearsalLoad.Loading
        val answer = actions.rehearsal(service)
        // The session ended: the sign-in is already on its way.
        if (answer == null) close() else load = answer
    }
    BrandSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
            RehearsalContent(
                service,
                load,
                play = { run ->
                    player.play(run.tracks.map { it.mix() })
                    close()
                },
                openList = { list ->
                    if (!actions.openList(list.url)) said(AppToast.bad(RehearsalCopy.NO_YOUTUBE))
                    close()
                },
                retry = { attempt += 1 },
            )
        }
    }
}

/** What the sheet holds, apart from it so a test can draw it. */
@Composable
internal fun RehearsalContent(service: AppService, load: RehearsalLoad, play: (RehearsalRun) -> Unit, openList: (RehearsalList) -> Unit, retry: () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(RehearsalCopy.TITLE, style = bsDisplay(26), color = BS.ink, modifier = Modifier.semantics { heading() })
            Text(ServiceDay.longLabel(service.date).capitalizedFirst(), style = bsBody(15), color = BS.inkMuted)
        }
        when (load) {
            RehearsalLoad.Loading -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(4) { SkeletonBlock(null, 58.dp, 16.dp) } }
            is RehearsalLoad.Failed -> QuietState(load.message, LineIcons.warning, run = retry)
            is RehearsalLoad.Loaded -> {
                val set = load.rehearsal
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SheetTitle(RehearsalCopy.PLAY)
                    if (set.full.tracks.isEmpty()) {
                        Note(RehearsalCopy.NO_MIXES)
                    } else {
                        Choice(LineIcons.headphones, RehearsalCopy.FULL, RehearsalCopy.full(set.full, set.songs)) { play(set.full) }
                        set.mine?.let { mine -> Choice(LineIcons.sliders, mine.label.orEmpty(), RehearsalCopy.MINE) { play(mine) } }
                        RehearsalCopy.skipped(set.full.skipped)?.let { Note(it) }
                        RehearsalCopy.otherKeys(set.full)?.let { Note(it) }
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SheetTitle(RehearsalCopy.YOUTUBE)
                    if (set.letras == null && set.musica == null) Note(RehearsalCopy.NO_VIDEOS)
                    set.letras?.let { list -> Choice(LineIcons.mic, RehearsalCopy.LETRAS, RehearsalCopy.count(list.count, set.songs), leaves = true) { openList(list) } }
                    set.musica?.let { list -> Choice(LineIcons.video, RehearsalCopy.MUSICA, RehearsalCopy.count(list.count, set.songs), leaves = true) { openList(list) } }
                }
            }
        }
    }
}

/** [leaves]: it opens outside the app. */
@Composable
private fun Choice(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, line: String, leaves: Boolean = false, act: () -> Unit) {
    AdminTintRow(
        icon = icon,
        tint = BS.accent,
        title = title,
        subtitle = line,
        subtitleColor = BS.inkMuted,
        onClick = felt(Haptic.Toggle, act),
        trailing = { if (leaves) LineIcon(LineIcons.arrowUpRight, 15.dp, BS.inkMuted) else PlayMark(13.dp, BS.accent) },
    )
}

@Composable
private fun Note(words: String) = Text(words, style = bsBody(14), color = BS.inkMuted)

/** The run in the full player: what sounds, what comes after it, and the way to any of them. */
@Composable
internal fun RunList(now: MixPlayer.State, player: MixPlayer) {
    val run = now.run ?: return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SheetTitle("Setlist", Modifier.padding(bottom = 4.dp), hairline = true, count = run.tracks.size)
        run.tracks.forEachIndexed { index, track ->
            val current = index == run.index
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(
                        role = Role.Button,
                        onClickLabel = if (current) null else "Tocar esta",
                        onClick = felt(Haptic.Toggle) { if (current) player.toggle(track) else player.jump(index) },
                    )
                    .semantics(mergeDescendants = true) { selected = current }
                    .padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    "${index + 1}",
                    style = bsLabel(13),
                    color = if (current) BS.accent else BS.inkDim,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.widthIn(min = 20.dp),
                )
                Column(Modifier.weight(1f)) {
                    Text(
                        track.title,
                        style = bsBody(16, if (current) BodyWeight.Semibold else BodyWeight.Regular),
                        color = when {
                            current -> BS.accent
                            // Heard already.
                            index < run.index -> BS.inkMuted
                            else -> BS.ink
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val missed = index in run.missed
                    Text(
                        if (missed) RehearsalCopy.MISSED else track.label,
                        style = bsBody(13),
                        color = if (missed) BS.warning else BS.inkDim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                track.tone?.let { Text(Transpose.shown(it), style = bsLabel(14), color = BS.key) }
            }
        }
    }
}
