package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.owtbackstage.core.BandCopyController
import com.owtbackstage.core.BandCopyCopy
import com.owtbackstage.core.BandCopyRead
import com.owtbackstage.core.BandCopyState
import com.owtbackstage.core.BandCopyWeeks
import com.owtbackstage.core.BandSeat
import com.owtbackstage.core.BandSide
import com.owtbackstage.core.IntegrityCopy
import com.owtbackstage.core.IntegrityEntry
import com.owtbackstage.core.IntegrityLoad
import com.owtbackstage.core.ServiceIntegrityStore

// «Copiar la banda» and «Datos de servicios» (the iPhone's ServicesExtrasViews.swift, ADR-0091 N-SV1). Every rule lives
// in core's ServicesExtras.kt (BandCopyController and BandCopyState, ServiceIntegrityStore); these views only draw them.
//
// How these screens run work: as Conversation.kt says, the hosts (BandCopyEntry, BandCopySheet, ServiceIntegrityOption,
// ServiceIntegrityScreen) take the core object they drive and an [AdminRunner], collect its StateFlow themselves and
// hand every call to the runner; the content composables (BandCopyContent, ServiceIntegrityList) take plain values only.

// MARK: «Copiar la banda»: the row

/** «Copiar la banda»: the row that opens the sheet. Presentational. */
@Composable
fun BandCopyEntryRow(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.copy, tint = BS.accent, title = BandCopyCopy.TITLE, subtitle = BandCopyCopy.ENTRY_SUBTITLE, onClick = onClick)
}

/**
 * D1: on a service's page (published or draft) for admins, on the days «Editar equipo» is offered. Each opening starts
 * a new sheet: [controllerFor] makes a new controller per opening, over the app's session-wide set of refused pairs
 * (`BandCopyController(roleId, BandCopyController.Calls.live(api, app, drafts), refused)`, `refused` kept once by the
 * app for the session, as the iPhone's `AppModel.bandCopyRefused`).
 */
@Composable
fun BandCopyEntry(roleId: String, controllerFor: (String) -> BandCopyController, runner: AdminRunner) {
    var open by rememberSaveable(roleId) { mutableStateOf(false) }
    BandCopyEntryRow { open = true }
    if (open) {
        val controller = remember(roleId) { controllerFor(roleId) }
        BandCopySheet(controller, runner) { open = false }
    }
}

// MARK: «Copiar la banda»: the sheet

/**
 * The sheet: reads once when it opens, confirms each copy from that read, and cannot be closed while a copy or its
 * settling read is on its way (D7). A copy known stored closes it (the toast and the reads are the controller's).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BandCopySheet(controller: BandCopyController, runner: AdminRunner, close: () -> Unit) {
    val state by controller.state.collectAsState()
    val band = state.band
    val haptics = LocalHapticFeedback.current
    val copiesAtOpen = remember(controller) { controller.state.value.copies }

    LaunchedEffect(controller) { runner.act { controller.open() } }
    LaunchedEffect(state.copies) {
        if (state.copies > copiesAtOpen) {
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            close()
        }
    }
    LaunchedEffect(band.message) { if (band.message != null) haptics.performHapticFeedback(HapticFeedbackType.Reject) }

    val lockedNow by rememberUpdatedState(band.busy)
    val canCloseNow by rememberUpdatedState(state.canClose)
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || !lockedNow },
    )
    ModalBottomSheet(onDismissRequest = { if (!lockedNow) close() }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(BandCopyCopy.TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f).semantics { heading() })
                // Locked while a copy or its settling read is on its way (D7); the first load may close.
                AdminTextButton(BandCopyCopy.CLOSE, { if (canCloseNow) close() }, enabled = state.canClose, strong = false)
            }
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
            ) {
                val read = band.read
                val problem = band.problem
                when {
                    read != null -> BandCopyContent(
                        band = band,
                        read = read,
                        setDirection = { direction -> runner.act { controller.setDirection(direction) } },
                        choose = { row -> runner.act { controller.choose(row) } },
                        retry = { runner.act { controller.read(clearing = true) } },
                    )
                    problem != null -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        AdminQuiet(BandCopyCopy.problem(problem))
                        if (problem == BandCopyState.Problem.Failed) {
                            BrandButton(BandCopyCopy.RETRY, { runner.act { controller.read(clearing = true) } }, Modifier.padding(horizontal = 40.dp))
                        }
                    }
                    else -> AdminSpinner(top = 60)
                }
            }
        }
    }

    state.confirming?.let { pair ->
        EditConfirmDialog(
            title = BandCopyCopy.confirmTitle(pair.source, pair.target),
            message = BandCopyCopy.confirmation(pair),
            confirm = BandCopyCopy.CONFIRM,
            cancel = BandCopyCopy.CANCEL,
            onConfirm = { runner.act { controller.copy() } },
            // «Copiar» takes the pair off first; the dismissal after it then finds nothing to cancel.
            onDismiss = { runner.act { controller.cancel() } },
        )
    }
}

/** The sheet's body from one [BandCopyState]: the lede, the direction, the message, this service, and the other days. */
@Composable
fun BandCopyContent(
    band: BandCopyState,
    read: BandCopyRead,
    setDirection: (BandCopyState.Direction) -> Unit,
    choose: (BandSide) -> Unit,
    retry: () -> Unit,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Text(BandCopyCopy.LEDE, style = bsBody(14), color = BS.inkMuted)
        Box(Modifier.alpha(if (band.busy) 0.5f else 1f)) {
            Segments(
                listOf(
                    Segment(BandCopyState.Direction.Take, BandCopyCopy.TAKE),
                    Segment(BandCopyState.Direction.Bring, BandCopyCopy.BRING),
                ),
                selected = band.direction,
                onSelect = { if (!band.busy) setDirection(it) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        band.message?.let { BandCopyBanner(it, retry.takeIf { band.unsettled }) }
        BandHereCard(band.direction, read.here)
        band.hereProblem(read)?.let { BandCopyBanner(BandCopyState.Message(it, BandCopyState.Tone.Warning), null) }

        val rows = band.rows(read)
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(BandCopyCopy.listTitle(band.direction), hairline = true, count = rows.size)
            if (rows.isEmpty()) {
                Text(
                    BandCopyCopy.none(band.direction),
                    style = bsBody(15),
                    color = BS.inkMuted,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                )
            } else {
                BandCopyWeeks.group(rows).forEach { week ->
                    Text(week.label.uppercase(), style = bsLabel(12, 0.12f), color = BS.inkDim, modifier = Modifier.padding(top = 6.dp))
                    week.rows.forEach { row ->
                        BandCopyRow(row, band.reason(row, read), band.sendingTo(row), enabled = band.choosable(row, read)) { choose(row) }
                    }
                }
            }
        }
    }
}

/** «Se copia de» / «Se copia a»: this service, its seats one per line. */
@Composable
private fun BandHereCard(direction: BandCopyState.Direction, here: BandSide) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(BandCopyCopy.fromTitle(direction), hairline = true)
        val shape = RoundedCornerShape(PanelRadius)
        Row(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
                .semantics(mergeDescendants = true) {}
                .padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            DateLeaf(here.date, here.kind)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(here.title.uppercase(), style = bsDisplay(18, tracking = 0.02.em), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (!here.published) DraftBadge()
                }
                if (here.band.isEmpty()) {
                    Text(BandCopyCopy.NO_BAND, style = bsBody(14), color = BS.inkDim)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { here.band.forEach { BandSeatLine(it) } }
                }
            }
        }
    }
}

/** «Bajo  Luis»: an instrument and who plays it (or «Sin asignar», or the missing person in amber). */
@Composable
fun BandSeatLine(seat: BandSeat) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(seat.instrument, style = bsBody(14, BodyWeight.Semibold), color = BS.inkMuted)
        Text(
            BandCopyCopy.seat(seat),
            style = bsBody(14),
            color = when (seat.state) {
                BandSeat.State.Person -> BS.ink
                BandSeat.State.Missing -> BS.warning
                BandSeat.State.Empty -> BS.inkDim
            },
        )
    }
}

/** «BORRADOR»: an unpublished service. */
@Composable
fun DraftBadge() {
    Text(
        BandCopyCopy.DRAFT.uppercase(),
        style = bsLabel(10, 0.16f),
        color = BS.warning,
        modifier = Modifier.clip(CircleShape).background(BS.warning.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 3.dp),
    )
}

/** Another day: its leaf, title, time and band, why it cannot be chosen, or its spinner while the copy is on its way. */
@Composable
fun BandCopyRow(row: BandSide, reason: String?, sending: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(PanelRadius)
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (reason == null) 1f else 0.6f)
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(start = 12.dp, end = 14.dp, top = 12.dp, bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(row.date, row.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(row.title.uppercase(), style = bsDisplay(17, tracking = 0.02.em), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (!row.published) DraftBadge()
            }
            row.time?.let { time ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    LineIcon(LineIcons.clock, 11.dp, BS.inkDim)
                    Text(time, style = bsLabel(12, 0f), color = BS.inkDim)
                }
            }
            Text(row.bandLine, style = bsBody(14), color = BS.inkMuted)
            reason?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        }
        when {
            sending -> CircularProgressIndicator(Modifier.padding(top = 6.dp).size(18.dp), color = BS.accent, strokeWidth = 2.dp)
            reason == null -> LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim, Modifier.padding(top = 6.dp))
        }
    }
}

/** The sheet's one message: info, warning or danger; «Intentar de nuevo» when nothing can be chosen until a read lands. */
@Composable
fun BandCopyBanner(message: BandCopyState.Message, retry: (() -> Unit)?) {
    val tint = when (message.tone) {
        BandCopyState.Tone.Info -> BS.accent
        BandCopyState.Tone.Warning -> BS.warning
        BandCopyState.Tone.Danger -> BS.negative
    }
    val icon = when (message.tone) {
        BandCopyState.Tone.Info -> LineIcons.refresh
        BandCopyState.Tone.Warning -> LineIcons.warning
        BandCopyState.Tone.Danger -> EditIcons.octagon
    }
    EditBanner(
        text = message.text,
        icon = icon,
        tone = tint,
        actions = if (retry != null) listOf(BandCopyCopy.RETRY to retry) else emptyList(),
        textColor = BS.ink,
    )
}

// MARK: «Datos de servicios»: the Admin entry

/** D11: the entry inside «Opciones de servicios»: green when clean, amber with problems, the accent while unknown. */
@Composable
fun ServiceIntegrityEntry(load: IntegrityLoad?, open: () -> Unit) {
    val tint = when {
        load is IntegrityLoad.Loaded && load.answer.clean -> BS.positive
        load is IntegrityLoad.Loaded -> BS.warning
        else -> BS.accent
    }
    AdminTintRow(icon = EditIcons.listChecks, tint = tint, title = IntegrityCopy.TITLE, subtitle = IntegrityCopy.subtitle(load), onClick = open)
}

/**
 * The entry as the Admin tab's options draw it: reads [store] when it first shows (at most once per five minutes, the
 * store's rule) and opens [ServiceIntegrityScreen] ([open] pushes it). The tab's fold reads the same store for its
 * warning line (`AdminOptionsCopy.attention(generatePending, store.state.value.entry)`).
 */
@Composable
fun ServiceIntegrityOption(store: ServiceIntegrityStore, runner: AdminRunner, open: () -> Unit) {
    val state by store.state.collectAsState()
    LaunchedEffect(store) { runner.act { store.loadIfNeeded() } }
    ServiceIntegrityEntry(state.entry, open)
}

// MARK: «Datos de servicios»: the screen

/** The screen, pushed from the Admin tab: one read's list, pulled to read again. Nothing on it writes. */
@Composable
fun ServiceIntegrityScreen(store: ServiceIntegrityStore, runner: AdminRunner) {
    val state by store.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    LaunchedEffect(store) { runner.act { store.loadIfNeeded() } }
    AdminPullToRefresh({ done ->
        runner.perform({
            store.clearBanner()
            store.load()
        }) { landed ->
            if (landed) haptics.performHapticFeedback(HapticFeedbackType.VirtualKey)
            done()
        }
    }) {
        ReadingColumn {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                ServiceIntegrityList(state.entry, shown = state.load, retry = {
                    runner.act {
                        store.clearBanner()
                        store.load()
                    }
                })
            }
        }
    }
}

/**
 * One integrity read (D10, D11, A5). [load] says what the summary reads (a stale list is «No se pudo revisar», never
 * «Todo en orden»); [shown] is the list drawn under it (a stale list stays on the screen). Nothing on it writes.
 */
@Composable
fun ServiceIntegrityList(load: IntegrityLoad?, shown: IntegrityLoad? = load, retry: () -> Unit) {
    val summaryTint = when (load) {
        is IntegrityLoad.Loaded -> if (load.answer.clean) BS.positive else BS.warning
        IntegrityLoad.Failed, IntegrityLoad.Forbidden -> BS.warning
        null -> BS.inkDim
    }
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(IntegrityCopy.EYEBROW, style = bsLabel(11, 0.22f), color = BS.sheetTitle)
            Text(IntegrityCopy.TITLE.uppercase(), style = bsDisplay(28, tracking = 0.02.em), color = BS.ink, modifier = Modifier.semantics { heading() })
            Text(IntegrityCopy.subtitle(load), style = bsBody(16, BodyWeight.Semibold), color = summaryTint)
            Text(IntegrityCopy.READ_ONLY, style = bsBody(13), color = BS.inkDim)
        }
        when (shown) {
            null -> AdminSpinner()
            IntegrityLoad.Forbidden -> AdminQuiet(IntegrityCopy.FORBIDDEN)
            IntegrityLoad.Failed -> AdminFailed(IntegrityCopy.FAILED, IntegrityCopy.RETRY, retry)
            is IntegrityLoad.Loaded -> {
                val answer = shown.answer
                if (answer.incomplete) {
                    EditBanner(
                        text = IntegrityCopy.INCOMPLETE_NOTE,
                        icon = LineIcons.warning,
                        tone = BS.warning,
                        actions = listOf(IntegrityCopy.RETRY to retry),
                        textColor = BS.ink,
                    )
                }
                if (answer.inServices.isNotEmpty()) {
                    SheetTitle(IntegrityCopy.IN_SERVICES, hairline = true, count = answer.inServices.size)
                    answer.inServices.forEach { block ->
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                DateLeaf(block.service.date, block.service.kind)
                                Text(
                                    block.service.title.uppercase(),
                                    style = bsDisplay(18, tracking = 0.02.em),
                                    color = BS.ink,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            block.entries.forEach { IntegrityEntryCard(it) }
                        }
                    }
                }
                if (answer.general.isNotEmpty()) {
                    SheetTitle(IntegrityCopy.GENERAL, hairline = true, count = answer.general.size)
                    answer.general.forEach { IntegrityEntryCard(it) }
                }
            }
        }
    }
}

/** One problem: its kind, its reasons, what to do, and its ids with «Copiar ids». */
@Composable
fun IntegrityEntryCard(entry: IntegrityEntry) {
    val clipboard = LocalClipboardManager.current
    var copied by remember(entry.key) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            kotlinx.coroutines.delay(2_000)
            copied = false
        }
    }
    val shape = RoundedCornerShape(PanelRadius)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LineIcon(if (entry.blocking) EditIcons.octagon else AdminIcons.alertCircle, 15.dp, if (entry.blocking) BS.negative else BS.warning, Modifier.padding(top = 2.dp))
            Text(entry.kind, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
        }
        if (entry.reasons.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                entry.reasons.forEach { Text("· $it", style = bsBody(14), color = BS.inkMuted) }
            }
        }
        entry.brokenRefs?.takeIf { it > 0 }?.let { Text(IntegrityCopy.brokenRefs(it), style = bsBody(14), color = BS.inkMuted) }
        Text(entry.action, style = bsBody(13), color = BS.inkDim)
        if (entry.ids.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                entry.ids.forEach { Text(it, style = bsBody(13).copy(fontFamily = FontFamily.Monospace, fontSize = 13.sp), color = BS.inkMuted) }
            }
            Row(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button) {
                        clipboard.setText(AnnotatedString(IntegrityCopy.clipboard(entry.ids)))
                        copied = true
                    }
                    .padding(vertical = 8.dp, horizontal = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                LineIcon(if (copied) LineIcons.check else LineIcons.copy, 14.dp, BS.accent)
                Text(if (copied) IntegrityCopy.COPIED else IntegrityCopy.COPY_IDS, style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
            }
        }
    }
}
