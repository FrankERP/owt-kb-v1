@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.MonthCalendar
import com.owtbackstage.core.MonthPlanAnswer
import com.owtbackstage.core.MonthPlanController
import com.owtbackstage.core.MonthPlanCopy
import com.owtbackstage.core.MonthPlanForm
import com.owtbackstage.core.MonthPlanSpecial
import com.owtbackstage.core.MonthPlanState
import com.owtbackstage.core.PlannedRoles
import com.owtbackstage.core.PlannedService
import com.owtbackstage.core.ProposalEditCopy
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamEditTarget
import com.owtbackstage.core.capitalizedFirst
import com.owtbackstage.core.MonthPlanScreen as PlanView
import kotlinx.coroutines.delay

// «Generar mes» (the iPhone's Views/MonthPlanViews.swift; ADR-0091 A-M1 and A-M2): the form (month, weekends,
// specials), the long wait for the solver, the plan as service cards with faces, the create as each service's status,
// and «Editar» on a planned card, which opens «Editar equipo» on the proposal (TeamEditScreens.kt's TeamEditSheet).
//
// As Conversation.kt says, the host (MonthPlanScreen) takes the core MonthPlanController and an [AdminRunner], collects
// its StateFlow and hands every call to the runner; MonthPlanContent and MonthPlanBar take plain values only, so a test
// can draw them. The controller is the app's (it outlives the page: a create on its way, or one that may continue, is
// still there when the admin comes back, and the Admin row says «Creación sin terminar»).

// MARK: The row in «Opciones de servicios»

/** «Generar mes» in the Admin tab's «Opciones de servicios»; its line turns amber while a create is unfinished. */
@Composable
fun MonthPlanOption(controller: MonthPlanController, onClick: () -> Unit) {
    val state by controller.state.collectAsState()
    MonthPlanOptionRow(state.pending, onClick)
}

/** [MonthPlanOption]'s row from a plain value (tests, and a host that already reads the state). */
@Composable
fun MonthPlanOptionRow(pending: Boolean, onClick: () -> Unit) {
    AdminTintRow(
        icon = LineIcons.calendarPlus,
        tint = BS.accent,
        title = MonthPlanCopy.TITLE,
        subtitle = PlanView.entrySubtitle(pending),
        subtitleColor = if (pending) BS.warning else BS.inkDim,
        onClick = onClick,
    )
}

// MARK: The screen

/** Everything the screen's content asks of its host. */
sealed interface MonthPlanAction {
    data class ChooseMonth(val month: String) : MonthPlanAction
    data class ChooseLength(val length: Int) : MonthPlanAction
    data class Toggle(val date: String) : MonthPlanAction
    data object AddSpecial : MonthPlanAction
    data class RemoveSpecial(val id: String) : MonthPlanAction
    data object Generate : MonthPlanAction
    data object BackToForm : MonthPlanAction
    data object Create : MonthPlanAction
    data object ContinueCreate : MonthPlanAction
    data object Regenerate : MonthPlanAction
    data object OpenDrafts : MonthPlanAction
    /** A-M2: «Editar» on a card, «Confirmar cambio», «Crear de todos modos». */
    data class Edit(val service: PlannedService) : MonthPlanAction
    data object ConfirmEdit : MonthPlanAction
    data object AcceptWaivers : MonthPlanAction
    /** «Ver reglas» (A-M4 D6a). */
    data object SeeRules : MonthPlanAction
}

/**
 * «Generar mes», pushed from the Admin tab under the app's top bar.
 *
 * - [controller]: the app's one `MonthPlanController(MonthPlanController.Calls.live(api, app, drafts), currentMonth)`.
 * - [storedDates]: dates that already hold a service in the lists the app has (the chips say «Guardado»; D5, only
 *   information). [photos]: faces by unique name across the services the app holds (`MonthPlanPhotos.from(services)`).
 * - [seeRules] pushes «Reglas»; [openDrafts] pushes the drafts list («Ver borradores»).
 * - [teamEditFor] makes «Editar equipo»'s controller for one proposed service:
 *   `TeamEditController(target, planned, photos, TeamEditController.Calls.liveProposal(api, app, controller))`.
 * - [toast] shows «Cambio guardado en la propuesta»; it is called on the main thread.
 * - [leave] pops the page; bump [leaveRequests] from the top bar's back arrow (nothing is lost by leaving: the
 *   controller keeps the plan).
 */
@Composable
fun MonthPlanScreen(
    controller: MonthPlanController,
    runner: AdminRunner,
    toast: (String) -> Unit,
    storedDates: Set<String>,
    photos: Map<String, String>,
    seeRules: () -> Unit,
    openDrafts: () -> Unit,
    teamEditFor: (TeamEditTarget.Proposal, PlannedService, Map<String, String>) -> TeamEditController,
    leave: () -> Unit,
    leaveRequests: Int = 0,
) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    var confirming by remember(controller) { mutableStateOf(false) }
    var addingSpecial by remember(controller) { mutableStateOf(false) }
    var confirmingWaivers by remember(controller) { mutableStateOf(false) }
    // «Editar equipo» on a proposed service: made when the card's «Editar» is tapped, dropped when the sheet closes.
    var editing by remember(controller) { mutableStateOf<TeamEditController?>(null) }

    LaunchedEffect(controller) { runner.act { controller.open() } }
    LaunchedEffect(state.toast) {
        val line = state.toast ?: return@LaunchedEffect
        toast(line)
        runner.act { controller.clearToast() }
    }
    AdminHapticOn(state.done) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    val requestsAtOpen = remember(controller) { leaveRequests }
    LaunchedEffect(leaveRequests) { if (leaveRequests > requestsAtOpen) leave() }

    fun act(action: MonthPlanAction) {
        when (action) {
            is MonthPlanAction.ChooseMonth -> runner.act { controller.chooseMonth(action.month) }
            is MonthPlanAction.ChooseLength -> runner.act { controller.chooseLength(action.length) }
            is MonthPlanAction.Toggle -> runner.act { controller.toggle(action.date) }
            MonthPlanAction.AddSpecial -> addingSpecial = true
            is MonthPlanAction.RemoveSpecial -> runner.act { controller.removeSpecial(action.id) }
            MonthPlanAction.Generate -> runner.act { controller.generate() }
            MonthPlanAction.BackToForm -> runner.act { controller.backToForm() }
            MonthPlanAction.Create -> confirming = true
            MonthPlanAction.ContinueCreate -> runner.act { controller.continueCreate() }
            MonthPlanAction.Regenerate -> runner.act { controller.regenerate() }
            MonthPlanAction.OpenDrafts -> {
                runner.act { controller.finish() }
                openDrafts()
            }
            is MonthPlanAction.Edit -> {
                val target = controller.editTarget(action.service) ?: return
                editing = teamEditFor(target, action.service, photos)
            }
            MonthPlanAction.ConfirmEdit -> runner.act { controller.confirmUnsettledEdit() }
            MonthPlanAction.AcceptWaivers -> confirmingWaivers = true
            MonthPlanAction.SeeRules -> seeRules()
        }
    }

    val plan = state.plan
    Column(Modifier.fillMaxSize().background(BS.base)) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (plan == null) {
                AdminSpinner()
            } else {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReadingColumn { MonthPlanContent(plan, storedDates, photos, ::act) }
                }
            }
        }
        if (plan != null) Box(Modifier.navigationBarsPadding()) { MonthPlanBar(plan, state.solvingSince, ::act) }
    }

    if (confirming && plan != null) {
        EditConfirmDialog(
            title = MonthPlanCopy.CONFIRM_TITLE,
            message = plan.createConfirmation,
            confirm = MonthPlanCopy.CREATE,
            cancel = MonthPlanCopy.CANCEL,
            onConfirm = { runner.act { controller.create() } },
            onDismiss = { confirming = false },
        )
    }
    if (confirmingWaivers && plan != null) {
        EditConfirmDialog(
            title = ProposalEditCopy.WAIVERS_CHANGED_TITLE,
            message = PlanView.waiversMessage(plan),
            confirm = ProposalEditCopy.CREATE_ANYWAY,
            cancel = MonthPlanCopy.CANCEL,
            onConfirm = { runner.act { controller.acceptWaivers() } },
            onDismiss = { confirmingWaivers = false },
        )
    }
    if (addingSpecial && plan != null) {
        MonthSpecialSheet(
            days = plan.form.specialDays,
            add = { special -> runner.act { controller.addSpecial(special) } },
            close = { addingSpecial = false },
        )
    }
    editing?.let { team ->
        key(team) {
            // Any close: a save whose answer never came stays with the plan («Confirmar cambio», A-M2 D6).
            TeamEditSheet(team, runner) {
                runner.act { team.dismissed() }
                editing = null
            }
        }
    }
}

/**
 * The page above the bar for one [state]: the header, then the form, the solver's wait, or the plan. [openFolds] opens
 * «Equidad» and «Detalles del solver» from the start (the screenshots).
 */
@Composable
fun MonthPlanContent(
    state: MonthPlanState,
    storedDates: Set<String>,
    photos: Map<String, String>,
    act: (MonthPlanAction) -> Unit,
    openFolds: Boolean = false,
) {
    val fill = rememberPlanFill(state.solving)
    Column(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        PlanHeader(PlanView.subtitle(state)) { act(MonthPlanAction.SeeRules) }
        val plan = state.plan
        when {
            state.solving -> PlanSolving(PlanView.solvingDates(state.form))
            plan != null -> {
                state.problem?.let { PlanProblemBox(it) { act(MonthPlanAction.Generate) } }
                PlanBody(plan, state, photos, act, openFolds, fill)
            }
            else -> {
                state.problem?.let { PlanProblemBox(it) { act(MonthPlanAction.Generate) } }
                PlanForm(state.form, storedDates, act)
            }
        }
    }
}

@Composable
private fun PlanHeader(subtitle: String, seeRules: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(MonthPlanCopy.EYEBROW, style = bsLabel(11, 0.22f), color = BS.sheetTitle, modifier = Modifier.weight(1f))
            QuietChip(MonthPlanCopy.SEE_RULES, seeRules, icon = EditIcons.listChecks)
        }
        Text(MonthPlanCopy.HEADER, style = bsDisplay(28, tracking = 0.02.em), color = BS.ink, modifier = Modifier.semantics { heading() })
        Text(subtitle, style = bsBody(14), color = BS.inkMuted)
    }
}

// MARK: The form

@Composable
private fun PlanForm(form: MonthPlanForm, storedDates: Set<String>, act: (MonthPlanAction) -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(MonthPlanCopy.MONTH)
            Segments(
                form.choices.map { Segment(it, MonthCalendar.label(it, form.current)) },
                selected = form.first,
                onSelect = { act(MonthPlanAction.ChooseMonth(it)) },
            )
            Segments(
                listOf(Segment(1, MonthPlanCopy.ONE_MONTH), Segment(2, MonthPlanCopy.TWO_MONTHS)),
                selected = form.length,
                onSelect = { act(MonthPlanAction.ChooseLength(it)) },
            )
        }
        form.horizon.forEach { month ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SheetTitle(MonthPlanCopy.weekendsTitle(MonthCalendar.label(month, form.current)), hairline = true)
                Text(MonthPlanCopy.TAP_TO_REMOVE, style = bsBody(13), color = BS.inkDim)
                PlanGrid(PlanView.weekends(form, month), columns = 4) { date, modifier ->
                    PlanWeekendChip(date, form.isIncluded(date), date in storedDates, modifier) { act(MonthPlanAction.Toggle(date)) }
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(MonthPlanCopy.SPECIALS, hairline = true, count = form.specials.size.takeIf { it > 0 })
            form.specials.forEach { special -> PlanSpecialRow(special) { act(MonthPlanAction.RemoveSpecial(special.id)) } }
            if (form.canAddSpecial) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 44.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .dashedBorder(BS.accent.copy(alpha = 0.35f), 14.dp)
                        .clickable(role = Role.Button) { act(MonthPlanAction.AddSpecial) },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                ) {
                    LineIcon(LineIcons.plus, 15.dp, BS.accent)
                    Text(MonthPlanCopy.ADD_SPECIAL, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
                }
            }
        }
    }
}

/** A grid of [columns] equal cells (the iPhone's adaptive grid at the phone's width). */
@Composable
internal fun <T> PlanGrid(items: List<T>, columns: Int, cell: @Composable (T, Modifier) -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { item -> cell(item, Modifier.weight(1f)) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** One weekend date: in the plan (the day's colour) or out (dim, struck). */
@Composable
private fun PlanWeekendChip(date: String, included: Boolean, stored: Boolean, modifier: Modifier, toggle: () -> Unit) {
    val (weekday, day, _) = ServiceDay.leaf(date)
    val kind = if (MonthCalendar.weekday(date) == 0) ServiceKind.Sunday else ServiceKind.Saturday
    val tone = toneColor(kind)
    val shape = RoundedCornerShape(12.dp)
    val spoken = "${ServiceDay.longLabel(date)}, ${if (included) "en el plan" else "fuera del plan"}${if (stored) ", ya guardado" else ""}"
    Column(
        modifier
            .heightIn(min = 72.dp)
            .clip(shape)
            .background(if (included) toneWash(kind) else BS.raised.copy(alpha = 0.5f))
            .border(1.dp, if (included) tone.copy(alpha = 0.35f) else BS.ink.copy(alpha = 0.08f), shape)
            .clickable(role = Role.Button, onClick = toggle)
            .clearAndSetSemantics { contentDescription = spoken }
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
    ) {
        Text(weekday.uppercase(), style = bsLabel(10, 0.16f), color = if (included) tone else BS.inkDim)
        Text(
            day,
            style = bsDisplay(22).copy(textDecoration = if (included) null else TextDecoration.LineThrough),
            color = if (included) BS.ink else BS.inkDim,
        )
        Text(
            PlanView.chip(included, stored),
            style = bsBody(10),
            color = if (stored) BS.positive else BS.inkDim,
            maxLines = 1,
        )
    }
}

@Composable
private fun PlanSpecialRow(special: MonthPlanSpecial, remove: () -> Unit) {
    Row(
        Modifier.cardSurface(ServiceKind.Special).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MonthMiniLeaf(special.date, ServiceKind.Special)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(special.name, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(PlanView.specialLine(special), style = bsBody(13), color = BS.inkDim)
        }
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(BS.raised)
                .clickable(role = Role.Button, onClick = remove)
                .semantics { contentDescription = MonthPlanCopy.removeSpecial(special.name) },
            contentAlignment = Alignment.Center,
        ) { LineIcon(LineIcons.close, 13.dp, BS.inkMuted) }
    }
}

/**
 * «Agregar especial»: a day of the horizon, a name and «Cuenta para equidad». [add] gets the special; the form drops
 * one it cannot take (a blank name, a day out of the horizon, an eleventh).
 */
@Composable
fun MonthSpecialSheet(days: List<String>, add: (MonthPlanSpecial) -> Unit, close: () -> Unit) {
    var date by remember { mutableStateOf(days.firstOrNull().orEmpty()) }
    var name by remember { mutableStateOf("") }
    var counts by remember { mutableStateOf(false) }
    PlannerSheetFrame(title = MonthPlanCopy.SPECIAL_TITLE, onClose = close, canHide = true, cancel = MonthPlanCopy.CANCEL) {
        MonthSpecialContent(
            days = days,
            date = date,
            name = name,
            counts = counts,
            onDate = { date = it },
            onName = { name = it.take(MonthPlanForm.MAX_NAME_LENGTH) },
            onCounts = { counts = it },
            add = {
                add(MonthPlanSpecial(date = date, name = name, countsForFairness = counts))
                close()
            },
        )
    }
}

/** The special sheet's fields, apart from its window so a test can draw them. */
@Composable
fun MonthSpecialContent(
    days: List<String>,
    date: String,
    name: String,
    counts: Boolean,
    onDate: (String) -> Unit,
    onName: (String) -> Unit,
    onCounts: (Boolean) -> Unit,
    add: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PlannerFieldLabel(MonthPlanCopy.SPECIAL_DATE)
        MonthDayStrip(days, date, ServiceKind.Special, month = date.take(7), today = days.firstOrNull().orEmpty(), onPick = onDate)
        if (date.isNotEmpty()) Text(ServiceDay.longLabel(date).capitalizedFirst(), style = bsBody(15), color = BS.inkMuted)
    }
    PlannerTextBox(value = name, onChange = onName, placeholder = MonthPlanCopy.SPECIAL_NAME_HINT, description = MonthPlanCopy.SPECIAL_NAME_HINT)
    MonthSwitchRow(MonthPlanCopy.COUNTS, null, counts, onCounts)
    BrandButton(MonthPlanCopy.SPECIAL_ADD, add, enabled = name.trim().isNotEmpty() && date in days)
}

// MARK: The solver's wait, a failed solve

/**
 * The seats of a plan that lands while its wait is on screen: they fill in place, row by row on every card at once
 * ([PlanView.fill]). 1 at rest, so a plan opened later, or with the phone's animations off, is simply there.
 */
@Stable
private class PlanFill {
    var progress by mutableFloatStateOf(1f)
}

@Composable
private fun rememberPlanFill(solving: Boolean): PlanFill {
    val fill = remember { PlanFill() }
    // Emptied during the wait, so the plan's very first frame has its seats still to come.
    if (solving) SideEffect { fill.progress = 0f }
    LaunchedEffect(solving) {
        if (!solving && fill.progress < 1f) animate(0f, 1f, animationSpec = tween(FILL_MILLIS, easing = LinearEasing)) { value, _ -> fill.progress = value }
    }
    return fill
}

private const val FILL_MILLIS = 560

/** The wait: the month's cards with their dates where the plan's will be, so its seats land in them. */
@Composable
private fun PlanSolving(dates: List<String>) {
    Column(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = MonthPlanCopy.GENERATING_A11Y },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        dates.take(6).forEachIndexed { index, date ->
            if (index == 0 || dates[index - 1].take(7) != date.take(7)) SheetTitle(ServiceDay.monthHeader(date), hairline = true)
            Row(
                Modifier.cardSurface().padding(start = 16.dp, end = 14.dp, top = 14.dp, bottom = 14.dp),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                DateLeaf(date, if (MonthCalendar.weekday(date) == 0) ServiceKind.Sunday else ServiceKind.Saturday)
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SkeletonBlock(140.dp, 16.dp)
                    Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) { repeat(5) { SkeletonBlock(30.dp, 30.dp, 15.dp) } }
                    SkeletonBlock(200.dp, 12.dp)
                }
            }
        }
    }
}

@Composable
private fun PlanProblemBox(problem: MonthPlanState.SolveProblem, retry: () -> Unit) {
    AdminTintBox(BS.warning, wash = 0.08f, edge = 0.3f) {
        AdminLine(problem.line, LineIcons.warning, BS.warning)
        problem.reasons.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
        if (problem.retry) PlanQuietButton(MonthPlanCopy.TRY_AGAIN, retry)
    }
}

// MARK: The plan

@Composable
private fun PlanBody(
    plan: MonthPlanAnswer,
    state: MonthPlanState,
    photos: Map<String, String>,
    act: (MonthPlanAction) -> Unit,
    openFolds: Boolean,
    fill: PlanFill,
) {
    val foh = PlanView.fohLabels(state)
    val before = PlanView.before(state)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        PlanView.groups(state.services).forEach { (month, services) ->
            SheetTitle(ServiceDay.monthHeader("$month-01"), hairline = true, count = services.size)
            services.forEach { service ->
                PlannedServiceCard(
                    service = service,
                    unfilled = state.unfilled(service),
                    photos = photos,
                    status = PlanView.cardStatus(state, service),
                    clash = PlanView.row(state, service)?.clash,
                    fohLabels = foh,
                    edit = { act(MonthPlanAction.Edit(service)) },
                    shown = { row, rows -> PlanView.fill(row, rows, fill.progress) },
                )
            }
        }
        val notPlanned = PlanView.notPlannedLines(plan)
        if (notPlanned.isNotEmpty()) PlanNotes(MonthPlanCopy.NOT_PLANNED_TITLE, null, notPlanned)
        val unavailable = PlanView.unavailableLines(plan)
        if (unavailable.isNotEmpty()) PlanNotes(MonthPlanCopy.UNAVAILABLE_TITLE, before, unavailable)
        if (plan.fairness.isNotEmpty()) {
            PlanFold(MonthPlanCopy.FAIRNESS_TITLE, before, openFolds) {
                plan.fairness.forEach { person ->
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(person.name, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                        Text(PlanView.fairnessLines(person), style = bsBody(13), color = BS.inkMuted)
                    }
                }
            }
        }
        val details = PlanView.detailLines(plan)
        if (details.isNotEmpty()) {
            PlanFold(MonthPlanCopy.DETAILS_TITLE, before, openFolds) {
                details.forEach { Text(it, style = bsBody(13), color = BS.inkMuted) }
            }
        }
    }
}

@Composable
private fun PlanNotes(title: String, subtitle: String?, lines: List<String>) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle(title, hairline = true, count = lines.size)
        subtitle?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        lines.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
    }
}

@Composable
private fun PlanFold(title: String, subtitle: String?, startOpen: Boolean, content: @Composable () -> Unit) {
    var open by remember { mutableStateOf(startOpen) }
    Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                SheetTitle(title)
                subtitle?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
            }
            LineIcon(LineIcons.chevronDown, 13.dp, BS.inkDim, Modifier.rotate(if (open) 180f else 0f))
        }
        if (open) content()
    }
}

/**
 * One planned service: the date leaf, the label, the team by section with faces, the empty places, and at its right
 * «Editar» (while the proposal can change), «No se creará», a create's word, or a spinner. A service that will not be
 * created still shows the team the solver gave it, dimmed.
 */
@Composable
fun PlannedServiceCard(
    service: PlannedService,
    unfilled: List<String>,
    photos: Map<String, String>,
    status: PlanView.CardStatus?,
    clash: String?,
    fohLabels: Set<String>,
    edit: () -> Unit,
    /** How visible the people of a seat row are, by its place among the card's rows; read while drawing. */
    shown: (row: Int, rows: Int) -> Float = { _, _ -> 1f },
) {
    val sections = PlannedRoles.sections(service, unfilled, fohLabels)
    Column(
        Modifier
            .alpha(if (service.planned) 1f else 0.55f)
            .cardSurface(service.tone)
            .padding(start = 16.dp, end = 14.dp, top = 14.dp, bottom = 14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            DateLeaf(service.date, service.tone)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(service.service.uppercase(), style = bsDisplay(17, tracking = 0.02.em), color = BS.ink, maxLines = 2)
                if (sections.isNotEmpty()) Text(PlanView.countLine(service, unfilled), style = bsBody(13), color = BS.inkDim)
            }
            when (status) {
                PlanView.CardStatus.Edit -> Row(
                    Modifier
                        .clip(CircleShape)
                        .background(BS.accent.copy(alpha = 0.12f))
                        .clickable(role = Role.Button, onClick = edit)
                        .semantics { contentDescription = MonthPlanCopy.editService(service.service) }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    LineIcon(MonthIcons.pencil, 11.dp, BS.accent)
                    Text(ProposalEditCopy.EDIT, style = bsBody(13, BodyWeight.Semibold), color = BS.accent)
                }
                PlanView.CardStatus.NotCreated -> PlanPill(MonthPlanCopy.NOT_CREATED, BS.inkDim)
                is PlanView.CardStatus.Row -> PlanPill(status.word, planTone(status.tone))
                PlanView.CardStatus.Creating -> CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp)
                null -> Unit
            }
        }
        val rows = sections.sumOf { it.rows.size }
        sections.forEachIndexed { i, section ->
            val before = sections.take(i).sumOf { it.rows.size }
            PlanRoleSection(section, photos) { row -> shown(before + row, rows) }
        }
        clash?.let { Text(it, style = bsBody(13), color = BS.negative) }
    }
}

@Composable
private fun planTone(tone: PlanView.Tone): Color = when (tone) {
    PlanView.Tone.Positive -> BS.positive
    PlanView.Tone.Negative -> BS.negative
    PlanView.Tone.Warning -> BS.warning
}

@Composable
private fun PlanPill(text: String, color: Color) {
    Text(
        text.uppercase(),
        style = bsLabel(11),
        color = color,
        maxLines = 1,
        softWrap = false,
        modifier = Modifier.clip(CircleShape).background(color.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 4.dp),
    )
}

/** One section of a planned team: its name over a hairline, then one row per seat with the seat first. */
@Composable
private fun PlanRoleSection(section: PlannedRoles.Section, photos: Map<String, String>, shown: (row: Int) -> Float) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LineIcon(SeatGlyph.forSection(section.id), 12.dp, BS.inkDim)
            Text(section.title.uppercase(), style = bsLabel(10, 0.18f), color = BS.inkDim)
            Box(Modifier.weight(1f).height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        }
        section.rows.forEachIndexed { i, row -> PlanRoleLine(row, section.id, photos) { shown(i) } }
    }
}

@Composable
private fun PlanRoleLine(row: PlannedRoles.Row, section: String, photos: Map<String, String>, shown: () -> Float) {
    val spoken = PlanView.accessibility(row)
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            row.label,
            style = bsBody(13, BodyWeight.Semibold),
            color = BS.inkMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.width(62.dp).padding(top = 6.dp),
        )
        FlowRow(Modifier.weight(1f).graphicsLayer { alpha = shown() }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val badge = if (section == "voces") null else SeatGlyph.forSeat(row.label, section)
            row.people.forEach { name ->
                Row(Modifier.padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TeamFace(name, photos[name], 28.dp, badge = badge)
                    Text(name, style = bsBody(14, BodyWeight.Semibold), color = BS.ink, maxLines = 1)
                }
            }
            repeat(row.open) {
                Row(Modifier.padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(28.dp).dashedBorder(BS.warning, 14.dp))
                    Text(MonthPlanCopy.OPEN_SEAT, style = bsBody(14), color = BS.warning, maxLines = 1)
                }
            }
        }
    }
}

// MARK: The bar

/**
 * The bottom bar for one [state]: the count and «Generar», the wait (with how long it has been, from [solvingSince]), the
 * plan's actions, or the create's outcome.
 */
@Composable
fun MonthPlanBar(state: MonthPlanState, solvingSince: Long? = null, act: (MonthPlanAction) -> Unit) {
    Column(Modifier.fillMaxWidth().background(BS.card)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
        Column(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when (val bar = PlanView.bar(state)) {
                PlanView.Bar.Solving -> PlanWaiting(MonthPlanCopy.GENERATING, solvingSince)
                is PlanView.Bar.Form -> Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(bar.countLine, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1, modifier = Modifier.weight(1f))
                    PlanPillButton(MonthPlanCopy.GENERATE, enabled = bar.canGenerate) { act(MonthPlanAction.Generate) }
                }
                PlanView.Bar.Creating -> PlanWaiting(MonthPlanCopy.CREATING)
                is PlanView.Bar.Done -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(bar.line, style = bsBody(15, BodyWeight.Semibold), color = BS.positive, maxLines = 2, modifier = Modifier.weight(1f))
                    PlanPillButton(MonthPlanCopy.SEE_DRAFTS) { act(MonthPlanAction.OpenDrafts) }
                }
                is PlanView.Bar.Again -> PlanTwoButtons(listOf(bar.line), MonthPlanCopy.GENERATE_AGAIN to MonthPlanAction.Regenerate, MonthPlanCopy.CONTINUE to MonthPlanAction.ContinueCreate, act)
                is PlanView.Bar.Regenerate -> PlanTwoButtons(listOf(bar.line), MonthPlanCopy.SEE_DRAFTS to MonthPlanAction.OpenDrafts, MonthPlanCopy.GENERATE_AGAIN to MonthPlanAction.Regenerate, act)
                PlanView.Bar.WaiversChanged -> PlanTwoButtons(
                    listOf(ProposalEditCopy.WAIVERS_CHANGED),
                    MonthPlanCopy.GENERATE_AGAIN to MonthPlanAction.Regenerate,
                    ProposalEditCopy.CREATE_ANYWAY to MonthPlanAction.AcceptWaivers,
                    act,
                )
                is PlanView.Bar.Plan -> {
                    bar.lines.forEach { Text(it, style = bsBody(14), color = BS.warning) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        PlanQuietButton(MonthPlanCopy.CHANGE_DATES) { act(MonthPlanAction.BackToForm) }
                        Spacer(Modifier.weight(1f).width(8.dp))
                        when (val primary = bar.primary) {
                            PlanView.Primary.Generate -> PlanPillButton(MonthPlanCopy.GENERATE_AGAIN) { act(MonthPlanAction.Generate) }
                            PlanView.Primary.Confirming -> PlanWaiting(MonthPlanCopy.CONFIRMING)
                            PlanView.Primary.ConfirmEdit -> PlanPillButton(ProposalEditCopy.CONFIRM_UNSETTLED) { act(MonthPlanAction.ConfirmEdit) }
                            is PlanView.Primary.Create -> PlanPillButton(primary.label) { act(MonthPlanAction.Create) }
                            null -> Unit
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PlanTwoButtons(
    lines: List<String>,
    quiet: Pair<String, MonthPlanAction>,
    pill: Pair<String, MonthPlanAction>,
    act: (MonthPlanAction) -> Unit,
) {
    lines.forEach { Text(it, style = bsBody(14), color = BS.warning) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        PlanQuietButton(quiet.first) { act(quiet.second) }
        Spacer(Modifier.weight(1f).width(8.dp))
        PlanPillButton(pill.first) { act(pill.second) }
    }
}

/** [since]: the wait counts its time, and says under it what to expect. TalkBack reads the seconds only when asked. */
@Composable
private fun PlanWaiting(text: String, since: Long? = null) {
    Row(Modifier.defaultMinSize(minHeight = 50.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CircularProgressIndicator(Modifier.size(18.dp), color = BS.accent, strokeWidth = 2.dp)
        if (since == null) {
            Text(text, style = bsBody(15), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        } else {
            val now by produceState(System.currentTimeMillis(), since) {
                while (true) {
                    delay(1_000)
                    value = System.currentTimeMillis()
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(text, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1)
                    SteadyDigits(PlanView.elapsed(since, now), bsBody(15, BodyWeight.Semibold), BS.ink)
                }
                Text(PlanView.waitLine(since, now), style = bsBody(13), color = BS.inkMuted, modifier = Modifier.announced())
            }
        }
    }
}

/** The bar's main action: an accent capsule, 50dp tall. */
@Composable
internal fun PlanPillButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(17, BodyWeight.Semibold),
        color = BS.base,
        maxLines = 1,
        softWrap = false,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .alpha(if (enabled) 1f else 0.4f)
            .defaultMinSize(minHeight = 50.dp)
            .clip(CircleShape)
            .background(BS.accent)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 24.dp, vertical = 14.dp),
    )
}

/** The bar's second action: an accent outline, 44dp tall. */
@Composable
internal fun PlanQuietButton(text: String, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(15, BodyWeight.Semibold),
        color = BS.accent,
        maxLines = 1,
        softWrap = false,
        modifier = Modifier
            .defaultMinSize(minHeight = 44.dp)
            .clip(CircleShape)
            .border(1.dp, BS.accent.copy(alpha = 0.35f), CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 11.dp),
    )
}

// MARK: Pieces shared with «Editar mes»

/** A 42dp date leaf for lists and date strips; [selected] fills its top in the day's colour. */
@Composable
internal fun MonthMiniLeaf(date: String, kind: ServiceKind, selected: Boolean = false) {
    val (weekday, day, _) = ServiceDay.leaf(date)
    val tone = toneColor(kind)
    val shape = RoundedCornerShape(8.dp)
    Column(
        Modifier
            .width(42.dp)
            .clip(shape)
            .background(BS.base.copy(alpha = 0.6f))
            .border(if (selected) 2.dp else 1.dp, if (selected) tone else BS.ink.copy(alpha = 0.10f), shape)
            .clearAndSetSemantics { contentDescription = ServiceDay.longLabel(date) },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            weekday.uppercase(),
            style = bsLabel(9, 0.12f),
            color = if (selected) BS.base else tone,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().background(if (selected) tone else toneWash(kind)).padding(vertical = 2.dp),
        )
        Text(day, style = bsDisplay(20), color = BS.ink, modifier = Modifier.padding(vertical = 4.dp))
    }
}

/**
 * A row of [MonthMiniLeaf]s that scrolls sideways, the chosen one filled; under a day of another month than [month]
 * its month's short name («ene»). [enabled] false dims it and ignores taps.
 */
@Composable
internal fun MonthDayStrip(
    days: List<String>,
    selected: String,
    kind: ServiceKind,
    month: String,
    today: String,
    enabled: Boolean = true,
    onPick: (String) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.45f).horizontalScroll(rememberScrollState()).padding(vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        days.forEach { day ->
            Column(
                Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = enabled, role = Role.Button) { onPick(day) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                MonthMiniLeaf(day, kind, selected = day == selected)
                val tag = if (day.take(7) == month) " " else MonthCalendar.label(day.take(7), today.take(7)).take(3).lowercase()
                Text(tag, style = bsBody(10), color = BS.inkDim)
            }
        }
    }
}

/** A switch with its title and an optional line under it («Cuenta para equidad»). */
@Composable
internal fun MonthSwitchRow(title: String, detail: String?, checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true, tone: Color = BS.accent) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            detail?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedThumbColor = BS.base,
                checkedTrackColor = tone,
                uncheckedThumbColor = BS.inkMuted,
                uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
                uncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
            ),
        )
    }
}
