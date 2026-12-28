package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.DayMath
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * The app's one bottom sheet, a step above the page it covers ([BackstageColors.sheet]). Inside it `BS.base` is the sheet's
 * own colour, so what is painted «as the page» (a bar that stays at the bottom, the leaf of a date) is painted as the sheet.
 * Its drag, its size on a tablet and how it follows the finger going back are Material's. [container]: for a question that
 * has to be answered, the card's colour.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrandSheet(
    onDismissRequest: () -> Unit,
    sheetState: SheetState = rememberModalBottomSheetState(),
    container: Color = BS.sheet,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = BS.copy(base = container)
    ModalBottomSheet(onDismissRequest = onDismissRequest, sheetState = sheetState, containerColor = container, contentColor = BS.ink) {
        CompositionLocalProvider(LocalBackstageColors provides colors) { content() }
    }
}

/** One choice of [Segments]: its value, its words and an optional count. */
data class Segment<T>(val value: T, val label: String, val count: Int? = null)

/** The brand's one segmented control (the iPhone's `BrandSegments`): capsules in a row that scrolls when it must, the chosen one in the cyan. */
@Composable
fun <T> Segments(segments: List<Segment<T>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        segments.forEach { segment ->
            val on = segment.value == selected
            val count = segment.count?.takeIf { it > 0 }
            SegmentSpot(on, { onSelect(segment.value) }, enabled, spoken = if (count != null) "${segment.label}, $count" else segment.label) {
                Row(
                    Modifier.defaultMinSize(minHeight = 36.dp).chosen(on).padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val ink = chosenInk(on)
                    Text(segment.label, style = bsBody(14, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = ink)
                    if (count != null) {
                        Text(
                            "$count",
                            style = bsBody(12, BodyWeight.Semibold),
                            color = ink,
                            textAlign = TextAlign.Center,
                            modifier = Modifier
                                .defaultMinSize(minWidth = 20.dp, minHeight = 20.dp)
                                .clip(CircleShape)
                                .background(settling(if (on) BS.onBrand.copy(alpha = 0.14f) else BS.accent.copy(alpha = 0.14f)))
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

/** What every segment is to the finger, however it is drawn: 44 dp high around its [pill], and the tick of a value picked. */
@Composable
internal fun SegmentSpot(on: Boolean, onClick: () -> Unit, enabled: Boolean = true, spoken: String? = null, pill: @Composable () -> Unit) {
    Box(
        Modifier
            .defaultMinSize(minHeight = 44.dp)
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Tab, onClick = felt(Haptic.Pick, onClick))
            .semantics {
                selected = on
                if (spoken != null) contentDescription = spoken
            },
        contentAlignment = Alignment.Center,
    ) { pill() }
}

/**
 * A quiet outlined pill button (the iPhone's `JovenesQuietStyle`): ink words on a faint ink wash with a hairline edge
 * («Mi disponibilidad», «Planear Kids», «Hoy», «Abrir el servicio»). 48 dp to the finger, Android's least; the pill drawn
 * inside it is 44, as iOS's. A [trailingIcon] follows the words («Ver el calendario →»); a wide [modifier] centres them.
 */
@Composable
fun QuietChip(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    trailingIcon: ImageVector? = null,
) {
    Row(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(vertical = 2.dp)
            .clip(CircleShape)
            .background(BS.ink.copy(alpha = 0.05f))
            .border(1.dp, BS.ink.copy(alpha = 0.14f), CircleShape)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (icon != null) LineIcon(icon, 15.dp, BS.ink)
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1)
        if (trailingIcon != null) LineIcon(trailingIcon, 13.dp, BS.ink)
    }
}

/** A line under a header: a tone rail on the left, words, one action on the right. */
@Composable
fun NoticeStrip(text: String, tone: Color, action: String, onAction: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(tone.copy(alpha = 0.06f))
            .drawBehind { drawRect(tone, size = Size(2.dp.toPx(), size.height)) }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(text, style = bsBody(14), color = BS.inkMuted, modifier = Modifier.weight(1f).padding(top = 6.dp))
        Text(
            action,
            style = bsBody(14, BodyWeight.Semibold),
            color = tone,
            modifier = Modifier
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onAction)
                .defaultMinSize(minHeight = 32.dp)
                .padding(horizontal = 6.dp, vertical = 6.dp),
        )
    }
}

/** A quiet line of words in the screen's body (an empty state, a read that failed). */
@Composable
fun QuietLine(text: String, modifier: Modifier = Modifier) {
    Text(text, style = bsBody(15), color = BS.inkMuted, modifier = modifier.fillMaxWidth().padding(vertical = 20.dp))
}

/** An outlined capsule in a warning tone («Quitar esta fecha», «Quitar serie»). */
@Composable
fun DangerButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Text(
        text,
        style = bsBody(17, BodyWeight.Semibold),
        color = BS.negative,
        textAlign = TextAlign.Center,
        modifier = modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 50.dp)
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .border(1.dp, BS.negative.copy(alpha = 0.4f), CircleShape)
            .padding(vertical = 14.dp),
    )
}

/** A text action in the accent («Deshacer lo marcado», «Abrir el servicio»). */
@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, color: Color = BS.accent, enabled: Boolean = true, iconModifier: Modifier = Modifier) {
    Row(
        modifier
            .enabledLook(enabled)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 44.dp)
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) LineIcon(icon, 15.dp, color, iconModifier)
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = color)
    }
}

/** «Razón (opcional)…»: up to three lines on the card colour, red-edged past the server's limit. */
@Composable
fun NoteField(value: String, onChange: (String) -> Unit, placeholder: String, tooLong: Boolean, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(12.dp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.card)
                .border(1.dp, if (tooLong) BS.negative else BS.ink.copy(alpha = 0.12f), shape)
                .padding(12.dp),
        ) {
            if (value.isEmpty()) Text(placeholder, style = bsBody(17), color = BS.inkDim)
            BasicTextField(
                value = value,
                onValueChange = onChange,
                textStyle = bsBody(17).copy(color = BS.ink),
                cursorBrush = SolidColor(BS.accent),
                minLines = 1,
                maxLines = 3,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = placeholder },
            )
        }
        if (tooLong) Text(com.owtbackstage.core.MyAvailabilityCopy.TOO_LONG, style = bsBody(13), color = BS.negative)
    }
}

/** A labelled date («Desde el   17 dic 2026 ⌄») that opens the system date picker, limited to [from]…[through]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateField(label: String, value: String, from: String, through: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = { open = true })
            .clip(shape)
            .border(1.dp, BS.ink.copy(alpha = 0.12f), shape)
            .semantics { contentDescription = "$label, ${DayMath.dayLabel(value)}" }
            .defaultMinSize(minHeight = 50.dp)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = bsBody(16), color = BS.inkMuted, modifier = Modifier.weight(1f))
        Text(DayMath.shortLabel(value, withYear = true), style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
        Spacer(Modifier.width(8.dp))
        LineIcon(LineIcons.chevronDown, 14.dp, BS.inkDim)
    }
    if (open) {
        val low = isoMillis(from)
        val high = isoMillis(through)
        val state = rememberDatePickerState(
            initialSelectedDateMillis = isoMillis(value),
            initialDisplayedMonthMillis = isoMillis(value),
            yearRange = (from.take(4).toInt())..(through.take(4).toInt()),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis in low..high
            },
        )
        val colors = DatePickerDefaults.colors(
            containerColor = BS.raised,
            selectedDayContainerColor = BS.brand,
            selectedDayContentColor = BS.onBrand,
            todayDateBorderColor = BS.accent,
            todayContentColor = BS.accent,
        )
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onPick(millisIso(it)) }
                    open = false
                }) { Text("Listo", style = bsBody(16, BodyWeight.Semibold), color = BS.accent) }
            },
            dismissButton = {
                TextButton(onClick = { open = false }) { Text("Cancelar", style = bsBody(16), color = BS.inkMuted) }
            },
            colors = colors,
        ) {
            DatePicker(state = state, colors = colors, showModeToggle = false, title = null)
        }
    }
}

/** `DayMath` days as the date picker's UTC midnight, and back. */
fun isoMillis(iso: String): Long = (DayMath.date(iso) ?: LocalDate.now()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

fun millisIso(millis: Long): String = java.time.Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate().toString()

/** One choice of [ChoicesDialog]. */
data class Choice(val label: String, val destructive: Boolean = false, val cancel: Boolean = false, val action: () -> Unit = {})

/** The iPhone's confirmation dialog: a title and a column of choices, the cancel one last. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChoicesDialog(title: String, choices: List<Choice>, onDismiss: () -> Unit) {
    val say = rememberHaptics()
    BasicAlertDialog(onDismissRequest = onDismiss) {
        Column(
            Modifier
                .clip(RoundedCornerShape(24.dp))
                .background(BS.raised)
                .padding(vertical = 18.dp),
        ) {
            Text(
                title,
                style = bsBody(15, BodyWeight.Semibold),
                color = BS.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp),
            )
            choices.forEach { choice ->
                Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
                Text(
                    choice.label,
                    style = bsBody(17, if (choice.cancel) BodyWeight.Semibold else BodyWeight.Regular),
                    color = if (choice.destructive) BS.negative else BS.accent,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) {
                            if (choice.destructive) say(Haptic.Warn)
                            onDismiss()
                            choice.action()
                        }
                        .padding(vertical = 14.dp),
                )
            }
        }
    }
}

/**
 * Cards side by side when there is room (a tablet, a phone on its side): as many columns of at least [minWidth]
 * as fit, each row as tall as its tallest card. One column on a phone, so nothing changes there.
 */
@Composable
fun <T> AdaptiveCards(
    items: List<T>,
    modifier: Modifier = Modifier,
    minWidth: Dp = 340.dp,
    spacing: Dp = 12.dp,
    content: @Composable (T) -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val columns = maxOf(1, ((maxWidth + spacing) / (minWidth + spacing)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(spacing)) {
            items.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(spacing)) {
                    row.forEach { item -> Box(Modifier.weight(1f)) { content(item) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** The page's reading column: centred and no wider than [max] on a tablet; the whole width on a phone. */
@Composable
fun ReadingColumn(modifier: Modifier = Modifier, max: Dp = 760.dp, content: @Composable () -> Unit) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = max).fillMaxWidth()) { content() }
    }
}

/** Words read in full stop at some 70 characters, however wide the screen: past that the eye loses the next line. */
fun Modifier.readable(): Modifier = widthIn(max = 540.dp)

/**
 * The row whose page stands beside the list (a tablet's Calendario and Biblioteca): a service's id or a song's slug. Null
 * where a row opens a page of its own.
 */
val LocalChosenRow = compositionLocalOf<String?> { null }

/** TalkBack reads these words when they appear, without moving the focus: a toast, a line that says something failed. */
fun Modifier.announced(): Modifier = semantics { liveRegion = LiveRegionMode.Polite }

/**
 * The app's one toast, the same on the three: what happened, just over the bar at the bottom, with what it means as its
 * icon and its edge ([AppToast.Tone]: only good news wears the check), and sometimes one thing to press. A sentence, never
 * in capitals.
 */
@Composable
private fun ToastCard(toast: AppToast, action: String?, onAction: () -> Unit) {
    val (icon, tint) = when (toast.tone) {
        AppToast.Tone.Good -> LineIcons.check to BS.positive
        AppToast.Tone.Info -> LineIcons.info to BS.accent
        AppToast.Tone.Bad -> LineIcons.warning to BS.warning
    }
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .padding(horizontal = 16.dp)
            .widthIn(max = 520.dp)
            .shadow(8.dp, shape)
            .clip(shape)
            .background(BS.raised)
            .border(1.dp, tint.copy(alpha = 0.4f), shape)
            .padding(start = 16.dp, end = if (action != null) 6.dp else 16.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(icon, 18.dp, tint)
        Text(
            toast.text,
            style = bsBody(15, BodyWeight.Semibold),
            color = BS.ink,
            modifier = Modifier.weight(1f, fill = false).padding(vertical = 8.dp).announced(),
        )
        if (action != null) TextAction(action, onAction, Modifier.padding(horizontal = 6.dp))
    }
}

/**
 * Where a toast comes and goes, the only way one does: it comes up 8 dp as it appears and fades away. [toast] null takes it
 * away. [action]: the one thing to press, while it is there.
 */
@Composable
fun ToastHost(toast: AppToast?, modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}) {
    // What it said stays drawn while it leaves.
    var last by remember { mutableStateOf(toast to action) }
    if (toast != null) last = toast to action
    val rise = with(LocalDensity.current) { 8.dp.roundToPx() }
    AnimatedVisibility(toast != null, modifier, enter = Motion.rise(rise), exit = Motion.Vanish) {
        val (said, press) = last
        said?.let { ToastCard(it, press) { if (toast != null) onAction() } }
    }
}

/** The bars that stay at the foot of the pages on screen, so the app's toast stands over them and never on their buttons. */
@Stable
class FootBars {
    private val heights = mutableStateMapOf<Any, Int>()

    /** The tallest, in pixels, with whatever room it makes for the phone's own buttons; 0 with none. */
    val height: Int get() = heights.values.maxOrNull() ?: 0

    fun stands(bar: Any, height: Int) {
        heights[bar] = height
    }

    fun gone(bar: Any) {
        heights.remove(bar)
    }
}

val LocalFootBars = staticCompositionLocalOf<FootBars?> { null }

/** On a bar that stays at the foot of its page, first in its modifiers so all its room counts; called only while it is drawn. */
@Composable
fun Modifier.footBar(): Modifier {
    val bars = LocalFootBars.current ?: return this
    val me = remember { Any() }
    DisposableEffect(bars) { onDispose { bars.gone(me) } }
    return onSizeChanged { bars.stands(me, it.height) }
}
