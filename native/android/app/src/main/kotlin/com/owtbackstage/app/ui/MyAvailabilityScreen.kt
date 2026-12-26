@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AvailabilityPhase
import com.owtbackstage.core.AvailabilitySummary
import com.owtbackstage.core.DayEnd
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.JSTrim
import com.owtbackstage.core.MyAvailabilityCopy
import com.owtbackstage.core.MyAvailabilityState
import com.owtbackstage.core.MyAvailabilityTapRule
import com.owtbackstage.core.MyAvailabilityUndo
import com.owtbackstage.core.SaveLine
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// «Mi disponibilidad» (ADR-0091 M-D1), as on the iPhone: the days the signed-in person cannot serve. Sliding only
// scrolls (Frank 2026-12-08: a drag that marked days marked them by accident). A tap on an unmarked day marks it and
// saves it by itself, with «Deshacer» for a few seconds; a tap on a marked one opens its sheet (the reason, «Quitar»).
// «Marcar fechas», «Repetir» and the sheets stay on the phone until «Guardar». The state lives in the
// app's MyAvailabilityStore, so the Calendario's row and the profile's say the same; every call to the store goes
// through the app's one worker (the store is not thread-safe, by design: one writer, no locks).

/** «Calendario» or «Lista». */
enum class AvailabilityLens { Calendar, List }

// MARK: The entry row (Calendario or Inicio, «Tu perfil»)

/** The row that opens the screen; never «Sin días marcados» on a guess (UX §2). */
@Composable
fun MyAvailabilityEntry(summary: AvailabilitySummary, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val (line, tone) = when (summary) {
        is AvailabilitySummary.Unsaved -> MyAvailabilityCopy.changes(summary.count) to BS.warning
        is AvailabilitySummary.Days ->
            if (summary.count > 0) MyAvailabilityCopy.days(summary.count) to BS.availabilityInkOnFill else "Sin días marcados" to BS.inkDim
        AvailabilitySummary.Unknown -> MyAvailabilityCopy.ENTRY_SUBTITLE to BS.inkDim
    }
    val shape = RoundedCornerShape(PanelRadius)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(BS.availability.copy(alpha = 0.05f))
            .border(1.dp, BS.availability.copy(alpha = 0.25f), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(BS.availability.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) { LineIcon(LineIcons.calendarMinus, 16.dp, BS.availability) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(MyAvailabilityCopy.TITLE, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(line, style = bsBody(13), color = tone)
        }
        LineIcon(LineIcons.chevronRight, 14.dp, BS.inkDim)
    }
}

// MARK: The screen

private sealed interface AvailabilitySheet {
    data class Days(val dates: List<String>) : AvailabilitySheet
    data object Range : AvailabilitySheet
    data object Repeat : AvailabilitySheet
    data object Legend : AvailabilitySheet
}

/** «49 días marcados · Deshacer», for six seconds: edits not saved yet. The taps, saved by themselves, are the store's. */
private data class UndoToast(val text: String, val undo: MyAvailabilityUndo, val id: Long = System.nanoTime())

private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
private val CLOCK = DateTimeFormatter.ofPattern("HH:mm")

/** How long «Deshacer» stays. */
private const val UNDO_MILLIS = 6_000L

@Composable
fun MyAvailabilityScreen(
    state: MyAvailabilityState,
    actions: AppActions,
    back: () -> Unit,
    /** Inicio's list, to know the days the person serves ([MyAvailabilityTapRule]). */
    services: List<AppService> = emptyList(),
    initialLens: AvailabilityLens? = null,
) {
    val store = actions.availability
    val large = LocalDensity.current.fontScale >= 1.5f
    var lens by rememberSaveable { mutableStateOf(initialLens ?: if (large) AvailabilityLens.List else AvailabilityLens.Calendar) }
    var sheet by remember { mutableStateOf<AvailabilitySheet?>(null) }
    var sheetLocked by remember { mutableStateOf(false) }
    var draftUndo by remember { mutableStateOf<UndoToast?>(null) }
    var plainToast by remember { mutableStateOf<String?>(null) }
    var leaving by remember { mutableStateOf(false) }
    var confirmDiscard by remember { mutableStateOf(false) }
    var marks by remember { mutableIntStateOf(0) }
    var asked by remember { mutableStateOf(false) }
    // «Guardar y salir»: the page behind says «Guardado», so its line is left for it.
    var savingToLeave by remember { mutableStateOf(false) }
    val justSaved = rememberJustLanded(state.savedCount)
    val haptics = LocalHapticFeedback.current

    LaunchedEffect(Unit) { actions.act { store.loadIfNeeded() } }
    LaunchedEffect(state.toast, savingToLeave) {
        val line = state.toast ?: return@LaunchedEffect
        if (savingToLeave) return@LaunchedEffect
        // «Guardado» is in the button that was pressed.
        if (line != MyAvailabilityCopy.SAVED) plainToast = line
        actions.act { store.consumeToast() }
    }
    // An undo of the draft offered before a save would restore nothing after it (review LOW 5).
    LaunchedEffect(state.saving, state.auto) { if (state.saving && !state.auto) draftUndo = null }
    LaunchedEffect(draftUndo?.id) {
        if (draftUndo == null) return@LaunchedEffect
        delay(UNDO_MILLIS)
        draftUndo = null
    }
    // From the answer, not from the tap: a slow save must not spend the time to take it back.
    LaunchedEffect(state.taps, state.tapsWait) {
        if (state.taps.isEmpty() || state.tapsWait) return@LaunchedEffect
        delay(UNDO_MILLIS)
        actions.act { store.dropTaps() }
    }
    DisposableEffect(Unit) { onDispose { actions.act { store.dropTaps() } } }
    LaunchedEffect(plainToast) {
        val line = plainToast ?: return@LaunchedEffect
        delay(if (line.length > 40) 4_000 else 2_500)
        plainToast = null
    }
    HapticOn(state.savedCount) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    HapticOn(state.tapsSaved) { haptics.performHapticFeedback(HapticFeedbackType.Confirm) }
    HapticOn(state.failedCount) { haptics.performHapticFeedback(HapticFeedbackType.Reject) }
    HapticOn(marks) { haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }

    fun leave() {
        if (state.pendingCount > 0) leaving = true else back()
    }
    BackHandler(enabled = state.pendingCount > 0) { leaving = true }

    val showUndo: (String, MyAvailabilityUndo) -> Unit = { text, undo ->
        if (undo.count > 0) {
            // One «Deshacer» at a time: this one takes the taps' place.
            actions.act { store.dropTaps() }
            draftUndo = UndoToast(text, undo)
        }
    }
    val markNow: (String) -> Unit = { date ->
        draftUndo = null
        actions.perform({ store.markNow(date) }) { marked -> if (marked) marks += 1 }
    }
    // One saved day comes off the server at once; several, or a day still waiting for «Guardar», only here.
    val remove: (List<String>) -> Unit = { dates ->
        val one = dates.singleOrNull()
        if (one != null && state.removesNow(one)) {
            draftUndo = null
            actions.perform({ store.removeNow(one) }) { removed -> if (removed) marks += 1 }
        } else {
            actions.perform({ store.unmark(dates) }) { undo ->
                marks += 1
                showUndo(if (undo.count == 1) "1 día quitado" else "${undo.count} días quitados", undo)
            }
        }
    }

    Column(Modifier.fillMaxSize().background(BS.base)) {
        AvailabilityTopBar(
            state = state,
            onBack = { leave() },
            onRange = { sheet = AvailabilitySheet.Range },
            onRepeat = { sheet = AvailabilitySheet.Repeat },
            onLegend = { sheet = AvailabilitySheet.Legend },
            onDiscard = { confirmDiscard = true },
            onReload = { actions.act { store.reread() } },
        )
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (state.phase) {
                AvailabilityPhase.Idle, AvailabilityPhase.Loading -> AvailabilitySkeleton()
                AvailabilityPhase.Failed -> AvailabilityFailed { actions.act { store.reread() } }
                AvailabilityPhase.Ready -> BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                    val wide = maxWidth >= 640.dp
                    Column(Modifier.widthIn(max = if (wide) 1000.dp else Dp.Unspecified).fillMaxSize()) {
                        AvailabilityHeader(
                            state = state,
                            lens = lens,
                            onLens = { lens = it },
                            onRange = { sheet = AvailabilitySheet.Range },
                            onRepeat = { sheet = AvailabilitySheet.Repeat },
                            onDismissMerge = { actions.act { store.dismissMerge() } },
                            onReread = { actions.act { store.reread() } },
                        )
                        when (lens) {
                            AvailabilityLens.Calendar -> AvailabilityCalendar(
                                state = state,
                                columns = if (wide) 2 else 1,
                                asks = { date -> MyAvailabilityTapRule.asks(date, state.services[date].orEmpty(), services) },
                                open = { sheet = AvailabilitySheet.Days(listOf(it)) },
                                mark = markNow,
                                unmark = { date -> remove(listOf(date)) },
                            )
                            AvailabilityLens.List -> AvailabilityList(
                                state = state,
                                open = { sheet = AvailabilitySheet.Days(it) },
                                remove = remove,
                                toCalendar = { lens = AvailabilityLens.Calendar },
                            )
                        }
                    }
                }
            }
        }
        // The save bar makes its own room for the phone's buttons; a line with no bar under it needs the same.
        val alone = !saveBarShows(state, justSaved) && (draftUndo != null || state.taps.isNotEmpty() || plainToast != null)
        Column(
            if (alone) Modifier.navigationBarsPadding().padding(bottom = 12.dp) else Modifier,
            verticalArrangement = Arrangement.spacedBy(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val draft = draftUndo
            if (draft != null) {
                ToastPill(draft.text, action = "Deshacer", onAction = {
                    draftUndo = null
                    actions.act { store.restore(draft.undo) }
                })
            } else if (state.taps.isNotEmpty()) {
                ToastPill(MyAvailabilityCopy.taps(state.taps, state.tapsWait), action = "Deshacer", onAction = { actions.act { store.undoTaps() } })
            }
            plainToast?.let { ToastPill(it) }
            SaveBar(
                state = state,
                busy = asked || state.saving && !state.auto,
                justSaved = justSaved,
                // It may first wait for a tapped day's save, so the button is busy from the press.
                save = {
                    asked = true
                    actions.perform({ store.save() }) { asked = false }
                },
                retry = {
                    asked = true
                    actions.perform({ store.retry() }) { asked = false }
                },
                dismissNotes = { actions.act { store.dismissNotes() } },
            )
        }
    }

    if (leaving) {
        val n = state.pendingCount
        ChoicesDialog(
            title = if (n == 1) "Tienes 1 cambio sin guardar" else "Tienes $n cambios sin guardar",
            choices = listOf(
                Choice("Guardar y salir") {
                    savingToLeave = true
                    actions.perform({ store.save(); store.state.value }) { after ->
                        // Leaves only after a good answer (UX §9); a refused or unsent save stays.
                        if (after.pendingCount == 0 && after.saveLine == null && !after.saving) back() else savingToLeave = false
                    }
                },
                Choice("Descartar cambios", destructive = true) {
                    actions.perform({ store.discard() }) { back() }
                },
                Choice("Seguir editando", cancel = true),
            ),
            onDismiss = { leaving = false },
        )
    }
    if (confirmDiscard) {
        ChoicesDialog(
            title = "¿Descartar los cambios sin guardar?",
            choices = listOf(
                Choice("Descartar cambios", destructive = true) { actions.act { store.discard() } },
                Choice("Seguir editando", cancel = true),
            ),
            onDismiss = { confirmDiscard = false },
        )
    }

    val open = sheet
    if (open != null) {
        val locked by rememberUpdatedState(sheetLocked)
        val sheetState = rememberModalBottomSheetState(
            skipPartiallyExpanded = open !is AvailabilitySheet.Legend,
            // A reason past the limit is not written; the sheet cannot be swiped away over it (review LOW 6).
            confirmValueChange = { it != SheetValue.Hidden || !locked },
        )
        val scope = rememberCoroutineScope()
        val close: () -> Unit = {
            scope.launch { sheetState.hide() }.invokeOnCompletion {
                sheetLocked = false
                sheet = null
            }
        }
        ModalBottomSheet(
            onDismissRequest = { if (!sheetLocked) sheet = null },
            sheetState = sheetState,
            containerColor = BS.base,
        ) {
            when (open) {
                is AvailabilitySheet.Days -> DaySheet(
                    state, actions, open.dates,
                    lock = { sheetLocked = it }, close = close, marked = { marks += 1 }, markNow = markNow, remove = remove,
                )
                AvailabilitySheet.Range -> RangeSheet(state, actions, lock = { sheetLocked = it }) { text, undo ->
                    close()
                    showUndo(text, undo)
                }
                AvailabilitySheet.Repeat -> RepeatSheet(state, actions, lock = { sheetLocked = it }) { text, undo ->
                    close()
                    showUndo(text, undo)
                }
                AvailabilitySheet.Legend -> Column(
                    Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 28.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Text("Qué significa cada marca", style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
                    AvailabilityLegend(showsJovenes = true)
                }
            }
        }
    }
}

/** Runs [effect] each time [count] moves past the value it had when the screen opened. */
@Composable
private fun HapticOn(count: Int, effect: () -> Unit) {
    val first = remember { count }
    LaunchedEffect(count) { if (count != first) effect() }
}

// MARK: Frame

@Composable
private fun AvailabilityTopBar(
    state: MyAvailabilityState,
    onBack: () -> Unit,
    onRange: () -> Unit,
    onRepeat: () -> Unit,
    onLegend: () -> Unit,
    onDiscard: () -> Unit,
    onReload: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val ready = state.phase == AvailabilityPhase.Ready
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconSpot(LineIcons.chevronLeft, "Atrás", BS.accent, onBack)
            Text(
                MyAvailabilityCopy.TITLE.uppercase(),
                style = bsDisplay(20),
                color = BS.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Box {
                IconSpot(LineIcons.more, "Más", BS.accent) { menu = true }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                    MenuItem("Marcar fechas", LineIcons.calendarPlus, ready) { menu = false; onRange() }
                    MenuItem("Repetir…", LineIcons.repeat, ready) { menu = false; onRepeat() }
                    MenuItem("Qué significa cada marca", LineIcons.help, true) { menu = false; onLegend() }
                    MenuItem("Descartar cambios", LineIcons.undo, state.pending.isNotEmpty(), BS.negative) { menu = false; onDiscard() }
                    MenuItem("Volver a cargar", LineIcons.refresh, !state.saving) { menu = false; onReload() }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    }
}

@Composable
private fun MenuItem(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, enabled: Boolean, tint: Color = BS.ink, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text, style = bsBody(16), color = tint.copy(alpha = if (enabled) 1f else 0.4f)) },
        leadingIcon = { LineIcon(icon, 18.dp, tint.copy(alpha = if (enabled) 1f else 0.4f)) },
        enabled = enabled,
        onClick = onClick,
    )
}

@Composable
private fun IconSpot(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 20.dp, tint) }
}

@Composable
private fun AvailabilitySkeleton() {
    Column(
        Modifier.fillMaxWidth().padding(20.dp).semantics(mergeDescendants = true) { contentDescription = "Cargando tu disponibilidad" },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        SkeletonBlock(220.dp, 22.dp)
        SkeletonBlock(160.dp, 16.dp)
        SkeletonBlock(null, 260.dp, 16.dp)
        SkeletonBlock(null, 260.dp, 16.dp)
    }
}

@Composable
private fun AvailabilityFailed(retry: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("SIN DATOS", style = bsDisplay(30), color = BS.negative)
        Text(MyAvailabilityCopy.READ_FAILED, style = bsBody(16), color = BS.inkMuted)
        BrandButton("Reintentar", retry)
    }
}

// MARK: Header (lede, segments, strips)

@Composable
private fun AvailabilityHeader(
    state: MyAvailabilityState,
    lens: AvailabilityLens,
    onLens: (AvailabilityLens) -> Unit,
    onRange: () -> Unit,
    onRepeat: () -> Unit,
    onDismissMerge: () -> Unit,
    onReread: () -> Unit,
) {
    val count = state.upcomingMarked.size
    val availability = BS.availabilityInk
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            buildAnnotatedString {
                if (count > 0) {
                    withStyle(SpanStyle(color = availability, fontWeight = FontWeight.Bold)) { append(MyAvailabilityCopy.days(count)) }
                } else {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("Sin días marcados") }
                }
                if (state.rehearsal) append(" · el viernes es ensayo")
            },
            style = bsBody(17),
            color = BS.inkMuted,
        )
        if (state.jovenesNotice) Text(MyAvailabilityCopy.JOVENES_NOTICE, style = bsBody(15), color = BS.inkDim)
        Segments(
            listOf(Segment(AvailabilityLens.Calendar, "Calendario"), Segment(AvailabilityLens.List, "Lista", count)),
            lens,
            onLens,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            QuietChip("Marcar fechas", onRange, icon = LineIcons.calendarPlus)
            QuietChip("Repetir…", onRepeat, icon = LineIcons.repeat)
        }
        if (lens == AvailabilityLens.Calendar) Text(MyAvailabilityCopy.HINT, style = bsBody(14), color = BS.inkDim)
        state.mergeNotice?.let { NoticeStrip(it, BS.accent, "Entendido", onDismissMerge) }
        if (state.stale) NoticeStrip(MyAvailabilityCopy.staleLine(readTime(state.readAt)), BS.warning, "Reintentar", onReread)
    }
}

private fun readTime(readAt: Long?): String =
    readAt?.let { Instant.ofEpochMilli(it).atZone(CDMX).format(CLOCK) } ?: "--:--"

// MARK: «Calendario»

private val WEEK_LETTERS = listOf("L", "M", "M", "J", "V", "S", "D")

private fun monthShort(month: String): String {
    val m = month.takeLast(2).toIntOrNull()?.takeIf { it in 1..12 } ?: return month
    return DayMath.monthNames[m - 1].take(3).uppercase()
}

private fun monthName(month: String): String {
    val m = month.takeLast(2).toIntOrNull()?.takeIf { it in 1..12 } ?: return month
    return DayMath.monthNames[m - 1]
}

@Composable
private fun AvailabilityCalendar(
    state: MyAvailabilityState,
    columns: Int,
    asks: (String) -> Boolean,
    open: (String) -> Unit,
    mark: (String) -> Unit,
    unmark: (String) -> Unit,
) {
    val months = remember(state.today) { DayMath.months(state.today) }
    val rows = remember(months, columns) { months.chunked(columns) }
    val list = rememberLazyListState()
    val strip = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val visibleRow = list.firstVisibleItemIndex.coerceAtMost(rows.lastIndex.coerceAtLeast(0))
    val visible = rows.getOrNull(visibleRow)?.firstOrNull() ?: months.firstOrNull()
    // The chip of the month on screen stays in view as the calendar scrolls.
    LaunchedEffect(visible) {
        val i = months.indexOf(visible)
        if (i >= 0) strip.animateScrollToItem(maxOf(0, i - 2))
    }
    val showsJovenes = state.services.values.any { "jovenes" in it }

    Column(Modifier.fillMaxSize()) {
        LazyRow(state = strip, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(horizontal = 16.dp)) {
            itemsIndexed(months) { index, month ->
                val rowOf = index / columns
                val on = rows.getOrNull(visibleRow)?.contains(month) == true
                val hasDays = state.upcomingMarked.any { it.startsWith(month) }
                val ink = BS.ink
                Column(
                    Modifier
                        .defaultMinSize(minHeight = 40.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(role = Role.Button) { scope.launch { list.animateScrollToItem(rowOf) } }
                        .drawBehind {
                            if (on) drawRect(ink, topLeft = Offset(0f, size.height - 1.5.dp.toPx()), size = Size(size.width, 1.5.dp.toPx()))
                        }
                        .semantics {
                            contentDescription = monthName(month)
                            selected = on
                        }
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Text(monthShort(month), style = bsLabel(12), color = if (on) BS.ink else BS.inkDim)
                    Box(Modifier.size(4.dp).clip(CircleShape).background(if (hasDays) BS.availability else Color.Transparent))
                }
            }
        }
        if (columns == 1) WeekdayRow(Modifier.padding(horizontal = 8.dp, vertical = 6.dp))
        LazyColumn(state = list, modifier = Modifier.weight(1f).fillMaxWidth(), contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 8.dp, end = 8.dp, bottom = 24.dp)) {
            itemsIndexed(rows) { _, row ->
                Row(Modifier.fillMaxWidth().padding(bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    row.forEach { month ->
                        Column(Modifier.weight(1f)) {
                            if (columns > 1) WeekdayRow(Modifier.padding(vertical = 6.dp))
                            MonthBlock(month, months.firstOrNull()?.take(4).orEmpty(), state, asks, open, mark, unmark)
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            item { Box(Modifier.padding(top = 8.dp)) { AvailabilityLegend(showsJovenes) } }
        }
    }
}

@Composable
private fun WeekdayRow(modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().clearAndSetSemantics { }) {
        WEEK_LETTERS.forEach { Text(it, style = bsLabel(12), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.weight(1f)) }
    }
}

@Composable
private fun MonthBlock(
    month: String,
    firstYear: String,
    state: MyAvailabilityState,
    asks: (String) -> Boolean,
    open: (String) -> Unit,
    mark: (String) -> Unit,
    unmark: (String) -> Unit,
) {
    val first = "$month-01"
    val days = remember(month) {
        buildList {
            var day = first
            while (day.startsWith(month) && size < 31) {
                add(day)
                day = DayMath.add(day, 1)
            }
        }
    }
    val cells: List<String?> = List(DayMath.weekday(first)) { null } + days
    val weeks = (cells + List((7 - cells.size % 7) % 7) { null }).chunked(7)
    val count = days.count { state.isMarked(it) }
    val year = month.take(4)
    // The year from the first January on («ENERO 2027»).
    val title = monthName(month).uppercase() + if (year > firstYear) " $year" else ""
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = bsDisplay(22), color = BS.sheetTitle, modifier = Modifier.weight(1f).semantics { heading() })
            if (count > 0) Text(if (count == 1) "1 día" else "$count días", style = bsBody(14, BodyWeight.Semibold), color = BS.availabilityInk)
        }
        Column {
            weeks.forEach { week ->
                Row {
                    week.forEach { iso ->
                        Box(Modifier.weight(1f)) {
                            if (iso != null) DayCell(iso, state, asks(iso), open, mark, unmark) else Spacer(Modifier.height(52.dp))
                        }
                    }
                }
            }
        }
    }
}

/** One day. [asks]: marking it goes through its sheet, because the person serves that day. */
@Composable
private fun DayCell(iso: String, state: MyAvailabilityState, asks: Boolean, open: (String) -> Unit, mark: (String) -> Unit, unmark: (String) -> Unit) {
    val today = state.today
    val past = iso < today
    val isToday = iso == today
    val editable = state.canEdit(iso)
    val shown = state.shown(iso)
    val marked = shown != null
    val unsaved = state.isUnsaved(iso)
    val unsavedMark = unsaved && marked
    val unsavedRemoval = unsaved && !marked && state.pending[iso] == DayEnd.Cleared
    val tones = state.services[iso].orEmpty()
    val pulse = iso in state.mergePulse
    val tappable = editable || (past && marked)

    val spoken = buildList {
        add(DayMath.dayLabel(iso).lowercase())
        add(if (marked) "no disponible" else "disponible")
        if (tones.any { it != "jovenes" }) add("hay servicio")
        if ("jovenes" in tones) add("hay reunión de Jóvenes")
        if (!shown.isNullOrEmpty()) add("con nota")
        if (unsaved) add("sin guardar")
        if (isToday) add("hoy")
        if (past) add("ya pasó")
    }.joinToString(", ")

    val availability = BS.availability
    val dim = BS.inkDim
    val accent = BS.accent
    Column(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 52.dp)
            .clickable(
                enabled = tappable,
                role = Role.Button,
                onClickLabel = if (marked || asks) "Ver el día" else "Marcar como no disponible",
            ) { if (marked || asks) open(iso) else mark(iso) }
            .semantics(mergeDescendants = true) {
                contentDescription = spoken
                if (editable) {
                    customActions = buildList {
                        if (!marked) {
                            add(CustomAccessibilityAction("Marcar como no disponible") { if (asks) open(iso) else mark(iso); true })
                        } else {
                            add(CustomAccessibilityAction("Quitar esta fecha") { unmark(iso); true })
                            add(CustomAccessibilityAction("Escribir la razón") { open(iso); true })
                        }
                        add(CustomAccessibilityAction("Marcar varios días") { open(iso); true })
                    }
                }
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Box(Modifier.size(38.dp), contentAlignment = Alignment.Center) {
            Box(
                Modifier
                    .size(38.dp)
                    .drawBehind {
                        val r = size.minDimension / 2
                        if (marked) drawCircle(availability.copy(alpha = if (past) 0.08f else 0.18f), r)
                        val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.5.dp.toPx()))
                        val thin = 1.2.dp.toPx()
                        when {
                            unsavedMark -> drawCircle(availability, r - thin / 2, style = Stroke(thin, pathEffect = dash))
                            unsavedRemoval -> drawCircle(dim, r - thin / 2, style = Stroke(thin, pathEffect = dash))
                            marked -> drawCircle(availability.copy(alpha = if (past) 0.25f else 0.6f), r - 0.5.dp.toPx(), style = Stroke(1.dp.toPx()))
                        }
                        if (isToday) drawCircle(accent, r - 0.75.dp.toPx(), style = Stroke(1.5.dp.toPx()))
                        if (pulse) drawCircle(accent.copy(alpha = 0.5f), r + 3.dp.toPx(), style = Stroke(2.dp.toPx()))
                    },
            )
            Text(
                "${DayMath.parts(iso)?.d ?: 0}",
                style = bsBody(16, if (isToday) BodyWeight.Semibold else BodyWeight.Regular),
                color = when {
                    past -> BS.inkDim.copy(alpha = 0.45f)
                    marked -> BS.availabilityInkOnFill
                    else -> BS.ink
                },
            )
            if (marked && !shown.isNullOrEmpty()) {
                Box(Modifier.align(Alignment.TopEnd).offset(x = 1.dp, y = (-1).dp).size(6.dp).clip(CircleShape).background(BS.availability))
            }
        }
        Row(Modifier.height(5.dp).alpha(if (past) 0.45f else 1f), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            tones.take(3).forEach { Box(Modifier.size(5.dp).clip(CircleShape).background(serviceTone(it))) }
        }
    }
}

/** The service tones from the read (`sun`, `sat`, `special`, `jovenes`). */
@Composable
private fun serviceTone(tone: String): Color = when (tone) {
    "sun" -> BS.accent
    "sat" -> BS.warning
    "special" -> BS.info
    else -> BS.inkMuted
}

private fun toneWord(tone: String): String = when (tone) {
    "sun" -> "domingo"
    "sat" -> "sábado"
    "special" -> "especial"
    else -> "Jóvenes"
}

// MARK: Legend

@Composable
fun AvailabilityLegend(showsJovenes: Boolean) {
    val availability = BS.availability
    val accent = BS.accent
    Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LegendRow("No puedo") {
            drawCircle(availability.copy(alpha = 0.18f))
            drawCircle(availability.copy(alpha = 0.6f), size.minDimension / 2 - 0.5.dp.toPx(), style = Stroke(1.dp.toPx()))
        }
        LegendRow("Con razón") {
            drawCircle(availability.copy(alpha = 0.18f))
            drawCircle(availability.copy(alpha = 0.6f), size.minDimension / 2 - 0.5.dp.toPx(), style = Stroke(1.dp.toPx()))
            drawCircle(availability, 3.dp.toPx(), Offset(size.width - 3.dp.toPx(), 3.dp.toPx()))
        }
        LegendRow("Sin guardar") {
            val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.5.dp.toPx()))
            drawCircle(availability, size.minDimension / 2 - 0.6.dp.toPx(), style = Stroke(1.2.dp.toPx(), pathEffect = dash))
        }
        LegendRow("Hoy") { drawCircle(accent, size.minDimension / 2 - 0.75.dp.toPx(), style = Stroke(1.5.dp.toPx())) }
        LegendDot("Domingo", BS.accent)
        LegendDot("Sábado", BS.warning)
        LegendDot("Especial", BS.info)
        if (showsJovenes) LegendDot("Jóvenes", BS.inkMuted)
    }
}

@Composable
private fun LegendRow(label: String, mark: androidx.compose.ui.graphics.drawscope.DrawScope.() -> Unit) {
    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(22.dp).drawBehind(mark))
        Text(label, style = bsBody(15), color = BS.inkMuted)
    }
}

@Composable
private fun LegendDot(label: String, color: Color) {
    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) { Box(Modifier.size(6.dp).clip(CircleShape).background(color)) }
        Text(label, style = bsBody(15), color = BS.inkMuted)
    }
}

// MARK: The save bar (UX §9)

private fun saveBarShows(state: MyAvailabilityState, justSaved: Boolean): Boolean =
    state.saving && !state.auto || justSaved || state.saveLine != null || state.pendingCount > 0 || waitsForConfirmation(state) || state.notes.isNotEmpty()

/** Something is left to save, and an unconfirmed save holds it. */
private fun waitsForConfirmation(state: MyAvailabilityState): Boolean =
    state.locked && !state.saving && (state.pendingCount > 0 || state.quick.isNotEmpty())

/** [busy]: a save its button asked for is on its way. [justSaved]: it landed, and the button says so for a moment. */
@Composable
private fun SaveBar(state: MyAvailabilityState, busy: Boolean, justSaved: Boolean, save: () -> Unit, retry: () -> Unit, dismissNotes: () -> Unit) {
    if (!saveBarShows(state, justSaved)) return
    Column(
        Modifier
            .fillMaxWidth()
            .background(BS.base.copy(alpha = 0.97f))
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (state.notes.isNotEmpty()) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    state.notes.forEach { Text(it, style = bsBody(13), color = BS.inkMuted) }
                }
                TextAction("Entendido", dismissNotes)
            }
        }
        val line = state.saveLine
        when {
            busy || justSaved -> SaveRow(
                if (busy) "Guardando…" else if (state.pendingCount > 0) MyAvailabilityCopy.changes(state.pendingCount) else "",
                {},
                busy = busy,
                done = if (busy) null else MyAvailabilityCopy.SAVED,
            )
            line != null -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    when (line) {
                        SaveLine.NotSaved -> MyAvailabilityCopy.NOT_SAVED
                        SaveLine.Unconfirmed -> MyAvailabilityCopy.UNCONFIRMED
                        SaveLine.Invalid -> MyAvailabilityCopy.INVALID
                    },
                    style = bsBody(15, BodyWeight.Semibold),
                    color = BS.negative,
                    modifier = Modifier.weight(1f).announced(),
                )
                if (line != SaveLine.Invalid) BrandButton("Reintentar", retry, wide = false)
            }
            waitsForConfirmation(state) -> BusyLine(MyAvailabilityCopy.CONFIRMING)
            state.pendingCount > 0 -> SaveRow(MyAvailabilityCopy.changes(state.pendingCount), save, enabled = state.canSave)
        }
    }
}

/** The bar's words and «Guardar», which stays where it is from the press to «Guardado». */
@Composable
private fun SaveRow(text: String, save: () -> Unit, enabled: Boolean = true, busy: Boolean = false, done: String? = null) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(text, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
        BrandButton("Guardar", save, wide = false, busy = busy, enabled = enabled, done = done)
    }
}

@Composable
private fun BusyLine(text: String) {
    Row(Modifier.defaultMinSize(minHeight = 50.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CircularProgressIndicator(Modifier.size(20.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        Text(text, style = bsBody(16), color = BS.inkMuted)
    }
}

// MARK: S1 — a day, or several

@Composable
private fun DaySheet(
    state: MyAvailabilityState,
    actions: AppActions,
    initial: List<String>,
    lock: (Boolean) -> Unit,
    close: () -> Unit,
    marked: () -> Unit,
    markNow: (String) -> Unit,
    remove: (List<String>) -> Unit,
) {
    val store = actions.availability
    var dates by remember { mutableStateOf(initial) }
    val firstReasons = remember { initial.mapNotNull { state.shown(it) }.toSet() }
    var reason by remember { mutableStateOf(if (firstReasons.size == 1) firstReasons.first() else "") }
    var mixed by remember { mutableStateOf(firstReasons.size > 1) }
    var extending by remember { mutableStateOf(false) }
    var through by remember { mutableStateOf(initial.lastOrNull() ?: state.today) }
    var undo by remember { mutableStateOf<MyAvailabilityUndo?>(null) }

    val single = dates.size == 1
    val allMarked = dates.all { state.isMarked(it) }
    val readOnly = single && !state.canEdit(dates[0])
    val tooLong = JSTrim.length(reason) > DayMath.MAX_NOTE
    LaunchedEffect(tooLong) { lock(tooLong) }

    val first = dates.firstOrNull().orEmpty()
    val last = dates.lastOrNull() ?: first
    val title = if (single) DayMath.dayLabel(first) else DayMath.rangeLabel(first, last)
    val fact = run {
        val tones = dates.map { state.services[it].orEmpty() }
        if (single) {
            val service = tones[0].any { it != "jovenes" }
            val jovenes = "jovenes" in tones[0]
            when {
                service && jovenes -> "Hay servicio y reunión de Jóvenes."
                service -> "Hay servicio."
                jovenes -> "Hay reunión de Jóvenes."
                else -> null
            }
        } else {
            val n = tones.count { t -> t.any { it != "jovenes" } }
            when (n) {
                0 -> null
                1 -> "1 de estos días tiene servicio."
                else -> "$n de estos días tienen servicio."
            }
        }
    }

    SheetColumn {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                (if (allMarked) "No puedo" else "Disponible").uppercase(),
                style = bsLabel(12, 0.22f),
                color = if (allMarked) BS.availabilityInk else BS.sheetTitle,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.Bottom) {
                Text(title, style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
                if (!single) Text("${dates.size} días", style = bsBody(15, BodyWeight.Semibold), color = BS.availabilityInk, modifier = Modifier.padding(top = 6.dp))
            }
        }
        fact?.let { Text(it, style = bsBody(15), color = BS.inkMuted) }
        when {
            readOnly -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Este día ya pasó; no se puede cambiar.", style = bsBody(15), color = BS.inkDim)
                val r = state.shown(first)
                if (!r.isNullOrEmpty()) Text("«$r»", style = bsBody(16), color = BS.inkMuted)
            }
            !allMarked -> Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                BrandButton(if (single) "No puedo este día" else "No puedo estos ${dates.size} días", {
                    val chosen = dates
                    if (single) {
                        // Saved on the press, as a tap on the calendar does, with its «Deshacer» there.
                        markNow(first)
                        close()
                    } else {
                        actions.perform({ store.mark(chosen) }) { result ->
                            marked()
                            if (result.count > 0) undo = result
                            val now = store.state.value
                            val reasons = chosen.mapNotNull { now.shown(it) }.toSet()
                            if (reasons.size == 1 && reasons.first() != reason) reason = reasons.first()
                            mixed = reasons.size > 1
                        }
                    }
                })
                if (single || extending) {
                    TextAction("Varios días seguidos", { extending = !extending }, icon = LineIcons.calendarRange)
                }
                if (extending) {
                    val until = state.until.ifEmpty { first }
                    DateField("Hasta el", through, first, maxOf(first, until)) { picked ->
                        through = picked
                        val run = DayMath.run(first, maxOf(first, picked)).filter { state.canEdit(it) }
                        if (run.isNotEmpty()) dates = run
                    }
                }
            }
            else -> Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("RAZÓN", style = bsLabel(12, 0.22f), color = BS.sheetTitle)
                    NoteField(
                        value = reason,
                        onChange = { text ->
                            if (text != reason) {
                                reason = text
                                mixed = false
                                // Only what the person typed is written, and only while it fits (the server's limit).
                                if (JSTrim.length(text) <= DayMath.MAX_NOTE) {
                                    val chosen = dates
                                    actions.act { store.setReason(chosen, text) }
                                }
                            }
                        },
                        placeholder = if (mixed) "Varias razones; escribe para reemplazarlas" else "Razón (opcional)…",
                        tooLong = tooLong,
                    )
                }
                DangerButton(if (single) "Quitar esta fecha" else "Quitar estas fechas", {
                    remove(dates)
                    close()
                })
                val done = undo
                if (done != null && done.count > 0) {
                    TextAction("Deshacer lo marcado", {
                        actions.perform({ store.restore(done) }) { close() }
                    }, Modifier.fillMaxWidth())
                }
                BrandButton("Listo", close, enabled = !tooLong)
            }
        }
    }
}

@Composable
private fun SheetColumn(content: @Composable () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(start = 20.dp, end = 20.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) { content() }
}

@Composable
private fun ReasonSection(reason: String, onChange: (String) -> Unit) {
    val tooLong = JSTrim.length(reason) > DayMath.MAX_NOTE
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("RAZÓN", style = bsLabel(12, 0.22f), color = BS.sheetTitle)
        NoteField(reason, onChange, "Razón (opcional)…", tooLong)
    }
}

private fun daysWord(n: Int) = if (n == 1) "día" else "días"
private fun alreadyLine(n: Int) = if (n == 1) "1 ya estaba marcado." else "$n ya estaban marcados."

// MARK: «Marcar fechas»: one date, or a range from a start date to an end date (Frank 2026-12-08)

@Composable
private fun RangeSheet(state: MyAvailabilityState, actions: AppActions, lock: (Boolean) -> Unit, done: (String, MyAvailabilityUndo) -> Unit) {
    val store = actions.availability
    var isRange by remember { mutableStateOf(false) }
    var from by remember { mutableStateOf(state.today) }
    var through by remember { mutableStateOf(state.today) }
    var reason by remember { mutableStateOf("") }
    val lastDay = state.until.ifEmpty { DayMath.add(state.today, 365) }.let { maxOf(it, state.today) }
    val a = from
    val b = if (isRange) through else from
    val run = DayMath.run(minOf(a, b), maxOf(a, b)).filter { state.canEdit(it) }
    val already = run.count { state.isMarked(it) }
    val adds = run.size - already
    val tooLong = JSTrim.length(reason) > DayMath.MAX_NOTE
    LaunchedEffect(tooLong) { lock(tooLong) }

    SheetColumn {
        Text("Marcar fechas", style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
        Text("Elige un día, o un rango del día en que empieza al día en que termina (por ejemplo, un viaje).", style = bsBody(15), color = BS.inkMuted)
        Segments(listOf(Segment(false, "Un día"), Segment(true, "Rango de fechas")), isRange, { isRange = it })
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            DateField(if (isRange) "Desde el" else "Fecha", from, state.today, lastDay) { picked ->
                from = picked
                if (through < picked) through = picked
            }
            if (isRange) DateField("Hasta el", through, maxOf(from, state.today).coerceAtMost(lastDay), lastDay) { through = it }
        }
        ReasonSection(reason) { reason = it }
        val firstDay = run.firstOrNull()
        val lastRun = run.lastOrNull()
        if (firstDay != null && lastRun != null) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(if (run.size == 1) DayMath.dayLabel(firstDay) else DayMath.rangeLabel(firstDay, lastRun), style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                if (already > 0) Text(alreadyLine(already), style = bsBody(14), color = BS.inkMuted)
            }
        }
        BrandButton(
            if (adds > 0) "Marcar $adds ${daysWord(adds)}" else "Ya están todos marcados",
            {
                val chosen = run
                val text = reason
                actions.perform({ store.markSeries(chosen, text) }) { undo ->
                    done(if (undo.count == 1) "1 día marcado" else "${undo.count} días marcados", undo)
                }
            },
            enabled = adds > 0 && !tooLong,
        )
        Text("Nada se guarda hasta «Guardar».", style = bsBody(13), color = BS.inkDim)
    }
}

// MARK: S2 — «Repetir»

private val PLURAL_DAYS = listOf("lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos")

@Composable
private fun RepeatSheet(state: MyAvailabilityState, actions: AppActions, lock: (Boolean) -> Unit, done: (String, MyAvailabilityUndo) -> Unit) {
    val store = actions.availability
    var weekday by remember { mutableIntStateOf(6) }
    var every by remember { mutableIntStateOf(1) }
    var startIndex by remember { mutableIntStateOf(0) }
    var reason by remember { mutableStateOf("") }
    val firsts = DayMath.firstDates(weekday, every, state.today)
    val until = state.until.ifEmpty { DayMath.add(state.today, 365) }
    val series = firsts.getOrNull(startIndex.coerceAtMost(maxOf(0, firsts.size - 1)))
        ?.let { start -> DayMath.series(start, every, until).filter { state.canEdit(it) } }
        .orEmpty()
    val already = series.count { state.isMarked(it) }
    val adds = series.size - already
    val tooLong = JSTrim.length(reason) > DayMath.MAX_NOTE
    LaunchedEffect(tooLong) { lock(tooLong) }

    SheetColumn {
        Text("Repetir", style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
        Text("Marca un día de la semana como no disponible durante los próximos 12 meses.", style = bsBody(15), color = BS.inkMuted)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle("Día")
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                WEEK_LETTERS.forEachIndexed { i, letter ->
                    PickPill(letter, weekday == i, DayMath.weekdayNames[i], Modifier.weight(1f)) {
                        weekday = i
                        startIndex = 0
                    }
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle("Cada")
            Segments(listOf(Segment(1, "Semana"), Segment(2, "2 semanas"), Segment(4, "4 semanas")), every, {
                every = it
                startIndex = 0
            })
        }
        if (every > 1) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SheetTitle("A partir del")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    firsts.forEachIndexed { i, date ->
                        PickPill(DayMath.chipLabel(date), startIndex == i, DayMath.dayLabel(date)) { startIndex = i }
                    }
                }
            }
        }
        ReasonSection(reason) { reason = it }
        SeriesPreview(series, weekday, already)
        BrandButton(
            if (adds > 0) "Marcar $adds ${daysWord(adds)}" else "Ya están todos marcados",
            {
                val chosen = series
                val text = reason
                actions.perform({ store.markSeries(chosen, text) }) { undo ->
                    done(if (undo.count == 1) "1 día marcado" else "${undo.count} días marcados", undo)
                }
            },
            enabled = adds > 0 && !tooLong,
        )
        DangerButton("Quitar serie", {
            val chosen = series
            actions.perform({ store.unmark(chosen) }) { undo ->
                done(if (undo.count == 1) "1 día quitado" else "${undo.count} días quitados", undo)
            }
        }, enabled = already > 0)
        Text("Puedes ajustar días sueltos después. Nada se guarda hasta «Guardar».", style = bsBody(13), color = BS.inkDim)
    }
}

@Composable
private fun PickPill(text: String, on: Boolean, spoken: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(15, BodyWeight.Semibold),
        color = if (on) BS.base else BS.inkMuted,
        textAlign = TextAlign.Center,
        modifier = modifier
            .defaultMinSize(minHeight = 40.dp)
            .clip(CircleShape)
            .background(if (on) BS.accent else BS.ink.copy(alpha = 0.06f))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = spoken
                selected = on
            }
            .padding(horizontal = 12.dp, vertical = 10.dp),
    )
}

@Composable
private fun SeriesPreview(series: List<String>, weekday: Int, already: Int) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().border(1.dp, BS.ink.copy(alpha = 0.10f), shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val first = series.firstOrNull()
        val last = series.lastOrNull()
        if (first != null && last != null) {
            Text(
                buildAnnotatedString {
                    append("Marca ")
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("${series.size} ${PLURAL_DAYS[weekday]}") }
                    append(", del ${DayMath.shortLabel(first, withYear = true)} al ${DayMath.shortLabel(last, withYear = true)}.")
                },
                style = bsBody(15),
                color = BS.ink,
            )
            if (already > 0) {
                Text(alreadyLine(already), style = bsBody(14), color = BS.inkMuted)
                Text(
                    buildAnnotatedString {
                        append("Quitar serie quitaría ")
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("$already") }
                        append(if (already == 1) " que hoy está marcado." else " que hoy están marcados.")
                    },
                    style = bsBody(14),
                    color = BS.inkMuted,
                )
            }
        } else {
            Text("No hay días de este tipo en los próximos 12 meses.", style = bsBody(15), color = BS.inkMuted)
        }
    }
}

// MARK: M2 — «Lista»

/** Consecutive marked days with the same reason: one row. */
data class AvailabilityRun(val dates: List<String>, val reason: String) {
    companion object {
        fun runs(days: List<String>, reason: (String) -> String): List<AvailabilityRun> {
            val out = mutableListOf<AvailabilityRun>()
            for (day in days.sorted()) {
                val r = reason(day)
                val last = out.lastOrNull()
                if (last != null && DayMath.add(last.dates.last(), 1) == day && last.reason == r) {
                    out[out.lastIndex] = AvailabilityRun(last.dates + day, r)
                } else {
                    out.add(AvailabilityRun(listOf(day), r))
                }
            }
            return out
        }
    }
}

@Composable
private fun AvailabilityList(state: MyAvailabilityState, open: (List<String>) -> Unit, remove: (List<String>) -> Unit, toCalendar: () -> Unit) {
    if (state.upcomingMarked.isEmpty()) {
        Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("No tienes días marcados.", style = bsBody(16), color = BS.inkMuted)
            BrandButton("Ir al calendario", toCalendar)
        }
        return
    }
    val runs = AvailabilityRun.runs(state.upcomingMarked) { state.shown(it).orEmpty() }
    val groups = runs.groupBy { it.dates.first().take(7) }.toList()
    val today = state.today
    val pastThisMonth = state.markedDays.filter { it < today && it.startsWith(today.take(7)) }
    var showPast by rememberSaveable { mutableStateOf(false) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
        groups.forEach { (month, monthRuns) ->
            item(key = "m$month") { SheetTitle(monthName(month), Modifier.padding(top = 18.dp, bottom = 6.dp), hairline = true) }
            monthRuns.forEach { run ->
                item(key = "r${run.dates.first()}") {
                    Box(Modifier.widthIn(max = 760.dp)) { RunRow(run, state, { open(run.dates) }, { remove(run.dates) }) }
                }
            }
        }
        if (pastThisMonth.isNotEmpty()) {
            item(key = "past") {
                Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextAction("Días anteriores", { showPast = !showPast }, icon = if (showPast) LineIcons.chevronUp else LineIcons.chevronDown, color = BS.inkMuted)
                    if (showPast) {
                        pastThisMonth.forEach { day ->
                            Column(Modifier.padding(start = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(DayMath.dayLabel(day), style = bsBody(15), color = BS.inkDim)
                                val r = state.shown(day).orEmpty()
                                Text(r.ifEmpty { "Sin razón" }, style = bsBody(13), color = BS.inkDim)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RunRow(run: AvailabilityRun, state: MyAvailabilityState, open: () -> Unit, remove: () -> Unit) {
    val first = run.dates.first()
    val last = run.dates.last()
    val tones = run.dates.flatMap { state.services[it].orEmpty() }.toSortedSet().toList()
    val unsaved = run.dates.any { state.isUnsaved(it) }
    val label = if (run.dates.size == 1) DayMath.dayLabel(first) else "${DayMath.rangeLabel(first, last)} · ${run.dates.size} días"
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 56.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = open)
            .semantics(mergeDescendants = true) {
                customActions = listOf(CustomAccessibilityAction("Quitar") { remove(); true })
            }
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(BS.availability.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) { Text("${DayMath.parts(first)?.d ?: 0}", style = bsDisplay(22), color = BS.availabilityInkOnFill) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                if (unsaved) {
                    Text(
                        "sin guardar",
                        style = bsBody(11, BodyWeight.Semibold),
                        color = BS.warning,
                        modifier = Modifier
                            .border(1.dp, BS.warning.copy(alpha = 0.5f), CircleShape)
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            if (tones.isNotEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    tones.forEach { Box(Modifier.size(5.dp).clip(CircleShape).background(serviceTone(it))) }
                    Text(tones.joinToString(", ") { toneWord(it) }, style = bsBody(13), color = BS.inkDim)
                }
            }
            Text(
                if (run.reason.isEmpty()) "Sin razón" else "«${run.reason}»",
                style = bsBody(14),
                color = if (run.reason.isEmpty()) BS.inkDim else BS.inkMuted,
            )
        }
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = remove)
                .semantics { contentDescription = "Quitar" },
            contentAlignment = Alignment.Center,
        ) { LineIcon(LineIcons.trash, 17.dp, BS.inkDim) }
    }
}
