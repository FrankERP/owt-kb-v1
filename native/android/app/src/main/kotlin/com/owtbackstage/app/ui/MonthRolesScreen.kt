package com.owtbackstage.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.CalendarMath
import com.owtbackstage.core.MonthRolesColumn
import com.owtbackstage.core.MonthRolesCopy
import com.owtbackstage.core.MonthRolesLine
import com.owtbackstage.core.MonthRolesResponse
import com.owtbackstage.core.MonthRolesService
import com.owtbackstage.core.MonthRolesStore
import com.owtbackstage.core.ServiceDay

// «Roles del mes» (the iPhone's MonthRolesViews.swift): a whole month on one screen, one row per service with its voices
// across (Lead, BGV, Coro), so who sings each day is read down the month without opening anything. A tap opens the service.

/** Its row on the Admin tab and over the drafts. */
@Composable
fun MonthRolesEntry(open: () -> Unit) {
    AdminTintRow(LineIcons.users, BS.accent, MonthRolesCopy.TITLE, MonthRolesCopy.ENTRY_SUBTITLE, open)
}

/**
 * The page. [open] takes the service that was tapped. It reads each time it comes on screen, so a team changed on a
 * service's page shows on the way back, and again after a publish or an unpublish ([changes]).
 */
@Composable
fun MonthRolesScreen(store: MonthRolesStore, runner: AdminRunner, changes: Int, open: (MonthRolesService) -> Unit) {
    val state by store.state.collectAsState()
    LaunchedEffect(store, changes) { runner.act { store.load() } }
    AdminPullToRefresh({ done -> runner.perform({ store.load() }) { done() } }) {
        ReadingColumn(max = 1000.dp) {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                MonthRolesContent(
                    state,
                    move = { month -> runner.act { store.show(month) } },
                    open = open,
                    retry = { runner.act { store.load() } },
                )
            }
        }
    }
}

private enum class RolesSeats { Voices, Players }

/** The page's content, apart from the store so a test can draw it. */
@Composable
fun MonthRolesContent(
    state: MonthRolesStore.State,
    move: (String) -> Unit,
    open: (MonthRolesService) -> Unit,
    retry: () -> Unit,
    startsWithPlayers: Boolean = false,
) {
    var seats by rememberSaveable { mutableStateOf(if (startsWithPlayers) RolesSeats.Players else RolesSeats.Voices) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val wide = maxWidth >= 600.dp
        // The biggest letters leave no room for columns: each seat takes a line of its own.
        val stacked = LocalDensity.current.fontScale >= 1.6f
        val columns = when {
            wide -> MonthRolesColumn.entries.toList()
            seats == RolesSeats.Voices -> MonthRolesColumn.voices
            else -> MonthRolesColumn.players
        }
        Column(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            RolesHeader(state, move)
            if (!wide) {
                Segments(
                    listOf(Segment(RolesSeats.Voices, "Voces"), Segment(RolesSeats.Players, "Banda y cabina")),
                    seats,
                    { seats = it },
                )
            }
            when (val load = state.load) {
                null -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { repeat(6) { SkeletonBlock(null, 74.dp, 16.dp) } }
                AdminRead.Forbidden -> QuietState(MonthRolesCopy.FORBIDDEN, QuietIcon.Closed)
                AdminRead.Missing -> QuietState(MonthRolesCopy.LOAD_FAILED, QuietIcon.Failed, run = retry)
                is AdminRead.Failed -> QuietState(load.message.ifEmpty { MonthRolesCopy.LOAD_FAILED }, QuietIcon.Failed, run = retry)
                is AdminRead.Loaded ->
                    if (load.value.services.isEmpty()) QuietState(MonthRolesCopy.empty(state.month), LineIcons.calendar)
                    else RolesSheet(load.value, columns, stacked, state.opening, open)
            }
        }
    }
}

@Composable
private fun RolesHeader(state: MonthRolesStore.State, move: (String) -> Unit) {
    val name = CalendarMath.monthName(state.month)
    Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(
                name,
                style = bsDisplay(38),
                color = BS.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics {
                    heading()
                    contentDescription = "Roles de $name ${state.month.take(4)}"
                },
            )
            val answer = (state.load as? AdminRead.Loaded)?.value
            Text(answer?.countLine ?: state.month.take(4), style = bsBody(14), color = BS.inkMuted)
        }
        MonthArrow(LineIcons.chevronLeft, "Mes anterior", CalendarMath.addMonths(state.month, -1), move)
        MonthArrow(LineIcons.chevronRight, "Mes siguiente", CalendarMath.addMonths(state.month, 1), move)
    }
}

private val DAY = 44.dp
private val GAP = 10.dp

@Composable
private fun RolesSheet(
    answer: MonthRolesResponse,
    columns: List<MonthRolesColumn>,
    stacked: Boolean,
    opening: String?,
    open: (MonthRolesService) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!stacked) {
            // Each row says its own seats.
            Row(Modifier.padding(horizontal = 12.dp).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(GAP)) {
                Spacer(Modifier.width(DAY))
                columns.forEach { column ->
                    Text(column.label.uppercase(), style = bsLabel(11, 0.18f), color = BS.inkDim, maxLines = 1, modifier = Modifier.weight(1f))
                }
            }
        }
        answer.services.forEach { service ->
            RolesRow(service, columns, stacked, opening == service.id, past = service.date < answer.today) { open(service) }
        }
        if (answer.services.any { !it.published }) {
            Row(
                Modifier.padding(horizontal = 4.dp, vertical = 4.dp).clearAndSetSemantics {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                LineIcon(AdminIcons.eyeOff, 14.dp, BS.warning)
                Text(MonthRolesCopy.UNPUBLISHED, style = bsBody(13), color = BS.inkDim)
            }
        }
    }
}

/** One service: its day, then who holds each seat, one name under another. */
@Composable
private fun RolesRow(
    service: MonthRolesService,
    columns: List<MonthRolesColumn>,
    stacked: Boolean,
    opening: Boolean,
    past: Boolean,
    tap: () -> Unit,
) {
    val leaf = ServiceDay.leaf(service.date)
    val spoken = MonthRolesCopy.spoken(service, columns)
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (past) 0.6f else 1f)
            .clickable(role = Role.Button, onClickLabel = "Abrir el servicio", onClick = tap)
            .cardSurface(service.kind)
            .clearAndSetSemantics {
                contentDescription = spoken
                role = Role.Button
                onClick("Abrir el servicio") { tap(); true }
            }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(GAP),
    ) {
        Column(Modifier.width(DAY), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(leaf.first.uppercase(), style = bsLabel(11, 0.1f), color = toneColor(service.kind), maxLines = 1)
            Text(leaf.second, style = bsDisplay(26), color = BS.ink, maxLines = 1)
            when {
                opening -> CircularProgressIndicator(Modifier.size(12.dp), color = BS.inkMuted, strokeWidth = 1.5.dp)
                !service.published -> LineIcon(AdminIcons.eyeOff, 14.dp, BS.warning)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            service.heading?.let { Text(it, style = bsBody(13, BodyWeight.Semibold), color = toneColor(service.kind)) }
            if (stacked) {
                columns.forEach { column ->
                    column.lines(service)?.let { lines ->
                        Text(column.label, style = bsLabel(12, 0.04f), color = BS.inkDim)
                        Names(lines, column)
                    }
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                    columns.forEach { column ->
                        Box(Modifier.weight(1f)) {
                            val lines = column.lines(service)
                            if (lines != null) Names(lines, column) else Text("—", style = bsBody(15), color = BS.inkDim)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Names(lines: List<MonthRolesLine>, column: MonthRolesColumn) {
    if (lines.isEmpty()) {
        Text("Sin asignar", style = bsBody(14), color = BS.inkDim)
        return
    }
    val lead = column == MonthRolesColumn.Lead
    val dim = SpanStyle(color = BS.inkDim)
    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
        lines.forEach { line ->
            Text(
                buildAnnotatedString {
                    line.seat?.takeIf { it.isNotEmpty() }?.let { withStyle(dim) { append("$it  ") } }
                    append(line.name)
                },
                style = bsBody(15, if (lead) BodyWeight.Semibold else BodyWeight.Regular),
                color = if (lead) BS.ink else BS.inkMuted,
            )
        }
    }
}
