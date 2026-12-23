package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.MedleyTags
import com.owtbackstage.core.ProposalCopy
import com.owtbackstage.core.ProposalLimits
import com.owtbackstage.core.SetlistEditController
import com.owtbackstage.core.SetlistEditCopy
import com.owtbackstage.core.SetlistEditState
import com.owtbackstage.core.SetlistRow

// «Editar setlist» (the iPhone's SetlistEditViews.swift, ADR-0091 A-W5): an admin edits ONE service's live setlist, as
// `/admin`'s editor does, and saves it through the same writer: songs from the Biblioteca, reorder by a long press,
// keys, medleys, a «Noche de alabanza»'s leaders; «Guardar» confirms first and «Cerrar» asks before leaving changes.
// Every answer goes through core's SetlistEditState (driven by SetlistEditController).
//
// How this screen runs work: as Conversation.kt says, the host (SetlistEditSheet) takes the core controller and an
// [AdminRunner], collects its StateFlow itself and hands every call to the runner (the edits too: the list lives on the
// app's worker); [SetlistEditContent] takes plain values and a [SetlistEditHandlers], so a test can draw it.

// MARK: The row on a service's page

/** «Editar setlist»: the row that opens the sheet. Presentational. */
@Composable
fun SetlistEditEntryRow(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.list, tint = BS.accent, title = SetlistEditCopy.TITLE, subtitle = SetlistEditCopy.SUBTITLE, onClick = onClick)
}

/**
 * «Editar setlist» on a service's page (or a draft's), for an admin, on the days «Editar equipo» is offered. Each opening
 * reads the editor afresh: [controllerFor] makes a new controller per opening
 * (`SetlistEditController(roleId, SetlistEditController.Calls.live(api, app, drafts))`). [library] gives the picker its
 * songs and the rows their covers.
 */
@Composable
fun SetlistEditEntry(roleId: String, controllerFor: (String) -> SetlistEditController, library: LibraryStore?, runner: AdminRunner) {
    var open by rememberSaveable(roleId) { mutableStateOf(false) }
    SetlistEditEntryRow { open = true }
    if (open) {
        val controller = remember(roleId) { controllerFor(roleId) }
        SetlistEditSheet(controller, library, runner) { open = false }
    }
}

// MARK: The sheet

/**
 * The editor in a bottom sheet: «Cerrar», the title and «Guardar» on top, the list under them. Unsaved work, or a body
 * whose fate is unknown, keeps it from being swiped away and makes «Cerrar» ask first; a save known stored closes it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SetlistEditSheet(controller: SetlistEditController, library: LibraryStore?, runner: AdminRunner, close: () -> Unit) {
    val state by controller.state.collectAsState()
    val catalogue = library?.catalogue?.collectAsState()?.value ?: Catalogue.Idle
    val haptics = LocalHapticFeedback.current
    var picking by remember(controller) { mutableStateOf(false) }
    var confirming by remember(controller) { mutableStateOf(false) }
    var confirmLeave by remember(controller) { mutableStateOf(false) }
    val closedAtOpen = remember(controller) { controller.state.value.closed }
    val edit = state.edit

    LaunchedEffect(controller) {
        if (controller.state.value.edit == null) runner.act { controller.load() }
        library?.let { runner.act { it.loadCatalogue() } }
    }
    LaunchedEffect(state.closed) { if (state.closed > closedAtOpen) close() }
    AdminHapticOn(edit?.saves ?: 0) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    val notice = edit?.notice
    LaunchedEffect(notice) { if (notice != null && notice != SetlistEditState.Notice.Checking) haptics.performHapticFeedback(HapticFeedbackType.Reject) }

    val holds = state.asksBeforeLeaving || edit?.saving == true
    val holdsNow by rememberUpdatedState(holds)
    val tryClose = {
        if (edit?.saving == true) Unit else if (state.asksBeforeLeaving) confirmLeave = true else close()
    }
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || !holdsNow },
    )
    ModalBottomSheet(onDismissRequest = { if (!holdsNow) close() else if (edit?.saving != true) confirmLeave = true }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                AdminTextButton(SetlistEditCopy.CLOSE, tryClose, enabled = edit?.saving != true, strong = false)
                Text(
                    SetlistEditCopy.TITLE,
                    style = bsBody(17, BodyWeight.Semibold),
                    color = BS.ink,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                AdminTextButton(
                    if (edit?.saving == true) SetlistEditCopy.SAVING else SetlistEditCopy.SAVE,
                    { confirming = true },
                    enabled = edit?.canSave == true,
                )
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
            ) {
                when (val phase = state.phase) {
                    SetlistEditController.Phase.Loading -> AdminSpinner(top = 60)
                    SetlistEditController.Phase.Forbidden -> AdminQuiet(SetlistEditCopy.line(SetlistEditState.Notice.Forbidden))
                    SetlistEditController.Phase.Missing -> AdminQuiet(SetlistEditCopy.line(SetlistEditState.Notice.NotFound))
                    is SetlistEditController.Phase.Failed -> AdminFailed(phase.message, SetlistEditCopy.TRY_AGAIN) { runner.act { controller.load() } }
                    SetlistEditController.Phase.Ready -> edit?.let { current ->
                        SetlistEditContent(
                            edit = current,
                            covers = ProposalCopy.covers(catalogue),
                            reloading = state.reloading,
                            handlers = SetlistEditHandlers(
                                addSongs = { picking = true },
                                reload = { runner.act { controller.reload() } },
                                resend = { runner.act { controller.resend() } },
                                recheck = { runner.act { controller.recheck() } },
                                move = { moving, target -> runner.act { controller.move(moving, target) } },
                                step = { id, delta -> runner.act { controller.step(id, delta) } },
                                remove = { id -> runner.act { controller.removeSong(id) } },
                                setKey = { id, key -> runner.act { controller.setKey(id, key) } },
                                toggleMedley = { index -> runner.act { controller.edit { it.toggleMedley(index) } } },
                                toggleLeader = { id, leader -> runner.act { controller.toggleLeader(id, leader) } },
                            ),
                        )
                    }
                }
            }
        }
    }

    if (picking) {
        SongPickerSheet(
            catalogue = catalogue,
            chosen = edit?.rows.orEmpty().map { it.song.songId }.toSet(),
            pick = { song -> runner.act { controller.add(song) } },
            retry = { library?.let { runner.act { it.loadCatalogue(force = true) } } },
            close = { picking = false },
        )
    }
    if (confirming) {
        EditConfirmDialog(
            title = SetlistEditCopy.CONFIRM_TITLE,
            message = state.confirmation,
            confirm = SetlistEditCopy.SAVE,
            cancel = SetlistEditCopy.CANCEL,
            onConfirm = { runner.act { controller.save() } },
            onDismiss = { confirming = false },
        )
    }
    if (confirmLeave) {
        EditConfirmDialog(
            title = SetlistEditCopy.LEAVE_TITLE,
            message = if (edit?.pending != null) SetlistEditCopy.UNKNOWN else null,
            confirm = SetlistEditCopy.LEAVE_CONFIRM,
            cancel = SetlistEditCopy.KEEP_EDITING,
            destructive = true,
            onConfirm = close,
            onDismiss = { confirmLeave = false },
        )
    }
}

/** What [SetlistEditContent] asks of its sheet. Rows are named by their identity: the list may change under a menu. */
class SetlistEditHandlers(
    val addSongs: () -> Unit = {},
    /** «Volver a cargar» / «Descartar y volver a cargar». */
    val reload: () -> Unit = {},
    /** «Guardar de nuevo» / «Intentar de nuevo»: the same body. */
    val resend: () -> Unit = {},
    /** «Revisar de nuevo». */
    val recheck: () -> Unit = {},
    /** A drag of the row [moving] over the row [target]. */
    val move: (moving: String, target: String) -> Unit = { _, _ -> },
    /** «Subir» (-1) / «Bajar» (1). */
    val step: (rowId: String, delta: Int) -> Unit = { _, _ -> },
    val remove: (rowId: String) -> Unit = {},
    val setKey: (rowId: String, key: String) -> Unit = { _, _ -> },
    /** The medley link under the row at this index. */
    val toggleMedley: (index: Int) -> Unit = {},
    val toggleLeader: (rowId: String, leaderId: String) -> Unit = { _, _ -> },
)

/**
 * The editor's body: the service, the notice, what blocks «Guardar», the songs (covers, keys, medleys, leaders, reorder
 * by a long press) and «Agregar canciones». A setlist the web must fix reads only its line.
 */
@Composable
fun SetlistEditContent(edit: SetlistEditState, covers: Map<String, String>, reloading: Boolean, handlers: SetlistEditHandlers) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        SetlistHead(edit)
        if (!edit.editable) {
            EditBanner(SetlistEditCopy.issue(edit.landed.issue), EditIcons.lock, BS.inkMuted)
            return@Column
        }
        edit.notice?.let { SetlistNotice(it, reloading, edit.saving, handlers) }
        edit.blocker?.let { EditBanner(it, LineIcons.warning, BS.warning) }
        SetlistSongs(edit, covers, handlers)
    }
}

/** The service: the date leaf, «SETLIST», the title, whether saving tells the team, a worship night's leaders. */
@Composable
private fun SetlistHead(edit: SetlistEditState) {
    val role = edit.landed.role
    val ink = BS.ink
    Row(
        Modifier
            .cardSurface(role.kind)
            .background(Brush.verticalGradient(listOf(ink.copy(alpha = 0.06f), Color.Transparent), endY = 360f))
            .semantics(mergeDescendants = true) {}
            .padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(role.date, role.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            EditHeadTitle(SetlistEditCopy.HEAD_EYEBROW, role.title)
            SetlistLabel(
                if (role.published) SetlistEditCopy.HEAD_PUBLISHED else SetlistEditCopy.HEAD_DRAFT,
                if (role.published) LineIcons.bell else AdminIcons.eyeOff,
            )
            if (role.worshipNight) SetlistLabel(SetlistEditCopy.HEAD_WORSHIP_NIGHT, LineIcons.mic)
        }
    }
}

@Composable
private fun SetlistLabel(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color = BS.inkDim, size: Int = 13, semibold: Boolean = false) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LineIcon(icon, (size - 1).dp, color, Modifier.padding(top = 2.dp))
        Text(text, style = bsBody(size, if (semibold) BodyWeight.Semibold else BodyWeight.Regular), color = color)
    }
}

/** The notice and the one or two things it lets the admin do next (core's `SetlistEditCopy.actions`). */
@Composable
private fun SetlistNotice(notice: SetlistEditState.Notice, reloading: Boolean, saving: Boolean, handlers: SetlistEditHandlers) {
    val line = SetlistEditCopy.line(notice)
    if (notice == SetlistEditState.Notice.Checking) return EditBusyBanner(line)
    val icon = when (notice) {
        SetlistEditState.Notice.NotYet -> LineIcons.clock
        SetlistEditState.Notice.UnknownUnread -> LineIcons.wifiOff
        SetlistEditState.Notice.Retry -> LineIcons.refresh
        is SetlistEditState.Notice.UnknownSong -> LineIcons.warning
        SetlistEditState.Notice.Forbidden, SetlistEditState.Notice.NotFound -> EditIcons.lock
        else -> LineIcons.refresh
    }
    val actions = SetlistEditCopy.actions(notice).map { action ->
        val label = if (action == SetlistEditCopy.Action.Reload && reloading) SetlistEditCopy.RELOADING else action.label
        label to when (action) {
            SetlistEditCopy.Action.Recheck -> handlers.recheck
            SetlistEditCopy.Action.Resend, SetlistEditCopy.Action.Retry -> handlers.resend
            SetlistEditCopy.Action.Discard, SetlistEditCopy.Action.Reload -> handlers.reload
        }
    }
    EditBanner(line, icon, BS.warning, actions, enabled = !reloading && !saving)
}

@Composable
private fun SetlistSongs(edit: SetlistEditState, covers: Map<String, String>, handlers: SetlistEditHandlers) {
    val enabled = edit.canEdit
    val rows = edit.rows
    val tags = rows.map { it.song.medleyTag }
    val marked = (edit.notice as? SetlistEditState.Notice.UnknownSong)?.row
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { SheetTitle(SetlistEditCopy.SONGS_TITLE, count = rows.size.takeIf { it > 0 }) }
            if (enabled && rows.size > 1) Text(SetlistEditCopy.REORDER_HINT, style = bsBody(12), color = BS.inkDim)
        }
        if (rows.isEmpty()) {
            Text(
                SetlistEditCopy.NO_SONGS,
                style = bsBody(15),
                color = BS.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
            )
        }
        ReorderColumn(
            ids = rows.map { it.id },
            enabled = enabled,
            move = handlers.move,
            actions = { id ->
                val index = rows.indexOfFirst { it.id == id }
                songActions(index, rows.size, SetlistEditCopy.MOVE_UP, SetlistEditCopy.MOVE_DOWN, SetlistEditCopy.REMOVE_SONG) { delta ->
                    if (delta == 0) handlers.remove(id) else handlers.step(id, delta)
                }
            },
            gap = { index -> MedleyLink(MedleyTags.linked(tags, index - 1), editable = enabled) { handlers.toggleMedley(index - 1) } },
        ) { index, id ->
            val row = rows[index]
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val warn = BS.warning
                ProposalSongRow(
                    index + 1,
                    row.song,
                    covers[row.song.songId],
                    approved = !enabled,
                    modifier = if (marked == index) Modifier.warningEdge(warn) else Modifier,
                ) { key -> handlers.setKey(id, key) }
                SetlistRowNotes(edit, row, enabled, handlers)
            }
        }
        if (enabled) AddSongsButton(handlers.addSongs, enabled = rows.size < ProposalLimits.SONGS_MAX)
    }
}

/** The warning edge on the row whose song left the catalogue. */
private fun Modifier.warningEdge(color: Color): Modifier = drawWithContent {
    drawContent()
    val stroke = 2.dp.toPx()
    drawRoundRect(
        color,
        topLeft = Offset(stroke / 2, stroke / 2),
        size = Size(size.width - stroke, size.height - stroke),
        cornerRadius = CornerRadius(PanelRadius.toPx()),
        style = Stroke(stroke),
    )
}

/** Under a row: a recent play, a key too long, and a worship night's leaders. */
@Composable
private fun SetlistRowNotes(edit: SetlistEditState, row: SetlistRow, enabled: Boolean, handlers: SetlistEditHandlers) {
    val recent = edit.landed.recentSongs[row.song.songId]
    if (recent == null && !row.keyTooLong && !edit.worshipNight) return
    Column(Modifier.padding(start = 12.dp, bottom = 2.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        recent?.let { SetlistLabel(SetlistEditCopy.played(it), EditIcons.history, size = 12) }
        if (row.keyTooLong) SetlistLabel(SetlistEditCopy.LONG_KEY, LineIcons.warning, BS.warning, size = 12, semibold = true)
        if (edit.worshipNight) SetlistLeaders(edit, row, enabled, handlers)
    }
}

/** «Dirige: Anel», a menu of the worship night's Lead (two at most), and a stale leader to clear. */
@Composable
private fun SetlistLeaders(edit: SetlistEditState, row: SetlistRow, enabled: Boolean, handlers: SetlistEditHandlers) {
    var open by remember { mutableStateOf(false) }
    val names = row.leads.map { it.name ?: SetlistEditCopy.UNNAMED_LEADER }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Box {
            Row(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = enabled, role = Role.Button) { open = true }
                    .semantics { contentDescription = if (names.isEmpty()) SetlistEditCopy.PICK_LEADER else SetlistEditCopy.leaders(names) }
                    .padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                LineIcon(LineIcons.mic, 11.dp, BS.inkMuted)
                Text(SetlistEditCopy.leaders(names), style = bsBody(12, BodyWeight.Semibold), color = BS.inkMuted)
                if (enabled) LineIcon(EditIcons.updown, 9.dp, BS.inkMuted)
            }
            if (enabled) {
                DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                    edit.landed.leadRoster.forEach { member ->
                        val chosen = row.leads.any { it.id == member.id }
                        val allowed = chosen || row.leads.size < 2
                        DropdownMenuItem(
                            text = { Text(member.name, style = bsBody(16), color = if (allowed) BS.ink else BS.inkDim) },
                            leadingIcon = if (chosen) ({ LineIcon(LineIcons.check, 14.dp, BS.accent) }) else null,
                            enabled = allowed,
                            onClick = {
                                open = false
                                handlers.toggleLeader(row.id, member.id)
                            },
                        )
                    }
                    row.leads.filter { !it.inLead }.forEach { stale ->
                        DropdownMenuItem(
                            text = { Text(SetlistEditCopy.removeLeader(stale.name), style = bsBody(16), color = BS.negative) },
                            leadingIcon = { LineIcon(EditIcons.minusCircle, 14.dp, BS.negative) },
                            onClick = {
                                open = false
                                handlers.toggleLeader(row.id, stale.id)
                            },
                        )
                    }
                }
            }
        }
        if (row.hasStaleLeader) SetlistLabel(SetlistEditCopy.STALE_LEADER, EditIcons.userX, BS.warning, size = 12, semibold = true)
    }
}
