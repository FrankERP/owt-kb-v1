@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.owtbackstage.app.ui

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
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import com.owtbackstage.core.AvailabilityAnswer
import com.owtbackstage.core.AvailabilityApplyBody
import com.owtbackstage.core.AvailabilityConfirm
import com.owtbackstage.core.AvailabilityController
import com.owtbackstage.core.AvailabilityCopy
import com.owtbackstage.core.AvailabilityFallback
import com.owtbackstage.core.AvailabilityKept
import com.owtbackstage.core.AvailabilityMark
import com.owtbackstage.core.AvailabilityOpen
import com.owtbackstage.core.AvailabilityOption
import com.owtbackstage.core.AvailabilityOverview
import com.owtbackstage.core.AvailabilitySeat
import com.owtbackstage.core.AvailabilityTone
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.AvailabilityLens as TeamLens
import com.owtbackstage.core.AvailabilityScreen as TeamLogic
import com.owtbackstage.core.AvailabilitySheet as TeamSheet

// «Disponibilidad del equipo» (the iPhone's AvailabilityViews.swift and AvailabilitySheets.swift, ADR-0091 A-M5): one
// read, three lenses. «Conflictos» (what needs a decision: the solver's proposal with «Aplicar», «Otras opciones», the
// fallbacks that break a rule, «Mantener así», what stays so, what was applied, «Revisar ahora»), «Fechas» (each service:
// who is on it and who cannot) and «Personas» (each person: where they serve and what they marked). The phone shows,
// the server judges: every option, rule line and refusal is the server's, and «Aplicar» sends the option back exactly as
// it was drawn. The read, the writes and every filter live in core's AvailabilityController.kt.
//
// As Conversation.kt says, [TeamAvailabilityScreen] takes its controller and an [AdminRunner], collects the StateFlow and
// hands every suspend call to the runner; the lenses' and sheets' contents take plain values and an action, so a test can
// draw them. The view's own flags (the filters, the search, «Ver los N», «Ver N opciones más», S2's «sent») live here.
// (MyAvailabilityScreen.kt has its own `AvailabilityLens` and `AvailabilitySheet`: core's are imported as TeamLens and
// TeamSheet.)

// MARK: The entry

/** «Disponibilidad» on the Admin tab, after «Reglas del planeador». Static on purpose (D10): no count, never «sin conflictos». */
@Composable
fun TeamAvailabilityOption(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.calendarMinus, tint = BS.accent, title = AvailabilityCopy.TITLE, subtitle = AvailabilityCopy.ENTRY_SUBTITLE, onClick = onClick)
}

// MARK: The screen

/** What the lenses and sheets ask the screen for. */
internal sealed interface TeamAvailabilityAction {
    data class Apply(val body: AvailabilityApplyBody, val service: String) : TeamAvailabilityAction
    data class Keep(val conflict: AvailabilityOpen) : TeamAvailabilityAction
    data class Undo(val kept: AvailabilityKept) : TeamAvailabilityAction
    data class Check(val id: String) : TeamAvailabilityAction
    data class Open(val sheet: TeamSheet) : TeamAvailabilityAction
    data class Lens(val lens: TeamLens) : TeamAvailabilityAction
    data object Sweep : TeamAvailabilityAction
    data object Load : TeamAvailabilityAction
    data object DismissTop : TeamAvailabilityAction
    data object SeeProposal : TeamAvailabilityAction
    data object Close : TeamAvailabilityAction
}

/**
 * «Disponibilidad del equipo», pushed from the Admin tab or from a push to `/admin?panel=disponibilidad`, under the
 * app's top bar. [controller] is made once per visit (a new visit opens «Conflictos»):
 * `AvailabilityController(AvailabilityController.Calls.live(api, app))`. «Abrir el servicio» opens the existing
 * «Editar equipo» sheet over [teamEditFor] (`TeamEditController(roleId, date, TeamEditController.Calls.live(api, app,
 * drafts))`, one per opening); a save there rereads. Nothing on this screen is ever unsaved, so back needs no question:
 * [leave] is the host's pop, not called from here. Toasts go out through [toast].
 */
@Composable
fun TeamAvailabilityScreen(
    controller: AvailabilityController,
    runner: AdminRunner,
    toast: (String) -> Unit,
    teamEditFor: (roleId: String, date: String) -> TeamEditController,
    @Suppress("UNUSED_PARAMETER") leave: () -> Unit,
) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    var allApplied by rememberSaveable(controller) { mutableStateOf(false) }
    var datesFilter by rememberSaveable(controller) { mutableStateOf(TeamLogic.DatesFilter.All) }
    var peopleFilter by rememberSaveable(controller) { mutableStateOf(TeamLogic.PeopleFilter.All) }
    var peopleQuery by rememberSaveable(controller) { mutableStateOf("") }
    var started by remember(controller) { mutableStateOf(false) }

    LaunchedEffect(controller) { if (controller.state.value.answer == null) runner.act { controller.load() } }
    // Back from the background (at most once a minute, the controller's rule); the first start is the load above.
    LifecycleStartEffect(controller) {
        if (started) runner.act { controller.foreground() } else started = true
        onStopOrDispose {}
    }
    LaunchedEffect(state.toast) {
        val line = state.toast ?: return@LaunchedEffect
        toast(line)
        controller.clearToast()
    }
    AdminHapticOn(state.successes) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    AdminHapticOn(state.refusals) { haptics.performHapticFeedback(HapticFeedbackType.Reject) }
    AdminHapticOn(state.failures) { haptics.performHapticFeedback(HapticFeedbackType.Reject) }

    fun act(action: TeamAvailabilityAction) {
        when (action) {
            is TeamAvailabilityAction.Apply -> runner.act { controller.apply(action.body, action.service) }
            is TeamAvailabilityAction.Keep -> runner.act { controller.keep(action.conflict) }
            is TeamAvailabilityAction.Undo -> runner.act { controller.undo(action.kept) }
            is TeamAvailabilityAction.Check -> runner.act { controller.check(action.id) }
            is TeamAvailabilityAction.Open -> controller.open(action.sheet)
            is TeamAvailabilityAction.Lens -> controller.choose(action.lens)
            TeamAvailabilityAction.Sweep -> runner.act { controller.sweep() }
            TeamAvailabilityAction.Load -> runner.act { controller.load() }
            TeamAvailabilityAction.DismissTop -> controller.dismissTop()
            TeamAvailabilityAction.SeeProposal -> controller.seeProposal()
            TeamAvailabilityAction.Close -> controller.closeSheet()
        }
    }

    val answer = state.answer
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 2.dp).defaultMinSize(minHeight = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(AvailabilityCopy.TITLE, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f).semantics { heading() })
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { act(TeamAvailabilityAction.Open(TeamSheet.More)) }
                    .semantics { contentDescription = "Más" },
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.more, 20.dp, BS.ink) }
        }
        when (val phase = state.phase) {
            AvailabilityController.Phase.Loading -> Column(
                Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                CircularProgressIndicator(Modifier.size(28.dp), color = BS.accent, strokeWidth = 2.dp)
                Text(AvailabilityCopy.LOADING, style = bsBody(15), color = BS.inkDim, modifier = Modifier.padding(top = 12.dp))
            }
            is AvailabilityController.Phase.Failed -> TeamAvailabilityNoData(TeamLogic.failedDetail(phase.line)) { act(TeamAvailabilityAction.Load) }
            AvailabilityController.Phase.Ready -> if (answer != null) {
                TeamAvailabilityHeader(state, answer, ::act)
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    AdminPullToRefresh(start = { done -> runner.perform({ controller.load() }) { done() } }) {
                        ReadingColumn {
                            Column(
                                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
                                verticalArrangement = Arrangement.spacedBy(22.dp),
                            ) {
                                when (state.lens) {
                                    TeamLens.Conflicts -> TeamAvailabilityConflicts(state, answer, allApplied, { allApplied = true }, ::act)
                                    TeamLens.Dates -> TeamAvailabilityDates(answer, datesFilter, { datesFilter = it }, ::act)
                                    TeamLens.People -> TeamAvailabilityPeople(answer, peopleQuery, { peopleQuery = it }, peopleFilter, { peopleFilter = it }, ::act)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    when (val sheet = state.sheet) {
        is TeamSheet.Options -> TeamAvailabilitySheetFrame(onDismiss = { act(TeamAvailabilityAction.Close) }, foot = {
            RulesQuiet(AvailabilityCopy.OPEN_SERVICE, { act(TeamAvailabilityAction.Open(TeamSheet.Team(sheet.conflict.key.roleId, sheet.conflict.key.date))) })
            Spacer(Modifier.weight(1f))
            TeamCapsuleButton("Cancelar", { act(TeamAvailabilityAction.Close) })
        }) {
            TeamAvailabilityOptionsContent(state, sheet.conflict, ::act)
        }
        is TeamSheet.Confirm -> TeamAvailabilityConfirmHost(controller, runner, state, sheet.confirm)
        is TeamSheet.Service -> {
            val service = answer?.overview?.services?.firstOrNull { it.roleId == sheet.roleId }
            TeamAvailabilitySheetFrame(onDismiss = { act(TeamAvailabilityAction.Close) }, foot = {
                if (service?.editable == true) {
                    RulesQuiet(AvailabilityCopy.OPEN_SERVICE, { act(TeamAvailabilityAction.Open(TeamSheet.Team(service.roleId, service.date))) })
                }
                Spacer(Modifier.weight(1f))
                TeamCapsuleButton("Cerrar", { act(TeamAvailabilityAction.Close) })
            }) {
                if (answer != null && service != null) {
                    TeamAvailabilityServiceContent(answer, service, ::act)
                } else {
                    TeamAvailabilityHeading(null, "Servicio")
                    Text(TeamLogic.SERVICE_GONE, style = bsBody(15), color = BS.inkMuted)
                }
            }
        }
        is TeamSheet.Person -> if (answer != null) {
            TeamAvailabilitySheetFrame(onDismiss = { act(TeamAvailabilityAction.Close) }, foot = {
                Spacer(Modifier.weight(1f))
                TeamCapsuleButton("Cerrar", { act(TeamAvailabilityAction.Close) })
            }) {
                TeamAvailabilityPersonContent(answer, sheet.token, ::act)
            }
        }
        is TeamSheet.Team -> {
            val team = remember(sheet.id) { teamEditFor(sheet.roleId, sheet.date) }
            val closedAtOpen = remember(team) { team.state.value.closed }
            TeamEditSheet(team, runner) {
                // A landed save closes the editor: the screen reads again (the iPhone's `onSaved`).
                val saved = team.state.value.closed > closedAtOpen
                controller.closeSheet()
                if (saved) runner.act { controller.load() }
            }
        }
        TeamSheet.More -> TeamAvailabilitySheetFrame(onDismiss = { act(TeamAvailabilityAction.Close) }, foot = {
            Spacer(Modifier.weight(1f))
            TeamCapsuleButton("Cerrar", { act(TeamAvailabilityAction.Close) })
        }) {
            TeamAvailabilityMoreContent(state, ::act)
        }
        TeamSheet.Legend -> TeamAvailabilitySheetFrame(onDismiss = { act(TeamAvailabilityAction.Close) }, foot = {
            Spacer(Modifier.weight(1f))
            TeamCapsuleButton("Cerrar", { act(TeamAvailabilityAction.Close) })
        }) {
            TeamAvailabilityHeading(null, TeamLogic.LEGEND_TITLE)
            TeamAvailabilityLegend()
        }
        null -> Unit
    }
}

/** Level 1 of UX §9: nothing below the header, never «sin conflictos». */
@Composable
internal fun TeamAvailabilityNoData(detail: String?, retry: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().padding(16.dp).clip(shape).background(BS.card).border(1.dp, BS.negative.copy(alpha = 0.5f), shape).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(AvailabilityCopy.NO_DATA, style = bsDisplay(26), color = BS.negative)
        Text(AvailabilityCopy.LOAD_FAILED, style = bsBody(16), color = BS.ink)
        detail?.let { Text(it, style = bsBody(14), color = BS.inkDim) }
        BrandButton(AvailabilityCopy.RETRY, retry, Modifier.padding(top = 4.dp))
    }
}

/** The pinned status line (always from the read), the lenses and the stale strip (UX §3, §9 level 3). */
@Composable
internal fun TeamAvailabilityHeader(state: AvailabilityController.State, answer: AvailabilityAnswer, act: (TeamAvailabilityAction) -> Unit) {
    val status = TeamLogic.status(state, answer)
    val headTone = if (status.negative) BS.negative else BS.positive
    val tailTone = if (answer.blocked != null) BS.negative else BS.inkMuted
    Column(Modifier.fillMaxWidth().background(BS.base)) {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = headTone, fontWeight = FontWeight.Bold)) { append(status.head) }
                        withStyle(SpanStyle(color = tailTone)) { append(status.tail) }
                    },
                    style = bsBody(15),
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (state.refreshing) CircularProgressIndicator(Modifier.size(14.dp), color = BS.inkMuted, strokeWidth = 2.dp)
            }
            Segments(
                TeamLogic.lenses(state, answer).map { (lens, label, count) -> Segment(lens, label, count) },
                state.lens,
                { act(TeamAvailabilityAction.Lens(it)) },
            )
            TeamLogic.staleLine(state)?.let { line ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(BS.warning.copy(alpha = 0.12f))
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(line, style = bsBody(14), color = BS.ink, modifier = Modifier.weight(1f))
                    RulesQuiet(AvailabilityCopy.RETRY, { act(TeamAvailabilityAction.Load) }, tone = BS.warning)
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    }
}

// MARK: D1 «Conflictos»

/** «Conflictos»: the top line, unknown writes without a card, the proposals (or the bare list), what stays so, what was applied, «Revisar ahora». */
@Composable
internal fun ColumnScope.TeamAvailabilityConflicts(
    state: AvailabilityController.State,
    answer: AvailabilityAnswer,
    allApplied: Boolean,
    showAllApplied: () -> Unit,
    act: (TeamAvailabilityAction) -> Unit,
) {
    state.strips[AvailabilityController.TOP]?.let { top ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { TeamAvailabilityStrip(top, state, AvailabilityController.TOP, act) }
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { act(TeamAvailabilityAction.DismissTop) }
                    .semantics { contentDescription = "Cerrar" },
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.close, 14.dp, BS.inkDim) }
        }
    }
    TeamLogic.orphanUnknowns(state, answer).forEach { id -> TeamAvailabilityUnknown(state, id, act) }
    val blocked = answer.blockedMessage
    if (blocked != null) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetTitle("Conflictos", hairline = true, count = state.bareConflicts.size)
            TeamStrip(TeamLogic.blockedLine(blocked), BS.negative)
            if (state.bareConflicts.isEmpty()) Text(AvailabilityCopy.EMPTY_CONFLICTS, style = bsBody(15), color = BS.inkMuted)
            state.bareConflicts.forEach { bare ->
                val person = answer.people[bare.marked.person]
                val (_, day, month) = ServiceDay.leaf(bare.service.date)
                Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Face(person?.name ?: "", person?.photo, 36.dp)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(
                                buildAnnotatedString {
                                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(person?.name ?: AvailabilityCopy.NOBODY) }
                                    append(" marcó ")
                                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("$day $month") }
                                    append(" como no disponible")
                                },
                                style = bsBody(15),
                                color = BS.ink,
                            )
                            Text(bare.service.service, style = bsBody(13), color = BS.inkDim)
                            bare.marked.note?.let { TeamAvailabilityNote(it, 3) }
                        }
                    }
                    if (bare.service.editable) {
                        RulesQuiet(AvailabilityCopy.OPEN_SERVICE, { act(TeamAvailabilityAction.Open(TeamSheet.Team(bare.service.roleId, bare.service.date))) })
                    }
                }
            }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetTitle("Propuestas de reemplazo", hairline = true, count = answer.open.size)
            if (answer.open.isEmpty()) {
                Row(Modifier.cardSurface().padding(14.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LineIcon(LineIcons.check, 16.dp, BS.positive, Modifier.padding(top = 2.dp))
                    Text(AvailabilityCopy.EMPTY_CONFLICTS, style = bsBody(15), color = BS.inkMuted)
                }
            } else {
                Text(AvailabilityCopy.LEDE, style = bsBody(14), color = BS.inkDim)
                answer.open.forEach { conflict -> TeamAvailabilityConflictCard(state, answer, conflict, act) }
                if (state.anyUnchecked) Text(AvailabilityCopy.UNCHECKED_FOOT, style = bsBody(13), color = BS.inkDim)
            }
        }
    }
    if (answer.kept.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle("Se quedan así", hairline = true, count = answer.kept.size)
            answer.kept.forEach { row ->
                val person = answer.people[row.key.person]
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Face(person?.name ?: "", person?.photo, 32.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(AvailabilityCopy.keptRow(person?.name ?: AvailabilityCopy.NOBODY, row.service), style = bsBody(15), color = BS.ink)
                        row.note?.let { TeamAvailabilityNote(it, 2) }
                        (state.strips[row.id] as? AvailabilityController.Strip.Refused)?.let { Text(it.line, style = bsBody(13), color = BS.negative) }
                    }
                    TeamAvailabilityWriteButton("Deshacer", busy = state.busy == row.id, enabled = state.canWrite(row.id)) { act(TeamAvailabilityAction.Undo(row)) }
                }
            }
        }
    }
    if (answer.applied.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle("Aplicados · últimos 30 días", hairline = true, count = answer.applied.size)
            Text(AvailabilityCopy.APPLIED_LEDE, style = bsBody(13), color = BS.inkDim)
            TeamLogic.appliedShown(answer, allApplied).forEach { row ->
                Column(Modifier.padding(vertical = 4.dp).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(row.service, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                    row.seats.forEach { seat ->
                        Text(TeamLogic.appliedSeat(seat), style = bsBody(14), color = if (seat.toName == null) BS.warning else BS.inkMuted)
                    }
                }
            }
            TeamLogic.moreApplied(answer, allApplied)?.let { RulesQuiet(it, showAllApplied) }
        }
    }
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val sweeping = state.busy == AvailabilityController.SWEEP
        val shape = RoundedCornerShape(14.dp)
        Row(
            Modifier
                .fillMaxWidth()
                .alpha(if (state.canSweep || sweeping) 1f else 0.4f)
                .clip(shape)
                .border(1.dp, BS.accent.copy(alpha = 0.3f), shape)
                .clickable(enabled = state.canSweep, role = Role.Button) { act(TeamAvailabilityAction.Sweep) }
                .defaultMinSize(minHeight = 50.dp)
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (sweeping) CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp) else LineIcon(LineIcons.refresh, 16.dp, BS.accent)
            Text(TeamLogic.sweepLabel(state), style = bsBody(16, BodyWeight.Semibold), color = BS.accent)
        }
        Text(AvailabilityCopy.SWEEP_HINT, style = bsBody(13), color = BS.inkDim)
        state.sweepLine?.let { Text(it, style = bsBody(14), color = BS.negative) }
    }
}

/** A conflict card (UX §4.1): head, note, the proposal or the fallbacks or the reason, and the card's line. */
@Composable
private fun TeamAvailabilityConflictCard(state: AvailabilityController.State, answer: AvailabilityAnswer, conflict: AvailabilityOpen, act: (TeamAvailabilityAction) -> Unit) {
    var moreFallbacks by remember(conflict.id) { mutableStateOf(false) }
    val person = answer.person(conflict.key.person)
    val busy = state.busy == conflict.id
    val canWrite = state.canWrite(conflict.id)
    Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Face(person?.name ?: "", person?.photo, 40.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(person?.name ?: AvailabilityCopy.NOBODY, style = bsBody(17, BodyWeight.Semibold), color = BS.ink)
                Text(TeamLogic.cannotLine(conflict), style = bsBody(14), color = BS.inkMuted)
            }
            TeamAvailabilityStatePill(conflict.published)
        }
        conflict.note?.let { TeamAvailabilityNote(it, 3) }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        val serviceAndKeep: @Composable () -> Unit = {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                RulesQuiet(AvailabilityCopy.OPEN_SERVICE, { act(TeamAvailabilityAction.Open(TeamSheet.Team(conflict.key.roleId, conflict.key.date))) })
                TeamAvailabilityWriteButton(AvailabilityCopy.KEEP, busy = busy, enabled = canWrite) { act(TeamAvailabilityAction.Keep(conflict)) }
            }
        }
        when (val body = TeamLogic.cardBody(conflict)) {
            is TeamLogic.CardBody.Proposal -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                TeamEyebrow("Propuesta")
                TeamAvailabilitySeatRows(body.option.seats, answer)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TeamAvailabilityWriteButton("Aplicar", primary = true, busy = busy, enabled = canWrite, modifier = Modifier.weight(1f)) {
                        act(TeamAvailabilityAction.Apply(AvailabilityApplyBody.of(conflict, body.option), conflict.service))
                    }
                    RulesQuiet(body.moreLabel, { act(TeamAvailabilityAction.Open(TeamSheet.Options(conflict))) })
                }
            }
            is TeamLogic.CardBody.Fallbacks -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(AvailabilityCopy.FALLBACK_INTRO, style = bsBody(14), color = BS.warning)
                TeamLogic.fallbacksShown(body.fallbacks, moreFallbacks).forEach { fallback ->
                    TeamAvailabilityFallback(answer, fallback, canWrite) { act(TeamAvailabilityAction.Open(TeamLogic.confirm(answer, conflict, fallback))) }
                }
                TeamLogic.moreFallbacks(body.fallbacks)?.takeIf { !moreFallbacks }?.let { RulesQuiet(it, { moreFallbacks = true }) }
                serviceAndKeep()
            }
            is TeamLogic.CardBody.NoProposal -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                body.none?.let { none ->
                    Text(TeamLogic.noneSeats(none), style = bsBody(14), color = BS.inkMuted)
                    Text(none.message, style = bsBody(15), color = BS.negative)
                }
                serviceAndKeep()
            }
        }
        state.strips[conflict.id]?.let { TeamAvailabilityStrip(it, state, conflict.id, act) }
    }
}

/** One fallback: its seats, «Rompe · N» with the server's lines, «Aplicar de todos modos» (asks first, in S2). */
@Composable
private fun TeamAvailabilityFallback(answer: AvailabilityAnswer, fallback: AvailabilityFallback, enabled: Boolean, confirm: () -> Unit) {
    val warning = BS.warning
    Column(
        Modifier.fillMaxWidth().drawBehind { drawRect(warning, size = Size(2.dp.toPx(), size.height)) }.padding(start = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        TeamAvailabilitySeatRows(fallback.seats, answer)
        TeamAvailabilityBreaks(fallback.breaks.map { it.line }, 14)
        RulesQuiet("Aplicar de todos modos", confirm, tone = BS.warning, enabled = enabled)
    }
}

@Composable
private fun TeamAvailabilityBreaks(lines: List<String>, size: Int) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TeamEyebrow(TeamLogic.breaks(lines.size), BS.warning)
        lines.forEach { line ->
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.padding(top = 7.dp).size(6.dp).clip(CircleShape).background(BS.warning))
                Text(line, style = bsBody(size), color = BS.ink)
            }
        }
    }
}

/** A card's line (or the top's): the refusal, «No sabemos si se guardó.» · «Comprobar», or «Ya no está pendiente.». */
@Composable
private fun TeamAvailabilityStrip(strip: AvailabilityController.Strip, state: AvailabilityController.State, id: String, act: (TeamAvailabilityAction) -> Unit) {
    when (strip) {
        is AvailabilityController.Strip.Refused -> TeamStrip(strip.line, BS.negative)
        is AvailabilityController.Strip.Settled -> TeamStrip(strip.line, BS.positive)
        AvailabilityController.Strip.Unknown -> if (id == AvailabilityController.TOP) TeamStrip(AvailabilityCopy.UNKNOWN, BS.warning) else TeamAvailabilityUnknown(state, id, act)
    }
}

/** «No sabemos si se guardó.» · «Comprobar». */
@Composable
private fun TeamAvailabilityUnknown(state: AvailabilityController.State, id: String, act: (TeamAvailabilityAction) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.warning.copy(alpha = 0.12f)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(AvailabilityCopy.UNKNOWN, style = bsBody(14, BodyWeight.Semibold), color = BS.warning, modifier = Modifier.weight(1f))
        RulesQuiet(
            AvailabilityCopy.CHECK,
            { act(TeamAvailabilityAction.Check(id)) },
            tone = BS.warning,
            enabled = state.checking == null && state.busy == null,
            busy = state.checking == id,
        )
    }
}

// MARK: Pieces shared by the lenses and the sheets

/** An option's seats: «Lead → (face) Marisela  pasa de BGV», «Bass → ( ╌ ) queda vacío». [emphasize]: S1's differing rows. */
@Composable
private fun TeamAvailabilitySeatRows(seats: List<AvailabilitySeat>, answer: AvailabilityAnswer, emphasize: Set<String>? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        seats.forEach { seat ->
            val strong = emphasize?.contains(seat.rowId) ?: true
            Row(
                Modifier.semantics(mergeDescendants = true) { contentDescription = TeamLogic.seatLabel(answer, seat) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(seat.seat, style = bsBody(14), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(64.dp))
                Text("→", style = bsBody(14), color = BS.inkDim)
                val token = seat.to
                if (token != null) {
                    val person = answer.people[token]
                    TeamFace(person?.name ?: "", person?.photo, 28.dp, entering = true)
                    Text(
                        person?.name ?: AvailabilityCopy.NOBODY,
                        style = bsBody(15, if (strong) BodyWeight.Semibold else BodyWeight.Regular),
                        color = if (strong) BS.ink else BS.inkMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    TeamLogic.movedFrom(seat)?.let { Text(it, style = bsBody(13), color = BS.inkDim, maxLines = 1) }
                } else {
                    Box(Modifier.size(28.dp).dashedBorder(BS.warning, 14.dp))
                    Text(AvailabilityCopy.EMPTY_SEAT, style = bsBody(15), color = BS.warning)
                }
            }
        }
    }
}

/** The day's note: the glyph and the person's words. */
@Composable
private fun TeamAvailabilityNote(text: String, lines: Int = Int.MAX_VALUE) {
    Row(
        Modifier.semantics(mergeDescendants = true) { contentDescription = "Nota: $text" },
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(LineIcons.message, 12.dp, BS.inkDim, Modifier.padding(top = 3.dp))
        Text(TeamLogic.note(text), style = bsBody(14), color = BS.inkDim, maxLines = lines, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun TeamAvailabilityStatePill(published: Boolean) {
    val tone = if (published) BS.accent else BS.inkDim
    Text(
        AvailabilityCopy.state(published),
        style = bsBody(12, BodyWeight.Semibold),
        color = tone,
        maxLines = 1,
        modifier = Modifier.clip(CircleShape).border(1.dp, tone.copy(alpha = 0.5f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

/** A write button: its own spinner and «Guardando…» while it runs; every other write dims meanwhile. */
@Composable
private fun TeamAvailabilityWriteButton(title: String, primary: Boolean = false, busy: Boolean, enabled: Boolean, modifier: Modifier = Modifier, action: () -> Unit) {
    val text = if (busy) AvailabilityCopy.SAVING else title
    if (primary) {
        Row(
            modifier
                .defaultMinSize(minHeight = 46.dp)
                .alpha(if (enabled || busy) 1f else 0.4f)
                .clip(CircleShape)
                .background(BS.accent)
                .clickable(enabled = enabled && !busy, role = Role.Button, onClick = action)
                .padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        ) {
            if (busy) CircularProgressIndicator(Modifier.size(16.dp), color = BS.base, strokeWidth = 2.dp)
            Text(text, style = bsBody(16, BodyWeight.Semibold), color = BS.base, maxLines = 1)
        }
    } else {
        RulesQuiet(text, action, modifier, enabled = enabled && !busy, busy = busy)
    }
}

/** A mark of the matrix (UX §6): a shape and a tone per state, so colour is never the only signal. */
@Composable
internal fun TeamAvailabilityMark(mark: AvailabilityMark, size: Dp = 22.dp) {
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        when (mark) {
            AvailabilityMark.Conflict -> Box(Modifier.size(size).clip(CircleShape).background(BS.negative.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) {
                Text("!", style = bsBody(12, BodyWeight.Extrabold).copy(fontSize = (size.value * 0.6f).sp, lineHeight = (size.value * 0.7f).sp), color = BS.negative)
            }
            AvailabilityMark.Assigned -> Box(Modifier.size(size).border(1.5.dp, BS.accent, CircleShape), contentAlignment = Alignment.Center) {
                LineIcon(LineIcons.check, size * 0.5f, BS.accent)
            }
            AvailabilityMark.Away -> Box(Modifier.size(size).border(1.5.dp, BS.warning, CircleShape), contentAlignment = Alignment.Center) {
                LineIcon(LineIcons.close, size * 0.48f, BS.warning)
            }
            AvailabilityMark.None -> Box(Modifier.size(size * 0.22f).clip(CircleShape).background(BS.inkDim))
        }
    }
}

/** The four marks with their words. */
@Composable
internal fun TeamAvailabilityLegend() {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        AvailabilityMark.entries.forEach { mark ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TeamAvailabilityMark(mark)
                Text(mark.words, style = bsBody(14), color = BS.inkMuted)
            }
        }
    }
}

/** Overlapped faces, by token. */
@Composable
private fun TeamAvailabilityFaces(answer: AvailabilityAnswer, tokens: List<String>, size: Dp = 22.dp) {
    Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
        tokens.take(4).forEach { token ->
            val person = answer.people[token]
            Box(Modifier.clip(CircleShape).background(BS.card).padding(1.dp)) { Face(person?.name ?: "", person?.photo, size) }
        }
    }
}

private val AvailabilityTone.kind: ServiceKind
    get() = when (this) {
        AvailabilityTone.Sunday -> ServiceKind.Sunday
        AvailabilityTone.Saturday -> ServiceKind.Saturday
        AvailabilityTone.Special -> ServiceKind.Special
    }

// MARK: D2 «Fechas»

/** «Fechas»: the filters, then each service under its month, a card that opens S3. */
@Composable
internal fun ColumnScope.TeamAvailabilityDates(
    answer: AvailabilityAnswer,
    filter: TeamLogic.DatesFilter,
    onFilter: (TeamLogic.DatesFilter) -> Unit,
    act: (TeamAvailabilityAction) -> Unit,
) {
    if (answer.overview.services.isEmpty()) {
        Text(AvailabilityCopy.NO_SERVICES, style = bsBody(15), color = BS.inkMuted)
        return
    }
    Segments(TeamLogic.datesFilters(answer).map { (value, label, count) -> Segment(value, label, count) }, filter, onFilter)
    TeamLogic.months(TeamLogic.services(answer, filter)).forEach { month ->
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(month.title, hairline = true)
            month.services.forEach { service ->
                TeamAvailabilityServiceCard(answer, service) { act(TeamAvailabilityAction.Open(TeamSheet.Service(service.roleId))) }
            }
        }
    }
}

@Composable
private fun TeamAvailabilityServiceCard(answer: AvailabilityAnswer, service: AvailabilityOverview.Service, open: () -> Unit) {
    Column(
        Modifier
            .railSurface(if (TeamLogic.cardFlagged(service)) BS.negative else null)
            .clickable(role = Role.Button, onClick = open)
            .semantics(mergeDescendants = true) {}
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            DateLeaf(service.date, service.tone.kind)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(service.service, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                Text(TeamLogic.countLine(service), style = bsBody(13), color = BS.inkMuted)
            }
            TeamAvailabilityStatePill(service.published)
        }
        service.conflicts.forEach { marked ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TeamAvailabilityMark(AvailabilityMark.Conflict, 18.dp)
                    Text(answer.name(marked.person), style = bsBody(14, BodyWeight.Semibold), color = if (marked.kept) BS.inkDim else BS.ink)
                    Text(
                        TeamLogic.seatsLine(service, marked.person),
                        style = bsBody(13),
                        color = BS.inkDim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (marked.kept) {
                        Text(
                            TeamLogic.KEPT_MARK,
                            style = bsBody(11, BodyWeight.Semibold),
                            color = BS.inkDim,
                            maxLines = 1,
                            modifier = Modifier.clip(CircleShape).border(1.dp, BS.inkDim.copy(alpha = 0.5f), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
                marked.note?.let { Box(Modifier.padding(start = 26.dp)) { TeamAvailabilityNote(it, 1) } }
            }
        }
        TeamLogic.awayLine(answer, service)?.let { line ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TeamAvailabilityMark(AvailabilityMark.Away, 18.dp)
                TeamAvailabilityFaces(answer, service.away.map { it.person })
                Text(line, style = bsBody(13), color = BS.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// MARK: D3 «Personas»

/** «Personas»: the search, the filters, a row per person with the marks of the next services, the legend. */
@Composable
internal fun ColumnScope.TeamAvailabilityPeople(
    answer: AvailabilityAnswer,
    query: String,
    onQuery: (String) -> Unit,
    filter: TeamLogic.PeopleFilter,
    onFilter: (TeamLogic.PeopleFilter) -> Unit,
    act: (TeamAvailabilityAction) -> Unit,
) {
    if (answer.overview.people.isEmpty()) {
        Text(TeamLogic.noPeople(answer), style = bsBody(15), color = BS.inkMuted)
        return
    }
    SearchLine(query, onQuery, prompt = "Buscar persona")
    Segments(TeamLogic.peopleFilters(answer).map { (value, label, count) -> Segment(value, label, count) }, filter, onFilter)
    val rows = TeamLogic.people(answer, query, filter)
    if (rows.isEmpty()) Text(AvailabilityCopy.NO_MATCH, style = bsBody(15), color = BS.inkMuted)
    val large = LocalDensity.current.fontScale >= 1.5f
    Column {
        rows.forEach { row ->
            TeamAvailabilityPersonRow(answer, row, large) { act(TeamAvailabilityAction.Open(TeamSheet.Person(row.person))) }
            Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        }
    }
    Box(Modifier.padding(top = 8.dp)) { TeamAvailabilityLegend() }
}

@Composable
private fun TeamAvailabilityPersonRow(answer: AvailabilityAnswer, row: AvailabilityOverview.Person, large: Boolean, open: () -> Unit) {
    val person = answer.people[row.person]
    val conflicts = TeamLogic.conflictCount(answer, row.person)
    val spoken = "${person?.name ?: ""}. Sirve ${TeamLogic.serves(answer, row.person)}. ${if (conflicts > 0) AvailabilityCopy.conflicts(conflicts) else "Sin conflictos"}."
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = open)
            .semantics(mergeDescendants = true) { contentDescription = spoken }
            .defaultMinSize(minHeight = 56.dp)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Face(person?.name ?: "", person?.photo, 36.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(person?.name ?: AvailabilityCopy.NOBODY, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
                Text(
                    TeamLogic.personBadge(answer, row.person),
                    style = bsBody(13, if (conflicts > 0) BodyWeight.Semibold else BodyWeight.Regular),
                    color = if (conflicts > 0) BS.negative else BS.inkDim,
                )
            }
            if (row.run.isNotEmpty()) {
                val muted = BS.inkMuted
                val negative = BS.negative
                Text(
                    buildAnnotatedString {
                        TeamLogic.run(answer, row).forEach { (text, conflict) ->
                            withStyle(SpanStyle(color = if (conflict) negative else muted, fontWeight = if (conflict) FontWeight.Bold else null)) { append(text) }
                        }
                    },
                    style = bsBody(14),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (large) {
                Text(TeamLogic.personSummary(answer, row), style = bsBody(13), color = BS.inkDim)
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    TeamLogic.marks(answer, row.person).forEach { TeamAvailabilityMark(it, 20.dp) }
                }
            }
        }
    }
}

// MARK: The sheets

/** A sheet's scroll, heading (in the content) and pinned foot of buttons. */
@Composable
private fun TeamAvailabilitySheetFrame(
    onDismiss: () -> Unit,
    canHide: Boolean = true,
    foot: @Composable RowScope.() -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val hide by rememberUpdatedState(canHide)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || hide })
    ModalBottomSheet(onDismissRequest = { if (hide) onDismiss() }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            Column(
                Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
                content = content,
            )
            TeamAvailabilitySheetFoot(foot)
        }
    }
}

/** The sheets' foot row, apart from the sheet so a test can draw it. */
@Composable
internal fun TeamAvailabilitySheetFoot(foot: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        content = foot,
    )
}

/** A sheet's eyebrow and title in capitals. */
@Composable
internal fun TeamAvailabilityHeading(eyebrow: String?, title: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        eyebrow?.let { TeamEyebrow(it) }
        Text(title.uppercase(), style = bsDisplay(26), color = BS.ink, modifier = Modifier.semantics { heading() })
    }
}

/** S1 «Otras opciones»: every option after the proposal («Aplicar esta»), and «Mantener así». Holds the conflict as drawn (D9). */
@Composable
internal fun ColumnScope.TeamAvailabilityOptionsContent(state: AvailabilityController.State, conflict: AvailabilityOpen, act: (TeamAvailabilityAction) -> Unit) {
    val answer = state.answer
    val name = answer?.name(conflict.key.person) ?: AvailabilityCopy.NOBODY
    val others = TeamLogic.others(conflict)
    val canWrite = state.canWrite(conflict.id)
    TeamAvailabilityHeading(name, "Otras opciones")
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(conflict.service, style = bsBody(15), color = BS.inkMuted)
        TeamAvailabilityStatePill(conflict.published)
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle("Elegir otro", hairline = true, count = others.size)
        if (others.isEmpty()) Text(AvailabilityCopy.NO_OTHER, style = bsBody(15), color = BS.inkMuted)
        if (answer != null) {
            others.forEach { option: AvailabilityOption ->
                Column(Modifier.cardSurface().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    TeamAvailabilitySeatRows(option.seats, answer, TeamLogic.differing(conflict, option))
                    TeamAvailabilityWriteButton("Aplicar esta", busy = false, enabled = canWrite) {
                        act(TeamAvailabilityAction.Close)
                        act(TeamAvailabilityAction.Apply(AvailabilityApplyBody.of(conflict, option), conflict.service))
                    }
                }
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle("O déjalo como está", hairline = true)
        TeamAvailabilityActionRow(LineIcons.mapPin, AvailabilityCopy.KEEP, AvailabilityCopy.keepDetail(name), canWrite) {
            act(TeamAvailabilityAction.Close)
            act(TeamAvailabilityAction.Keep(conflict))
        }
    }
}

/** A row with an icon, a title and a line («Mantener así», «Revisar ahora», the legend, «Volver a cargar»). */
@Composable
private fun TeamAvailabilityActionRow(icon: ImageVector, title: String, detail: String?, enabled: Boolean = true, onClick: () -> Unit) {
    AdminTintRow(icon = icon, tint = BS.accent, title = title, subtitle = detail, onClick = onClick, enabled = enabled, modifier = Modifier.alpha(if (enabled) 1f else 0.45f))
}

/** S2 «Aplicar de todos modos», with the option captured when it opened; after a press that left a line, only «Cerrar». */
@Composable
private fun TeamAvailabilityConfirmHost(controller: AvailabilityController, runner: AdminRunner, state: AvailabilityController.State, confirm: AvailabilityConfirm) {
    var sent by remember(confirm) { mutableStateOf(false) }
    val saving = state.busy == confirm.conflictId
    val strip = TeamLogic.confirmStrip(state, confirm, sent)
    TeamAvailabilitySheetFrame(onDismiss = { controller.closeSheet() }, canHide = !saving, foot = {
        TeamAvailabilityConfirmFoot(state, confirm, strip, close = { controller.closeSheet() }) {
            sent = true
            runner.perform({ controller.apply(confirm.body, confirm.service) }) {
                if (TeamLogic.confirmCloses(controller.state.value, confirm)) controller.closeSheet()
            }
        }
    }) {
        TeamAvailabilityConfirmContent(state, confirm, strip)
    }
}

/** S2's foot: «Cancelar» and «Aplicar de todos modos», or only «Cerrar» once a press left a line. */
@Composable
internal fun RowScope.TeamAvailabilityConfirmFoot(
    state: AvailabilityController.State,
    confirm: AvailabilityConfirm,
    strip: AvailabilityController.Strip?,
    close: () -> Unit,
    apply: () -> Unit,
) {
    val saving = state.busy == confirm.conflictId
    if (strip != null) {
        Spacer(Modifier.weight(1f))
        TeamCapsuleButton("Cerrar", close)
    } else {
        TeamCapsuleButton("Cancelar", close, enabled = !saving)
        TeamAvailabilityWriteButton("Aplicar de todos modos", primary = true, busy = saving, enabled = state.canWrite(confirm.conflictId), modifier = Modifier.weight(1f), action = apply)
    }
}

/** S2's body: «Así queda», «Rompe · N», whether the team sees it, the line a press left, the foot line. */
@Composable
internal fun ColumnScope.TeamAvailabilityConfirmContent(state: AvailabilityController.State, confirm: AvailabilityConfirm, strip: AvailabilityController.Strip?) {
    TeamAvailabilityHeading(TeamLogic.confirmEyebrow(confirm), "Aplicar de todos modos")
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle("Así queda", hairline = true)
        state.answer?.let { TeamAvailabilitySeatRows(confirm.seats, it) }
    }
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.warning.copy(alpha = 0.10f)).padding(12.dp)) {
        TeamAvailabilityBreaks(confirm.lines, 15)
    }
    Text(AvailabilityCopy.publishedLine(confirm.published), style = bsBody(15), color = BS.inkMuted)
    when (strip) {
        is AvailabilityController.Strip.Refused -> TeamStrip(strip.line, BS.negative)
        AvailabilityController.Strip.Unknown -> TeamStrip(AvailabilityCopy.UNKNOWN, BS.warning)
        is AvailabilityController.Strip.Settled -> TeamStrip(strip.line, BS.positive)
        null -> Unit
    }
    Text(AvailabilityCopy.CONFIRM_FOOT, style = bsBody(13), color = BS.inkDim)
}

/** S3 a service: the day, who is assigned and away («Ver propuesta»), who is away, the team by section, the others. */
@Composable
internal fun ColumnScope.TeamAvailabilityServiceContent(answer: AvailabilityAnswer, service: AvailabilityOverview.Service, act: (TeamAvailabilityAction) -> Unit) {
    TeamAvailabilityHeading(AvailabilityCopy.state(service.published), service.service)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        DateLeaf(service.date, service.tone.kind)
        Text(ServiceDay.longLabel(service.date), style = bsBody(15), color = BS.inkMuted)
    }
    if (service.conflicts.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle(AvailabilityMark.Conflict.words, hairline = true, count = service.conflicts.size)
            service.conflicts.forEach { marked ->
                TeamAvailabilityPersonLine(answer, marked.person, service.seats(marked.person).joinToString(", ") { it.label }, marked.note) {
                    if (marked.kept) {
                        Text("Se queda así", style = bsBody(13), color = BS.inkDim)
                    } else if (TeamLogic.hasProposal(answer, service.roleId, marked.person)) {
                        RulesQuiet("Ver propuesta", { act(TeamAvailabilityAction.SeeProposal) })
                    }
                }
            }
        }
    }
    if (service.away.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle("No disponibles", hairline = true, count = service.away.size)
            service.away.forEach { marked -> TeamAvailabilityPersonLine(answer, marked.person, null, marked.note) {} }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle("Asignados", hairline = true, count = service.assigned.size)
        TeamLogic.groups(service).forEach { group ->
            TeamEyebrow(group.title)
            group.people.forEach { assigned -> TeamAvailabilityPersonLine(answer, assigned.person, assigned.seats.joinToString(", ") { it.label }, null) {} }
        }
    }
    TeamLogic.othersLine(answer, service.roleId)?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
}

@Composable
private fun TeamAvailabilityPersonLine(answer: AvailabilityAnswer, token: String, detail: String?, note: String?, trailing: @Composable () -> Unit) {
    val person = answer.people[token]
    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 44.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Face(person?.name ?: "", person?.photo, 36.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(person?.name ?: AvailabilityCopy.NOBODY, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            if (!detail.isNullOrEmpty()) Text(detail, style = bsBody(14), color = BS.inkMuted)
            note?.let { TeamAvailabilityNote(it) }
        }
        trailing()
    }
}

/** S4 a person: their mark on each upcoming service («Ver propuesta» on a conflict), and the other days they marked. */
@Composable
internal fun ColumnScope.TeamAvailabilityPersonContent(answer: AvailabilityAnswer, token: String, act: (TeamAvailabilityAction) -> Unit) {
    val person = answer.people[token]
    TeamAvailabilityHeading("Disponibilidad de", person?.name ?: AvailabilityCopy.NOBODY)
    Face(person?.name ?: "", person?.photo, 56.dp)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle("Próximos servicios", hairline = true, count = answer.overview.services.size)
        TeamLogic.personServices(answer, token).forEach { row ->
            Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TeamAvailabilityMark(row.mark)
                DateLeaf(row.service.date, row.service.tone.kind)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(row.service.service, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                    Text(
                        row.words,
                        style = bsBody(14),
                        color = when (row.mark) {
                            AvailabilityMark.Conflict -> BS.negative
                            AvailabilityMark.None -> BS.inkDim
                            AvailabilityMark.Assigned, AvailabilityMark.Away -> BS.inkMuted
                        },
                    )
                    row.note?.let { TeamAvailabilityNote(it) }
                }
                if (row.hasProposal) RulesQuiet("Ver propuesta", { act(TeamAvailabilityAction.SeeProposal) })
            }
        }
    }
    val other = TeamLogic.otherDays(answer, token)
    if (other.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle("Otros días que marcó", hairline = true, count = other.size)
            other.forEach { day ->
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(ServiceDay.longLabel(day.date), style = bsBody(15), color = BS.ink)
                    day.note?.let { TeamAvailabilityNote(it) }
                }
            }
        }
    }
}

/** «···»: «Revisar ahora», the legend, «Volver a cargar». */
@Composable
internal fun ColumnScope.TeamAvailabilityMoreContent(state: AvailabilityController.State, act: (TeamAvailabilityAction) -> Unit) {
    TeamAvailabilityHeading(null, AvailabilityCopy.TITLE)
    TeamAvailabilityActionRow(LineIcons.refresh, AvailabilityCopy.SWEEP_TITLE, AvailabilityCopy.SWEEP_HINT, state.canSweep) {
        act(TeamAvailabilityAction.Close)
        act(TeamAvailabilityAction.Sweep)
    }
    TeamAvailabilityActionRow(LineIcons.help, TeamLogic.LEGEND_TITLE, null) { act(TeamAvailabilityAction.Open(TeamSheet.Legend)) }
    TeamAvailabilityActionRow(EditIcons.arrowDown, TeamLogic.RELOAD, null) {
        act(TeamAvailabilityAction.Close)
        act(TeamAvailabilityAction.Load)
    }
}
