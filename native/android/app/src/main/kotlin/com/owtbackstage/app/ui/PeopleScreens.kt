@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.PeopleChoice
import com.owtbackstage.core.PeopleController
import com.owtbackstage.core.PeopleCopy
import com.owtbackstage.core.PeopleFilters
import com.owtbackstage.core.PeopleLeveled
import com.owtbackstage.core.PeopleList
import com.owtbackstage.core.PeopleLoad
import com.owtbackstage.core.PeopleOptions
import com.owtbackstage.core.PeopleOrder
import com.owtbackstage.core.PeopleScope
import com.owtbackstage.core.PersonDraft
import com.owtbackstage.core.ReauthOutcome
import com.owtbackstage.core.TeamPerson

// «Personas» for the super-admin (the iPhone's PeopleViews.swift, ADR-0091 N-PE1): the list with its scopes (Alabanza,
// Todos, Oasis Kids, Jóvenes), the accent-insensitive search, «Filtros» (Tipo, Rol, Orden) and letter sections; a
// person's sheet (access on and off, close their app sessions, delete, change the photo, «Editar», «Contraseña»); the
// «Agregar» / «Editar» form and the password sheet. Every rule, word and write lives in core's People.kt
// (PeopleController); the list is held in memory only.
//
// As Conversation.kt says, [PeopleScreen] takes its controller and an [AdminRunner], collects the StateFlow itself and
// hands every suspend call to the runner; the content composables (PeopleContent, PeopleFiltersContent,
// PersonSheetContent, PersonFormContent, PersonPasswordContent) take plain values, so a test can draw them. The password
// typed for someone else lives only in plain `remember` state of the password sheet (never saveable, never logged) and
// goes straight into `savePassword`.
//
// This file also holds the small pieces the people, song, activity and year screens share (the sheet frame and bar, the
// text field, the chips, the extra icons).

// MARK: Shared pieces

/** The extra line icons these screens use, drawn like [LineIcons] (24×24 lucide paths, a 2px round stroke). */
internal object PeopleIcons {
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
    val key = icon("key", circle(7.5f, 15.5f, 5.5f), "m21 2-9.6 9.6", "m15.5 7.5 3 3L22 7l-3-3")
    val camera = icon("camera", "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z", circle(12f, 13f, 3f))
    val phoneOff = icon("smartphone-off", "M7 2h10a2 2 0 0 1 2 2v10", "M19 19.5V20a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.5", "M12 18h.01", "m2 2 20 20")
    val ban = icon("ban", circle(12f, 12f, 10f), "m4.9 4.9 14.2 14.2")
    val shieldCheck = icon(
        "shield-check",
        "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
        "m9 12 2 2 4-4",
    )
    val eye = icon("eye", "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0", circle(12f, 12f, 3f))
    val calendarClock = icon(
        "calendar-clock",
        "M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5",
        "M16 2v4",
        "M8 2v4",
        "M3 10h5",
        "M17.5 17.5 16 16.3V14",
        circle(16f, 16f, 6f),
    )
    val dot = icon("dot", circle(12f, 12f, 3f))
    val info = icon("info", circle(12f, 12f, 10f), "M12 16v-4", "M12 8h.01")
    val alert = icon("alert-circle", circle(12f, 12f, 10f), "M12 8v4", "M12 16h.01")
    val minusCircle = icon("minus-circle", circle(12f, 12f, 10f), "M8 12h8")
    val updown = icon("chevrons-up-down", "m7 15 5 5 5-5", "m7 9 5-5 5 5")
}

/**
 * A sheet over the screen: [bar] at the top, [content] in a scrolling column ([scroll] false: the content scrolls
 * itself), [foot] pinned under it. [full]: as tall as the screen (the iPhone's `.large`); otherwise as tall as its
 * content. While [canHide] is false a swipe, the scrim and back leave it open.
 */
@Composable
internal fun AdminSheet(
    onDismiss: () -> Unit,
    canHide: Boolean = true,
    full: Boolean = true,
    scroll: Boolean = true,
    bar: @Composable () -> Unit,
    foot: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val hide by rememberUpdatedState(canHide)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = full, confirmValueChange = { it != SheetValue.Hidden || hide })
    ModalBottomSheet(onDismissRequest = { if (hide) onDismiss() }, sheetState = sheetState, containerColor = BS.base) {
        Column(Modifier.fillMaxWidth().then(if (full) Modifier.fillMaxHeight() else Modifier).navigationBarsPadding().imePadding()) {
            bar()
            val body = Modifier.fillMaxWidth().weight(1f, fill = full)
            if (scroll) Column(body.verticalScroll(rememberScrollState()), content = content) else Column(body, content = content)
            foot?.invoke()
        }
    }
}

/** A sheet's top: [leading] («Cancelar», «Cerrar») on the left, the title in the middle, [trailing] («Guardar») on the right. */
@Composable
internal fun AdminSheetBar(
    title: String,
    leading: String? = null,
    onLeading: () -> Unit = {},
    leadingEnabled: Boolean = true,
    trailing: String? = null,
    onTrailing: () -> Unit = {},
    trailingEnabled: Boolean = true,
    trailingBusy: Boolean = false,
) {
    Box(Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(horizontal = 12.dp, vertical = 4.dp)) {
        if (leading != null) AdminTextButton(leading, onLeading, Modifier.align(Alignment.CenterStart), enabled = leadingEnabled, strong = false)
        Text(
            title,
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.ink,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 96.dp).semantics { heading() },
        )
        when {
            trailingBusy -> Box(Modifier.align(Alignment.CenterEnd).size(44.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(20.dp), color = BS.accent, strokeWidth = 2.dp)
            }
            trailing != null -> AdminTextButton(trailing, onTrailing, Modifier.align(Alignment.CenterEnd), enabled = trailingEnabled)
        }
    }
}

/** «NOMBRE» over a field: Jura in capitals, the sheet titles' colour. */
@Composable
internal fun AdminFieldLabel(text: String) {
    Text(text.uppercase(), style = bsLabel(12, 0.22f), color = BS.sheetTitle)
}

/** A quiet hint under a field. */
@Composable
internal fun AdminHint(text: String, modifier: Modifier = Modifier) {
    Text(text, style = bsBody(13), color = BS.inkDim, modifier = modifier)
}

/** The hairline between a card's rows, from [start]. */
@Composable
internal fun AdminCardDivider(start: Dp = 14.dp) {
    Box(Modifier.fillMaxWidth().padding(start = start).height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
}

/**
 * A one-line field in the house style (the iPhone's `SongTextField`): 17sp on the card colour, a hairline, the accent
 * caret. [secret] hides what is typed (a password: never autocorrected, never offered back).
 */
@Composable
internal fun AdminField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    description: String = placeholder,
    keyboard: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
    secret: Boolean = false,
    enabled: Boolean = true,
) {
    val shape = RoundedCornerShape(12.dp)
    val plain = keyboard == KeyboardType.Text && !secret
    Box(
        modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (value.isEmpty()) Text(placeholder, style = bsBody(17), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        BasicTextField(
            value = value,
            onValueChange = onChange,
            enabled = enabled,
            singleLine = true,
            textStyle = bsBody(17).copy(color = if (enabled) BS.ink else BS.inkMuted),
            cursorBrush = SolidColor(BS.accent),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(
                capitalization = if (plain) capitalization else KeyboardCapitalization.None,
                autoCorrectEnabled = plain,
                keyboardType = if (secret) KeyboardType.Password else keyboard,
            ),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = description },
        )
    }
}

/** A chip (the iPhone's `SongChip`): a tag, an artist, a Tipo. Filled in the accent when chosen; [removable] adds «×». */
@Composable
internal fun AdminChip(text: String, selected: Boolean, onClick: () -> Unit, removable: Boolean = false, enabled: Boolean = true) {
    Row(
        Modifier
            .alpha(if (enabled) 1f else 0.5f)
            .clip(CircleShape)
            .background(if (selected) BS.accent else BS.ink.copy(alpha = 0.06f))
            .border(1.dp, if (selected) Color.Transparent else BS.ink.copy(alpha = 0.12f), CircleShape)
            .clickable(enabled = enabled, role = if (removable) Role.Button else Role.Checkbox, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = if (removable) "Quitar $text" else text
                if (!removable) stateDescription = if (selected) "elegido" else "sin elegir"
            }
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val ink = if (selected) BS.base else BS.ink
        Text(text, style = bsBody(14, if (selected) BodyWeight.Semibold else BodyWeight.Regular), color = ink)
        if (removable) LineIcon(LineIcons.close, 11.dp, ink)
    }
}

/** A row of [AdminChip]s that wraps, under its label. */
@Composable
internal fun AdminChips(title: String?, choices: List<PeopleChoice>, selected: List<String>, enabled: Boolean = true, toggle: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null) AdminFieldLabel(title)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            choices.forEach { choice -> AdminChip(choice.label, choice.value in selected, { toggle(choice.value) }, enabled = enabled) }
        }
    }
}

/** A switch with its words, the house's colours. */
@Composable
internal fun AdminSwitchRow(title: String, on: Boolean, onChange: (Boolean) -> Unit, detail: String? = null, enabled: Boolean = true) {
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .clickable(enabled = enabled, role = Role.Switch) { onChange(!on) }
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, if (detail != null) BodyWeight.Semibold else BodyWeight.Regular), color = BS.ink)
            if (detail != null) Text(detail, style = bsBody(13), color = BS.inkDim)
        }
        Switch(
            checked = on,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedThumbColor = BS.base,
                checkedTrackColor = BS.accent,
                uncheckedThumbColor = BS.inkMuted,
                uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
            ),
        )
    }
}

/** A sheet's outcome line: green when it landed, amber when it did not. */
@Composable
internal fun AdminOutcomeLine(text: String, good: Boolean) {
    AdminLine(text, if (good) LineIcons.check else LineIcons.warning, if (good) BS.positive else BS.warning, size = 14)
}

/** The accent «+» circle at the end of a title row («Agregar miembro», «Nueva canción»). */
@Composable
internal fun AccentPlusButton(description: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(BS.accent), contentAlignment = Alignment.Center) {
            LineIcon(LineIcons.plus, 18.dp, BS.base)
        }
    }
}

/** «Filtros», with how many are on (the Biblioteca's pill). */
@Composable
internal fun AdminFiltersPill(count: Int, onClick: () -> Unit) {
    val on = count > 0
    Row(
        Modifier
            .clip(CircleShape)
            .background(if (on) BS.accent.copy(alpha = 0.12f) else BS.ink.copy(alpha = 0.06f))
            .border(1.dp, if (on) BS.accent.copy(alpha = 0.4f) else BS.ink.copy(alpha = 0.12f), CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = if (on) "Filtros, $count activos" else "Filtros" }
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(LineIcons.filters, 14.dp, if (on) BS.accent else BS.ink)
        Text("Filtros", style = bsBody(15, BodyWeight.Semibold), color = if (on) BS.accent else BS.ink)
        if (on) {
            Text(
                "$count",
                style = bsBody(12, BodyWeight.Semibold),
                color = BS.base,
                modifier = Modifier.clip(CircleShape).background(BS.accent).padding(horizontal = 6.dp, vertical = 1.dp),
            )
        }
    }
}

/** An admin page's head: the eyebrow, the title in capitals, then whatever [below] adds; [trailing] on the right. */
@Composable
internal fun AdminPageHead(eyebrow: String, title: String, trailing: (@Composable () -> Unit)? = null, below: @Composable ColumnScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(eyebrow.uppercase(), style = bsLabel(11, 0.22f), color = BS.sheetTitle)
            Text(title.uppercase(), style = bsDisplay(28, tracking = 0.02.em), color = BS.ink, modifier = Modifier.semantics { heading() })
            below()
        }
        trailing?.invoke()
    }
}

// MARK: The Admin entry

/** «Personas» on the Admin tab, for the super-admin (`Me.managesPeople`). Static subtitle: the tab reads nothing for it. */
@Composable
fun PeopleOption(onClick: () -> Unit) {
    AdminTintRow(icon = LineIcons.users, tint = BS.accent, title = PeopleCopy.TITLE, subtitle = PeopleCopy.ENTRY_SUBTITLE, onClick = onClick)
}

// MARK: The screen

/** Which confirmation the person sheet is asking. */
private enum class PersonAsk { Disable, Delete, Revoke }

/**
 * «Personas», pushed from the Admin tab under the app's top bar. [controller] is made once per visit:
 * `PeopleController(PeopleController.Calls.live(api, app))` (a fresh read each visit; pull to refresh reads again).
 * Toasts («Miembro agregado.», «Miembro eliminado.», «Esta persona ya no existe.») go out through [toast]. [pickPhoto]
 * opens the phone's photo picker and hands back the square JPEG (PhotoPrep.squareJpeg), as the profile's photo does;
 * nothing is called when the person cancels or the photo cannot be read. [reenter] is the profile's «Volver a entrar»
 * (`AppActions.reenter`), for a change the server asks a recent sign-in for. The system back runs [leave].
 */
@Composable
fun PeopleScreen(
    controller: PeopleController,
    runner: AdminRunner,
    toast: (String) -> Unit,
    pickPhoto: ((ByteArray) -> Unit) -> Unit,
    leave: () -> Unit,
    reenter: ((ReauthOutcome) -> Unit) -> Unit = { it(ReauthOutcome.NotCompleted) },
) {
    val state by controller.state.collectAsState()
    val haptics = LocalHapticFeedback.current
    var filtersOpen by remember(controller) { mutableStateOf(false) }

    LaunchedEffect(controller) { if (controller.state.value.load == null) runner.act { controller.reload() } }
    LaunchedEffect(state.toast) {
        val line = state.toast ?: return@LaunchedEffect
        toast(line)
        controller.consumeToast()
    }
    AdminHapticOn(state.refreshes) { haptics.performHapticFeedback(HapticFeedbackType.VirtualKey) }
    BackHandler { leave() }

    AdminPullToRefresh(start = { done -> runner.perform({ controller.refresh() }) { done() } }) {
        ReadingColumn {
            Column {
                state.banner?.let { Banner(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
                PeopleContent(
                    state = state,
                    onScope = controller::setScope,
                    onQuery = controller::setQuery,
                    openFilters = { filtersOpen = true },
                    open = controller::open,
                    add = controller::openAdd,
                    retry = { runner.act { controller.reload() } },
                )
            }
        }
    }

    val read = state.read
    if (filtersOpen && read != null) {
        AdminSheet(onDismiss = { filtersOpen = false }, full = false, bar = {}) {
            PeopleFiltersContent(state.filters, read.options, state.shown.size, controller::setFilters) { filtersOpen = false }
        }
    }
    if (state.panel != null && read != null) PersonSheetHost(controller, runner, state, read.options, pickPhoto, reenter)
    if (state.form != null && read != null) PersonFormHost(controller, runner, state, read.options, reenter)
    if (state.password != null) PersonPasswordHost(controller, runner, state, reenter)
}

/** The list as read: the head, the scopes, the search and «Filtros», the rows (in letter sections unless searching). */
@Composable
fun PeopleContent(
    state: PeopleController.State,
    onScope: (PeopleScope) -> Unit,
    onQuery: (String) -> Unit,
    openFilters: () -> Unit,
    open: (String) -> Unit,
    add: () -> Unit,
    retry: () -> Unit,
) {
    val read = state.read
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        AdminPageHead(
            eyebrow = PeopleCopy.EYEBROW,
            title = PeopleCopy.TITLE,
            trailing = if (read != null) ({ AccentPlusButton(PeopleCopy.ADD_TITLE, add) }) else null,
        ) {
            if (read != null) Text(PeopleCopy.people(read.people.size), style = bsBody(15), color = BS.inkDim)
        }
        when (val load = state.load) {
            null -> AdminSpinner()
            PeopleLoad.Forbidden -> AdminQuiet(PeopleCopy.FORBIDDEN)
            PeopleLoad.Failed -> AdminFailed(PeopleCopy.FAILED, PeopleCopy.RETRY, retry)
            is PeopleLoad.Loaded -> {
                val options = load.read.options
                Segments(state.scopes.map { Segment(it.scope, it.label, it.count) }, state.scope, onScope)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SearchLine(state.query, onQuery, Modifier.weight(1f), prompt = PeopleCopy.SEARCH_PROMPT)
                    AdminFiltersPill(state.filters.count, openFilters)
                }
                val shown = state.shown
                when {
                    shown.isEmpty() -> AdminQuiet(state.emptyLine)
                    state.searching -> PeopleRows(shown, options, open)
                    else -> state.letters.forEach { group ->
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            SheetTitle(group.letter, hairline = true, count = group.people.size)
                            PeopleRows(group.people, options, open)
                        }
                    }
                }
                PasswordLegend()
            }
        }
    }
}

@Composable
private fun PeopleRows(people: List<TeamPerson>, options: PeopleOptions, open: (String) -> Unit) {
    Column(Modifier.cardSurface()) {
        people.forEachIndexed { index, person ->
            if (index > 0) AdminCardDivider(start = 70.dp)
            PersonRow(person, options) { open(person.token) }
        }
    }
}

/** «● Con contraseña  ● Solo SSO». */
@Composable
private fun PasswordLegend() {
    Row(
        Modifier.padding(top = 4.dp).clearAndSetSemantics { contentDescription = PeopleCopy.LEGEND_DESCRIPTION },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        PasswordDot(true)
        Text(PeopleCopy.WITH_PASSWORD, style = bsBody(13), color = BS.inkDim)
        Spacer(Modifier.width(6.dp))
        PasswordDot(false)
        Text(PeopleCopy.SSO_ONLY, style = bsBody(13), color = BS.inkDim)
    }
}

/** The password state as a dot: green with one, grey for Google or Microsoft sign-in only. */
@Composable
private fun PasswordDot(on: Boolean) {
    Box(Modifier.size(8.dp).clip(CircleShape).background(if (on) BS.positive else BS.inkDim.copy(alpha = 0.45f)))
}

/** A person in the list: the face, the shown name (and the full name under an alias), Tipos and instruments, the word on the right. */
@Composable
fun PersonRow(person: TeamPerson, options: PeopleOptions, onClick: () -> Unit) {
    val status = PeopleList.status(person, options)
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 64.dp)
            .clickable(role = Role.Button, onClickLabel = "Abre la persona", onClick = onClick)
            .semantics(mergeDescendants = true) { stateDescription = if (person.hasPassword) PeopleCopy.WITH_PASSWORD else PeopleCopy.SSO_ONLY }
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.alpha(if (person.disabled) 0.55f else 1f)) { Face(person.shownName, person.photoUrl, 44.dp) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(person.shownName, style = bsBody(17, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (person.alias != null) Text(person.name, style = bsBody(13), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val facts = PeopleList.facts(person, options)
            if (facts.isNotEmpty()) Text(facts, style = bsBody(14), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (status != null) {
            Text(
                status,
                style = bsBody(13, if (person.disabled) BodyWeight.Semibold else BodyWeight.Regular),
                color = if (person.disabled) BS.negative else BS.inkMuted,
                maxLines = 1,
            )
        }
        PasswordDot(person.hasPassword)
        LineIcon(LineIcons.chevronRight, 13.dp, BS.inkDim)
    }
}

// MARK: Filtros

/** «Filtros»: Tipo, Rol, Orden, applied as they are tapped; «Ver N personas» closes, «Limpiar filtros» empties them. */
@Composable
fun PeopleFiltersContent(filters: PeopleFilters, options: PeopleOptions, shown: Int, set: (PeopleFilters) -> Unit, close: () -> Unit) {
    fun choices(list: List<PeopleChoice>): List<Segment<String?>> = listOf(Segment<String?>(null, "Todos")) + list.map { Segment<String?>(it.value, it.label) }
    Column(Modifier.fillMaxWidth()) {
        AdminSheetBar("Filtros", leading = PeopleCopy.CLOSE, onLeading = close)
        Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Tipo", hairline = true)
                Segments(choices(options.types), filters.type, { set(filters.copy(type = it)) })
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Rol", hairline = true)
                Segments(choices(options.roles.map { PeopleChoice(it.value, options.roleWord(it.value)) }), filters.role, { set(filters.copy(role = it)) })
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Orden", hairline = true)
                Segments(listOf(Segment(PeopleOrder.Asc, "A→Z"), Segment(PeopleOrder.Desc, "Z→A")), filters.sort, { set(filters.copy(sort = it)) })
            }
        }
        Column(
            Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp, vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandButton(if (shown == 1) "Ver 1 persona" else "Ver $shown personas", close)
            if (!filters.isEmpty) TextAction("Limpiar filtros", { set(PeopleFilters()) })
        }
    }
}

// MARK: The person

/** What the person sheet asks of its host. */
class PersonSheetHandlers(
    val changePhoto: () -> Unit = {},
    val edit: () -> Unit = {},
    val password: () -> Unit = {},
    val askRevoke: () -> Unit = {},
    val enable: () -> Unit = {},
    val askDisable: () -> Unit = {},
    val askDelete: () -> Unit = {},
    val retryDelete: () -> Unit = {},
    val reenter: ((ReauthOutcome) -> Unit) -> Unit = { it(ReauthOutcome.NotCompleted) },
    val renewed: () -> Unit = {},
    val reauthEnded: (String, Boolean) -> Unit = { _, _ -> },
)

@Composable
private fun PersonSheetHost(
    controller: PeopleController,
    runner: AdminRunner,
    state: PeopleController.State,
    options: PeopleOptions,
    pickPhoto: ((ByteArray) -> Unit) -> Unit,
    reenter: ((ReauthOutcome) -> Unit) -> Unit,
) {
    val panel = state.panel ?: return
    val person = state.panelPerson
    var ask by remember(panel.token) { mutableStateOf<PersonAsk?>(null) }
    var reauthLine by remember(panel.token) { mutableStateOf<Pair<String, Boolean>?>(null) }
    LaunchedEffect(panel.busy) { if (panel.busy != null) reauthLine = null }
    val close = { runner.act { controller.closePanel() } }
    AdminSheet(
        onDismiss = close,
        canHide = panel.busy == null,
        bar = { AdminSheetBar(person?.shownName ?: PeopleCopy.TITLE, leading = PeopleCopy.CLOSE, onLeading = close, leadingEnabled = panel.busy == null) },
    ) {
        PersonSheetContent(
            person = person,
            options = options,
            panel = panel,
            reauthLine = reauthLine,
            handlers = PersonSheetHandlers(
                changePhoto = { pickPhoto { jpeg -> runner.act { controller.uploadPhoto(jpeg) } } },
                edit = controller::openEdit,
                password = controller::openPassword,
                askRevoke = { ask = PersonAsk.Revoke },
                enable = { runner.act { controller.setAccess(disabled = false) } },
                askDisable = { ask = PersonAsk.Disable },
                askDelete = { ask = PersonAsk.Delete },
                retryDelete = { runner.act { controller.delete() } },
                reenter = reenter,
                renewed = controller::renewed,
                reauthEnded = { text, good -> reauthLine = text to good },
            ),
        )
    }
    if (person != null) {
        when (ask) {
            PersonAsk.Disable -> EditConfirmDialog(
                title = PeopleCopy.disableQuestion(person.shownName),
                message = PeopleCopy.DISABLE_DETAIL,
                confirm = PeopleCopy.DISABLE_CONFIRM,
                cancel = PeopleCopy.CANCEL,
                destructive = true,
                onConfirm = { runner.act { controller.setAccess(disabled = true) } },
                onDismiss = { ask = null },
            )
            PersonAsk.Delete -> EditConfirmDialog(
                title = PeopleCopy.deleteQuestion(person.name),
                message = PeopleCopy.DELETE_DETAIL,
                confirm = PeopleCopy.DELETE,
                cancel = PeopleCopy.CANCEL,
                destructive = true,
                onConfirm = { runner.act { controller.delete() } },
                onDismiss = { ask = null },
            )
            PersonAsk.Revoke -> EditConfirmDialog(
                title = PeopleCopy.revokeQuestion(person.shownName),
                message = PeopleCopy.REVOKE_DETAIL,
                confirm = PeopleCopy.REVOKE_CONFIRM,
                cancel = PeopleCopy.CANCEL,
                onConfirm = { runner.act { controller.revoke() } },
                onDismiss = { ask = null },
            )
            null -> Unit
        }
    }
}

/**
 * A person's sheet: the face (tap to change the photo), the name and role, «Volver a entrar» when a write asked for it,
 * the sheet's line, the delete's follow-up («Reintentar» or «Deshabilitar acceso»), the facts and the actions (no
 * session close, access switch or delete on oneself). [person] null: they are gone. Everything waits while a write runs.
 */
@Composable
fun PersonSheetContent(
    person: TeamPerson?,
    options: PeopleOptions,
    panel: PeopleController.Panel,
    handlers: PersonSheetHandlers,
    reauthLine: Pair<String, Boolean>? = null,
) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        if (person == null) {
            AdminQuiet(PeopleCopy.GONE)
            return@Column
        }
        val idle = panel.busy == null
        PersonHead(person, options, photoBusy = panel.busy == PeopleController.Busy.Photo, enabled = idle, onPhoto = handlers.changePhoto)
        if (panel.needsReauth) ReauthCard(PeopleCopy.REAUTH, handlers.reenter, handlers.renewed, handlers.reauthEnded)
        reauthLine?.let { (text, good) -> AdminOutcomeLine(text, good) }
        panel.line?.let { AdminOutcomeLine(it.text, it.good) }
        panel.refusal?.let { refusal ->
            if (refusal.deleted) {
                BrandButton(PeopleCopy.RETRY_DELETE, handlers.retryDelete, enabled = idle)
            } else if (refusal.offerRetire && !person.disabled) {
                BrandButton(PeopleCopy.DISABLE, handlers.askDisable, enabled = idle)
            }
        }
        Column(Modifier.cardSurface()) {
            val facts = PeopleList.facts(person, options)
            PersonFact(PeopleCopy.FACT_EMAIL, person.email.ifEmpty { "—" })
            AdminCardDivider()
            PersonFact(PeopleCopy.FACT_TYPE, facts.ifEmpty { PeopleCopy.NO_TYPE })
            AdminCardDivider()
            PersonFact(PeopleCopy.FACT_MINISTRIES, options.ministriesLine(person))
            if (person.managesMinistries.isNotEmpty()) {
                AdminCardDivider()
                PersonFact(PeopleCopy.FACT_MANAGES, person.managesMinistries.joinToString(" · ") { options.ministryWord(it) })
            }
            AdminCardDivider()
            PersonFact(PeopleCopy.FACT_PASSWORD, if (person.hasPassword) PeopleCopy.WITH_PASSWORD else PeopleCopy.SSO_ONLY)
        }
        Column(Modifier.cardSurface()) {
            PersonAction(PeopleIcons.pencil, PeopleCopy.EDIT, enabled = idle, onClick = handlers.edit)
            AdminCardDivider()
            PersonAction(PeopleIcons.key, PeopleCopy.PASSWORD, enabled = idle, onClick = handlers.password)
            AdminCardDivider()
            PersonAction(PeopleIcons.camera, PeopleCopy.CHANGE_PHOTO, enabled = idle, onClick = handlers.changePhoto)
            if (!person.isSelf) {
                AdminCardDivider()
                PersonAction(PeopleIcons.phoneOff, PeopleCopy.REVOKE, enabled = idle, running = panel.busy == PeopleController.Busy.Revoke, onClick = handlers.askRevoke)
                AdminCardDivider()
                if (person.disabled) {
                    PersonAction(PeopleIcons.shieldCheck, PeopleCopy.ENABLE, enabled = idle, running = panel.busy == PeopleController.Busy.Access, onClick = handlers.enable)
                } else {
                    PersonAction(PeopleIcons.ban, PeopleCopy.DISABLE, tint = BS.negative, enabled = idle, running = panel.busy == PeopleController.Busy.Access, onClick = handlers.askDisable)
                }
                AdminCardDivider()
                PersonAction(LineIcons.trash, PeopleCopy.DELETE, tint = BS.negative, enabled = idle, running = panel.busy == PeopleController.Busy.Delete, onClick = handlers.askDelete)
            }
        }
        Text(PeopleCopy.IMPERSONATION, style = bsBody(13), color = BS.inkDim)
    }
}

@Composable
private fun PersonHead(person: TeamPerson, options: PeopleOptions, photoBusy: Boolean, enabled: Boolean, onPhoto: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(
            Modifier
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onPhoto)
                .semantics { contentDescription = PeopleCopy.CHANGE_PHOTO },
        ) {
            Face(person.shownName, person.photoUrl, 76.dp)
            if (photoBusy) {
                Box(Modifier.size(76.dp).clip(CircleShape).background(BS.base.copy(alpha = 0.55f)), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(22.dp), color = BS.ink, strokeWidth = 2.dp)
                }
            }
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset(2.dp, 2.dp)
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(BS.accent)
                    .border(2.dp, BS.base, CircleShape),
                contentAlignment = Alignment.Center,
            ) { LineIcon(PeopleIcons.camera, 13.dp, BS.base) }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(person.shownName, style = bsDisplay(26), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (person.alias != null) Text(person.name, style = bsBody(14), color = BS.inkDim)
            Text(
                if (person.disabled) PeopleCopy.NO_ACCESS else options.roleWord(person.role),
                style = bsBody(15, if (person.disabled) BodyWeight.Semibold else BodyWeight.Regular),
                color = if (person.disabled) BS.negative else BS.inkMuted,
            )
        }
    }
}

@Composable
private fun PersonFact(label: String, value: String) {
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(label.uppercase(), style = bsLabel(11, 0.16f), color = BS.inkDim)
        Text(value, style = bsBody(16), color = BS.ink)
    }
}

@Composable
private fun PersonAction(icon: ImageVector, title: String, tint: Color = BS.ink, enabled: Boolean = true, running: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 50.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled || running) 1f else 0.5f)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.width(24.dp), contentAlignment = Alignment.Center) { LineIcon(icon, 16.dp, if (tint == BS.ink) BS.accent else tint) }
        Text(title, style = bsBody(16, BodyWeight.Semibold), color = tint, modifier = Modifier.weight(1f))
        if (running) CircularProgressIndicator(Modifier.size(18.dp), color = BS.inkMuted, strokeWidth = 2.dp)
    }
}

// MARK: «Agregar» / «Editar»

@Composable
private fun PersonFormHost(
    controller: PeopleController,
    runner: AdminRunner,
    state: PeopleController.State,
    options: PeopleOptions,
    reenter: ((ReauthOutcome) -> Unit) -> Unit,
) {
    val form = state.form ?: return
    var reauthLine by remember(form.original?.token) { mutableStateOf<Pair<String, Boolean>?>(null) }
    LaunchedEffect(form.saving) { if (form.saving) reauthLine = null }
    AdminSheet(
        onDismiss = controller::closeForm,
        canHide = !state.formLocked,
        bar = {
            AdminSheetBar(
                title = if (form.original == null) PeopleCopy.ADD_TITLE else PeopleCopy.EDIT_TITLE,
                leading = PeopleCopy.CANCEL,
                onLeading = controller::closeForm,
                leadingEnabled = !form.saving,
                trailing = PeopleCopy.SAVE,
                onTrailing = { runner.act { controller.saveForm() } },
                trailingEnabled = state.canSaveForm,
                trailingBusy = form.saving,
            )
        },
        foot = {
            PersonFormFoot(form, reauthLine, reenter, renewed = controller::renewed) { text, good -> reauthLine = text to good }
        },
    ) {
        PersonFormContent(form, options, controller::editDraft)
    }
}

/**
 * The form's fields, in the web's order: Nombre, Alias, Email, «Rol en Alabanza», Tipo (then Instrumentos and «Canta y
 * toca a la vez» when they apply), Ministerios (and a block per leveled ministry ticked), «Administra ministerios», and on
 * an edit the «Correos» switches. [edit] hands each change to the draft.
 */
@Composable
fun PersonFormContent(form: PeopleController.Form, options: PeopleOptions, edit: ((PersonDraft) -> PersonDraft) -> Unit) {
    val draft = form.draft
    val on = !form.saving
    Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            AdminFieldLabel(PeopleCopy.FIELD_NAME)
            AdminField(draft.name, { v -> edit { it.copy(name = v) } }, PeopleCopy.NAME_PLACEHOLDER, capitalization = KeyboardCapitalization.Words, enabled = on)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            AdminFieldLabel(PeopleCopy.FIELD_ALIAS)
            AdminField(draft.alias, { v -> edit { it.copy(alias = v) } }, PeopleCopy.ALIAS_PLACEHOLDER, capitalization = KeyboardCapitalization.Words, enabled = on)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            AdminFieldLabel(PeopleCopy.FIELD_EMAIL)
            AdminField(draft.email, { v -> edit { it.copy(email = v) } }, PeopleCopy.EMAIL_PLACEHOLDER, keyboard = KeyboardType.Email, enabled = on)
        }
        RoleMenu(draft.role, options, on) { role -> edit { it.copy(role = role) } }
        AdminChips(PeopleCopy.FIELD_TYPES, options.types, draft.memberType, on) { v -> edit { it.toggleType(v) } }
        if (draft.showsInstruments) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                AdminChips(PeopleCopy.FIELD_INSTRUMENTS, options.instruments.map { PeopleChoice(it, it) }, draft.instruments, on) { v -> edit { it.toggleInstrument(v) } }
                AdminHint(PeopleCopy.INSTRUMENTS_HINT)
            }
        }
        if (draft.showsSingsAndPlays) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AdminSwitchRow(PeopleCopy.SINGS_AND_PLAYS, draft.singsAndPlays, { v -> edit { it.copy(singsAndPlays = v) } }, detail = null, enabled = on)
                AdminHint(PeopleCopy.SINGS_AND_PLAYS_HINT)
            }
        }
        AdminChips(PeopleCopy.FIELD_MINISTRIES, options.ministries, draft.ministries, on) { v -> edit { it.toggleMinistry(v) } }
        options.leveled.filter { it.value in draft.ministries }.forEach { leveled -> LevelBlock(leveled, draft, options, on, edit) }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AdminChips(PeopleCopy.FIELD_MANAGES, options.manageable, draft.managesMinistries, on) { v -> edit { it.toggleManaged(v) } }
            AdminHint(PeopleCopy.MANAGES_HINT)
        }
        if (form.original != null) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SheetTitle(PeopleCopy.EMAILS, Modifier.padding(bottom = 8.dp), hairline = true)
                options.prefRows(draft.role).forEach { row ->
                    AdminSwitchRow(row.label, draft.emailPref(row.field), { v -> edit { it.setEmailPref(row.field, v) } }, enabled = on)
                }
            }
        }
    }
}

/** «Volver a entrar» and the form's line, pinned under the fields (the iPhone's bar inset). */
@Composable
fun PersonFormFoot(
    form: PeopleController.Form,
    reauthLine: Pair<String, Boolean>?,
    reenter: ((ReauthOutcome) -> Unit) -> Unit,
    renewed: () -> Unit,
    reauthEnded: (String, Boolean) -> Unit,
) {
    if (!form.needsReauth && form.line == null && reauthLine == null) return
    Column(
        Modifier.fillMaxWidth().background(BS.card).padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (form.needsReauth) ReauthCard(PeopleCopy.REAUTH, reenter, renewed, reauthEnded)
        reauthLine?.let { (text, good) -> AdminOutcomeLine(text, good) }
        form.line?.let { AdminOutcomeLine(it.text, it.good) }
    }
}

/** «Rol en Alabanza»: the role's words in a box that opens the server's list. */
@Composable
private fun RoleMenu(role: String, options: PeopleOptions, enabled: Boolean, pick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    val label = options.roles.firstOrNull { it.value == role }?.label ?: role
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        AdminFieldLabel(PeopleCopy.FIELD_ROLE)
        Box {
            Row(
                Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 48.dp)
                    .clip(shape)
                    .background(BS.card)
                    .border(1.dp, BS.ink.copy(alpha = 0.12f), shape)
                    .clickable(enabled = enabled, role = Role.DropdownList) { open = true }
                    .semantics { contentDescription = "${PeopleCopy.FIELD_ROLE}, $label" }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label, style = bsBody(17), color = BS.ink, modifier = Modifier.weight(1f))
                LineIcon(PeopleIcons.updown, 14.dp, BS.inkDim)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                options.roles.forEach { choice ->
                    DropdownMenuItem(
                        text = { Text(choice.label, style = bsBody(16), color = BS.ink) },
                        trailingIcon = { if (choice.value == role) LineIcon(LineIcons.check, 16.dp, BS.accent) },
                        onClick = {
                            open = false
                            pick(choice.value)
                        },
                    )
                }
            }
        }
    }
}

/** A leveled ministry's block: its level, its groups, «Lidera» for a leader, the hint. */
@Composable
private fun LevelBlock(leveled: PeopleLeveled, draft: PersonDraft, options: PeopleOptions, enabled: Boolean, edit: ((PersonDraft) -> PersonDraft) -> Unit) {
    val id = leveled.value
    val current = draft.level(id)
    val led = leveled.groups.filter { it.value in current.groups }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(leveled.label, hairline = true)
        Segments(options.levels.map { Segment(it.value, it.label) }, current.level, { v -> if (enabled) edit { it.setLevel(id, v) } })
        AdminChips(PeopleCopy.FIELD_GROUPS, leveled.groups, current.groups, enabled) { g -> edit { it.toggleGroup(id, g) } }
        if (current.level == "leader") {
            if (led.isEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    AdminFieldLabel(PeopleCopy.FIELD_LEADS)
                    AdminHint(PeopleCopy.LEADS_FIRST)
                }
            } else {
                AdminChips(PeopleCopy.FIELD_LEADS, led, current.leaderOf, enabled) { g -> edit { it.toggleLed(id, g) } }
            }
        }
        AdminHint(PeopleCopy.levelHint(leveled.label))
    }
}

// MARK: «Contraseña»

@Composable
private fun PersonPasswordHost(controller: PeopleController, runner: AdminRunner, state: PeopleController.State, reenter: ((ReauthOutcome) -> Unit) -> Unit) {
    val sheet = state.password ?: return
    // What is typed stays here only: plain state (never saveable), gone with the sheet, handed straight to the request.
    var password by remember(sheet.token) { mutableStateOf("") }
    var confirm by remember(sheet.token) { mutableStateOf("") }
    var reauthLine by remember(sheet.token) { mutableStateOf<Pair<String, Boolean>?>(null) }
    var clearedSeen by remember(sheet.token) { mutableIntStateOf(sheet.cleared) }
    LaunchedEffect(sheet.cleared) {
        if (sheet.cleared != clearedSeen) {
            // After «Volver a entrar», both are typed again (as in Perfil).
            password = ""
            confirm = ""
            clearedSeen = sheet.cleared
        }
    }
    LaunchedEffect(sheet.saving) { if (sheet.saving) reauthLine = null }
    val canSave = !sheet.saving && password.isNotEmpty() && confirm.isNotEmpty()
    AdminSheet(
        onDismiss = controller::closePassword,
        canHide = !sheet.saving,
        bar = {
            AdminSheetBar(
                title = PeopleCopy.PASSWORD_TITLE,
                leading = PeopleCopy.CANCEL,
                onLeading = controller::closePassword,
                leadingEnabled = !sheet.saving,
                trailing = PeopleCopy.SAVE,
                onTrailing = {
                    val typed = password
                    val again = confirm
                    runner.act { controller.savePassword(typed, again) }
                },
                trailingEnabled = canSave,
                trailingBusy = sheet.saving,
            )
        },
    ) {
        PersonPasswordContent(
            sheet = sheet,
            password = password,
            onPassword = { password = it },
            confirm = confirm,
            onConfirm = { confirm = it },
            reauthLine = reauthLine,
            reenter = reenter,
            renewed = controller::renewed,
            reauthEnded = { text, good -> reauthLine = text to good },
        )
    }
}

/** «Establecer contraseña» for someone else: why, the two fields (8 characters at least), the sheet's line. */
@Composable
fun PersonPasswordContent(
    sheet: PeopleController.Password,
    password: String,
    onPassword: (String) -> Unit,
    confirm: String,
    onConfirm: (String) -> Unit,
    reauthLine: Pair<String, Boolean>? = null,
    reenter: ((ReauthOutcome) -> Unit) -> Unit = { it(ReauthOutcome.NotCompleted) },
    renewed: () -> Unit = {},
    reauthEnded: (String, Boolean) -> Unit = { _, _ -> },
) {
    Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (sheet.needsReauth) ReauthCard(PeopleCopy.REAUTH, reenter, renewed, reauthEnded)
        reauthLine?.let { (text, good) -> AdminOutcomeLine(text, good) }
        Text(PeopleCopy.passwordIntro(sheet.name), style = bsBody(14), color = BS.inkMuted)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            AdminFieldLabel(PeopleCopy.NEW_PASSWORD)
            AdminField(password, onPassword, PeopleCopy.NEW_PASSWORD, secret = true, enabled = !sheet.saving)
            AdminHint(PeopleCopy.NEW_PASSWORD_HINT)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            AdminFieldLabel(PeopleCopy.CONFIRM_PASSWORD)
            AdminField(confirm, onConfirm, PeopleCopy.CONFIRM_PLACEHOLDER, secret = true, enabled = !sheet.saving)
        }
        sheet.line?.let { AdminOutcomeLine(it.text, it.good) }
    }
}
