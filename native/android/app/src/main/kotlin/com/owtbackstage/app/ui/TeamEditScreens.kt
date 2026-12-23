package com.owtbackstage.app.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.AppService
import com.owtbackstage.core.TeamCandidateKind
import com.owtbackstage.core.TeamCheckAnswer
import com.owtbackstage.core.TeamEditBar
import com.owtbackstage.core.TeamEditBoard
import com.owtbackstage.core.TeamEditContext
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamEditCopy
import com.owtbackstage.core.TeamEditState
import com.owtbackstage.core.TeamPartner
import com.owtbackstage.core.TeamSeatRef
import com.owtbackstage.core.TeamSection

// «Editar equipo» (the iPhone's TeamEditViews.swift, ADR-0091 A-W4): an admin adds, removes or swaps who serves in ONE
// service. The server judges every step; core's TeamEditController and TeamEditState decide what each answer does, one
// board check at a time. A tap shows its change at once, marked «Revisando…», while that check is on its way (A7).
//
// The look: the team as the service card draws it, faces in Voces, Banda and Cabina; a tap on a face opens that person
// (change, exchange, remove); the picker groups who can go in, who comes with a warning and who cannot, with a search;
// a rule asks in its own sheet; what would be saved sits by «Guardar».
//
// How this screen runs work: as Conversation.kt says, the hosts (TeamEditEntry, TeamEditSheet) take the core controller
// and an [AdminRunner], collect its StateFlow themselves and hand every call to the runner; the content composables
// (TeamEditContent, TeamBoardView, TeamSaveBar, TeamCandidateContent, TeamPersonContent, TeamRuleContent) take plain
// values only, so a test can draw them.

// MARK: The row on a service's page

/** «Editar equipo»: the row that opens the sheet; its line turns amber while a save's fate is unknown. Presentational. */
@Composable
fun TeamEditEntryRow(subtitle: String, unknown: Boolean, saving: Boolean, onClick: () -> Unit) {
    AdminTintRow(
        icon = LineIcons.users,
        tint = BS.accent,
        title = TeamEditCopy.TITLE,
        subtitle = subtitle,
        subtitleColor = if (unknown) BS.warning else BS.inkDim,
        onClick = onClick,
        trailing = if (saving) ({ CircularProgressIndicator(Modifier.size(18.dp), color = BS.inkMuted, strokeWidth = 2.dp) }) else null,
    )
}

/**
 * «Editar equipo» on a service's page (or a draft's), for an admin, on services dated today or later (CDMX,
 * `TeamEditState.offered`). The controller is made ONCE per service and outlives the sheet: closing the sheet while a
 * save's answer is unknown keeps that save's body, and opening it again offers «Guardar de nuevo». [controllerFor]
 * makes it: `TeamEditController(roleId, date, TeamEditController.Calls.live(api, app, drafts), service)`.
 */
@Composable
fun TeamEditEntry(
    roleId: String,
    date: String,
    service: AppService?,
    controllerFor: (roleId: String, date: String, service: AppService?) -> TeamEditController,
    runner: AdminRunner,
) {
    val controller = remember(roleId) { controllerFor(roleId, date, service) }
    val state by controller.state.collectAsState()
    var open by rememberSaveable(roleId) { mutableStateOf(false) }
    TeamEditEntryRow(state.entrySubtitle, unknown = state.edit.pending != null, saving = state.edit.saving) { open = true }
    if (open) TeamEditSheet(controller, runner) { open = false }
}

// MARK: The editor

/**
 * The editor in a bottom sheet over its page: the header, the board, the save's line, and the bar by «Guardar». Every
 * opening judges the list again on a fresh read (the controller's `open`). It cannot be swiped away while a save is on
 * its way; a landed save closes it ([close]).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TeamEditSheet(controller: TeamEditController, runner: AdminRunner, close: () -> Unit) {
    val state by controller.state.collectAsState()
    val edit = state.edit
    val haptics = LocalHapticFeedback.current
    var person by remember(controller) { mutableStateOf<Pair<TeamCheckAnswer.Seat, TeamCheckAnswer.Member>?>(null) }
    var confirming by remember(controller) { mutableStateOf(false) }
    val closedAtOpen = remember(controller) { controller.state.value.closed }

    LaunchedEffect(controller) { runner.act { controller.open() } }
    LaunchedEffect(state.closed) { if (state.closed > closedAtOpen) close() }
    // A light tap when an edit goes out; a warning when the server sends one back.
    AdminHapticOn(state.taps) { haptics.performHapticFeedback(HapticFeedbackType.VirtualKey) }
    AdminHapticOn(edit.sentBack) { haptics.performHapticFeedback(HapticFeedbackType.Reject) }

    val savingNow by rememberUpdatedState(edit.saving)
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || !savingNow },
    )
    ModalBottomSheet(onDismissRequest = { if (!savingNow) close() }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            TeamEditHeader(state.context, canClose = !edit.saving, close = close)
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 32.dp),
            ) {
                TeamEditContent(
                    edit = edit,
                    photos = state.context.photos,
                    canEdit = state.canEdit,
                    handlers = TeamEditHandlers(
                        add = { seat -> if (state.canEdit) runner.act { controller.openSeat(seat) } },
                        open = { seat, member -> if (state.canEdit) person = seat to member },
                        retry = { runner.act { controller.retry() } },
                        resend = { runner.act { controller.resend() } },
                        discardAndReload = { runner.act { controller.discardAndReload() } },
                        reopen = { runner.act { controller.reopen() } },
                        checkAgain = { runner.act { controller.checkAgain() } },
                    ),
                )
            }
            if (edit.board?.editable == true) {
                TeamSaveBar(edit, undo = { runner.act { controller.undo() } }, save = { confirming = true })
            }
        }
    }

    state.seat?.let { seat ->
        TeamSheetFrame(onDismiss = { runner.act { controller.closeSeat() } }) {
            TeamCandidateContent(
                seat = seat,
                dayLine = state.context.dayLine,
                pick = { candidate -> runner.act { controller.pick(candidate) } },
                close = { runner.act { controller.closeSeat() } },
            )
        }
    }
    person?.let { (seat, member) ->
        val entering = TeamSeatRef(seat.row, member.token) in state.entering
        TeamSheetFrame(onDismiss = { person = null }) {
            TeamPersonContent(
                seat = seat,
                member = member,
                partners = state.partners(seat, member),
                photo = state.personPhoto(seat, member),
                dayLine = state.context.dayLine,
                entering = entering,
            ) { action ->
                person = null
                runner.act { controller.person(action) }
            }
        }
    }
    state.prompt?.let { prompt ->
        // Nothing is saved either way; only its two buttons close it.
        TeamSheetFrame(onDismiss = {}, dismissible = false) {
            TeamRuleContent(prompt) { assign -> runner.act { controller.answerPrompt(assign) } }
        }
    }
    if (confirming) {
        EditConfirmDialog(
            title = edit.confirmationTitle,
            message = edit.confirmationMessage,
            confirm = TeamEditCopy.SAVE,
            cancel = TeamEditCopy.CANCEL,
            onConfirm = { runner.act { controller.save() } },
            onDismiss = { confirming = false },
        )
    }
}

/** A sheet over the editor (the picker, a person, a rule). [dismissible] false: only its own buttons close it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TeamSheetFrame(onDismiss: () -> Unit, dismissible: Boolean = true, content: @Composable () -> Unit) {
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = !dismissible,
        confirmValueChange = { dismissible || it != SheetValue.Hidden },
    )
    ModalBottomSheet(
        onDismissRequest = { if (dismissible) onDismiss() },
        sheetState = sheetState,
        containerColor = if (dismissible) BS.base else BS.card,
    ) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding()) { content() }
    }
}

/** What [TeamEditContent] asks of its sheet. */
class TeamEditHandlers(
    /** «Añadir» on a row: its candidates. */
    val add: (TeamCheckAnswer.Seat) -> Unit = {},
    /** A tap on a face: that person's sheet. */
    val open: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Unit = { _, _ -> },
    /** «Intentar de nuevo» after a failed opening. */
    val retry: () -> Unit = {},
    /** «Guardar de nuevo» / «Intentar de nuevo» after a save: the same body. */
    val resend: () -> Unit = {},
    val discardAndReload: () -> Unit = {},
    /** «Volver a cargar» / «Revisar de nuevo» after a save that re-opens from the stored state. */
    val reopen: () -> Unit = {},
    /** «Revisar de nuevo» after a refused save: the same list checked again. */
    val checkAgain: () -> Unit = {},
)

/**
 * The editor's body from one [TeamEditState]: gone, refused, the board (with the save's line over it), a failed
 * opening, an unsettled save re-opened, or the board's shape while the first check is on its way.
 */
@Composable
fun TeamEditContent(edit: TeamEditState, photos: Map<String, String>, canEdit: Boolean, handlers: TeamEditHandlers) {
    when {
        edit.gone -> TeamQuiet(TeamEditCopy.GONE)
        edit.forbidden -> TeamQuiet(TeamEditCopy.FORBIDDEN)
        edit.board != null -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            TeamSaveResult(edit, handlers)
            // Touch waits for the check without greying the board (one check at a time, D8).
            TeamBoardView(
                shown = edit.shown,
                entering = TeamEditBoard.entering(edit),
                notice = edit.notice,
                checking = edit.checking,
                photos = photos,
                enabled = edit.canEdit,
                add = { seat -> if (canEdit) handlers.add(seat) },
                open = { seat, member -> if (canEdit) handlers.open(seat, member) },
            )
        }
        edit.openFailed -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            TeamQuiet(edit.notice ?: TeamEditCopy.CHECK_FAILED)
            BrandButton(TeamEditCopy.TRY_AGAIN, handlers.retry, Modifier.padding(horizontal = 40.dp))
        }
        // Re-opened over a save whose answer was lost: only the same body again settles it.
        edit.pending != null -> TeamSaveResult(edit, handlers)
        else -> TeamEditSkeleton()
    }
}

/** The last save's line and the one thing it lets the admin do next (D8's table). */
@Composable
private fun TeamSaveResult(edit: TeamEditState, handlers: TeamEditHandlers) {
    if (edit.saving) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
            Text(TeamEditCopy.SAVING, style = bsBody(15), color = BS.inkMuted)
        }
        return
    }
    val result = edit.saveResult ?: return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TeamStrip(result.line, BS.warning)
        when (result) {
            TeamEditState.SaveResult.Unknown -> {
                BrandButton(TeamEditCopy.SAVE_AGAIN, handlers.resend)
                // A way out when the same body keeps coming back unknown.
                AdminTextButton(TeamEditCopy.DISCARD_AND_RELOAD, handlers.discardAndReload, size = 15, fill = true)
            }
            TeamEditState.SaveResult.Retry -> BrandButton(TeamEditCopy.TRY_AGAIN, handlers.resend)
            TeamEditState.SaveResult.Changed -> BrandButton(TeamEditCopy.RELOAD, handlers.reopen)
            TeamEditState.SaveResult.Recheck, is TeamEditState.SaveResult.Failed -> BrandButton(TeamEditCopy.CHECK_AGAIN, handlers.reopen)
            is TeamEditState.SaveResult.Refused -> BrandButton(TeamEditCopy.CHECK_AGAIN, handlers.checkAgain)
            is TeamEditState.SaveResult.Done, TeamEditState.SaveResult.Forbidden -> Unit
        }
    }
}

@Composable
private fun TeamQuiet(text: String) {
    Text(
        text,
        style = bsBody(16),
        color = BS.inkMuted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(32.dp),
    )
}

// MARK: Pieces

/** The sheet's top: the date leaf, «EDITAR EQUIPO», the day and its time, and «Cerrar». */
@Composable
fun TeamEditHeader(context: TeamEditContext, canClose: Boolean, close: () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            DateLeaf(context.date, context.tone)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                TeamEyebrow(TeamEditCopy.TITLE)
                Text(
                    context.title.uppercase(),
                    style = bsDisplay(28),
                    color = BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.semantics { heading() },
                )
                context.time?.let { ClockLine(it) }
            }
            TeamCapsuleButton(TeamEditCopy.CLOSE, close, enabled = canClose)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    }
}

/** A small tracked caption over a title («EDITAR EQUIPO», «AÑADIR A»). */
@Composable
fun TeamEyebrow(text: String, tone: Color = BS.sheetTitle) {
    Text(text.uppercase(), style = bsLabel(11, 0.22f), color = tone, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** A one-line message on a tinted card, with the warning glyph. */
@Composable
fun TeamStrip(text: String, tone: Color) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(tone.copy(alpha = 0.12f))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LineIcon(LineIcons.warning, 13.dp, tone, Modifier.padding(top = 2.dp))
        Text(text, style = bsBody(14), color = tone, modifier = Modifier.weight(1f))
    }
}

/** «Cerrar»: a quiet capsule. */
@Composable
internal fun TeamCapsuleButton(text: String, onClick: () -> Unit, enabled: Boolean = true) {
    Text(
        text,
        style = bsBody(15, BodyWeight.Semibold),
        color = BS.ink,
        modifier = Modifier
            .alpha(if (enabled) 1f else 0.4f)
            .defaultMinSize(minHeight = 44.dp)
            .clip(CircleShape)
            .background(BS.raised)
            .border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 11.dp),
    )
}

/** The seat glyph a face wears: none in Voces, the instrument elsewhere (`TeamSection.badge`). */
private fun TeamSection.glyph(label: String): ImageVector? = badge(label)?.let { SeatGlyph.forSeat(it, id) }

/** A face with the editor's ring: amber for someone who marked the day unavailable, green for someone this change brings in. */
@Composable
fun TeamFace(name: String, photo: String?, size: Dp = 44.dp, badge: ImageVector? = null, entering: Boolean = false, unavailable: Boolean = false) {
    val ring = when {
        unavailable -> BS.warning
        entering -> BS.positive
        else -> null
    }
    Box {
        Face(name, photo, size, badge = badge)
        if (ring != null) Box(Modifier.size(size).border(2.dp, ring, CircleShape))
    }
}

// MARK: The board (presentational)

/**
 * The service's team in Voces, Banda and Cabina. The rows are [shown]: the landed board, or the edit on its way drawn
 * over a clean one with its rows marked «Revisando…» (A7). Who a change brings in ([entering]) comes from the landed
 * answer's diff, against the stored service.
 */
@Composable
fun TeamBoardView(
    shown: TeamEditState.Shown?,
    entering: Set<TeamSeatRef>,
    notice: String?,
    checking: Boolean,
    photos: Map<String, String>,
    enabled: Boolean,
    add: (TeamCheckAnswer.Seat) -> Unit,
    open: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Unit,
    readOnlyLine: String = TeamEditCopy.READ_ONLY,
    footer: String? = TeamEditCopy.NO_NEW_ROW,
) {
    shown ?: return
    val board = shown.service
    Column(
        Modifier
            .fillMaxWidth()
            .animateContentSize()
            // A check with no preview to draw (the opening one, an edit it cannot draw): the rows say so.
            .alpha(if (checking && shown.revising.isEmpty()) 0.6f else 1f),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (!board.editable) TeamStrip(readOnlyLine, BS.warning)
        notice?.let { TeamStrip(it, BS.warning) }
        TeamSection.entries.forEach { section ->
            val seats = TeamEditBoard.seats(board, section)
            if (seats.isNotEmpty()) TeamSectionCard(section, seats, shown.revising, entering, photos, enabled, add, open)
        }
        if (board.editable && footer != null) Text(footer, style = bsBody(13), color = BS.inkDim)
    }
}

/** One part of the team: its glyph, title and count, then its rows in one card. */
@Composable
private fun TeamSectionCard(
    section: TeamSection,
    seats: List<TeamCheckAnswer.Seat>,
    revising: Set<String>,
    entering: Set<TeamSeatRef>,
    photos: Map<String, String>,
    enabled: Boolean,
    add: (TeamCheckAnswer.Seat) -> Unit,
    open: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Unit,
) {
    val tile = RoundedCornerShape(9.dp)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier.semantics(mergeDescendants = true) { heading() },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier.size(32.dp).clip(tile).background(BS.raised).border(1.dp, BS.ink.copy(alpha = 0.10f), tile),
                contentAlignment = Alignment.Center,
            ) { LineIcon(SeatGlyph.forSection(section.id), 16.dp, BS.inkMuted) }
            Text(section.title, style = bsBody(19, BodyWeight.Semibold), color = BS.ink)
            Text("· ${TeamEditBoard.people(seats)}", style = bsBody(15), color = BS.inkDim)
            if (section != TeamSection.Voces && seats.any { it.row in revising }) RevisingLabel()
        }
        val shape = RoundedCornerShape(PanelRadius)
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.08f), shape),
        ) {
            if (section == TeamSection.Voces) {
                seats.forEachIndexed { index, seat ->
                    if (index > 0) Box(Modifier.padding(horizontal = 14.dp).fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
                    TeamVoiceRow(seat, seat.row in revising, entering, photos, enabled, { add(seat) }, { open(seat, it) })
                }
            } else {
                // A seat's people, then an empty place while it is short of its target (an instrument's is one).
                val cells = seats.flatMap { seat ->
                    val filled = seat.members.map { seat to it }
                    if (seat.members.size < (seat.target ?: 1)) filled + (seat to null) else filled
                }
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    cells.chunked(2).forEach { pair ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            pair.forEach { (seat, member) ->
                                Box(Modifier.weight(1f).alpha(if (seat.row in revising) 0.6f else 1f)) {
                                    if (member != null) {
                                        TeamMemberCell(
                                            member = member,
                                            photo = TeamEditBoard.photo(photos, member, seat.row, entering, revising),
                                            badge = section.glyph(seat.label),
                                            seatLabel = seat.label,
                                            entering = TeamSeatRef(seat.row, member.token) in entering,
                                            enabled = enabled,
                                        ) { open(seat, member) }
                                    } else {
                                        TeamEmptyCell(seat.label, enabled) { add(seat) }
                                    }
                                }
                            }
                            if (pair.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RevisingLabel() {
    Text(TeamEditCopy.REVISING, style = bsBody(12), color = BS.inkDim)
}

/** A voice row: its name, how full it is, «Añadir», and its faces two by two. */
@Composable
private fun TeamVoiceRow(
    seat: TeamCheckAnswer.Seat,
    revising: Boolean,
    entering: Set<TeamSeatRef>,
    photos: Map<String, String>,
    enabled: Boolean,
    add: () -> Unit,
    open: (TeamCheckAnswer.Member) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(seat.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            TeamEditCopy.count(seat)?.let { (text, short) ->
                Text(
                    text,
                    style = bsBody(13, BodyWeight.Semibold),
                    color = if (short) BS.warning else BS.inkDim,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(if (short) BS.warning.copy(alpha = 0.14f) else BS.ink.copy(alpha = 0.06f))
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            if (revising) RevisingLabel()
            Spacer(Modifier.weight(1f))
            Row(
                Modifier
                    .alpha(if (enabled) 1f else 0.4f)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(enabled = enabled, role = Role.Button, onClick = add)
                    .clearAndSetSemantics { contentDescription = "${TeamEditCopy.PICKER_ADD} ${seat.label}" }
                    .defaultMinSize(minHeight = 40.dp)
                    .padding(start = 8.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                LineIcon(LineIcons.plus, 13.dp, BS.accent)
                Text(TeamEditCopy.ADD, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
            }
        }
        if (seat.members.isEmpty()) {
            Text(TeamEditCopy.NOBODY_YET, style = bsBody(14), color = BS.inkDim, modifier = Modifier.padding(bottom = 4.dp))
        } else {
            seat.members.chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    pair.forEach { member ->
                        Box(Modifier.weight(1f)) {
                            TeamMemberCell(
                                member = member,
                                photo = TeamEditBoard.photo(photos, member, seat.row, entering, if (revising) setOf(seat.row) else emptySet()),
                                badge = null,
                                seatLabel = seat.label,
                                showsSeat = false,
                                entering = TeamSeatRef(seat.row, member.token) in entering,
                                enabled = enabled,
                            ) { open(member) }
                        }
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

/** A seated person: the face, the name, and the one thing to know (the seat in the band, «Entra», «No disponible»). */
@Composable
private fun TeamMemberCell(
    member: TeamCheckAnswer.Member,
    photo: String?,
    badge: ImageVector?,
    seatLabel: String,
    entering: Boolean,
    enabled: Boolean,
    showsSeat: Boolean = true,
    open: () -> Unit,
) {
    val detail = listOfNotNull(
        seatLabel.takeIf { showsSeat },
        TeamEditCopy.UNAVAILABLE.takeIf { member.unavailable },
        TeamEditCopy.ENTERS.takeIf { entering && !member.unavailable },
    ).joinToString(" · ").ifEmpty { null }
    val detailTone = when {
        member.unavailable -> BS.warning
        entering -> BS.positive
        else -> BS.inkDim
    }
    val words = listOfNotNull(member.name, seatLabel, "entra".takeIf { entering }, "no disponible".takeIf { member.unavailable }).joinToString(", ")
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = "Cambiar, intercambiar o quitar", onClick = open)
            .clearAndSetSemantics { contentDescription = words }
            .defaultMinSize(minHeight = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        TeamFace(member.name, photo, 44.dp, badge, entering, member.unavailable)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(member.name, style = bsBody(16, BodyWeight.Semibold), color = if (entering) BS.positive else BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            detail?.let { Text(it, style = bsBody(13), color = detailTone, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** An instrument's place with nobody in it: a dashed circle and «Añadir». */
@Composable
private fun TeamEmptyCell(label: String, enabled: Boolean, add: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.5f)
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = add)
            .clearAndSetSemantics { contentDescription = "${TeamEditCopy.PICKER_ADD} $label, vacío" }
            .defaultMinSize(minHeight = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(44.dp).dashedBorder(BS.accent.copy(alpha = 0.5f), 22.dp), contentAlignment = Alignment.Center) {
            LineIcon(LineIcons.plus, 15.dp, BS.accent)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(label, style = bsBody(16, BodyWeight.Semibold), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(TeamEditCopy.ADD, style = bsBody(13, BodyWeight.Semibold), color = BS.accent)
        }
    }
}

// MARK: What would be saved, by «Guardar» (presentational)

/**
 * The bar under the board: the warnings, what the landed answer would save, «Deshacer» and «Guardar». Dimmed while a
 * check is on its way, and «Guardar» waits for it (D8).
 */
@Composable
fun TeamSaveBar(edit: TeamEditState, undo: () -> Unit, save: () -> Unit) {
    var showsAll by remember { mutableStateOf(false) }
    val warnings = TeamEditBar.warnings(edit)
    val lines = TeamEditBar.lines(edit)
    val canUndo = TeamEditBar.canUndo(edit)
    Column(Modifier.fillMaxWidth().background(BS.card)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
        Column(
            Modifier.fillMaxWidth().animateContentSize().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (warnings.isNotEmpty()) {
                Box(Modifier.alpha(if (edit.checking) 0.45f else 1f)) { WarningStrip(warnings, showsAll) { showsAll = !showsAll } }
            }
            if (TeamEditBar.needsCard(edit)) Text(TeamEditCopy.NEEDS_CARD, style = bsBody(13), color = BS.warning)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    val summary = TeamEditBar.summary(edit)
                    when {
                        edit.saving || edit.checking -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkDim, strokeWidth = 2.dp)
                            Text(summary, style = bsBody(15), color = BS.inkDim)
                        }
                        lines.isNotEmpty() -> {
                            Text(summary, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            lines.take(2).forEach { line ->
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    LineIcon(LineIcons.check, 11.dp, BS.positive)
                                    Text(line, style = bsBody(13), color = BS.positive, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            if (lines.size > 2) Text(TeamEditCopy.more(lines.size - 2), style = bsBody(13), color = BS.inkDim)
                        }
                        else -> Text(summary, style = bsBody(15), color = BS.inkDim)
                    }
                    if (TeamEditBar.unchecked(edit)) Text(TeamEditCopy.UNCHECKED, style = bsBody(12), color = BS.inkDim)
                }
                if (edit.edits.isNotEmpty()) {
                    Box(
                        Modifier
                            .alpha(if (canUndo) 1f else 0.4f)
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(BS.raised)
                            .border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape)
                            .clickable(enabled = canUndo, role = Role.Button, onClick = undo)
                            .semantics { contentDescription = TeamEditCopy.UNDO },
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.undo, 16.dp, BS.ink) }
                }
                Text(
                    TeamEditCopy.SAVE,
                    style = bsBody(17, BodyWeight.Semibold),
                    color = BS.base,
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier
                        .alpha(if (edit.canSave) 1f else 0.4f)
                        .defaultMinSize(minHeight = 50.dp)
                        .clip(CircleShape)
                        .background(BS.accent)
                        .clickable(enabled = edit.canSave, role = Role.Button, onClick = save)
                        .padding(horizontal = 24.dp, vertical = 14.dp),
                )
            }
        }
    }
}

/** «1 aviso · …»: one line, and every warning under it after a tap. */
@Composable
private fun WarningStrip(warnings: List<String>, showsAll: Boolean, toggle: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(BS.warning.copy(alpha = 0.12f))
            .clickable(role = Role.Button, onClickLabel = if (showsAll) "Toca para cerrar" else "Toca para ver todos", onClick = toggle)
            .clearAndSetSemantics { contentDescription = warnings.joinToString(". ") }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LineIcon(LineIcons.warning, 13.dp, BS.warning)
            Text(
                TeamEditCopy.warnings(warnings.size) + if (showsAll) "" else " · ${warnings.first()}",
                style = bsBody(14, BodyWeight.Semibold),
                color = BS.warning,
                maxLines = if (showsAll) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            LineIcon(LineIcons.chevronDown, 11.dp, BS.warning, Modifier.rotate(if (showsAll) 180f else 0f))
        }
        if (showsAll) warnings.forEach { Text(it, style = bsBody(14), color = BS.warning) }
    }
}

// MARK: One person

/** A tap on a face: change that person, exchange their place with someone else's, or take them out. */
@Composable
fun TeamPersonContent(
    seat: TeamCheckAnswer.Seat,
    member: TeamCheckAnswer.Member,
    partners: List<TeamPartner>,
    photo: String?,
    dayLine: String,
    entering: Boolean,
    act: (TeamEditController.PersonAction) -> Unit,
) {
    val section = TeamSection.of(seat.row)
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            TeamFace(member.name, photo, 56.dp, section.glyph(seat.label), entering, member.unavailable)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                TeamEyebrow("${seat.label} · $dayLine")
                Text(member.name.uppercase(), style = bsDisplay(26), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (member.unavailable) TeamStrip(TeamEditCopy.PERSON_UNAVAILABLE, BS.warning)
        val card = RoundedCornerShape(16.dp)
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 60.dp)
                .clip(card)
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.08f), card)
                .clickable(role = Role.Button) { act(TeamEditController.PersonAction.Change(seat, member)) }
                .semantics(mergeDescendants = true) {}
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(BS.raised), contentAlignment = Alignment.Center) {
                LineIcon(EditIcons.userPlus, 17.dp, BS.accent)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(TeamEditCopy.CHANGE_PERSON, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                Text(TeamEditCopy.changeHint(member.name, seat.label), style = bsBody(13), color = BS.inkDim)
            }
            LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
        }
        if (partners.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LineIcon(EditIcons.swap, 12.dp, BS.sheetTitle)
                    TeamEyebrow(TeamEditCopy.SWAP_WITH)
                }
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    partners.forEach { partner ->
                        Column(
                            Modifier
                                .width(68.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable(role = Role.Button) { act(TeamEditController.PersonAction.Swap(TeamSeatRef(seat.row, member.token), partner.ref)) }
                                .clearAndSetSemantics { contentDescription = "Intercambiar con ${partner.name}, ${partner.label}" }
                                .padding(vertical = 2.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Face(partner.name, partner.photo, 48.dp, badge = partner.section.glyph(partner.label))
                            Text(partner.name, style = bsBody(13, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(partner.label, style = bsBody(11), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                Text(TeamEditCopy.SWAP_HINT, style = bsBody(13), color = BS.inkDim)
            }
        }
        val danger = RoundedCornerShape(14.dp)
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 50.dp)
                .clip(danger)
                .background(BS.negative.copy(alpha = 0.10f))
                .border(1.dp, BS.negative.copy(alpha = 0.35f), danger)
                .clickable(role = Role.Button) { act(TeamEditController.PersonAction.Remove(seat.row, member.token)) }
                .padding(vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        ) {
            LineIcon(EditIcons.userMinus, 16.dp, BS.negative)
            Text(TeamEditCopy.removeFrom(seat.label), style = bsBody(16, BodyWeight.Semibold), color = BS.negative)
        }
    }
}

// MARK: A rule

/**
 * «¿Asignar de todos modos?»: a pick that breaks a solver rule, or the server's own prompt for the last edit. Nothing is
 * saved either way; only its two buttons close it.
 */
@Composable
fun TeamRuleContent(prompt: TeamEditController.RulePrompt, answer: (assign: Boolean) -> Unit) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        when (prompt) {
            is TeamEditController.RulePrompt.Pick -> {
                val picked = prompt.pick
                val section = TeamSection.of(picked.row)
                Row(
                    Modifier.clearAndSetSemantics { contentDescription = "${picked.candidate.name} a ${picked.label}" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    TeamFace(picked.candidate.name, picked.candidate.photo, 56.dp, unavailable = true)
                    LineIcon(LineIcons.chevronRight, 14.dp, BS.inkDim)
                    val chip = RoundedCornerShape(12.dp)
                    Row(
                        Modifier
                            .defaultMinSize(minHeight = 44.dp)
                            .clip(chip)
                            .background(BS.raised)
                            .border(1.dp, BS.ink.copy(alpha = 0.12f), chip)
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        LineIcon(SeatGlyph.forSeat(picked.label, section.id), 16.dp, BS.accent)
                        Text(picked.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    }
                }
            }
            is TeamEditController.RulePrompt.Ask -> Box(
                Modifier.size(56.dp).clip(CircleShape).background(BS.warning.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.warning, 24.dp, BS.warning) }
        }
        Text(TeamEditCopy.FORCE_TITLE.uppercase(), style = bsDisplay(26), color = BS.ink, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
        Text(prompt.lead, style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center)
        val box = RoundedCornerShape(14.dp)
        Column(
            Modifier
                .fillMaxWidth()
                .clip(box)
                .background(BS.warning.copy(alpha = 0.12f))
                .border(1.dp, BS.warning.copy(alpha = 0.3f), box)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            prompt.rules.forEach { rule ->
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LineIcon(LineIcons.warning, 14.dp, BS.warning, Modifier.padding(top = 3.dp))
                    Text(rule, style = bsBody(16, BodyWeight.Semibold), color = BS.warning)
                }
            }
            prompt.load?.let { Text(it, style = bsBody(14), color = BS.inkMuted) }
        }
        Text(TeamEditCopy.RULE_NOTHING_SAVED, style = bsBody(13), color = BS.inkDim, textAlign = TextAlign.Center)
        BrandButton(TeamEditCopy.RULE_NO, { answer(false) })
        Text(
            TeamEditCopy.RULE_YES,
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.warning,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 50.dp)
                .clip(CircleShape)
                .border(1.dp, BS.warning.copy(alpha = 0.6f), CircleShape)
                .clickable(role = Role.Button) { answer(true) }
                .padding(vertical = 14.dp),
        )
    }
}

// MARK: The candidates of one row

/**
 * Who can go into one row, in the planner's order inside three groups: who can, who comes with a warning (unavailable,
 * not declared, a rule that asks first), and who cannot (another seat clashes). A search narrows them by name.
 */
@Composable
fun TeamCandidateContent(seat: TeamEditController.SeatSheet, dayLine: String?, pick: (TeamCheckAnswer.Candidate) -> Unit, close: () -> Unit) {
    var query by remember(seat.number) { mutableStateOf("") }
    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                val tile = RoundedCornerShape(14.dp)
                Box(
                    Modifier.size(48.dp).clip(tile).background(BS.raised).border(1.dp, BS.ink.copy(alpha = 0.10f), tile),
                    contentAlignment = Alignment.Center,
                ) { LineIcon(SeatGlyph.forSeat(seat.label, TeamSection.of(seat.row).id), 22.dp, BS.accent) }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    TeamEyebrow(seat.replacing?.let { TeamEditCopy.pickerInstead(it.name) } ?: TeamEditCopy.PICKER_ADD)
                    Text(seat.label.uppercase(), style = bsDisplay(26), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
                }
                TeamCapsuleButton(TeamEditCopy.CLOSE, close)
            }
            dayLine?.let { Text("$it · en el orden del planeador", style = bsBody(14), color = BS.inkDim) }
        }
        val offered = seat.offered
        when {
            offered == null -> CandidateSkeleton()
            offered.isEmpty() -> Text(
                TeamEditCopy.PICKER_NOBODY,
                style = bsBody(15),
                color = BS.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp),
            )
            else -> Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                SearchLine(query, { query = it }, prompt = TeamEditCopy.PICKER_SEARCH)
                val shown = TeamCandidateKind.matching(offered, query)
                if (shown.isEmpty()) Text(TeamEditCopy.PICKER_NO_MATCH, style = bsBody(15), color = BS.inkMuted)
                val groups = TeamCandidateKind.groups(shown)
                groups.forEachIndexed { index, (kind, list) -> CandidateGroup(kind, list, first = index == 0, pick = pick) }
            }
        }
    }
}

private fun TeamCandidateKind.tone(colors: BackstageColors): Color = when (this) {
    TeamCandidateKind.Can -> colors.positive
    TeamCandidateKind.Warned -> colors.warning
    TeamCandidateKind.Blocked -> colors.inkDim
}

@Composable
private fun CandidateGroup(kind: TeamCandidateKind, list: List<TeamCheckAnswer.Candidate>, first: Boolean, pick: (TeamCheckAnswer.Candidate) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.semantics(mergeDescendants = true) { heading() }, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { TeamEyebrow("${kind.title} · ${list.size}", kind.tone(BS)) }
            if (first) Text(TeamEditCopy.PICKER_LOAD, style = bsLabel(10, 0.2f), color = BS.inkDim)
        }
        val shape = RoundedCornerShape(PanelRadius)
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.card)
                .border(1.dp, if (kind == TeamCandidateKind.Warned) BS.warning.copy(alpha = 0.3f) else BS.ink.copy(alpha = 0.08f), shape),
        ) {
            list.forEachIndexed { index, candidate ->
                if (index > 0) Box(Modifier.padding(start = 68.dp).fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
                CandidateLine(candidate, kind) { pick(candidate) }
            }
        }
    }
}

@Composable
private fun CandidateLine(candidate: TeamCheckAnswer.Candidate, kind: TeamCandidateKind, onClick: () -> Unit) {
    val blocked = kind == TeamCandidateKind.Blocked
    val notes = TeamCandidateKind.notes(candidate)
    val words = (listOf(candidate.name) + notes.map { it.text } + "${candidate.load} servicios este mes").joinToString(", ")
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = !blocked, role = Role.Button, onClick = onClick)
            .clearAndSetSemantics { contentDescription = words }
            .defaultMinSize(minHeight = 60.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.alpha(if (blocked) 0.5f else 1f)) {
            TeamFace(candidate.name, candidate.photo, 44.dp, unavailable = kind == TeamCandidateKind.Warned)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(candidate.name, style = bsBody(17, BodyWeight.Semibold), color = if (blocked) BS.inkDim else BS.ink)
            notes.forEach { note ->
                val tone = if (note.tone == TeamCandidateKind.Note.Tone.Warning) BS.warning else BS.inkDim
                val icon = when {
                    blocked -> EditIcons.lock
                    note.tone == TeamCandidateKind.Note.Tone.Warning -> LineIcons.warning
                    else -> LineIcons.users
                }
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(icon, 11.dp, tone, Modifier.padding(top = 3.dp))
                    Text(note.text, style = bsBody(14), color = tone)
                }
            }
            if (candidate.rule != null && !blocked) Text(TeamEditCopy.PICKER_ASKS, style = bsBody(13), color = BS.inkDim)
        }
        Text("${candidate.load}", style = bsDisplay(22), color = if (blocked) BS.inkDim else BS.ink)
    }
}

// MARK: Waiting shapes

/** The board's shape while the first check is on its way: the page does not jump when it lands. */
@Composable
private fun TeamEditSkeleton() {
    Column(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = TeamEditCopy.LOADING },
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        repeat(2) { section ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SkeletonBlock(32.dp, 32.dp)
                    SkeletonBlock(90.dp, 18.dp)
                }
                val shape = RoundedCornerShape(PanelRadius)
                Column(Modifier.fillMaxWidth().clip(shape).background(BS.card).padding(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    repeat(if (section == 0) 3 else 2) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            SkeletonBlock(44.dp, 44.dp, 22.dp)
                            SkeletonBlock(70.dp, 14.dp)
                            Spacer(Modifier.weight(1f))
                            SkeletonBlock(44.dp, 44.dp, 22.dp)
                            SkeletonBlock(70.dp, 14.dp)
                            Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

/** The candidate list's shape while its check is on its way. */
@Composable
private fun CandidateSkeleton() {
    Column(
        Modifier.fillMaxWidth().padding(20.dp).clearAndSetSemantics { contentDescription = TeamEditCopy.PICKER_SEARCHING },
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        SkeletonBlock(160.dp, 14.dp)
        repeat(5) { i ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                SkeletonBlock(44.dp, 44.dp, 22.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    SkeletonBlock(if (i % 2 == 0) 140.dp else 110.dp, 15.dp)
                    SkeletonBlock(90.dp, 11.dp)
                }
                SkeletonBlock(18.dp, 18.dp)
            }
        }
    }
}

// MARK: Shared by the edit sheets

/** The iPhone's alert: a title, a message, the action and «Cancelar». The action runs [onConfirm], then [onDismiss]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EditConfirmDialog(
    title: String,
    message: String?,
    confirm: String,
    cancel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    destructive: Boolean = false,
) {
    BasicAlertDialog(onDismissRequest = onDismiss) {
        EditConfirmContent(
            title = title,
            message = message,
            confirm = confirm,
            cancel = cancel,
            destructive = destructive,
            onConfirm = {
                onConfirm()
                onDismiss()
            },
            onCancel = onDismiss,
        )
    }
}

/** The alert's card, apart from its window so a test can draw it: the title, the message, then the two buttons. */
@Composable
fun EditConfirmContent(
    title: String,
    message: String?,
    confirm: String,
    cancel: String,
    destructive: Boolean = false,
    onConfirm: () -> Unit = {},
    onCancel: () -> Unit = {},
) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(BS.raised)
            .padding(top = 22.dp, bottom = 8.dp),
    ) {
        Text(
            title,
            style = bsBody(18, BodyWeight.Semibold),
            color = BS.ink,
            modifier = Modifier.padding(horizontal = 24.dp).semantics { heading() },
        )
        if (!message.isNullOrEmpty()) {
            Text(message, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 10.dp))
        }
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End),
        ) {
            AdminTextButton(cancel, onCancel, strong = false)
            AdminTextButton(confirm, onConfirm, color = if (destructive) BS.negative else BS.accent)
        }
    }
}

/** A rounded banner in a tint with an icon and words, and its actions under them (an edit sheet's notice). */
@Composable
internal fun EditBanner(
    text: String,
    icon: ImageVector,
    tone: Color,
    actions: List<Pair<String, () -> Unit>> = emptyList(),
    enabled: Boolean = true,
    onDismiss: (() -> Unit)? = null,
    textColor: Color = tone,
) {
    AdminTintBox(tone) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LineIcon(icon, 15.dp, tone, Modifier.padding(top = 2.dp))
            Text(text, style = bsBody(14), color = textColor, modifier = Modifier.weight(1f))
            if (onDismiss != null) {
                Box(
                    Modifier.size(28.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onDismiss).semantics { contentDescription = "Cerrar aviso" },
                    contentAlignment = Alignment.Center,
                ) { LineIcon(LineIcons.close, 12.dp, tone) }
            }
        }
        if (actions.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                actions.forEach { (label, run) -> AdminTextButton(label, run, enabled = enabled, size = 15, color = tone) }
            }
        }
    }
}

/** A busy line on a faint wash: «Revisando si se guardó…». */
@Composable
internal fun EditBusyBanner(text: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(BS.ink.copy(alpha = 0.05f))
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        Text(text, style = bsBody(14), color = BS.inkMuted)
    }
}

/** The tracked uppercase eyebrow and title of an edit page's head card. Used by «Editar setlist» and «Proponer setlist». */
@Composable
internal fun EditHeadTitle(eyebrow: String, title: String) {
    Text(eyebrow, style = bsLabel(11, 0.22f), color = BS.sheetTitle)
    Text(title.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink)
}

/**
 * The edit screens' extra line icons, drawn like [LineIcons] (24×24 lucide paths, a 2px round stroke, no fill), kept
 * here so the shared icon files stay as they are.
 */
internal object EditIcons {
    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r},${cy}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0"

    private fun icon(name: String, vararg paths: String): ImageVector {
        val builder = ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        for (d in paths) {
            builder.addPath(
                pathData = addPathNodes(d),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    val lock = icon("lock", "M7 11V7a5 5 0 0 1 10 0v4", "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z")
    val grip = icon("grip", "M4 8h16", "M4 12h16", "M4 16h16")
    val arrowUp = icon("arrow-up", "m5 12 7-7 7 7", "M12 19V5")
    val arrowDown = icon("arrow-down", "M12 5v14", "m19 12-7 7-7-7")
    val updown = icon("chevrons-up-down", "m7 15 5 5 5-5", "m7 9 5-5 5 5")
    val plusCircle = icon("plus-circle", circle(12f, 12f, 10f), "M8 12h8", "M12 8v8")
    val minusCircle = icon("minus-circle", circle(12f, 12f, 10f), "M8 12h8")
    val userX = icon("user-x", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "m17 8 5 5", "m22 8-5 5")
    val userMinus = icon("user-minus", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "M22 11h-6")
    val userPlus = icon("user-plus", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "M19 8v6", "M22 11h-6")
    val swap = icon("arrow-left-right", "M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4")
    val octagon = icon("octagon-x", "M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86z", "m15 9-6 6", "m9 9 6 6")
    val listChecks = icon("list-checks", "m3 17 2 2 4-4", "m3 7 2 2 4-4", "M13 6h8", "M13 12h8", "M13 18h8")
    val layers = icon("copy-plus", "M15 12h6", "M18 9v6", "M10 2h10a2 2 0 0 1 2 2v1", "M2 10a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z")
    val history = icon("history", "M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3 2")
    val badgeCheck = icon(
        "badge-check",
        "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z",
        "m9 12 2 2 4-4",
    )
}
