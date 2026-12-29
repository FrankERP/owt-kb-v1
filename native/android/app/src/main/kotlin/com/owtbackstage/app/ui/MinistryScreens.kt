package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.AppMinistry
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.JovenesForm
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.JovenesPartWords
import com.owtbackstage.core.JovenesSeat
import com.owtbackstage.core.JovenesStep
import com.owtbackstage.core.JovenesText
import com.owtbackstage.core.KidsLede
import com.owtbackstage.core.KidsMemberBody
import com.owtbackstage.core.KidsPageCopy
import com.owtbackstage.core.MinistryCopy
import com.owtbackstage.core.MinistryPhase
import com.owtbackstage.core.MinistryState
import com.owtbackstage.core.NoticeUnread
import com.owtbackstage.core.PartFormState
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.capitalizedFirst

// Part 5: the ministry switch, Oasis Kids and Jóvenes for a member (the iPhone's RootView ministry menu, KidsViews.swift
// and JovenesViews.swift). The pages read their store's state; the actions run on the app's worker.

fun AppMinistry.icon() = when (this) {
    AppMinistry.Worship -> LineIcons.mic
    AppMinistry.Jovenes -> LineIcons.users
    AppMinistry.Kids -> LineIcons.baby
}

/**
 * The top bar's title for someone in more than one ministry: the one showing, in capitals, with a chevron. A dot marks
 * avisos, or [proposals] to review, waiting in another ministry; the menu lists each with its counts, each with its own
 * word («Alabanza · 2 avisos · 3 propuestas»), as on the iPhone.
 */
@Composable
fun MinistryMenu(
    options: List<AppMinistry>,
    showing: AppMinistry,
    unread: NoticeUnread,
    choose: (AppMinistry) -> Unit,
    proposals: Map<AppMinistry, Int> = emptyMap(),
) {
    var open by remember { mutableStateOf(false) }
    val othersPending = options.any { it != showing && (unread[it] > 0 || (proposals[it] ?: 0) > 0) }
    Box {
        Row(
            Modifier
                .reachInBar()
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button, onClickLabel = "Cambiar de ministerio") { open = true }
                .semantics(mergeDescendants = true) {
                    contentDescription = "${MinistryCopy.MENU_TITLE}: ${showing.label}"
                    if (othersPending) stateDescription = "Avisos o pendientes en otro ministerio"
                    heading()
                }
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(showing.label, style = bsLabel(17, 0f), color = BS.ink)
            LineIcon(LineIcons.chevronDown, 13.dp, BS.inkMuted)
            if (othersPending) Box(Modifier.size(8.dp).clip(CircleShape).background(BS.accent))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
            Text(MinistryCopy.MENU_TITLE, style = bsBody(12, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            options.forEach { ministry ->
                DropdownMenuItem(
                    text = {
                        Text(
                            MinistryCopy.row(ministry, unread[ministry], proposals[ministry] ?: 0),
                            style = bsBody(16, if (ministry == showing) BodyWeight.Semibold else BodyWeight.Regular),
                            color = if (ministry == showing) BS.accent else BS.ink,
                        )
                    },
                    leadingIcon = { LineIcon(ministry.icon(), 18.dp, if (ministry == showing) BS.accent else BS.inkMuted) },
                    trailingIcon = if (ministry == showing) ({ LineIcon(LineIcons.check, 16.dp, BS.accent) }) else null,
                    onClick = {
                        open = false
                        choose(ministry)
                    },
                )
            }
        }
    }
}

/**
 * 48 dp to the finger and to TalkBack (iOS gives the menu 44 pt), while the top bar keeps the height of its 36 dp row:
 * the extra hangs into the bar's own padding, so the bar is as tall with the menu as on a page without it.
 */
private fun Modifier.reachInBar(): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val shown = minOf(placeable.height, 36.dp.roundToPx())
    layout(placeable.width, shown) { placeable.place(0, (shown - placeable.height) / 2) }
}.defaultMinSize(minHeight = 48.dp)

@Composable
private fun PageTitle(text: String) {
    Text(text, style = bsDisplay(52), color = BS.ink, modifier = Modifier.padding(top = 28.dp).leavesUnderBar().semantics { heading() })
}

@Composable
private fun ReloadFailedLine(text: String) {
    Row(
        Modifier.fillMaxWidth().padding(top = 16.dp).clip(RoundedCornerShape(12.dp)).background(BS.warning.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(LineIcons.wifiOff, 15.dp, BS.warning)
        Text(text, style = bsBody(14), color = BS.warning, modifier = Modifier.announced())
    }
}

// Oasis Kids

/** A volunteer's Oasis Kids: the published Sundays, read only («Planear Kids» is the admins', later). */
@Composable
fun KidsScreen(
    state: MinistryState<KidsMemberBody>,
    availability: (() -> Unit)?,
    pushInvite: (@Composable () -> Unit)?,
    retry: () -> Unit,
    plan: (() -> Unit)? = null,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        if (state.reloadFailed) ReloadFailedLine(KidsPageCopy.RELOAD_FAILED)
        pushInvite?.let { Box(Modifier.padding(top = 16.dp)) { it() } }
        PageTitle(KidsPageCopy.TITLE)
        state.body?.let { body ->
            KidsLede.count(body)?.let { count ->
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = BS.inkMuted)) { append(count) }
                        KidsLede.turn(body)?.let { turn ->
                            withStyle(SpanStyle(color = BS.inkMuted)) { append(" · ") }
                            withStyle(SpanStyle(color = BS.positive)) { append(turn) }
                        }
                    },
                    style = bsBody(17),
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
        if (availability != null || (plan != null && state.body?.canPlan == true)) {
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                availability?.let { QuietChip("Mi disponibilidad", it, icon = LineIcons.calendarMinus) }
                if (plan != null && state.body?.canPlan == true) KidsPlanEntry(plan)
            }
        }
        when (val phase = state.phase) {
            MinistryPhase.Loading -> ServicesSkeleton()
            MinistryPhase.Unavailable -> QuietState(KidsPageCopy.UNAVAILABLE, QuietIcon.Closed)
            MinistryPhase.Failed -> QuietState(KidsPageCopy.FAILED, QuietIcon.Failed, run = retry)
            is MinistryPhase.Loaded -> {
                val body = phase.body
                SheetTitle("Próximos domingos", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true, count = body.sundays.size.takeIf { it > 0 })
                if (body.sundays.isEmpty()) {
                    QuietState(KidsPageCopy.NO_SUNDAYS, LineIcons.calendar)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        body.sundays.forEach { KidsSundayCard(it, body.today) }
                    }
                }
            }
        }
    }
}

// Jóvenes: Inicio

/** What Jóvenes' pages ask of the app. */
class JovenesHandlers(
    val open: (String) -> Unit = {},
    val fill: (String, JovenesForm) -> Unit = { _, _ -> },
    val calendar: () -> Unit = {},
    val retry: () -> Unit = {},
    /** «+ FOTO» under the reader's own seat when it has no photo: the profile, where the photo is set. Null: no link. */
    val addPhoto: (() -> Unit)? = null,
)

/** Jóvenes' Inicio: the next meeting whole, «Te toca», «Lo que sigue», the calendar and the last meeting. */
@Composable
fun JovenesHomeScreen(
    state: MinistryState<JovenesBody>,
    handlers: JovenesHandlers,
    availability: (() -> Unit)?,
    pushInvite: (@Composable () -> Unit)?,
    plan: (() -> Unit)? = null,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        if (state.reloadFailed) ReloadFailedLine(JovenesCopy.RELOAD_FAILED)
        pushInvite?.let { Box(Modifier.padding(top = 16.dp)) { it() } }
        PageTitle(JovenesCopy.TITLE)
        state.body?.lede?.takeIf { it.count.isNotEmpty() && state.body?.home?.next != null }?.let { lede ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.inkMuted)) { append(lede.count) }
                    lede.mine?.let {
                        withStyle(SpanStyle(color = BS.inkMuted)) { append(" · ") }
                        withStyle(SpanStyle(color = BS.ink)) { append(it) }
                    }
                },
                style = bsBody(17),
                modifier = Modifier.padding(top = 8.dp),
            )
        }
        if (availability != null || (plan != null && state.body?.plans == true)) {
            // iOS's order: «Disponibilidad», then «Planear».
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                availability?.let { QuietChip("Disponibilidad", it, icon = LineIcons.calendarMinus) }
                if (plan != null && state.body?.plans == true) JovenesPlanEntry(plan)
            }
        }
        when (val phase = state.phase) {
            MinistryPhase.Loading -> ServicesSkeleton()
            MinistryPhase.Unavailable -> QuietState(JovenesCopy.UNAVAILABLE, QuietIcon.Closed)
            MinistryPhase.Failed -> QuietState(JovenesCopy.FAILED, QuietIcon.Failed, run = handlers.retry)
            is MinistryPhase.Loaded -> JovenesHomeLoaded(phase.body, handlers)
        }
    }
}

@Composable
private fun JovenesHomeLoaded(body: JovenesBody, handlers: JovenesHandlers) {
    val home = body.home
    val arrival = rememberArrival()
    SheetTitle("Próxima reunión", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true)
    val next = home.next?.let(body::meeting)
    if (next != null) {
        Box(Modifier.arrives(arrival, 0).litOnce("meeting ${next.token}")) { MeetingFullCard(next, body, handlers) }
    } else {
        QuietState(if (home.previous != null) JovenesCopy.NONE_COMING else JovenesCopy.NONE_YET, LineIcons.calendar)
    }
    val turns = home.turns.mapNotNull(body::meeting)
    if (turns.isNotEmpty()) {
        SheetTitle("Te toca", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true, count = home.turnsTotal)
        Box(Modifier.arrives(arrival, 1)) { TurnsCard(turns, body.today, handlers.open) }
    }
    val upcoming = home.upcoming.mapNotNull(body::meeting)
    if (upcoming.isNotEmpty()) {
        SheetTitle("Lo que sigue", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true)
        AdaptiveCards(upcoming) { m ->
            Box(Modifier.arrives(arrival, 2 + upcoming.indexOf(m))) { JovenesMeetingCard(m, body.today) { handlers.open(m.token) } }
        }
    }
    if (home.next != null) {
        QuietChip(
            JovenesCopy.calendarButton(home.later),
            handlers.calendar,
            Modifier.fillMaxWidth().padding(top = 18.dp),
            trailingIcon = LineIcons.arrowRight,
        )
    }
    home.previous?.let(body::meeting)?.let { previous ->
        SheetTitle("Reunión anterior", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true)
        Box(Modifier.arrives(arrival, 2 + upcoming.size)) { JovenesMeetingCard(previous, body.today, held = true) { handlers.open(previous.token) } }
    }
}

/** «Te toca»: the reader's next turns, one row each. */
@Composable
private fun TurnsCard(turns: List<JovenesMeeting>, today: String, open: (String) -> Unit) {
    Column(Modifier.litSurface(BS.positive, 0.6f)) {
        turns.forEachIndexed { index, m ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClickLabel = "Abrir la reunión") { open(m.token) }
                    .padding(start = 20.dp, end = 16.dp, top = 14.dp, bottom = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                MeetingLeaf(m)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(m.heading.uppercase(), style = bsDisplay(20, tracking = 0.02.em), color = BS.ink)
                    Text(listOfNotNull(rememberMeetingCountdown(m, today)?.text, m.time).joinToString(" · "), style = bsBody(14), color = BS.inkDim)
                    if (m.isMine) MineChip(m.mine)
                }
                LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
            }
        }
    }
}

// Jóvenes: a meeting

/**
 * The head of a meeting's own page (the iPhone's `JovenesMeetingScreen.header`): the leaf in its first group's colour,
 * the heading and the long date, when and where, then the chips. How soon only for a meeting still to come.
 */
@Composable
private fun MeetingPageHeader(meeting: JovenesMeeting, today: String) {
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            MeetingLeaf(meeting)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(meeting.heading.uppercase(), style = bsDisplay(28, tracking = 0.02.em), color = BS.ink)
                Text(ServiceDay.longLabel(meeting.date).capitalizedFirst(), style = bsBody(16), color = BS.inkMuted)
            }
        }
        MeetingMeta(meeting)
        val soon = if (meeting.date >= today) rememberMeetingCountdown(meeting, today) else null
        JovenesMeetingChips(meeting, soon)
    }
}

/**
 * Inicio's next meeting, open and lit (the iPhone's `MeetingFullCard`): the head with its round › opens the page, a faint
 * wash at its top; under a hairline, the team, the program and the notes.
 */
@Composable
private fun MeetingFullCard(meeting: JovenesMeeting, body: JovenesBody, handlers: JovenesHandlers) {
    val wash = BS.ink.copy(alpha = 0.06f)
    Column(Modifier.jovenesCard(meeting)) {
        Box(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = "Abrir la reunión") { handlers.open(meeting.token) }
                .drawBehind { drawRect(Brush.verticalGradient(listOf(wash, Color.Transparent), startY = 0f, endY = 144.dp.toPx())) }
                .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
        ) {
            JovenesMeetingHead(meeting, body.today, countdown = true, chevron = true)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        Box(Modifier.padding(start = 20.dp, end = 16.dp, top = 20.dp, bottom = 20.dp)) {
            MeetingBody(meeting, body, fill = { form -> handlers.fill(meeting.token, form) }, addPhoto = handlers.addPhoto)
        }
    }
}

/**
 * «Equipo» (two seats a row when they fit, as iOS's adaptive grid), «Programa» and the notes in a tinted box. [fill] null:
 * no «Llenar mi parte» on the steps (the page shows its own). [addPhoto]: «+ FOTO» under the reader's seat with no photo.
 */
@Composable
private fun MeetingBody(meeting: JovenesMeeting, body: JovenesBody, fill: ((JovenesForm) -> Unit)?, addPhoto: (() -> Unit)?) {
    Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
        if (meeting.seats.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("EQUIPO", style = bsLabel(11, 0.13f), color = BS.inkDim)
                AdaptiveCards(meeting.seats, minWidth = 140.dp, spacing = 14.dp) { SeatRow(it, addPhoto) }
            }
        }
        if (meeting.program.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(JovenesCopy.programCount(meeting.program.size).uppercase(), style = bsLabel(11, 0.13f), color = BS.inkDim)
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    meeting.program.forEachIndexed { index, step ->
                        val form = meeting.forms.firstOrNull { f -> f.part == step.part && f.mine }
                        StepRow(index, step, if (fill != null && form != null) ({ fill(form) }) else null)
                    }
                }
            }
        }
        meeting.notes?.takeIf { it.isNotEmpty() }?.let { notes ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(BS.ink.copy(alpha = 0.05f))
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                LineIcon(LineIcons.noteLines, 14.dp, BS.inkDim, Modifier.padding(top = 3.dp))
                Text(notes, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.readable())
            }
        }
    }
}

/** A seat: the face, the seat in capitals, «Tú · Frank» in green, a name, or «Sin asignar»; «+ FOTO» under your own. */
@Composable
private fun SeatRow(seat: JovenesSeat, addPhoto: (() -> Unit)?) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Face(seat.name ?: "?", seat.photo, 36.dp, mine = seat.mine)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(seat.label.uppercase(), style = bsLabel(10, 0.16f), color = BS.inkDim, maxLines = 1)
            val unassigned = !seat.mine && seat.name.isNullOrEmpty()
            Text(
                JovenesCopy.person(seat.name, seat.mine),
                style = if (unassigned) bsBody(16, BodyWeight.Semibold).copy(fontStyle = FontStyle.Italic) else bsBody(16, BodyWeight.Semibold),
                color = when {
                    seat.mine -> BS.positive
                    unassigned -> BS.inkMuted
                    else -> BS.ink
                },
            )
            // Under the name, so the seat's label never breaks to make room for it.
            if (seat.mine && seat.photo == null && addPhoto != null) {
                Text(
                    JovenesCopy.ADD_PHOTO,
                    style = bsLabel(10, 0.16f),
                    color = BS.accent,
                    modifier = Modifier
                        .defaultMinSize(minHeight = 32.dp)
                        .clickable(role = Role.Button, onClick = addPhoto)
                        .wrapContentHeight()
                        .semantics { contentDescription = JovenesCopy.ADD_PHOTO_SPOKEN },
                )
            }
        }
    }
}

/** One program line: its number and label, who, the note, the music chip, the helpers, Alabanza's songs. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StepRow(index: Int, step: JovenesStep, fill: (() -> Unit)?) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.size(24.dp).clip(CircleShape).border(1.dp, if (step.isMyPart) BS.positive else BS.ink.copy(alpha = 0.16f), CircleShape),
            contentAlignment = Alignment.Center,
        ) { Text("${index + 1}", style = bsBody(12, BodyWeight.Semibold), color = if (step.isMyPart) BS.positive else BS.inkMuted) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(step.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            when {
                step.part == "alabanza" -> {
                    val songs = step.songs
                    if (!songs.isNullOrEmpty()) {
                        songs.forEach { song ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(song.title, style = bsBody(15), color = BS.ink)
                                song.key?.let { Text(Transpose.shown(it), style = bsLabel(11), color = BS.key) }
                            }
                        }
                    } else {
                        Text("Setlist por definir", style = bsBody(15).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
                    }
                }
                // Under the name on every step, a part's or a free line's, one person or several (the web's `PeopleList`).
                step.everyone.isNotEmpty() -> FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    step.everyone.forEach { p ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Face(p.name ?: "?", p.photo, 24.dp, mine = p.mine)
                            Text(p.name ?: "?", style = bsBody(15, if (p.mine) BodyWeight.Semibold else BodyWeight.Regular), color = if (p.mine) BS.positive else BS.ink)
                        }
                    }
                }
                step.part != null -> Text("Sin asignar", style = bsBody(15).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
            }
            step.music?.let { PlannerChip(it) }
            step.note?.let { Text(it, style = bsBody(15), color = BS.inkMuted) }
            step.helpers?.let { Text("Apoyan: $it", style = bsBody(14), color = BS.inkMuted) }
            if (step.isMyPart && fill != null) {
                Text(
                    if (step.pending) "Llenar mi parte →" else "Editar mi parte →",
                    style = bsBody(15, BodyWeight.Semibold),
                    color = BS.accent,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = fill).padding(vertical = 6.dp),
                )
            }
        }
    }
}

/** A meeting's page: the header, «Tu parte», «La reunión», and «Llenar por alguien más» for an editor of the program. */
@Composable
fun JovenesMeetingPage(
    meeting: JovenesMeeting,
    body: JovenesBody,
    editProgram: (() -> Unit)? = null,
    addPhoto: (() -> Unit)? = null,
    fill: (JovenesForm) -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        ReadingColumn {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                MeetingPageHeader(meeting, body.today)
                if (editProgram != null && meeting.programEditable) ProgramEditEntry(editProgram)
                val mine = meeting.myForms
                if (mine.isNotEmpty()) {
                    SheetTitle(if (mine.size == 1) "Tu parte" else "Tus partes", Modifier.padding(top = 14.dp), hairline = true)
                    mine.forEach { FormCard(it, body.words(it.part)) { fill(it) } }
                }
                SheetTitle("La reunión", Modifier.padding(top = 14.dp), hairline = true)
                Box(Modifier.jovenesCard(meeting).padding(start = 20.dp, end = 16.dp, top = 20.dp, bottom = 20.dp)) {
                    MeetingBody(meeting, body, fill = null, addPhoto = addPhoto)
                }
                val others = meeting.othersForms
                if (others.isNotEmpty()) {
                    SheetTitle("Llenar por alguien más", Modifier.padding(top = 14.dp), hairline = true)
                    Text(JovenesCopy.OTHERS_LEDE, style = bsBody(14), color = BS.inkMuted)
                    others.forEach { FormCard(it, body.words(it.part)) { fill(it) } }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

/** A part to fill: whose it is, what is stored (or «Aún sin llenar.»), and its button. */
@Composable
private fun FormCard(form: JovenesForm, words: JovenesPartWords?, fill: () -> Unit) {
    Column(Modifier.railSurface(if (form.owes) BS.warning else BS.positive).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(JovenesCopy.owner(form).uppercase(), style = bsLabel(10, 0.13f), color = BS.inkDim)
        Text(form.label, style = bsBody(18, BodyWeight.Semibold), color = BS.ink)
        val musicChip = form.music?.let { value -> words?.music?.firstOrNull { it.value == value }?.option }
        if (musicChip == null && form.note == null && form.helpers == null) {
            Text(JovenesCopy.UNFILLED, style = bsBody(15).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
        }
        musicChip?.let { Stored(words?.musicLabel ?: "Música", it) }
        form.note?.let { Stored(words?.noteLabel ?: "Nota", it) }
        form.helpers?.let { Stored(words?.helpersLabel ?: "Apoyan", it) }
        if (words != null) {
            BrandButton(JovenesCopy.fillAction(form), fill, Modifier.fillMaxWidth().padding(top = 4.dp))
        }
    }
}

@Composable
private fun Stored(label: String, value: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = bsBody(12, BodyWeight.Semibold), color = BS.inkDim)
        Text(value, style = bsBody(15), color = BS.ink)
    }
}

// Jóvenes: the list of what is coming («Ver el calendario»)

/** What is still to come, by month, with the audience filters the server counts. */
@Composable
fun JovenesListScreen(body: JovenesBody, filter: String, setFilter: (String) -> Unit, open: (String) -> Unit) {
    val offered = body.filters
    val chosen = if (offered.any { it.value == filter }) filter else "all"
    val coming = body.meetings.filter { it.date >= body.today }
    val kept = when (chosen) {
        "all" -> coming
        "mine" -> coming.filter { it.isMine }
        else -> coming.filter { m -> m.audience.any { it.key == chosen } }.ifEmpty { coming }
    }
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        PageTitle("Calendario")
        if (offered.isNotEmpty()) {
            Segments(
                offered.map { Segment(it.value, it.label, it.count) },
                selected = chosen,
                onSelect = setFilter,
                modifier = Modifier.fillMaxWidth().padding(top = 18.dp),
            )
        }
        if (kept.isEmpty()) {
            QuietState(JovenesCopy.NONE_YET, LineIcons.calendar)
        }
        val firstYear = kept.firstOrNull()?.date?.take(4)
        kept.groupBy { it.date.take(7) }.forEach { (month, meetings) ->
            val name = MONTHS[(month.drop(5).toIntOrNull() ?: 1) - 1]
            val title = if (month.take(4) == firstYear) name else "$name ${month.take(4)}"
            SheetTitle(title, Modifier.padding(top = 24.dp, bottom = 10.dp), count = meetings.size)
            AdaptiveCards(meetings) { m -> JovenesMeetingCard(m, body.today, countdown = true) { open(m.token) } }
        }
    }
}

private val MONTHS = listOf("Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre")

// Jóvenes: «Mi parte»

/** The form for one part (the iPhone's `PartFormSheet`): music, the note with its counter, helpers, «Guardar mi parte». */
@Composable
fun PartFormSheet(
    form: JovenesForm,
    words: JovenesPartWords,
    state: PartFormState,
    type: ((com.owtbackstage.core.JovenesPartValues) -> com.owtbackstage.core.JovenesPartValues) -> Unit,
    save: () -> Unit,
    close: () -> Unit,
) {
    var confirmDiscard by remember { mutableStateOf(false) }
    val tryClose = { if (state.changed && !state.landed) confirmDiscard = true else close() }
    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = BS.ink,
        unfocusedTextColor = BS.ink,
        focusedBorderColor = BS.accent,
        cursorColor = BS.accent,
        focusedLabelColor = BS.accent,
        unfocusedLabelColor = BS.inkMuted,
    )
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 32.dp).navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(JovenesCopy.owner(form).uppercase(), style = bsLabel(10, 0.13f), color = BS.inkDim)
                Text(words.label, style = bsDisplay(28), color = BS.ink)
            }
            TextButton(onClick = tryClose, enabled = !state.saving) { Text("Cerrar", style = bsBody(16), color = BS.inkMuted) }
        }
        if (words.ask.isNotEmpty()) Text(words.ask, style = bsBody(15), color = BS.inkMuted)
        val choices = words.music
        if (choices != null) {
            Text(words.musicLabel, style = bsBody(14, BodyWeight.Semibold), color = BS.inkMuted)
            Segments(
                choices.map { Segment<String?>(it.value, it.short) },
                selected = state.typed.music,
                onSelect = { value -> if (!state.saving && !state.partLost) type { it.copy(music = if (it.music == value) null else value) } },
                modifier = Modifier.fillMaxWidth(),
            )
            if (state.typed.music == "alabanza") Text(JovenesCopy.ALABANZA_NOTICE, style = bsBody(13), color = BS.inkDim)
        }
        OutlinedTextField(
            value = state.typed.note,
            onValueChange = { text -> type { it.copy(note = text) } },
            enabled = !state.saving && !state.partLost,
            label = { Text(words.noteLabel) },
            placeholder = { Text(words.notePlaceholder, color = BS.inkDim) },
            supportingText = { Text("${JovenesText.length(state.typed.note)}/${words.noteLimit}", color = BS.inkDim) },
            minLines = 3,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            colors = fieldColors,
            modifier = Modifier.fillMaxWidth(),
        )
        if (words.helpers) {
            OutlinedTextField(
                value = state.typed.helpers,
                onValueChange = { text -> type { it.copy(helpers = text) } },
                enabled = !state.saving && !state.partLost,
                singleLine = true,
                label = { Text(words.helpersLabel) },
                placeholder = { Text(words.helpersPlaceholder, color = BS.inkDim) },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        state.message?.let { Text(it, style = bsBody(14), color = BS.warning, modifier = Modifier.announced()) }
        if (state.landed) Text("Guardado", style = bsBody(14, BodyWeight.Semibold), color = BS.positive)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            BrandButton(
                if (form.mine) "Guardar mi parte" else "Guardar",
                save,
                Modifier.weight(1f),
                busy = state.saving,
                enabled = !state.saving && !state.partLost && state.changed,
            )
        }
        Spacer(Modifier.width(1.dp))
    }
    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            containerColor = BS.raised,
            title = { Text(JovenesCopy.DISCARD, style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
            confirmButton = {
                TextButton(onClick = {
                    confirmDiscard = false
                    close()
                }) { Text("Descartar", style = bsBody(16, BodyWeight.Semibold), color = BS.warning) }
            },
            dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text("Seguir editando", style = bsBody(16), color = BS.inkMuted) } },
        )
    }
}
