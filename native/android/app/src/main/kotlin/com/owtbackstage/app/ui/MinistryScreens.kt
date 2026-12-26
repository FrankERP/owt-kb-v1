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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.unit.dp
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

// Part 5: the ministry switch, Oasis Kids and Jóvenes for a member (the iPhone's RootView ministry menu, KidsViews.swift
// and JovenesViews.swift). The pages read their store's state; the actions run on the app's worker.

fun AppMinistry.icon() = when (this) {
    AppMinistry.Worship -> LineIcons.mic
    AppMinistry.Jovenes -> LineIcons.users
    AppMinistry.Kids -> LineIcons.baby
}

/**
 * The top bar's title for someone in more than one ministry: the one showing, in capitals, with a chevron. A dot marks
 * avisos waiting in another ministry; the menu lists each with its count.
 */
@Composable
fun MinistryMenu(options: List<AppMinistry>, showing: AppMinistry, unread: NoticeUnread, choose: (AppMinistry) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val othersPending = options.any { it != showing && unread[it] > 0 }
    Box {
        Row(
            Modifier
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
            Text(showing.label.uppercase(), style = bsLabel(15, 0.2f), color = BS.ink)
            LineIcon(LineIcons.chevronDown, 13.dp, BS.inkMuted)
            if (othersPending) Box(Modifier.size(8.dp).clip(CircleShape).background(BS.accent))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
            Text(MinistryCopy.MENU_TITLE, style = bsBody(12, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            options.forEach { ministry ->
                DropdownMenuItem(
                    text = {
                        Text(
                            MinistryCopy.row(ministry, unread[ministry]),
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

@Composable
private fun PageTitle(text: String) {
    Text(text, style = bsDisplay(52), color = BS.ink, modifier = Modifier.padding(top = 28.dp).semantics { heading() })
}

@Composable
private fun ReloadFailedLine(text: String) {
    Row(
        Modifier.fillMaxWidth().padding(top = 16.dp).railSurface(BS.warning).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(LineIcons.wifiOff, 15.dp, BS.warning)
        Text(text, style = bsBody(14), color = BS.warning, modifier = Modifier.announced())
    }
}

@Composable
private fun EmptyPanel(text: String) {
    Column(
        Modifier.fillMaxWidth().dashedBorder(BS.ink.copy(alpha = 0.16f), PanelRadius).padding(vertical = 44.dp, horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LineIcon(LineIcons.calendar, 26.dp, BS.inkDim)
        Text(text, style = bsBody(16), color = BS.inkMuted)
    }
}

@Composable
private fun FailedWithRetry(text: String, retry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Quiet(text)
        BrandButton("Intentar de nuevo", retry)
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
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                availability?.let { QuietChip("Mi disponibilidad", it, icon = LineIcons.calendarMinus) }
                if (plan != null && state.body?.canPlan == true) KidsPlanEntry(plan)
            }
        }
        when (val phase = state.phase) {
            MinistryPhase.Loading -> ServicesSkeleton()
            MinistryPhase.Unavailable -> Quiet(KidsPageCopy.UNAVAILABLE)
            MinistryPhase.Failed -> FailedWithRetry(KidsPageCopy.FAILED, retry)
            is MinistryPhase.Loaded -> {
                val body = phase.body
                SheetTitle("Próximos domingos", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true, count = body.sundays.size.takeIf { it > 0 })
                if (body.sundays.isEmpty()) {
                    EmptyPanel(KidsPageCopy.NO_SUNDAYS)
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
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (plan != null && state.body?.plans == true) JovenesPlanEntry(plan)
                availability?.let { QuietChip("Disponibilidad", it, icon = LineIcons.calendarMinus) }
            }
        }
        when (val phase = state.phase) {
            MinistryPhase.Loading -> ServicesSkeleton()
            MinistryPhase.Unavailable -> Quiet(JovenesCopy.UNAVAILABLE)
            MinistryPhase.Failed -> FailedWithRetry(JovenesCopy.FAILED, handlers.retry)
            is MinistryPhase.Loaded -> JovenesHomeLoaded(phase.body, handlers)
        }
    }
}

@Composable
private fun JovenesHomeLoaded(body: JovenesBody, handlers: JovenesHandlers) {
    val home = body.home
    SheetTitle("Próxima reunión", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true)
    val next = home.next?.let(body::meeting)
    if (next != null) {
        MeetingFullCard(next, body, handlers)
    } else {
        EmptyPanel(if (home.previous != null) JovenesCopy.NONE_COMING else JovenesCopy.NONE_YET)
    }
    val turns = home.turns.mapNotNull(body::meeting)
    if (turns.isNotEmpty()) {
        SheetTitle("Te toca", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true, count = home.turnsTotal)
        TurnsCard(turns, body.today, handlers.open)
    }
    val upcoming = home.upcoming.mapNotNull(body::meeting)
    if (upcoming.isNotEmpty()) {
        SheetTitle("Lo que sigue", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true)
        AdaptiveCards(upcoming) { m -> JovenesMeetingCard(m, body.today) { handlers.open(m.token) } }
    }
    if (home.next != null) {
        Row(
            Modifier.padding(top = 20.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = handlers.calendar).padding(6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(JovenesCopy.calendarButton(home.later), style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
            LineIcon(LineIcons.arrowRight, 14.dp, BS.accent)
        }
    }
    home.previous?.let(body::meeting)?.let { previous ->
        SheetTitle("Reunión anterior", Modifier.padding(top = 36.dp, bottom = 12.dp), hairline = true)
        JovenesMeetingCard(previous, body.today) { handlers.open(previous.token) }
    }
}

/** «Te toca»: the reader's next turns, one row each. */
@Composable
private fun TurnsCard(turns: List<JovenesMeeting>, today: String, open: (String) -> Unit) {
    Column(Modifier.railSurface(BS.positive)) {
        turns.forEachIndexed { index, m ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Abrir la reunión") { open(m.token) }.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                ToneLeaf(m.date, BS.positive)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(m.heading, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    Text(listOfNotNull(rememberMeetingCountdown(m, today)?.text, m.time).joinToString(" · "), style = bsBody(14), color = BS.inkDim)
                    if (m.isMine) MineChip(m.mine)
                }
                LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
            }
        }
    }
}

// Jóvenes: a meeting

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MeetingHeader(meeting: JovenesMeeting, today: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        ToneLeaf(meeting.date, if (meeting.isMine) BS.positive else BS.inkMuted)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(meeting.heading.uppercase(), style = bsDisplay(24), color = BS.ink)
            Text(ServiceDay.longLabel(meeting.date), style = bsBody(15), color = BS.inkMuted)
            meetingMeta(meeting)?.let { Text(it, style = bsBody(15), color = BS.inkMuted) }
            val countdown = rememberMeetingCountdown(meeting, today)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                meeting.audience.forEach { AudienceChip(it.label) }
                countdown?.let { CountdownChip(it) }
                if (meeting.isMine) MineChip(meeting.mine)
            }
        }
    }
}

private fun meetingMeta(meeting: JovenesMeeting): String? = listOfNotNull(
    meeting.time,
    meeting.arrival?.let { "llegada $it" },
    meeting.place,
).joinToString(" · ").ifEmpty { null }

@Composable
private fun AudienceChip(label: String) {
    Text(
        label,
        style = bsBody(13, BodyWeight.Semibold),
        color = BS.info,
        modifier = Modifier.clip(CircleShape).background(BS.info.copy(alpha = 0.10f)).padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

/** Inicio's next meeting: the header opens its page; the team, the program and the notes below. */
@Composable
private fun MeetingFullCard(meeting: JovenesMeeting, body: JovenesBody, handlers: JovenesHandlers) {
    Column(Modifier.railSurface(if (meeting.isMine) BS.positive else BS.inkMuted)) {
        Box(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Abrir la reunión") { handlers.open(meeting.token) }.padding(16.dp)) {
            MeetingHeader(meeting, body.today)
        }
        Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            MeetingBody(meeting, body) { form -> handlers.fill(meeting.token, form) }
        }
    }
}

/** «Equipo», «Programa» and the notes. [fill] null: no «Llenar mi parte» on the steps (the page shows its own). */
@Composable
private fun MeetingBody(meeting: JovenesMeeting, body: JovenesBody, fill: ((JovenesForm) -> Unit)?) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (meeting.seats.isNotEmpty()) {
            Text("EQUIPO", style = bsLabel(11, 0.13f), color = BS.inkDim)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { meeting.seats.forEach { SeatRow(it) } }
        }
        if (meeting.program.isNotEmpty()) {
            Text(JovenesCopy.programCount(meeting.program.size).uppercase(), style = bsLabel(11, 0.13f), color = BS.inkDim)
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                meeting.program.forEachIndexed { index, step ->
                    val form = meeting.forms.firstOrNull { f -> f.part == step.part && f.mine }
                    StepRow(index, step, if (fill != null && form != null) ({ fill(form) }) else null)
                }
            }
        }
        meeting.notes?.let { notes ->
            Text("NOTAS", style = bsLabel(11, 0.13f), color = BS.inkDim)
            Text(notes, style = bsBody(15), color = BS.inkMuted)
        }
    }
}

@Composable
private fun SeatRow(seat: JovenesSeat) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Face(seat.name ?: "?", seat.photo, 36.dp, mine = seat.mine)
        Column {
            Text(seat.label.uppercase(), style = bsLabel(10, 0.13f), color = if (seat.mine) BS.positive else BS.inkDim)
            Text(
                seat.name ?: "Sin asignar",
                style = if (seat.name == null) bsBody(15).copy(fontStyle = FontStyle.Italic) else bsBody(15, if (seat.mine) BodyWeight.Semibold else BodyWeight.Regular),
                color = if (seat.name == null) BS.inkDim else if (seat.mine) BS.positive else BS.ink,
            )
        }
    }
}

/** One program line: its number and label, who, the note, the music chip, the helpers, Alabanza's songs. */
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
                step.part != null && step.people.isNotEmpty() -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    step.people.forEach { p ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Face(p.name ?: "?", p.photo, 24.dp, mine = p.mine)
                            Text(p.name ?: "?", style = bsBody(15, if (p.mine) BodyWeight.Semibold else BodyWeight.Regular), color = if (p.mine) BS.positive else BS.ink)
                        }
                    }
                }
                step.part != null -> Text("Sin asignar", style = bsBody(15).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
                step.name != null -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Face(step.name!!, step.photo, 24.dp, mine = step.mine)
                    Text(step.name!!, style = bsBody(15), color = if (step.mine) BS.positive else BS.ink)
                }
            }
            step.music?.let { AudienceChip(it) }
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
fun JovenesMeetingPage(meeting: JovenesMeeting, body: JovenesBody, editProgram: (() -> Unit)? = null, fill: (JovenesForm) -> Unit) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        ReadingColumn {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                MeetingHeader(meeting, body.today)
                if (editProgram != null && meeting.programEditable) ProgramEditEntry(editProgram)
                val mine = meeting.myForms
                if (mine.isNotEmpty()) {
                    SheetTitle(if (mine.size == 1) "Tu parte" else "Tus partes", Modifier.padding(top = 14.dp), hairline = true)
                    mine.forEach { FormCard(it, body.words(it.part)) { fill(it) } }
                }
                SheetTitle("La reunión", Modifier.padding(top = 14.dp), hairline = true)
                Box(Modifier.railSurface(null).padding(16.dp)) { MeetingBody(meeting, body, fill = null) }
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
            Box(Modifier.padding(top = 24.dp)) { EmptyPanel(JovenesCopy.NONE_YET) }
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
