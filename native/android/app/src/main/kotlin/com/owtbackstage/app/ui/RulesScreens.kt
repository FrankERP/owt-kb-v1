@file:OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)

package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.core.RuleBalance
import com.owtbackstage.core.RuleKey
import com.owtbackstage.core.RulePattern
import com.owtbackstage.core.RuleValue
import com.owtbackstage.core.RulesCheckResult
import com.owtbackstage.core.RulesController
import com.owtbackstage.core.RulesCopy
import com.owtbackstage.core.RulesCountEditor
import com.owtbackstage.core.RulesCountID
import com.owtbackstage.core.RulesGroupSheet
import com.owtbackstage.core.RulesListsEdit
import com.owtbackstage.core.RulesOpen
import com.owtbackstage.core.RulesPairSheet
import com.owtbackstage.core.RulesPersonDraft
import com.owtbackstage.core.RulesPersonSheet
import com.owtbackstage.core.RulesPicker
import com.owtbackstage.core.RulesPlaces
import com.owtbackstage.core.RulesView
import com.owtbackstage.core.RulesWeekEditor
import com.owtbackstage.core.RulesScreen as RulesLogic
import kotlinx.coroutines.delay

// «Reglas del planeador» (the iPhone's RulesViews.swift and RulesSheets.swift, ADR-0091 A-M4): R1 is the rules as the
// server's sentences («Atención», «Quién puede», «Por persona», «No coinciden», «Cada semana»); R2 ticks one list; a sheet
// edits one person (with its «Veces al mes» and «Semana libre» steps), one pair or one group, and its «Listo» hands
// per-clause keys to the draft; the bar checks the draft after every step and opens S4 «Guardar reglas». Every sentence
// is the server's; the draft, the check, the save and every filter live in core's RulesController.kt.
//
// As Conversation.kt says, [RulesScreen] takes its controller and an [AdminRunner], collects the StateFlow itself and
// hands every suspend call to the runner; the content composables (RulesContent, RulesBarContent, RulesListsContent and
// the sheets' contents) take plain values and an action, so a test can draw them. The view's own flags (the search,
// «Con cambios», which list is open, R2's ticks, a sheet's local copy) live in the composables, as on the iPhone.

// MARK: The entry

/** «Reglas del planeador» on the Admin tab, after «Editar mes». Static subtitle: the Admin tab reads nothing for it (D6a). */
@Composable
fun RulesOption(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.filters, tint = BS.accent, title = RulesCopy.TITLE, subtitle = RulesCopy.ENTRY_SUBTITLE, onClick = onClick)
}

// MARK: R1

/** What R1, R2 and the bar ask the screen for. */
internal sealed interface RulesAction {
    data class OpenList(val list: String) : RulesAction
    data class Open(val sheet: RulesOpen) : RulesAction
    /** A row's «Deshacer», a blocked key's «Quitar». */
    data class Drop(val keys: List<RuleKey>) : RulesAction
    /** A stored pair's or group's «Quitar» (long press). */
    data class Remove(val key: RuleKey) : RulesAction
    data object Review : RulesAction
    data object Undo : RulesAction
    data object Discard : RulesAction
    data object Retry : RulesAction
    data object Load : RulesAction
}

/**
 * «Reglas del planeador», pushed from the Admin tab or from «Generar mes»'s «Ver reglas», under the app's top bar:
 * [leave] pops it; bump [leaveRequests] from that bar's back arrow (R2 open: back to R1, handing its ticks to the draft;
 * a draft: «¿Descartar los cambios?» first), as the system back does. [controller] is made once per visit (D7):
 * `RulesController(RulesController.Calls.live(api, app))`. Toasts («Reglas guardadas», «Ya estaba así», «Sí se guardó.»,
 * the stale line) go out through [toast].
 */
@Composable
fun RulesScreen(controller: RulesController, runner: AdminRunner, toast: (String) -> Unit, leave: () -> Unit, leaveRequests: Int = 0) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    var query by rememberSaveable(controller) { mutableStateOf("") }
    var onlyChanged by rememberSaveable(controller) { mutableStateOf(false) }
    var listOpen by rememberSaveable(controller) { mutableStateOf<String?>(null) }
    var listEdit by remember(controller) { mutableStateOf(RulesListsEdit()) }
    var listQuery by remember(controller) { mutableStateOf("") }
    var hiddenOpen by remember(controller) { mutableStateOf(false) }
    var notesOpen by remember(controller) { mutableStateOf(false) }
    var askLeave by remember(controller) { mutableStateOf(false) }
    var askReload by remember(controller) { mutableStateOf(false) }

    LaunchedEffect(controller) { if (controller.state.value.base == null) runner.act { controller.load() } }
    LaunchedEffect(state.toast) {
        val line = state.toast ?: return@LaunchedEffect
        toast(line)
        controller.clearToast()
    }
    LaunchedEffect(state.draft.isEmpty) { if (state.draft.isEmpty) onlyChanged = false }
    AdminHapticOn(state.refusals) { haptics.performHapticFeedback(HapticFeedbackType.Reject) }
    AdminHapticOn(state.saves) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    AdminHapticOn(state.taps) { haptics.performHapticFeedback(HapticFeedbackType.VirtualKey) }

    /** Leaving R2: its ticks go to the draft when they can (the iPhone's `onDisappear`). */
    fun closeList() {
        if (listEdit.canCommit(state)) {
            val changes = listEdit.changes
            runner.act { controller.commit(changes, null) }
        }
        listEdit = RulesListsEdit()
        listQuery = ""
        hiddenOpen = false
        listOpen = null
    }

    fun back() {
        when {
            listOpen != null -> closeList()
            !state.draft.isEmpty -> askLeave = true
            else -> leave()
        }
    }

    fun act(action: RulesAction) {
        when (action) {
            is RulesAction.OpenList -> {
                listEdit = RulesListsEdit()
                listQuery = ""
                hiddenOpen = false
                listOpen = action.list
            }
            is RulesAction.Open -> controller.open(action.sheet)
            is RulesAction.Drop -> runner.act { controller.drop(action.keys) }
            is RulesAction.Remove -> runner.act { controller.commit(mapOf(action.key to RuleValue.Flag(false)), null) }
            RulesAction.Review -> runner.act { controller.openReview() }
            RulesAction.Undo -> runner.act { controller.undo() }
            RulesAction.Discard -> controller.discard()
            RulesAction.Retry -> runner.act { controller.retry() }
            RulesAction.Load -> runner.act { controller.load() }
        }
    }

    BackHandler(enabled = listOpen != null || !state.draft.isEmpty) { back() }
    val requestsAtOpen = remember(controller) { leaveRequests }
    val latestBack by rememberUpdatedState({ back() })
    LaunchedEffect(leaveRequests) { if (leaveRequests > requestsAtOpen) latestBack() }

    val base = state.base
    val list = listOpen
    Column(Modifier.fillMaxSize()) {
        RulesTopRow(
            title = if (list != null) RulesListsEdit.TITLE else RulesCopy.TITLE,
            menu = list == null && state.phase == RulesController.Phase.Ready,
            showNotation = state.showNotation,
            onNotation = { controller.setShowNotation(it) },
            reload = { if (state.draft.isEmpty) runner.act { controller.reload() } else askReload = true },
        )
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (state.phase) {
                RulesController.Phase.Loading -> RulesLoading(RulesCopy.LOADING)
                RulesController.Phase.Failed -> RulesMessage(state.readOnly ?: RulesCopy.LOAD_FAILED, null, RulesCopy.RETRY) { act(RulesAction.Load) }
                RulesController.Phase.Absent -> RulesMessage(RulesCopy.ABSENT, RulesCopy.ABSENT_HINT, null) {}
                RulesController.Phase.Ready -> if (base != null) {
                    if (list != null) {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            ReadingColumn {
                                RulesListsContent(
                                    state = state,
                                    base = base,
                                    list = list,
                                    onList = { listOpen = it },
                                    edit = listEdit,
                                    onEdit = { listEdit = it },
                                    query = listQuery,
                                    onQuery = { listQuery = it },
                                    hiddenOpen = hiddenOpen,
                                    onHidden = { hiddenOpen = !hiddenOpen },
                                )
                            }
                        }
                    } else {
                        AdminPullToRefresh(start = { done ->
                            if (controller.state.value.draft.isEmpty) {
                                runner.perform({ controller.load() }) { done() }
                            } else {
                                askReload = true
                                done()
                            }
                        }) {
                            ReadingColumn {
                                RulesContent(
                                    state = state,
                                    base = base,
                                    query = query,
                                    onQuery = { query = it },
                                    onlyChanged = onlyChanged,
                                    onOnlyChanged = { onlyChanged = !onlyChanged },
                                    act = ::act,
                                )
                            }
                        }
                    }
                }
            }
        }
        if (list != null && !listEdit.isEmpty) {
            RulesSheetFoot(
                note = listEdit.footNote(state),
                noteTone = BS.warning,
                done = "Listo",
                enabled = listEdit.canCommit(state),
                commit = {
                    val changes = listEdit.changes
                    listEdit = RulesListsEdit()
                    runner.act { controller.commit(changes, null) }
                },
                cancel = { listEdit = RulesListsEdit() },
            )
        } else if (state.phase == RulesController.Phase.Ready && !state.draft.isEmpty) {
            RulesBarContent(state, notesOpen, { notesOpen = !notesOpen }, ::act)
        }
    }

    if (base != null) {
        when (val sheet = state.sheet) {
            is RulesOpen.Person -> RulesPersonHost(controller, runner, state, base, sheet.pkey)
            is RulesOpen.Pair -> RulesPairHost(controller, runner, state, base, sheet.key)
            is RulesOpen.Group -> RulesGroupHost(controller, runner, state, base, sheet.key)
            RulesOpen.PickPerson -> RulesPickHost(controller, base)
            RulesOpen.Review -> RulesReviewHost(controller, runner, state)
            null -> Unit
        }
    }

    if (askLeave) {
        EditConfirmDialog(
            title = RulesCopy.discard(state.changeCount),
            message = null,
            confirm = "Descartar",
            cancel = RulesCopy.KEEP_EDITING,
            destructive = true,
            onConfirm = {
                controller.discard()
                leave()
            },
            onDismiss = { askLeave = false },
        )
    }
    if (askReload) {
        EditConfirmDialog(
            title = RulesLogic.reloadQuestion(state),
            message = null,
            confirm = "Volver a cargar",
            cancel = "Cancelar",
            onConfirm = { runner.act { controller.reload() } },
            onDismiss = { askReload = false },
        )
    }
}

/** The screen's own line under the app's bar: its title, and «···» with «Mostrar notación del solver» and «Volver a cargar». */
@Composable
private fun RulesTopRow(title: String, menu: Boolean, showNotation: Boolean, onNotation: (Boolean) -> Unit, reload: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 2.dp).defaultMinSize(minHeight = 44.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f).semantics { heading() })
        if (menu) {
            Box {
                Box(
                    Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { open = true }
                        .semantics { contentDescription = "Más" },
                    contentAlignment = Alignment.Center,
                ) { LineIcon(LineIcons.more, 20.dp, BS.ink) }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                    DropdownMenuItem(
                        text = { Text("Mostrar notación del solver", style = bsBody(16), color = BS.ink) },
                        trailingIcon = { if (showNotation) LineIcon(LineIcons.check, 16.dp, BS.accent) },
                        onClick = {
                            open = false
                            onNotation(!showNotation)
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Volver a cargar", style = bsBody(16), color = BS.ink) },
                        onClick = {
                            open = false
                            reload()
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun RulesLoading(text: String) {
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        CircularProgressIndicator(Modifier.size(28.dp), color = BS.accent, strokeWidth = 2.dp)
        Text(text, style = bsBody(15), color = BS.inkDim, modifier = Modifier.padding(top = 12.dp))
    }
}

/** A centred message: the failed read («Intentar de nuevo»), no rules yet. */
@Composable
internal fun RulesMessage(title: String, detail: String?, action: String?, run: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, textAlign = TextAlign.Center)
        detail?.let { Text(it, style = bsBody(15), color = BS.inkDim, textAlign = TextAlign.Center) }
        action?.let { RulesQuiet(it, run) }
    }
}

/**
 * R1's sections over the rules as read (cards drawn from the last check's `after` while it stands). [query] and
 * [onlyChanged] are the screen's search and «Con cambios».
 */
@Composable
internal fun RulesContent(
    state: RulesController.State,
    base: RulesView,
    query: String,
    onQuery: (String) -> Unit,
    onlyChanged: Boolean,
    onOnlyChanged: () -> Unit,
    act: (RulesAction) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(26.dp)) {
        state.readOnly?.let { RulesStripBox(it, BS.warning) }
        if (state.rebased) RulesRebased(canSave = state.canSave, review = { act(RulesAction.Review) }, discard = { act(RulesAction.Discard) })
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SearchLine(query, onQuery, Modifier.weight(1f), prompt = "Buscar persona")
            if (!state.draft.isEmpty) RulesToggleChip("Con cambios", onlyChanged, onOnlyChanged)
        }
        if (RulesLogic.showsAttention(base, query, onlyChanged)) RulesAttention(base, act)
        RulesListsSection(state, base, query, onlyChanged, act)
        RulesCardsSection(state, base, query, onlyChanged, act)
        RulesPairsSection(state, base, query, onlyChanged, act)
        RulesGroupsSection(state, base, query, onlyChanged, act)
        Text(RulesCopy.RULES_FOOTNOTE, style = bsBody(13), color = BS.inkDim)
    }
}

@Composable
private fun RulesRebased(canSave: Boolean, review: () -> Unit, discard: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(BS.warning.copy(alpha = 0.10f)).border(1.dp, BS.warning.copy(alpha = 0.4f), shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(RulesCopy.REBASED, style = bsBody(15), color = BS.ink)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            RulesQuiet("Revisar de nuevo", review, enabled = canSave)
            RulesQuiet("Descartar mis cambios", discard, tone = BS.negative)
        }
    }
}

/** «Con cambios»: an accent capsule, filled while on. */
@Composable
private fun RulesToggleChip(text: String, on: Boolean, toggle: () -> Unit) {
    Text(
        text,
        style = bsBody(14, if (on) BodyWeight.Semibold else BodyWeight.Regular),
        color = if (on) BS.base else BS.accent,
        modifier = Modifier
            .clip(CircleShape)
            .background(if (on) BS.accent else BS.accent.copy(alpha = 0.12f))
            .clickable(role = Role.Button, onClick = toggle)
            .semantics { selected = on }
            .defaultMinSize(minHeight = 36.dp)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

@Composable
private fun RulesAttention(base: RulesView, act: (RulesAction) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle("Atención", count = base.warnings.size)
        val shape = RoundedCornerShape(PanelRadius)
        Column(Modifier.fillMaxWidth().clip(shape).background(BS.warning.copy(alpha = 0.06f)).border(1.dp, BS.warning.copy(alpha = 0.4f), shape)) {
            base.warnings.forEachIndexed { index, warning ->
                val target = RulesLogic.target(warning.target, base)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable(enabled = target != null, role = Role.Button) {
                            when (target) {
                                is RulesLogic.Target.List -> act(RulesAction.OpenList(target.list))
                                is RulesLogic.Target.Person -> act(RulesAction.Open(RulesOpen.Person(target.pkey)))
                                null -> Unit
                            }
                        }
                        .semantics(mergeDescendants = true) {}
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    LineIcon(LineIcons.warning, 13.dp, BS.warning, Modifier.padding(top = 3.dp))
                    Text(warning.text, style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                    if (target != null) LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim, Modifier.padding(top = 4.dp))
                }
                if (index < base.warnings.size - 1) RulesDivider(Modifier.padding(start = 14.dp))
            }
        }
    }
}

@Composable
private fun RulesListsSection(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean, act: (RulesAction) -> Unit) {
    val rows = RulesLogic.lists(state, base, query, onlyChanged)
    if (!RulesLogic.showsLists(rows, query)) return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(RulesListsEdit.TITLE, count = base.lists.size)
        Text(RulesListsEdit.LEDE, style = bsBody(14), color = BS.inkDim)
        if (rows.isNotEmpty()) {
            Column(Modifier.cardSurface()) {
                rows.forEachIndexed { index, list ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable(role = Role.Button) { act(RulesAction.OpenList(list.list)) }
                            .semantics(mergeDescendants = true) {}
                            .defaultMinSize(minHeight = 56.dp)
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(list.title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                                if (RulesLogic.listWarns(list)) Box(Modifier.size(7.dp).clip(CircleShape).background(BS.warning))
                                if (RulesLogic.listChanged(state, list)) RulesPill("Sin guardar", BS.accent)
                            }
                            Text(RulesLogic.listCount(list), style = bsBody(13), color = BS.inkDim)
                        }
                        RulesFaces(list.members.map { it.name to it.photo }, max = 4)
                        LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim)
                    }
                    if (index < rows.size - 1) RulesDivider(Modifier.padding(start = 14.dp))
                }
            }
        }
    }
}

/** A section's head: its title and count, and «+ Añadir» while the rules can change. */
@Composable
private fun RulesSectionHead(title: String, count: Int, lede: String, state: RulesController.State, add: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SheetTitle(title, Modifier.weight(1f), count = count)
            if (state.editable) RulesQuiet("+ Añadir", add, enabled = !state.atCap)
        }
        Text(lede, style = bsBody(14), color = BS.inkDim)
    }
}

@Composable
private fun RulesCardsSection(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean, act: (RulesAction) -> Unit) {
    val rows = RulesLogic.cards(state, base, query, onlyChanged)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RulesSectionHead("Por persona", base.cards.size, "Lo que Auto respeta con cada quien. Toca a alguien para cambiarlo.", state) {
            act(RulesAction.Open(RulesOpen.PickPerson))
        }
        if (rows.isEmpty()) {
            RulesEmptyBox(RulesLogic.noCards(query))
        } else {
            rows.forEach { row ->
                RulesCardRowView(
                    row = row,
                    notation = state.showNotation,
                    open = { act(RulesAction.Open(RulesOpen.Person(row.pkey))) },
                    undo = { act(RulesAction.Drop(state.cardKeys(row.pkey))) },
                )
            }
        }
    }
}

@Composable
private fun RulesCardRowView(row: RulesLogic.CardRow, notation: Boolean, open: () -> Unit, undo: () -> Unit) {
    val rail = if (row.changed) (if (row.removed) BS.negative else BS.accent) else null
    Column(
        Modifier
            .railSurface(rail)
            .clickable(role = Role.Button, onClickLabel = "Cambiar sus reglas", onClick = open)
            .alpha(if (row.removed) 0.6f else 1f)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Face(row.name, row.photo, 32.dp)
            Text(
                row.name,
                style = bsBody(16, BodyWeight.Semibold).copy(textDecoration = if (row.removed) TextDecoration.LineThrough else null),
                color = BS.ink,
                modifier = Modifier.weight(1f),
            )
            row.pill?.let { RulesPill(it, if (row.removed) BS.negative else BS.accent) }
            if (row.locked) LineIcon(EditIcons.lock, 12.dp, BS.inkDim)
        }
        val card = row.card
        if (card != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                card.chips.forEach { RulesChipView(it, notation) }
            }
            card.flags.overlap?.let { Text(it, style = bsBody(13), color = BS.negative) }
            card.flags.nameIssue?.let { Text(it, style = bsBody(13), color = BS.warning) }
        } else if (row.pending) {
            Text(RulesCopy.CHECKING, style = bsBody(13), color = BS.inkDim)
        }
        if (row.removed) RulesQuiet("Deshacer", undo)
    }
}

/** A clause chip in the server's tone: «no» red, «num» accent, «cad» outlined, «stale» struck, «warn» amber. */
@Composable
internal fun RulesChipView(chip: RulesView.Chip, notation: Boolean = false, removing: Boolean = false) {
    val stale = chip.tone == "stale" || removing
    val tone = when (chip.tone) {
        "no" -> BS.negative
        "num" -> BS.accent
        "cad", "stale" -> BS.inkDim
        "warn" -> BS.warning
        else -> BS.info
    }
    val shape = CircleShape
    Column(
        Modifier
            .clip(shape)
            .background(tone.copy(alpha = if (chip.tone == "cad") 0.04f else 0.12f))
            .then(
                when {
                    stale -> Modifier.dashedBorder(tone.copy(alpha = 0.5f), 16.dp)
                    chip.tone == "cad" -> Modifier.border(1.dp, BS.accent.copy(alpha = 0.4f), shape)
                    else -> Modifier
                },
            )
            .semantics(mergeDescendants = true) { contentDescription = if (removing) "Se quita: ${chip.text}" else chip.text }
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(chip.text, style = bsBody(13, BodyWeight.Semibold).copy(textDecoration = if (stale) TextDecoration.LineThrough else null), color = tone)
        if (notation) RulesMono(chip.notation)
        chip.note?.let { Text(it, style = bsBody(11), color = BS.inkDim) }
    }
}

@Composable
private fun RulesMono(text: String, size: Int = 11) {
    Text(text, style = bsBody(size).copy(fontFamily = FontFamily.Monospace, fontSize = size.sp), color = BS.inkDim)
}

@Composable
private fun RulesPairsSection(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean, act: (RulesAction) -> Unit) {
    val rows = RulesLogic.pairs(state, base, query, onlyChanged)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RulesSectionHead(RulesPairSheet.TITLE, base.pairs.size, "Dos personas que Auto no pone juntas.", state) { act(RulesAction.Open(RulesOpen.Pair(null))) }
        if (rows.isEmpty()) RulesEmptyBox(RulesLogic.noPairs(query))
        rows.forEach { RulesRuleRowView(it, state, act, group = false) }
    }
}

@Composable
private fun RulesGroupsSection(state: RulesController.State, base: RulesView, query: String, onlyChanged: Boolean, act: (RulesAction) -> Unit) {
    val rows = RulesLogic.groups(state, base, query, onlyChanged)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RulesSectionHead(RulesGroupSheet.TITLE, base.groups.size, "Grupos de los que siempre debe haber al menos una persona.", state) {
            act(RulesAction.Open(RulesOpen.Group(null)))
        }
        if (rows.isEmpty()) RulesEmptyBox(RulesLogic.noGroups(query))
        rows.forEach { RulesRuleRowView(it, state, act, group = true) }
    }
}

@Composable
private fun RulesRuleRowView(row: RulesLogic.RuleRow, state: RulesController.State, act: (RulesAction) -> Unit, group: Boolean) {
    val key = row.key
    val undo = { if (key != null) act(RulesAction.Drop(listOf(key))) }
    val openSheet = { act(RulesAction.Open(if (group) RulesOpen.Group(key) else RulesOpen.Pair(key))) }
    when (row) {
        is RulesLogic.RuleRow.Pending -> RulesPendingRow(row.line, undo)
        is RulesLogic.RuleRow.Pair -> RulesRuleCard(
            faces = listOf(row.pair.a, row.pair.b),
            sentence = row.pair.sentence,
            notation = if (state.showNotation) row.pair.notation else null,
            locked = if (row.state == RulesLogic.RuleRowState.Added) null else row.pair.locked,
            rowState = row.state,
            open = openSheet,
            undo = undo,
            remove = if (row.state == RulesLogic.RuleRowState.Stored && RulesLogic.canRemove(state, key) && key != null) {
                { act(RulesAction.Remove(key)) }
            } else {
                null
            },
        )
        is RulesLogic.RuleRow.Group -> RulesRuleCard(
            faces = row.group.persons,
            sentence = row.group.sentence,
            notation = if (state.showNotation) row.group.notation else null,
            locked = if (row.state == RulesLogic.RuleRowState.Added) null else row.group.locked,
            rowState = row.state,
            open = openSheet,
            undo = undo,
            remove = if (row.state == RulesLogic.RuleRowState.Stored && RulesLogic.canRemove(state, key) && key != null) {
                { act(RulesAction.Remove(key)) }
            } else {
                null
            },
        )
    }
}

/** A pair's or group's card: the faces, the sentence (connective words dimmed), and a long press for «Editar» and «Quitar». */
@Composable
private fun RulesRuleCard(
    faces: List<RulesView.Person>,
    sentence: List<RulesView.SentencePart>,
    notation: String?,
    locked: String?,
    rowState: RulesLogic.RuleRowState,
    open: () -> Unit,
    undo: () -> Unit,
    remove: (() -> Unit)?,
) {
    var menu by remember { mutableStateOf(false) }
    val rail = when (rowState) {
        RulesLogic.RuleRowState.Stored -> null
        RulesLogic.RuleRowState.Removed -> BS.negative
        RulesLogic.RuleRowState.Added -> BS.accent
    }
    Box {
        Column(
            Modifier
                .railSurface(rail)
                .combinedClickable(onClickLabel = "Editar", onLongClickLabel = "Opciones de la regla", onLongClick = { menu = true }, onClick = open)
                .alpha(if (rowState == RulesLogic.RuleRowState.Removed) 0.6f else 1f)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                    faces.take(4).forEach { person ->
                        Box(Modifier.clip(CircleShape).background(BS.card).padding(2.dp)) {
                            TeamFace(person.name, person.photo, 30.dp, entering = rowState == RulesLogic.RuleRowState.Added)
                        }
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    RulesSentence(sentence, struck = rowState == RulesLogic.RuleRowState.Removed)
                    notation?.let { RulesMono(it) }
                    locked?.let { Text(it, style = bsBody(12), color = BS.warning) }
                }
            }
            when (rowState) {
                RulesLogic.RuleRowState.Removed -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RulesPill("Se quita", BS.negative)
                    RulesQuiet("Deshacer", undo)
                }
                RulesLogic.RuleRowState.Added -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RulesPill("Nueva · sin guardar", BS.positive)
                    RulesQuiet("Deshacer", undo)
                }
                RulesLogic.RuleRowState.Stored -> Unit
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
            DropdownMenuItem(text = { Text("Editar", style = bsBody(16), color = BS.ink) }, onClick = {
                menu = false
                open()
            })
            if (remove != null) {
                DropdownMenuItem(text = { Text("Quitar", style = bsBody(16), color = BS.negative) }, onClick = {
                    menu = false
                    remove()
                })
            }
        }
    }
}

/** A rule sentence as the web draws it: the connective words dimmed, struck through when the draft takes it away. */
@Composable
internal fun RulesSentence(parts: List<RulesView.SentencePart>, struck: Boolean = false, size: Int = 15) {
    val ink = BS.ink
    val dim = BS.inkDim
    val text = buildAnnotatedString {
        parts.forEachIndexed { index, part ->
            withStyle(SpanStyle(color = if (part.dim == true) dim else ink, textDecoration = if (struck) TextDecoration.LineThrough else null)) {
                append((if (index == 0) "" else " ") + part.text)
            }
        }
    }
    Text(text, style = bsBody(size))
}

@Composable
private fun RulesPendingRow(line: String, undo: () -> Unit) {
    Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(line, style = bsBody(15), color = BS.ink)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RulesPill("Nueva · sin guardar", BS.positive)
            Text(RulesCopy.CHECKING, style = bsBody(13), color = BS.inkDim, modifier = Modifier.weight(1f))
            RulesQuiet("Deshacer", undo)
        }
    }
}

// MARK: Small pieces (the Availability screens use them too)

/** The iPhone's `RulesQuietStyle`: the tone's words in an outlined capsule, at least 44dp tall. */
@Composable
internal fun RulesQuiet(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tone: Color = BS.accent,
    enabled: Boolean = true,
    busy: Boolean = false,
    fill: Boolean = false,
) {
    Row(
        modifier
            .then(if (fill) Modifier.fillMaxWidth() else Modifier)
            .defaultMinSize(minHeight = 44.dp)
            .alpha(if (enabled || busy) 1f else 0.4f)
            .clip(CircleShape)
            .border(1.dp, tone.copy(alpha = 0.35f), CircleShape)
            .clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(14.dp), color = tone, strokeWidth = 2.dp)
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = tone, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun RulesPill(text: String, tone: Color) {
    Text(
        text,
        style = bsBody(12, BodyWeight.Semibold),
        color = tone,
        maxLines = 1,
        modifier = Modifier.clip(CircleShape).background(tone.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

/** A line of words on a tinted, outlined box (read only, a sheet's notice). */
@Composable
internal fun RulesStripBox(text: String, tone: Color) {
    val shape = RoundedCornerShape(12.dp)
    Text(
        text,
        style = bsBody(14),
        color = BS.ink,
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tone.copy(alpha = 0.10f))
            .border(1.dp, tone.copy(alpha = 0.4f), shape)
            .padding(12.dp),
    )
}

@Composable
private fun RulesEmptyBox(text: String) {
    Text(text, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.cardSurface().padding(14.dp))
}

@Composable
private fun RulesDivider(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
}

/** Overlapped faces with «+N» (a list row). */
@Composable
private fun RulesFaces(people: List<Pair<String, String?>>, max: Int = 4, size: Dp = 28.dp) {
    Row(Modifier.semantics { }, horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
        people.take(max).forEach { (name, photo) ->
            Box(Modifier.clip(CircleShape).background(BS.card).padding(2.dp)) { Face(name, photo, size) }
        }
        if (people.size > max) {
            Box(Modifier.clip(CircleShape).background(BS.card).padding(2.dp)) {
                Box(Modifier.size(size).clip(CircleShape).background(BS.raised), contentAlignment = Alignment.Center) {
                    Text("+${people.size - max}", style = bsLabel((size.value * 0.36f).toInt()), color = BS.inkMuted)
                }
            }
        }
    }
}

/** A row the whole of which ticks (R2, S3): the face, the name, why it cannot change or its detail, a mark, the box. */
@Composable
internal fun RulesCheckRow(
    name: String,
    photo: String?,
    detail: String?,
    on: Boolean,
    mark: String? = null,
    markTone: Color = BS.accent,
    disabledWhy: String? = null,
    toggle: () -> Unit,
) {
    val enabled = disabledWhy == null
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.6f)
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = toggle)
            .semantics(mergeDescendants = true) { selected = on }
            .defaultMinSize(minHeight = 56.dp)
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        TeamFace(name, photo, 40.dp, entering = mark != null && on)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            if (!disabledWhy.isNullOrEmpty()) {
                Text(disabledWhy, style = bsBody(13), color = BS.warning)
            } else if (detail != null) {
                Text(detail, style = bsBody(13), color = BS.inkDim)
            }
            mark?.let { Text(it, style = bsBody(12, BodyWeight.Semibold), color = markTone) }
        }
        RulesCheckBox(on)
    }
}

@Composable
private fun RulesCheckBox(on: Boolean) {
    val shape = RoundedCornerShape(6.dp)
    Box(
        Modifier
            .size(24.dp)
            .clip(shape)
            .background(if (on) BS.accent else Color.Transparent)
            .border(1.5.dp, if (on) BS.accent else BS.inkDim, shape),
        contentAlignment = Alignment.Center,
    ) { if (on) LineIcon(LineIcons.check, 16.dp, BS.base) }
}

/** A switch row with a title and a line under it. */
@Composable
private fun RulesSwitchRow(title: String, detail: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f).defaultMinSize(minHeight = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(detail, style = bsBody(13), color = BS.inkDim)
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedThumbColor = BS.base,
                checkedTrackColor = BS.accent,
                uncheckedThumbColor = BS.inkMuted,
                uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
                uncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
            ),
        )
    }
}

/** [items] in as many equal columns of at least [min] as fit, rows [spacing] apart (the iPhone's adaptive grids). */
@Composable
private fun <T> RulesGrid(items: List<T>, min: Dp, spacing: Dp = 8.dp, cell: @Composable (T) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = maxOf(1, ((maxWidth + spacing) / (min + spacing)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(spacing)) {
            items.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(spacing)) {
                    row.forEach { Box(Modifier.weight(1f)) { cell(it) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** A place tile: filled in the tone while chosen. */
@Composable
private fun RulesPlaceTile(label: String, code: String?, on: Boolean, enabled: Boolean, onTone: Color, filled: Boolean, size: Int, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    val ink = when {
        on && filled -> BS.base
        on -> onTone
        else -> BS.ink
    }
    Column(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.5f)
            .defaultMinSize(minHeight = 46.dp)
            .clip(shape)
            .background(if (on) (if (filled) onTone else onTone.copy(alpha = 0.16f)) else BS.ink.copy(alpha = 0.05f))
            .border(1.dp, if (on) (if (filled) Color.Transparent else onTone.copy(alpha = 0.5f)) else BS.ink.copy(alpha = 0.10f), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { selected = on }
            .padding(horizontal = 6.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(label, style = bsBody(size, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = ink, textAlign = TextAlign.Center)
        if (code != null) Text(code, style = bsBody(10).copy(fontFamily = FontFamily.Monospace), color = ink)
    }
}

/** One place, chosen from the vocabulary's sections (UX §5). */
@Composable
private fun RulesPlaceChoice(
    vocabulary: RulesView.Vocabulary,
    selection: RulePattern,
    onSelect: (RulePattern) -> Unit,
    whole: String = "Todo el servicio",
    notation: Boolean = false,
    enabled: Boolean = true,
    label: (RulesView.Vocabulary.Pattern) -> String = { it.label },
) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        RulesPlaces.sections(vocabulary, whole).forEach { section ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TeamEyebrow(section.title, BS.inkDim)
                RulesGrid(section.patterns, 140.dp) { pattern ->
                    RulesPlaceTile(
                        label = label(pattern),
                        code = if (notation) pattern.code else null,
                        on = pattern.wire == selection,
                        enabled = enabled,
                        onTone = BS.accent,
                        filled = true,
                        size = 14,
                    ) { onSelect(pattern.wire) }
                }
            }
        }
    }
}

// MARK: The bar (UX §9)

/** The bar under R1 and R2 while there is a draft: the strip, the blocked keys, the summary, «Deshacer», «Revisar y guardar». */
@Composable
internal fun RulesBarContent(state: RulesController.State, notesOpen: Boolean, toggleNotes: () -> Unit, act: (RulesAction) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val summary = RulesLogic.summary(state)
    Column(Modifier.fillMaxWidth().background(BS.base).navigationBarsPadding()) {
        RulesDivider()
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            RulesBarStrip(state, act)
            RulesLogic.blockedLines(state).forEach { (blocked, line) ->
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(line, style = bsBody(13), color = BS.warning, modifier = Modifier.weight(1f))
                    RulesQuiet("Quitar", { act(RulesAction.Drop(listOf(blocked.key))) }, tone = BS.warning)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(summary.title, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                    summary.first?.let { first ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            LineIcon(LineIcons.check, 11.dp, BS.positive)
                            Text(first, style = bsBody(13), color = BS.positive, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            summary.more?.let { Text(it, style = bsBody(13), color = BS.inkDim, maxLines = 1) }
                        }
                    }
                    summary.notesLabel?.let { label ->
                        Text(
                            label,
                            style = bsBody(13, BodyWeight.Semibold),
                            color = BS.warning,
                            modifier = Modifier.clickable(role = Role.Button, onClick = toggleNotes).padding(vertical = 2.dp),
                        )
                        if (notesOpen) summary.notes.forEach { Text(it, style = bsBody(13), color = BS.warning) }
                    }
                    summary.noops.forEach { Text(it, style = bsBody(13), color = BS.inkDim) }
                    summary.capLine?.let { Text(it, style = bsBody(12), color = BS.warning) }
                }
                Box {
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(BS.ink.copy(alpha = 0.06f))
                            .combinedClickable(
                                onClickLabel = RulesCopy.UNDO_LAST,
                                onLongClickLabel = "Más opciones",
                                onLongClick = { menu = true },
                                onClick = { act(RulesAction.Undo) },
                            )
                            .semantics { contentDescription = RulesCopy.UNDO_LAST },
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.undo, 18.dp, BS.ink) }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                        DropdownMenuItem(
                            text = { Text(RulesCopy.UNDO_LAST, style = bsBody(16), color = if (state.draft.canUndo) BS.ink else BS.inkDim) },
                            enabled = state.draft.canUndo,
                            onClick = {
                                menu = false
                                act(RulesAction.Undo)
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(RulesCopy.DISCARD_ALL, style = bsBody(16), color = BS.negative) },
                            onClick = {
                                menu = false
                                act(RulesAction.Discard)
                            },
                        )
                    }
                }
            }
            Box(Modifier.alpha(if (RulesLogic.reviewLit(state)) 1f else 0.4f)) {
                BrandButton(
                    text = if (state.checking) RulesCopy.CHECKING else RulesCopy.REVIEW,
                    onClick = { act(RulesAction.Review) },
                    busy = state.checking,
                    enabled = state.canSave,
                )
            }
        }
    }
}

@Composable
private fun RulesBarStrip(state: RulesController.State, act: (RulesAction) -> Unit) {
    val line = RulesLogic.strip(state) ?: return
    fun run(action: RulesLogic.StripAction) {
        when (action) {
            RulesLogic.StripAction.UndoLast -> act(RulesAction.Undo)
            RulesLogic.StripAction.Retry -> act(RulesAction.Retry)
            RulesLogic.StripAction.Discard -> act(RulesAction.Discard)
            is RulesLogic.StripAction.Open -> act(RulesAction.Open(action.sheet))
        }
    }
    when (state.strip) {
        is RulesController.Strip.Refused -> {
            val shape = RoundedCornerShape(12.dp)
            Column(
                Modifier.fillMaxWidth().clip(shape).background(BS.negative.copy(alpha = 0.10f)).border(1.dp, BS.negative.copy(alpha = 0.4f), shape).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(line.text, style = bsBody(14), color = BS.ink)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    line.actions.forEachIndexed { index, (label, action) ->
                        RulesQuiet(label, { run(action) }, tone = if (index == 0) BS.negative else BS.accent)
                    }
                }
            }
        }
        is RulesController.Strip.OverCap -> RulesStripBox(line.text, BS.warning)
        RulesController.Strip.Forbidden -> RulesStripBox(line.text, BS.negative)
        RulesController.Strip.Network, RulesController.Strip.Churning, RulesController.Strip.Invalid -> {
            val tone = if (state.strip == RulesController.Strip.Invalid) BS.negative else BS.warning
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(tone.copy(alpha = 0.10f)).padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(line.text, style = bsBody(14), color = BS.ink, modifier = Modifier.weight(1f))
                line.actions.forEach { (label, action) -> RulesQuiet(label, { run(action) }, tone = tone) }
            }
        }
        null -> Unit
    }
}

// MARK: R2 «Quién puede»

/**
 * R2 on one list: the segments, what the list means, the warnings, the search, «Todos» / «Ninguno», the ticks, «No
 * aparecen aquí». [edit] holds the ticks not yet handed to the draft; the screen's foot hands them over («Listo»).
 */
@Composable
internal fun RulesListsContent(
    state: RulesController.State,
    base: RulesView,
    list: String,
    onList: (String) -> Unit,
    edit: RulesListsEdit,
    onEdit: (RulesListsEdit) -> Unit,
    query: String,
    onQuery: (String) -> Unit,
    hiddenOpen: Boolean,
    onHidden: () -> Unit,
) {
    val current = base.list(list) ?: return
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Segments(edit.segments(base).map { (value, title, count) -> Segment(value, title, count) }, list, onList)
        Text(RulesCopy.listMeaning(current.list), style = bsBody(15), color = BS.inkMuted)
        val wrong = edit.wrongTipo(current)
        if (wrong.isNotEmpty()) {
            val shape = RoundedCornerShape(14.dp)
            Column(
                Modifier.fillMaxWidth().clip(shape).background(BS.warning.copy(alpha = 0.08f)).border(1.dp, BS.warning.copy(alpha = 0.4f), shape).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(RulesListsEdit.TIPO_TITLE, style = bsBody(15, BodyWeight.Semibold), color = BS.warning)
                Text(RulesListsEdit.TIPO_LEDE, style = bsBody(13), color = BS.inkMuted)
                wrong.forEach { member ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Face(member.name, member.photo, 32.dp)
                        Text(RulesListsEdit.tipoRow(member, current), style = bsBody(15), color = BS.ink, modifier = Modifier.weight(1f))
                        edit.wrongTipoButton(state, current, member)?.let { label ->
                            val leaving = !edit.isIn(state, current.list, member.pkey)
                            RulesQuiet(label, { onEdit(edit.set(state, current.list, member.pkey, leaving)) }, tone = BS.warning)
                        }
                    }
                }
            }
        }
        val cadence = edit.cadenceWarnings(base, current)
        if (cadence.isNotEmpty()) {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(BS.warning.copy(alpha = 0.08f)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(RulesListsEdit.CADENCE_TITLE, style = bsBody(15, BodyWeight.Semibold), color = BS.warning)
                cadence.forEach { Text(it.text, style = bsBody(13), color = BS.inkMuted) }
            }
        }
        SearchLine(query, onQuery, prompt = RulesListsEdit.search(current))
        if (state.editable) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RulesQuiet("Todos", { onEdit(edit.setAll(state, current, true)) })
                RulesQuiet("Ninguno", { onEdit(edit.setAll(state, current, false)) })
            }
        }
        val rows = edit.candidates(current, query)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle(edit.tickedTitle(state, current))
            edit.emptyLine(current, rows)?.let { Text(it, style = bsBody(15), color = BS.inkMuted) }
            rows.forEach { row ->
                val on = edit.isIn(state, current.list, row.pkey)
                RulesCheckRow(
                    name = row.name,
                    photo = row.photo,
                    detail = edit.whereNow(base, row.pkey),
                    on = on,
                    mark = edit.mark(state, current, row),
                    markTone = if (on) BS.positive else BS.negative,
                    disabledWhy = edit.disabledWhy(state, row),
                ) { onEdit(edit.set(state, current.list, row.pkey, !on)) }
            }
        }
        val hidden = edit.hidden(base, current)
        if (hidden.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onHidden).defaultMinSize(minHeight = 44.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SheetTitle("No aparecen aquí", Modifier.weight(1f), count = hidden.size)
                    LineIcon(if (hiddenOpen) LineIcons.chevronUp else LineIcons.chevronDown, 14.dp, BS.inkDim)
                }
                if (hiddenOpen) {
                    Text(edit.hiddenLine(current), style = bsBody(13), color = BS.inkDim)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        hidden.forEach { voice ->
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Face(voice.name, voice.photo, 24.dp)
                                Text(voice.name, style = bsBody(13), color = BS.inkMuted)
                            }
                        }
                    }
                }
            }
        }
        edit.outsideLine(current)?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        Text(RulesCopy.LISTS_FOOTNOTE, style = bsBody(13), color = BS.inkDim)
    }
}

// MARK: The sheets' frame

/** A full-height sheet: [header], the scrolling [content], and the pinned [foot]. A swipe closes it only while [canHide]. */
@Composable
internal fun RulesSheetFrame(
    onDismiss: () -> Unit,
    canHide: Boolean = true,
    header: @Composable () -> Unit,
    foot: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val hide by rememberUpdatedState(canHide)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || hide })
    ModalBottomSheet(onDismissRequest = { if (hide) onDismiss() }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            header()
            Column(
                Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp),
                content = content,
            )
            foot?.invoke()
        }
    }
}

/** A sheet's head: the face (a person's sheet), the eyebrow, the title in capitals, «Cerrar». */
@Composable
internal fun RulesSheetHeader(eyebrow: String, title: String, name: String? = null, photo: String? = null, close: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (name != null) Face(name, photo, 56.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            TeamEyebrow(eyebrow)
            Text(title.uppercase(), style = bsDisplay(26), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
        }
        TeamCapsuleButton("Cerrar", close)
    }
}

/** A step's head inside a sheet: «‹ Atrás». */
@Composable
private fun RulesBackRow(back: () -> Unit) {
    Row(
        Modifier
            .padding(start = 8.dp, top = 4.dp, bottom = 4.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = back)
            .defaultMinSize(minHeight = 44.dp)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        LineIcon(LineIcons.chevronLeft, 16.dp, BS.accent)
        Text("Atrás", style = bsBody(16, BodyWeight.Semibold), color = BS.accent)
    }
}

/** The pinned foot: why «Listo» waits, «Listo», «Cancelar». */
@Composable
internal fun RulesSheetFoot(note: String?, noteTone: Color = BS.inkDim, done: String, enabled: Boolean, commit: () -> Unit, cancel: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(BS.base)) {
        RulesDivider()
        Column(
            Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            note?.let { Text(it, style = bsBody(13), color = noteTone, modifier = Modifier.fillMaxWidth()) }
            BrandButton(done, commit, enabled = enabled)
            AdminTextButton("Cancelar", cancel, strong = false, size = 15)
        }
    }
}

// MARK: S1 «Reglas de …»

/** S1's steps inside the same sheet: «¿Cuántas veces al mes?» and «Semana libre», each with its editor's local copy. */
private sealed interface RulesPersonStep {
    data class Count(val editor: RulesCountEditor) : RulesPersonStep
    data class Week(val editor: RulesWeekEditor) : RulesPersonStep
}

@Composable
private fun RulesPersonHost(controller: RulesController, runner: AdminRunner, state: RulesController.State, base: RulesView, pkey: String) {
    var model by remember(pkey) { mutableStateOf(RulesPersonSheet.open(pkey, state, base)) }
    var step by remember(pkey) { mutableStateOf<RulesPersonStep?>(null) }
    var confirmClear by remember(pkey) { mutableStateOf(false) }
    LaunchedEffect(confirmClear) {
        if (confirmClear) {
            delay(3_000)
            confirmClear = false
        }
    }
    val name = model.name(base)
    val edit = model.edit
    val countCanAdd = model.canAdd(base) && model.card(base)?.countsLocked == null
    val weekCanAdd = model.canAdd(base)
    val current = step
    RulesSheetFrame(
        // Back (or the scrim) on a step goes back to the person; a swipe never drops a step's edit.
        onDismiss = { if (step != null) step = null else controller.closeSheet() },
        canHide = current == null,
        header = {
            if (current == null) {
                RulesSheetHeader("Reglas de", name, name, base.photo(pkey)) { controller.closeSheet() }
            } else {
                RulesBackRow { step = null }
            }
        },
        foot = when {
            current is RulesPersonStep.Count && countCanAdd -> {
                {
                    RulesSheetFoot(
                        note = if (current.editor.duplicate(edit)) RulesCountEditor.DUPLICATE_NOTE else null,
                        noteTone = BS.warning,
                        done = "Listo",
                        enabled = current.editor.canCommit(edit),
                        commit = {
                            model = model.with(current.editor.commit(edit))
                            step = null
                        },
                        cancel = { step = null },
                    )
                }
            }
            current is RulesPersonStep.Week && weekCanAdd -> {
                {
                    RulesSheetFoot(
                        note = if (current.editor.duplicate(edit)) RulesWeekEditor.DUPLICATE_NOTE else null,
                        noteTone = BS.warning,
                        done = "Listo",
                        enabled = current.editor.canCommit(edit),
                        commit = {
                            model = model.with(current.editor.commit(edit))
                            step = null
                        },
                        cancel = { step = null },
                    )
                }
            }
            current == null && model.editable(state, base) -> {
                {
                    RulesSheetFoot(
                        note = model.footNote(state, base),
                        noteTone = rulesTone(model.footTone(state, base)),
                        done = "Listo",
                        enabled = model.canCommit(state, base),
                        commit = {
                            val changes = model.changes
                            controller.closeSheet()
                            runner.act { controller.commit(changes, RulesOpen.Person(pkey)) }
                        },
                        cancel = { controller.closeSheet() },
                    )
                }
            }
            else -> null
        },
    ) {
        when (current) {
            is RulesPersonStep.Count -> RulesCountContent(
                base = base,
                edit = edit,
                editor = current.editor,
                onEditor = { step = RulesPersonStep.Count(it) },
                canAdd = countCanAdd,
                name = name,
                remove = if (current.editor.original != null) {
                    {
                        model = model.with(current.editor.remove(edit))
                        step = null
                    }
                } else {
                    null
                },
            )
            is RulesPersonStep.Week -> RulesWeekContent(
                base = base,
                editor = current.editor,
                onEditor = { step = RulesPersonStep.Week(it) },
                canAdd = weekCanAdd,
                remove = if (current.editor.original != null) {
                    {
                        model = model.with(current.editor.remove(edit))
                        step = null
                    }
                } else {
                    null
                },
            )
            null -> RulesPersonContent(
                state = state,
                base = base,
                model = model,
                onEdit = { model = model.with(it) },
                openCount = { step = RulesPersonStep.Count(RulesCountEditor.open(it, model.edit)) },
                openWeek = { step = RulesPersonStep.Week(RulesWeekEditor.open(it)) },
                confirmClear = confirmClear,
                onClear = {
                    if (confirmClear) {
                        model = model.with(model.edit.cleared())
                        confirmClear = false
                    } else {
                        confirmClear = true
                    }
                },
            )
        }
    }
}

@Composable
private fun rulesTone(tone: RulesPersonSheet.Tone): Color = when (tone) {
    RulesPersonSheet.Tone.Dim -> BS.inkDim
    RulesPersonSheet.Tone.Warning -> BS.warning
    RulesPersonSheet.Tone.Negative -> BS.negative
}

/** S1's sections over the sheet's local copy ([model]); [onEdit] takes the next copy. */
@Composable
internal fun ColumnScope.RulesPersonContent(
    state: RulesController.State,
    base: RulesView,
    model: RulesPersonSheet,
    onEdit: (RulesPersonDraft) -> Unit,
    openCount: (RulesCountID?) -> Unit,
    openWeek: (RulesView.Week?) -> Unit,
    confirmClear: Boolean,
    onClear: () -> Unit,
) {
    val edit = model.edit
    val editable = model.editable(state, base)
    model.notices(base).forEach { (text, tone) -> RulesStripBox(text, rulesTone(tone)) }
    if (state.showNotation) model.notation(base)?.let { RulesMono(it, 12) }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle("Nunca le toca", count = edit.never.size)
        RulesPlaces.sections(base.vocabulary).forEach { section ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TeamEyebrow(section.title, BS.inkDim)
                RulesGrid(section.patterns, 104.dp) { pattern ->
                    val on = pattern.wire in edit.never
                    RulesPlaceTile(
                        label = pattern.label,
                        code = if (state.showNotation) pattern.code else null,
                        on = on,
                        enabled = model.canToggleNever(state, base, pattern.wire),
                        onTone = BS.negative,
                        filled = false,
                        size = 13,
                    ) { onEdit(edit.toggleNever(pattern.wire)) }
                }
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Veces al mes", count = edit.counts.size)
        model.countIds(base).forEach { id ->
            RulesClauseRow(base.label(id.pattern), model.countDetail(id), model.countChanged(id), editable) { openCount(id) }
        }
        if (model.canAddCount(state, base)) RulesQuiet("+ Añadir un número", { openCount(null) })
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Semanas libres", count = edit.weeks.size)
        model.weeks(base).forEach { week ->
            RulesClauseRow(model.weekTitle(week), model.weekDetail(week, base), model.weekChanged(week), editable) { openWeek(week) }
        }
        if (model.canAddWeek(state, base)) RulesQuiet("+ Añadir una semana", { openWeek(null) })
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Domingos")
        RulesSwitchRow(RulesPersonSheet.CADENCE_TITLE, RulesPersonSheet.CADENCE_DETAIL, edit.cadence, model.cadenceEnabled(state, base)) {
            onEdit(edit.copy(cadence = it))
        }
        if (edit.cadence) {
            Text(RulesPersonSheet.CADENCE_NOTE, style = bsBody(13), color = BS.inkMuted)
            model.cadenceOutside(base)?.let { Text(it, style = bsBody(13), color = BS.warning) }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Equidad")
        RulesSwitchRow(RulesPersonSheet.EXEMPT_TITLE, RulesPersonSheet.EXEMPT_DETAIL, edit.balance == RuleBalance.Exempt, model.exemptEnabled(state, base)) {
            onEdit(edit.exempt(it, model.initial))
        }
        if (edit.balance == RuleBalance.Exempt) Text(RulesPersonSheet.EXEMPT_NOTE, style = bsBody(13), color = BS.inkMuted)
        val slack = edit.balance
        if (slack is RuleBalance.Slack) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        RulesPersonSheet.slackLine(slack.value),
                        style = bsBody(15, BodyWeight.Semibold).copy(textDecoration = TextDecoration.LineThrough),
                        color = BS.inkDim,
                    )
                    Text(RulesPersonSheet.SLACK_NOTE, style = bsBody(13), color = BS.inkDim)
                }
                if (editable) RulesQuiet("Quitar", { onEdit(edit.removeSlack()) }, tone = BS.negative)
            }
        }
    }

    if (model.showsClear(state, base)) RulesQuiet(model.clearLabel(base, confirmClear), onClear, tone = BS.negative, fill = true)
}

@Composable
private fun RulesClauseRow(title: String, detail: String, changed: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .cardSurface()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .defaultMinSize(minHeight = 56.dp)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(detail, style = bsBody(13), color = BS.inkDim)
        }
        if (changed) RulesPill("Sin guardar", BS.accent)
        LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim)
    }
}

// MARK: S1a «¿Cuántas veces al mes?»

@Composable
internal fun ColumnScope.RulesCountContent(
    base: RulesView,
    edit: RulesPersonDraft,
    editor: RulesCountEditor,
    onEditor: (RulesCountEditor) -> Unit,
    canAdd: Boolean,
    name: String,
    remove: (() -> Unit)?,
) {
    Text(RulesCountEditor.TITLE, style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
    if (!canAdd) RulesStripBox(RulesCountEditor.ONLY_REMOVE, BS.warning)
    SheetTitle("Dónde")
    RulesPlaceChoice(base.vocabulary, editor.pattern, { onEditor(editor.copy(pattern = it)) }, whole = "Días completos", enabled = canAdd)
    SheetTitle("Límite")
    Box(Modifier.alpha(if (canAdd) 1f else 0.5f)) {
        Segments(RulesCountEditor.limitLabels(base).map { (value, label) -> Segment(value, label) }, editor.limit, { if (canAdd) onEditor(editor.copy(limit = it)) })
    }
    SheetTitle("Cuántas")
    RulesSwitchRow(RulesCountEditor.BY_SUNDAYS, RulesCountEditor.BY_SUNDAYS_DETAIL, editor.bySundays, canAdd) { onEditor(editor.copy(bySundays = it)) }
    if (editor.bySundays) {
        RulesStepper("menos ${editor.minus}", 40, "menos ${editor.minus}", canAdd, editor.minus > 0, editor.minus < 5, { onEditor(editor.withMinus(editor.minus - 1)) }) {
            onEditor(editor.withMinus(editor.minus + 1))
        }
        Text(editor.sundaysLine, style = bsBody(13), color = BS.inkDim)
    } else {
        RulesStepper("${editor.number}", 48, "${editor.number} veces al mes", canAdd, editor.number > 0, editor.number < 31, { onEditor(editor.withNumber(editor.number - 1)) }) {
            onEditor(editor.withNumber(editor.number + 1))
        }
    }
    if (editor.duplicate(edit)) Text(editor.duplicateLine(name, base), style = bsBody(14), color = BS.warning)
    if (remove != null) RulesQuiet("Quitar este número", remove, tone = BS.negative)
}

/** A big number with − and +. */
@Composable
private fun RulesStepper(text: String, size: Int, spoken: String, enabled: Boolean, canDown: Boolean, canUp: Boolean, down: () -> Unit, up: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(text, style = bsDisplay(size), color = BS.ink, modifier = Modifier.weight(1f).semantics { contentDescription = spoken })
        PlannerRoundButton(LineIcons.minus, "Menos", enabled && canDown, down)
        PlannerRoundButton(LineIcons.plus, "Más", enabled && canUp, up)
    }
}

// MARK: S1b «Semana libre»

@Composable
internal fun ColumnScope.RulesWeekContent(base: RulesView, editor: RulesWeekEditor, onEditor: (RulesWeekEditor) -> Unit, canAdd: Boolean, remove: (() -> Unit)?) {
    Text(RulesWeekEditor.TITLE, style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
    if (!canAdd) RulesStripBox(RulesWeekEditor.ONLY_REMOVE, BS.warning)
    SheetTitle("Semana")
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        RulesWeekEditor.WEEKS.forEach { n ->
            val on = editor.week == n
            Box(
                Modifier
                    .size(48.dp)
                    .alpha(if (canAdd) 1f else 0.5f)
                    .clip(CircleShape)
                    .background(if (on) BS.accent else BS.ink.copy(alpha = 0.06f))
                    .clickable(enabled = canAdd, role = Role.Button) { onEditor(editor.copy(week = n)) }
                    .semantics {
                        contentDescription = "Semana $n"
                        selected = on
                    },
                contentAlignment = Alignment.Center,
            ) { Text("$n", style = bsBody(18, BodyWeight.Semibold), color = if (on) BS.base else BS.ink) }
        }
    }
    SheetTitle("Qué no le toca esa semana")
    RulesPlaceChoice(base.vocabulary, editor.pattern, { onEditor(editor.copy(pattern = it)) }, whole = "Días completos", enabled = canAdd, label = RulesWeekEditor::label)
    if (remove != null) RulesQuiet("Quitar esta semana", remove, tone = BS.negative)
}

// MARK: P «Elegir persona»

@Composable
private fun RulesPickHost(controller: RulesController, base: RulesView) {
    var query by remember { mutableStateOf("") }
    RulesSheetFrame(
        onDismiss = { controller.closeSheet() },
        header = { RulesSheetHeader(RulesPicker.eyebrow(true), RulesPicker.TITLE) { controller.closeSheet() } },
    ) {
        RulesPickerContent(base, query, { query = it }, excluded = emptySet(), newCard = true) { controller.open(RulesOpen.Person(it)) }
    }
}

/** P's list: the search, the groups, why a row cannot be picked, «¿No está?». */
@Composable
internal fun ColumnScope.RulesPickerContent(base: RulesView, query: String, onQuery: (String) -> Unit, excluded: Set<String>, newCard: Boolean, pick: (String) -> Unit) {
    SearchLine(query, onQuery, prompt = "Buscar por nombre")
    if (RulesPicker.nobody(base, query)) Text(RulesPicker.NO_MATCH, style = bsBody(15), color = BS.inkMuted)
    RulesPicker.groups(base, query, newCard).forEach { group ->
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SheetTitle(group.title, count = group.voices.size)
            group.voices.forEach { voice ->
                val why = RulesPicker.why(voice, excluded, newCard)
                val taken = voice.pkey in excluded
                Row(
                    Modifier
                        .fillMaxWidth()
                        .alpha(if (why != null) 0.6f else 1f)
                        .clickable(enabled = why == null, role = Role.Button) { pick(voice.pkey) }
                        .semantics(mergeDescendants = true) {}
                        .defaultMinSize(minHeight = 56.dp)
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Face(voice.name, voice.photo, 44.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(voice.name, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                        why?.let { Text(it, style = bsBody(13), color = if (taken) BS.inkDim else BS.warning) }
                    }
                }
            }
        }
    }
    Text(RulesPicker.MISSING, style = bsBody(13), color = BS.inkDim)
}

// MARK: S2 «No coinciden»

@Composable
private fun RulesPairHost(controller: RulesController, runner: AdminRunner, state: RulesController.State, base: RulesView, key: RuleKey?) {
    var model by remember(key) { mutableStateOf(RulesPairSheet.open(key)) }
    // The picker for slot A (true) or B (false), inside the same sheet.
    var picking by remember(key) { mutableStateOf<Boolean?>(null) }
    var query by remember(key) { mutableStateOf("") }
    val slotA = picking
    val canEdit = state.editable && !model.onlyRemove(base)
    RulesSheetFrame(
        onDismiss = { if (picking != null) picking = null else controller.closeSheet() },
        canHide = slotA == null,
        header = {
            if (slotA != null) {
                RulesSheetHeader(RulesPicker.eyebrow(false), RulesPicker.TITLE) { picking = null }
            } else {
                RulesSheetHeader(model.eyebrow, RulesPairSheet.TITLE) { controller.closeSheet() }
            }
        },
        foot = if (slotA == null && canEdit) {
            {
                RulesSheetFoot(
                    note = model.note(state, base),
                    noteTone = if (model.exists(state, base)) BS.warning else BS.inkDim,
                    done = model.doneLabel,
                    enabled = model.canCommit(state, base),
                    commit = {
                        val changes = model.changes
                        val touched = model.touched
                        controller.closeSheet()
                        runner.act { controller.commit(changes, touched) }
                    },
                    cancel = { controller.closeSheet() },
                )
            }
        } else {
            null
        },
    ) {
        if (slotA != null) {
            RulesPickerContent(base, query, { query = it }, model.excludedFor(slotA), newCard = false) { pkey ->
                model = if (slotA) model.pickA(pkey) else model.pickB(pkey)
                query = ""
                picking = null
            }
        } else {
            RulesPairContent(
                state = state,
                base = base,
                model = model,
                pick = { picking = it },
                onPattern = { model = model.copy(pattern = it) },
                remove = model.key?.takeIf { state.editable }?.let { k ->
                    {
                        controller.closeSheet()
                        runner.act { controller.commit(mapOf(k to RuleValue.Flag(false)), null) }
                    }
                },
            )
        }
    }
}

/** S2: the two people, the place, what they already have between them, «Quitar esta regla». [pick] takes slot A (true) or B. */
@Composable
internal fun ColumnScope.RulesPairContent(
    state: RulesController.State,
    base: RulesView,
    model: RulesPairSheet,
    pick: (Boolean) -> Unit,
    onPattern: (RulePattern) -> Unit,
    remove: (() -> Unit)?,
) {
    val onlyRemove = model.onlyRemove(base)
    val canEdit = !onlyRemove && state.editable
    Text(RulesPairSheet.LEDE, style = bsBody(15), color = BS.inkMuted)
    if (onlyRemove) RulesStripBox(RulesPairSheet.ONLY_REMOVE, BS.warning)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        RulesSlot(base, model.a, canEdit, Modifier.weight(1f)) { pick(true) }
        Text("y", style = bsBody(16, BodyWeight.Semibold), color = BS.info)
        RulesSlot(base, model.b, canEdit, Modifier.weight(1f)) { pick(false) }
    }
    SheetTitle(RulesPairSheet.WHERE)
    RulesPlaceChoice(base.vocabulary, model.pattern, onPattern, notation = state.showNotation, enabled = canEdit)
    val between = model.between(base)
    model.noneBetween(base)?.let { Text(it, style = bsBody(14), color = BS.inkDim) }
    if (between.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Ya tienen:", style = bsBody(14, BodyWeight.Semibold), color = BS.inkMuted)
            between.forEach { RulesSentence(it.sentence) }
        }
    }
    if (remove != null) RulesQuiet(RulesPairSheet.REMOVE, remove, tone = BS.negative)
    Text(RulesCopy.DRAFT_FOOTNOTE, style = bsBody(13), color = BS.inkDim)
}

@Composable
private fun RulesSlot(base: RulesView, pkey: String?, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 110.dp)
            .padding(vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (pkey != null) {
            Face(base.name(pkey), base.photo(pkey), 56.dp)
            Text(base.name(pkey), style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (enabled) Text("Cambiar", style = bsBody(13), color = BS.accent)
        } else {
            Box(Modifier.size(56.dp).dashedBorder(BS.inkDim, 28.dp))
            Text("Elegir", style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
        }
    }
}

// MARK: S3 «Cada semana»

@Composable
private fun RulesGroupHost(controller: RulesController, runner: AdminRunner, state: RulesController.State, base: RulesView, key: RuleKey?) {
    var model by remember(key) { mutableStateOf(RulesGroupSheet.open(key)) }
    var query by remember(key) { mutableStateOf("") }
    val canEdit = state.editable && !model.onlyRemove(base)
    RulesSheetFrame(
        onDismiss = { controller.closeSheet() },
        header = { RulesSheetHeader(model.eyebrow, RulesGroupSheet.TITLE) { controller.closeSheet() } },
        foot = if (canEdit) {
            {
                RulesSheetFoot(
                    note = model.note(state, base),
                    noteTone = if (model.exists(state, base)) BS.warning else BS.inkDim,
                    done = model.doneLabel,
                    enabled = model.canCommit(state, base),
                    commit = {
                        val changes = model.changes
                        val touched = model.touched
                        controller.closeSheet()
                        runner.act { controller.commit(changes, touched) }
                    },
                    cancel = { controller.closeSheet() },
                )
            }
        } else {
            null
        },
    ) {
        RulesGroupContent(
            state = state,
            base = base,
            model = model,
            onModel = { model = it },
            query = query,
            onQuery = { query = it },
            remove = model.key?.takeIf { state.editable }?.let { k ->
                {
                    controller.closeSheet()
                    runner.act { controller.commit(mapOf(k to RuleValue.Flag(false)), null) }
                }
            },
        )
    }
}

/** S3: the place, the people (2 to 12), «Quitar este grupo». */
@Composable
internal fun ColumnScope.RulesGroupContent(
    state: RulesController.State,
    base: RulesView,
    model: RulesGroupSheet,
    onModel: (RulesGroupSheet) -> Unit,
    query: String,
    onQuery: (String) -> Unit,
    remove: (() -> Unit)?,
) {
    val onlyRemove = model.onlyRemove(base)
    Text(RulesGroupSheet.LEDE, style = bsBody(15), color = BS.inkMuted)
    if (onlyRemove) RulesStripBox(RulesGroupSheet.ONLY_REMOVE, BS.warning)
    SheetTitle(RulesGroupSheet.WHERE)
    RulesPlaceChoice(base.vocabulary, model.pattern, { onModel(model.copy(pattern = it)) }, notation = state.showNotation, enabled = !onlyRemove && state.editable)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle(model.countTitle)
        model.sizeLine?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
    }
    SearchLine(query, onQuery, prompt = "Buscar por nombre")
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        model.rows(state, base, query).forEach { row ->
            RulesCheckRow(name = row.name, photo = row.photo, detail = null, on = row.on, disabledWhy = row.disabledWhy) { onModel(model.toggle(row.pkey)) }
        }
    }
    if (remove != null) RulesQuiet(RulesGroupSheet.REMOVE, remove, tone = BS.negative)
    Text(RulesCopy.DRAFT_FOOTNOTE, style = bsBody(13), color = BS.inkDim)
}

// MARK: S4 «Guardar reglas»

@Composable
private fun RulesReviewHost(controller: RulesController, runner: AdminRunner, state: RulesController.State) {
    val result = (state.answer as? RulesController.Answer.Changed)?.result
    RulesSheetFrame(
        onDismiss = { controller.closeSheet() },
        canHide = !RulesLogic.reviewLocked(state),
        header = {},
        foot = if (result != null) {
            {
                RulesReviewFoot(
                    saving = state.saving,
                    enabled = RulesLogic.canPressSave(state),
                    save = { runner.act { controller.save() } },
                    keepEditing = { controller.closeSheet() },
                )
            }
        } else {
            null
        },
    ) {
        if (result != null) {
            RulesReviewContent(state, result) { runner.act { controller.verifyUnknown() } }
        } else {
            Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(28.dp), color = BS.accent, strokeWidth = 2.dp)
            }
        }
    }
}

/** S4's lines: the lists, the rules, «Ya estaba así», the notices, what the rules already had, who hears. */
@Composable
internal fun ColumnScope.RulesReviewContent(state: RulesController.State, result: RulesCheckResult, verify: () -> Unit) {
    Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        TeamEyebrow(RulesLogic.reviewCount(result))
        Text("GUARDAR REGLAS", style = bsDisplay(28), color = BS.ink, modifier = Modifier.semantics { heading() })
    }
    state.saveLine?.let { RulesStripBox(it, BS.negative) }
    if (state.unknownSave) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(BS.warning.copy(alpha = 0.10f)).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(RulesCopy.UNKNOWN, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            RulesQuiet(RulesCopy.VERIFY, verify)
        }
    }
    val lists = RulesLogic.reviewLists(result)
    if (lists.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SheetTitle("Listas", count = lists.size)
            lists.forEach { item ->
                Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(RulesLogic.poolHead(item), style = bsBody(15, BodyWeight.Semibold), color = if (item.sign == "+") BS.positive else BS.negative)
                    item.effect?.let { Text(it.replaceFirstChar { c -> c.uppercase() }, style = bsBody(13), color = BS.inkMuted) }
                }
            }
        }
    }
    val rules = RulesLogic.reviewRules(result)
    if (rules.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetTitle("Reglas", count = rules.size)
            rules.forEach { item ->
                Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val eyebrow = RulesLogic.ruleEyebrow(item)
                    when (item.kind) {
                        "removed" -> {
                            TeamEyebrow(eyebrow ?: "", BS.negative)
                            Text(item.text ?: "", style = bsBody(15).copy(textDecoration = TextDecoration.LineThrough), color = BS.inkMuted)
                        }
                        "changed" -> {
                            TeamEyebrow(eyebrow ?: "", BS.accent)
                            Text(item.before ?: "", style = bsBody(14).copy(textDecoration = TextDecoration.LineThrough), color = BS.inkDim)
                            Text(item.after ?: "", style = bsBody(15), color = BS.ink)
                        }
                        "new" -> {
                            TeamEyebrow(eyebrow ?: "", BS.positive)
                            Text(item.text ?: "", style = bsBody(15), color = BS.ink)
                        }
                        else -> Text(item.line, style = bsBody(15), color = BS.ink)
                    }
                }
            }
        }
    }
    if (result.noops.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle(RulesCopy.ALREADY_SO, count = result.noops.size)
            result.noops.forEach { Text(it, style = bsBody(14), color = BS.inkDim) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Avisos", count = result.notes.size)
        if (result.notes.isEmpty()) Text(RulesCopy.NO_NOTES, style = bsBody(14), color = BS.inkDim)
        result.notes.forEach { Text(it, style = bsBody(14), color = BS.warning) }
    }
    if (result.existing.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle("Problemas que las reglas ya tenían", count = result.existing.size)
            Text(RulesCopy.EXISTING_LEDE, style = bsBody(13), color = BS.inkDim)
            result.existing.forEach { Text(it, style = bsBody(14), color = BS.warning) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("A quién le llega")
        Text(RulesCopy.WHO_HEARS, style = bsBody(14), color = BS.inkMuted)
    }
}

/** S4's foot: «Guardar reglas» («Guardando…»), «Seguir editando», the line under them. */
@Composable
internal fun RulesReviewFoot(saving: Boolean, enabled: Boolean, save: () -> Unit, keepEditing: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(BS.base)) {
        RulesDivider()
        Column(
            Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            BrandButton(if (saving) RulesCopy.SAVING else RulesCopy.SAVE, save, busy = saving, enabled = enabled)
            AdminTextButton(RulesCopy.KEEP_EDITING, keepEditing, enabled = !saving, strong = false, size = 15)
            Text(RulesCopy.SAVE_FOOTNOTE, style = bsBody(12), color = BS.inkDim, textAlign = TextAlign.Center)
        }
    }
}
