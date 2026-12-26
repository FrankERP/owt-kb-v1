@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.MonthBoard
import com.owtbackstage.core.MonthCheckAnswer
import com.owtbackstage.core.MonthCopyOpen
import com.owtbackstage.core.MonthCreateSheet
import com.owtbackstage.core.MonthCreateType
import com.owtbackstage.core.MonthDeletesSheet
import com.owtbackstage.core.MonthEditController
import com.owtbackstage.core.MonthEditCopy
import com.owtbackstage.core.MonthEditState
import com.owtbackstage.core.MonthEditViews
import com.owtbackstage.core.MonthFairness
import com.owtbackstage.core.MonthFairnessOutcome
import com.owtbackstage.core.MonthFairnessSheet
import com.owtbackstage.core.MonthHeaderForm
import com.owtbackstage.core.MonthLens
import com.owtbackstage.core.MonthMoveSheet
import com.owtbackstage.core.MonthPeopleGroup
import com.owtbackstage.core.MonthPeopleSort
import com.owtbackstage.core.MonthPersonNote
import com.owtbackstage.core.MonthPersonOpen
import com.owtbackstage.core.MonthRuleQuestion
import com.owtbackstage.core.MonthSeatOpen
import com.owtbackstage.core.MonthSeatRef
import com.owtbackstage.core.MonthServiceKind
import com.owtbackstage.core.MonthServicesFilter
import com.owtbackstage.core.MonthSheet
import com.owtbackstage.core.MonthSwapKind
import com.owtbackstage.core.MonthSwapSheet
import com.owtbackstage.core.MonthTap
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamSection
import com.owtbackstage.core.capitalizedFirst
import kotlinx.coroutines.delay

// «Editar mes» (the iPhone's Views/MonthEditViews.swift and MonthEditSheets.swift; ADR-0091 A-M3): one month already
// saved, read three ways over the SAME draft: «Servicios» (the columns), «Lugares» (the rows), «Personas» (the
// participation and the fairness panel). Every seat edit opens the sheets the admin knows from «Editar equipo», is
// judged by the server («Revisando…»), and lands in one draft with one bar, one confirmation in words and one
// «Guardar». A service's page is pushed inside the screen (the controller's `openService`), over the same draft.
//
// As Conversation.kt says, the host (MonthEditScreen) takes core's MonthEditController and an [AdminRunner], collects
// its StateFlow and hands every call to the runner; the controller keeps which sheet is up (one at a time). Everything
// else here takes plain values (or a core sheet object), so a test can draw it.

// MARK: Icons

/** The month's extra line icons, drawn like [LineIcons] (24×24 lucide paths, a 2px round stroke). */
internal object MonthIcons {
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

    val pencil = icon(
        "pencil",
        "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
        "m15 5 4 4",
    )
    val scale = icon(
        "scale",
        "m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z",
        "m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z",
        "M7 21h10",
        "M12 3v18",
        "M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2",
    )
    val wand = icon("wand", "m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72", "m14 7 3 3", "M5 6v4", "M19 14v4", "M10 2v2", "M7 8H3", "M21 16h-4", "M11 3H9")
    val arrowRightCircle = icon("arrow-right-circle", circle(12f, 12f, 10f), "M8 12h8", "m12 16 4-4-4-4")
    val target = icon("target", circle(12f, 12f, 10f), circle(12f, 12f, 6f), circle(12f, 12f, 2f))
    val sort = icon("arrow-up-down", "m21 16-4 4-4-4", "M17 20V4", "m3 8 4-4 4 4", "M7 4v16")
    val checkCircle = icon("check-circle", circle(12f, 12f, 10f), "m9 12 2 2 4-4")
    val circleEmpty = icon("circle", circle(12f, 12f, 10f))
}

// MARK: The row in «Opciones de servicios»

/** «Editar mes» in the Admin tab's «Opciones de servicios»: it pushes [MonthEditScreen]. */
@Composable
fun MonthEditOption(onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        IconTile(LineIcons.calendar, BS.accent)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(MonthEditCopy.TITLE, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(MonthEditCopy.ENTRY_SUBTITLE, style = bsBody(13), color = BS.inkDim)
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
    }
}

// MARK: The screen

/** What the month's lenses and the service page ask of the screen. */
class MonthEditHandlers(
    val present: (MonthSheet) -> Unit = {},
    val openService: (String) -> Unit = {},
    val openSeat: (MonthSeatOpen) -> Unit = {},
    /** «Copiar a todo el mes» from one service's row («Lugares»). */
    val copy: (MonthBoard.Service, MonthBoard.Seat) -> Unit = { _, _ -> },
    /** «Quitar {lugar} del mes» for a row this draft added. */
    val removeRow: (String) -> Unit = {},
    /** «Intentar de nuevo» after a failed opening. */
    val retry: () -> Unit = {},
)

/**
 * «Editar mes», pushed from the Admin tab under the app's top bar.
 *
 * - [controller]: made once per visit, `MonthEditController(today, MonthEditController.Calls.live(api, app, drafts))`
 *   with Mexico City's `YYYY-MM-DD`; it goes with the page.
 * - [photos]: faces by unique name across the services the app holds (`MonthPlanPhotos.from(services)`).
 * - [leave] pops the page. Bump [leaveRequests] from the top bar's back arrow: an open service page goes back to the
 *   month first, and a draft (or a save whose answer never came) asks «¿Descartar…?» first, as the system back does.
 *   Nothing leaves while a save is on its way.
 */
@Composable
fun MonthEditScreen(
    controller: MonthEditController,
    runner: AdminRunner,
    photos: Map<String, String>,
    leave: () -> Unit,
    leaveRequests: Int = 0,
) {
    val st by controller.state.collectAsState()
    val edit = st.edit
    var lens by rememberSaveable(controller) { mutableStateOf(MonthLens.Servicios) }
    var askMonth by remember(controller) { mutableStateOf<String?>(null) }
    var askLeave by remember(controller) { mutableStateOf(false) }

    LaunchedEffect(controller) {
        val now = controller.state.value.edit
        if (now.board == null && !now.checking) runner.act { controller.check(emptyList()) }
    }
    HapticOn(st.taps, Haptic.Toggle)
    HapticOn(st.landed, Haptic.Done)
    HapticOn(edit.sentBack, Haptic.Warn)

    val latest by rememberUpdatedState(st)
    fun back() {
        val now = latest
        when {
            now.edit.saving -> Unit
            now.openService != null -> runner.act { controller.openService(null) }
            now.asksBeforeLeaving -> askLeave = true
            else -> leave()
        }
    }
    BackHandler(enabled = st.openService != null || st.asksBeforeLeaving || edit.saving) { back() }
    val requestsAtOpen = remember(controller) { leaveRequests }
    LaunchedEffect(leaveRequests) { if (leaveRequests > requestsAtOpen) back() }

    val handlers = remember(controller, runner) {
        MonthEditHandlers(
            present = { sheet -> runner.act { controller.present(sheet) } },
            openService = { id -> runner.act { controller.openService(id) } },
            openSeat = { open -> runner.act { controller.openSeat(open) } },
            copy = { service, seat -> runner.act { controller.copy(service, seat) } },
            removeRow = { row -> runner.act { controller.removeAddedRow(row) } },
            retry = { runner.act { controller.retry() } },
        )
    }
    val monthLabel = controller.monthLabel(st.month)

    Column(Modifier.fillMaxSize().background(BS.base)) {
        val open = st.openService
        if (open == null) {
            MonthEditHeader(
                months = controller.months.map { it to controller.monthLabel(it) },
                month = st.month,
                lens = lens,
                highlight = st.highlight?.let { MonthEditViews.name(edit, it) },
                actionsEnabled = edit.board != null && !edit.saving,
                onMonth = { chosen ->
                    when (val tap = MonthEditViews.monthTap(st, chosen)) {
                        MonthTap.Stay -> Unit
                        is MonthTap.Open -> runner.act { controller.open(tap.month) }
                        is MonthTap.Ask -> askMonth = tap.month
                    }
                },
                onLens = { lens = it },
                clearHighlight = { runner.act { controller.highlight(null) } },
                onActions = { handlers.present(MonthSheet.Actions) },
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).then(if (st.showsBar) Modifier else Modifier.navigationBarsPadding())) {
                ReadingColumn {
                    Column(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 32.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        MonthResultBanner(edit, st.info, dismiss = { runner.act { controller.dismissBanner() } }) { action ->
                            when (action) {
                                MonthEditViews.BannerAction.SaveAgain,
                                MonthEditViews.BannerAction.TryAgain,
                                MonthEditViews.BannerAction.FinishSaving,
                                -> runner.act { controller.resend() }
                                MonthEditViews.BannerAction.DiscardPending -> runner.act { controller.discardPending() }
                                MonthEditViews.BannerAction.CheckAgain -> runner.act { controller.checkAgain() }
                                MonthEditViews.BannerAction.Discard -> runner.act { controller.discard() }
                            }
                        }
                        if (open == null) {
                            MonthEditBody(st, controller.today, monthLabel, lens, photos, handlers)
                        } else {
                            MonthServicePage(st, open, controller.today, photos, handlers)
                        }
                    }
                }
            }
        }
        if (st.showsBar) {
            Box(Modifier.navigationBarsPadding()) {
                MonthEditBar(
                    edit = edit,
                    undo = { runner.act { controller.undo() } },
                    discard = { runner.act { controller.discard() } },
                    save = { handlers.present(MonthSheet.ConfirmSave) },
                )
            }
        }
    }

    st.sheet?.let { sheet -> key(sheet.id) { MonthSheetHost(controller, sheet, st, runner, photos) } }

    askMonth?.let { next ->
        EditConfirmDialog(
            title = MonthEditCopy.discard(edit.steps.size, monthLabel),
            message = null,
            confirm = MonthEditViews.DISCARD,
            cancel = MonthEditViews.stayIn(monthLabel),
            destructive = true,
            onConfirm = { runner.act { controller.open(next) } },
            onDismiss = { askMonth = null },
        )
    }
    if (askLeave) {
        EditConfirmDialog(
            title = MonthEditCopy.discard(edit.steps.size, monthLabel),
            message = if (edit.pending != null) MonthEditCopy.UNKNOWN else null,
            confirm = MonthEditViews.DISCARD,
            cancel = MonthEditViews.KEEP_EDITING,
            destructive = true,
            onConfirm = { leave() },
            onDismiss = { askLeave = false },
        )
    }
}

// MARK: The header: the months, the lenses

/** The months (this one to +3), «Acciones del mes», the three lenses, and «Resaltando a …» while someone is. */
@Composable
fun MonthEditHeader(
    months: List<Pair<String, String>>,
    month: String,
    lens: MonthLens,
    highlight: String?,
    actionsEnabled: Boolean,
    onMonth: (String) -> Unit,
    onLens: (MonthLens) -> Unit,
    clearHighlight: () -> Unit,
    onActions: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().background(BS.base)) {
        Column(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Segments(months.map { Segment(it.first, it.second) }, selected = month, onSelect = onMonth, modifier = Modifier.weight(1f))
                MonthRoundButton(LineIcons.more, MonthEditViews.ACTIONS_TITLE, actionsEnabled, onActions)
            }
            MonthLensControl(lens, onLens)
            if (highlight != null) {
                Row(
                    Modifier
                        .defaultMinSize(minHeight = 32.dp)
                        .clickable(role = Role.Button, onClick = clearHighlight)
                        .clip(CircleShape)
                        .background(BS.accent.copy(alpha = 0.12f))
                        .clearAndSetSemantics { contentDescription = "Dejar de resaltar a $highlight" }
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(Modifier.size(12.dp).border(2.dp, BS.accent, CircleShape))
                    Text(MonthEditViews.highlighting(highlight), style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
                    LineIcon(LineIcons.close, 11.dp, BS.accent)
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    }
}

/** «Servicios · Lugares · Personas»: a quiet three-way surface (the cyan capsule stays the month's). */
@Composable
private fun MonthLensControl(lens: MonthLens, onLens: (MonthLens) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.06f)).padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        MonthLens.entries.forEach { item ->
            val on = item == lens
            Box(
                Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = 34.dp)
                    .clickable(role = Role.Tab) { onLens(item) }
                    .clip(RoundedCornerShape(9.dp))
                    .background(if (on) BS.raised else Color.Transparent)
                    .semantics { selected = on },
                contentAlignment = Alignment.Center,
            ) {
                Text(item.title, style = bsBody(14, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = if (on) BS.ink else BS.inkDim)
            }
        }
    }
}

/** A 36dp round button with a glyph on the raised colour (the screen's «…»). */
@Composable
private fun MonthRoundButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .alpha(if (enabled) 1f else 0.4f)
            .size(36.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.raised)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 16.dp, BS.ink) }
}

// MARK: The banner (D6's table)

/** The last save's or write's line above the month, and the one thing it lets the admin do next; then the info line. */
@Composable
fun MonthResultBanner(edit: MonthEditState, info: String?, dismiss: () -> Unit, act: (MonthEditViews.BannerAction) -> Unit) {
    val result = edit.saveResult?.takeIf { MonthEditViews.bannerShows(it) }
    if (!edit.saving && result == null && info == null) return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (edit.saving) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
                Text(MonthEditViews.SAVING, style = bsBody(15), color = BS.inkMuted)
            }
        } else if (result != null) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(Modifier.weight(1f)) { TeamStrip(result.line, if (result is MonthEditState.SaveResult.Done) BS.positive else BS.warning) }
                if (result.isBanner) {
                    Box(
                        Modifier.size(32.dp).clip(CircleShape).clickable(role = Role.Button, onClick = dismiss).semantics { contentDescription = "Cerrar" },
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.close, 12.dp, BS.inkDim) }
                }
            }
            MonthEditViews.bannerLines(result).takeIf { it.isNotEmpty() }?.let { lines ->
                Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    lines.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
                }
            }
            MonthEditViews.bannerActions(result).forEach { action ->
                when (action) {
                    MonthEditViews.BannerAction.DiscardPending, MonthEditViews.BannerAction.Discard ->
                        AdminTextButton(action.title, { act(action) }, size = 15, fill = true)
                    else -> BrandButton(action.title, { act(action) })
                }
            }
        }
        info?.let { TeamStrip(it, BS.accent) }
    }
}

// MARK: The month's body

/** The month on screen: refused, a lens over the board, a month with no service, a failed opening, or its skeleton. */
@Composable
fun MonthEditBody(
    st: MonthEditController.State,
    today: String,
    monthLabel: String,
    lens: MonthLens,
    photos: Map<String, String>,
    handlers: MonthEditHandlers,
) {
    val edit = st.edit
    val board = edit.shown?.board
    when {
        edit.forbidden -> MonthQuiet(MonthEditCopy.FORBIDDEN)
        board != null && board.services.isEmpty() -> Column(
            Modifier.fillMaxWidth().padding(top = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(MonthEditViews.empty(monthLabel), style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center)
            BrandButton(MonthEditViews.NEW_SERVICE, { handlers.present(MonthSheet.Create) }, Modifier.padding(horizontal = 40.dp))
            Text(MonthEditViews.EMPTY_HINT, style = bsBody(13), color = BS.inkDim, textAlign = TextAlign.Center)
        }
        board != null -> when (lens) {
            MonthLens.Servicios -> MonthServicesLens(st, today, photos, handlers)
            MonthLens.Lugares -> MonthPlacesLens(st, today, photos, handlers)
            MonthLens.Personas -> MonthPeopleLens(st, photos, handlers)
        }
        edit.openFailed -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            MonthQuiet(edit.notice ?: MonthEditCopy.LOAD_FAILED)
            BrandButton(MonthEditViews.TRY_AGAIN, handlers.retry, Modifier.padding(horizontal = 40.dp))
        }
        else -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(MonthEditViews.loading(monthLabel), style = bsBody(14), color = BS.inkDim)
            repeat(5) { SkeletonBlock(null, 84.dp, PanelRadius) }
        }
    }
}

@Composable
private fun MonthQuiet(text: String) {
    Text(text, style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(32.dp))
}

// MARK: Lens «Servicios»

@Composable
private fun MonthServicesLens(st: MonthEditController.State, today: String, photos: Map<String, String>, handlers: MonthEditHandlers) {
    val edit = st.edit
    val shown = edit.shown ?: return
    var filter by remember { mutableStateOf(MonthServicesFilter.All) }
    var showsPast by remember { mutableStateOf(false) }
    val services = shown.board.services
    val past = MonthEditViews.past(services, today)
    val upcoming = MonthEditViews.upcoming(services, today)
    val uncovered = MonthEditViews.uncovered(services, today)
    val uncoveredCount = MonthEditViews.uncoveredCount(services, today)
    val rules = MonthEditViews.ruleCount(edit)
    val changed = edit.changedServices
    Column(
        Modifier.fillMaxWidth().alpha(if (edit.checking && shown.revising.isEmpty()) 0.7f else 1f).animateContentSize(Motion.enter()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MonthFilterChip(MonthEditViews.totalChip(services.size), BS.inkMuted, filter == MonthServicesFilter.All) { filter = MonthServicesFilter.All }
            if (uncoveredCount > 0) {
                MonthFilterChip(MonthEditViews.uncoveredChip(uncoveredCount), BS.warning, filter == MonthServicesFilter.Uncovered) {
                    filter = if (filter == MonthServicesFilter.Uncovered) MonthServicesFilter.All else MonthServicesFilter.Uncovered
                }
            }
            if (rules > 0) MonthFilterChip(MonthEditViews.rulesChip(rules), BS.warning, false) { handlers.present(MonthSheet.Rules) }
            if (changed.isNotEmpty()) {
                MonthFilterChip(MonthEditViews.changedChip(changed.size), BS.accent, filter == MonthServicesFilter.Changed) {
                    filter = if (filter == MonthServicesFilter.Changed) MonthServicesFilter.All else MonthServicesFilter.Changed
                }
            }
        }
        if (upcoming.isEmpty()) TeamStrip(MonthEditCopy.ALL_PAST, BS.warning)
        if (past.isNotEmpty() && filter == MonthServicesFilter.All) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 40.dp)
                    .clickable(role = Role.Button) { showsPast = !showsPast }
                    .clip(RoundedCornerShape(12.dp))
                    .background(BS.ink.copy(alpha = 0.05f))
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                LineIcon(EditIcons.lock, 12.dp, BS.inkDim)
                Text(MonthEditViews.pastFold(past.size), style = bsBody(14, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.weight(1f))
                LineIcon(LineIcons.chevronDown, 11.dp, BS.inkDim, Modifier.rotate(if (showsPast) 180f else 0f))
            }
            if (showsPast) {
                past.forEach { service ->
                    Box(Modifier.alpha(0.6f)) {
                        MonthServiceCard(service, 0, emptyList(), emptySet(), false, st.highlight, photos, today) { handlers.openService(service.service) }
                    }
                }
            }
        }
        when (filter) {
            MonthServicesFilter.Uncovered -> {
                SheetTitle(MonthEditViews.UNCOVERED_TITLE, hairline = true, count = uncoveredCount)
                uncovered.forEach { (service, seat) ->
                    MonthUncoveredRow(service, seat, edit.canEdit) { handlers.openSeat(MonthSeatOpen.of(service, seat)) }
                }
                if (uncovered.isEmpty()) Text(MonthEditViews.ALL_COVERED, style = bsBody(15), color = BS.inkDim)
            }
            MonthServicesFilter.All, MonthServicesFilter.Changed -> MonthEditViews.listed(edit, today, filter).forEach { service ->
                MonthServiceCard(
                    service = service,
                    changes = changed[service.service] ?: 0,
                    findings = MonthEditViews.findings(service, edit),
                    entering = edit.entering,
                    revising = MonthEditViews.revising(service, shown.revising),
                    highlight = st.highlight,
                    photos = photos,
                    today = today,
                ) { handlers.openService(service.service) }
            }
        }
    }
}

@Composable
private fun MonthFilterChip(text: String, tone: Color, on: Boolean, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(14, BodyWeight.Semibold),
        color = tone,
        maxLines = 1,
        modifier = Modifier
            .defaultMinSize(minHeight = 34.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(tone.copy(alpha = if (on) 0.20f else 0.08f))
            .border(1.dp, tone.copy(alpha = if (on) 0.6f else 0.25f), CircleShape)
            .semantics { selected = on }
            .padding(horizontal = 12.dp, vertical = 7.dp),
    )
}

/** One empty place in the «Sin cubrir» queue. */
@Composable
private fun MonthUncoveredRow(service: MonthBoard.Service, seat: MonthBoard.Seat, enabled: Boolean, add: () -> Unit) {
    Row(
        Modifier
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(enabled = enabled, role = Role.Button, onClick = add)
            .cardSurface(service.tone)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MonthMiniLeaf(service.date, service.tone)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(seat.label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(MonthEditViews.uncoveredLine(service, seat), style = bsBody(13), color = BS.warning)
        }
        Text(MonthEditViews.ADD, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
    }
}

/** A compact service (UX §3): date leaf, name, pills, three face stacks, and only what is wrong. */
@Composable
fun MonthServiceCard(
    service: MonthBoard.Service,
    changes: Int,
    findings: List<String>,
    entering: Set<MonthSeatRef>,
    revising: Boolean,
    highlight: String?,
    photos: Map<String, String>,
    today: String,
    open: () -> Unit,
) {
    val problem = MonthEditViews.problem(service, findings, today)
    Row(
        Modifier
            .alpha(if (MonthEditViews.dims(service, highlight)) 0.45f else 1f)
            .clickable(role = Role.Button, onClickLabel = "Abre el servicio", onClick = open)
            .cardSurface(service.tone)
            .padding(12.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DateLeaf(service.date, service.tone)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    MonthEditViews.title(service).uppercase(),
                    style = bsDisplay(20),
                    color = BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                service.time?.let { Text(it, style = bsBody(13, BodyWeight.Semibold), color = BS.inkDim) }
                Spacer(Modifier.weight(1f))
                if (service.past(today)) LineIcon(EditIcons.lock, 12.dp, BS.inkDim)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                MonthPill(MonthEditViews.publication(service), if (service.published) BS.positive else BS.inkDim)
                if (changes > 0) MonthPill(MonthEditViews.changesPill(changes), BS.accent)
                if (service.moved) MonthPill(MonthEditViews.MOVED_PILL, BS.accent)
                if (revising) Text(MonthEditViews.REVISING, style = bsBody(12), color = BS.inkDim)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TeamSection.entries.forEach { section ->
                    MonthEditViews.stack(service, section, today)?.let { stack -> MonthFaceStack(service, section, stack, entering, highlight, photos) }
                }
            }
            problem?.let { Text(it, style = bsBody(13), color = BS.warning, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim, Modifier.padding(top = 4.dp))
    }
}

@Composable
private fun MonthPill(text: String, tone: Color) {
    Text(
        text,
        style = bsBody(12, BodyWeight.Semibold),
        color = tone,
        maxLines = 1,
        modifier = Modifier.clip(CircleShape).background(tone.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

/** One section's faces, overlapped, «+N», and a dashed circle while a place is missing. */
@Composable
private fun MonthFaceStack(
    service: MonthBoard.Service,
    section: TeamSection,
    stack: MonthEditViews.FaceStack,
    entering: Set<MonthSeatRef>,
    highlight: String?,
    photos: Map<String, String>,
) {
    val spoken = "${section.title}: " + stack.faces.joinToString(", ") { it.second.name } + if (stack.missing) ", sin cubrir" else ""
    Row(Modifier.clearAndSetSemantics { contentDescription = spoken }, horizontalArrangement = Arrangement.spacedBy((-8).dp), verticalAlignment = Alignment.CenterVertically) {
        stack.faces.forEach { (seat, member) ->
            val ref = MonthSeatRef(service.service, seat.row, member.token)
            val coming = ref in entering
            Box(Modifier.clip(CircleShape).background(BS.card).padding(1.dp)) {
                TeamFace(member.name, member.photo ?: if (coming) null else photos[member.name], 26.dp, entering = coming, unavailable = member.unavailable)
                if (highlight == member.token) Box(Modifier.size(26.dp).border(2.5.dp, BS.accent, CircleShape))
            }
        }
        if (stack.more > 0) {
            Box(Modifier.size(26.dp).clip(CircleShape).background(BS.raised), contentAlignment = Alignment.Center) {
                Text("+${stack.more}", style = bsBody(11, BodyWeight.Semibold), color = BS.inkDim)
            }
        }
        if (stack.missing) Box(Modifier.size(26.dp).clip(CircleShape).background(BS.base).dashedBorder(BS.warning.copy(alpha = 0.7f), 13.dp))
        if (stack.empty) Text("—", style = bsBody(13), color = BS.inkDim)
    }
}

// MARK: Lens «Lugares»

@Composable
private fun MonthPlacesLens(st: MonthEditController.State, today: String, photos: Map<String, String>, handlers: MonthEditHandlers) {
    val edit = st.edit
    val shown = edit.shown ?: return
    val services = MonthEditViews.upcoming(shown.board.services, today)
    val rows = MonthEditViews.rows(services)
    var row by remember { mutableStateOf<String?>(null) }
    val chosen = rows.firstOrNull { it.row == row } ?: rows.firstOrNull()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            rows.forEach { item ->
                MonthSeatChip(item.label, MonthEditViews.missing(services, item.row), item.row == chosen?.row) { row = item.row }
            }
            Row(
                Modifier
                    .alpha(if (edit.canEdit) 1f else 0.45f)
                    .defaultMinSize(minHeight = 34.dp)
                    .clickable(enabled = edit.canEdit, role = Role.Button) { handlers.present(MonthSheet.NewRow) }
                    .clip(CircleShape)
                    .dashedBorder(BS.accent.copy(alpha = 0.4f), 17.dp)
                    .semantics { contentDescription = MonthEditViews.NEW_ROW_TITLE }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                LineIcon(LineIcons.plus, 13.dp, BS.accent)
                Text(MonthEditViews.PLACE, style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
            }
        }
        if (chosen != null) MonthRowBody(chosen, services, edit, photos, handlers)
    }
}

@Composable
private fun MonthSeatChip(label: String, missing: Int, on: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .defaultMinSize(minHeight = 34.dp)
            .clickable(role = Role.Tab, onClick = onClick)
            .clip(CircleShape)
            .background(if (on) BS.ink else BS.ink.copy(alpha = 0.05f))
            .border(1.dp, BS.ink.copy(alpha = if (on) 0f else 0.10f), CircleShape)
            .semantics { selected = on }
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, style = bsBody(14, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = if (on) BS.base else BS.inkMuted)
        if (missing > 0) {
            Text(
                "$missing",
                style = bsBody(12, BodyWeight.Semibold),
                color = BS.warning,
                textAlign = TextAlign.Center,
                modifier = Modifier.defaultMinSize(minWidth = 20.dp, minHeight = 20.dp).clip(CircleShape).background(BS.warning.copy(alpha = 0.16f)).padding(horizontal = 6.dp, vertical = 1.dp),
            )
        }
    }
}

@Composable
private fun MonthRowBody(item: MonthEditViews.RowItem, services: List<MonthBoard.Service>, edit: MonthEditState, photos: Map<String, String>, handlers: MonthEditHandlers) {
    val holders = MonthEditViews.holders(services, item.row)
    var menu by remember(item.row) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(item.label.uppercase(), style = bsDisplay(24), color = BS.ink)
                Text(MonthEditViews.rowLine(item, services), style = bsBody(13), color = BS.inkDim)
            }
            if (item.section != TeamSection.Voces) {
                Box {
                    TextAction(MonthEditViews.COPY_ALL, { if (edit.canEdit) menu = true }, icon = LineIcons.copy, color = BS.accent.copy(alpha = if (edit.canEdit) 1f else 0.45f))
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                        Text(MonthEditViews.COPY_FROM, style = bsLabel(11, 0.16f), color = BS.sheetTitle, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                        MonthEditViews.copySources(services, item.row).forEach { service ->
                            DropdownMenuItem(
                                text = { Text(service.label.capitalizedFirst(), style = bsBody(15), color = BS.ink) },
                                onClick = {
                                    menu = false
                                    service.seats.firstOrNull { it.row == item.row }?.let { handlers.copy(service, it) }
                                },
                            )
                        }
                        if (item.row in edit.addedRows) {
                            val can = MonthEditViews.canRemoveRow(edit, services, item.row)
                            DropdownMenuItem(
                                text = { Text(MonthEditViews.removeRow(item.label), style = bsBody(15), color = BS.negative.copy(alpha = if (can) 1f else 0.45f)) },
                                enabled = can,
                                onClick = {
                                    menu = false
                                    handlers.removeRow(item.row)
                                },
                            )
                        }
                    }
                }
            }
        }
        holders.forEach { service ->
            service.seats.firstOrNull { it.row == item.row }?.let { seat ->
                MonthPlaceRow(
                    service = service,
                    seat = seat,
                    entering = edit.entering,
                    photos = photos,
                    revising = edit.shown?.revising?.any { it.service == service.service && it.row == seat.row } == true,
                    enabled = edit.canEdit && service.editable,
                    add = { handlers.openSeat(MonthSeatOpen.of(service, seat)) },
                    open = { member -> handlers.present(MonthSheet.Person(MonthPersonOpen(service, seat, member))) },
                )
            }
        }
    }
}

/** One service's place in «Lugares»: its date, who is there, «Añadir». */
@Composable
private fun MonthPlaceRow(
    service: MonthBoard.Service,
    seat: MonthBoard.Seat,
    entering: Set<MonthSeatRef>,
    photos: Map<String, String>,
    revising: Boolean,
    enabled: Boolean,
    add: () -> Unit,
    open: (MonthBoard.Member) -> Unit,
) {
    Row(
        Modifier.alpha(if (revising) 0.7f else 1f).cardSurface(service.tone).padding(10.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MonthMiniLeaf(service.date, service.tone)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (seat.members.isEmpty()) Text(MonthEditViews.UNASSIGNED, style = bsBody(15), color = BS.warning)
            seat.members.forEach { member ->
                val coming = MonthSeatRef(service.service, seat.row, member.token) in entering
                val note = MonthPersonNote.of(member, coming, seat.label)
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 40.dp).clip(RoundedCornerShape(10.dp)).clickable(enabled = enabled, role = Role.Button) { open(member) },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    TeamFace(member.name, member.photo ?: if (coming) null else photos[member.name], 32.dp, entering = coming, unavailable = member.unavailable)
                    Column {
                        Text(member.name, style = bsBody(15, BodyWeight.Semibold), color = if (coming) BS.positive else BS.ink)
                        note?.let { Text(it.text, style = bsBody(12), color = noteTone(it.tone)) }
                    }
                }
            }
            if (revising) Text(MonthEditViews.REVISING, style = bsBody(12), color = BS.inkDim)
        }
        if (MonthEditViews.offersAdd(seat)) {
            Text(
                MonthEditViews.ADD,
                style = bsBody(15, BodyWeight.Semibold),
                color = BS.accent.copy(alpha = if (enabled) 1f else 0.45f),
                modifier = Modifier
                    .defaultMinSize(minHeight = 40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(enabled = enabled, role = Role.Button, onClick = add)
                    .semantics { contentDescription = "Añadir a ${seat.label}, ${service.label}" }
                    .padding(horizontal = 4.dp, vertical = 10.dp),
            )
        }
    }
}

@Composable
private fun noteTone(tone: MonthPersonNote.Tone): Color = when (tone) {
    MonthPersonNote.Tone.Warning -> BS.warning
    MonthPersonNote.Tone.Positive -> BS.positive
}

// MARK: Lens «Personas»

@Composable
private fun MonthPeopleLens(st: MonthEditController.State, photos: Map<String, String>, handlers: MonthEditHandlers) {
    val edit = st.edit
    val participation = edit.answer?.participation
    var group by rememberSaveable { mutableStateOf(MonthPeopleGroup.Voces) }
    var sort by rememberSaveable { mutableStateOf(MonthPeopleSort.Most) }
    var withSpecials by rememberSaveable { mutableStateOf(true) }
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MonthActionRow(MonthIcons.scale, MonthEditViews.FAIRNESS_ENTRY, MonthEditViews.FAIRNESS_ENTRY_DETAIL) { handlers.present(MonthSheet.Fairness) }
        if (participation != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Segments(
                    listOf(Segment(MonthPeopleGroup.Voces, MonthEditViews.VOICES), Segment(MonthPeopleGroup.Banda, MonthEditViews.BAND)),
                    selected = group,
                    onSelect = { group = it },
                    modifier = Modifier.weight(1f),
                )
                Box {
                    MonthRoundButton(MonthIcons.sort, "Ordenar", true) { menu = true }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                        Text(MonthEditViews.ORDER, style = bsLabel(11, 0.16f), color = BS.sheetTitle, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                        MonthPeopleSort.entries.forEach { item ->
                            DropdownMenuItem(
                                text = { Text(item.title, style = bsBody(15, if (item == sort) BodyWeight.Semibold else BodyWeight.Regular), color = BS.ink) },
                                trailingIcon = if (item == sort) ({ LineIcon(LineIcons.check, 14.dp, BS.accent) }) else null,
                                onClick = {
                                    sort = item
                                    menu = false
                                },
                            )
                        }
                        if (group == MonthPeopleGroup.Voces) {
                            DropdownMenuItem(
                                text = { Text(MonthEditViews.WITH_SPECIALS, style = bsBody(15), color = BS.ink) },
                                trailingIcon = { LineIcon(if (withSpecials) MonthIcons.checkCircle else MonthIcons.circleEmpty, 16.dp, BS.accent) },
                                onClick = { withSpecials = !withSpecials },
                            )
                        }
                    }
                }
            }
            val rows = MonthEditViews.loadRows(participation, group, sort, withSpecials)
            Text(MonthEditViews.average(rows), style = bsBody(13), color = BS.inkDim)
            val top = maxOf(1, rows.maxOfOrNull { it.value } ?: 1)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                rows.forEach { row ->
                    MonthLoadRow(row, group, top, photos[row.person.name], st.highlight == row.person.token) {
                        handlers.present(MonthSheet.PersonMonth(row.person.token))
                    }
                }
            }
            val idle = MonthEditViews.idle(participation, rows, group)
            if (idle.isNotEmpty()) {
                SheetTitle(MonthEditViews.IDLE, hairline = true, count = idle.size)
                PlanGrid(idle, columns = 5) { member, modifier ->
                    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Box(Modifier.alpha(if (member.unavailable) 0.5f else 1f)) { Face(member.name, photos[member.name], 40.dp) }
                        Text(member.name, style = bsBody(12), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        } else if (edit.answer?.monthCheck?.checked == false) {
            Text(MonthEditCopy.UNCHECKED, style = bsBody(14), color = BS.inkDim)
        }
    }
}

@Composable
private fun MonthLoadRow(row: MonthEditViews.LoadRow, group: MonthPeopleGroup, top: Int, photo: String?, highlighted: Boolean, open: () -> Unit) {
    val colors = if (group == MonthPeopleGroup.Voces) {
        listOf(BS.accent, BS.accent.copy(alpha = 0.6f), BS.accent.copy(alpha = 0.35f), BS.info)
    } else {
        listOf(BS.accent, BS.accent.copy(alpha = 0.5f))
    }
    val spoken = "${row.person.name}, ${row.value}: " + row.parts.filter { it.second > 0 }.joinToString(", ") { "${it.first} ${it.second}" }
    Row(
        Modifier.clickable(role = Role.Button, onClick = open).cardSurface().clearAndSetSemantics { contentDescription = spoken }.padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box {
            Face(row.person.name, photo, 34.dp)
            if (highlighted) Box(Modifier.size(34.dp).border(2.5.dp, BS.accent, CircleShape))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.person.name, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape), horizontalArrangement = Arrangement.spacedBy(1.dp)) {
                row.parts.forEachIndexed { index, part ->
                    if (part.second > 0) Box(Modifier.weight(part.second.toFloat()).fillMaxHeight().background(colors.getOrElse(index) { BS.accent }))
                }
                val rest = top - row.value
                if (rest > 0) Spacer(Modifier.weight(rest.toFloat()))
            }
        }
        Text("${row.value}", style = bsDisplay(22), color = BS.ink, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 28.dp))
    }
}

// MARK: One service (UX §4)

/** A service's page over the month: its heading, the month's date strip, the board as «Editar equipo» draws it, notes. */
@Composable
fun MonthServicePage(st: MonthEditController.State, serviceId: String, today: String, photos: Map<String, String>, handlers: MonthEditHandlers) {
    val edit = st.edit
    val service = edit.shown?.board?.service(serviceId)
    if (service == null) {
        if (edit.board != null) MonthQuiet(MonthEditViews.SERVICE_GONE) else AdminSpinner(24)
        return
    }
    val past = service.past(today)
    val editable = service.editable && !past
    var menu by remember(serviceId) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            DateLeaf(service.date, service.tone)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    MonthEditViews.title(service).uppercase(),
                    style = bsDisplay(28),
                    color = BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.semantics { heading() },
                )
                Text(MonthEditViews.facts(service), style = bsBody(14), color = BS.inkDim)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    MonthPill(MonthEditViews.publication(service), if (service.published) BS.positive else BS.inkDim)
                    if (service.moved) Text(MonthEditViews.before(service), style = bsBody(12, BodyWeight.Semibold), color = BS.accent)
                }
            }
            if (editable) {
                Box {
                    MonthRoundButton(LineIcons.more, "Acciones del servicio", true) { menu = true }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                        DropdownMenuItem(
                            text = { Text(MonthEditViews.EDIT_HEADER, style = bsBody(15), color = BS.ink) },
                            onClick = {
                                menu = false
                                handlers.present(MonthSheet.Header(service.service))
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(MonthEditViews.SWAP_WITH, style = bsBody(15), color = BS.ink.copy(alpha = if (edit.canWriteNow) 1f else 0.45f)) },
                            enabled = edit.canWriteNow,
                            onClick = {
                                menu = false
                                handlers.present(MonthSheet.Swap(service.service))
                            },
                        )
                    }
                }
            }
        }
        // One mini leaf per service of the month; the open one filled, a dot on those with changes.
        val changed = edit.changedServices
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            edit.shown?.board?.services.orEmpty().forEach { other ->
                Column(
                    Modifier
                        .alpha(if (other.past(today)) 0.5f else 1f)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button) { handlers.openService(other.service) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    MonthMiniLeaf(other.date, other.tone, selected = other.service == service.service)
                    Box(Modifier.size(6.dp).clip(CircleShape).background(if (changed[other.service] != null) BS.positive else Color.Transparent))
                }
            }
        }
        TeamBoardView(
            shown = MonthEditViews.pageBoard(service, edit, today),
            entering = MonthEditViews.pageEntering(service, edit),
            notice = edit.notice,
            checking = edit.checking,
            photos = photos,
            enabled = edit.canEdit && editable,
            add = { seat -> service.seats.firstOrNull { it.row == seat.row }?.let { handlers.openSeat(MonthSeatOpen.of(service, it)) } },
            open = { seat, member ->
                val monthSeat = service.seats.firstOrNull { it.row == seat.row }
                val monthMember = monthSeat?.members?.firstOrNull { it.token == member.token }
                if (monthSeat != null && monthMember != null) handlers.present(MonthSheet.Person(MonthPersonOpen(service, monthSeat, monthMember)))
            },
            readOnlyLine = MonthEditViews.readOnlyLine(service, today),
            footer = null,
        )
        val notes = MonthEditViews.pageNotes(service, edit)
        if (notes.isNotEmpty()) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                SheetTitle(MonthEditViews.NOTES, hairline = true)
                notes.forEach { line -> Text(line, style = bsBody(14), color = if (line.startsWith("Regla anulada")) BS.inkDim else BS.warning) }
            }
        }
    }
}

// MARK: The bar (UX §7)

/**
 * «N cambios en M servicios», the first change in words, «Deshacer» (a long press offers «Descartar todos los cambios»)
 * and «Guardar». «Guardar» waits for a check on its way and the line over it says why when it stays off.
 */
@Composable
fun MonthEditBar(edit: MonthEditState, undo: () -> Unit, discard: () -> Unit, save: () -> Unit) {
    var showsAll by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val warnings = MonthEditViews.warnings(edit)
    val summary = MonthEditViews.bar(edit)
    val canUndo = MonthEditViews.canUndo(edit)
    Column(Modifier.fillMaxWidth().background(BS.card)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
        Column(
            Modifier.fillMaxWidth().animateContentSize(Motion.enter()).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (warnings.isNotEmpty()) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { showsAll = !showsAll }
                        .clip(RoundedCornerShape(12.dp))
                        .background(BS.warning.copy(alpha = 0.12f))
                        .clearAndSetSemantics { contentDescription = warnings.joinToString(". ") }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        LineIcon(LineIcons.warning, 13.dp, BS.warning)
                        Text(
                            MonthEditViews.warningsHead(warnings.size) + if (showsAll) "" else " · ${warnings[0]}",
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
            MonthEditViews.barLine(edit)?.let { Text(it, style = bsBody(13), color = BS.warning) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    when {
                        summary.waiting -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkDim, strokeWidth = 2.dp)
                            Text(summary.headline, style = bsBody(15), color = BS.inkDim)
                        }
                        summary.first != null -> {
                            val first = summary.first.orEmpty()
                            Text(summary.headline, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                LineIcon(LineIcons.check, 11.dp, BS.positive)
                                Text(first, style = bsBody(13), color = BS.positive, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            summary.more?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
                        }
                        else -> Text(summary.headline, style = bsBody(15), color = BS.inkDim)
                    }
                }
                if (edit.steps.isNotEmpty()) {
                    Box {
                        Box(
                            Modifier
                                .alpha(if (canUndo) 1f else 0.4f)
                                .size(48.dp)
                                .combinedClickable(enabled = canUndo, role = Role.Button, onLongClickLabel = MonthEditViews.DISCARD_ALL, onLongClick = { menu = true }, onClick = undo)
                                .clip(CircleShape)
                                .background(BS.raised)
                                .border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape)
                                .semantics { contentDescription = "Deshacer" },
                            contentAlignment = Alignment.Center,
                        ) { LineIcon(LineIcons.undo, 16.dp, BS.ink) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                            DropdownMenuItem(
                                text = { Text(MonthEditViews.UNDO, style = bsBody(15), color = BS.ink) },
                                onClick = {
                                    menu = false
                                    undo()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text(MonthEditViews.DISCARD_ALL, style = bsBody(15), color = BS.negative) },
                                onClick = {
                                    menu = false
                                    discard()
                                },
                            )
                        }
                    }
                }
                PlanPillButton(MonthEditViews.SAVE, enabled = edit.canSave, onClick = save)
            }
        }
    }
}

// MARK: The sheets

/** A sheet of the month in a bottom sheet. While [dismissible] is false a swipe, the scrim and back leave it open. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MonthSheetFrame(
    dismissible: Boolean,
    onDismiss: () -> Unit,
    scrolls: Boolean = true,
    container: Color = BS.base,
    content: @Composable ColumnScope.() -> Unit,
) {
    val hide by rememberUpdatedState(dismissible)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || hide })
    ModalBottomSheet(onDismissRequest = { if (hide) onDismiss() }, sheetState = sheetState, containerColor = container) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            if (scrolls) {
                Column(
                    Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    content = content,
                )
            } else {
                Column(Modifier.weight(1f, fill = false), content = content)
            }
        }
    }
}

/** The sheet the controller holds up: each one's content, its calls through the runner, and whether it may be swiped. */
@Composable
private fun MonthSheetHost(controller: MonthEditController, sheet: MonthSheet, st: MonthEditController.State, runner: AdminRunner, photos: Map<String, String>) {
    val edit = st.edit
    val close: () -> Unit = { runner.act { controller.close() } }
    val dismissed: () -> Unit = { runner.act { controller.dismissed() } }
    val monthLabel = controller.monthLabel(controller.month)
    when (sheet) {
        is MonthSheet.Candidates -> MonthSheetFrame(true, dismissed, scrolls = false) {
            val open = sheet.open
            TeamCandidateContent(
                seat = TeamEditController.SeatSheet(open.row, open.label, sheet.number, open.seated, open.replacing?.team, st.candidates),
                dayLine = open.dayLine,
                pick = { candidate -> runner.act { controller.pick(candidate, open) } },
                close = close,
            )
        }
        is MonthSheet.Person -> MonthSheetFrame(true, dismissed) {
            val open = sheet.open
            MonthPersonContent(
                open = open,
                entering = MonthSeatRef(open.service.service, open.seat.row, open.member.token) in edit.entering,
                count = MonthEditViews.personCount(edit, open.member.token, monthLabel),
                photos = photos,
                change = { runner.act { controller.change(open) } },
                exchange = { seat, member ->
                    runner.act {
                        controller.exchange(
                            MonthSeatRef(open.service.service, open.seat.row, open.member.token),
                            MonthSeatRef(open.service.service, seat.row, member.token),
                        )
                    }
                },
                moveElsewhere = { runner.act { controller.openTargets(open) } },
                seeInMonth = { runner.act { controller.close { controller.present(MonthSheet.PersonMonth(open.member.token)) } } },
                remove = { runner.act { controller.remove(open) } },
            )
        }
        is MonthSheet.Targets -> MonthSheetFrame(true, dismissed) {
            val open = sheet.open
            MonthTargetsContent(
                open = open,
                rows = st.targets?.let { list -> MonthEditViews.targets(open, list).map { it to MonthEditViews.targetRow(edit, open, it) } },
                move = { target, occupant, replace -> runner.act { controller.move(open, target, occupant, replace) } },
            )
        }
        is MonthSheet.Question -> MonthSheetFrame(false, {}, container = BS.card) {
            val q = sheet.question
            MonthAskContent(q.title, q.lead, q.rules, q.yes, q.no) { yes -> runner.act { controller.answerQuestion(q, yes) } }
        }
        MonthSheet.Ask -> {
            val question = askQuestion(edit.ask)
            if (question == null) {
                LaunchedEffect(Unit) { close() }
            } else {
                MonthSheetFrame(false, {}, container = BS.card) {
                    MonthAskContent(question.title, question.lead, question.rules, question.yes, question.no) { yes -> runner.act { controller.answerAsk(yes) } }
                }
            }
        }
        is MonthSheet.Header -> {
            val service = edit.board?.service(sheet.service)
            if (service == null) {
                LaunchedEffect(Unit) { close() }
            } else {
                var form by remember { mutableStateOf(MonthHeaderForm.of(service)) }
                MonthSheetFrame(true, dismissed) {
                    MonthHeaderContent(
                        service = service,
                        form = form,
                        choices = MonthHeaderForm.choices(service, edit.board, controller.months, controller.today),
                        month = controller.month,
                        today = controller.today,
                        blocker = edit.dateBlocker(service.service, service.label),
                        onForm = { form = it },
                        done = { runner.act { controller.headerDone(service, form) } },
                    )
                }
            }
        }
        MonthSheet.ConfirmSave -> MonthSheetFrame(!edit.saving, dismissed) {
            MonthConfirmContent(edit, monthLabel, save = { runner.act { controller.save() } }, keepEditing = close)
        }
        MonthSheet.Actions -> MonthSheetFrame(true, dismissed) {
            MonthActionsContent(monthLabel, MonthEditViews.actions(edit, monthLabel)) { action ->
                val next = when (action) {
                    MonthEditViews.Action.Create -> MonthSheet.Create
                    MonthEditViews.Action.Swap -> MonthSheet.Swap(null)
                    MonthEditViews.Action.Fill -> MonthSheet.Fill
                    MonthEditViews.Action.NewRow -> MonthSheet.NewRow
                    MonthEditViews.Action.Fairness -> MonthSheet.Fairness
                    MonthEditViews.Action.Deletes -> MonthSheet.Deletes
                }
                runner.act { controller.present(next) }
            }
        }
        MonthSheet.Create -> {
            val create = remember { MonthCreateSheet(controller) }
            val cs by create.state.collectAsState()
            MonthSheetFrame(cs.dismissible, dismissed) {
                MonthCreateContent(
                    monthLabel = monthLabel,
                    st = cs,
                    days = create.days,
                    problem = create.problem,
                    setType = create::setType,
                    setDate = create::setDate,
                    setName = create::setName,
                    setTime = create::setTime,
                    setWorshipNight = create::setWorshipNight,
                    setCounts = create::setCounts,
                    create = { runner.act { create.create() } },
                    createAgain = { runner.act { create.createAgain() } },
                    closeAndReload = { runner.act { create.closeAndReload() } },
                )
            }
        }
        is MonthSheet.Swap -> {
            val swap = remember { MonthSwapSheet(controller, sheet.first) }
            val ss by swap.state.collectAsState()
            MonthSheetFrame(ss.dismissible, dismissed) {
                MonthSwapContent(
                    monthLabel = monthLabel,
                    sheet = swap,
                    st = ss,
                    swap = { runner.act { swap.swap() } },
                    reload = { runner.act { swap.reload() } },
                )
            }
        }
        MonthSheet.Deletes -> {
            val deletes = remember { MonthDeletesSheet(controller) }
            val ds by deletes.state.collectAsState()
            LaunchedEffect(deletes) { runner.act { deletes.runCheck() } }
            MonthSheetFrame(ds.dismissible, dismissed) {
                MonthDeletesContent(
                    title = deletes.title(),
                    st = ds,
                    action = deletes.action,
                    setInclude = { on -> runner.act { deletes.setIncludePublished(on) } },
                    delete = { runner.act { deletes.delete() } },
                    deleteAgain = { runner.act { deletes.deleteAgain() } },
                    checkAgain = { runner.act { deletes.runCheck() } },
                    back = { runner.act { deletes.backToMonth() } },
                )
            }
        }
        MonthSheet.Fairness -> {
            val fairness = remember { MonthFairnessSheet(controller) }
            val fs by fairness.state.collectAsState()
            var confirming by remember { mutableStateOf(false) }
            LaunchedEffect(fairness) { runner.act { fairness.read() } }
            MonthSheetFrame(!fs.registering, dismissed) {
                MonthFairnessContent(
                    sheet = fairness,
                    st = fs,
                    photos = photos,
                    canRegister = fairness.canRegister,
                    register = { confirming = true },
                    retry = { runner.act { fairness.read() } },
                    selectTab = fairness::selectTab,
                )
            }
            if (confirming) {
                EditConfirmDialog(
                    title = fairness.confirmTitle,
                    message = fairness.confirmation,
                    confirm = MonthFairnessSheet.REGISTER,
                    cancel = MonthFairnessSheet.CANCEL,
                    onConfirm = { runner.act { fairness.register() } },
                    onDismiss = { confirming = false },
                )
            }
        }
        MonthSheet.NewRow -> {
            var kind by remember { mutableStateOf("instrument") }
            var label by remember { mutableStateOf("") }
            MonthSheetFrame(true, dismissed) {
                MonthNewRowContent(monthLabel, kind, label, onKind = { kind = it }, onLabel = { label = it }) {
                    runner.act { controller.addRow(kind, label.trim()) }
                }
            }
        }
        MonthSheet.Fill -> {
            val specials = MonthEditViews.fillable(edit, controller.today)
            var chosen by remember { mutableStateOf(MonthEditViews.fillDefault(specials)) }
            MonthSheetFrame(true, dismissed) {
                MonthFillContent(monthLabel, specials, chosen, toggle = { chosen = MonthEditViews.fillToggle(chosen, it) }) {
                    val order = MonthEditViews.fillOrder(specials, chosen)
                    runner.act { controller.fill(order) }
                }
            }
        }
        is MonthSheet.Copy -> MonthSheetFrame(true, dismissed) {
            MonthCopyContent(
                open = sheet.open,
                places = MonthEditViews.copyPlaces(edit, sheet.open),
                headline = MonthEditViews.copyHeadline(edit, MonthEditViews.copyPlaces(edit, sheet.open)),
                skipped = sheet.open.skipped.map { "${controller.label(it.service).capitalizedFirst()}: ${it.sentence}" },
                confirm = { runner.act { controller.confirmCopy(sheet.open) } },
                cancel = close,
            )
        }
        MonthSheet.Rules -> MonthSheetFrame(true, dismissed) {
            MonthRulesContent(edit, monthLabel) { id -> runner.act { controller.close { controller.openService(id) } } }
        }
        is MonthSheet.PersonMonth -> MonthSheetFrame(true, dismissed) {
            val token = sheet.token
            MonthPersonMonthContent(
                edit = edit,
                token = token,
                monthLabel = monthLabel,
                photos = photos,
                highlighted = st.highlight == token,
                openService = { id -> runner.act { controller.close { controller.openService(id) } } },
                toggleHighlight = {
                    runner.act {
                        controller.highlight(if (controller.state.value.highlight == token) null else token)
                        controller.close()
                    }
                },
            )
        }
        is MonthSheet.MoveMonth -> {
            val move = remember { MonthMoveSheet(controller, sheet.service, sheet.date) }
            val ms by move.state.collectAsState()
            LaunchedEffect(move) { runner.act { move.start() } }
            MonthSheetFrame(ms.dismissible, dismissed) {
                MonthMoveContent(
                    label = controller.label(sheet.service),
                    title = move.title,
                    lead = move.lead,
                    service = sheet.service,
                    st = ms,
                    action = move.action,
                    answer = { yes -> runner.act { move.answer(yes) } },
                    save = { runner.act { move.save() } },
                    resend = { runner.act { move.resend() } },
                    finish = { runner.act { move.finish() } },
                    cancel = close,
                )
            }
        }
    }
}

/** The words of the state's own question («… de todos modos»), or null when it went away. */
private fun askQuestion(ask: MonthEditState.Ask?): MonthRuleQuestion? = when (ask) {
    is MonthEditState.Ask.Force -> {
        val all = listOf(ask.sentence) + ask.rules.filter { it != ask.sentence }
        when (ask.kind) {
            MonthEditState.ForceKind.Assign ->
                MonthRuleQuestion(MonthEditCopy.FORCE_TITLE, "Este cambio rompe una regla del planeador.", all, "Asignar de todos modos", "No asignar", ASK_STEP)
            MonthEditState.ForceKind.Move ->
                MonthRuleQuestion(MonthEditCopy.MOVE_FORCE_TITLE, "Este movimiento rompe una regla del planeador.", all, "Mover de todos modos", "No mover", ASK_STEP)
            MonthEditState.ForceKind.Replace ->
                MonthRuleQuestion(MonthEditCopy.REPLACE_FORCE_TITLE, "Este reemplazo rompe una regla del planeador.", all, "Reemplazar de todos modos", "No reemplazar", ASK_STEP)
        }
    }
    is MonthEditState.Ask.Confirm -> MonthRuleQuestion(
        MonthEditCopy.MOVE_FORCE_TITLE,
        "Con la fecha nueva, ${ask.label} rompe reglas con quien ya sirve ahí. Nadie recibe aviso del cambio de fecha.",
        ask.findings.map { listOfNotNull(it.where, it.sentence).joinToString(": ") },
        "Mover de todos modos",
        "No mover",
        ASK_STEP,
    )
    null -> null
}

/** The state's question carries no step of its own (its answer goes to `answerAsk`). */
private val ASK_STEP = com.owtbackstage.core.MonthStep(com.owtbackstage.core.MonthStep.Kind.Seat, emptyList())

// MARK: Sheet pieces

/** A sheet's top: the tracked eyebrow and the display title. */
@Composable
fun MonthSheetHeading(eyebrow: String?, title: String) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        eyebrow?.let { TeamEyebrow(it) }
        Text(title.uppercase(), style = bsDisplay(26), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
    }
}

/** A row of an action list: glyph, title, one line under it, chevron. */
@Composable
private fun MonthActionRow(
    icon: ImageVector,
    title: String,
    detail: String?,
    tone: Color = BS.accent,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.5f)
            .defaultMinSize(minHeight = 60.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(tone.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
            LineIcon(icon, 18.dp, tone)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = if (tone == BS.negative) BS.negative else BS.ink)
            detail?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
    }
}

/** A small accent capsule in a target's row («Mover aquí», «Intercambiar con …», «Reemplazarlo»). */
@Composable
private fun MonthSmallButton(text: String, description: String? = null, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(14, BodyWeight.Semibold),
        color = BS.accent,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .defaultMinSize(minHeight = 40.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.accent.copy(alpha = 0.10f))
            .border(1.dp, BS.accent.copy(alpha = 0.35f), CircleShape)
            .semantics { if (description != null) contentDescription = description }
            .padding(horizontal = 12.dp, vertical = 10.dp),
    )
}

/** A choice capsule (a type, what a swap moves): the accent when on. */
@Composable
private fun MonthChoiceChip(text: String, on: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(15, if (on) BodyWeight.Semibold else BodyWeight.Regular),
        color = if (on) BS.base else BS.inkMuted,
        maxLines = 1,
        modifier = Modifier
            .alpha(if (enabled) 1f else 0.5f)
            .defaultMinSize(minHeight = 38.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = felt(Haptic.Pick, onClick))
            .clip(CircleShape)
            .background(if (on) BS.accent else BS.ink.copy(alpha = 0.05f))
            .semantics { selected = on }
            .padding(horizontal = 14.dp, vertical = 9.dp),
    )
}

@Composable
private fun MonthBusyLine(text: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally)) {
        CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        Text(text, style = bsBody(15), color = BS.inkMuted)
    }
}

/** A service row to pick (two for a swap, specials to fill): its leaf, title, line and a check. */
@Composable
private fun MonthPickRow(service: MonthBoard.Service, title: String, line: String, lineTone: Color, chosen: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = felt(Haptic.Pick, onClick))
            .cardSurface(service.tone)
            .semantics { selected = chosen }
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MonthMiniLeaf(service.date, service.tone, selected = chosen)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(line, style = bsBody(13), color = lineTone, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        LineIcon(if (chosen) MonthIcons.checkCircle else MonthIcons.circleEmpty, 20.dp, if (chosen) BS.accent else BS.inkDim)
    }
}

// MARK: One person

/** A seated person: change, exchange in this service, take to another service, see in the month, remove. */
@Composable
fun MonthPersonContent(
    open: MonthPersonOpen,
    entering: Boolean,
    count: String?,
    photos: Map<String, String>,
    change: () -> Unit,
    exchange: (MonthBoard.Seat, MonthBoard.Member) -> Unit,
    moveElsewhere: () -> Unit,
    seeInMonth: () -> Unit,
    remove: () -> Unit,
) {
    val member = open.member
    val section = TeamSection.of(open.seat.row)
    val partners = MonthEditViews.partners(open)
    Row(Modifier.padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        TeamFace(
            member.name,
            member.photo ?: if (entering) null else photos[member.name],
            56.dp,
            badge = section.badge(open.seat.label)?.let { SeatGlyph.forSeat(it, section.id) },
            entering = entering,
            unavailable = member.unavailable,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            TeamEyebrow(MonthEditViews.personEyebrow(open))
            Text(member.name.uppercase(), style = bsDisplay(26), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
        }
    }
    if (member.unavailable) TeamStrip(MonthEditViews.UNAVAILABLE, BS.warning)
    MonthPersonNote.of(member, false, open.seat.label)?.takeIf { !member.unavailable }?.let { TeamStrip(it.text, noteTone(it.tone)) }
    MonthActionRow(EditIcons.userPlus, MonthEditViews.CHANGE, MonthEditViews.changeDetail(open), onClick = change)
    if (partners.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LineIcon(EditIcons.swap, 12.dp, BS.sheetTitle)
                TeamEyebrow(MonthEditViews.SWAP_HERE)
            }
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                partners.forEach { (seat, other) ->
                    val otherSection = TeamSection.of(seat.row)
                    Column(
                        Modifier
                            .width(68.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(role = Role.Button) { exchange(seat, other) }
                            .clearAndSetSemantics { contentDescription = "Intercambiar con ${other.name}, ${seat.label}" },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Face(other.name, other.photo ?: photos[other.name], 48.dp, badge = otherSection.badge(seat.label)?.let { SeatGlyph.forSeat(it, otherSection.id) })
                        Text(other.name, style = bsBody(13, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(seat.label, style = bsBody(11), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
    MonthActionRow(MonthIcons.arrowRightCircle, MonthEditViews.MOVE_ELSEWHERE, MonthEditViews.MOVE_ELSEWHERE_DETAIL, onClick = moveElsewhere)
    MonthActionRow(MonthIcons.target, MonthEditViews.seeInMonth(member.name), count, onClick = seeInMonth)
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 50.dp)
            .clickable(role = Role.Button, onClick = remove)
            .clip(shape)
            .background(BS.negative.copy(alpha = 0.10f))
            .border(1.dp, BS.negative.copy(alpha = 0.35f), shape),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        LineIcon(EditIcons.userMinus, 16.dp, BS.negative)
        Text(MonthEditViews.removeFrom(open.seat.label), style = bsBody(16, BodyWeight.Semibold), color = BS.negative)
    }
}

// MARK: «¿A dónde va?» (UX §5)

/** Where a person could go: each target with who is there, its notes, and «Mover aquí» / «Intercambiar» / «Reemplazarlo». */
@Composable
fun MonthTargetsContent(
    open: MonthPersonOpen,
    rows: List<Pair<MonthCheckAnswer.Target, MonthEditViews.TargetRow>>?,
    move: (MonthCheckAnswer.Target, String?, Boolean) -> Unit,
) {
    MonthSheetHeading(MonthEditViews.personEyebrow(open), MonthEditViews.targetsTitle(open.member.name))
    when {
        rows == null -> repeat(4) { SkeletonBlock(null, 72.dp, 14.dp) }
        rows.isEmpty() -> Text(MonthEditViews.NO_TARGETS, style = bsBody(15), color = BS.inkMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp))
        else -> {
            rows.forEach { (target, row) ->
                Column(
                    Modifier.alpha(if (row.blocked == null) 1f else 0.55f).cardSurface(row.service?.tone).padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        row.service?.let { MonthMiniLeaf(it.date, it.tone) }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(row.title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                            Text(row.there, style = bsBody(13), color = BS.inkDim)
                        }
                    }
                    if (row.blocked != null) {
                        Text(row.blocked.orEmpty(), style = bsBody(13), color = BS.inkDim)
                    } else {
                        row.notes.forEach { Text(it, style = bsBody(13), color = BS.warning) }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (row.free) MonthSmallButton(MonthEditViews.MOVE_HERE) { move(target, null, false) }
                            row.occupants.forEach { occupant ->
                                MonthSmallButton(MonthEditViews.swapWith(occupant.name)) { move(target, occupant.token, false) }
                                MonthSmallButton(MonthEditViews.REPLACE, "Reemplazar a ${occupant.name}") { move(target, occupant.token, true) }
                            }
                        }
                    }
                }
            }
            Text(MonthEditViews.TARGETS_FOOTER, style = bsBody(13), color = BS.inkDim)
        }
    }
}

// MARK: «… de todos modos»

/** A rule question. Nothing is saved either way; only its two buttons close it. */
@Composable
fun MonthAskContent(title: String, lead: String, rules: List<String>, yes: String, no: String, answer: (Boolean) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(Modifier.size(56.dp).clip(CircleShape).background(BS.warning.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            LineIcon(LineIcons.warning, 24.dp, BS.warning)
        }
        Text(title.uppercase(), style = bsDisplay(26), color = BS.ink, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
        Text(lead, style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center)
        val shape = RoundedCornerShape(14.dp)
        Column(
            Modifier.fillMaxWidth().clip(shape).background(BS.warning.copy(alpha = 0.12f)).border(1.dp, BS.warning.copy(alpha = 0.3f), shape).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            rules.forEach { rule ->
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LineIcon(LineIcons.warning, 14.dp, BS.warning, Modifier.padding(top = 3.dp))
                    Text(rule, style = bsBody(16, BodyWeight.Semibold), color = BS.warning)
                }
            }
        }
        Text("Nada se guarda todavía: después aún falta «Guardar».", style = bsBody(13), color = BS.inkDim, textAlign = TextAlign.Center)
        BrandButton(no, { answer(false) })
        Text(
            yes,
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.warning,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 50.dp)
                .clickable(role = Role.Button) { answer(true) }
                .clip(CircleShape)
                .border(1.dp, BS.warning.copy(alpha = 0.6f), CircleShape)
                .padding(vertical = 14.dp),
        )
    }
}

// MARK: «Editar fecha y datos» (UX §4, D4b)

/** A service's date, a special's name and time, and «Cuenta para equidad»; «Listo» puts what changed into the draft. */
@Composable
fun MonthHeaderContent(
    service: MonthBoard.Service,
    form: MonthHeaderForm,
    choices: List<String>,
    month: String,
    today: String,
    blocker: String?,
    onForm: (MonthHeaderForm) -> Unit,
    done: () -> Unit,
) {
    MonthSheetHeading(service.label, MonthHeaderForm.TITLE)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle(MonthHeaderForm.DATE, hairline = true)
        if (service.dateLocked) TeamStrip(MonthHeaderForm.DATE_LOCKED, BS.warning) else blocker?.let { TeamStrip(it, BS.warning) }
        // With unsaved seat steps on this service, its date stays as the draft has it (D6).
        MonthDayStrip(choices, form.date, service.tone, month, today, enabled = !service.dateLocked && blocker == null) { onForm(form.copy(date = it)) }
        if (form.date != service.storedDate) {
            Text(MonthHeaderForm.dateLine(service, form.date), style = bsBody(14), color = BS.accent)
            if (service.published) Text(MonthHeaderForm.NO_NOTICE, style = bsBody(13), color = BS.inkDim)
        }
    }
    if (service.kind == MonthServiceKind.Special) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle(MonthHeaderForm.NAME_AND_TIME, hairline = true)
            PlannerTextBox(value = form.name, onChange = { onForm(form.copy(name = it)) }, placeholder = MonthHeaderForm.NAME, description = MonthHeaderForm.NAME)
            PlannerTextBox(value = form.time, onChange = { onForm(form.copy(time = it)) }, placeholder = MonthHeaderForm.TIME, description = MonthHeaderForm.TIME)
            if (MonthHeaderForm.isWorshipNight(service)) Text(MonthHeaderForm.WORSHIP_NIGHT, style = bsBody(13), color = BS.inkDim)
        }
    }
    MonthSwitchRow(MonthHeaderForm.COUNTS, MonthHeaderForm.COUNTS_DETAIL, form.counts, { onForm(form.copy(counts = it)) })
    BrandButton(MonthHeaderForm.DONE, done, enabled = form.valid(service))
    Text(MonthHeaderForm.FOOTER, style = bsBody(13), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
}

// MARK: The confirmation (UX §7, D8)

/** «Guardar {mes}»: every change by service in words, the warnings, who is told, and «Guardar N servicios». */
@Composable
fun MonthConfirmContent(edit: MonthEditState, monthLabel: String, save: () -> Unit, keepEditing: () -> Unit) {
    MonthSheetHeading(MonthEditViews.confirmEyebrow(edit), MonthEditViews.confirmTitle(monthLabel))
    edit.confirmationGroups.forEach { group ->
        val service = group.service
        Column(Modifier.cardSurface(service?.tone).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(service?.let { toneColor(it.tone) } ?: BS.inkDim))
                Text((service?.label ?: "").uppercase(), style = bsLabel(12, 0.16f), color = BS.ink)
                service?.let { Text(MonthEditViews.publication(it), style = bsBody(11, BodyWeight.Semibold), color = if (it.published) BS.positive else BS.inkDim) }
            }
            MonthEditViews.confirmLines(group).forEach { Text(it, style = bsBody(15), color = BS.inkMuted) }
        }
    }
    val warnings = MonthEditViews.confirmWarnings(edit)
    if (warnings.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SheetTitle(MonthEditViews.WARNINGS, hairline = true, count = warnings.size)
            warnings.forEach { Text(it, style = bsBody(14), color = BS.warning) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SheetTitle(MonthEditViews.WHO_IS_TOLD, hairline = true)
        val told = MonthEditViews.notifiedLines(edit)
        if (edit.notified.isEmpty()) Text(MonthEditViews.DRAFTS_NOBODY, style = bsBody(14), color = BS.inkDim)
        told.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
    }
    if (edit.saving) {
        MonthBusyLine(MonthEditViews.SAVING)
    } else {
        BrandButton(MonthEditViews.saveButton(edit), save, enabled = edit.canSave)
        AdminTextButton(MonthEditViews.KEEP_EDITING, keepEditing, size = 15, fill = true)
    }
    Text(MonthEditViews.CONFIRM_FOOTER, style = bsBody(12), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
}

// MARK: «Acciones del mes» (UX §8)

@Composable
fun MonthActionsContent(monthLabel: String, rows: List<MonthEditViews.ActionRow>, pick: (MonthEditViews.Action) -> Unit) {
    MonthSheetHeading(monthLabel, MonthEditViews.ACTIONS_TITLE)
    rows.forEach { row ->
        val icon = when (row.action) {
            MonthEditViews.Action.Create -> EditIcons.plusCircle
            MonthEditViews.Action.Swap -> EditIcons.swap
            MonthEditViews.Action.Fill -> MonthIcons.wand
            MonthEditViews.Action.NewRow -> LineIcons.list
            MonthEditViews.Action.Fairness -> MonthIcons.scale
            MonthEditViews.Action.Deletes -> LineIcons.trash
        }
        MonthActionRow(icon, row.title, row.detail, tone = if (row.destructive) BS.negative else BS.accent, enabled = row.enabled) { pick(row.action) }
    }
    Text(MonthEditViews.ACTIONS_FOOTER, style = bsBody(13), color = BS.inkDim, modifier = Modifier.padding(top = 6.dp))
}

// MARK: «Nuevo servicio» (D7)

@Composable
fun MonthCreateContent(
    monthLabel: String,
    st: MonthCreateSheet.State,
    days: List<String>,
    problem: String?,
    setType: (MonthCreateType) -> Unit,
    setDate: (String) -> Unit,
    setName: (String) -> Unit,
    setTime: (String) -> Unit,
    setWorshipNight: (Boolean) -> Unit,
    setCounts: (Boolean) -> Unit,
    create: () -> Unit,
    createAgain: () -> Unit,
    closeAndReload: () -> Unit,
) {
    val form = st.form
    val free = !st.locked
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { MonthSheetHeading(monthLabel, MonthCreateSheet.TITLE) }
        if (st.locked) TeamCapsuleButton(MonthCreateSheet.CLOSE, closeAndReload)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        MonthCreateType.entries.forEach { type -> MonthChoiceChip(type.title, form.type == type, free) { setType(type) } }
    }
    if (form.type == MonthCreateType.Special) {
        MonthSwitchRow(MonthCreateSheet.WORSHIP_NIGHT, MonthCreateSheet.WORSHIP_NIGHT_DETAIL, form.worshipNight, setWorshipNight, enabled = free)
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle(MonthCreateSheet.DATE, hairline = true)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            days.forEach { day ->
                Box(Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = free, role = Role.Button, onClick = felt(Haptic.Pick) { setDate(day) })) {
                    MonthMiniLeaf(day, form.type.tone, selected = form.date == day)
                }
            }
        }
    }
    if (form.type == MonthCreateType.Special) {
        PlannerTextBox(value = form.name, onChange = setName, placeholder = MonthCreateSheet.NAME, description = MonthCreateSheet.NAME, disabled = !free)
        PlannerTextBox(value = form.time, onChange = setTime, placeholder = MonthCreateSheet.TIME, description = MonthCreateSheet.TIME, disabled = !free)
    }
    MonthSwitchRow(MonthCreateSheet.COUNTS, MonthCreateSheet.COUNTS_DETAIL, form.countsForFairness, setCounts, enabled = free)
    TeamStrip(MonthCreateSheet.DRAFT_NOTE, BS.accent)
    st.line?.let { TeamStrip(it, BS.warning) }
    when {
        st.sending -> MonthBusyLine(MonthCreateSheet.CREATING)
        st.unsettled != null -> BrandButton(MonthCreateSheet.CREATE_AGAIN, createAgain)
        else -> {
            if (problem != null && form.date.isNotEmpty()) Text(problem, style = bsBody(13), color = BS.warning)
            BrandButton(MonthCreateSheet.CREATE, create, enabled = problem == null)
        }
    }
}

// MARK: «Intercambiar» (D7)

@Composable
fun MonthSwapContent(monthLabel: String, sheet: MonthSwapSheet, st: MonthSwapSheet.State, swap: () -> Unit, reload: () -> Unit) {
    MonthSheetHeading(monthLabel, MonthSwapSheet.TITLE)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        MonthSwapKind.entries.forEach { kind -> MonthChoiceChip(kind.title, kind == st.kind, !st.settled) { sheet.setKind(kind) } }
    }
    SheetTitle(MonthSwapSheet.TWO_SERVICES, hairline = true)
    sheet.services.forEach { service ->
        MonthPickRow(
            service = service,
            title = service.label.capitalizedFirst(),
            line = sheet.teamLine(service),
            lineTone = BS.inkDim,
            chosen = sheet.chosen(service.service),
            enabled = sheet.enabled(service.service),
        ) { sheet.toggle(service.service) }
    }
    val blocked = sheet.blocked
    val preview = sheet.preview
    if (blocked != null) {
        TeamStrip(blocked, BS.warning)
    } else if (preview != null) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle(MonthSwapSheet.PREVIEW, hairline = true)
            listOfNotNull(sheet.first, sheet.second).zip(preview.sides).forEach { (service, side) ->
                Column(Modifier.cardSurface(service.tone).padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(side.label, style = bsBody(14, BodyWeight.Semibold), color = BS.ink)
                    Text(side.line, style = bsBody(14), color = BS.inkMuted)
                }
            }
            preview.notices.forEach { Text(it, style = bsBody(13), color = BS.inkMuted) }
        }
    }
    st.line?.let { TeamStrip(it, BS.warning) }
    when {
        st.sending -> MonthBusyLine(MonthSwapSheet.SWAPPING)
        st.settled -> BrandButton(MonthSwapSheet.RELOAD, reload)
        else -> {
            BrandButton(MonthSwapSheet.SWAP, swap, enabled = sheet.canSwap)
            Text(MonthSwapSheet.FOOTER, style = bsBody(12), color = BS.inkDim)
        }
    }
}

// MARK: «Limpiar mes…» (D7)

@Composable
fun MonthDeletesContent(
    title: String,
    st: MonthDeletesSheet.State,
    action: MonthDeletesSheet.Action?,
    setInclude: (Boolean) -> Unit,
    delete: () -> Unit,
    deleteAgain: () -> Unit,
    checkAgain: () -> Unit,
    back: () -> Unit,
) {
    MonthSheetHeading(null, title)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(MonthDeletesSheet.INCLUDE_PUBLISHED, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(
                if (st.includePublished) MonthDeletesSheet.PUBLISHED_ON else MonthDeletesSheet.PUBLISHED_OFF,
                style = bsBody(13),
                color = if (st.includePublished) BS.warning else BS.inkDim,
            )
        }
        MonthSwitchRowSwitch(st.includePublished, setInclude, enabled = !st.sending && st.unsettled == null, tone = BS.negative)
    }
    val check = st.check
    when {
        st.loading -> AdminSpinner(8)
        check != null -> {
            val n = check.deletes.size
            Text(MonthDeletesSheet.headline(n), style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            check.deletes.forEach { Text(it.line, style = bsBody(15), color = BS.inkMuted) }
            if (check.overflow > 0) Text(MonthDeletesSheet.overflow(check.overflow), style = bsBody(13), color = BS.inkDim)
            if (!st.includePublished && check.publishedSkipped > 0) Text(MonthDeletesSheet.publishedSkipped(check.publishedSkipped), style = bsBody(13), color = BS.inkDim)
            if (check.kept.isNotEmpty()) {
                SheetTitle(MonthDeletesSheet.KEPT, hairline = true)
                check.kept.forEach { Text(MonthDeletesSheet.kept(it), style = bsBody(14), color = BS.inkDim) }
            }
            Text(MonthDeletesSheet.NEVER_PAST, style = bsBody(13), color = BS.inkDim)
            st.line?.let { TeamStrip(it, BS.warning) }
            when (action) {
                MonthDeletesSheet.Action.Sending -> MonthBusyLine(MonthDeletesSheet.DELETING)
                MonthDeletesSheet.Action.DeleteAgain -> BrandButton(MonthDeletesSheet.DELETE_AGAIN, deleteAgain)
                MonthDeletesSheet.Action.CheckAgain -> BrandButton(MonthDeletesSheet.CHECK_AGAIN, checkAgain)
                is MonthDeletesSheet.Action.Hold -> MonthHoldButton(action.label, action.plain, delete)
                null -> Unit
            }
        }
        st.line != null -> {
            TeamStrip(st.line.orEmpty(), BS.warning)
            BrandButton(MonthDeletesSheet.TRY_AGAIN, checkAgain)
        }
    }
    if (st.touched && !st.sending) AdminTextButton(MonthDeletesSheet.BACK, back, size = 15, fill = true)
}

/** The switch alone, in the house colours. */
@Composable
private fun MonthSwitchRowSwitch(checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean, tone: Color) {
    androidx.compose.material3.Switch(
        checked = checked,
        onCheckedChange = onChange,
        enabled = enabled,
        colors = androidx.compose.material3.SwitchDefaults.colors(
            checkedThumbColor = BS.base,
            checkedTrackColor = tone,
            uncheckedThumbColor = BS.inkMuted,
            uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
            uncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
        ),
    )
}

/**
 * «Mantén para …»: fires after a 1 s hold, filling as it goes (UX §8). A hold is only for a finger: with TalkBack, a switch
 * or a keyboard it is [plain] («Borrar 4 servicios»), and that asks before it deletes. The hold itself only warns; how it
 * ended is said once the server answers.
 */
@Composable
private fun MonthHoldButton(title: String, plain: String, action: () -> Unit) {
    var pressing by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    val say = rememberHaptics()
    val interactions = remember { MutableInteractionSource() }
    val latestAction by rememberUpdatedState(action)
    val progress by animateFloatAsState(
        targetValue = if (pressing) 1f else 0f,
        animationSpec = if (pressing) tween(Motion.HOLD, easing = LinearEasing) else Motion.enter(),
        label = "hold",
    )
    LaunchedEffect(pressing) {
        if (!pressing) return@LaunchedEffect
        delay(Motion.HOLD.toLong())
        pressing = false
        say(Haptic.Warn)
        latestAction()
    }
    val negative = BS.negative
    Box(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 52.dp)
            .onKeyEvent { event ->
                val presses = event.key in holdKeys
                if (presses && event.type == KeyEventType.KeyUp) asking = true
                presses
            }
            .focusable(interactionSource = interactions)
            .indication(interactions, PressIndication)
            .clip(CircleShape)
            .background(negative.copy(alpha = 0.10f))
            .drawBehind { drawRect(negative.copy(alpha = 0.28f), size = Size(size.width * progress, size.height)) }
            .border(1.dp, negative.copy(alpha = 0.45f), CircleShape)
            .pointerInput(Unit) {
                detectTapGestures(onPress = { at ->
                    val press = PressInteraction.Press(at)
                    interactions.emit(press)
                    pressing = true
                    tryAwaitRelease()
                    pressing = false
                    interactions.emit(PressInteraction.Release(press))
                })
            }
            .clearAndSetSemantics {
                contentDescription = plain
                role = Role.Button
                onClick(label = MonthDeletesSheet.ASK_HINT) {
                    asking = true
                    true
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Text(title, style = bsBody(17, BodyWeight.Semibold), color = negative, modifier = Modifier.padding(vertical = 14.dp))
    }
    if (asking) {
        EditConfirmDialog(
            title = "¿$plain?",
            message = MonthDeletesSheet.FOR_GOOD,
            confirm = plain,
            cancel = "Cancelar",
            destructive = true,
            onConfirm = { latestAction() },
            onDismiss = { asking = false },
        )
    }
}

/** What presses a button on a keyboard or a remote. */
private val holdKeys = setOf(Key.Enter, Key.NumPadEnter, Key.Spacebar, Key.DirectionCenter)

// MARK: «Equidad» (D11)

@Composable
fun MonthFairnessContent(
    sheet: MonthFairnessSheet,
    st: MonthFairnessSheet.State,
    photos: Map<String, String>,
    canRegister: Boolean,
    register: () -> Unit,
    retry: () -> Unit,
    selectTab: (String) -> Unit,
) {
    MonthSheetHeading(MonthFairnessSheet.EYEBROW, sheet.title)
    when (st.load) {
        null -> repeat(6) { SkeletonBlock(null, 52.dp, 12.dp) }
        MonthFairnessOutcome.Forbidden -> Text(MonthEditCopy.FORBIDDEN, style = bsBody(15), color = BS.inkMuted)
        MonthFairnessOutcome.Failed -> {
            TeamStrip(MonthFairnessSheet.READ_FAILED, BS.warning)
            BrandButton(MonthFairnessSheet.TRY_AGAIN, retry)
        }
        is MonthFairnessOutcome.Loaded -> {
            val f = st.fairness ?: return
            sheet.registerLead?.let { lead ->
                Column(Modifier.cardSurface().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(lead, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                    if (st.registering) {
                        MonthBusyLine(MonthFairnessSheet.REGISTERING)
                    } else {
                        BrandButton(sheet.registerButton, register, enabled = canRegister)
                        sheet.registerWait?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
                    }
                }
            } ?: run { if (f.recordBinds) Text(MonthEditCopy.REGISTER_BINDS, style = bsBody(13), color = BS.inkDim) }
            st.line?.let { TeamStrip(it, if (st.lineIsGood) BS.positive else BS.warning) }
            st.lines.forEach { Text(it, style = bsBody(14), color = BS.warning) }
            sheet.spanLine?.let { Text(it, style = bsBody(12), color = BS.inkDim) }
            f.diagnostics.forEach { Text(it, style = bsBody(13), color = BS.warning) }
            Segments(f.tabs.map { Segment(it.tab, it.label) }, selected = st.current?.tab ?: st.tab, onSelect = selectTab)
            st.current?.let { tab ->
                val top = st.top
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { tab.rows.forEach { MonthBalanceRow(it, top, photos[it.name]) } }
                if (tab.out.isNotEmpty()) {
                    SheetTitle(MonthFairnessSheet.OUT, hairline = true, count = tab.out.size)
                    tab.out.forEach { row ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Face(row.name, photos[row.name], 30.dp)
                            Text(row.name, style = bsBody(14), color = BS.inkMuted, modifier = Modifier.weight(1f))
                            if (row.motivo.isNotEmpty()) Text(row.motivo, style = bsBody(12), color = BS.inkDim, maxLines = 2)
                        }
                    }
                }
            }
        }
    }
}

/** One person's balance: a bar left (they had more) or right (they are owed) of a centre line. */
@Composable
private fun MonthBalanceRow(row: MonthFairness.Row, top: Int, photo: String?) {
    val accent = BS.accent
    val warning = BS.warning
    val track = BS.ink.copy(alpha = 0.06f)
    val centre = BS.ink.copy(alpha = 0.25f)
    Column(
        Modifier.cardSurface().clearAndSetSemantics { contentDescription = "${row.name}: ${row.saldo}. Le tocaba ${row.leTocaba}, tuvo ${row.tuvo}." }.padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Face(row.name, photo, 30.dp)
            Text(row.name, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(row.saldo, style = bsBody(13, BodyWeight.Semibold), color = if (row.balance > 0) BS.accent else if (row.balance < 0) BS.warning else BS.inkDim)
        }
        Box(
            Modifier.fillMaxWidth().height(10.dp).drawBehind {
                val half = size.width / 2
                val width = half * kotlin.math.abs(row.balance) / top
                drawRect(track, topLeft = Offset(0f, 2.dp.toPx()), size = Size(size.width, 6.dp.toPx()))
                drawRect(centre, topLeft = Offset(half, 0f), size = Size(1.dp.toPx(), size.height))
                val left = if (row.balance >= 0) half else half - width
                drawRect(if (row.balance >= 0) accent else warning, topLeft = Offset(left, 2.dp.toPx()), size = Size(width, 6.dp.toPx()))
            },
        )
        Text(MonthFairnessSheet.rowLine(row), style = bsBody(12), color = BS.inkDim, maxLines = 2)
    }
}

// MARK: «Nuevo instrumento o rol FOH» (D4a)

@Composable
fun MonthNewRowContent(monthLabel: String, kind: String, label: String, onKind: (String) -> Unit, onLabel: (String) -> Unit, add: () -> Unit) {
    MonthSheetHeading(monthLabel, MonthEditViews.NEW_ROW_TITLE)
    Segments(listOf(Segment("instrument", MonthEditViews.NEW_ROW_INSTRUMENT), Segment("foh", MonthEditViews.NEW_ROW_FOH)), selected = kind, onSelect = onKind)
    PlannerTextBox(value = label, onChange = onLabel, placeholder = MonthEditViews.NEW_ROW_NAME, description = MonthEditViews.NEW_ROW_NAME)
    Text(MonthEditViews.NEW_ROW_HINT, style = bsBody(13), color = BS.inkDim)
    BrandButton(MonthEditViews.NEW_ROW_ADD, add, enabled = MonthEditViews.newRowValid(label))
}

// MARK: «Llenar especiales…» (D4d)

@Composable
fun MonthFillContent(monthLabel: String, specials: List<MonthBoard.Service>, chosen: Set<String>, toggle: (String) -> Unit, fill: () -> Unit) {
    MonthSheetHeading(monthLabel, MonthEditViews.FILL_TITLE)
    Text(MonthEditViews.FILL_HINT, style = bsBody(14), color = BS.inkMuted)
    if (specials.isEmpty()) Text(MonthEditViews.FILL_NONE, style = bsBody(15), color = BS.inkDim)
    specials.forEach { service ->
        MonthPickRow(
            service = service,
            title = MonthEditViews.fillTitle(service),
            line = MonthEditViews.fillLine(service),
            lineTone = if (service.missing == 0) BS.inkDim else BS.warning,
            chosen = service.service in chosen,
            enabled = true,
        ) { toggle(service.service) }
    }
    BrandButton(MonthEditViews.fillButton(chosen.size), fill, enabled = chosen.isNotEmpty())
}

// MARK: «Copiar a todo el mes» (D4d)

@Composable
fun MonthCopyContent(
    open: MonthCopyOpen,
    places: List<MonthEditViews.CopyPlace>,
    headline: String,
    skipped: List<String>,
    confirm: () -> Unit,
    cancel: () -> Unit,
) {
    MonthSheetHeading(open.label, MonthEditViews.COPY_ALL)
    Text(headline, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
    places.forEach { place ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            MonthMiniLeaf(place.service.date, place.service.tone)
            Text(place.service.label.capitalizedFirst(), style = bsBody(15), color = BS.inkMuted, modifier = Modifier.weight(1f))
            place.beside?.let { Text(MonthEditViews.beside(it), style = bsBody(12), color = BS.inkDim) }
        }
    }
    if (skipped.isNotEmpty()) {
        SheetTitle(MonthEditViews.COPY_SKIPPED, hairline = true)
        skipped.forEach { Text(it, style = bsBody(14), color = BS.inkDim) }
    }
    Text(MonthEditViews.COPY_PAST, style = bsBody(13), color = BS.inkDim)
    BrandButton(MonthEditViews.copyButton(places.size), confirm)
    AdminTextButton(MonthEditViews.CANCEL, cancel, size = 15, fill = true)
}

// MARK: «Reglas que el mes rompe» (UX §3)

@Composable
fun MonthRulesContent(edit: MonthEditState, monthLabel: String, openService: (String) -> Unit) {
    val answer = edit.answer
    val findings = answer?.seatFindings.orEmpty()
    val rules = answer?.monthCheck?.rules.orEmpty()
    MonthSheetHeading(monthLabel, MonthEditViews.RULES_TITLE)
    rules.forEach { Text("⚠ $it", style = bsBody(15), color = BS.warning) }
    findings.filter { !it.waived }.forEach { MonthFindingRow(edit, it, openService) }
    val waived = findings.filter { it.waived }
    if (waived.isNotEmpty()) {
        SheetTitle(MonthEditViews.RULES_WAIVED, hairline = true, count = waived.size)
        waived.forEach { MonthFindingRow(edit, it, openService) }
    }
    if (rules.isEmpty() && findings.isEmpty()) Text(MonthEditViews.RULES_NONE, style = bsBody(15), color = BS.inkDim)
}

@Composable
private fun MonthFindingRow(edit: MonthEditState, finding: MonthCheckAnswer.SeatFinding, openService: (String) -> Unit) {
    val service = edit.board?.service(finding.service)
    Row(
        Modifier.clickable(role = Role.Button) { openService(finding.service) }.cardSurface(service?.tone).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        service?.let { MonthMiniLeaf(it.date, it.tone) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(MonthEditViews.findingLine(edit, finding), style = bsBody(14, BodyWeight.Semibold), color = if (finding.waived) BS.inkDim else BS.warning)
            Text((service?.label ?: "").capitalizedFirst(), style = bsBody(12), color = BS.inkDim)
        }
        LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim)
    }
}

// MARK: One person in the month (UX §9)

@Composable
fun MonthPersonMonthContent(
    edit: MonthEditState,
    token: String,
    monthLabel: String,
    photos: Map<String, String>,
    highlighted: Boolean,
    openService: (String) -> Unit,
    toggleHighlight: () -> Unit,
) {
    val name = MonthEditViews.personName(edit, token)
    val places = MonthEditViews.personPlaces(edit, token)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Face(name, photos[name], 56.dp)
        Box(Modifier.weight(1f)) { MonthSheetHeading(monthLabel, name) }
    }
    MonthEditViews.personSummary(edit, token)?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
    if (places.isEmpty()) Text(MonthEditViews.PERSON_NONE, style = bsBody(15), color = BS.inkDim)
    places.forEach { (service, seat) ->
        Row(
            Modifier.clickable(role = Role.Button) { openService(service.service) }.cardSurface(service.tone).padding(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            MonthMiniLeaf(service.date, service.tone)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(service.label.capitalizedFirst(), style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                Text(MonthEditViews.personPlaceLine(seat, token), style = bsBody(13), color = BS.inkDim)
            }
            LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim)
        }
    }
    BrandButton(MonthEditViews.highlightButton(highlighted), toggleHighlight)
}

// MARK: To another month (D4l)

@Composable
fun MonthMoveContent(
    label: String,
    title: String,
    lead: String,
    service: String,
    st: MonthMoveSheet.State,
    action: MonthMoveSheet.Action?,
    answer: (Boolean) -> Unit,
    save: () -> Unit,
    resend: () -> Unit,
    finish: () -> Unit,
    cancel: () -> Unit,
) {
    MonthSheetHeading(label, title)
    Text(lead, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
    val dest = st.dest ?: return
    if (dest.checking || dest.saving) MonthBusyLine(if (dest.saving) MonthMoveSheet.MOVING else MonthMoveSheet.REVISING)
    dest.changes.flatMap { it.lines }.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
    (dest.ask as? MonthEditState.Ask.Confirm)?.let { ask ->
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(MonthMoveSheet.BREAKS, style = bsBody(14, BodyWeight.Semibold), color = BS.warning)
            ask.findings.forEach { Text(MonthMoveSheet.finding(it), style = bsBody(14), color = BS.warning) }
            BrandButton(MonthMoveSheet.MOVE_ANYWAY, { answer(true) })
            AdminTextButton(MonthMoveSheet.DONT_MOVE, cancel, size = 15, fill = true)
        }
    }
    dest.notice?.let { TeamStrip(it, BS.warning) }
    dest.saveResult?.let { TeamStrip(it.line, BS.warning) }
    if (dest.board?.service(service)?.published == true) Text(MonthMoveSheet.NO_NOTICE, style = bsBody(13), color = BS.inkDim)
    when (action) {
        MonthMoveSheet.Action.SaveAgain -> {
            BrandButton(MonthMoveSheet.SAVE_AGAIN, resend)
            AdminTextButton(MonthMoveSheet.DISCARD, finish, size = 15, fill = true)
        }
        MonthMoveSheet.Action.TryAgain -> BrandButton(MonthMoveSheet.TRY_AGAIN, resend)
        MonthMoveSheet.Action.FinishSaving -> BrandButton(MonthMoveSheet.FINISH_SAVING, resend)
        MonthMoveSheet.Action.Back -> BrandButton(MonthMoveSheet.BACK, finish)
        is MonthMoveSheet.Action.Move -> {
            BrandButton(MonthMoveSheet.MOVE, save, enabled = action.enabled)
            AdminTextButton(MonthMoveSheet.CANCEL, cancel, size = 15, fill = true)
        }
        null -> Unit
    }
}
