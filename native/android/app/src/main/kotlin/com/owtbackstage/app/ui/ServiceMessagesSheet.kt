package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.MessageOutbox
import com.owtbackstage.core.ProposalLimits
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ServiceMessageRules
import com.owtbackstage.core.ServiceMessages
import com.owtbackstage.core.ServiceMessagesController
import com.owtbackstage.core.ServiceMessagesCopy
import com.owtbackstage.core.ServiceMessagesState
import com.owtbackstage.core.ServiceWriteResult
import com.owtbackstage.core.TeamNotesTarget
import com.owtbackstage.core.ThreadMessage

// «Mensajes del servicio» (the iPhone's ServiceMessagesViews.swift, ADR-0091 A-W2): what an admin tells one service. The
// pastor's message, the note for the team and the conversation with the leads. The rules live in core's
// ServiceMessages.kt (one write at a time; a write answer replaces the service thread only; the sheet cannot be closed
// while a message's fate is unknown).
//
// How this screen runs work: as Conversation.kt says, the host composables (ServiceMessagesEntry, ServiceMessagesSheet)
// take the core controller and an [AdminRunner], collect its StateFlow themselves and hand every suspend call to the
// runner; [ServiceMessagesContent] takes plain values and a [ServiceMessagesHandlers], so a test can draw it.

/** The row on a service's page that opens the sheet. Presentational. */
@Composable
fun ServiceMessagesEntryRow(onClick: () -> Unit) {
    AdminTintRow(
        icon = AdminIcons.messages,
        tint = BS.accent,
        title = ServiceMessagesCopy.ENTRY_TITLE,
        subtitle = ServiceMessagesCopy.ENTRY_SUBTITLE,
        onClick = onClick,
    )
}

/**
 * «Mensajes del servicio» on a service's page (or a draft's): the row, and the sheet it opens. The sheet reads the door
 * when it opens and never before; [controllerFor] makes a new controller for each opening
 * (`ServiceMessagesController(roleId, ServiceMessagesController.Calls.live(api, app))`).
 */
@Composable
fun ServiceMessagesEntry(roleId: String, controllerFor: (String) -> ServiceMessagesController, runner: AdminRunner) {
    var open by rememberSaveable(roleId) { mutableStateOf(false) }
    ServiceMessagesEntryRow { open = true }
    if (open) {
        val controller = remember(roleId) { controllerFor(roleId) }
        ServiceMessagesSheet(controller, runner) { open = false }
    }
}

/** What [ServiceMessagesContent] asks of its sheet. Each write answers through its `done`, on the main thread. */
class ServiceMessagesHandlers(
    val runner: AdminRunner,
    val savePastor: (body: String, observed: String?, done: (ServiceWriteResult) -> Unit) -> Unit = { _, _, _ -> },
    val saveTeamNotes: (text: String, target: TeamNotesTarget, done: (ServiceWriteResult) -> Unit) -> Unit = { _, _, _ -> },
    val move: (text: String, target: TeamNotesTarget, done: (ServiceWriteResult) -> Unit) -> Unit = { _, _, _ -> },
    /** «Recargar»: an explicit read, which starts the two editors clean. */
    val reload: () -> Unit = {},
    val post: suspend (String) -> ProposalMessageOutcome = { ProposalMessageOutcome.NotSent },
    val verify: suspend () -> List<ThreadMessage>? = { null },
    /** «Editar» on one of the admin's own messages: the sheet opens its editor. */
    val edit: (ThreadMessage) -> Unit = {},
    /** «Eliminar»: the sheet asks first. */
    val delete: (ThreadMessage) -> Unit = {},
    val outboxChanged: (MessageOutbox) -> Unit = {},
    /** A part of the sheet («pastor», «equipo») holds text nobody saved, or no longer does: the sheet asks before closing. */
    val unsavedChanged: (part: String, holdsText: Boolean) -> Unit = { _, _ -> },
)

/**
 * The sheet: loads the door, runs every write one at a time, and cannot be swiped away (nor «Cerrar» tapped) while a
 * message's fate is unknown or a write is on its way. With text typed and not saved, a swipe, the scrim and back leave
 * it open and «Cerrar» asks «¿Descartar los cambios?» first. [close] closes it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ServiceMessagesSheet(controller: ServiceMessagesController, runner: AdminRunner, close: () -> Unit) {
    val state by controller.state.collectAsState()
    var unsettled by remember(controller) { mutableStateOf(false) }
    var editing by remember(controller) { mutableStateOf<ThreadMessage?>(null) }
    var deleting by remember(controller) { mutableStateOf<ThreadMessage?>(null) }
    /** The parts of the sheet holding text nobody saved. */
    var unsaved by remember(controller) { mutableStateOf(emptySet<String>()) }
    var confirmLeave by remember(controller) { mutableStateOf(false) }
    LaunchedEffect(controller) { if (controller.state.value.sheet == null) runner.act { controller.reload(explicit = false) } }

    // Only a sheet showing the conversation can hold a message: once it shows a refusal nothing is left to wait for.
    val locked = state.phase == ServiceMessagesController.Phase.Ready && (unsettled || state.sheet?.writing == true)
    val lockedNow by rememberUpdatedState(locked)
    val dirty = state.phase == ServiceMessagesController.Phase.Ready && unsaved.isNotEmpty()
    val dirtyNow by rememberUpdatedState(dirty)
    val handlers = remember(controller, runner) {
        ServiceMessagesHandlers(
            runner = runner,
            savePastor = { body, observed, done -> runner.perform({ controller.savePastor(body, observed) }, done) },
            saveTeamNotes = { text, target, done -> runner.perform({ controller.saveTeamNotes(text, target) }, done) },
            move = { text, target, done -> runner.perform({ controller.move(text, target) }, done) },
            reload = { runner.act { controller.reload(explicit = true) } },
            post = { text -> controller.post(text) },
            verify = { controller.verify() },
            edit = { editing = it },
            delete = { deleting = it },
            outboxChanged = { box ->
                unsettled = box.unsettled
                val busy = box.inFlight
                runner.act { controller.outboxChanged(busy) }
            },
            unsavedChanged = { part, holdsText -> unsaved = if (holdsText) unsaved + part else unsaved - part },
        )
    }

    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || (!lockedNow && !dirtyNow) },
    )
    BrandSheet(onDismissRequest = { if (!lockedNow && !dirtyNow) close() }, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    ServiceMessagesCopy.SHEET_TITLE,
                    style = bsBody(18, BodyWeight.Semibold),
                    color = BS.ink,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                AdminTextButton(ServiceMessagesCopy.CLOSE, { if (dirty) confirmLeave = true else close() }, enabled = !locked, strong = false)
            }
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
            ) {
                when (val phase = state.phase) {
                    ServiceMessagesController.Phase.Loading -> AdminSpinner(top = 48)
                    ServiceMessagesController.Phase.Missing -> QuietState(ServiceMessagesCopy.MISSING)
                    ServiceMessagesController.Phase.Forbidden -> QuietState(ServiceMessagesCopy.FORBIDDEN, QuietIcon.Closed)
                    is ServiceMessagesController.Phase.Failed ->
                        QuietState(phase.message.ifEmpty { ServiceMessagesCopy.LOAD_FAILED }, QuietIcon.Failed) { runner.act { controller.reload(explicit = true) } }
                    ServiceMessagesController.Phase.Ready -> state.sheet?.let { sheet ->
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (unsettled) {
                                AdminLine(ServiceMessagesCopy.WAIT_TO_CLOSE, AdminIcons.hourglass, BS.inkDim, size = 13, modifier = Modifier.padding(top = 8.dp))
                            }
                            ServiceMessagesContent(sheet, state.generation, state.threadNotice, handlers)
                        }
                    }
                }
            }
        }
    }

    editing?.let { message ->
        EditServiceMessageDialog(
            initial = message.body,
            save = { text, done -> runner.perform({ controller.edit(message.key, text) }, done) },
            close = { editing = null },
        )
    }
    if (confirmLeave) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmLeave = false })
    deleting?.let { message ->
        ChoicesDialog(
            ServiceMessagesCopy.DELETE_QUESTION,
            listOf(
                Choice(ServiceMessagesCopy.DELETE_YES, destructive = true) { runner.act { controller.delete(message) } },
                Choice(ServiceMessagesCopy.NO, cancel = true),
            ),
        ) { deleting = null }
    }
}

// MARK: The content

/**
 * What the sheet draws, given its state: the head, the two texts and the conversation. The two texts start clean on
 * each new [generation] (an explicit reload); the conversation never does (its outbox lives there).
 */
@Composable
fun ServiceMessagesContent(state: ServiceMessagesState, generation: Int, threadNotice: String?, handlers: ServiceMessagesHandlers) {
    val data = state.data
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        MessagesHead(data.service)
        Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            key(generation) {
                PastorMessageSection(
                    message = data.pastorMessage,
                    offered = data.proposal?.offeredPastorMessage,
                    published = data.service.published,
                    canWrite = state.canWrite,
                    handlers = handlers,
                )
                TeamNotesSection(
                    notes = data.teamNotes,
                    published = data.service.published,
                    hasPastorMessage = data.pastorMessage != null,
                    canWrite = state.canWrite,
                    handlers = handlers,
                )
            }
        }
        Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            threadNotice?.let { AdminLine(it, AdminIcons.alertCircle, BS.warning, size = 13) }
            ConversationThread(
                messages = state.conversation,
                canCompose = data.open,
                canPostNow = state.canPostNow,
                hint = ServiceMessagesCopy.conversationHint(data.service.published),
                post = handlers.post,
                verify = handlers.verify,
                runner = handlers.runner,
                words = MessageOutbox.Words.Service,
                title = ServiceMessagesCopy.CONVERSATION_TITLE,
                actions = { message ->
                    if (!state.canModify(message)) {
                        emptyList()
                    } else {
                        listOf(
                            MessageAction(ServiceMessagesCopy.EDIT, AdminIcons.pencil) { handlers.edit(message) },
                            MessageAction(ServiceMessagesCopy.DELETE, LineIcons.trash, destructive = true) { handlers.delete(message) },
                        )
                    }
                },
                outboxChanged = handlers.outboxChanged,
            )
            if (!data.open) {
                Text(ServiceMessagesCopy.CLOSED, style = bsBody(13), color = BS.inkDim)
            } else if (state.conversation.isNotEmpty()) {
                Text(ServiceMessagesCopy.LONG_PRESS_HINT, style = bsBody(12), color = BS.inkDim)
            }
        }
    }
}

@Composable
private fun MessagesHead(service: ServiceMessages.Service) {
    Row(
        Modifier.cardSurface(service.kind).semantics(mergeDescendants = true) {}.padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(service.date, service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("MENSAJES DEL SERVICIO", style = bsLabel(11, 0.22f), color = BS.sheetTitle)
            Text(service.title.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink)
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.mic, 14.dp, BS.inkMuted, Modifier.padding(top = 2.dp))
                Text(ServiceMessagesCopy.leads(service.leads), style = bsBody(14), color = BS.inkMuted)
            }
            if (!service.published) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(AdminIcons.eyeOff, 13.dp, BS.warning, Modifier.padding(top = 2.dp))
                    Text(ServiceMessagesCopy.DRAFT_BADGE, style = bsBody(13), color = BS.warning)
                }
            }
        }
    }
}

// MARK: Mensaje del pastor

/** The text being edited and the stamp of the message it STARTED from (never the stamp on screen at save time). */
private data class PastorDraft(val body: String, val observed: String?)

@Composable
private fun PastorMessageSection(
    message: ServiceMessages.PastorMessage?,
    offered: String?,
    published: Boolean,
    canWrite: Boolean,
    handlers: ServiceMessagesHandlers,
) {
    var draft by remember { mutableStateOf<PastorDraft?>(null) }
    var saving by remember { mutableStateOf(false) }
    var stale by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var confirmClear by remember { mutableStateOf(false) }
    var confirmAdopt by remember { mutableStateOf(false) }
    // Typed and not saved: the sheet asks before it closes (the iPhone's `reportUnsaved("pastor")`).
    val holdsText = draft?.let { it.body != (message?.body ?: "") } ?: false
    DisposableEffect(holdsText) {
        handlers.unsavedChanged("pastor", holdsText)
        onDispose { handlers.unsavedChanged("pastor", false) }
    }

    fun savePastorText(body: String, observed: String?) {
        if (saving) return
        saving = true
        problem = null
        handlers.savePastor(body, observed) { result ->
            saving = false
            when (result) {
                ServiceWriteResult.Saved -> draft = null
                ServiceWriteResult.Stale -> stale = true
                is ServiceWriteResult.Problem -> problem = result.why
            }
        }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(ServiceMessagesCopy.PASTOR_TITLE)
        val current = draft
        when {
            stale -> StaleBanner(ServiceMessageRules.PASTOR_STALE_COPY, handlers.reload)
            current != null -> {
                NoteEditor(ServiceMessagesCopy.PASTOR_PLACEHOLDER, current.body, { draft = current.copy(body = it) }, disabled = saving)
                if (!ProposalLimits.fits(current.body)) ProblemLine(ServiceMessagesCopy.tooLong)
                ActionsRow {
                    SectionAction(ServiceMessagesCopy.CANCEL, enabled = !saving) {
                        draft = null
                        problem = null
                    }
                    SectionAction(
                        ServiceMessagesCopy.SAVE,
                        strong = true,
                        busy = saving,
                        enabled = ServiceMessagesCopy.canSave(current.body, canWrite, saving),
                    ) { savePastorText(MessageOutbox.trimmed(current.body), current.observed) }
                }
                if (current.observed == null && published) Hint(ServiceMessagesCopy.NEW_PASTOR_HINT)
            }
            message != null -> {
                NoteBox(ServiceMessagesCopy.PASTOR_TITLE, message.body, LineIcons.megaphone, pastor = true)
                Text(ServiceMessagesCopy.byline(message), style = bsLabel(12, 0f), color = BS.inkDim)
                ActionsRow {
                    SectionAction(ServiceMessagesCopy.REMOVE, enabled = canWrite && !saving) { confirmClear = true }
                    SectionAction(ServiceMessagesCopy.EDIT, strong = true, enabled = canWrite && !saving) {
                        problem = null
                        draft = PastorDraft(message.body, message.stamp)
                    }
                }
                Hint(ServiceMessagesCopy.PASTOR_HINT)
            }
            else -> {
                Text(ServiceMessagesCopy.pastorEmpty(published), style = bsBody(14), color = BS.inkMuted)
                ActionsRow {
                    SectionAction(ServiceMessagesCopy.ADD, strong = true, enabled = canWrite && !saving) {
                        problem = null
                        draft = PastorDraft("", null)
                    }
                }
            }
        }
        // Hidden once it IS the pastor's message (the door's next read drops it too).
        if (offered != null && !stale && draft == null && ServiceMessageRules.folded(offered) != ServiceMessageRules.folded(message?.body)) {
            val shape = RoundedCornerShape(12.dp)
            Column(
                Modifier.fillMaxWidth().border(1.dp, BS.ink.copy(alpha = 0.10f), shape).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(ServiceMessagesCopy.OFFERED_TITLE, style = bsBody(13, BodyWeight.Semibold), color = BS.inkDim)
                Text(offered, style = bsBody(15), color = BS.inkMuted)
                ActionsRow {
                    SectionAction(
                        ServiceMessagesCopy.USE_AS_PASTOR,
                        strong = true,
                        busy = saving && message == null,
                        enabled = canWrite && !saving,
                    ) { if (message != null) confirmAdopt = true else savePastorText(offered, null) }
                }
            }
        }
        problem?.let { ProblemLine(it) }
    }
    if (confirmClear) {
        ChoicesDialog(
            ServiceMessagesCopy.CLEAR_PASTOR_QUESTION,
            listOf(
                Choice(ServiceMessagesCopy.CLEAR_YES, destructive = true) { savePastorText("", message?.stamp) },
                Choice(ServiceMessagesCopy.NO, cancel = true),
            ),
        ) { confirmClear = false }
    }
    if (confirmAdopt && offered != null) {
        ChoicesDialog(
            ServiceMessagesCopy.REPLACE_PASTOR_QUESTION,
            listOf(
                Choice(ServiceMessagesCopy.REPLACE_YES) { savePastorText(offered, message?.stamp) },
                Choice(ServiceMessagesCopy.NO, cancel = true),
            ),
        ) { confirmAdopt = false }
    }
}

// MARK: Mensaje para el equipo

/** The text being edited and the setlist revision it was started on. */
private data class TeamDraft(val text: String, val target: TeamNotesTarget)

@Composable
private fun TeamNotesSection(
    notes: ServiceMessages.TeamNotes,
    published: Boolean,
    hasPastorMessage: Boolean,
    canWrite: Boolean,
    handlers: ServiceMessagesHandlers,
) {
    var draft by remember { mutableStateOf<TeamDraft?>(null) }
    var saving by remember { mutableStateOf(false) }
    var stale by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var confirmMove by remember { mutableStateOf<TeamDraft?>(null) }
    // Typed and not saved: the sheet asks before it closes (the iPhone's `reportUnsaved("equipo")`).
    val stored = (notes as? ServiceMessages.TeamNotes.Target)?.text ?: ""
    val holdsText = draft?.let { it.text != stored } ?: false
    DisposableEffect(holdsText) {
        handlers.unsavedChanged("equipo", holdsText)
        onDispose { handlers.unsavedChanged("equipo", false) }
    }

    fun settle(result: ServiceWriteResult) {
        saving = false
        when (result) {
            ServiceWriteResult.Saved -> draft = null
            ServiceWriteResult.Stale -> stale = true
            is ServiceWriteResult.Problem -> problem = result.why
        }
    }

    fun save(text: String, target: TeamNotesTarget) {
        if (saving) return
        saving = true
        problem = null
        handlers.saveTeamNotes(text, target) { settle(it) }
    }

    fun move(text: String, target: TeamNotesTarget) {
        if (saving) return
        saving = true
        problem = null
        handlers.move(text, target) { settle(it) }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(ServiceMessagesCopy.TEAM_TITLE)
        when (notes) {
            ServiceMessages.TeamNotes.NoSetlist -> Text(ServiceMessageRules.NO_SETLIST_COPY, style = bsBody(14), color = BS.inkMuted)
            ServiceMessages.TeamNotes.Ambiguous -> Text(ServiceMessageRules.BLOCKED_COPY, style = bsBody(14), color = BS.inkMuted)
            is ServiceMessages.TeamNotes.Target -> {
                val text = notes.text
                val target = notes.observed
                val current = draft
                when {
                    stale -> StaleBanner(ServiceMessageRules.TEAM_STALE_COPY, handlers.reload)
                    current != null -> {
                        NoteEditor(ServiceMessagesCopy.TEAM_PLACEHOLDER, current.text, { draft = current.copy(text = it) }, disabled = saving)
                        if (!ProposalLimits.fits(current.text)) ProblemLine(ServiceMessagesCopy.tooLong)
                        ActionsRow {
                            SectionAction(ServiceMessagesCopy.CANCEL, enabled = !saving) {
                                draft = null
                                problem = null
                            }
                            SectionAction(
                                ServiceMessagesCopy.SAVE,
                                strong = true,
                                busy = saving,
                                enabled = canWrite && !saving && ProposalLimits.fits(current.text),
                            ) { save(MessageOutbox.trimmed(current.text), current.target) }
                        }
                        Hint(ServiceMessagesCopy.TEAM_EDIT_HINT)
                    }
                    else -> {
                        if (text.isEmpty()) {
                            Text("Este setlist no tiene mensaje para el equipo.", style = bsBody(14), color = BS.inkMuted)
                        } else {
                            NoteBox(ServiceMessagesCopy.TEAM_NOTES_BOX, text, LineIcons.message, pastor = false)
                        }
                        ActionsRow {
                            // Only into an EMPTY pastor's message: moving onto one would overwrite it.
                            if (text.isNotEmpty() && !hasPastorMessage) {
                                SectionAction(ServiceMessagesCopy.MOVE_TO_PASTOR, busy = saving, enabled = canWrite && !saving) {
                                    confirmMove = TeamDraft(text, target)
                                }
                            }
                            SectionAction(ServiceMessagesCopy.teamAction(text), strong = true, enabled = canWrite && !saving) {
                                problem = null
                                draft = TeamDraft(text, target)
                            }
                        }
                        Hint(ServiceMessagesCopy.TEAM_HINT)
                    }
                }
                problem?.let { ProblemLine(it) }
            }
        }
    }
    confirmMove?.let { pending ->
        ChoicesDialog(
            ServiceMessagesCopy.moveQuestion(published),
            listOf(
                Choice(ServiceMessagesCopy.MOVE_YES) { move(pending.text, pending.target) },
                Choice(ServiceMessagesCopy.NO, cancel = true),
            ),
        ) { confirmMove = null }
    }
}

// MARK: Pieces

/** The multi-line field the two texts are edited in. */
@Composable
private fun NoteEditor(placeholder: String, text: String, onText: (String) -> Unit, disabled: Boolean, minLines: Int = 4, maxLines: Int = 10) {
    val shape = RoundedCornerShape(14.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(BS.ink.copy(alpha = 0.05f))
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .padding(12.dp),
    ) {
        if (text.isEmpty()) Text(placeholder, style = bsBody(16), color = BS.inkDim)
        BasicTextField(
            value = text,
            onValueChange = onText,
            enabled = !disabled,
            textStyle = bsBody(16).copy(color = BS.ink),
            cursorBrush = SolidColor(BS.accent),
            minLines = minLines,
            maxLines = maxLines,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = placeholder },
        )
    }
}

/** The section's buttons, on the right. */
@Composable
private fun ActionsRow(content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.End)) {
        content()
    }
}

/** A section's text button: «Guardando…» with a small spinner while its write runs. */
@Composable
private fun SectionAction(title: String, strong: Boolean = false, busy: Boolean = false, enabled: Boolean = true, run: () -> Unit) {
    Row(
        Modifier
            .enabledLook(enabled || busy)
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = run)
            .defaultMinSize(minHeight = 44.dp)
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val tint = if (strong) BS.accent else BS.inkMuted
        if (busy) CircularProgressIndicator(Modifier.size(12.dp), color = tint, strokeWidth = 1.5.dp)
        Text(if (busy) ServiceMessagesCopy.SAVING else title, style = bsBody(14, if (strong) BodyWeight.Semibold else BodyWeight.Regular), color = tint)
    }
}

@Composable
private fun StaleBanner(text: String, reload: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(BS.warning.copy(alpha = 0.10f))
            .border(1.dp, BS.warning.copy(alpha = 0.35f), shape)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(text, style = bsBody(14), color = BS.ink)
        AdminTextButton(ServiceMessagesCopy.RELOAD, reload, size = 14)
    }
}

@Composable
private fun ProblemLine(text: String) {
    AdminLine(text, AdminIcons.alertCircle, BS.warning, size = 13)
}

@Composable
private fun Hint(text: String) {
    Text(text, style = bsBody(12), color = BS.inkDim)
}

// MARK: Editing one message

/**
 * «Editar» on one of the admin's own messages: the text and «Guardar». A resend notifies nobody, so a failed save
 * simply stays open to be tried again. [save] answers through its `done`. A changed text asks «¿Descartar los
 * cambios?» before «Cancelar», the scrim or back throw it away.
 */
@Composable
fun EditServiceMessageDialog(initial: String, save: (String, (ServiceWriteResult) -> Unit) -> Unit, close: () -> Unit) {
    var text by remember { mutableStateOf(initial) }
    var saving by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var confirmLeave by remember { mutableStateOf(false) }
    val leave: () -> Unit = { if (!saving) { if (text != initial) confirmLeave = true else close() } }
    val trimmed = MessageOutbox.trimmed(text)
    val canSave = !saving && trimmed.isNotEmpty() && ProposalLimits.fits(text) && trimmed != MessageOutbox.trimmed(initial)
    val fits = ProposalLimits.fits(text)
    AlertDialog(
        onDismissRequest = leave,
        containerColor = BS.raised,
        title = { Text(ServiceMessagesCopy.EDIT_SHEET_TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                NoteEditor(ServiceMessagesCopy.EDIT_PLACEHOLDER, text, { text = it }, disabled = saving, minLines = 3)
                Text(if (fits) ServiceMessagesCopy.EDIT_HINT else ServiceMessagesCopy.tooLong, style = bsBody(12), color = if (fits) BS.inkDim else BS.warning)
                problem?.let { ProblemLine(it) }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    saving = true
                    problem = null
                    save(text) { result ->
                        saving = false
                        when (result) {
                            ServiceWriteResult.Saved -> close()
                            ServiceWriteResult.Stale -> problem = ServiceMessageRules.FAILED_COPY
                            is ServiceWriteResult.Problem -> problem = result.why
                        }
                    }
                },
                enabled = canSave,
            ) {
                if (saving) {
                    CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp)
                } else {
                    Text(ServiceMessagesCopy.SAVE, style = bsBody(16, BodyWeight.Semibold), color = BS.accent, modifier = Modifier.enabledLook(canSave))
                }
            }
        },
        dismissButton = {
            TextButton(onClick = leave, enabled = !saving) { Text(ServiceMessagesCopy.CANCEL, style = bsBody(16), color = BS.inkMuted) }
        },
    )
    if (confirmLeave) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmLeave = false })
}
