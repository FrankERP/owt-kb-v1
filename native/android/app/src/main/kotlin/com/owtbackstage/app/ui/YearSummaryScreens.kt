package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.YearAppUse
import com.owtbackstage.core.YearSeatGroup
import com.owtbackstage.core.YearSong
import com.owtbackstage.core.YearSummary
import com.owtbackstage.core.YearSummaryController
import com.owtbackstage.core.YearSummaryCopy
import com.owtbackstage.core.YearSummaryLoad

// «Resumen del año» for admins (the iPhone's YearSummaryViews.swift, 2026-12-15): the team's year. «El equipo en 2026»,
// the three counts with the breakdown, «Las más cantadas» (5, then «Ver las N»), «Quién sirvió y dónde» (a bar per seat
// that opens its people), «Servicios por mes» and «La app». The server builds every count and sentence (core's
// YearSummary.kt); nothing here writes, and each member's own year stays hidden.
//
// As Conversation.kt says, [YearSummaryScreen] takes its controller and an [AdminRunner] and collects the StateFlow
// itself; YearSummaryContent takes plain values, so a test can draw it.

// MARK: The Admin entry

/** «Resumen del año» on the Admin tab, after «Actividad», for admins of Alabanza and the super-admin (`Me.seesYearSummary`). */
@Composable
fun YearSummaryOption(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.sparkles, tint = BS.accent, title = YearSummaryCopy.TITLE, subtitle = YearSummaryCopy.ENTRY_SUBTITLE, onClick = onClick)
}

// MARK: The screen

/**
 * «Resumen del año», pushed from the Admin tab under the app's top bar. [controller] is made once per visit:
 * `YearSummaryController(YearSummaryController.Calls.live(api, app))` (a fresh read each visit; pull to refresh reads
 * again; only a failed read keeps a summary on screen, with its banner).
 */
@Composable
fun YearSummaryScreen(controller: YearSummaryController, runner: AdminRunner) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(controller) { runner.act { controller.start() } }
    AdminHapticOn(state.refreshes) { haptics.performHapticFeedback(HapticFeedbackType.VirtualKey) }

    AdminPullToRefresh(start = { done -> runner.perform({ controller.refresh() }) { done() } }) {
        ReadingColumn {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                YearSummaryContent(state, toggleSongs = controller::toggleSongs, toggleSeat = controller::toggleSeat, retry = { runner.act { controller.reload() } })
            }
        }
    }
}

/** The page by what the read answered: the head, then the year's cards, or why there is none. */
@Composable
fun YearSummaryContent(state: YearSummaryController.State, toggleSongs: () -> Unit, toggleSeat: (String) -> Unit, retry: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        AdminPageHead(eyebrow = YearSummaryCopy.EYEBROW, title = state.heading)
        when (val load = state.load) {
            null -> AdminSpinner()
            YearSummaryLoad.Forbidden -> AdminQuiet(YearSummaryCopy.FORBIDDEN)
            YearSummaryLoad.NotOpen -> AdminQuiet(YearSummaryCopy.NOT_OPEN)
            YearSummaryLoad.Failed -> AdminFailed(YearSummaryCopy.FAILED, YearSummaryCopy.RETRY, retry)
            is YearSummaryLoad.Loaded -> {
                val year = load.summary
                YearStats(year)
                YearSongsCard(year.songs, state.songs, state.allSongs, toggleSongs)
                YearSeatsCard(year, state.openedSeat, toggleSeat)
                YearMonthsCard(year.servicesByMonth)
                YearAppCard(year.app)
            }
        }
    }
}

// MARK: The cards

@Composable
private fun YearCard(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
}

/** A card's small title, as on every Admin sheet. */
@Composable
private fun YearCardTitle(text: String) {
    Text(text.uppercase(), style = bsLabel(11, 0.22f), color = BS.sheetTitle)
}

@Composable
private fun YearStats(year: YearSummary) {
    YearCard {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            YearStat(year.services, YearSummaryCopy.services(year.services), Modifier.weight(1f))
            YearStat(year.distinctSongs, YearSummaryCopy.songs(year.distinctSongs), Modifier.weight(1f))
            YearStat(year.peopleServed, YearSummaryCopy.people(year.peopleServed), Modifier.weight(1f))
        }
        year.breakdown?.let { Text("$it.", style = bsBody(15), color = BS.ink) }
        year.countingNote?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
    }
}

@Composable
private fun YearStat(n: Int, label: String, modifier: Modifier) {
    Column(modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text("$n", style = bsDisplay(34), color = BS.ink)
        Text(label, style = bsBody(13), color = BS.inkMuted)
    }
}

/** «Las más cantadas»: the covers, numbered, with how many times; 5, then «Ver las N» / «Ver menos». */
@Composable
private fun YearSongsCard(all: List<YearSong>, shown: List<YearSong>, open: Boolean, toggle: () -> Unit) {
    YearCard {
        YearCardTitle(YearSummaryCopy.SONGS_TITLE)
        if (all.isEmpty()) {
            Text(YearSummaryCopy.NO_SONGS, style = bsBody(15), color = BS.inkMuted)
        } else {
            shown.forEachIndexed { index, song ->
                Row(
                    Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Cover(song.coverUrl, 44.dp, number = index + 1)
                    Text(song.title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Text(YearSummaryCopy.times(song.count), style = bsBody(14), color = BS.inkDim)
                }
            }
            if (all.size > YearSummaryCopy.SONGS_PREVIEW) {
                TextAction(if (open) YearSummaryCopy.SHOW_LESS else YearSummaryCopy.showAll(all.size), toggle)
            }
        }
    }
}

/** «Quién sirvió y dónde»: a bar per seat (people against the widest seat); a tap shows each person with their services. */
@Composable
private fun YearSeatsCard(year: YearSummary, opened: String?, toggle: (String) -> Unit) {
    val most = year.mostInASeat
    YearCard {
        YearCardTitle(YearSummaryCopy.SEATS_TITLE)
        year.seats.forEach { group -> YearSeat(group, most, opened == group.seat) { toggle(group.seat) } }
        Text(YearSummaryCopy.SEATS_NOTE, style = bsBody(13), color = BS.inkDim)
    }
}

@Composable
private fun YearSeat(group: YearSeatGroup, most: Int, open: Boolean, toggle: () -> Unit) {
    val empty = group.people.isEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .clickable(enabled = !empty, role = Role.Button, onClickLabel = "Muestra a cada quien", onClick = toggle)
                .semantics(mergeDescendants = true) {}
                .padding(vertical = 2.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(group.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
                Text(if (empty) YearSummaryCopy.NOBODY else "${group.people.size}", style = bsBody(14), color = BS.inkDim)
                if (!empty) LineIcon(if (open) LineIcons.chevronUp else LineIcons.chevronDown, 12.dp, BS.inkDim)
            }
            Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(BS.ink.copy(alpha = 0.08f))) {
                val share = group.people.size.toFloat() / most.toFloat()
                if (share > 0f) Box(Modifier.fillMaxWidth(share).fillMaxHeight().clip(CircleShape).background(BS.accent.copy(alpha = 0.7f)))
            }
        }
        if (open) {
            Column(Modifier.padding(start = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                group.people.forEach { person ->
                    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Face(person.name, person.photoUrl, 32.dp)
                        Text(person.name, style = bsBody(15), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(YearSummaryCopy.serviceCount(person.count), style = bsBody(14), color = BS.inkDim)
                    }
                }
            }
        }
    }
}

/** «Servicios por mes»: twelve bars against the busiest month, each with its count and initial. */
@Composable
private fun YearMonthsCard(months: List<Int>) {
    val most = maxOf(months.maxOrNull() ?: 0, 1)
    val spoken = months.mapIndexed { i, n -> "${YearSummaryCopy.monthNames.getOrElse(i) { "" }}: $n" }.joinToString(", ")
    YearCard {
        YearCardTitle(YearSummaryCopy.MONTHS_TITLE)
        Row(
            Modifier.fillMaxWidth().height(130.dp).clearAndSetSemantics { contentDescription = spoken },
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            months.forEachIndexed { index, n ->
                Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.Bottom)) {
                    if (n > 0) Text("$n", style = bsLabel(10), color = BS.inkMuted)
                    val bar = if (n > 0) maxOf(4f, 96f * n / most) else 0f
                    if (bar > 0f) Box(Modifier.fillMaxWidth().height(bar.dp).clip(RoundedCornerShape(4.dp)).background(BS.accent.copy(alpha = 0.7f)))
                    Text(YearSummaryCopy.monthInitials.getOrElse(index) { "" }, style = bsLabel(10), color = BS.inkMuted)
                }
            }
        }
    }
}

/** «La app»: who came in this month, how many avisos were read, the median wait; a quiet line when that read failed. */
@Composable
private fun YearAppCard(app: YearAppUse?) {
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        YearCardTitle(YearSummaryCopy.APP_TITLE)
        if (app != null) {
            Text(YearSummaryCopy.entered(app), style = bsBody(16), color = BS.ink)
            YearSummaryCopy.avisosRead(app.avisos)?.let { Text(it, style = bsBody(16), color = BS.ink) }
            YearSummaryCopy.medianWait(app.medianReadWords)?.let { Text(it, style = bsBody(16), color = BS.ink) }
        } else {
            Text(YearSummaryCopy.APP_FAILED, style = bsBody(15), color = BS.inkMuted)
        }
        Text(YearSummaryCopy.APP_SINCE, style = bsBody(13), color = BS.inkDim)
    }
}
