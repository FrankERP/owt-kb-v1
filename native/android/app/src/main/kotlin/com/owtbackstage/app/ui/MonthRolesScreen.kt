@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.CalendarMath
import com.owtbackstage.core.MonthRolesCopy
import com.owtbackstage.core.MonthRolesPerson
import com.owtbackstage.core.MonthRolesPlace
import com.owtbackstage.core.MonthRolesResponse
import com.owtbackstage.core.MonthRolesService
import com.owtbackstage.core.MonthRolesStore
import com.owtbackstage.core.ServiceDay

// «Roles del mes» (the iPhone's MonthRolesViews.swift): a whole month, one card per service: the day on its left, who
// sings as pills by seat, the band along the foot and «Falta» where nobody is. A tap opens the service.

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

/** The narrowest a card gets in the grid, about a phone's; as many across as fit. */
private val CARD = 340.dp
private val GAP = 10.dp

/** The page's content, apart from the store so a test can draw it. */
@Composable
fun MonthRolesContent(
    state: MonthRolesStore.State,
    move: (String) -> Unit,
    open: (MonthRolesService) -> Unit,
    retry: () -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 24.dp)) {
        val across = maxOf(1, ((maxWidth + GAP) / (CARD + GAP)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            RolesHeader(state, move)
            when (val load = state.load) {
                null -> Column(verticalArrangement = Arrangement.spacedBy(GAP)) { repeat(4) { SkeletonBlock(null, 190.dp, 16.dp) } }
                AdminRead.Forbidden -> QuietState(MonthRolesCopy.FORBIDDEN, QuietIcon.Closed)
                AdminRead.Missing -> QuietState(MonthRolesCopy.LOAD_FAILED, QuietIcon.Failed, run = retry)
                is AdminRead.Failed -> QuietState(load.message.ifEmpty { MonthRolesCopy.LOAD_FAILED }, QuietIcon.Failed, run = retry)
                is AdminRead.Loaded ->
                    if (load.value.services.isEmpty()) QuietState(MonthRolesCopy.empty(state.month), LineIcons.calendar)
                    else RolesCards(load.value, across, state.opening, open)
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

@Composable
private fun RolesCards(answer: MonthRolesResponse, across: Int, opening: String?, open: (MonthRolesService) -> Unit) {
    // The biggest letters leave no room for columns: each place takes a line of its own.
    val stacked = LocalDensity.current.fontScale >= 1.6f
    val card: @Composable (MonthRolesService, Modifier) -> Unit = { service, modifier ->
        RolesCard(
            service,
            draft = answer.mixed && !service.published,
            stacked = stacked,
            narrow = across == 1,
            opening = opening == service.id,
            modifier = modifier.alpha(if (service.date < answer.today) 0.6f else 1f),
        ) { open(service) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
        if (across == 1) {
            answer.services.forEach { card(it, Modifier) }
        } else {
            answer.services.chunked(across).forEach { row ->
                // The cards of a row are as tall as its tallest.
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                    row.forEach { card(it, Modifier.weight(1f).fillMaxHeight()) }
                    repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        if (answer.mixed) Legend(AdminIcons.eyeOff, BS.warning, MonthRolesCopy.UNPUBLISHED)
        if (answer.services.any { it.someoneAway }) Legend(LineIcons.calendarMinus, BS.availabilityInk, MonthRolesCopy.AWAY)
    }
}

/** What a sign on the cards means; each card already says it to TalkBack. */
@Composable
private fun Legend(icon: ImageVector, tint: Color, text: String) {
    Row(
        Modifier.padding(horizontal = 4.dp).clearAndSetSemantics {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(icon, 14.dp, tint)
        Text(text, style = bsBody(13), color = BS.inkDim)
    }
}

/** One service: its day, who sings, and the band along the foot. */
@Composable
private fun RolesCard(
    service: MonthRolesService,
    /** Unpublished in a month that also has published ones. */
    draft: Boolean,
    stacked: Boolean,
    /** One across: a fifth of a phone per place of the band. */
    narrow: Boolean,
    opening: Boolean,
    modifier: Modifier,
    tap: () -> Unit,
) {
    val spoken = service.spoken
    Column(
        modifier
            .clickable(role = Role.Button, onClickLabel = "Abrir el servicio", onClick = tap)
            .cardSurface(service.kind)
            .clearAndSetSemantics {
                contentDescription = spoken
                role = Role.Button
                onClick("Abrir el servicio") { tap(); true }
            }
            .padding(start = 14.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (stacked) {
            Day(service, draft, opening, stacked)
            Singers(service, stacked, Modifier.fillMaxWidth())
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Day(service, draft, opening, stacked)
                Singers(service, stacked, Modifier.weight(1f))
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        Players(service.players, stacked, narrow)
    }
}

@Composable
private fun Day(service: MonthRolesService, draft: Boolean, opening: Boolean, stacked: Boolean) {
    val leaf = ServiceDay.leaf(service.date)
    val shape = RoundedCornerShape(12.dp)
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Column(
            Modifier
                .width(if (stacked) 84.dp else 52.dp)
                .clip(shape)
                .background(BS.base.copy(alpha = 0.6f))
                .border(1.dp, BS.ink.copy(alpha = 0.12f), shape),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                leaf.first.uppercase(),
                style = bsLabel(11, 0.12f),
                color = toneColor(service.kind),
                textAlign = TextAlign.Center,
                maxLines = 1,
                modifier = Modifier.fillMaxWidth().background(toneWash(service.kind)).padding(vertical = 3.dp),
            )
            Text(leaf.second, style = bsDisplay(28), color = BS.ink, maxLines = 1, modifier = Modifier.padding(vertical = 5.dp))
        }
        when {
            opening -> CircularProgressIndicator(Modifier.size(12.dp), color = BS.inkMuted, strokeWidth = 1.5.dp)
            draft -> LineIcon(AdminIcons.eyeOff, 14.dp, BS.warning)
        }
    }
}

@Composable
private fun Singers(service: MonthRolesService, stacked: Boolean, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        service.heading?.let { Text(it, style = bsBody(14, BodyWeight.Semibold), color = toneColor(service.kind)) }
        val labelWidth = with(LocalDensity.current) { 52.sp.toDp() }
        service.singers.forEach { place ->
            if (stacked) {
                Text(place.label, style = bsBody(14), color = BS.inkDim)
                Pills(place, Modifier.fillMaxWidth())
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    // On the first row of pills, whose words sit a little in.
                    Text(place.label, style = bsBody(14), color = BS.inkDim, maxLines = 1, modifier = Modifier.width(labelWidth).padding(top = 3.dp))
                    Pills(place, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun Pills(place: MonthRolesPlace, modifier: Modifier) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (place.people.isEmpty()) {
            Text(
                MonthRolesCopy.MISSING,
                style = bsBody(15, BodyWeight.Semibold),
                color = BS.warning,
                modifier = Modifier.border(1.dp, BS.warning.copy(alpha = 0.5f), CircleShape).padding(horizontal = 10.dp, vertical = 2.dp),
            )
        }
        place.people.forEach { Pill(it, place.kind) }
    }
}

/** Who sings: Líderes in the brand's fill, BGVs and Coro in their washes, one's own name in the green of «tú». */
@Composable
private fun Pill(person: MonthRolesPerson, kind: MonthRolesPlace.Kind) {
    val lead = kind == MonthRolesPlace.Kind.Lead
    val fill = when {
        person.mine -> BS.positive.copy(alpha = 0.10f)
        lead -> BS.brand
        kind == MonthRolesPlace.Kind.Coro -> BS.info.copy(alpha = 0.18f)
        else -> BS.accent.copy(alpha = 0.18f)
    }
    val ink = if (person.mine) BS.positive else if (lead) BS.onBrand else BS.ink
    val edge = when {
        person.away -> BS.availability
        person.mine -> BS.positive.copy(alpha = 0.5f)
        lead -> BS.brandEdge
        else -> Color.Transparent
    }
    Row(
        Modifier
            // Asked for its height, a grid's row sizes each pill by its narrowest, a word per line: «Juan Carlos» would
            // count as two lines and the card come out the wrong height.
            .width(IntrinsicSize.Max)
            .clip(CircleShape)
            .background(fill)
            .border(if (person.away) 2.dp else 1.dp, edge, CircleShape)
            .padding(horizontal = 10.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(person.name, style = bsBody(15, BodyWeight.Semibold), color = ink)
        if (person.away) LineIcon(LineIcons.calendarMinus, 12.dp, ink)
    }
}

/** The band's five fit across a phone; anything after them starts a second row. */
private const val PLACES = 5

@Composable
private fun Players(places: List<MonthRolesPlace>, stacked: Boolean, narrow: Boolean) {
    if (stacked) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { places.forEach { Place(it, shrinks = false, Modifier.fillMaxWidth()) } }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        places.chunked(PLACES).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { Place(it, shrinks = narrow, Modifier.weight(1f)) }
                repeat(PLACES - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun Place(place: MonthRolesPlace, shrinks: Boolean, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(place.label, style = bsBody(12), color = BS.inkDim, maxLines = 1, autoSize = smaller(12, shrinks))
        if (place.people.isEmpty()) PlayerName(MonthRolesCopy.MISSING, BS.warning, shrinks)
        place.people.forEach { person ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                PlayerName(person.name, if (person.mine) BS.positive else BS.ink, shrinks, Modifier.weight(1f, fill = false))
                if (person.away) LineIcon(LineIcons.calendarMinus, 12.dp, BS.availabilityInk)
            }
        }
    }
}

/**
 * A fifth of a card is narrow: a long name shrinks before it is cut in the middle of a word. In a grid, whose rows are
 * asked their height first, the size goes by the letters instead of by the measure.
 */
@Composable
private fun PlayerName(name: String, color: Color, shrinks: Boolean, modifier: Modifier = Modifier) {
    val longest = name.split(' ').maxOf { it.length }
    val size = if (shrinks || longest <= 8) 15 else if (longest <= 10) 13 else 11
    Text(
        name,
        modifier = modifier,
        style = bsBody(size, BodyWeight.Semibold),
        color = color,
        maxLines = if (shrinks) name.split(' ').size else Int.MAX_VALUE,
        autoSize = smaller(size, shrinks),
    )
}

/** Only where a card is alone in its row: in a grid the row's height is asked before its width is known. */
private fun smaller(size: Int, shrinks: Boolean): TextAutoSize? =
    if (shrinks) TextAutoSize.StepBased(minFontSize = 9.sp, maxFontSize = size.sp, stepSize = 0.5.sp) else null
