@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.KidsAvailability
import com.owtbackstage.core.KidsBoard
import com.owtbackstage.core.KidsCopy
import com.owtbackstage.core.KidsLabels
import com.owtbackstage.core.KidsLeave
import com.owtbackstage.core.KidsMonthGrid
import com.owtbackstage.core.KidsPairSheet
import com.owtbackstage.core.KidsPerson
import com.owtbackstage.core.KidsPick
import com.owtbackstage.core.KidsPlannerBody
import com.owtbackstage.core.KidsPlannerController
import com.owtbackstage.core.KidsPlannerPhase
import com.owtbackstage.core.KidsPlannerState
import com.owtbackstage.core.KidsPlannerView
import com.owtbackstage.core.KidsSeat
import com.owtbackstage.core.KidsSeatView
import com.owtbackstage.core.KidsSection
import com.owtbackstage.core.KidsWirePair
import com.owtbackstage.core.ServiceDay

// «Planear Kids» (the iPhone's KidsPlannerViews.swift, ADR-0091 K2): the web's `/kids/admin` in three sections —
// «Domingos» (the month's Sundays with «Generar mes», «Otra opción», the bench «Falta colocar» and a seat picker that lists
// every pair of the pool, blocked ones with their reason), «Parejas» (create, edit, retire) and «Disponibilidad» (a manager
// marks a volunteer's days). Nothing reaches the server until «Guardar» or «Publicar»; the board, the generator and the
// save loop live in core's KidsPlannerController.kt. The shared planner pieces (fields, sheets, the month header) are in
// JovenesPlannerScreens.kt.

/** What the planner's content asks for (KidsPlannerViews.swift `KidsPlannerContent.Action`). */
sealed interface KidsPlannerAction {
    data class Month(val month: String) : KidsPlannerAction
    data object Retry : KidsPlannerAction
    data class Generate(val fresh: Boolean) : KidsPlannerAction
    data class Seat(val date: String, val seat: KidsSeat) : KidsPlannerAction
    data class Publish(val date: String, val next: Boolean) : KidsPlannerAction
    data object NewPair : KidsPlannerAction
    data class EditPair(val pair: KidsWirePair) : KidsPlannerAction
}

/** «Planear Kids» on Oasis Kids' page, for a member whose answer says `canPlan`. */
@Composable
fun KidsPlanEntry(onClick: () -> Unit) {
    QuietChip("Planear Kids", onClick, icon = LineIcons.calendar)
}

/**
 * «Planear Kids». Pushed from Oasis Kids' page under the app's top bar ([leave] pops it; bump [leaveRequests] from that
 * bar's back arrow: with unsaved Sundays or days it asks «¿Salir sin guardar?» first, as the system back does), or the
 * Kids tab's root for a manager who is not a Kids member (`MainDestinations.kidsOpensPlanner(me)`; [leave] null).
 * [controller] is made once per visit: `KidsPlannerController(KidsPlannerController.Calls.live(api, app, toast))`. When the
 * door says the account no longer plans Kids the page says so through [toast], calls [lostAccess] (read `me` and Kids'
 * page again) and leaves. [toast] may be called from the runner's worker.
 */
@Composable
fun KidsPlannerScreen(
    controller: KidsPlannerController,
    runner: AdminRunner,
    toast: (AppToast) -> Unit,
    lostAccess: () -> Unit,
    leave: (() -> Unit)?,
    leaveRequests: Int = 0,
) {
    val state by controller.state.collectAsState()
    val availability = remember(controller) { KidsAvailability(controller, DayMath.cdmxToday(System.currentTimeMillis()).take(7)) }
    val away by availability.state.collectAsState()
    var section by rememberSaveable(controller) { mutableStateOf(KidsSection.Sundays) }
    var picking by remember(controller) { mutableStateOf<KidsPick?>(null) }
    var pairSheet by remember(controller) { mutableStateOf<KidsPairSheet?>(null) }
    var confirmPublished by remember(controller) { mutableStateOf(false) }
    /** The Sunday whose «Publicar» sheet is open (who is on it, who hears about it, then how it ended). */
    var publishing by remember(controller) { mutableStateOf<String?>(null) }
    /** The Sunday whose «Despublicar» waits for a yes. */
    var takingBack by remember(controller) { mutableStateOf<String?>(null) }
    var leaving by remember(controller) { mutableStateOf<KidsLeave?>(null) }
    var left by remember(controller) { mutableStateOf(false) }

    val board = state.board
    val view = remember(board) { board?.view }
    val sundaysDirty = board?.isDirty == true
    val awayDirty = away.edit?.isDirty == true
    val dirty = sundaysDirty || awayDirty

    LaunchedEffect(controller) { runner.act { controller.loadIfNeeded() } }
    LifecycleStartEffect(controller) {
        runner.act { controller.refreshIfStale() }
        onStopOrDispose {}
    }
    LaunchedEffect(state.phase) {
        if (state.phase == KidsPlannerPhase.NoAccess && !left) {
            left = true
            picking = null
            pairSheet = null
            publishing = null
            takingBack = null
            toast(AppToast.bad(KidsCopy.LOST_ACCESS))
            lostAccess()
            leave?.invoke()
        }
    }
    // Unsaved Sundays or days: back goes through «¿Salir sin guardar?».
    BackHandler(enabled = leave != null && dirty) { leaving = KidsLeave.Close }
    val requestsAtOpen = remember(controller) { leaveRequests }
    val latestDirty by rememberUpdatedState(dirty)
    LaunchedEffect(leaveRequests) {
        if (leaveRequests > requestsAtOpen) {
            if (latestDirty) leaving = KidsLeave.Close else leave?.invoke()
        }
    }

    fun changeSection(next: KidsSection) {
        if (section == KidsSection.Availability && next != KidsSection.Availability && awayDirty) leaving = KidsLeave.Section(next) else section = next
    }

    fun leaveNow() {
        val answer = leaving ?: return
        leaving = null
        when (answer) {
            KidsLeave.Close -> leave?.invoke()
            is KidsLeave.Month -> runner.act { controller.show(answer.month) }
            is KidsLeave.Section -> {
                availability.discard()
                section = answer.section
            }
        }
    }

    fun act(action: KidsPlannerAction) {
        when (action) {
            is KidsPlannerAction.Month -> if (sundaysDirty) leaving = KidsLeave.Month(action.month) else runner.act { controller.show(action.month) }
            KidsPlannerAction.Retry -> runner.act { controller.retry() }
            is KidsPlannerAction.Generate -> runner.act { controller.generate(action.fresh) }
            is KidsPlannerAction.Seat -> picking = KidsPick(action.date, action.seat)
            // Both ask first and say who hears about it (since 2026-12-21 a Kids Sunday pushes).
            is KidsPlannerAction.Publish -> if (action.next) publishing = action.date else takingBack = action.date
            KidsPlannerAction.NewPair -> pairSheet = KidsPairSheet(controller, null)
            is KidsPlannerAction.EditPair -> pairSheet = KidsPairSheet(controller, action.pair)
        }
    }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            AdminPullToRefresh(start = { done ->
                if (board?.isDirty == true) done() else runner.perform({ controller.show(controller.state.value.month) }) { done() }
            }) {
                ReadingColumn {
                    KidsPlannerContent(
                        state = state,
                        view = view,
                        section = section,
                        onSection = ::changeSection,
                        availability = board?.let { b ->
                            {
                                KidsAvailabilitySection(
                                    state = away,
                                    people = b.body.people,
                                    today = b.body.today,
                                    handlers = KidsAvailabilityHandlers(
                                        pick = { token -> availability.pick(token, b.body.people) },
                                        toggle = availability::toggle,
                                        shift = availability::shiftMonth,
                                        save = { runner.act { availability.save(b.body) } },
                                    ),
                                )
                            }
                        },
                        act = ::act,
                    )
                }
            }
        }
        if (section == KidsSection.Sundays && board != null && board.isDirty) {
            KidsSaveBar(board.dirtyDates.size, saving = state.saving, enabled = !state.busy) {
                if (board.dirtyPublished.isEmpty()) runner.act { controller.save() } else confirmPublished = true
            }
        }
    }

    val asked = publishing
    if (asked != null && board != null) {
        KidsPublishSheet(
            date = asked,
            board = board,
            state = state,
            publish = { runner.act { controller.publish(asked, true) } },
            close = {
                if (controller.state.value.published != null) controller.resultSeen()
                publishing = null
            },
        )
    } else {
        state.published?.let { PublishedSheet(it) { controller.resultSeen() } }
    }
    takingBack?.let { date ->
        EditConfirmDialog(
            title = KidsCopy.askPublish(date, next = false),
            message = KidsCopy.publishNotice(date, next = false, today = DayMath.cdmxToday(System.currentTimeMillis())),
            confirm = "Despublicar",
            cancel = "Cancelar",
            onConfirm = {
                takingBack = null
                runner.act { controller.publish(date, false) }
            },
            onDismiss = { takingBack = null },
        )
    }

    val pick = picking
    if (pick != null && board != null && view != null) {
        view.seat(pick.date, pick.seat)?.let { seatView ->
            KidsSeatPickerSheet(
                seatView = seatView,
                dateLabel = KidsCopy.sunday(pick.date),
                monthLoad = view.monthLoad,
                assignedName = seatView.assignedPairId?.let(board::pairName),
                choose = { pairId ->
                    controller.choose(pick.date, pick.seat, pairId)
                    picking = null
                },
                close = { picking = null },
            )
        }
    }
    val pairs = pairSheet
    if (pairs != null && board != null) KidsPairSheetHost(pairs, board.body, runner) { pairSheet = null }
    if (confirmPublished) {
        EditConfirmDialog(
            title = KidsCopy.publishedWarning(board?.dirtyPublished?.size ?: 0),
            message = null,
            confirm = "Guardar",
            cancel = "Cancelar",
            onConfirm = { runner.act { controller.save() } },
            onDismiss = { confirmPublished = false },
        )
    }
    if (leaving != null) {
        EditConfirmDialog(
            title = KidsCopy.LEAVE,
            message = null,
            confirm = "Descartar cambios",
            cancel = "Seguir editando",
            destructive = true,
            onConfirm = ::leaveNow,
            onDismiss = { leaving = null },
        )
    }
    if (away.switchTo != null && board != null) {
        PlannerDiscardDialog(onDiscard = { availability.confirmSwitch(board.body.people) }, onDismiss = { availability.cancelSwitch() })
    }
}

/**
 * «¿Publicar el domingo 13 de diciembre?» (the iPhone's `KidsPublishSheet`): who is in each room and who hears about it,
 * the button that publishes («Publicando…»), and in the same sheet how it ended. It cannot be swiped away while the
 * answer is on its way: it is the one that tells it. A refusal stays in the sheet, under the question.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun KidsPublishSheet(date: String, board: KidsBoard, state: KidsPlannerState, publish: () -> Unit, close: () -> Unit) {
    val waits = state.publishing == date
    var started by remember(date) { mutableStateOf(false) }
    var problem by remember(date) { mutableStateOf<String?>(null) }
    val latest by rememberUpdatedState(state)
    // The write ended: a landing shows its result here ([KidsPlannerState.published]); anything else says why.
    LaunchedEffect(waits) {
        if (!waits && started) {
            started = false
            if (latest.published == null) problem = latest.message ?: KidsCopy.NOT_SAVED
        }
    }
    val waitsNow by rememberUpdatedState(waits)
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || !waitsNow },
    )
    BrandSheet(onDismissRequest = { if (!waits) close() }, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            val result = state.published
            if (result != null) {
                Box(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) { PublishedContent(result, close) }
            } else {
                KidsPublishQuestion(
                    date = date,
                    board = board,
                    today = DayMath.cdmxToday(System.currentTimeMillis()),
                    waits = waits,
                    enabled = !state.busy || waits,
                    problem = problem,
                    publish = {
                        problem = null
                        started = true
                        publish()
                    },
                    cancel = close,
                )
            }
        }
    }
}

/** The question itself, apart from the controller so a test can draw it. [today]: Mexico City's day. */
@Composable
fun KidsPublishQuestion(
    date: String,
    board: KidsBoard,
    today: String,
    waits: Boolean,
    enabled: Boolean,
    problem: String?,
    publish: () -> Unit,
    cancel: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            KidsCopy.askPublish(date, next = true),
            style = bsDisplay(26),
            color = BS.ink,
            modifier = Modifier.padding(top = 8.dp).semantics { heading() },
        )
        val placed = board.seats(date)
        Column(Modifier.fillMaxWidth().litSurface(BS.dayFillKids).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KidsSeat.entries.forEach { seat ->
                val pair = placed[seat.wire]
                if (pair != null) {
                    Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(seat.label, style = bsBody(14, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.width(110.dp))
                        Text(board.pairName(pair), style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
        Text(KidsCopy.publishNotice(date, next = true, today = today), style = bsBody(15), color = BS.inkMuted)
        problem?.let { PlannerMessage(it, BS.negative) }
        Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            BrandButton("Publicar", publish, busy = waits, enabled = enabled, busyText = "Publicando…")
            // Its place stays while the write runs, so the button does not move under the finger.
            AdminTextButton("Cancelar", cancel, fill = true, enabled = !waits)
        }
    }
}

/** «Guardar (2)» at the foot while Sundays have unsaved seats. */
@Composable
fun KidsSaveBar(count: Int, saving: Boolean, enabled: Boolean, save: () -> Unit) {
    Column(Modifier.footBar().fillMaxWidth().background(BS.base).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        BrandButton("Guardar ($count)", save, Modifier.padding(horizontal = 20.dp, vertical = 10.dp), busy = saving, enabled = enabled)
    }
}

/**
 * The planner's page (the web's page under the navbar), apart from the controller so a test can draw it. [view] is
 * `state.board?.view`, built once per board; [availability] draws «Disponibilidad», which holds its own edit.
 */
@Composable
fun KidsPlannerContent(
    state: KidsPlannerState,
    view: KidsPlannerView?,
    section: KidsSection,
    onSection: (KidsSection) -> Unit,
    availability: (@Composable () -> Unit)?,
    act: (KidsPlannerAction) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        when (state.phase) {
            KidsPlannerPhase.Loading -> PlannerSkeleton("Planear Kids")
            KidsPlannerPhase.NoAccess -> QuietState(KidsCopy.LOST_ACCESS, QuietIcon.Closed)
            KidsPlannerPhase.Failed -> {
                Text("Planear Kids", style = bsDisplay(46), color = BS.ink, modifier = Modifier.padding(top = 8.dp))
                QuietState(KidsCopy.MONTH_FAILED, QuietIcon.Failed) { act(KidsPlannerAction.Retry) }
            }
            KidsPlannerPhase.Loaded -> {
                val board = state.board
                if (board != null && view != null) KidsLoaded(board, view, state, section, onSection, availability, act)
            }
        }
    }
}

@Composable
private fun KidsLoaded(
    board: KidsBoard,
    view: KidsPlannerView,
    state: KidsPlannerState,
    section: KidsSection,
    onSection: (KidsSection) -> Unit,
    availability: (@Composable () -> Unit)?,
    act: (KidsPlannerAction) -> Unit,
) {
    val title = KidsCopy.monthTitle(board.month)
    PlannerMonthHeader(
        title = title,
        spoken = title,
        moving = state.moving,
        enabled = !state.busy,
        prev = { act(KidsPlannerAction.Month(KidsMonthGrid.shift(board.month, -1))) },
        next = { act(KidsPlannerAction.Month(KidsMonthGrid.shift(board.month, 1))) },
    )
    Text("Planear Kids", style = bsBody(17), color = BS.inkMuted, modifier = Modifier.padding(top = 6.dp))
    if (state.reloadFailed) PlannerReloadFailed(KidsCopy.MONTH_FAILED) { act(KidsPlannerAction.Retry) }
    Segments(
        listOf(
            Segment(KidsSection.Sundays, "Domingos", board.dirtyDates.size),
            Segment(KidsSection.Pairs, "Parejas"),
            Segment(KidsSection.Availability, "Disponibilidad"),
        ),
        selected = section,
        onSelect = onSection,
        modifier = Modifier.fillMaxWidth().padding(top = 22.dp).semantics { contentDescription = "Sección" },
    )
    when (section) {
        KidsSection.Sundays -> KidsSundays(board, view, state, act)
        KidsSection.Pairs -> KidsPairsList(board.body, newPair = { act(KidsPlannerAction.NewPair) }, open = { act(KidsPlannerAction.EditPair(it)) })
        KidsSection.Availability -> availability?.invoke()
    }
}

// MARK: Domingos

@Composable
private fun KidsSundays(board: KidsBoard, view: KidsPlannerView, state: KidsPlannerState, act: (KidsPlannerAction) -> Unit) {
    if (board.sundays.isEmpty()) {
        QuietState(KidsCopy.NO_MONTH_SUNDAYS, LineIcons.calendar)
        return
    }
    Row(Modifier.padding(top = 18.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PlannerQuiet("Generar mes", { act(KidsPlannerAction.Generate(true)) }, icon = LineIcons.sparkles, enabled = !state.busy, busy = state.generating)
        if (board.option > 0) {
            PlannerQuiet("Otra opción", { act(KidsPlannerAction.Generate(false)) }, enabled = !state.busy)
            Text("OPCIÓN ${board.option}", style = bsLabel(11, 0.14f), color = BS.inkDim)
        }
    }
    Text(KidsCopy.EXPLAIN, style = bsBody(13), color = BS.inkDim, modifier = Modifier.padding(top = 10.dp))
    if (board.isDirty && !state.saving) {
        Text(KidsCopy.UNSAVED, style = bsBody(14, BodyWeight.Semibold), color = BS.warning, modifier = Modifier.padding(top = 14.dp))
    }
    state.message?.let { PlannerMessage(it, BS.negative, Modifier.padding(top = 12.dp)) }
    KidsBench(view)
    Column(Modifier.padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        board.sundays.forEach { date ->
            KidsPlannerSundayCard(
                date = date,
                board = board,
                view = view,
                busy = state.busy,
                publishing = state.publishing == date,
                openSeat = { act(KidsPlannerAction.Seat(date, it)) },
                publish = { act(KidsPlannerAction.Publish(date, it)) },
            )
        }
    }
}

/** «Falta colocar» per room (the web's bench), longest wait first, «le toca» on the first free pair. */
@Composable
private fun KidsBench(view: KidsPlannerView) {
    SheetTitle("Falta colocar", Modifier.padding(top = 26.dp), hairline = true)
    Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        KidsSeat.rooms.forEach { room ->
            val bench = view.bench(room)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(room.label.uppercase(), style = bsLabel(11, 0.14f), color = BS.inkDim)
                when {
                    bench.disponibles.isEmpty() && bench.colocadas.isEmpty() -> Text(KidsCopy.ROOM_EMPTY, style = bsBody(14), color = BS.inkDim)
                    bench.disponibles.isEmpty() -> Text(KidsCopy.ALL_PLACED, style = bsBody(14), color = BS.inkDim)
                    else -> FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        bench.disponibles.forEach { entry ->
                            KidsBenchChip(
                                name = entry.name,
                                wait = entry.weeksSinceLabel,
                                note = entry.block?.let(KidsLabels::block) ?: KidsLabels.absence(entry.unavailableSundays),
                                blocked = entry.block != null,
                                nextUp = entry.nextUp,
                            )
                        }
                    }
                }
                if (bench.colocadas.isNotEmpty()) {
                    Text("Ya en el mes: " + bench.colocadas.joinToString(" · ") { it.name }, style = bsBody(13), color = BS.inkDim)
                }
            }
        }
    }
}

/** A pair on the bench (the web's `PairChip`): the name, the wait, the reason or the absence count, «le toca». */
@Composable
fun KidsBenchChip(name: String, wait: String, note: String?, blocked: Boolean = false, nextUp: Boolean = false) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier
            .clip(shape)
            .background(if (blocked) BS.ink.copy(alpha = 0.03f) else BS.accent.copy(alpha = 0.08f))
            .border(if (nextUp) 1.5.dp else 1.dp, if (nextUp) BS.accent else BS.ink.copy(alpha = if (blocked) 0.08f else 0.14f), shape)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(name, style = bsBody(14, BodyWeight.Semibold), color = if (blocked) BS.inkDim else BS.ink)
            if (nextUp) Text("Le toca", style = bsLabel(12, 0f), color = BS.accent)
        }
        Text(wait, style = bsLabel(12, 0f), color = BS.inkDim)
        if (note != null) Text(note, style = bsBody(12), color = if (blocked) BS.negative else BS.inkDim)
    }
}

/** One Sunday of the month (the web's `KidsSundayCards`): its state, «Publicar», the four seats to tap. */
@Composable
fun KidsPlannerSundayCard(
    date: String,
    board: KidsBoard,
    view: KidsPlannerView,
    busy: Boolean,
    publishing: Boolean,
    openSeat: (KidsSeat) -> Unit,
    publish: (Boolean) -> Unit,
) {
    val published = board.published(date)
    val filled = board.seats(date).size
    // An Oasis Kids Sunday: its leaf with the solid mint head and the mint light, not the services' blue Sunday (ADR-0111).
    Column(Modifier.litSurface(BS.dayFillKids).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SolidLeaf(date, BS.dayFillKids)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(KidsCopy.sunday(date), style = bsDisplay(22), color = BS.ink)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val tone = if (published) BS.positive else BS.inkDim
                    Text(
                        if (published) "Publicado" else "Borrador",
                        style = bsBody(13, BodyWeight.Semibold),
                        color = tone,
                        modifier = Modifier.clip(CircleShape).background(tone.copy(alpha = 0.10f)).padding(horizontal = 10.dp, vertical = 3.dp),
                    )
                    if (board.isDirty(date)) Text("Sin guardar", style = bsBody(13, BodyWeight.Semibold), color = BS.warning)
                }
            }
            PlannerQuiet(
                if (published) "Despublicar" else "Publicar",
                { publish(!published) },
                enabled = !busy && (published || filled > 0),
                busy = publishing,
                description = if (!published && filled == 0) "Publicar. ${KidsCopy.PUBLISH_FIRST}" else null,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KidsSeat.entries.forEach { seat -> KidsSeatRow(date, seat, board, view, busy) { openSeat(seat) } }
        }
    }
}

@Composable
private fun KidsSeatRow(date: String, seat: KidsSeat, board: KidsBoard, view: KidsPlannerView, busy: Boolean, onClick: () -> Unit) {
    val seatView = view.seat(date, seat)
    val assigned = seatView?.assignedPairId
    val option = assigned?.let { id -> seatView.options.firstOrNull { it.pairId == id } }
    val note = board.note(view, date, seat)
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 56.dp)
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.ink.copy(alpha = 0.04f))
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .semantics(mergeDescendants = true) { contentDescription = "${seat.label}: ${assigned?.let(board::pairName) ?: "sin asignar"}. Cambiar" }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(seat.label.uppercase(), style = bsLabel(11, 0.14f), color = BS.inkDim)
            if (assigned != null) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (option?.worshipOverlap?.isNotEmpty() == true) Text("♪", style = bsBody(16), color = BS.warning)
                    Text(option?.name ?: board.pairName(assigned), style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    option?.weeksSinceLabel?.let { Text(it, style = bsLabel(12, 0f), color = BS.inkDim) }
                }
                option?.let { KidsLabels.overlap(it.worshipOverlap) }?.let { Text(it, style = bsBody(12), color = BS.warning) }
                val block = option?.block
                when {
                    option == null -> Text(KidsCopy.OUT_OF_ROTATION, style = bsBody(12), color = BS.inkDim)
                    block != null -> Text(KidsLabels.block(block), style = bsBody(12), color = BS.negative)
                }
            } else {
                Text("Sin asignar", style = bsBody(16).copy(fontStyle = FontStyle.Italic), color = BS.inkDim)
            }
            if (note != null) Text(note, style = bsBody(12), color = BS.negative)
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
    }
}

// MARK: The seat picker (the web's `SeatPicker`)

/** Every pair of the seat's pool, blocked ones too with their reason; «Quitar …» empties the seat. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KidsSeatPickerSheet(
    seatView: KidsSeatView,
    dateLabel: String,
    monthLoad: Map<String, Int>,
    assignedName: String?,
    choose: (String?) -> Unit,
    close: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)
    BrandSheet(onDismissRequest = close, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            PlannerSheetHeader("${seatView.seat.label} · $dateLabel", onCancel = close)
            Column(
                Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                KidsSeatPickerContent(seatView, monthLoad, assignedName, choose)
            }
        }
    }
}

/** The picker's list, apart from its sheet so a test can draw it. */
@Composable
fun ColumnScope.KidsSeatPickerContent(seatView: KidsSeatView, monthLoad: Map<String, Int>, assignedName: String?, choose: (String?) -> Unit) {
    seatView.unfillableReason?.let { PlannerMessage(it, BS.negative, Modifier.padding(bottom = 4.dp)) }
    if (seatView.assignedPairId != null) {
        val shape = RoundedCornerShape(12.dp)
        Text(
            "Quitar ${assignedName ?: "la pareja"} — dejar sin asignar",
            style = bsBody(15),
            color = BS.negative,
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .clickable(role = Role.Button) { choose(null) }
                .clip(shape)
                .border(1.dp, BS.ink.copy(alpha = 0.12f), shape)
                .padding(horizontal = 12.dp, vertical = 12.dp),
        )
    }
    if (seatView.options.isEmpty()) {
        Text(KidsCopy.ROOM_EMPTY, style = bsBody(15), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
    }
    val nextUp = seatView.nextUpId
    seatView.options.forEach { option ->
        val blocked = option.block != null
        val assigned = option.pairId == seatView.assignedPairId
        val shape = RoundedCornerShape(12.dp)
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .clickable(enabled = !blocked, role = Role.Button) { choose(option.pairId) }
                .clip(shape)
                .background(if (blocked) BS.ink.copy(alpha = 0.03f) else if (assigned) BS.accent.copy(alpha = 0.12f) else BS.card)
                .border(1.dp, if (assigned) BS.accent.copy(alpha = 0.5f) else BS.ink.copy(alpha = 0.12f), shape)
                .semantics(mergeDescendants = true) { selected = assigned }
                .padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text((if (assigned) "✓ " else "") + option.name, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.enabledLook(!blocked))
                option.block?.let { Text(KidsLabels.block(it), style = bsBody(13), color = BS.negative) }
                if (!blocked) KidsLabels.overlap(option.worshipOverlap)?.let { Text(it, style = bsBody(13), color = BS.warning) }
                if (!blocked) KidsLabels.load(monthLoad[option.pairId] ?: 0)?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
            }
            Column(Modifier.enabledLook(!blocked), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(option.weeksSinceLabel, style = bsLabel(12, 0f), color = BS.inkDim)
                if (option.pairId == nextUp) Text("Le toca", style = bsLabel(12, 0f), color = BS.accent)
            }
        }
    }
}

// MARK: Parejas (the web's `PairRoster`)

/** «Nueva pareja» and the pairs by room, active first by the server's order; a tap opens the pair. */
@Composable
fun KidsPairsList(body: KidsPlannerBody, newPair: () -> Unit, open: (KidsWirePair) -> Unit) {
    Column {
        PlannerQuiet("Nueva pareja", newPair, Modifier.padding(top = 18.dp), icon = LineIcons.plus, enabled = body.people.size >= 2)
        if (body.people.isEmpty()) Text(KidsCopy.NO_PEOPLE, style = bsBody(14), color = BS.inkDim, modifier = Modifier.padding(top = 10.dp))
        KidsSeat.rooms.forEach { room ->
            val pairs = body.pairs.filter { it.room == room }.sortedBy { it.order }
            SheetTitle("${room.label} · ${KidsCopy.active(pairs.count { it.active })}", Modifier.padding(top = 28.dp, bottom = 10.dp), hairline = true)
            if (pairs.isEmpty()) {
                Text(KidsCopy.ROOM_EMPTY, style = bsBody(14), color = BS.inkDim)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    pairs.forEach { pair -> KidsPairRow(pair, body) { open(pair) } }
                }
            }
        }
    }
}

@Composable
private fun KidsPairRow(pair: KidsWirePair, body: KidsPlannerBody, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(if (pair.active) BS.card else BS.ink.copy(alpha = 0.03f))
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .semantics(mergeDescendants = true) {}
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(pair.name, style = bsBody(16, BodyWeight.Semibold), color = if (pair.active) BS.ink else BS.inkDim)
                if (!pair.active) Text("Retirada", style = bsLabel(12, 0f), color = BS.inkDim)
            }
            Text(pair.members.joinToString(" · ") { token -> token?.let { body.person(it)?.name } ?: "—" }, style = bsBody(14), color = BS.inkMuted)
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
    }
}

/** One choice of [KidsMenuField]. */
data class KidsMenuOption<T>(val value: T, val label: String, val enabled: Boolean = true)

/** A menu that picks one value, drawn as the planner's fields are. */
@Composable
fun <T> KidsMenuField(label: String, current: String, options: List<KidsMenuOption<T>>, disabled: Boolean = false, pick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PlannerFieldLabel(label)
        Box {
            Row(
                Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 48.dp)
                    .clickable(enabled = !disabled, role = Role.DropdownList) { open = true }
                    .clip(shape)
                    .background(BS.card)
                    .border(1.dp, BS.ink.copy(alpha = 0.14f), shape)
                    .semantics(mergeDescendants = true) { contentDescription = "$label: $current" }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(current, style = bsBody(17), color = if (disabled) BS.inkMuted else BS.ink, modifier = Modifier.weight(1f))
                LineIcon(EditIcons.updown, 13.dp, BS.inkDim)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                options.forEach { option ->
                    DropdownMenuItem(
                        text = { Text(option.label, style = bsBody(16), color = BS.ink, modifier = Modifier.enabledLook(option.enabled)) },
                        enabled = option.enabled,
                        onClick = {
                            open = false
                            pick(option.value)
                        },
                    )
                }
            }
        }
    }
}

/** What the pair sheet's content asks of its host. */
class KidsPairHandlers(
    val setName: (String) -> Unit = {},
    val setRoom: (KidsSeat) -> Unit = {},
    val setFirst: (String) -> Unit = {},
    val setSecond: (String) -> Unit = {},
    val save: () -> Unit = {},
    val askRetire: (Boolean) -> Unit = {},
    val setActive: (Boolean) -> Unit = {},
)

/** «Nueva pareja» / «Editar pareja» in its sheet: made once per opening, `KidsPairSheet(controller, storedOrNull)`. */
@Composable
fun KidsPairSheetHost(sheet: KidsPairSheet, body: KidsPlannerBody, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    var confirmDiscard by remember(sheet) { mutableStateOf(false) }
    LaunchedEffect(state.closed) { if (state.closed) close() }
    val dirty = state.draft.dirty
    val tryClose = {
        if (!state.saving) {
            if (dirty) confirmDiscard = true else close()
        }
    }
    PlannerSheetFrame(
        title = if (state.draft.stored == null) "Nueva pareja" else "Editar pareja",
        onClose = tryClose,
        canHide = !dirty && !state.saving,
        cancelEnabled = !state.saving,
    ) {
        KidsPairSheetContent(
            state = state,
            body = body,
            handlers = KidsPairHandlers(
                setName = sheet::setName,
                setRoom = sheet::setRoom,
                setFirst = sheet::setFirst,
                setSecond = sheet::setSecond,
                save = { runner.act { sheet.save() } },
                askRetire = sheet::askRetire,
                setActive = { active -> runner.act { sheet.setActive(active) } },
            ),
        )
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** Nombre, Sala, the two members, the members' warning, «Crear pareja» / «Guardar», then retire or reactivate. */
@Composable
fun ColumnScope.KidsPairSheetContent(state: KidsPairSheet.State, body: KidsPlannerBody, handlers: KidsPairHandlers) {
    val draft = state.draft
    val stored = draft.stored
    val saving = state.saving
    PlannerField("Nombre", "Anel y Luis", draft.name, handlers.setName, 80, disabled = saving, capitalization = KeyboardCapitalization.Words)
    KidsMenuField("Sala", draft.room.label, KidsSeat.rooms.map { KidsMenuOption(it, it.label) }, disabled = saving, pick = handlers.setRoom)
    KidsMenuField(
        "Integrante 1",
        draft.personName(body, draft.first),
        body.people.map { KidsMenuOption(it.token, it.name, it.token != draft.second) },
        disabled = saving,
        pick = handlers.setFirst,
    )
    KidsMenuField(
        "Integrante 2",
        draft.personName(body, draft.second),
        body.people.map { KidsMenuOption(it.token, it.name, it.token != draft.first) },
        disabled = saving,
        pick = handlers.setSecond,
    )
    if (stored != null && draft.membersChanged) PlannerMessage(KidsCopy.MEMBERS_CHANGE, BS.warning)
    state.message?.let { PlannerMessage(it, BS.negative) }
    BrandButton(if (stored == null) "Crear pareja" else "Guardar", handlers.save, busy = saving, enabled = !saving && (stored == null || draft.dirty))
    if (stored != null) {
        if (stored.active) {
            if (state.confirmRetire) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    PlannerMessage(KidsCopy.retireNote(stored.name), BS.warning)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PlannerQuiet("Sí, retirar", { handlers.setActive(false) }, Modifier.weight(1f), enabled = !saving, tone = BS.negative, fill = true)
                        PlannerQuiet("Cancelar", { handlers.askRetire(false) }, enabled = !saving)
                    }
                }
            } else {
                AdminTextButton("Retirar pareja", { handlers.askRetire(true) }, enabled = !saving, size = 15, color = BS.negative, fill = true)
            }
        } else {
            PlannerQuiet("Reactivar pareja", { handlers.setActive(true) }, enabled = !saving, fill = true)
        }
    }
}

// MARK: Disponibilidad (the web's `KidsAvailabilityPanel`)

/** What «Disponibilidad» asks of its host. */
class KidsAvailabilityHandlers(
    val pick: (String) -> Unit = {},
    val toggle: (String) -> Unit = {},
    val shift: (Int) -> Unit = {},
    val save: () -> Unit = {},
)

/**
 * A volunteer's days: the volunteer menu (over unsaved days for someone else it asks first, `state.switchTo`), the month
 * Monday first where a tap marks or clears a day, the upcoming count and «Guardar».
 */
@Composable
fun KidsAvailabilitySection(state: KidsAvailability.State, people: List<KidsPerson>, today: String, handlers: KidsAvailabilityHandlers) {
    val edit = state.edit
    Column(Modifier.padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        KidsMenuField(
            "Voluntario",
            edit?.let { e -> people.firstOrNull { it.token == e.token }?.name } ?: "— Elegir —",
            people.map { KidsMenuOption(it.token, it.name) },
            disabled = state.saving,
            pick = handlers.pick,
        )
        if (people.isEmpty()) Text(KidsCopy.NO_PEOPLE, style = bsBody(14), color = BS.inkDim)
        if (edit != null) {
            KidsAwayGrid(state.month, edit.screen, today, state.saving, handlers)
            Text(KidsCopy.upcomingAway(edit.upcoming(today)), style = bsBody(14), color = BS.inkMuted)
            state.message?.let { PlannerMessage(it, BS.negative) }
            BrandButton(if (edit.isDirty) "Guardar •" else "Guardar", handlers.save, busy = state.saving, enabled = !state.saving && edit.isDirty)
        }
    }
}

/** One month, Monday first; ‹ › move it, a tap marks or clears a day (no gesture marks: M-D1 A15). */
@Composable
private fun KidsAwayGrid(month: String, away: Set<String>, today: String, saving: Boolean, handlers: KidsAvailabilityHandlers) {
    Column(Modifier.railSurface(null).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(KidsCopy.monthTitle(month), style = bsDisplay(24), color = BS.ink, modifier = Modifier.weight(1f))
            PlannerRoundButton(LineIcons.chevronLeft, "Mes anterior", true, { handlers.shift(-1) }, size = 40.dp)
            PlannerRoundButton(LineIcons.chevronRight, "Mes siguiente", true, { handlers.shift(1) }, size = 40.dp)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KidsMonthGrid.WEEKDAYS.forEach { d -> Text(d, style = bsLabel(11), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.weight(1f)) }
        }
        KidsMonthGrid.cells(month).chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                week.forEach { cell ->
                    Box(Modifier.weight(1f)) {
                        if (cell != null) AwayDay(cell, cell in away, today, saving) { handlers.toggle(cell) } else Spacer(Modifier.height(40.dp))
                    }
                }
                repeat(7 - week.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun AwayDay(date: String, away: Boolean, today: String, saving: Boolean, onClick: () -> Unit) {
    val past = date < today
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .height(40.dp)
            .clickable(enabled = !saving, role = Role.Checkbox, onClick = onClick)
            .clip(shape)
            .background(if (away) BS.availability else BS.ink.copy(alpha = 0.04f))
            .border(1.5.dp, if (date == today) BS.accent else Color.Transparent, shape)
            .semantics {
                selected = away
                contentDescription = "${ServiceDay.longLabel(date)}${if (away) ", no disponible" else ""}"
            },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "${date.takeLast(2).toIntOrNull() ?: 0}",
            style = bsBody(16, if (away) BodyWeight.Semibold else BodyWeight.Regular),
            color = if (away) BS.base else if (past) BS.inkDim else BS.ink,
        )
    }
}

