@file:OptIn(ExperimentalLayoutApi::class)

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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.lifecycle.compose.LifecycleStartEffect
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.JovenesAudience
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesClassesController
import com.owtbackstage.core.JovenesClassesPhase
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.JovenesForm
import com.owtbackstage.core.JovenesPlannerController
import com.owtbackstage.core.JovenesPlannerPhase
import com.owtbackstage.core.JovenesPlannerState
import com.owtbackstage.core.JovenesText
import com.owtbackstage.core.KidsMonthGrid
import com.owtbackstage.core.MinistryPhase
import com.owtbackstage.core.PlannedMeeting
import com.owtbackstage.core.PlannerAction
import com.owtbackstage.core.PlannerBody
import com.owtbackstage.core.PlannerCard
import com.owtbackstage.core.PlannerChecks
import com.owtbackstage.core.PlannerChoice
import com.owtbackstage.core.PlannerColumn
import com.owtbackstage.core.PlannerCopy
import com.owtbackstage.core.PlannerGroupForm
import com.owtbackstage.core.PlannerGroupName
import com.owtbackstage.core.PlannerGroupSheet
import com.owtbackstage.core.PlannerLine
import com.owtbackstage.core.PlannerPeople
import com.owtbackstage.core.PlannerPerson
import com.owtbackstage.core.PlannerPickRole
import com.owtbackstage.core.PlannerProgram
import com.owtbackstage.core.PlannerSaturdayForm
import com.owtbackstage.core.PlannerSaturdaySheet
import com.owtbackstage.core.PlannerSection
import com.owtbackstage.core.PlannerSheet
import com.owtbackstage.core.PlannerSheetStatus
import com.owtbackstage.core.PlannerStep
import com.owtbackstage.core.ProgramEditor
import com.owtbackstage.core.ProgramOrder
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.SheetClose
import com.owtbackstage.core.capitalizedFirst

// «Planear Jóvenes» (the iPhone's JovenesPlannerViews.swift, ADR-0091 J2a): the month with its arrows, «Sábados» (the
// roster of whole-ministry meetings), «Clases» (JovenesClassesScreens.kt) and «Grupos» (the groups' calendar), the two
// meeting sheets, the person picker and the program editor (also opened from a member's meeting page when the meeting's
// `programEditable` is true). Drawn in J1's card language: date leaf, rail, small-caps titles, faces. A group's colour is
// identity only, never a state.
//
// As Conversation.kt says, the hosts (JovenesPlannerScreen, the *SheetHost composables, ProgramEditorSheet) take the core
// object they drive and an [AdminRunner], collect its StateFlow themselves and hand every suspend call to the runner; the
// content composables take plain values only, so a test can draw them. The first half of this file holds the pieces the
// three planners share («Planear Kids» and «Clases» use them too).

// MARK: Shared planner pieces

/** brand.css' `--group-*` hues (the iPhone's `JovenesTone`): the whole ministry in the accent, a known group in its hue. */
internal object PlannerTone {
    private val groups: Map<String, Pair<Color, Color>> = mapOf(
        "otro-nivel" to (Color(106, 168, 255) to Color(29, 95, 191)),
        "invencibles" to (Color(177, 140, 255) to Color(109, 63, 209)),
        "emprendedores" to (Color(45, 212, 191) to Color(8, 105, 96)),
        "adrenalin" to (Color(255, 138, 76) to Color(168, 62, 10)),
        "guerreras" to (Color(244, 114, 182) to Color(185, 28, 105)),
    )

    @Composable
    fun color(key: String): Color {
        if (key == "ministry") return BS.accent
        val pair = groups[key] ?: return BS.inkDim
        return if (BS.isDark) pair.first else pair.second
    }
}

/** J1's card surface with a rail in the audience's colours, one band each, faded on a draft. */
@Composable
internal fun Modifier.plannerRail(rail: List<Color>, muted: Boolean = false): Modifier {
    val shape = RoundedCornerShape(PanelRadius)
    val card = BS.card
    val border = BS.ink.copy(alpha = 0.08f)
    return this
        .fillMaxWidth()
        .shadow(elevation = 3.dp, shape = shape, ambientColor = Color.Black.copy(alpha = 0.12f), spotColor = Color.Black.copy(alpha = 0.12f))
        .clip(shape)
        .background(card)
        .drawBehind {
            if (rail.isNotEmpty()) {
                val band = size.height / rail.size
                rail.forEachIndexed { i, c ->
                    drawRect(c.copy(alpha = if (muted) c.alpha * 0.5f else c.alpha), topLeft = Offset(0f, band * i), size = Size(3.dp.toPx(), band))
                }
            }
        }
        .border(1.dp, border, shape)
}

/** «ENCARGADO» over a field: Jura in capitals. */
@Composable
internal fun PlannerFieldLabel(text: String) {
    Text(text.uppercase(), style = bsLabel(11, 0.13f), color = BS.inkDim)
}

/** «Publicada» / «Borrador» (the web's `MeetingState`): a filled dot and a solid edge once published. */
@Composable
internal fun PlannerStatePill(published: Boolean) {
    val tone = if (published) BS.positive else BS.warning
    Row(
        Modifier
            .clip(CircleShape)
            .background(tone.copy(alpha = 0.10f))
            .then(if (published) Modifier.border(1.dp, tone.copy(alpha = 0.3f), CircleShape) else Modifier.dashedBorder(tone.copy(alpha = 0.5f), 12.dp))
            .padding(horizontal = 10.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(6.dp).clip(CircleShape).then(if (published) Modifier.background(tone) else Modifier.border(1.dp, tone, CircleShape)))
        Text(if (published) "Publicada" else "Borrador", style = bsBody(13, BodyWeight.Semibold), color = tone)
    }
}

/** The clock, the arrival and the place, each optional (the web's `MeetingMeta`). */
@Composable
internal fun PlannerMeta(time: String?, arrival: String?, place: String?) {
    if (time == null && arrival == null && place == null) return
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (time != null || arrival != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.clock, 13.dp, BS.inkDim)
                if (time != null) Text(time, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                if (arrival != null) Text(if (time == null) "llegada $arrival" else "· llegada $arrival", style = bsBody(15), color = BS.inkMuted)
            }
        }
        if (place != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.mapPin, 13.dp, BS.inkDim)
                Text(place, style = bsBody(15), color = BS.inkMuted)
            }
        }
    }
}

/** A meeting's notes in a quiet box. */
@Composable
internal fun PlannerNotes(text: String) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.05f)).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(LineIcons.noteLines, 14.dp, BS.inkDim, Modifier.padding(top = 2.dp))
        Text(text, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.readable())
    }
}

/** «Anel: no disponible ese día» (the web's `AwayNote`, ADR-0090), in the availability colour. */
@Composable
internal fun PlannerAwayNote(names: List<String>) {
    val line = PlannerCopy.awayLine(names) ?: return
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LineIcon(LineIcons.calendarMinus, 13.dp, BS.availability, Modifier.padding(top = 2.dp))
        Text(line, style = bsBody(14), color = BS.availability)
    }
}

/** Under a card's buttons when the read carried no revision (the web's «Recarga la página…»). */
@Composable
internal fun PlannerNoRevNote(modifier: Modifier = Modifier) {
    Text(PlannerCopy.NO_REV, style = bsBody(13), color = BS.inkDim, modifier = modifier)
}

/** A line under a form in a colour (the error, the warning, an unknown outcome), with a 2dp rule on its left. */
@Composable
internal fun PlannerMessage(text: String, tone: Color, modifier: Modifier = Modifier) {
    Text(
        text,
        style = bsBody(15),
        color = tone,
        modifier = modifier
            .fillMaxWidth()
            .drawBehind { drawRect(tone.copy(alpha = 0.6f), size = Size(2.dp.toPx(), size.height)) }
            .padding(start = 12.dp),
    )
}

/** A hairline across a card. */
@Composable
internal fun PlannerHairline(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
}

/** The iPhone's `JovenesQuietStyle`: an outlined ink capsule, at least 44dp tall («Generar mes», «Editar», «Opciones»). */
@Composable
internal fun PlannerQuiet(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    tone: Color = BS.ink,
    fill: Boolean = false,
    description: String? = null,
    trailing: ImageVector? = null,
) {
    Row(
        modifier
            .then(if (fill) Modifier.fillMaxWidth() else Modifier)
            .defaultMinSize(minHeight = 44.dp)
            .enabledLook(enabled || busy)
            .clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.ink.copy(alpha = 0.05f))
            .border(1.dp, BS.ink.copy(alpha = 0.14f), CircleShape)
            .semantics { if (description != null) contentDescription = description }
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(16.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        } else {
            if (icon != null) LineIcon(icon, 15.dp, tone)
            Text(text, style = bsBody(15, BodyWeight.Semibold), color = tone, maxLines = 1)
            if (trailing != null) LineIcon(trailing, 12.dp, tone)
        }
    }
}

/** A round outlined button with an icon (the month's ‹ ›). */
@Composable
internal fun PlannerRoundButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit, size: Dp = 44.dp, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(size)
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.ink.copy(alpha = 0.05f))
            .border(1.dp, BS.ink.copy(alpha = 0.14f), CircleShape)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 16.dp, BS.ink) }
}

/** «Diciembre 2026» with ‹ › (and a spinner while a month is on its way). */
@Composable
internal fun PlannerMonthHeader(title: String, spoken: String, moving: Boolean, enabled: Boolean, prev: () -> Unit, next: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            title,
            style = bsDisplay(40),
            color = BS.ink,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics {
                heading()
                contentDescription = spoken
            },
        )
        if (moving) CircularProgressIndicator(Modifier.padding(bottom = 12.dp).size(20.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        PlannerRoundButton(LineIcons.chevronLeft, "Mes anterior", enabled, prev, modifier = Modifier.padding(bottom = 4.dp))
        PlannerRoundButton(LineIcons.chevronRight, "Mes siguiente", enabled, next, modifier = Modifier.padding(bottom = 4.dp))
    }
}

/** «No pudimos actualizar el mes.»: a read failed while the month stayed on screen. */
@Composable
internal fun PlannerReloadFailed(text: String, retry: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        LineIcon(LineIcons.wifiOff, 15.dp, BS.warning)
        Text(text, style = bsBody(14), color = BS.warning, modifier = Modifier.weight(1f))
        if (retry != null) AdminTextButton("Reintentar", retry, size = 14)
    }
}

/** A planner's first read: the title and the cards to come. */
@Composable
internal fun PlannerSkeleton(title: String) {
    Column {
        Text(title, style = bsDisplay(46), color = BS.ink, modifier = Modifier.padding(top = 8.dp))
        Column(Modifier.padding(top = 28.dp).semantics { contentDescription = "Cargando el mes" }, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SkeletonBlock(140.dp, 12.dp)
            repeat(3) { SkeletonCard(3) }
        }
    }
}

/** A capsule chip, with a dot in a group's colour («ON · Otro Nivel»). */
@Composable
internal fun PlannerChip(text: String, dot: Color? = null, modifier: Modifier = Modifier) {
    Row(
        modifier.border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape).padding(horizontal = 10.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (dot != null) Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
        Text(text, style = bsLabel(12, 0f), color = BS.inkMuted)
    }
}

/** Who a meeting is for: a dot in its colour, the monogram beside the name (ADR-0086). */
@Composable
internal fun PlannerAudienceChips(audience: List<JovenesAudience>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        audience.forEach { a -> PlannerChip(a.monogram?.let { "$it · ${a.label}" } ?: a.label, PlannerTone.color(a.key)) }
    }
}

/** A pill to pick, filled in a [tone] when chosen (a group, a track). */
@Composable
internal fun PlannerPickPill(on: Boolean, tone: Color, enabled: Boolean, onClick: () -> Unit, description: String? = null, content: @Composable () -> Unit) {
    Row(
        Modifier
            .defaultMinSize(minHeight = 44.dp)
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = felt(Haptic.Pick, onClick))
            .clip(CircleShape)
            .background(settling(if (on) tone.copy(alpha = 0.16f) else BS.ink.copy(alpha = 0.04f)))
            .border(if (on) 1.5.dp else 1.dp, settling(if (on) tone else BS.ink.copy(alpha = 0.14f)), CircleShape)
            .semantics {
                selected = on
                if (description != null) contentDescription = description
            }
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) { content() }
}

/** The text box a planner field draws: the card colour, a hairline, a placeholder. */
@Composable
internal fun PlannerTextBox(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    description: String,
    oneLine: Boolean = true,
    disabled: Boolean = false,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
    numbers: Boolean = false,
    modifier: Modifier = Modifier,
    textAlign: TextAlign = TextAlign.Start,
) {
    val shape = RoundedCornerShape(12.dp)
    Box(modifier.fillMaxWidth().clip(shape).background(BS.card).border(1.dp, BS.ink.copy(alpha = 0.14f), shape).padding(12.dp)) {
        if (value.isEmpty() && placeholder.isNotEmpty()) Text(placeholder, style = bsBody(17).copy(textAlign = textAlign), color = BS.inkDim, modifier = Modifier.fillMaxWidth())
        BasicTextField(
            value = value,
            onValueChange = onChange,
            enabled = !disabled,
            singleLine = oneLine,
            minLines = if (oneLine) 1 else 3,
            maxLines = if (oneLine) 1 else 8,
            textStyle = bsBody(17).copy(color = if (disabled) BS.inkMuted else BS.ink, textAlign = textAlign),
            cursorBrush = SolidColor(BS.accent),
            keyboardOptions = if (numbers) {
                KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
            } else {
                KeyboardOptions(capitalization = capitalization)
            },
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = description },
        )
    }
}

/** A labelled text field, clipped as the web's input is: one line unless [oneLine] is false, [limit] characters. */
@Composable
internal fun PlannerField(
    label: String,
    placeholder: String,
    value: String,
    onChange: (String) -> Unit,
    limit: Int,
    oneLine: Boolean = true,
    disabled: Boolean = false,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PlannerFieldLabel(label)
        PlannerTextBox(
            value = value,
            onChange = { onChange(JovenesText.clip(if (oneLine) JovenesText.oneLine(it) else it, limit)) },
            placeholder = placeholder,
            description = label,
            oneLine = oneLine,
            disabled = disabled,
            capitalization = capitalization,
        )
    }
}

/** A calendar day as `YYYY-MM-DD` (through UTC, so no device zone moves it): the label, the day, the system picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlannerDateField(label: String, date: String, onPick: (String) -> Unit, disabled: Boolean = false) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    val shown = if (PlannerChecks.isIsoDay(date)) DayMath.shortLabel(date, withYear = true) else "Elegir"
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = !disabled, role = Role.Button) { open = true }
            .clip(shape)
            .border(1.dp, BS.ink.copy(alpha = 0.12f), shape)
            .semantics { contentDescription = "$label, ${if (PlannerChecks.isIsoDay(date)) ServiceDay.longLabel(date) else "sin elegir"}" }
            .defaultMinSize(minHeight = 50.dp)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = bsBody(17), color = BS.ink, modifier = Modifier.weight(1f))
        Text(shown, style = bsBody(16, BodyWeight.Semibold), color = if (disabled) BS.inkMuted else BS.ink)
        Spacer(Modifier.width(8.dp))
        LineIcon(LineIcons.chevronDown, 14.dp, BS.inkDim)
    }
    if (open) {
        val state = rememberDatePickerState(initialSelectedDateMillis = isoMillis(date), initialDisplayedMonthMillis = isoMillis(date))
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
            dismissButton = { TextButton(onClick = { open = false }) { Text("Cancelar", style = bsBody(16), color = BS.inkMuted) } },
            colors = colors,
        ) {
            DatePicker(state = state, colors = colors, showModeToggle = false, title = null)
        }
    }
}

/** An optional clock (`HH:mm`, or "" for none): «Agregar» sets the web's example, ✕ clears it, a tap opens the dial. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlannerClockField(label: String, value: String, fallback: String, onChange: (String) -> Unit, disabled: Boolean = false) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = 44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(label, style = bsBody(17), color = BS.ink, modifier = Modifier.weight(1f))
        if (value.isEmpty()) {
            Text(
                "Agregar",
                style = bsBody(15, BodyWeight.Semibold),
                color = BS.accent,
                modifier = Modifier
                    .enabledLook(!disabled)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = !disabled, role = Role.Button) { onChange(fallback) }
                    .semantics { contentDescription = "Agregar ${label.lowercase()}" }
                    .padding(horizontal = 6.dp, vertical = 10.dp),
            )
            Text("Sin hora", style = bsBody(15), color = BS.inkMuted)
        } else {
            Text(
                value,
                style = bsBody(17, BodyWeight.Semibold),
                color = if (disabled) BS.inkMuted else BS.ink,
                modifier = Modifier
                    .clickable(enabled = !disabled, role = Role.Button) { open = true }
                    .clip(RoundedCornerShape(10.dp))
                    .background(BS.ink.copy(alpha = 0.06f))
                    .semantics { contentDescription = "$label, $value" }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(enabled = !disabled, role = Role.Button) { onChange("") }
                    .semantics { contentDescription = "Sin ${label.lowercase()}" },
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.clear, 18.dp, BS.inkDim) }
        }
    }
    if (open) {
        val parts = (if (PlannerChecks.isClock(value)) value else fallback).split(":").map { it.toIntOrNull() ?: 0 }
        val state = rememberTimePickerState(initialHour = parts.getOrElse(0) { 0 }, initialMinute = parts.getOrElse(1) { 0 }, is24Hour = true)
        BasicAlertDialog(onDismissRequest = { open = false }) {
            Column(
                Modifier.clip(RoundedCornerShape(24.dp)).background(BS.raised).padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(label, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.fillMaxWidth())
                TimePicker(
                    state = state,
                    colors = TimePickerDefaults.colors(
                        clockDialColor = BS.ink.copy(alpha = 0.06f),
                        selectorColor = BS.brand,
                        clockDialSelectedContentColor = BS.onBrand,
                        timeSelectorSelectedContainerColor = BS.accent.copy(alpha = 0.18f),
                        timeSelectorSelectedContentColor = BS.ink,
                    ),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
                    AdminTextButton("Cancelar", { open = false }, strong = false)
                    AdminTextButton("Listo", {
                        onChange("%02d:%02d".format(state.hour, state.minute))
                        open = false
                    })
                }
            }
        }
    }
}

/** «Publicada» with its switch and who sees it, under a hairline. */
@Composable
internal fun PlannerPublishedRow(published: Boolean, onChange: (Boolean) -> Unit, note: String, disabled: Boolean = false) {
    Column {
        PlannerHairline(Modifier.padding(bottom = 12.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Publicada", style = bsBody(17), color = BS.ink)
                Text(note, style = bsBody(13), color = BS.inkMuted)
            }
            BrandSwitch(published, onChange, enabled = !disabled)
        }
    }
}

/** «Borrar reunión», then «Sí, borrar» (the sheets' two-step delete). */
@Composable
internal fun PlannerDeleteRow(label: String, confirming: Boolean, enabled: Boolean, ask: () -> Unit, confirm: () -> Unit) {
    if (confirming) {
        PlannerQuiet("Sí, borrar", confirm, enabled = enabled, tone = BS.negative, fill = true)
    } else {
        AdminTextButton(label, ask, enabled = enabled, size = 15, color = BS.negative, fill = true)
    }
}

/** A sheet's top: «Cancelar» on the left, its title in the middle. */
@Composable
internal fun PlannerSheetHeader(title: String, cancel: String = "Cancelar", enabled: Boolean = true, onCancel: () -> Unit = {}) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        AdminTextButton(cancel, onCancel, Modifier.align(Alignment.CenterStart), enabled = enabled, strong = false)
        Text(
            title,
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.ink,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 96.dp).semantics { heading() },
        )
    }
}

/**
 * A full-height sheet with [PlannerSheetHeader] over a scrolling column. While [canHide] is false (changes, a write on
 * its way, a frozen create) a swipe, the scrim and back leave it open: only «Cancelar» closes it, after its question.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlannerSheetFrame(
    title: String,
    onClose: () -> Unit,
    canHide: Boolean,
    cancel: String = "Cancelar",
    cancelEnabled: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    val hide by rememberUpdatedState(canHide)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || hide })
    BrandSheet(onDismissRequest = { if (hide) onClose() }, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            PlannerSheetHeader(title, cancel, cancelEnabled, onClose)
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                content = content,
            )
        }
    }
}

/** «¿Descartar los cambios?»: «Descartar» runs [onDiscard]; «Seguir editando» keeps the sheet. */
@Composable
internal fun PlannerDiscardDialog(onDiscard: () -> Unit, onDismiss: () -> Unit, title: String = PlannerCopy.DISCARD) {
    EditConfirmDialog(
        title = title,
        message = null,
        confirm = "Descartar",
        cancel = "Seguir editando",
        destructive = true,
        onConfirm = onDiscard,
        onDismiss = onDismiss,
    )
}

// MARK: The person picker (D6)

/**
 * One person for a seat, a program line or a class: a row that opens the picker, «No disponible ese día.» under a person
 * who marked [date], and in typed mode ([typedName] not null) the name field with its help.
 */
@Composable
internal fun PersonPickRow(
    label: String,
    member: String?,
    typedName: String?,
    storedName: String?,
    people: List<PlannerPerson>,
    date: String?,
    allowsTyped: Boolean = false,
    disabled: Boolean = false,
    pick: (PlannerChoice) -> Unit,
    onType: (String) -> Unit = {},
) {
    var picking by remember { mutableStateOf(false) }
    val picked = member?.let { m -> people.firstOrNull { it.token == m } }
    val unknown = PlannerCopy.unknownPerson(storedName)
    val spoken = when {
        typedName != null -> "nombre escrito"
        picked != null -> picked.name
        member != null -> unknown
        else -> "sin asignar"
    }
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PlannerFieldLabel(label)
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 48.dp)
                .clickable(enabled = !disabled, role = Role.Button, onClickLabel = "Elegir a alguien") { picking = true }
                .clip(shape)
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.14f), shape)
                .semantics(mergeDescendants = true) { contentDescription = "$label: $spoken" }
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f)) {
                when {
                    typedName != null -> Text("Escribir un nombre…", style = bsBody(17), color = BS.ink)
                    picked != null -> Text(picked.name, style = bsBody(17), color = if (disabled) BS.inkMuted else BS.ink)
                    member != null -> Text(unknown, style = bsBody(17), color = BS.inkMuted)
                    else -> Text("Sin asignar", style = bsBody(17).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
                }
            }
            LineIcon(EditIcons.updown, 14.dp, BS.inkDim)
        }
        if (typedName == null && picked?.isAway(date) == true) Text(PlannerCopy.AWAY_THAT_DAY, style = bsBody(13), color = BS.availability)
        if (typedName != null) {
            PlannerTextBox(
                value = typedName,
                onChange = { onType(PlannerPeople.typed(it)) },
                placeholder = "Nombre (por ejemplo Anel, o Emprendedores)",
                description = "$label: nombre",
                disabled = disabled,
                capitalization = KeyboardCapitalization.Words,
            )
            Text(PlannerCopy.TYPED_HELP, style = bsBody(13), color = BS.inkMuted)
        }
    }
    if (picking) {
        val current = PlannerChoice.of(member, typedName)
        PersonPickerSheet(
            title = label,
            people = people,
            date = date,
            current = current,
            unknownName = if (member != null && picked == null) unknown else null,
            allowsTyped = allowsTyped,
            choose = { choice ->
                picking = false
                pick(choice)
            },
            close = { picking = false },
        )
    }
}

/** The list in its own sheet: a search, «Sin asignar», the people («· no disponible» on that date), «Escribir un nombre…». */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PersonPickerSheet(
    title: String,
    people: List<PlannerPerson>,
    date: String?,
    current: PlannerChoice,
    unknownName: String?,
    allowsTyped: Boolean,
    choose: (PlannerChoice) -> Unit,
    close: () -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    BrandSheet(onDismissRequest = close, sheetState = sheetState) {
        PersonPickerContent(title, people, date, current, unknownName, allowsTyped, query, { query = it }, choose, close)
    }
}

/** The picker's body, apart from its sheet so a test can draw it. */
@Composable
fun PersonPickerContent(
    title: String,
    people: List<PlannerPerson>,
    date: String?,
    current: PlannerChoice,
    unknownName: String?,
    allowsTyped: Boolean,
    query: String,
    onQuery: (String) -> Unit,
    choose: (PlannerChoice) -> Unit,
    close: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
            Text(
                title,
                style = bsBody(17, BodyWeight.Semibold),
                color = BS.ink,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 80.dp).semantics { heading() },
            )
            AdminTextButton("Cerrar", close, Modifier.align(Alignment.CenterEnd), strong = false)
        }
        SearchLine(query, onQuery, Modifier.padding(horizontal = 20.dp, vertical = 8.dp), prompt = "Buscar")
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            if (query.isEmpty()) {
                PickerLine("Sin asignar", on = current == PlannerChoice.Nobody, italic = true) { choose(PlannerChoice.Nobody) }
                if (unknownName != null && current is PlannerChoice.Member) PickerLine(unknownName, on = true) { choose(current) }
            }
            PlannerPeople.search(people, query).forEach { p ->
                PickerLine(p.name, on = current == PlannerChoice.Member(p.token), away = p.isAway(date)) { choose(PlannerChoice.Member(p.token)) }
            }
            if (allowsTyped && query.isEmpty()) PickerLine("Escribir un nombre…", on = current == PlannerChoice.Typed) { choose(PlannerChoice.Typed) }
        }
    }
}

@Composable
private fun PickerLine(text: String, on: Boolean, italic: Boolean = false, away: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                selected = on
                contentDescription = if (away) "$text, no disponible ese día" else text
            }
            .defaultMinSize(minHeight = 48.dp)
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(text, style = if (italic) bsBody(17).copy(fontStyle = FontStyle.Italic) else bsBody(17), color = if (italic) BS.inkMuted else BS.ink)
        if (away) Text("· no disponible", style = bsBody(15), color = BS.availability)
        Spacer(Modifier.weight(1f))
        if (on) LineIcon(LineIcons.check, 16.dp, BS.accent)
    }
    PlannerHairline(Modifier.padding(start = 20.dp))
}

// MARK: The «Planear» row on Jóvenes' page

/** «Planear» on Jóvenes' page, for someone whose answer says `plans` (the iPhone's quiet button beside «Disponibilidad»). */
@Composable
fun JovenesPlanEntry(onClick: () -> Unit) {
    QuietChip("Planear", onClick, icon = LineIcons.calendar)
}

/** «Editar el programa» on a meeting's page, when the meeting's `programEditable` is true. */
@Composable
fun ProgramEditEntry(onClick: () -> Unit) {
    PlannerQuiet("Editar el programa", onClick, icon = LineIcons.noteLines, fill = true)
}

// MARK: The screen (D7)

/**
 * «Planear Jóvenes», pushed from Jóvenes' page under the app's top bar. [planner] and [classes] are made once per visit
 * (`JovenesPlannerController(JovenesPlannerController.Calls.live(api, app))`,
 * `JovenesClassesController(JovenesClassesController.Calls.live(api, app))`) and go with the page. Admins start on
 * «Sábados», leaders on «Clases». [openMeeting] pushes a meeting by token and date («Llenar una parte por alguien más»);
 * when a door says the account no longer plans Jóvenes the page says so through [toast], calls [lostAccess] (Jóvenes'
 * page reads again) and [leave]s. [toast] may be called from the runner's worker.
 */
@Composable
fun JovenesPlannerScreen(
    planner: JovenesPlannerController,
    classes: JovenesClassesController,
    runner: AdminRunner,
    toast: (AppToast) -> Unit,
    openMeeting: (token: String, date: String) -> Unit,
    lostAccess: () -> Unit,
    leave: () -> Unit,
) {
    val state by planner.state.collectAsState()
    val classesState by classes.state.collectAsState()
    var section by remember(planner) { mutableStateOf<PlannerSection?>(null) }
    var sheet by remember(planner) { mutableStateOf<PlannerSheet?>(null) }
    var left by remember(planner) { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current

    LaunchedEffect(planner) { runner.act { planner.loadIfNeeded() } }
    LifecycleStartEffect(planner) {
        runner.act {
            planner.refreshIfStale()
            classes.refreshIfStale()
        }
        onStopOrDispose {}
    }

    fun goAway() {
        if (left) return
        left = true
        sheet = null
        toast(AppToast.bad(PlannerCopy.LOST_PLANNING))
        lostAccess()
        leave()
    }
    LaunchedEffect(state.phase) {
        when (val phase = state.phase) {
            // Admins start on the roster, leaders on their groups' classes, as on the web (J2b D6).
            is JovenesPlannerPhase.Loaded -> if (section == null) section = PlannerSection.first(phase.body)
            JovenesPlannerPhase.Unavailable -> goAway()
            JovenesPlannerPhase.Loading, JovenesPlannerPhase.Failed -> Unit
        }
    }
    LaunchedEffect(classesState.phase) { if (classesState.phase == JovenesClassesPhase.Unavailable) goAway() }

    fun act(action: PlannerAction) {
        // «Intentar de nuevo» and the month arrows work with no month read yet (a failed first load).
        when (action) {
            is PlannerAction.Month -> return runner.act { planner.show(action.month) }
            PlannerAction.Retry -> return runner.act { planner.retry() }
            else -> Unit
        }
        val body = planner.body ?: return
        when (action) {
            PlannerAction.Copy -> {
                clipboard.setText(AnnotatedString(body.whatsapp))
                toast(AppToast.good(PlannerCopy.COPIED))
            }
            is PlannerAction.NewSaturday -> sheet = PlannerSheet.newSaturday(body, action.date)
            PlannerAction.NewGroup -> sheet = PlannerSheet.newGroup(body)
            is PlannerAction.Edit -> sheet = PlannerSheet.edit(action.card)
            is PlannerAction.Program -> sheet = PlannerSheet.Program(action.card.token, action.card.date)
            is PlannerAction.Month, PlannerAction.Retry -> Unit
        }
    }

    val shown = section ?: PlannerSection.Saturday
    AdminPullToRefresh(start = { done ->
        if (shown == PlannerSection.Classes) runner.perform({ classes.reload() }) { done() } else runner.perform({ planner.reload() }) { done() }
    }) {
        ReadingColumn {
            JovenesPlannerContent(
                state = state,
                section = shown,
                onSection = { section = it },
                classes = { JovenesClassesSection(classes, runner, toast) },
                act = ::act,
            )
        }
    }

    val body = state.body
    val open = sheet
    if (open != null && body != null) {
        val launch: (suspend () -> Unit) -> Unit = { work -> runner.act(work) }
        key(open.id) {
            when (open) {
                is PlannerSheet.Saturday -> {
                    val meeting = remember { PlannerSaturdaySheet(planner, body, open.form, open.stored, open.token, toast, launch) }
                    PlannerSaturdaySheetHost(meeting, body.people, runner) { sheet = null }
                }
                is PlannerSheet.Group -> {
                    val meeting = remember { PlannerGroupSheet(planner, body, open.form, open.stored, open.token, toast, launch) }
                    PlannerGroupSheetHost(meeting, body.viewer.groups, runner) { sheet = null }
                }
                is PlannerSheet.Program -> {
                    val editor = remember { ProgramEditor(ProgramEditor.Calls.planner(planner), open.token, open.date, toast, launch) }
                    ProgramEditorSheet(
                        editor,
                        runner,
                        close = { sheet = null },
                        fillForOthers = {
                            sheet = null
                            openMeeting(open.token, open.date)
                        },
                        plannerPeople = body.people,
                    )
                }
            }
        }
    }
}

/** The planner's page under the app's top bar, apart from the controller so a test can draw it. */
@Composable
fun JovenesPlannerContent(
    state: JovenesPlannerState,
    section: PlannerSection,
    onSection: (PlannerSection) -> Unit,
    classes: (@Composable () -> Unit)?,
    act: (PlannerAction) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        when (val phase = state.phase) {
            JovenesPlannerPhase.Loading -> PlannerSkeleton("Planear")
            JovenesPlannerPhase.Unavailable -> QuietState(JovenesCopy.UNAVAILABLE, QuietIcon.Closed)
            JovenesPlannerPhase.Failed -> QuietState(PlannerCopy.FAILED, QuietIcon.Failed) { act(PlannerAction.Retry) }
            is JovenesPlannerPhase.Loaded -> PlannerLoaded(phase.body, state, section, onSection, classes, act)
        }
    }
}

@Composable
private fun PlannerLoaded(
    body: PlannerBody,
    state: JovenesPlannerState,
    section: PlannerSection,
    onSection: (PlannerSection) -> Unit,
    classes: (@Composable () -> Unit)?,
    act: (PlannerAction) -> Unit,
) {
    PlannerMonthHeader(
        title = body.title.name,
        spoken = "${body.title.name} ${body.title.year}",
        moving = state.moving,
        enabled = !state.moving,
        prev = { act(PlannerAction.Month(body.prev)) },
        next = { act(PlannerAction.Month(body.next)) },
    )
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(color = BS.inkMuted)) { append(body.title.year) }
            body.lede.forEach { part ->
                withStyle(SpanStyle(color = BS.inkMuted)) { append(" · ") }
                withStyle(SpanStyle(color = if (part.strong) BS.ink else BS.inkMuted)) { append(part.text) }
            }
        },
        style = bsBody(17),
        modifier = Modifier.padding(top = 10.dp),
    )
    if (state.reloadFailed) PlannerReloadFailed(PlannerCopy.RELOAD_FAILED)
    Segments(
        listOf(Segment(PlannerSection.Saturday, "Sábados"), Segment(PlannerSection.Classes, "Clases"), Segment(PlannerSection.Groups, "Grupos")),
        selected = section,
        onSelect = onSection,
        modifier = Modifier.fillMaxWidth().padding(top = 22.dp).semantics { contentDescription = "Sección" },
    )
    when (section) {
        PlannerSection.Saturday -> SaturdaysSection(body, act)
        PlannerSection.Groups -> GroupsSection(body, act)
        PlannerSection.Classes -> classes?.invoke()
    }
}

@Composable
private fun PlannerSectionHead(title: String, note: String) {
    Column(Modifier.padding(top = 28.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SheetTitle(title, hairline = true)
        Text(note, style = bsBody(14), color = BS.inkMuted)
    }
}

@Composable
private fun SaturdaysSection(body: PlannerBody, act: (PlannerAction) -> Unit) {
    val manager = body.viewer.isManager
    PlannerSectionHead("Rol del sábado", "Las reuniones de todo Jóvenes.")
    FlowRow(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (manager) PlannerQuiet("Nueva reunión", { act(PlannerAction.NewSaturday(null)) }, icon = LineIcons.plus)
        PlannerQuiet("Copiar para WhatsApp", { act(PlannerAction.Copy) }, icon = LineIcons.copy)
    }
    Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        body.saturdays.forEach { row ->
            if (row.meetings.isEmpty()) {
                PlannerEmptySaturday(row.date, canCreate = manager) { act(PlannerAction.NewSaturday(row.date)) }
            } else {
                row.meetings.forEach { card ->
                    PlannerSaturdayCard(card, manager, edit = { act(PlannerAction.Edit(card)) }, program = { act(PlannerAction.Program(card)) })
                }
            }
        }
    }
    Box(Modifier.padding(top = 24.dp)) { PlannerMonthMap(body) }
}

@Composable
private fun GroupsSection(body: PlannerBody, act: (PlannerAction) -> Unit) {
    PlannerSectionHead("Calendario de grupos", "Las de cada grupo y las compartidas.")
    if (body.viewer.canCreateGroup) {
        PlannerQuiet(
            "Nueva reunión",
            { act(PlannerAction.NewGroup) },
            Modifier.padding(top = 14.dp),
            icon = LineIcons.plus,
            description = "Nueva reunión de grupo",
        )
    }
    if (body.groupMeetings.isEmpty()) {
        QuietState(PlannerCopy.NO_GROUP_MEETINGS, LineIcons.calendar)
    } else {
        Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            body.groupMeetings.forEach { card -> PlannerGroupCard(card, body.badges(card.audience)) { act(PlannerAction.Edit(card)) } }
        }
    }
    Box(Modifier.padding(top = 24.dp)) { PlannerMonthMap(body) }
}

/** An empty list in a dashed outline. */
// MARK: The month map (the web's `MonthMap`)

/** The month, Monday first: a dot per meeting in its audience's colour (hollow for a draft), and the legend. */
@Composable
fun PlannerMonthMap(body: PlannerBody) {
    val month = body.month
    val entries = body.map.filter { it.date.startsWith(month) }
    val byDay = entries.groupBy { it.date }
    Column(Modifier.railSurface(null).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier.semantics(mergeDescendants = true) {
                contentDescription = "Mapa del mes: ${if (entries.size == 1) "1 reunión" else "${entries.size} reuniones"}"
            },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(Modifier.fillMaxWidth()) {
                KidsMonthGrid.WEEKDAYS.forEach { d ->
                    Text(d, style = bsLabel(10, 0.12f), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                }
            }
            KidsMonthGrid.cells(month).chunked(7).forEach { week ->
                Row(Modifier.fillMaxWidth()) {
                    week.forEach { cell ->
                        Box(Modifier.weight(1f).defaultMinSize(minHeight = 36.dp), contentAlignment = Alignment.TopCenter) {
                            if (cell != null) MapDay(cell, byDay[cell].orEmpty().flatMap { e -> body.badges(e.audience).map { it.key to !e.published } }, cell == body.today)
                        }
                    }
                    repeat(7 - week.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        val seen = mutableSetOf<String>()
        val badges = entries.flatMap { body.badges(it.audience) }.filter { seen.add(it.key) }
        if (badges.isNotEmpty()) {
            PlannerHairline()
            FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                badges.forEach { b ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(PlannerTone.color(b.key)))
                        Text(b.label, style = bsBody(13), color = BS.inkMuted)
                    }
                }
                if (entries.any { !it.published }) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(8.dp).border(1.dp, BS.inkMuted, CircleShape))
                        Text("Borrador", style = bsBody(13), color = BS.inkMuted)
                    }
                }
            }
        }
    }
}

@Composable
private fun MapDay(date: String, dots: List<Pair<String, Boolean>>, today: Boolean) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Box(
            Modifier.size(24.dp).border(1.dp, if (today) BS.accent else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "${date.takeLast(2).toIntOrNull() ?: 0}",
                style = bsBody(13, if (dots.isEmpty()) BodyWeight.Regular else BodyWeight.Semibold),
                color = if (dots.isEmpty()) BS.inkDim else BS.ink,
            )
        }
        Row(Modifier.height(6.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            dots.take(3).forEach { (key, draft) ->
                val color = PlannerTone.color(key)
                Box(Modifier.size(6.dp).clip(CircleShape).then(if (draft) Modifier.border(1.dp, color, CircleShape) else Modifier.background(color)))
            }
        }
    }
}

// MARK: Cards

/** A whole-ministry meeting (the web's `SaturdayPlanner` card): the leaf, the three seats as faces, the notes, the buttons. */
@Composable
fun PlannerSaturdayCard(card: PlannerCard, isManager: Boolean, edit: () -> Unit, program: () -> Unit) {
    Column(Modifier.plannerRail(card.railKeys.map { PlannerTone.color(it) }, muted = !card.published).padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp)) {
        Row(
            Modifier.semantics(mergeDescendants = true) {
                contentDescription = "${card.heading}, ${ServiceDay.longLabel(card.date)}${if (card.published) "" else ", borrador"}"
            },
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            ToneLeaf(card.date, PlannerTone.color("ministry"))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(card.heading.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink, modifier = Modifier.padding(top = 2.dp))
                PlannerStatePill(card.published)
                PlannerMeta(card.time, card.arrival, card.place)
            }
        }
        PlannerHairline(Modifier.padding(vertical = 14.dp))
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            card.columns.forEach { PlannerSeatLine(it) }
            PlannerAwayNote(card.awayNames)
            card.notes?.let { PlannerNotes(it) }
        }
        if (isManager) {
            PlannerHairline(Modifier.padding(vertical = 14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (card.canEdit) PlannerQuiet("Editar", edit, Modifier.weight(1f), enabled = card.rev != null, fill = true)
                PlannerQuiet("Programa", program, Modifier.weight(1f), enabled = card.rev != null, fill = true, description = "Editar programa")
            }
            if (card.rev == null) PlannerNoRevNote(Modifier.padding(top = 8.dp))
        }
    }
}

@Composable
private fun PlannerSeatLine(column: PlannerColumn) {
    val face = column.face
    val filled = column.names.isNotEmpty() && face != null
    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (face != null) {
            Face(face.name, face.photo, 36.dp)
        } else {
            Box(Modifier.size(36.dp).dashedBorder(BS.ink.copy(alpha = 0.18f), 18.dp), contentAlignment = Alignment.Center) {
                LineIcon(LineIcons.users, 14.dp, BS.inkDim)
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(column.label.uppercase(), style = bsLabel(10, 0.16f), color = BS.inkDim)
            if (filled) {
                Text(column.names.joinToString(", "), style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            } else {
                Text("Sin asignar", style = bsBody(16).copy(fontStyle = FontStyle.Italic), color = BS.inkMuted)
            }
        }
    }
}

/** A Saturday with nothing yet: an outline that asks for it. */
@Composable
fun PlannerEmptySaturday(date: String, canCreate: Boolean, create: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().dashedBorder(BS.ink.copy(alpha = 0.16f), PanelRadius).padding(start = 20.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.alpha(0.7f)) { ToneLeaf(date, BS.inkDim) }
        Text(
            "Sin reunión",
            style = bsBody(15).copy(fontStyle = FontStyle.Italic),
            color = BS.inkMuted,
            modifier = Modifier.weight(1f).semantics { contentDescription = "${ServiceDay.longLabel(date)}, sin reunión" },
        )
        if (canCreate) PlannerQuiet("Crear", create, icon = LineIcons.plus, description = "Crear reunión el ${ServiceDay.longLabel(date)}")
    }
}

/** A group's meeting (the web's `GroupCalendar` card). */
@Composable
fun PlannerGroupCard(card: PlannerCard, badges: List<JovenesAudience>, edit: () -> Unit) {
    Column(Modifier.plannerRail(card.railKeys.map { PlannerTone.color(it) }, muted = !card.published).padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp)) {
        Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            ToneLeaf(card.date, PlannerTone.color(card.railKeys.firstOrNull() ?: "none"))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(card.heading.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink, modifier = Modifier.padding(top = 2.dp))
                PlannerStatePill(card.published)
                PlannerMeta(card.time, card.arrival, card.place)
                PlannerAudienceChips(badges)
                if (card.isJoint) Text("Creada por ${card.createdByName ?: "alguien que ya no está"}", style = bsBody(13), color = BS.inkDim)
                card.notes?.let { PlannerNotes(it) }
            }
        }
        if (card.canEdit) {
            PlannerHairline(Modifier.padding(vertical = 14.dp))
            PlannerQuiet("Editar", edit, enabled = card.rev != null, fill = true, description = "Editar ${card.heading}")
            if (card.rev == null) PlannerNoRevNote(Modifier.padding(top = 8.dp))
        }
    }
}

// MARK: The meeting sheets (D5, D7)

/** What a meeting sheet's content asks of its host. */
class MeetingSheetHandlers<F>(
    val edit: ((F) -> F) -> Unit = {},
    val save: () -> Unit = {},
    val askDelete: (Boolean) -> Unit = {},
    val remove: () -> Unit = {},
    /** Saturday seats: a picker's answer, and the typed name. */
    val pick: (PlannerPickRole, PlannerChoice) -> Unit = { _, _ -> },
    val type: (PlannerPickRole, String) -> Unit = { _, _ -> },
    /** Group meetings: a group chip. */
    val toggleGroup: (String) -> Unit = {},
)

/** «Nueva reunión» / «Editar reunión» for Todo Jóvenes, in its sheet. [close] runs once it may close. */
@Composable
fun PlannerSaturdaySheetHost(sheet: PlannerSaturdaySheet, people: List<PlannerPerson>, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    var confirmDiscard by remember(sheet) { mutableStateOf(false) }
    LaunchedEffect(state.status.closed) { if (state.status.closed) close() }
    val tryClose = {
        if (!state.status.saving) {
            when (sheet.close()) {
                SheetClose.AskDiscard -> confirmDiscard = true
                SheetClose.Close -> close()
            }
        }
    }
    PlannerSheetFrame(
        title = if (sheet.stored == null) "Nueva reunión" else "Editar reunión",
        onClose = tryClose,
        canHide = state.status.published != null || !state.dirty && !state.status.saving && !state.status.frozen,
        cancel = if (state.status.published != null) "Cerrar" else "Cancelar",
        cancelEnabled = !state.status.saving,
    ) {
        val published = state.status.published
        if (published != null) {
            PublishedContent(published, close)
        } else {
            SaturdayMeetingContent(
                form = state.form,
                status = state.status,
                stored = sheet.stored,
                people = people,
                sameDay = sheet.sameDay,
                handlers = MeetingSheetHandlers(
                    edit = sheet::edit,
                    save = { runner.act { sheet.save() } },
                    askDelete = sheet::askDelete,
                    remove = { runner.act { sheet.remove() } },
                    pick = sheet::pick,
                    type = sheet::type,
                ),
            )
        }
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** The Saturday form: date, Hora/Llegada, Qué, Lugar, the four people, Notas, Publicada, Guardar and Borrar. */
@Composable
fun ColumnScope.SaturdayMeetingContent(
    form: PlannerSaturdayForm,
    status: PlannerSheetStatus,
    stored: PlannerCard?,
    people: List<PlannerPerson>,
    sameDay: Boolean,
    handlers: MeetingSheetHandlers<PlannerSaturdayForm>,
) {
    val locked = status.locked
    Text(
        buildAnnotatedString {
            if (PlannerChecks.isIsoDay(form.date)) withStyle(SpanStyle(color = BS.inkDim)) { append("${ServiceDay.longLabel(form.date).capitalizedFirst()} · ") }
            withStyle(SpanStyle(color = BS.ink)) { append("Todo Jóvenes") }
        },
        style = bsBody(17),
    )
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PlannerDateField("Fecha", form.date, { d -> handlers.edit { it.copy(date = d) } }, disabled = locked)
        if (sameDay) Text(PlannerCopy.SAME_DAY, style = bsBody(13), color = BS.warning)
    }
    PlannerClockField("Hora", form.time, "18:10", { t -> handlers.edit { it.copy(time = t) } }, disabled = locked)
    PlannerClockField("Llegada", form.arrival, "17:30", { t -> handlers.edit { it.copy(arrival = t) } }, disabled = locked)
    PlannerField("Qué", "Por ejemplo Estudio «Daniel», Gotcha, Posada", form.title, { t -> handlers.edit { it.copy(title = t) } }, 80, disabled = locked)
    PlannerField("Lugar", "Por ejemplo Oasis Tlalpan", form.place, { t -> handlers.edit { it.copy(place = t) } }, 120, disabled = locked)
    PlannerPickRole.entries.forEach { role ->
        val pick = form.picks[role]
        PersonPickRow(
            label = role.label,
            member = pick.member,
            typedName = pick.name,
            storedName = pick.storedName,
            people = people,
            date = form.date,
            allowsTyped = true,
            disabled = locked,
            pick = { handlers.pick(role, it) },
            onType = { handlers.type(role, it) },
        )
    }
    PlannerField("Notas", "", form.notes, { t -> handlers.edit { it.copy(notes = t) } }, 2000, oneLine = false, disabled = locked)
    PlannerPublishedRow(form.published, { p -> handlers.edit { it.copy(published = p) } }, PlannerCopy.SEEN_BY_ALL, disabled = locked)
    status.message?.let { PlannerMessage(it, BS.negative) }
    SheetActions(status, stored != null, "Borrar reunión", handlers)
}

/** «Guardar» (or «Intentar de nuevo» on a frozen create), then the two-step delete on a stored meeting. */
@Composable
private fun SheetActions(status: PlannerSheetStatus, stored: Boolean, deleteLabel: String, handlers: MeetingSheetHandlers<*>) {
    BrandButton(
        if (status.frozen) "Intentar de nuevo" else "Guardar",
        handlers.save,
        busy = status.saving,
        enabled = !status.saving && !status.settled,
    )
    if (stored && !status.frozen) {
        PlannerDeleteRow(deleteLabel, status.confirmDelete, enabled = !status.locked, ask = { handlers.askDelete(true) }, confirm = handlers.remove)
    }
}

/** «Nueva reunión de grupo» / «Editar reunión de grupo», in its sheet. */
@Composable
fun PlannerGroupSheetHost(sheet: PlannerGroupSheet, groups: List<PlannerGroupName>, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    var confirmDiscard by remember(sheet) { mutableStateOf(false) }
    LaunchedEffect(state.status.closed) { if (state.status.closed) close() }
    val tryClose = {
        if (!state.status.saving) {
            when (sheet.close()) {
                SheetClose.AskDiscard -> confirmDiscard = true
                SheetClose.Close -> close()
            }
        }
    }
    PlannerSheetFrame(
        title = if (sheet.stored == null) "Nueva reunión de grupo" else "Editar reunión de grupo",
        onClose = tryClose,
        canHide = state.status.published != null || !state.dirty && !state.status.saving && !state.status.frozen,
        cancel = if (state.status.published != null) "Cerrar" else "Cancelar",
        cancelEnabled = !state.status.saving,
    ) {
        val published = state.status.published
        if (published != null) {
            PublishedContent(published, close)
        } else {
            GroupMeetingContent(
                form = state.form,
                status = state.status,
                stored = sheet.stored,
                groups = groups,
                losing = sheet.losing,
                handlers = MeetingSheetHandlers(
                    edit = sheet::edit,
                    save = { runner.act { sheet.save() } },
                    askDelete = sheet::askDelete,
                    remove = { runner.act { sheet.remove() } },
                    toggleGroup = sheet::toggleGroup,
                ),
            )
        }
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** The group form: date, Hora, Qué, Lugar, the groups (one to three), Notas, Publicada, the warnings, Guardar and Borrar. */
@Composable
fun ColumnScope.GroupMeetingContent(
    form: PlannerGroupForm,
    status: PlannerSheetStatus,
    stored: PlannerCard?,
    groups: List<PlannerGroupName>,
    losing: Boolean,
    handlers: MeetingSheetHandlers<PlannerGroupForm>,
) {
    val locked = status.locked
    PlannerDateField("Fecha", form.date, { d -> handlers.edit { it.copy(date = d) } }, disabled = locked)
    PlannerClockField("Hora", form.time, "19:30", { t -> handlers.edit { it.copy(time = t) } }, disabled = locked)
    PlannerField("Qué", "Reunión de grupo", form.title, { t -> handlers.edit { it.copy(title = t) } }, 80, disabled = locked)
    PlannerField("Lugar", "Por ejemplo Casa Fam Varela", form.place, { t -> handlers.edit { it.copy(place = t) } }, 120, disabled = locked)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PlannerFieldLabel("Grupos")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            groups.forEach { g ->
                val on = g.id in form.groups
                PlannerPickPill(on, PlannerTone.color(g.id), enabled = !locked, onClick = { handlers.toggleGroup(g.id) }, description = g.name) {
                    Text(g.monogram, style = bsLabel(11, 0.1f), color = settling(if (on) BS.ink else BS.inkMuted))
                    Text(g.name, style = bsBody(15, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = settling(if (on) BS.ink else BS.inkMuted))
                }
            }
        }
        if (form.groups.size > 1) Text(PlannerCopy.SHARED_NOTE, style = bsBody(13), color = BS.inkMuted)
    }
    PlannerField("Notas", "", form.notes, { t -> handlers.edit { it.copy(notes = t) } }, 2000, oneLine = false, disabled = locked)
    PlannerPublishedRow(form.published, { p -> handlers.edit { it.copy(published = p) } }, PlannerCopy.SEEN_BY_GROUPS, disabled = locked)
    if (losing) PlannerMessage(PlannerCopy.LOSES_ACCESS, BS.warning)
    status.message?.let { PlannerMessage(it, BS.negative) }
    SheetActions(status, stored != null, "Borrar reunión", handlers)
}

// MARK: The program editor (D3, D7)

/** What the program editor's content asks of its host. */
class ProgramEditorHandlers(
    val retry: () -> Unit = {},
    val setLabel: (Int, String) -> Unit = { _, _ -> },
    val setNote: (Int, String) -> Unit = { _, _ -> },
    val pick: (Int, PlannerChoice) -> Unit = { _, _ -> },
    val pickSecond: (Int, PlannerChoice) -> Unit = { _, _ -> },
    val addLine: () -> Unit = {},
    val removeLine: (Int) -> Unit = {},
    /** A step one place up (-1) or down (1). */
    val step: (String, Int) -> Unit = { _, _ -> },
    val moveStep: (String, String) -> Unit = { _, _ -> },
    val save: () -> Unit = {},
)

/**
 * The program editor in its sheet: from the planner (`ProgramEditor(ProgramEditor.Calls.planner(planner), token, date,
 * toast, launch)`, with [fillForOthers] and the planner's [plannerPeople]) or from a member's meeting page
 * (`ProgramEditor(ProgramEditor.Calls.meeting(api, app, jovenesStore), token, date, toast, launch)`, neither of those).
 * `launch` is `{ work -> runner.act(work) }`. [close] runs once it may close.
 */
@Composable
fun ProgramEditorSheet(
    editor: ProgramEditor,
    runner: AdminRunner,
    close: () -> Unit,
    fillForOthers: (() -> Unit)? = null,
    plannerPeople: List<PlannerPerson>? = null,
) {
    val state by editor.state.collectAsState()
    var confirmDiscard by remember(editor) { mutableStateOf(false) }
    LaunchedEffect(editor) { runner.act { editor.loadIfNeeded() } }
    LaunchedEffect(state.closed) { if (state.closed) close() }
    val tryClose = {
        if (!state.saving) {
            when (editor.close()) {
                SheetClose.AskDiscard -> confirmDiscard = true
                SheetClose.Close -> close()
            }
        }
    }
    PlannerSheetFrame("Programa", onClose = tryClose, canHide = !state.dirty && !state.saving, cancelEnabled = !state.saving) {
        ProgramEditorContent(
            state = state,
            handlers = ProgramEditorHandlers(
                retry = { runner.act { editor.load() } },
                setLabel = editor::setLabel,
                setNote = editor::setNote,
                pick = editor::pick,
                pickSecond = editor::pickSecond,
                addLine = editor::addLine,
                removeLine = editor::removeLine,
                step = editor::step,
                moveStep = editor::moveStep,
                save = { runner.act { editor.save() } },
            ),
            fillForOthers = fillForOthers,
            plannerPeople = plannerPeople,
        )
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** The editor's body: every step's place, the parts' people, «Ya llenó», the free lines, «Agregar línea», «Guardar programa». */
@Composable
fun ColumnScope.ProgramEditorContent(
    state: ProgramEditor.State,
    handlers: ProgramEditorHandlers,
    fillForOthers: (() -> Unit)?,
    plannerPeople: List<PlannerPerson>?,
) {
    when (val phase = state.phase) {
        ProgramEditor.Phase.Loading -> AdminSpinner()
        is ProgramEditor.Phase.Failed -> QuietState(phase.line, QuietIcon.Failed, run = handlers.retry)
        ProgramEditor.Phase.Loaded -> state.program?.let { ProgramEditorBody(it, state, handlers, fillForOthers, plannerPeople) }
    }
}

@Composable
private fun ColumnScope.ProgramEditorBody(
    program: PlannerProgram,
    state: ProgramEditor.State,
    handlers: ProgramEditorHandlers,
    fillForOthers: (() -> Unit)?,
    plannerPeople: List<PlannerPerson>?,
) {
    val locked = state.locked
    val people = plannerPeople ?: program.people
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(color = BS.inkDim)) { append("${program.dayTitle} · ") }
            withStyle(SpanStyle(color = BS.ink)) { append(program.name ?: "Todo Jóvenes") }
        },
        style = bsBody(17),
    )
    val parts = state.partIndices
    val free = state.freeIndices
    val steps = state.steps
    if (steps.isNotEmpty()) ProgramOrderList(steps, locked, handlers)
    if (parts.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle("Partes de la reunión", hairline = true)
            Text("Elige quién tiene cada parte. Cada responsable recibe un correo y llena lo suyo.", style = bsBody(15), color = BS.inkMuted)
            if (fillForOthers != null) {
                Row(
                    Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = !state.saving, role = Role.Button, onClick = fillForOthers)
                        .defaultMinSize(minHeight = 44.dp)
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text("Llenar una parte por alguien más", style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
                    LineIcon(LineIcons.arrowRight, 12.dp, BS.accent)
                }
            }
        }
        parts.forEach { i -> ProgramPartRow(i, state.lines.getOrNull(i) ?: goneLine, program, people, locked, handlers) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (parts.isNotEmpty()) SheetTitle("Otros momentos", hairline = true)
        if (free.isEmpty()) {
            Text(
                if (parts.isEmpty()) "Aún no hay líneas. Agrega la oración, la dinámica y lo demás." else "Bienvenida, anuncios, lo que no sea una de las partes de arriba.",
                style = bsBody(15),
                color = BS.inkMuted,
            )
        }
    }
    free.forEach { i ->
        // Its place in the whole program, as «Orden del programa» numbers it.
        // By line, so a field keeps its focus when another moves past it.
        key(i) {
            ProgramFreeRow(i, state.order.indexOf(ProgramOrder.ref(i)) + 1, line = state.lines.getOrNull(i) ?: goneLine, program, people, parts.isNotEmpty(), locked, handlers)
        }
    }
    if (state.canAddLine) PlannerQuiet("Agregar línea", handlers.addLine, icon = LineIcons.plus, enabled = !locked)
    state.message?.let { PlannerMessage(it, BS.negative) }
    BrandButton("Guardar programa", handlers.save, busy = state.saving, enabled = !state.saving && !state.settled)
}

/**
 * «Orden del programa» (ADR-0104): every step in one short list, moved by holding it or with ↑ ↓. Apart from the forms
 * because Alabanza and Plática have none here, and because the forms are tall: a step is moved while seeing where it lands.
 */
@Composable
private fun ProgramOrderList(steps: List<PlannerStep>, locked: Boolean, handlers: ProgramEditorHandlers) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetTitle("Orden del programa", hairline = true)
        Text("Mantén presionado un punto para arrastrarlo, o usa las flechas.", style = bsBody(15), color = BS.inkMuted)
        ReorderColumn(ids = steps.map { it.ref }, enabled = !locked, move = handlers.moveStep, actions = { emptyList() }, gap = { PlannerHairline() }) { index, ref ->
            val step = steps[index]
            val name = step.label.ifEmpty { PlannerCopy.UNNAMED_STEP }
            // On the arrows too, so TalkBack says where the step went.
            val place = "lugar ${index + 1} de ${steps.size}"
            Row(
                Modifier.fillMaxWidth().background(BS.base).defaultMinSize(minHeight = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("${index + 1}", style = bsLabel(12), color = BS.inkMuted, textAlign = TextAlign.Center, modifier = Modifier.width(24.dp))
                Text(
                    name,
                    style = bsBody(17),
                    color = if (step.label.isEmpty()) BS.inkMuted else BS.ink,
                    modifier = Modifier.weight(1f).semantics { stateDescription = place },
                )
                LineButton(LineIcons.chevronUp, "Subir $name", enabled = index > 0 && !locked, state = place) { handlers.step(ref, -1) }
                LineButton(LineIcons.chevronDown, "Bajar $name", enabled = index < steps.lastIndex && !locked, state = place) { handlers.step(ref, 1) }
            }
        }
    }
}

/** A row that drew once more after its line went. */
private val goneLine = PlannerLine.blank()

@Composable
private fun ProgramPartRow(
    i: Int,
    line: PlannerLine,
    program: PlannerProgram,
    people: List<PlannerPerson>,
    locked: Boolean,
    handlers: ProgramEditorHandlers,
) {
    val spec = program.spec(line.part)
    val count = spec?.people ?: 1
    Column(Modifier.padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(line.label.uppercase(), style = bsDisplay(20, tracking = 0.02.em), color = BS.ink, modifier = Modifier.semantics { heading() })
        if (count == 0) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.inkMuted)) { append("La da quien está en «Comparte»: ") }
                    withStyle(SpanStyle(color = BS.ink)) { append(if (program.speakers.isEmpty()) "sin asignar" else program.speakers.joinToString(" y ")) }
                    withStyle(SpanStyle(color = BS.inkMuted)) { append(". Se cambia al editar la reunión.") }
                },
                style = bsBody(15),
            )
        } else {
            PersonPickRow(
                label = if (count == 2) "Responsable" else "Quién",
                member = line.member,
                typedName = null,
                storedName = line.storedName,
                people = people,
                date = program.date,
                disabled = locked,
                pick = { handlers.pick(i, it) },
            )
            if (count == 2) {
                PersonPickRow(
                    label = "Segundo responsable (opcional)",
                    member = line.member2,
                    typedName = null,
                    storedName = line.storedName2,
                    people = people,
                    date = program.date,
                    disabled = locked,
                    pick = { handlers.pickSecond(i, it) },
                )
            }
        }
        spec?.filled?.let { filled ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.inkDim)) { append("Ya llenó: ") }
                    withStyle(SpanStyle(color = BS.inkMuted)) { append(filled) }
                },
                style = bsBody(14),
            )
        }
    }
}

@Composable
private fun ProgramFreeRow(
    i: Int,
    number: Int,
    line: PlannerLine,
    program: PlannerProgram,
    people: List<PlannerPerson>,
    parts: Boolean,
    locked: Boolean,
    handlers: ProgramEditorHandlers,
) {
    Column {
        PlannerHairline(Modifier.padding(bottom = 8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("$number", style = bsDisplay(22), color = BS.ink, modifier = Modifier.width(24.dp).padding(top = 24.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                PlannerField("Qué", if (parts) "Bienvenida, anuncios…" else "Oración, dinámica, alabanza…", line.label, { handlers.setLabel(i, it) }, 60, disabled = locked)
                PersonPickRow(
                    label = "Quién",
                    member = line.member,
                    typedName = null,
                    storedName = line.storedName,
                    people = people,
                    date = program.date,
                    disabled = locked,
                    pick = { handlers.pick(i, it) },
                )
                PlannerField("Nota", "Opcional", line.note, { handlers.setNote(i, it) }, 300, disabled = locked)
            }
            Column(Modifier.padding(top = 20.dp)) {
                LineButton(LineIcons.close, "Quitar línea $number", enabled = !locked, tone = BS.negative) { handlers.removeLine(i) }
            }
        }
    }
}

/** A 44dp icon button (a line's ↑ ↓ ✕, a responsable's ↑ −). */
@Composable
internal fun LineButton(icon: ImageVector, label: String, enabled: Boolean, tone: Color = BS.inkMuted, state: String? = null, onClick: () -> Unit) {
    Box(
        Modifier
            .size(44.dp)
            .enabledLook(enabled)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                if (state != null) stateDescription = state
            },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 15.dp, tone) }
}

// MARK: A meeting opened from the planner (D3b)

/**
 * J1's meeting page over the by-token door, so a draft opens and «Mi parte» saves as on the tab. [meeting] is made once
 * per page (`PlannedMeeting.live(api, app, token, date)`); [fill] opens a part's form the way the Jóvenes tab does (its
 * store is `meeting.store`); when the meeting is not there for this reader any more the page says so and [gone]s back.
 */
@Composable
fun PlannedMeetingPage(meeting: PlannedMeeting, token: String, runner: AdminRunner, toast: (AppToast) -> Unit, fill: (JovenesForm, JovenesBody) -> Unit, gone: () -> Unit) {
    val state by meeting.store.state.collectAsState()
    val isGone by meeting.gone.collectAsState()
    var seen by remember(meeting) { mutableStateOf(false) }
    LaunchedEffect(meeting) { runner.act { meeting.store.loadIfNeeded() } }
    val body = state.body
    val shown = body?.meeting(token)
    LaunchedEffect(shown != null, isGone, body) {
        if (shown != null) seen = true
        // The by-token read says the meeting is gone, or a re-read no longer has it: back, saying so.
        if (seen && (isGone || (body != null && shown == null))) {
            toast(AppToast.bad(JovenesCopy.GONE))
            gone()
        }
    }
    when {
        shown != null -> JovenesMeetingPage(shown, body) { form -> fill(form, body) }
        state.phase == MinistryPhase.Unavailable -> QuietState(JovenesCopy.UNAVAILABLE, QuietIcon.Closed)
        isGone -> QuietState(JovenesCopy.GONE)
        state.phase == MinistryPhase.Failed -> QuietState(JovenesCopy.FAILED, QuietIcon.Failed) { runner.act { meeting.store.retry() } }
        else -> Box(Modifier.padding(horizontal = 20.dp)) { PlannerSkeleton("") }
    }
}
