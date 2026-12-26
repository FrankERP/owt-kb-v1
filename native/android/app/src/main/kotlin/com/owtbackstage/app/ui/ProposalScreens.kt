package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.owtbackstage.core.AppService
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.DraftSong
import com.owtbackstage.core.Library
import com.owtbackstage.core.LibrarySong
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.MedleyTags
import com.owtbackstage.core.ProposalComposer
import com.owtbackstage.core.ProposalCopy
import com.owtbackstage.core.ProposalDraftState
import com.owtbackstage.core.ProposalLimits
import com.owtbackstage.core.ProposalStatus
import com.owtbackstage.core.Transpose
import kotlin.math.abs

// «Proponer setlist» (the iPhone's ProposalViews.swift, ADR-0091 W1): a Lead builds the service's shared setlist
// proposal, the same one the web editor edits, with the same rules. Every answer of a save goes through core's
// ProposalDraftState (driven by ProposalComposer), which never throws the lead's work away.
//
// This file also holds the pieces «Editar setlist» shares with it: a song row with its key menu, the medley link
// between two rows, the long-press reorder and the song picker from the Biblioteca.
//
// How this screen runs work: as Conversation.kt says, the host (ProposalComposerPage) takes the core controller and an
// [AdminRunner], collects its StateFlow itself and hands every call to the runner (the edits too: the draft lives on
// the app's worker); the content composables take plain values only, so a test can draw them.

// MARK: The row on a service's page

/** «Proponer setlist», or «Editar propuesta» / «Ver propuesta» with the proposal's status. Presentational. */
@Composable
fun ProposeEntryRow(status: ProposalStatus?, onClick: () -> Unit) {
    AdminTintRow(
        icon = if (status == ProposalStatus.Approved) EditIcons.badgeCheck else LineIcons.list,
        tint = BS.accent,
        title = ProposalCopy.entryTitle(status),
        subtitle = ProposalCopy.entrySubtitle(status),
        onClick = onClick,
    )
}

/**
 * The way in, inside a service's full card (between the notes and the setlist, as on the iPhone), on a service the
 * caller leads ([AppService.mayPropose]); nothing for anyone else. [open] pushes [ProposalComposerPage] for it.
 */
@Composable
fun ProposeEntry(service: AppService, open: () -> Unit) {
    if (service.mayPropose) ProposeEntryRow(service.proposal, open)
}

// MARK: The composer page

/**
 * The editor page, pushed on the service: loads the proposal, keeps the lead's draft, saves it, and posts into its
 * conversation. [composer] is made once per page: `ProposalComposer(service.id, ProposalComposer.Calls.live(api, app))`.
 * [library] gives the picker its songs and the rows their covers (null draws notes). [leave] pops the page; with
 * unsaved work, the system back and the close ask first. As on the iPhone the page draws its own close (top right);
 * then it is drawn full screen (no top bar) and keeps clear of the status bar. Pushed under the app's top bar
 * instead, pass [showsClose] false and bump [leaveRequests] from that bar's back arrow:
 * each bump goes through the same question.
 */
@Composable
fun ProposalComposerPage(
    service: AppService,
    composer: ProposalComposer,
    library: LibraryStore?,
    runner: AdminRunner,
    leave: () -> Unit,
    showsClose: Boolean = true,
    leaveRequests: Int = 0,
) {
    val state by composer.state.collectAsState()
    val catalogue = library?.catalogue?.collectAsState()?.value ?: Catalogue.Idle
    val haptics = LocalHapticFeedback.current
    var picking by remember { mutableStateOf(false) }
    var confirmSend by remember { mutableStateOf(false) }
    var confirmReload by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf(false) }
    val draft = state.draft
    val dirty = draft?.isDirty == true

    LaunchedEffect(composer) {
        if (composer.state.value.phase == ProposalComposer.Phase.Loading) runner.act { composer.load() }
        // The covers come from the Biblioteca the phone already keeps.
        library?.let { runner.act { it.loadCatalogue() } }
    }
    AdminHapticOn(state.saves) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    // «Propuesta enviada» / «Borrador guardado» for a moment.
    LaunchedEffect(state.savedNote) {
        if (state.savedNote != null) {
            kotlinx.coroutines.delay(SAVED_NOTE_MILLIS)
            runner.act { composer.clearSavedNote() }
        }
    }
    // Unsaved work: back goes through the close and its question.
    BackHandler(enabled = dirty) { confirmLeave = true }
    val requestsAtOpen = remember(composer) { leaveRequests }
    val latestDirty by rememberUpdatedState(dirty)
    LaunchedEffect(leaveRequests) {
        if (leaveRequests > requestsAtOpen) {
            if (latestDirty) confirmLeave = true else leave()
        }
    }

    // Drawn full screen with its own close, it keeps clear of the status bar.
    Column(Modifier.fillMaxSize().background(BS.base).then(if (showsClose) Modifier.statusBarsPadding() else Modifier)) {
        if (showsClose) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp), horizontalArrangement = Arrangement.End) {
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { if (dirty) confirmLeave = true else leave() }
                    .semantics { contentDescription = ProposalCopy.CLOSE },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.size(36.dp).clip(CircleShape).background(BS.raised).border(1.dp, BS.ink.copy(alpha = 0.10f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { LineIcon(LineIcons.close, 14.dp, BS.ink) }
            }
        }
        when (val phase = state.phase) {
            ProposalComposer.Phase.Loading -> AdminSpinner(top = 80)
            ProposalComposer.Phase.Unavailable -> EditQuietLine(ProposalCopy.UNAVAILABLE)
            is ProposalComposer.Phase.Failed -> Column(Modifier.fillMaxWidth().padding(top = 40.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                EditQuietLine(phase.message)
                BrandButton(ProposalCopy.RETRY, { runner.act { composer.load() } }, Modifier.padding(horizontal = 40.dp))
            }
            ProposalComposer.Phase.Ready -> if (draft != null) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                    ReadingColumn {
                        Box(Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp)) {
                            ProposalComposerContent(
                                service = service,
                                state = state,
                                draft = draft,
                                covers = ProposalCopy.covers(catalogue),
                                threadOpen = state.threadOpen(),
                                handlers = ProposalHandlers(
                                    runner = runner,
                                    edit = { change -> runner.act { composer.edit(change) } },
                                    addSongs = { picking = true },
                                    reload = { if (draft.reloadDiscardsWork) confirmReload = true else runner.act { composer.reload() } },
                                    dismissNotice = { runner.act { composer.dismissNotice() } },
                                    post = { text -> composer.postMessage(text) },
                                    verify = { composer.verifyThread() },
                                ),
                            )
                        }
                    }
                }
                if (!draft.isApproved) {
                    ProposalActionBar(
                        draft = draft,
                        savedNote = state.savedNote,
                        canSend = state.canSend,
                        saveDraft = { runner.act { composer.save(ProposalStatus.Draft) } },
                        send = { confirmSend = true },
                    )
                }
            }
        }
    }

    if (picking) {
        SongPickerSheet(
            catalogue = catalogue,
            chosen = draft?.songs.orEmpty().map { it.songId }.toSet(),
            pick = { song -> runner.act { composer.add(song) } },
            retry = { library?.let { runner.act { it.loadCatalogue(force = true) } } },
            close = { picking = false },
        )
    }
    if (confirmSend) {
        EditConfirmDialog(
            title = ProposalCopy.SEND_TITLE,
            message = ProposalCopy.SEND_MESSAGE,
            confirm = ProposalCopy.SEND_CONFIRM,
            cancel = ProposalCopy.CANCEL,
            onConfirm = { runner.act { composer.save(ProposalStatus.Pending) } },
            onDismiss = { confirmSend = false },
        )
    }
    if (confirmReload) {
        EditConfirmDialog(
            title = ProposalCopy.RELOAD_TITLE,
            message = ProposalCopy.RELOAD_MESSAGE,
            confirm = ProposalCopy.RELOAD_CONFIRM,
            cancel = ProposalCopy.CANCEL,
            destructive = true,
            onConfirm = { runner.act { composer.reload() } },
            onDismiss = { confirmReload = false },
        )
    }
    if (confirmLeave) {
        EditConfirmDialog(
            title = ProposalCopy.LEAVE_TITLE,
            message = null,
            confirm = ProposalCopy.LEAVE_CONFIRM,
            cancel = ProposalCopy.KEEP_EDITING,
            destructive = true,
            onConfirm = leave,
            onDismiss = { confirmLeave = false },
        )
    }
}

/** How long «Propuesta enviada» / «Borrador guardado» stays over the bar. */
private const val SAVED_NOTE_MILLIS = 2_500L

@Composable
private fun EditQuietLine(text: String) {
    Text(text, style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(32.dp))
}

/** What [ProposalComposerContent] asks of its page. Every edit goes through [edit], on the runner's worker. */
class ProposalHandlers(
    val runner: AdminRunner,
    val edit: ((ProposalDraftState) -> Unit) -> Unit = {},
    val addSongs: () -> Unit = {},
    /** «Recargar»: the page asks first when this would throw away unsaved work. */
    val reload: () -> Unit = {},
    val dismissNotice: () -> Unit = {},
    val post: suspend (String) -> com.owtbackstage.core.ProposalMessageOutcome = { com.owtbackstage.core.ProposalMessageOutcome.NotSent },
    val verify: suspend () -> List<com.owtbackstage.core.ThreadMessage>? = { null },
)

/**
 * Everything between the close and the action bar: the service as a card, the notices, the pastor's message and the
 * admin's comments, the songs (covers, keys, medleys, reorder by a long press), the notes and the conversation.
 */
@Composable
fun ProposalComposerContent(
    service: AppService,
    state: ProposalComposer.State,
    draft: ProposalDraftState,
    covers: Map<String, String>,
    threadOpen: Boolean,
    handlers: ProposalHandlers,
) {
    val editor = state.editor ?: return
    val approved = draft.isApproved
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        ProposalHeadCard(service, draft, state.coLeads)
        draft.notice?.let { notice ->
            when (notice) {
                ProposalDraftState.Notice.ReloadNeeded -> EditBanner(
                    text = ProposalCopy.UPDATED,
                    icon = LineIcons.refresh,
                    tone = BS.warning,
                    actions = listOf((if (state.reloading) ProposalCopy.RELOADING else ProposalCopy.RELOAD) to handlers.reload),
                    enabled = !state.reloading && draft.canReload,
                )
                else -> EditBanner(
                    text = ProposalCopy.notice(notice),
                    icon = when (notice) {
                        ProposalDraftState.Notice.NotSaved -> LineIcons.wifiOff
                        ProposalDraftState.Notice.Forbidden -> EditIcons.lock
                        else -> LineIcons.warning
                    },
                    tone = BS.warning,
                    onDismiss = handlers.dismissNotice,
                )
            }
        }
        draft.limitProblem?.let { EditBanner(it, LineIcons.warning, BS.warning) }
        editor.serviceThread.pastorMessage?.let { NoteBox(ProposalCopy.PASTOR_TITLE, it, LineIcons.megaphone, pastor = true) }
        editor.proposal?.adminNotes?.let { NoteBox(ProposalCopy.ADMIN_TITLE, it, LineIcons.message, pastor = false) }

        // Songs
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { SheetTitle(ProposalCopy.SONGS_TITLE, count = draft.songs.size.takeIf { it > 0 }) }
                if (!approved && draft.songs.size > 1) Text(ProposalCopy.REORDER_HINT, style = bsBody(12), color = BS.inkDim)
            }
            if (draft.songs.isEmpty()) {
                EmptySongs(approved, handlers.addSongs)
            } else {
                val tags = draft.songs.map { it.medleyTag }
                ReorderColumn(
                    ids = draft.songs.map { it.id },
                    enabled = !approved,
                    move = { moving, target ->
                        handlers.edit { d ->
                            val from = d.songs.indexOfFirst { it.id == moving }
                            val to = d.songs.indexOfFirst { it.id == target }
                            if (moving != target && from >= 0 && to >= 0) d.move(listOf(from), if (to > from) to + 1 else to)
                        }
                    },
                    actions = { id ->
                        val index = draft.songs.indexOfFirst { it.id == id }
                        songActions(index, draft.songs.size, ProposalCopy.MOVE_UP, ProposalCopy.MOVE_DOWN, ProposalCopy.REMOVE_SONG) { delta ->
                            handlers.edit { d -> stepOrRemove(d.songs.map { it.id }, id, delta, { from, to -> d.move(listOf(from), to) }) { d.remove(listOf(it)) } }
                        }
                    },
                    gap = { index ->
                        MedleyLink(MedleyTags.linked(tags, index - 1), editable = !approved) { handlers.edit { it.toggleMedley(index - 1) } }
                    },
                ) { index, id ->
                    val song = draft.songs[index]
                    ProposalSongRow(index + 1, song, covers[song.songId], approved) { key ->
                        handlers.edit { d -> d.songs.indexOfFirst { it.id == id }.takeIf { it >= 0 }?.let { d.setPlayKey(key, it) } }
                    }
                }
                if (!approved) AddSongsButton(handlers.addSongs, enabled = draft.songs.size < ProposalLimits.SONGS_MAX)
            }
        }

        // Notes, typed here and handed to the draft as they change; a load or a reload starts them over.
        key(System.identityHashCode(editor)) {
            Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                SheetTitle(ProposalCopy.NOTES_TITLE)
                ProposalNoteField(ProposalCopy.TEAM_NOTES_TITLE, LineIcons.message, draft.teamNotes, ProposalCopy.TEAM_NOTES_PLACEHOLDER, disabled = approved) { text ->
                    handlers.edit { it.teamNotes = text }
                }
                if (state.showsPastorField) {
                    ProposalNoteField(ProposalCopy.PASTOR_TITLE, LineIcons.megaphone, draft.pastorMessage, ProposalCopy.PASTOR_PLACEHOLDER, disabled = approved) { text ->
                        handlers.edit { it.pastorMessage = text }
                    }
                }
                if (!draft.proposalExists && !approved) {
                    ProposalNoteField(ProposalCopy.LEAD_NOTES_TITLE, EditIcons.lock, draft.leadNotes, ProposalCopy.LEAD_NOTES_PLACEHOLDER, disabled = false) { text ->
                        handlers.edit { it.leadNotes = text }
                    }
                }
            }
        }

        // The web's composer: once the proposal exists, until the service day has passed.
        val composes = draft.proposalExists && threadOpen
        if (state.conversation.isNotEmpty() || composes) {
            Box(Modifier.cardSurface().padding(16.dp)) {
                ConversationThread(
                    messages = state.conversation,
                    canCompose = composes,
                    // A message waits while a save or a reload is in flight.
                    canPostNow = draft.canPostMessage && !state.reloading,
                    hint = ProposalCopy.CONVERSATION_HINT,
                    post = handlers.post,
                    verify = handlers.verify,
                    runner = handlers.runner,
                )
            }
        }
    }
}

/** The service as a card: the date leaf, «PROPUESTA DE SETLIST», the title and time, the status and who else edits it. */
@Composable
private fun ProposalHeadCard(service: AppService, draft: ProposalDraftState, coLeads: List<String>) {
    val ink = BS.ink
    Row(
        Modifier
            .cardSurface(service.kind)
            .background(Brush.verticalGradient(listOf(ink.copy(alpha = 0.06f), Color.Transparent), endY = 360f))
            .semantics(mergeDescendants = true) {}
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(service.date, service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EditHeadTitle(ProposalCopy.HEAD_EYEBROW, service.title)
            service.time?.let { ClockLine(it) }
            ProposalStatusChip(draft.status)
            if (coLeads.isNotEmpty()) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.users, 13.dp, BS.inkDim, Modifier.padding(top = 2.dp))
                    Text(ProposalCopy.coLeads(coLeads), style = bsBody(13), color = BS.inkDim)
                }
            }
            if (draft.isApproved) Text(ProposalCopy.APPROVED_READ_ONLY, style = bsBody(13), color = BS.inkDim)
        }
    }
}

@Composable
private fun EmptySongs(approved: Boolean, addSongs: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .dashedBorder(BS.ink.copy(alpha = 0.14f), PanelRadius)
            .padding(horizontal = 16.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.size(52.dp).clip(RoundedCornerShape(14.dp)).background(BS.accent.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
            LineIcon(LineIcons.list, 22.dp, BS.accent)
        }
        Text(if (approved) ProposalCopy.NO_SONGS_APPROVED else ProposalCopy.NO_SONGS_YET, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
        if (!approved) {
            Text(ProposalCopy.NO_SONGS_HINT, style = bsBody(14), color = BS.inkMuted, textAlign = TextAlign.Center)
            BrandButton(ProposalCopy.ADD_SONGS, addSongs, Modifier.padding(horizontal = 24.dp).padding(top = 4.dp))
        }
    }
}

/** A note the lead writes: an icon, a small-caps title, the field in a soft well, a count near the limit. */
@Composable
private fun ProposalNoteField(title: String, icon: androidx.compose.ui.graphics.vector.ImageVector, initial: String, placeholder: String, disabled: Boolean, change: (String) -> Unit) {
    // The field keeps what is typed (the draft follows on the worker), so the caret never jumps.
    var text by remember { mutableStateOf(initial) }
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LineIcon(icon, 12.dp, BS.inkDim)
            Text(title.uppercase(), style = bsLabel(11, 0.1f), color = BS.inkDim)
        }
        Box(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.ink.copy(alpha = 0.04f))
                .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
                .padding(12.dp),
        ) {
            if (text.isEmpty()) Text(placeholder, style = bsBody(16), color = BS.inkDim)
            BasicTextField(
                value = text,
                onValueChange = {
                    text = it
                    change(it)
                },
                enabled = !disabled,
                textStyle = bsBody(16).copy(color = BS.ink),
                cursorBrush = SolidColor(BS.accent),
                minLines = 2,
                maxLines = 8,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = title },
            )
        }
        if (text.length > ProposalLimits.NOTES_MAX - 200) {
            Text("${text.length} / ${ProposalLimits.NOTES_MAX}", style = bsBody(12), color = if (ProposalLimits.fits(text)) BS.inkDim else BS.warning)
        }
    }
}

/** The bar under the page: the saved note or «Cambios sin guardar», then «Guardar borrador» and «Enviar». */
@Composable
fun ProposalActionBar(draft: ProposalDraftState, savedNote: String?, canSend: Boolean, saveDraft: () -> Unit, send: () -> Unit) {
    val saving = draft.saving
    val enabled = draft.canSave
    Column(Modifier.fillMaxWidth().background(BS.base).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        Column(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (savedNote != null) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.check, 14.dp, BS.positive)
                    Text(savedNote, style = bsBody(14, BodyWeight.Semibold), color = BS.positive)
                }
            } else if (draft.isDirty) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(BS.warning))
                    Text(ProposalCopy.UNSAVED, style = bsBody(13), color = BS.inkDim)
                }
            }
            Row(Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    if (saving == ProposalStatus.Draft) ProposalCopy.SAVING else ProposalCopy.SAVE_DRAFT,
                    style = bsBody(16, BodyWeight.Semibold),
                    color = BS.accent,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 50.dp)
                        .clip(CircleShape)
                        .background(BS.accent.copy(alpha = 0.08f))
                        .border(1.dp, BS.accent.copy(alpha = 0.5f), CircleShape)
                        .clickable(enabled = enabled, role = Role.Button, onClick = saveDraft)
                        .padding(vertical = 14.dp),
                )
                Row(
                    Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 50.dp)
                        .clip(CircleShape)
                        .background(BS.accent.copy(alpha = if (canSend) 1f else 0.5f))
                        .clickable(enabled = canSend, role = Role.Button, onClick = send)
                        .padding(vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                ) {
                    LineIcon(AdminIcons.send, 15.dp, BS.base)
                    Text(if (saving == ProposalStatus.Pending) ProposalCopy.SENDING else ProposalCopy.SEND, style = bsBody(17, BodyWeight.Semibold), color = BS.base)
                }
            }
        }
    }
}

// MARK: Shared with «Editar setlist»: a song row, the medley link, the reorder, the picker

/** «Subir», «Bajar» and «Quitar…» for the row at [index] of [count]; [run] gets -1, 1, or 0 for a removal. */
internal fun songActions(index: Int, count: Int, up: String, down: String, remove: String, run: (Int) -> Unit): List<MessageAction> = buildList {
    if (index > 0) add(MessageAction(up, EditIcons.arrowUp) { run(-1) })
    if (index in 0 until count - 1) add(MessageAction(down, EditIcons.arrowDown) { run(1) })
    if (index >= 0) add(MessageAction(remove, LineIcons.trash, destructive = true) { run(0) })
}

/** A step of [delta] (or a removal for 0) of the row [id] in [ids], found by its identity when it runs. */
internal fun stepOrRemove(ids: List<String>, id: String, delta: Int, move: (from: Int, to: Int) -> Unit, remove: (Int) -> Unit) {
    val i = ids.indexOf(id)
    if (i < 0) return
    if (delta == 0) return remove(i)
    val to = i + delta
    if (to !in ids.indices) return
    move(i, if (delta > 0) to + 1 else to)
}

/**
 * One song of a draft: its cover with its place, the title, the author, the keys it was played in before, the key it
 * goes in (a menu, in the key's rose, unless [approved]) and a grip.
 */
@Composable
fun ProposalSongRow(number: Int, song: DraftSong, cover: String?, approved: Boolean, modifier: Modifier = Modifier, setKey: (String) -> Unit) {
    val shape = RoundedCornerShape(PanelRadius)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Cover(cover, 52.dp, number)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(song.title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            song.author?.let { Text(it, style = bsBody(13), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            if (song.previousKeys.isNotEmpty()) {
                Row(
                    Modifier.clearAndSetSemantics { contentDescription = "Tonos anteriores: ${song.previousKeys.joinToString(", ", transform = Transpose::spoken)}" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(ProposalCopy.BEFORE, style = bsBody(11), color = BS.inkDim)
                    song.previousKeys.take(4).forEach { key ->
                        Text(
                            Transpose.shown(key),
                            style = bsLabel(10, 0f),
                            color = BS.inkMuted,
                            modifier = Modifier.border(1.dp, BS.ink.copy(alpha = 0.14f), RoundedCornerShape(4.dp)).padding(horizontal = 5.dp, vertical = 1.dp),
                        )
                    }
                }
            }
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            SongKeyControl(song, approved, setKey)
            val original = song.key
            if (!original.isNullOrEmpty() && !Transpose.same(original, song.playKey)) Text(ProposalCopy.original(original), style = bsLabel(10, 0f), color = BS.inkDim)
        }
        if (!approved) LineIcon(EditIcons.grip, 15.dp, BS.inkDim, Modifier.width(22.dp))
    }
}

/** The key it goes in: a pill, and a menu of keys unless [approved] (the song's own spellings first when the list lacks them). */
@Composable
private fun SongKeyControl(song: DraftSong, approved: Boolean, setKey: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val tint = BS.key
    Box {
        Row(
            Modifier
                .defaultMinSize(minWidth = 44.dp)
                .clip(CircleShape)
                .background(tint.copy(alpha = 0.10f))
                .border(1.dp, tint.copy(alpha = 0.35f), CircleShape)
                .clickable(enabled = !approved, role = Role.Button) { open = true }
                .semantics { contentDescription = "${ProposalCopy.KEY}: ${Transpose.spoken(song.playKey)}" }
                .padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterHorizontally),
        ) {
            Text(Transpose.shown(song.playKey).ifEmpty { ProposalCopy.KEY }, style = bsLabel(14, 0f), color = tint)
            if (!approved) LineIcon(EditIcons.updown, 9.dp, tint)
        }
        if (!approved) {
            val own = listOf(song.playKey, song.key.orEmpty()).filter { it.isNotEmpty() && it !in ProposalCopy.keys }.distinct()
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                (own + ProposalCopy.keys).forEach { key ->
                    DropdownMenuItem(
                        text = { Text(if (key == song.key) "${Transpose.shown(key)} (original)" else Transpose.shown(key), style = bsBody(16), color = BS.ink) },
                        leadingIcon = if (key == song.playKey) ({ LineIcon(LineIcons.check, 14.dp, BS.accent) }) else null,
                        onClick = {
                            open = false
                            setKey(key)
                        },
                    )
                }
            }
        }
    }
}

/** The gap between two songs: a thread joins them when they are a medley, and the chip there links or unlinks them. */
@Composable
fun MedleyLink(linked: Boolean, editable: Boolean, toggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().height(30.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        // Under the covers' centre (row padding 12 + half a 52dp cover).
        Box(
            Modifier
                .padding(start = if (linked) 37.dp else 38.dp)
                .width(if (linked) 3.dp else 1.dp)
                .height(26.dp)
                .clip(CircleShape)
                .background(if (linked) BS.accent else BS.ink.copy(alpha = 0.10f)),
        )
        if (editable || linked) {
            val tint = if (linked) BS.accent else BS.inkDim
            Row(
                Modifier
                    .clip(CircleShape)
                    .background(if (linked) BS.accent.copy(alpha = 0.12f) else Color.Transparent)
                    .border(1.dp, if (linked) BS.accent.copy(alpha = 0.40f) else BS.ink.copy(alpha = 0.12f), CircleShape)
                    .clickable(enabled = editable, role = Role.Button, onClickLabel = if (linked) "Separa estas dos canciones" else "Las une en un medley", onClick = toggle)
                    .padding(horizontal = 9.dp, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                LineIcon(if (linked) LineIcons.link else LineIcons.plus, 10.dp, tint)
                Text((if (linked) ProposalCopy.MEDLEY else ProposalCopy.JOIN_MEDLEY).uppercase(), style = bsLabel(10, 0.08f), color = tint)
            }
        }
    }
}

/** «Agregar canciones» under the rows: a dashed accent box. */
@Composable
internal fun AddSongsButton(onClick: () -> Unit, enabled: Boolean = true) {
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.5f)
            .defaultMinSize(minHeight = 52.dp)
            .clip(RoundedCornerShape(PanelRadius))
            .background(BS.accent.copy(alpha = 0.05f))
            .dashedBorder(BS.accent.copy(alpha = 0.35f), PanelRadius)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        LineIcon(EditIcons.plusCircle, 18.dp, BS.accent)
        Text(ProposalCopy.ADD_SONGS, style = bsBody(16, BodyWeight.Semibold), color = BS.accent)
    }
}

/** The row being dragged in a [ReorderColumn], and where each row sits. Changed on the main thread only. */
@Stable
private class ReorderDrag {
    var id by mutableStateOf<String?>(null)
    var offset by mutableFloatStateOf(0f)
    var travelled = 0f
    /** The dragged row's top when the last move was asked for: no other move until the layout shows it. */
    var awaiting: Float? = null
    val tops = HashMap<String, Float>()
    val heights = HashMap<String, Int>()
}

/**
 * A list a long press reorders, as the iPhone's: the row lifts and follows the finger, and the row under it gives up its
 * place at once ([move] with the dragged row's id and the one it is over), so the order on screen is always the order
 * that will be saved. A long press without moving opens the row's menu ([actions]: «Subir», «Bajar», «Quitar…»),
 * which assistive technology reaches as custom actions. [gap] draws between two rows (it stays put); [item] draws one.
 */
@Composable
internal fun ReorderColumn(
    ids: List<String>,
    enabled: Boolean,
    move: (moving: String, target: String) -> Unit,
    actions: (id: String) -> List<MessageAction>,
    gap: @Composable (index: Int) -> Unit,
    item: @Composable (index: Int, id: String) -> Unit,
) {
    val drag = remember { ReorderDrag() }
    val haptics = LocalHapticFeedback.current
    val slop = with(LocalDensity.current) { 8.dp.toPx() }
    val latestIds by rememberUpdatedState(ids)
    val latestMove by rememberUpdatedState(move)
    Column(Modifier.fillMaxWidth()) {
        ids.forEachIndexed { index, id ->
            key(id) {
                if (index > 0) gap(index)
                var menu by remember { mutableStateOf(false) }
                val dragging = drag.id == id
                val offered = if (enabled) actions(id) else emptyList()
                Box(
                    Modifier
                        .onGloballyPositioned { coordinates ->
                            val top = coordinates.positionInParent().y
                            val before = drag.tops[id]
                            drag.tops[id] = top
                            drag.heights[id] = coordinates.size.height
                            // The dragged row moved in the list: keep it under the finger.
                            if (drag.id == id && before != null && top != before) {
                                drag.offset -= top - before
                                drag.awaiting = null
                            }
                        }
                        .zIndex(if (dragging) 1f else 0f)
                        .graphicsLayer {
                            translationY = if (dragging) drag.offset else 0f
                            if (dragging) {
                                scaleX = 1.02f
                                scaleY = 1.02f
                                shadowElevation = 12f
                            }
                        }
                        .then(
                            if (!enabled) {
                                Modifier
                            } else {
                                Modifier.pointerInput(id) {
                                    detectDragGesturesAfterLongPress(
                                        onDragStart = {
                                            drag.id = id
                                            drag.offset = 0f
                                            drag.travelled = 0f
                                            drag.awaiting = null
                                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                        },
                                        onDragEnd = {
                                            if (drag.travelled < slop) menu = true
                                            drag.id = null
                                            drag.offset = 0f
                                            drag.awaiting = null
                                        },
                                        onDragCancel = {
                                            drag.id = null
                                            drag.offset = 0f
                                            drag.awaiting = null
                                        },
                                    ) { change, amount ->
                                        change.consume()
                                        drag.offset += amount.y
                                        drag.travelled += abs(amount.y)
                                        if (drag.awaiting != null) return@detectDragGesturesAfterLongPress
                                        val list = latestIds
                                        val i = list.indexOf(id)
                                        val top = drag.tops[id] ?: return@detectDragGesturesAfterLongPress
                                        val centre = top + (drag.heights[id] ?: 0) / 2f + drag.offset
                                        val next = list.getOrNull(i + 1)
                                        val previous = list.getOrNull(i - 1)
                                        val target = when {
                                            next != null && centre > (drag.tops[next] ?: Float.MAX_VALUE) + (drag.heights[next] ?: 0) / 2f -> next
                                            previous != null && centre < (drag.tops[previous] ?: -Float.MAX_VALUE) + (drag.heights[previous] ?: 0) / 2f -> previous
                                            else -> null
                                        }
                                        if (target != null) {
                                            drag.awaiting = top
                                            latestMove(id, target)
                                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        }
                                    }
                                }
                            },
                        )
                        .semantics {
                            if (offered.isNotEmpty()) {
                                customActions = offered.map { action ->
                                    CustomAccessibilityAction(action.title) {
                                        action.run()
                                        true
                                    }
                                }
                            }
                        },
                ) {
                    Box(Modifier.alpha(if (dragging) 0.92f else 1f)) { item(index, id) }
                    if (offered.isNotEmpty()) {
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                            offered.forEach { action ->
                                val tint = if (action.destructive) BS.negative else BS.ink
                                DropdownMenuItem(
                                    text = { Text(action.title, style = bsBody(16), color = tint) },
                                    leadingIcon = { LineIcon(action.icon, 16.dp, tint) },
                                    onClick = {
                                        menu = false
                                        action.run()
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The Biblioteca in a sheet, to pick songs from: search, tap to add; a song already in the list reads «En lista». The
 * sheet stays open so a whole set can be picked in one go; «Listo» closes it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SongPickerSheet(catalogue: Catalogue, chosen: Set<String>, pick: (LibrarySong) -> Unit, retry: () -> Unit, close: () -> Unit) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = close, sheetState = sheetState, containerColor = BS.base) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding()) { SongPickerContent(catalogue, chosen, pick, retry, close) }
    }
}

/** The picker's body, apart from the sheet so a test can draw it. */
@Composable
fun SongPickerContent(catalogue: Catalogue, chosen: Set<String>, pick: (LibrarySong) -> Unit, retry: () -> Unit, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var added by remember { mutableStateOf(emptySet<String>()) }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(ProposalCopy.PICKER_TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
            AdminTextButton(ProposalCopy.PICKER_DONE, close)
        }
        when (catalogue) {
            Catalogue.Idle, Catalogue.Loading -> AdminSpinner(top = 48)
            Catalogue.NotInWorship -> EditQuietLine(ProposalCopy.PICKER_NOT_WORSHIP)
            is Catalogue.Failed -> Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(catalogue.message, style = bsBody(15), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                AdminTextButton(ProposalCopy.RETRY, retry, fill = true)
            }
            is Catalogue.Loaded -> Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 24.dp),
            ) {
                SearchLine(query, { query = it }, Modifier.padding(bottom = 8.dp), prompt = ProposalCopy.PICKER_SEARCH)
                Library.search(catalogue.songs, query).forEachIndexed { index, song ->
                    if (index > 0) Box(Modifier.padding(start = 56.dp).fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.06f)))
                    val inList = song.id in chosen || song.id in added
                    PickerRow(song, inList) {
                        if (!inList) {
                            added = added + song.id
                            pick(song)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PickerRow(song: LibrarySong, inList: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = !inList, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Cover(song.cover, 44.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(song.title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            song.byline?.let { Text(it, style = bsBody(13), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        when {
            inList -> Text(ProposalCopy.PICKER_IN_LIST, style = bsLabel(12, 0f), color = BS.positive)
            song.key != null -> Text(Transpose.shown(song.key.orEmpty()), style = bsLabel(13, 0f), color = BS.inkDim)
            else -> Spacer(Modifier.width(1.dp))
        }
    }
}

/** A spinner in a row, for a busy line in an edit sheet's bar. */
@Composable
internal fun SmallSpinner() {
    CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
}
