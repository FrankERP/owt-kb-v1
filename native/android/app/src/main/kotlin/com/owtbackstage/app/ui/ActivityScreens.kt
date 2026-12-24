package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.ActivityClock
import com.owtbackstage.core.ActivityController
import com.owtbackstage.core.ActivityCopy
import com.owtbackstage.core.ActivityLoad
import com.owtbackstage.core.ActivityNoticesState
import com.owtbackstage.core.ActivityPerson
import com.owtbackstage.core.ActivityScope
import com.owtbackstage.core.ActivityStatus
import com.owtbackstage.core.ActivitySummary

// «Actividad» (the iPhone's ActivityViews.swift, ADR-0091 N-A1): who has come in, and when. The lede's counts, Todos /
// Activos / Inactivos, a row per person, and a person's sheet («Actividad detallada»: the days line, the availability,
// «Avisos», «Movimientos», the three last times and «Historial de accesos» with «Ver los N»). Every word and rule lives in
// core's Activity.kt (ActivityController, ActivityCopy); nothing here writes.
//
// As Conversation.kt says, [ActivityScreen] takes its controller and an [AdminRunner] and collects the StateFlow itself;
// ActivityContent and ActivityDetailContent take plain values, so a test can draw them.

// MARK: The Admin entry

/** «Actividad» on the Admin tab, for admins. Static subtitle: the tab reads nothing for it. */
@Composable
fun ActivityOption(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.history, tint = BS.accent, title = ActivityCopy.TITLE, subtitle = ActivityCopy.ENTRY_SUBTITLE, onClick = onClick)
}

// MARK: The screen

/**
 * «Actividad», pushed from the Admin tab under the app's top bar. [controller] is made once per visit:
 * `ActivityController(ActivityController.Calls.live(api, app))` (a fresh read each visit; pull to refresh reads again; a
 * refresh that fails keeps the list with its banner). A row with something to show opens the person's sheet.
 */
@Composable
fun ActivityScreen(controller: ActivityController, runner: AdminRunner) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(controller) { if (controller.state.value.load == null) runner.act { controller.reload() } }
    AdminHapticOn(state.refreshes) { haptics.performHapticFeedback(HapticFeedbackType.VirtualKey) }

    AdminPullToRefresh(start = { done -> runner.perform({ controller.refresh() }) { done() } }) {
        ReadingColumn {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                ActivityContent(state, onScope = controller::setScope, open = controller::open, retry = { runner.act { controller.reload() } })
            }
        }
    }

    val person = state.opened
    if (person != null) {
        AdminSheet(onDismiss = controller::close, full = false, bar = { AdminSheetBar(ActivityCopy.TITLE, leading = "Cerrar", onLeading = controller::close) }) {
            ActivityDetailContent(
                person = person,
                state = state,
                showAllAccesses = controller::showAllAccesses,
                showAllMoves = controller::showAllMoves,
                showAllNotices = controller::showAllNotices,
            )
        }
    }
}

/** The page as read: «ADMIN / ACTIVIDAD», the counts, the filter and the rows. */
@Composable
fun ActivityContent(state: ActivityController.State, onScope: (ActivityScope) -> Unit, open: (ActivityPerson) -> Unit, retry: () -> Unit) {
    val summary = state.summary
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        AdminPageHead(eyebrow = "ADMIN", title = ActivityCopy.TITLE) {
            if (summary != null) {
                Text(ActivityCopy.lede(summary), style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                Text(ActivityCopy.of(summary.total), style = bsBody(13), color = BS.inkDim)
            }
        }
        when (state.load) {
            null -> AdminSpinner()
            ActivityLoad.Forbidden -> AdminQuiet(ActivityCopy.FORBIDDEN)
            ActivityLoad.Failed -> AdminFailed(ActivityCopy.FAILED, ActivityCopy.RETRY, retry)
            is ActivityLoad.Loaded -> {
                val counts = summary ?: ActivitySummary(0, 0, 0, 0)
                Segments(ActivityScope.entries.map { Segment(it, ActivityCopy.scope(it), counts.count(it)) }, state.scope, onScope)
                val shown = state.shown
                if (shown.isEmpty()) {
                    AdminQuiet(ActivityCopy.EMPTY)
                } else {
                    Column(Modifier.cardSurface()) {
                        shown.forEachIndexed { index, person ->
                            if (index > 0) AdminCardDivider(start = 66.dp)
                            ActivityRow(person, state.clock) { open(person) }
                        }
                    }
                }
            }
        }
    }
}

/** A person: the face, the name, «Hoy 9:14 · 42 accesos» (or «Nunca ha entrado»), the status; a chevron when it opens. */
@Composable
fun ActivityRow(person: ActivityPerson, clock: ActivityClock, onClick: () -> Unit) {
    val opens = person.hasDetail
    val active = person.lastActive
    val day = active?.let { clock.short(it) }
    val whenText = when {
        day == null -> ActivityCopy.NEVER_IN
        person.loginCount > 0 -> "$day · ${ActivityCopy.accesses(person.loginCount)}"
        else -> day
    }
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (opens) Modifier.clickable(role = Role.Button, onClickLabel = "Abre el detalle", onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Face(person.name, person.photoUrl, 40.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(person.name, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(whenText, style = bsBody(14), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        ActivityStatusTag(clock.status(person))
        // Keeps the status words in one column whether or not the row opens.
        if (opens) LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim) else Spacer(Modifier.width(13.dp))
    }
}

/** The status as a dot and a word at every width, so colour is never the only signal. */
@Composable
fun ActivityStatusTag(status: ActivityStatus) {
    val tint = when (status) {
        ActivityStatus.Active -> BS.positive
        ActivityStatus.Recent -> BS.accent
        ActivityStatus.Inactive -> BS.negative
        ActivityStatus.Never -> BS.inkDim.copy(alpha = 0.6f)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(tint))
        Text(ActivityCopy.status(status), style = bsBody(13, BodyWeight.Semibold), color = if (status == ActivityStatus.Never) BS.inkDim else BS.inkMuted, maxLines = 1)
    }
}

/** The app's own glyph for a «Movimientos» line; a kind this build does not know gets a dot. */
private fun moveIcon(kind: String): ImageVector = when (kind) {
    "login" -> PeopleIcons.key
    "service" -> PeopleIcons.eye
    "availability" -> PeopleIcons.calendarClock
    "message" -> LineIcons.message
    "proposal" -> LineIcons.list
    "notice" -> LineIcons.bell
    else -> PeopleIcons.dot
}

// MARK: The person's sheet

/**
 * A person's sheet: the face, the name and status; the days line and the availability (MA1); «Avisos» (MA2);
 * «Movimientos» (5, then «Ver todos»); the three last times; «Historial de accesos» (4, then «Ver los N»).
 */
@Composable
fun ActivityDetailContent(
    person: ActivityPerson,
    state: ActivityController.State,
    showAllAccesses: () -> Unit,
    showAllMoves: () -> Unit,
    showAllNotices: () -> Unit,
) {
    val clock = state.clock
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Face(person.name, person.photoUrl, 56.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(person.name, style = bsBody(20, BodyWeight.Semibold), color = BS.ink)
                person.fullName?.let { Text(it, style = bsBody(14), color = BS.inkDim) }
                ActivityStatusTag(clock.status(person))
            }
        }

        val availability = ActivityCopy.availability(person, clock)
        if (person.hasDays || availability != null) {
            Column(Modifier.cardSurface()) {
                if (person.hasDays) {
                    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            if (person.countingSince == null) ActivityCopy.DAYS_NOT_YET
                            else ActivityCopy.days(person.activeDays30 ?: 0, person.webDays30 ?: 0, person.appDays30 ?: 0),
                            style = bsBody(15, BodyWeight.Semibold),
                            color = BS.ink,
                        )
                        val since = clock.day(person.countingSince)
                        if (clock.countingIsRecent(person) && since != null) Text(ActivityCopy.countingSince(since), style = bsBody(13), color = BS.inkDim)
                    }
                }
                if (availability != null) {
                    if (person.hasDays) AdminCardDivider()
                    Text(
                        availability,
                        style = bsBody(15),
                        color = if (person.availabilityChangedAt == null) BS.inkDim else BS.ink,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp),
                    )
                }
            }
        }

        ActivityNotices(person, state, showAllNotices)

        val moves = person.history.orEmpty()
        if (moves.isNotEmpty()) {
            SheetTitle(ActivityCopy.MOVES_TITLE, hairline = true, count = moves.size)
            if (person.historyMissesNotices == true) Text(ActivityCopy.HISTORY_MISSES_NOTICES, style = bsBody(13), color = BS.inkDim)
            Column(Modifier.cardSurface()) {
                state.moves(person).forEachIndexed { index, move ->
                    if (index > 0) AdminCardDivider()
                    Row(
                        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(Modifier.width(18.dp).padding(top = 3.dp), contentAlignment = Alignment.Center) { LineIcon(moveIcon(move.kind), 14.dp, BS.inkDim) }
                        Text(move.text, style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                        Text(clock.short(move.at), style = bsBody(13), color = BS.inkDim, maxLines = 1)
                    }
                }
            }
            if (state.detail?.allMoves != true && moves.size > ActivityCopy.MOVES_PREVIEW) TextAction(ActivityCopy.MOVES_SHOW_ALL, showAllMoves)
        }

        Column(Modifier.cardSurface()) {
            ActivityField(ActivityCopy.LAST_SEEN, person.lastSeen, clock)
            AdminCardDivider()
            ActivityField(ActivityCopy.LAST_LOGIN, person.lastLogin, clock)
            AdminCardDivider()
            ActivityField(ActivityCopy.LAST_APP_USE, person.lastAppUse, clock)
        }

        if (person.loginCount > 0) {
            SheetTitle(ActivityCopy.HISTORY_TITLE, hairline = true, count = person.loginCount)
            Column(Modifier.cardSurface()) {
                state.events(person).forEachIndexed { index, event ->
                    if (index > 0) AdminCardDivider()
                    Row(
                        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(clock.long(event.at), style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                        Text(ActivityCopy.via(event.via), style = bsBody(14), color = BS.inkDim)
                    }
                }
            }
            if (state.detail?.allAccesses != true && person.events.size > ActivityCopy.PREVIEW) {
                TextAction(ActivityCopy.showAll(person.events.size, person.loginCount), showAllAccesses)
            }
        }
    }
}

/** «Avisos» (MA2 D6): between the days card and «Movimientos»; nothing outside Alabanza. */
@Composable
private fun ActivityNotices(person: ActivityPerson, state: ActivityController.State, showAll: () -> Unit) {
    when (val notices = person.noticesState) {
        ActivityNoticesState.Hidden -> Unit
        ActivityNoticesState.Failed -> {
            SheetTitle(ActivityCopy.NOTICES_TITLE, hairline = true)
            ActivityQuietCard("${ActivityCopy.NOTICES_FAILED} ${ActivityCopy.HISTORY_MISSES_NOTICES}")
        }
        ActivityNoticesState.NoApp -> {
            SheetTitle(ActivityCopy.NOTICES_TITLE, hairline = true)
            ActivityQuietCard(ActivityCopy.NOTICES_NO_APP)
        }
        is ActivityNoticesState.Shown -> {
            val n = notices.notices
            val items = n.items.orEmpty()
            SheetTitle(ActivityCopy.NOTICES_TITLE, hairline = true)
            Column(Modifier.cardSurface().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(ActivityCopy.noticeCount(n.read ?: 0, n.total ?: 0), style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                val kinds = n.byKind.orEmpty()
                if (kinds.isNotEmpty()) Text(ActivityCopy.noticeKinds(kinds), style = bsBody(13), color = BS.inkDim)
            }
            if (items.isNotEmpty()) {
                Column(Modifier.cardSurface()) {
                    state.notices(person).forEachIndexed { index, item ->
                        if (index > 0) AdminCardDivider()
                        Column(
                            Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(item.title, style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                                Text(ActivityCopy.noticeKind(item.kind), style = bsBody(13), color = BS.inkDim, maxLines = 1)
                            }
                            Text("${ActivityCopy.noticeArrived(item)} · ${ActivityCopy.noticeRead(item)}", style = bsBody(13), color = if (item.read) BS.inkDim else BS.ink)
                        }
                    }
                }
                if (state.detail?.allNotices != true && items.size > ActivityCopy.NOTICES_PREVIEW) TextAction(ActivityCopy.MOVES_SHOW_ALL, showAll)
            }
        }
    }
}

@Composable
private fun ActivityQuietCard(text: String) {
    Text(text, style = bsBody(15), color = BS.inkDim, modifier = Modifier.cardSurface().padding(horizontal = 14.dp, vertical = 11.dp))
}

@Composable
private fun ActivityField(label: String, iso: String?, clock: ActivityClock) {
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(label.uppercase(), style = bsLabel(11, 0.16f), color = BS.inkDim)
        Text(clock.long(iso), style = bsBody(16), color = if (iso == null) BS.inkDim else BS.ink)
    }
}
