package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.lifecycle.compose.LifecycleStartEffect
import com.owtbackstage.core.AdminFilter
import com.owtbackstage.core.AdminNextStep
import com.owtbackstage.core.AdminProposal
import com.owtbackstage.core.AdminProposalCopy
import com.owtbackstage.core.AdminProposalReview
import com.owtbackstage.core.AdminProposalsLoad
import com.owtbackstage.core.AdminProposalsState
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.AppService
import com.owtbackstage.core.ApprovedHistory
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.DecisionNext
import com.owtbackstage.core.DecisionSheet
import com.owtbackstage.core.DraftServicesStore
import com.owtbackstage.core.MedleyTags
import com.owtbackstage.core.ProposalAction
import com.owtbackstage.core.ProposalDecisionOutcome
import com.owtbackstage.core.ProposalLimits
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ProposalReviewState
import com.owtbackstage.core.ProposalStatus
import com.owtbackstage.core.ThreadMessage
import com.owtbackstage.core.Transpose

// «Admin» → «Propuestas» (the iPhone's AdminViews.swift, ADR-0091 A-W1): the queue with its filters, «Aprobadas» with
// the past months, a proposal's detail with its decision sheet, and the pieces the other admin screens share. The rules
// live in core's AdminProposals.kt (ProposalReviewState decides which revision a decision carries).
//
// How these screens run work: as Conversation.kt says, every host composable (AdminTab, AdminProposalDetail) takes the
// core object it drives and an [AdminRunner], collects its StateFlow itself and hands every suspend call to the runner;
// the content composables (AdminProposalList, AdminProposalContent, DecisionSheetContent…) take plain values only.

// MARK: Shared pieces of the admin screens

/** Pull to refresh over a scrolling column: [start] begins the reload and calls its `done` when it has landed. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AdminPullToRefresh(start: (done: () -> Unit) -> Unit, content: @Composable () -> Unit) {
    var refreshing by remember { mutableStateOf(false) }
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            refreshing = true
            start { refreshing = false }
        },
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding()) { content() }
    }
}

/** A row the admin taps: an icon tile on [tint], a title and a line, a chevron (or [trailing]). A row in cyan is a plain card: cyan is only what is touched (its icon), not a box around it; a state (amber, green) keeps its faint wash and edge. */
@Composable
internal fun AdminTintRow(
    icon: ImageVector,
    tint: Color,
    title: String,
    subtitle: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitleColor: Color = BS.inkDim,
    enabled: Boolean = true,
    wash: Float = 0.05f,
    edge: Float = 0.25f,
    chevronTint: Color = BS.inkDim,
    trailing: (@Composable () -> Unit)? = null,
) {
    val shape = RoundedCornerShape(16.dp)
    val plain = tint == BS.accent
    Row(
        modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(if (plain) BS.card else tint.copy(alpha = wash))
            .border(1.dp, if (plain) BS.ink.copy(alpha = 0.10f) else tint.copy(alpha = edge), shape)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        IconTile(icon, tint)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            if (!subtitle.isNullOrEmpty()) Text(subtitle, style = bsBody(13), color = subtitleColor)
        }
        if (trailing != null) trailing() else LineIcon(LineIcons.chevronRight, 13.dp, chevronTint)
    }
}

/** The 32dp icon tile on its tint, as the iPhone's rows draw it. */
@Composable
internal fun IconTile(icon: ImageVector, tint: Color) {
    Box(
        Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(tint.copy(alpha = 0.14f)),
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 16.dp, tint) }
}

/** «ADMIN / PROPUESTAS» (and a lede): the admin screens' title block. */
@Composable
internal fun AdminTitleBlock(eyebrow: String, title: String, lede: String? = null) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(eyebrow, style = bsLabel(11, 0.22f), color = BS.sheetTitle)
        Text(title, style = bsDisplay(28, tracking = 0.02.em), color = BS.ink, modifier = Modifier.semantics { heading() })
        lede?.let { Text(it, style = bsBody(14), color = BS.inkMuted, modifier = Modifier.readable()) }
    }
}

/** A spinner, centred, for a first read. */
@Composable
internal fun AdminSpinner(top: Int = 40) {
    Box(Modifier.fillMaxWidth().padding(top = top.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(28.dp), color = BS.accent, strokeWidth = 2.dp)
    }
}

/** A text button in the accent (or muted), at least 44dp tall. */
@Composable
internal fun AdminTextButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    strong: Boolean = true,
    size: Int = 16,
    color: Color = BS.accent,
    fill: Boolean = false,
) {
    Box(
        modifier
            .then(if (fill) Modifier.fillMaxWidth() else Modifier)
            .enabledLook(enabled)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .defaultMinSize(minWidth = 44.dp, minHeight = 44.dp)
            .padding(horizontal = 6.dp),
        contentAlignment = if (fill) Alignment.Center else Alignment.CenterStart,
    ) {
        Text(
            text,
            style = bsBody(size, if (strong) BodyWeight.Semibold else BodyWeight.Regular),
            color = if (strong) color else BS.inkMuted,
        )
    }
}

/** A line with an icon in a tint (a notice under a card, a problem under a form). */
@Composable
internal fun AdminLine(text: String, icon: ImageVector, tint: Color, size: Int = 15, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LineIcon(icon, (size - 1).dp, tint, Modifier.padding(top = 2.dp))
        Text(text, style = bsBody(size), color = tint)
    }
}

/** A banner in a tint: a rounded box with a faint wash and edge. */
@Composable
internal fun AdminTintBox(tint: Color, modifier: Modifier = Modifier, wash: Float = 0.10f, edge: Float = 0.30f, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tint.copy(alpha = wash))
            .border(1.dp, tint.copy(alpha = edge), shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

/** A runner for screens that never write (a past proposal): nothing it is handed runs. */
private object IdleRunner : AdminRunner {
    override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = Unit
}

/** The covers the Biblioteca already holds, by song id, for the proposal's rows (none outside Alabanza). */
fun adminCovers(catalogue: Catalogue): Map<String, String> =
    (catalogue as? Catalogue.Loaded)?.songs?.mapNotNull { song -> song.cover?.let { song.id to it } }?.toMap().orEmpty()

// MARK: The tab

/**
 * The Admin tab's content under the app's top bar: «ADMIN / PROPUESTAS», the next step, «Servicios sin publicar», the folded
 * «Opciones de servicios» (only when [options] is given: the options come in later parts), the queue with its four
 * filters and, under «Aprobadas», the past months. A pull reads the list, the drafts and the history again.
 *
 * [open] pushes a proposal's detail (by id), [openArchived] a past one's, [openDrafts] «Servicios sin publicar»,
 * [openRoles] «Roles del mes», [plan] «Generar mes» on a month. For the next step: [services], the published ones and when they were read (null while they are
 * not); [clear], whether nothing in the options waits for a look; and [readOthers], those two again if they are old.
 */
@Composable
fun AdminTab(
    store: AdminProposalsStore,
    drafts: DraftServicesStore,
    runner: AdminRunner,
    open: (String) -> Unit,
    openArchived: (AdminProposal) -> Unit,
    openDrafts: () -> Unit,
    openRoles: (() -> Unit)? = null,
    options: (@Composable () -> Unit)? = null,
    optionsAttention: String? = null,
    services: List<AppService>? = null,
    servicesReadAt: Long? = null,
    clear: (now: Long) -> Boolean = { true },
    integrityReadAt: Long? = null,
    readOthers: (now: Boolean) -> Unit = {},
    plan: (month: String) -> Unit = {},
    today: String = DayMath.cdmxToday(System.currentTimeMillis()),
) {
    val state by store.state.collectAsState()
    val draftsState by drafts.state.collectAsState()
    // The clock moves only with the tab in front, and at once when it comes back: what got old meanwhile says nothing.
    val now = rememberMinuteClock()
    val step = AdminNextStep.from(now, today, draftsState, state, services, servicesReadAt, clear(now))
    var lastStep by remember { mutableStateOf(step) }
    step?.let { lastStep = it }
    var filterName by rememberSaveable { mutableStateOf(AdminFilter.Pending.name) }
    val filter = AdminFilter.entries.firstOrNull { it.name == filterName } ?: AdminFilter.Pending
    var optionsOpen by rememberSaveable { mutableStateOf(false) }
    val history = remember(store) { ApprovedHistoryModel(store, runner) }

    val readOld = {
        runner.act { store.loadIfStale() }
        runner.act { drafts.loadIfStale() }
        readOthers(false)
    }
    // Each visit, and each time the app comes back to it: whatever is not from the last ten minutes, once.
    LifecycleStartEffect(store, drafts) {
        readOld()
        onStopOrDispose { }
    }
    // Ten minutes in front without leaving. Without a signal it waits for the next visit, or a pull.
    val old = !AdminNextStep.fresh(state.readAt, now) || !AdminNextStep.fresh(draftsState.readAt, now) ||
        listOfNotNull(servicesReadAt, integrityReadAt).any { !AdminNextStep.fresh(it, now) }
    LaunchedEffect(old) { if (old) readOld() }
    // A publish or unpublish anywhere reads the list again.
    LaunchedEffect(drafts, draftsState.publicationChanges) { runner.act { drafts.loadIfStale() } }
    // «Aprobadas»'s past months, read when that filter is first shown; a history read on another day starts over.
    LaunchedEffect(filter) { if (filter == AdminFilter.Approved) history.start() }

    AdminPullToRefresh({ done ->
        // All of it, or the sentence would join a read of now with one of minutes ago.
        readOthers(true)
        runner.perform({
            store.clearNotice()
            drafts.clearBanner()
            drafts.load()
            store.load()
        }) {
            // Whatever the filter: the history is read again with the list it sits under.
            history.restart()
            if (filter == AdminFilter.Approved) history.start()
            done()
        }
    }) {
        ReadingColumn(max = 1000.dp) {
            Column {
                (state.notice ?: draftsState.banner)?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                AdminProposalList(
                    state = state,
                    filter = filter,
                    setFilter = { filterName = it.name },
                    open = { open(it.id) },
                    retry = { runner.act { store.load() } },
                    history = history.shown,
                    loadOlder = { history.loadOlder() },
                    openArchived = openArchived,
                ) {
                    AnimatedVisibility(step != null, enter = Motion.Unfold, exit = Motion.Fold) {
                        // Kept while it folds away.
                        lastStep?.let { next ->
                            AdminNextStepCard(next) {
                                when (next) {
                                    is AdminNextStep.Publish -> openDrafts()
                                    is AdminNextStep.Review -> open(next.first)
                                    is AdminNextStep.Plan -> plan(next.month)
                                    AdminNextStep.Done -> Unit
                                }
                            }
                        }
                    }
                    // The card already counts them, and its button is this row's.
                    AnimatedVisibility(step !is AdminNextStep.Publish, enter = Motion.Unfold, exit = Motion.Fold) {
                        DraftServicesEntry(draftsState.load, openDrafts)
                    }
                    // In view, not in the fold: reading who serves is the everyday look, not an option (Frank, 2026-12-26).
                    openRoles?.let { MonthRolesEntry(it) }
                    if (options != null) {
                        AdminOptionsFold(optionsOpen, { optionsOpen = !optionsOpen }, optionsAttention) { options() }
                    }
                }
            }
        }
    }
}

/** [AdminNextStep] at the top of the tab: its sentence and its button, or a quiet «Todo al día». */
@Composable
fun AdminNextStepCard(step: AdminNextStep, act: () -> Unit) {
    val action = step.action
    if (action == null) {
        AdminLine(step.sentence, LineIcons.check, BS.inkMuted)
        return
    }
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(step.sentence, style = bsBody(19, BodyWeight.Semibold), color = BS.ink)
        BrandButton(action, act, wide = false)
    }
}

/**
 * «Aprobadas»'s past months for one Admin tab: [ApprovedHistory] driven through the store's month reads. Changed on the
 * main thread only; [shown] is what the list draws.
 */
@Stable
class ApprovedHistoryModel(private val store: AdminProposalsStore, private val runner: AdminRunner) {
    private val history = ApprovedHistory(ApprovedHistory.currentDay())

    var shown: ApprovedHistory by mutableStateOf(history.copy())
        private set

    private fun publish() {
        shown = history.copy()
    }

    /** A look at «Aprobadas»: a history from another day starts over; an arrival cut short carries on. */
    fun start() {
        val today = ApprovedHistory.currentDay()
        if (history.day != today) {
            history.restart(today)
            publish()
        }
        arrive()
    }

    private fun arrive() {
        if (history.wantsArrival) loadOlder { landed -> if (landed) arrive() }
    }

    /** Back to nothing (a pull); [start] reads it again. */
    fun restart() {
        history.restart(ApprovedHistory.currentDay())
        publish()
    }

    /** One more month back («Ver …», «Intentar de nuevo»). [then] hears whether the month landed. */
    fun loadOlder(then: (Boolean) -> Unit = {}) {
        val read = history.begin() ?: return then(false)
        publish()
        runner.perform({ store.approvedHistory(read.month) }) { answer ->
            val landed = when (answer) {
                is AdminRead.Loaded -> {
                    val current = history.inFlight == read
                    history.landed(read, answer.value)
                    current
                }
                AdminRead.Forbidden -> {
                    history.failedRead(read, AdminProposalCopy.FORBIDDEN)
                    false
                }
                AdminRead.Missing -> {
                    history.failedRead(read, "")
                    false
                }
                is AdminRead.Failed -> {
                    history.failedRead(read, answer.message)
                    false
                }
            }
            publish()
            then(landed)
        }
    }
}

/**
 * The tab's list, apart from the stores so a test can draw it: the title, [accessory] (the drafts row and the folded
 * options), then the filters and the rows, and «Aprobadas»'s history under the upcoming approved ones.
 */
@Composable
fun AdminProposalList(
    state: AdminProposalsState,
    filter: AdminFilter,
    setFilter: (AdminFilter) -> Unit,
    open: (AdminProposal) -> Unit,
    retry: () -> Unit,
    history: ApprovedHistory? = null,
    loadOlder: () -> Unit = {},
    openArchived: (AdminProposal) -> Unit = {},
    accessory: @Composable () -> Unit = {},
) {
    Column(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        AdminTitleBlock(AdminProposalCopy.EYEBROW, AdminProposalCopy.TITLE)
        accessory()
        when (val load = state.load) {
            AdminProposalsLoad.Idle, AdminProposalsLoad.Loading -> AdminSpinner()
            AdminProposalsLoad.Forbidden -> QuietState(AdminProposalCopy.FORBIDDEN, QuietIcon.Closed)
            is AdminProposalsLoad.Failed -> QuietState(load.message, QuietIcon.Failed, run = retry)
            is AdminProposalsLoad.Loaded -> {
                val list = load.proposals
                Segments(
                    AdminFilter.entries.map { Segment(it, it.label, it.queueCount(list)) },
                    selected = filter,
                    onSelect = setFilter,
                    modifier = Modifier.fillMaxWidth(),
                )
                val shown = filter.shown(list)
                if (shown.isEmpty()) {
                    QuietState(filter.empty)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        shown.forEach { proposal -> AdminProposalRow(proposal) { open(proposal) } }
                    }
                }
                if (filter == AdminFilter.Approved && history != null) {
                    ApprovedHistorySection(history, openArchived, loadOlder)
                }
            }
        }
    }
}

/** One proposal in the queue: the date leaf, the service, the lead, the status and the song count. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun AdminProposalRow(proposal: AdminProposal, onClick: () -> Unit) {
    Row(
        Modifier
            .clickable(role = Role.Button, onClickLabel = "Abrir la propuesta", onClick = onClick)
            .cardSurface(proposal.service.kind)
            .semantics(mergeDescendants = true) {}
            .padding(start = 16.dp, end = 14.dp, top = 14.dp, bottom = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(proposal.service.date, proposal.service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                proposal.service.title.uppercase(),
                style = bsDisplay(18, tracking = 0.02.em),
                color = BS.ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(proposal.leadName ?: AdminProposalCopy.NO_LEAD, style = bsBody(14), color = BS.inkMuted)
            androidx.compose.foundation.layout.FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                ProposalStatusChip(proposal.proposalStatus)
                Row(
                    Modifier.align(Alignment.CenterVertically).semantics(mergeDescendants = true) {
                        contentDescription = "${proposal.songs.size} canciones"
                    },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    LineIcon(LineIcons.note, 12.dp, BS.inkDim)
                    Text("${proposal.songs.size}", style = bsLabel(12, 0f), color = BS.inkDim)
                }
            }
        }
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim, Modifier.padding(top = 6.dp))
    }
}

/** The proposal's state as a chip: a draft is quiet, a review in progress cyan, a change request amber, an approval green. */
@Composable
fun ProposalStatusChip(status: ProposalStatus?) {
    val (text, icon, color) = when (status) {
        null -> Triple("Nueva", LineIcons.sparkles, BS.inkDim)
        ProposalStatus.Draft -> Triple("Borrador", AdminIcons.pencil, BS.inkMuted)
        ProposalStatus.Pending -> Triple("En revisión", AdminIcons.hourglass, BS.accent)
        ProposalStatus.ChangesRequested -> Triple("Cambios solicitados", LineIcons.undo, BS.warning)
        ProposalStatus.Approved -> Triple("Aprobada", AdminIcons.badgeCheck, BS.positive)
    }
    Row(
        Modifier
            .clip(CircleShape)
            .background(color.copy(alpha = 0.12f))
            .border(1.dp, color.copy(alpha = 0.30f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        LineIcon(icon, 12.dp, color)
        Text(text, style = bsLabel(12, 0.04f), color = color)
    }
}

/**
 * «Opciones de servicios» (the iPhone's `AdminOptionsFold`): one row that opens and closes the tab's service options.
 * Closed, its line turns into a warning when [attention] says an option inside needs a look.
 */
@Composable
fun AdminOptionsFold(open: Boolean, toggle: () -> Unit, attention: String?, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AdminTintRow(
            icon = LineIcons.sliders,
            tint = BS.accent,
            title = "Opciones de servicios",
            subtitle = attention ?: "Generar mes, editar mes, reglas y más",
            subtitleColor = if (attention == null) BS.inkDim else BS.warning,
            onClick = toggle,
            modifier = Modifier.semantics { stateDescription = if (open) "Abiertas" else "Cerradas" },
            trailing = { LineIcon(LineIcons.chevronDown, 13.dp, BS.inkDim, Modifier.turned(open)) },
        )
        if (open) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
    }
}

// MARK: «Aprobadas» history

/** The approved proposals of past services under «Aprobadas», a month at a time, newest first. */
@Composable
fun ApprovedHistorySection(history: ApprovedHistory, open: (AdminProposal) -> Unit, loadOlder: () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(AdminProposalCopy.HISTORY_TITLE, style = bsLabel(11, 0.22f), color = BS.sheetTitle, modifier = Modifier.padding(top = 10.dp))
        history.months.forEach { month ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(month.title, style = bsBody(15, BodyWeight.Semibold), color = BS.inkMuted)
                if (month.proposals.isEmpty()) {
                    Text(AdminProposalCopy.HISTORY_NONE, style = bsBody(14), color = BS.inkDim)
                } else {
                    month.proposals.forEach { proposal -> AdminProposalRow(proposal) { open(proposal) } }
                }
            }
        }
        val failed = history.failed
        when {
            history.loading != null -> AdminSpinner(top = 8)
            failed != null -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    failed.ifEmpty { AdminProposalCopy.HISTORY_FAILED },
                    style = bsBody(14),
                    color = BS.inkMuted,
                    textAlign = TextAlign.Center,
                )
                AdminTextButton(AdminProposalCopy.RETRY, loadOlder, size = 15)
            }
            history.canLoadOlder -> Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = loadOlder)
                    .defaultMinSize(minHeight = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            ) {
                LineIcon(LineIcons.history, 15.dp, BS.accent)
                Text(history.olderLabel, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
            }
        }
    }
}

// MARK: The detail

/**
 * One proposal's page, pushed on the Admin tab (or from «Ver propuesta» on Inicio's «Setlist propuesto»). [review] is made
 * once per page (`remember(id) { AdminProposalReview(id, store) }`); every list read of [store] lands on it, whatever
 * started it. A pull reads the list again. The decision sheet opens over it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminProposalDetail(
    review: AdminProposalReview,
    store: AdminProposalsStore,
    runner: AdminRunner,
    covers: Map<String, String> = emptyMap(),
) {
    val state by review.state.collectAsState()
    var tried by remember(review) { mutableStateOf(false) }
    var sheet by remember(review) { mutableStateOf<DecisionSheet?>(null) }

    ProposalReviewEffects(review, store, runner) { tried = true }

    AdminPullToRefresh({ done -> runner.perform({ review.reload() }) { done() } }) {
        ReadingColumn {
            Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 32.dp)) {
                val current = state.review
                if (current == null) {
                    if (tried) Text(AdminProposalCopy.GONE, style = bsBody(16), color = BS.inkMuted, modifier = Modifier.padding(16.dp))
                } else {
                    AdminProposalContent(
                        review = current,
                        covers = covers,
                        note = state.note,
                        reloading = state.reloading,
                        decide = { action -> runner.perform({ review.openSheet(action) }) { sheet = it } },
                        acknowledgeChange = { runner.act { review.acknowledgeChange() } },
                        reload = { runner.act { review.reload() } },
                        post = { text -> review.postMessage(text) { reload -> runner.act { reload() } } },
                        verify = { review.verifyThread() },
                        runner = runner,
                        published = state.published,
                    )
                }
            }
        }
    }

    ProposalDecisionSheet(review, state, sheet, runner) { sheet = null }
}

/**
 * What keeps a proposal's review in step with the list, for every screen that decides on one (the proposal's page and
 * Inicio's «Setlist propuesto»): it opens on the row the list holds, every list read of [store] lands on it, whatever
 * started it, and a decision that landed is felt. [opened] runs once the first look at the list is done.
 */
@Composable
internal fun ProposalReviewEffects(review: AdminProposalReview, store: AdminProposalsStore, runner: AdminRunner, opened: () -> Unit = {}) {
    val state by review.state.collectAsState()
    val list by store.state.collectAsState()
    LaunchedEffect(review) { runner.perform({ review.open() }) { opened() } }
    // Every list read lands here, whatever started it: the state decides whether the content changed under the admin.
    LaunchedEffect(review, list) { runner.act { review.land() } }
    HapticOn(state.decisions, Haptic.Done)
}

/**
 * The decision sheet over a proposal's review, for every screen that decides on one. [sheet] carries the revision that
 * was on screen when it opened; the confirming tap goes to [AdminProposalReview.decide], which sends that revision or
 * nothing. It cannot be dismissed while a decision is on its way.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ProposalDecisionSheet(
    review: AdminProposalReview,
    state: AdminProposalReview.State,
    sheet: DecisionSheet?,
    runner: AdminRunner,
    close: () -> Unit,
) {
    val open = sheet ?: return
    var text by remember(open) { mutableStateOf(state.keptNotes[open.action].orEmpty()) }
    var sending by remember(open) { mutableStateOf(false) }
    var problem by remember(open) { mutableStateOf<String?>(null) }
    val sendingNow by rememberUpdatedState(sending)
    val sheetState = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { it != SheetValue.Hidden || !sendingNow },
    )
    BrandSheet(onDismissRequest = { if (!sending) close() }, sheetState = sheetState) {
        DecisionSheetContent(
            action = open.action,
            proposal = state.review?.proposal,
            published = state.published,
            text = text,
            onText = { text = it },
            sending = sending,
            problem = problem,
            confirm = {
                sending = true
                problem = null
                runner.perform({ review.decide(open, text) }) { next ->
                    sending = false
                    when (next) {
                        DecisionNext.Close -> close()
                        is DecisionNext.Stay -> problem = next.why
                    }
                }
            },
            cancel = { if (!sending) close() },
        )
    }
}

/** A past service's proposal, opened from «Anteriores»: for reference only, nothing on it decides or writes. */
@Composable
fun ArchivedProposalDetail(proposal: AdminProposal, covers: Map<String, String> = emptyMap()) {
    val review = remember(proposal.id) { ProposalReviewState(proposal, archived = true) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
        ReadingColumn {
            Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 32.dp)) {
                AdminProposalContent(
                    review = review,
                    covers = covers,
                    note = AdminProposalCopy.ARCHIVED_NOTE,
                    reloading = false,
                    decide = {},
                    acknowledgeChange = {},
                    reload = {},
                    post = { ProposalMessageOutcome.NotSent },
                    verify = { null },
                    runner = IdleRunner,
                )
            }
        }
    }
}

/**
 * The detail's content, apart from the review so a test can draw it: the head, the banners (gone, changed, locked, a
 * note), the songs, the two messages, the conversation and the decisions. [published]: whether the team already sees
 * the service; null when the app cannot tell (an approved draft's line says nobody sees it yet).
 */
@Composable
fun AdminProposalContent(
    review: ProposalReviewState,
    covers: Map<String, String>,
    note: String?,
    reloading: Boolean,
    decide: (ProposalAction) -> Unit,
    acknowledgeChange: () -> Unit,
    reload: () -> Unit,
    post: suspend (String) -> ProposalMessageOutcome,
    verify: suspend () -> List<ThreadMessage>?,
    runner: AdminRunner,
    published: Boolean? = null,
) {
    val proposal = review.proposal
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        ProposalHead(proposal)
        if (review.gone) InfoBanner(AdminProposalCopy.GONE, AdminIcons.inbox)
        if (!review.changeSeen) {
            AdminTintBox(BS.warning) {
                AdminLine(AdminProposalCopy.CHANGED_TITLE, LineIcons.refresh, BS.warning)
                Text(AdminProposalCopy.CHANGED_BODY, style = bsBody(14), color = BS.warning)
                AdminTextButton(AdminProposalCopy.CHANGED_ACK, acknowledgeChange, size = 15, color = BS.warning)
            }
        }
        if (review.locked) {
            val blocked = review.lockReason == ProposalDecisionOutcome.Blocked
            AdminTintBox(BS.warning) {
                AdminLine(
                    if (blocked) AdminProposalCopy.LOCK_BLOCKED_TITLE else AdminProposalCopy.LOCK_CONFLICT_TITLE,
                    if (blocked) LineIcons.warning else LineIcons.refresh,
                    BS.warning,
                )
                Text(if (blocked) AdminProposalCopy.LOCK_BLOCKED_BODY else AdminProposalCopy.LOCK_CONFLICT_BODY, style = bsBody(14), color = BS.warning)
                AdminTextButton(
                    if (reloading) AdminProposalCopy.RELOADING else AdminProposalCopy.RELOAD,
                    reload,
                    enabled = !reloading && review.canApply,
                    size = 15,
                    color = BS.warning,
                )
            }
        }
        note?.let { InfoBanner(it, AdminIcons.info) }
        ProposalSongs(proposal, covers)
        proposal.pastorMessage?.let { pastor ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                NoteBox(AdminProposalCopy.PASTOR_TITLE, pastor, LineIcons.megaphone, pastor = true)
                if (!review.archived) {
                    Text(AdminProposalCopy.PASTOR_HINT, style = bsBody(12), color = BS.inkDim, modifier = Modifier.padding(start = 44.dp))
                }
            }
        }
        proposal.teamNotes?.let { NoteBox(AdminProposalCopy.TEAM_TITLE, it, LineIcons.message, pastor = false) }
        if (proposal.conversation.isNotEmpty() || proposal.threadOpen) {
            Box(Modifier.cardSurface().padding(16.dp)) {
                ConversationThread(
                    messages = proposal.conversation,
                    canCompose = proposal.threadOpen && !review.gone && !review.archived,
                    canPostNow = review.canPost,
                    hint = AdminProposalCopy.CONVERSATION_HINT,
                    post = post,
                    verify = verify,
                    runner = runner,
                )
            }
        }
        if (!review.gone && !review.archived) ProposalDecisions(review, reloading, published, decide)
    }
}

@Composable
private fun ProposalHead(proposal: AdminProposal) {
    Row(
        Modifier
            .cardSurface(proposal.service.kind)
            .semantics(mergeDescendants = true) {}
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        DateLeaf(proposal.service.date, proposal.service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(AdminProposalCopy.HEAD_EYEBROW, style = bsLabel(11, 0.22f), color = BS.sheetTitle)
            Text(proposal.service.title.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink)
            ProposalStatusChip(proposal.proposalStatus)
            proposal.leadName?.let { lead ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.mic, 14.dp, BS.inkMuted)
                    Text(lead, style = bsBody(14), color = BS.inkMuted)
                }
            }
            if (proposal.coLeads.isNotEmpty()) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.users, 13.dp, BS.inkDim, Modifier.padding(top = 2.dp))
                    Text(AdminProposalCopy.coLeads(proposal.coLeads), style = bsBody(13), color = BS.inkDim)
                }
            }
        }
    }
}

/** A line in the accent on a faint accent box: a note over the songs, «ya no está en la lista». */
@Composable
internal fun InfoBanner(text: String, icon: ImageVector) {
    AdminTintBox(BS.accent, wash = 0.08f, edge = 0.25f) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LineIcon(icon, 15.dp, BS.accent, Modifier.padding(top = 2.dp))
            Text(text, style = bsBody(14), color = BS.accent, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun ProposalSongs(proposal: AdminProposal, covers: Map<String, String>) {
    val tags = proposal.songs.map { it.medleyTag }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle(AdminProposalCopy.SONGS_TITLE, count = proposal.songs.size.takeIf { it > 0 })
        if (proposal.songs.isEmpty()) {
            Text(
                AdminProposalCopy.NO_SONGS,
                style = bsBody(15),
                color = BS.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
            )
        } else {
            Column(Modifier.fillMaxWidth()) {
                proposal.songs.forEachIndexed { index, song ->
                    if (index > 0 && MedleyTags.linked(tags, index - 1)) {
                        MedleyThread()
                    } else if (index > 0) {
                        Spacer(Modifier.height(8.dp))
                    }
                    ProposalSongCard(index + 1, song, covers[song.songId])
                }
            }
        }
    }
}

/** One proposed song, read only: its cover with its place, the title, the author, the key it is proposed in. */
@Composable
fun ProposalSongCard(number: Int, song: AdminProposal.Song, cover: String?) {
    val shape = RoundedCornerShape(PanelRadius)
    Row(
        Modifier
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
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            val key = BS.key
            Text(
                Transpose.shown(song.playKey).ifEmpty { "Tono" },
                style = bsLabel(14, 0f),
                color = key,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .defaultMinSize(minWidth = 44.dp)
                    .clip(CircleShape)
                    .background(key.copy(alpha = 0.10f))
                    .border(1.dp, key.copy(alpha = 0.35f), CircleShape)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
            val original = song.key
            if (!original.isNullOrEmpty() && !Transpose.same(original, song.playKey)) {
                Text("orig. ${Transpose.shown(original)}", style = bsLabel(10, 0f), color = BS.inkDim)
            }
        }
    }
}

/** The gap between two songs of one medley: a thread under the covers and the «Medley» chip. */
@Composable
private fun MedleyThread() {
    Row(Modifier.fillMaxWidth().height(30.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        // Under the covers' centre (row padding 12 + half a 52dp cover).
        Box(Modifier.padding(start = 37.dp).width(3.dp).height(26.dp).clip(CircleShape).background(BS.accent))
        Row(
            Modifier
                .clip(CircleShape)
                .background(BS.accent.copy(alpha = 0.12f))
                .border(1.dp, BS.accent.copy(alpha = 0.40f), CircleShape)
                .padding(horizontal = 9.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            LineIcon(LineIcons.link, 10.dp, BS.accent)
            Text("Medley", style = bsLabel(10, 0.08f), color = BS.accent)
        }
    }
}

@Composable
private fun ProposalDecisions(review: ProposalReviewState, reloading: Boolean, published: Boolean?, decide: (ProposalAction) -> Unit) {
    when (review.status) {
        ProposalStatus.Pending, ProposalStatus.ChangesRequested -> Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandButton(
                AdminProposalCopy.APPROVE,
                { decide(ProposalAction.Approve) },
                busy = review.deciding,
                enabled = !reloading && review.canDecide(ProposalAction.Approve),
            )
            if (review.proposal.songs.isEmpty()) {
                Text(AdminProposalCopy.NO_SONGS_NO_APPROVAL, style = bsBody(12), color = BS.inkDim)
            }
            AdminTextButton(
                AdminProposalCopy.REQUEST_CHANGES,
                { decide(ProposalAction.RequestChanges) },
                enabled = !reloading && review.canDecide(ProposalAction.RequestChanges),
                fill = true,
            )
        }
        ProposalStatus.Approved -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // A draft's setlist is on the service but nobody sees it yet: amber with a pencil, never «publicado».
            val draft = published == false
            val tone = if (draft) BS.warning else BS.positive
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LineIcon(if (draft) AdminIcons.pencil else AdminIcons.badgeCheck, 16.dp, tone, Modifier.padding(top = 2.dp))
                Text(ProposalDecisionOutcome.approvedText(published), style = bsBody(15, BodyWeight.Semibold), color = tone, modifier = Modifier.weight(1f))
            }
            AdminTextButton(
                AdminProposalCopy.REOPEN,
                { decide(ProposalAction.Reopen) },
                enabled = !reloading && review.canDecide(ProposalAction.Reopen),
            )
        }
        ProposalStatus.Draft -> Text(AdminProposalCopy.DRAFT_WAITING, style = bsBody(14), color = BS.inkDim)
        null -> Unit
    }
}

// MARK: The decision sheet

/**
 * «Aprobar» shows the songs it publishes and what happens; «Pedir cambios» needs a note; «Reabrir» takes an optional
 * one. Apart from the review so a test can draw it; the detail opens it in a bottom sheet.
 */
@Composable
fun DecisionSheetContent(
    action: ProposalAction,
    proposal: AdminProposal?,
    published: Boolean? = null,
    text: String,
    onText: (String) -> Unit,
    sending: Boolean,
    problem: String?,
    confirm: () -> Unit,
    cancel: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, bottom = 28.dp)
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            AdminTextButton(AdminProposalCopy.CANCEL, cancel, enabled = !sending, strong = false)
        }
        Text(AdminProposalCopy.sheetTitle(action, published), style = bsDisplay(22), color = BS.ink, modifier = Modifier.semantics { heading() })
        if (action == ProposalAction.Approve && proposal != null) {
            Column(Modifier.cardSurface().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                proposal.songs.forEachIndexed { index, song ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("${index + 1}", style = bsLabel(13, 0f), color = BS.inkDim, textAlign = TextAlign.End, modifier = Modifier.width(22.dp))
                        Text(
                            song.title,
                            style = bsBody(15, BodyWeight.Semibold),
                            color = BS.ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(AdminProposalCopy.sheetKey(song.playKey), style = bsLabel(14, 0f), color = BS.key)
                    }
                }
            }
            Text(AdminProposalCopy.approveExplainer(published), style = bsBody(14), color = BS.inkMuted)
        } else if (action != ProposalAction.Approve) {
            val shape = RoundedCornerShape(14.dp)
            val placeholder = AdminProposalCopy.notePlaceholder(action)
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
                    enabled = !sending,
                    textStyle = bsBody(16).copy(color = BS.ink),
                    cursorBrush = SolidColor(BS.accent),
                    minLines = 3,
                    maxLines = 8,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().semantics { contentDescription = placeholder },
                )
            }
            val fits = ProposalLimits.fits(text)
            Text(
                if (fits) AdminProposalCopy.NOTE_HINT else AdminProposalCopy.noteTooLong,
                style = bsBody(12),
                color = if (fits) BS.inkDim else BS.warning,
            )
        }
        problem?.let { AdminLine(it, LineIcons.warning, BS.warning, size = 14) }
        BrandButton(
            AdminProposalCopy.confirmLabel(action),
            confirm,
            busy = sending,
            enabled = AdminProposalCopy.canConfirm(action, text, sending),
        )
    }
}
