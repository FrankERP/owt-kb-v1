package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.DraftService
import com.owtbackstage.core.DraftServicesCopy
import com.owtbackstage.core.DraftServicesStore
import com.owtbackstage.core.Publication
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.PublicationCopy
import com.owtbackstage.core.PublicationRules
import com.owtbackstage.core.PublicationState
import com.owtbackstage.core.PublicationWrite
import com.owtbackstage.core.PublishedResult

// «Servicios sin publicar» and «Publicar / despublicar» (the iPhone's DraftServicesViews.swift and PublicationViews.swift,
// ADR-0091 A-W3): the drafts list, a draft's page with the card that publishes it, the confirmation, and «Despublicar»
// under a published service. The rules live in core's Publication.kt and ServiceMessages.kt: every confirmation shows
// only what its own read returned, a write is never resent by itself, and a lost answer is settled by one read.
//
// How these screens run work: as Conversation.kt says, every host composable (DraftServicesScreen, DraftServicePage,
// UnpublishRow) takes the core object it drives and an [AdminRunner], collects its StateFlow itself and hands every
// suspend call to the runner; the content composables take plain values only.

// MARK: The entry on the Admin tab

/** «Servicios sin publicar» on the Admin tab: how many drafts wait ([load] null while the first read is on its way). */
@Composable
fun DraftServicesEntry(load: AdminRead<List<DraftService>>?, open: () -> Unit) {
    AdminTintRow(
        icon = AdminIcons.eyeOff,
        tint = BS.warning,
        title = DraftServicesCopy.ENTRY_TITLE,
        subtitle = DraftServicesCopy.entrySubtitle(load),
        onClick = open,
    )
}

// MARK: The list

/**
 * «Sin publicar», pushed from the Admin tab: the drafts from today to +95 days; [open] pushes a draft's page. Read on
 * each visit when the first read failed or a publish or unpublish happened since; a pull reads it again.
 */
@Composable
fun DraftServicesScreen(store: DraftServicesStore, runner: AdminRunner, openRoles: (() -> Unit)? = null, open: (DraftService) -> Unit) {
    val state by store.state.collectAsState()
    LaunchedEffect(store, state.publicationChanges) { runner.act { store.loadIfNeeded() } }
    AdminPullToRefresh({ done ->
        runner.perform({
            store.clearBanner()
            store.load()
        }) { done() }
    }) {
        ReadingColumn(max = 1000.dp) {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                DraftServicesList(state.load, open, retry = { runner.act { store.load() } }, openRoles = openRoles)
            }
        }
    }
}

/** The list's content, apart from the store so a test can draw it. */
@Composable
fun DraftServicesList(load: AdminRead<List<DraftService>>?, open: (DraftService) -> Unit, retry: () -> Unit, openRoles: (() -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        AdminTitleBlock(DraftServicesCopy.EYEBROW, DraftServicesCopy.TITLE, DraftServicesCopy.LEDE)
        when (load) {
            null -> AdminSpinner()
            AdminRead.Forbidden -> QuietState(DraftServicesCopy.FORBIDDEN, QuietIcon.Closed)
            AdminRead.Missing -> QuietState(DraftServicesCopy.LOAD_FAILED, QuietIcon.Failed, run = retry)
            is AdminRead.Failed -> QuietState(load.message.ifEmpty { DraftServicesCopy.LOAD_FAILED }, QuietIcon.Failed, run = retry)
            is AdminRead.Loaded -> if (load.value.isEmpty()) {
                QuietState(DraftServicesCopy.ALL_PUBLISHED, LineIcons.calendar)
            } else {
                openRoles?.let { MonthRolesEntry(it) }
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    load.value.forEach { service -> DraftServiceRow(service) { open(service) } }
                }
            }
        }
    }
}

/** One draft: the date leaf, the title, the time and every voice, so the list is read without opening each service. */
@Composable
fun DraftServiceRow(service: DraftService, onClick: () -> Unit) {
    Row(
        Modifier
            .clickable(role = Role.Button, onClickLabel = DraftServicesCopy.ROW_ACTION, onClick = onClick)
            .cardSurface(service.kind)
            .semantics(mergeDescendants = true) {}
            .padding(start = 16.dp, end = 14.dp, top = 14.dp, bottom = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(service.date, service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(service.title.uppercase(), style = bsDisplay(18, tracking = 0.02.em), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            service.time?.let { SmallLabel(it, LineIcons.clock, BS.inkDim) }
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                DraftServicesCopy.rowVoices(service).forEachIndexed { at, (seat, names) ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(seat, style = bsLabel(12, 0.04f), color = BS.inkDim, modifier = Modifier.alignByBaseline())
                        Text(
                            names,
                            style = bsBody(14, if (at == 0) BodyWeight.Semibold else BodyWeight.Regular),
                            color = if (at == 0) BS.ink else BS.inkMuted,
                            modifier = Modifier.weight(1f).alignByBaseline(),
                        )
                    }
                }
            }
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim, Modifier.padding(top = 6.dp))
    }
}

@Composable
private fun SmallLabel(text: String, icon: ImageVector, tint: androidx.compose.ui.graphics.Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        LineIcon(icon, 12.dp, tint)
        Text(text, style = bsLabel(12, 0.04f), color = tint)
    }
}

// MARK: The draft's page

/**
 * A draft service, pushed from «Sin publicar»: its header and team from the publication read, the card that publishes
 * it, and [messages] under them (the caller passes `{ ServiceMessagesEntry(row.id, …) }`; it stays when the read
 * fails). [controller] is made once per page: `PublicationController(row.id, calls, PublicationController.Mode.DraftPage)`.
 * Back is held while a write is on its way; when a publish lands its sheet says what was published, and closing it
 * runs [leave], which pops the page.
 */
@Composable
fun DraftServicePage(
    row: DraftService,
    controller: PublicationController,
    runner: AdminRunner,
    leave: () -> Unit,
    messages: (@Composable () -> Unit)? = null,
) {
    val state by controller.state.collectAsState()
    val publication = state.publication
    LaunchedEffect(controller) { runner.act { controller.read() } }
    LaunchedEffect(state.left) { if (state.left != null && state.result == null) leave() }
    // One write at a time, and the page stays while it is on its way.
    BackHandler(enabled = publication.busy) {}

    AdminPullToRefresh({ done -> runner.perform({ controller.refresh() }) { done() } }) {
        ReadingColumn {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                state.banner?.let { Banner(it) }
                val shown = publication.shown
                when {
                    state.gone -> QuietState(PublicationRules.MISSING_COPY)
                    shown != null -> DraftServiceContent(
                        read = shown,
                        phase = publication.phase,
                        notice = publication.notice,
                        open = { write -> runner.act { controller.openConfirmation(write) } },
                        recheck = { runner.act { controller.check(again = true) } },
                        // A landed write leaves the page: nothing on it can start another.
                        enabled = state.left == null,
                    )
                    else -> when (val problem = state.problem) {
                        null -> AdminSpinner(top = 60)
                        AdminRead.Missing -> QuietState(PublicationRules.MISSING_COPY)
                        AdminRead.Forbidden -> QuietState(PublicationRules.FORBIDDEN_COPY, QuietIcon.Closed)
                        is AdminRead.Failed -> QuietState(problem.message.ifEmpty { PublicationRules.READ_FAILED_COPY }, QuietIcon.Failed) { runner.act { controller.read() } }
                        is AdminRead.Loaded -> Unit
                    }
                }
                if (!state.gone) messages?.invoke()
            }
        }
    }
    PublicationConfirmSheet(publication, controller, runner, state.result, leave)
}

/** The draft page's content, apart from the controller so a test can draw it: header, card, team. */
@Composable
fun DraftServiceContent(
    read: Publication,
    phase: PublicationState.Phase,
    notice: String?,
    open: (PublicationWrite) -> Unit,
    recheck: () -> Unit,
    enabled: Boolean = true,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        PublicationHeader(read)
        PublicationCard(read, phase, notice, open, recheck, enabled)
        PublicationTeam(read.team, read.setlist)
    }
}

/** The service as the read names it: the date leaf, the title, the date and time, who leads. */
@Composable
fun PublicationHeader(read: Publication) {
    val service = read.service
    Row(
        Modifier.cardSurface(service.kind).semantics(mergeDescendants = true) {}.padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (service.date.isNotEmpty()) DateLeaf(service.date, service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(service.title.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            PublicationCopy.dateLine(service)?.let { Text(it, style = bsBody(14), color = BS.inkMuted) }
            Text(PublicationCopy.leads(service.leads), style = bsBody(14), color = BS.inkMuted)
        }
    }
}

/** The card that says what can happen now: publish, publish anyway, why not, or already done. */
@Composable
fun PublicationCard(
    read: Publication,
    phase: PublicationState.Phase,
    notice: String?,
    open: (PublicationWrite) -> Unit,
    recheck: () -> Unit,
    enabled: Boolean = true,
) {
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(PublicationCopy.CARD_TITLE, style = bsLabel(11, 0.22f), color = BS.sheetTitle, modifier = Modifier.semantics { heading() })
        when (phase) {
            is PublicationState.Phase.Writing, is PublicationState.Phase.Checking -> PublicationBusyLine(PublicationCopy.busyLabel(phase))
            is PublicationState.Phase.Unknown -> {
                AdminLine(PublicationRules.UNKNOWN_COPY, AdminIcons.help, BS.warning)
                BrandButton(PublicationCopy.RECHECK, recheck, enabled = enabled)
            }
            PublicationState.Phase.Idle -> {
                notice?.let { AdminLine(it, AdminIcons.info, BS.warning) }
                when (val action = PublicationRules.action(read)) {
                    PublicationRules.Action.Publish -> {
                        AdminLine(PublicationCopy.READY, LineIcons.check, BS.positive)
                        BrandButton(PublicationCopy.PUBLISH, { open(PublicationWrite.Publish) }, enabled = enabled)
                    }
                    is PublicationRules.Action.Override -> {
                        BulletList(PublicationCopy.PENDING, action.pending)
                        BrandButton(PublicationCopy.OVERRIDE, { open(PublicationWrite.Override) }, enabled = enabled)
                    }
                    is PublicationRules.Action.Blocked -> {
                        BulletList(PublicationCopy.CANNOT, action.reasons)
                        Text(PublicationRules.FIX_ON_WEB_LINE, style = bsBody(14), color = BS.inkDim)
                    }
                    PublicationRules.Action.AlreadyPublished -> AdminLine(PublicationCopy.ALREADY_PUBLISHED, LineIcons.check, BS.positive)
                }
            }
        }
    }
}

@Composable
private fun PublicationBusyLine(text: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CircularProgressIndicator(Modifier.size(18.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        Text(text, style = bsBody(15), color = BS.inkMuted)
    }
}

@Composable
private fun BulletList(title: String, items: List<String>) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
        items.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.padding(top = 7.dp).size(6.dp).clip(CircleShape).background(BS.warning))
                Text(item, style = bsBody(15), color = BS.inkMuted)
            }
        }
    }
}

/** The team by seat, names only, and the setlist's state in one line. */
@Composable
fun PublicationTeam(team: List<Publication.Seat>, setlist: String) {
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(PublicationCopy.TEAM_TITLE, style = bsLabel(11, 0.22f), color = BS.sheetTitle, modifier = Modifier.semantics { heading() })
        if (team.isEmpty()) {
            Text(PublicationCopy.NOBODY, style = bsBody(15), color = BS.inkMuted)
        } else {
            team.forEach { seat ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(seat.seat, style = bsBody(14, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.width(92.dp).padding(top = 1.dp))
                    Text(com.owtbackstage.core.joinNames(seat.names), style = bsBody(15), color = BS.ink)
                }
            }
        }
        Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LineIcon(LineIcons.list, 14.dp, BS.inkMuted)
            Text(PublicationCopy.setlistLabel(setlist), style = bsBody(14), color = BS.inkMuted)
        }
    }
}

// MARK: The confirmation

/**
 * The open confirmation in a bottom sheet over its page or row, drawn from the read it was opened from. It cannot be
 * swiped away while the write is on its way or being checked. Once a publish lands the same sheet shows [result], and
 * closing it runs [done].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PublicationConfirmSheet(
    publication: PublicationState,
    controller: PublicationController,
    runner: AdminRunner,
    result: PublishedResult? = null,
    done: () -> Unit = {},
) {
    val open = publication.confirming
    if (open != null || result != null) {
        val busyNow by rememberUpdatedState(publication.busy)
        val sheetState = rememberModalBottomSheetState(
            skipPartiallyExpanded = true,
            confirmValueChange = { it != SheetValue.Hidden || !busyNow },
        )
        BrandSheet(
            onDismissRequest = { if (result != null) done() else if (!busyNow) runner.act { controller.cancelConfirmation() } },
            sheetState = sheetState,
        ) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
                if (result != null) {
                    Box(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) { PublishedContent(result, done) }
                } else if (open != null) {
                    PublicationConfirmContent(
                        confirmation = open,
                        phase = publication.phase,
                        notice = publication.notice,
                        confirm = { runner.act { controller.run() } },
                        cancel = { runner.act { controller.cancelConfirmation() } },
                        recheck = { runner.act { controller.check(again = true) } },
                    )
                }
            }
        }
    }
}

/**
 * How publishing ends in the three ministries: the check, what was published, how many are told, then «Listo».
 * Shown only once the server has said yes, with the success tap.
 */
@Composable
fun PublishedContent(result: PublishedResult, done: () -> Unit) {
    val haptics = rememberHaptics()
    val arrived = remember { Animatable(0f) }
    LaunchedEffect(result) {
        haptics(Haptic.Done)
        arrived.animateTo(1f, Motion.enter())
    }
    Column(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Box(
            Modifier
                .graphicsLayer {
                    alpha = arrived.value
                    scaleX = 0.8f + 0.2f * arrived.value
                    scaleY = 0.8f + 0.2f * arrived.value
                }
                .size(56.dp)
                .clip(CircleShape)
                .background(BS.positive.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) { LineIcon(LineIcons.check, 26.dp, BS.positive) }
        Column(
            Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(result.title, style = bsDisplay(28), color = BS.ink, textAlign = TextAlign.Center)
            result.what?.let { Text(it, style = bsBody(17), color = BS.ink, textAlign = TextAlign.Center) }
            result.toldLine?.let { line ->
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.bell, 16.dp, BS.ink)
                    Text(line, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, textAlign = TextAlign.Center)
                }
            }
            result.toldNote?.let { Text(it, style = bsBody(13), color = BS.inkDim, textAlign = TextAlign.Center) }
        }
        BrandButton(PublicationCopy.DONE, done)
    }
}

/** [PublishedContent] in its own sheet, where publishing is one press with no sheet of its own (Kids). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PublishedSheet(result: PublishedResult, done: () -> Unit) {
    BrandSheet(onDismissRequest = done, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) { PublishedContent(result, done) }
    }
}

/** What the admin agrees to: everything it names comes from the read it was opened from. */
@Composable
fun PublicationConfirmContent(
    confirmation: PublicationState.Confirmation,
    phase: PublicationState.Phase,
    notice: String?,
    confirm: () -> Unit,
    cancel: () -> Unit,
    recheck: () -> Unit,
) {
    val read = confirmation.read
    val write = confirmation.write
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(PublicationCopy.question(write), style = bsDisplay(26), color = BS.ink, modifier = Modifier.padding(top = 8.dp).semantics { heading() })
        PublicationHeader(read)
        if (write == PublicationWrite.Unpublish) {
            Text(PublicationRules.UNPUBLISH_LINE, style = bsBody(15), color = BS.inkMuted)
        } else {
            if (read.team.isNotEmpty()) PublicationTeam(read.team, read.setlist)
            if (write == PublicationWrite.Override) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(PublicationCopy.PENDING, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                    read.workflow.forEach { AdminLine(it.label, AdminIcons.alertCircle, BS.warning) }
                }
            }
            Text(PublicationRules.notifyLine(read.assignees), style = bsBody(15), color = BS.inkMuted)
            Text(PublicationRules.SETLIST_LINE, style = bsBody(15), color = BS.inkMuted)
        }
        Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when (phase) {
                PublicationState.Phase.Idle, is PublicationState.Phase.Writing, is PublicationState.Phase.Checking -> {
                    val busy = phase != PublicationState.Phase.Idle
                    val words = if (busy) PublicationCopy.busyLabel(phase) else PublicationCopy.actionLabel(write)
                    if (write == PublicationWrite.Unpublish) UnpublishButton(words, busy, confirm)
                    else BrandButton(words, confirm, busy = busy, busyText = words)
                    // Its place stays while the write runs, so the button does not move under the finger.
                    AdminTextButton(PublicationCopy.CANCEL, cancel, fill = true, enabled = !busy)
                }
                is PublicationState.Phase.Unknown -> {
                    AdminLine(notice ?: PublicationRules.UNKNOWN_COPY, AdminIcons.help, BS.warning)
                    BrandButton(PublicationCopy.RECHECK, recheck)
                    AdminTextButton(PublicationCopy.CLOSE, cancel, fill = true)
                }
            }
        }
    }
}

/** «Despublicar»: [BrandButton] in the warning's colour. */
@Composable
private fun UnpublishButton(text: String, busy: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 50.dp)
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.warning)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = BS.base, strokeWidth = 2.dp)
        Text(text, style = bsBody(17, BodyWeight.Semibold), color = BS.base, textAlign = TextAlign.Center)
    }
}

// MARK: «Despublicar» on a published service's page

/**
 * For an admin, under a published service: the tap reads the door first («Revisando…»), then confirms from that read.
 * [controller] is made once per service: `PublicationController(service.id, calls, PublicationController.Mode.UnpublishRow)`.
 * When the unpublish lands, [leave] runs (a service's page goes back; Inicio passes nothing).
 */
@Composable
fun UnpublishRow(controller: PublicationController, runner: AdminRunner, leave: () -> Unit = {}) {
    val state by controller.state.collectAsState()
    LaunchedEffect(state.left) { if (state.left != null) leave() }
    UnpublishRowContent(state) { runner.act { controller.tapUnpublish() } }
    PublicationConfirmSheet(state.publication, controller, runner)
}

/** The row itself, apart from the controller so a test can draw it. */
@Composable
fun UnpublishRowContent(state: PublicationController.State, tap: () -> Unit) {
    val busy = state.reading || state.publication.busy
    val quiet = state.line == null && state.publication.notice == null
    AdminTintRow(
        icon = AdminIcons.eyeOff,
        tint = BS.warning,
        title = PublicationCopy.UNPUBLISH,
        subtitle = state.rowSubtitle,
        subtitleColor = if (quiet) BS.inkDim else BS.warning,
        onClick = tap,
        enabled = !busy && state.left == null,
        trailing = if (busy) ({ CircularProgressIndicator(Modifier.size(18.dp), color = BS.inkMuted, strokeWidth = 2.dp) }) else null,
    )
}
