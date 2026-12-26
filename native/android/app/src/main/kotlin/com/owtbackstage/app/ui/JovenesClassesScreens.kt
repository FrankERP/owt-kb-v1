@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.BookForm
import com.owtbackstage.core.BookSheet
import com.owtbackstage.core.ClassCard
import com.owtbackstage.core.ClassForm
import com.owtbackstage.core.ClassRoster
import com.owtbackstage.core.ClassSheet
import com.owtbackstage.core.ClassSheetStatus
import com.owtbackstage.core.ClassTrack
import com.owtbackstage.core.ClassesBody
import com.owtbackstage.core.ClassesChecks
import com.owtbackstage.core.ClassesCopy
import com.owtbackstage.core.ClassesSheet
import com.owtbackstage.core.JovenesClassesController
import com.owtbackstage.core.JovenesClassesPhase
import com.owtbackstage.core.JovenesClassesState
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.PlannerChoice
import com.owtbackstage.core.PlannerPerson
import com.owtbackstage.core.PlannerRead
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ShiftSheet
import com.owtbackstage.core.SwapSheet
import com.owtbackstage.core.SheetClose

// «Clases del grupo» (the iPhone's JovenesClassesViews.swift, ADR-0091 J2b): the «Clases» section of «Planear Jóvenes» —
// the group chips, the roster with its count, the class cards with «Hecho» and their menu (Editar · No hubo clase:
// recorrer · Cambiar con…), and the four sheets (a class, «Nuevo libro», «Recorrer», «Cambiar con…»). The rules (no
// optimistic «Hecho», the book's tokens minted once, a lost shift or swap never repeated) live in core's
// JovenesClassesController.kt; a group's colour is identity only (rail, date leaf, chip dot), never a state.

/** What the section's content asks for (JovenesClassesViews.swift `JovenesClassesContent.Action`). */
sealed interface ClassesAction {
    data object Retry : ClassesAction
    data class Group(val id: String) : ClassesAction
    data class Roster(val series: String) : ClassesAction
    data object TogglePast : ClassesAction
    data object NewClass : ClassesAction
    data object NewBook : ClassesAction
    data class Edit(val card: ClassCard) : ClassesAction
    data class Done(val card: ClassCard) : ClassesAction
    data class Shift(val card: ClassCard) : ClassesAction
    data class Swap(val card: ClassCard) : ClassesAction
}

/**
 * The section with its sheets, inside the planner's page. [controller] is the planner screen's (made once per visit,
 * `JovenesClassesController(JovenesClassesController.Calls.live(api, app))`); it reads the first time the section shows.
 * [toast] may be called from the runner's worker.
 */
@Composable
fun JovenesClassesSection(controller: JovenesClassesController, runner: AdminRunner, toast: (AppToast) -> Unit) {
    val state by controller.state.collectAsState()
    var sheet by remember(controller) { mutableStateOf<ClassesSheet?>(null) }
    LaunchedEffect(controller) { runner.act { controller.loadIfNeeded() } }

    JovenesClassesContent(state) { action ->
        when (action) {
            ClassesAction.Retry -> runner.act { controller.retry() }
            is ClassesAction.Group -> runner.act { controller.show(action.id) }
            is ClassesAction.Roster -> controller.pick(action.series)
            ClassesAction.TogglePast -> controller.togglePast()
            ClassesAction.NewClass -> sheet = controller.newClassSheet()
            ClassesAction.NewBook -> sheet = controller.newBookSheet()
            is ClassesAction.Edit -> sheet = controller.editSheet(action.card)
            is ClassesAction.Done -> runner.act { controller.toggleDone(action.card, toast) }
            is ClassesAction.Shift -> sheet = ClassesSheet.Shift(action.card)
            is ClassesAction.Swap -> sheet = controller.swapSheet(action.card)
        }
    }

    val open = sheet ?: return
    val launch: (suspend () -> Unit) -> Unit = { work -> runner.act(work) }
    val close = { sheet = null }
    key(open.id) {
        when (open) {
            is ClassesSheet.Klass -> {
                val klass = remember { ClassSheet(controller, open.body, open.form, open.stored, open.token, toast, launch) }
                ClassSheetHost(klass, runner, close)
            }
            is ClassesSheet.Book -> {
                val book = remember { BookSheet(controller, open.body, open.form, toast, launch) }
                BookSheetHost(book, runner, close)
            }
            is ClassesSheet.Shift -> {
                val shift = remember { ShiftSheet(controller, open.card, toast, launch) }
                ShiftSheetHost(shift, runner, close)
            }
            is ClassesSheet.Swap -> {
                val swap = remember { SwapSheet(controller, open.card, open.candidates, toast, launch) }
                SwapSheetHost(swap, runner, close)
            }
        }
    }
}

/** The section's content, apart from the controller so a test can draw it. */
@Composable
fun JovenesClassesContent(state: JovenesClassesState, act: (ClassesAction) -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(top = 28.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            SheetTitle("Clases del grupo", hairline = true)
            Text("El rol de clases de cada grupo, por libro.", style = bsBody(14), color = BS.inkMuted)
        }
        when (val phase = state.phase) {
            JovenesClassesPhase.Loading -> Column(
                Modifier.padding(top = 16.dp).semantics { contentDescription = "Cargando las clases" },
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) { repeat(3) { SkeletonBlock(null, 132.dp, PanelRadius) } }
            JovenesClassesPhase.Failed -> Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                QuietLine(ClassesCopy.FAILED)
                BrandButton("Intentar de nuevo", { act(ClassesAction.Retry) })
            }
            is JovenesClassesPhase.NotAllowed -> QuietLine(phase.line)
            JovenesClassesPhase.Unavailable -> QuietLine(JovenesCopy.UNAVAILABLE)
            is JovenesClassesPhase.Loaded -> ClassesLoaded(phase.body, state, act)
        }
    }
}

@Composable
private fun ClassesLoaded(body: ClassesBody, state: JovenesClassesState, act: (ClassesAction) -> Unit) {
    FlowRow(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PlannerQuiet("Nueva clase", { act(ClassesAction.NewClass) }, icon = LineIcons.plus)
        PlannerQuiet("Nuevo libro", { act(ClassesAction.NewBook) }, icon = LineIcons.library)
    }
    if (state.reloadFailed) PlannerReloadFailed(ClassesCopy.RELOAD_FAILED)
    if (body.groups.size > 1) {
        Row(
            Modifier
                .padding(top = 16.dp)
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .semantics { contentDescription = "Grupo" }
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            body.groups.forEach { g ->
                val on = g.id == body.group
                val tone = PlannerTone.color(g.id)
                PlannerPickPill(on, tone, enabled = state.ticking == null && !state.moving, onClick = { act(ClassesAction.Group(g.id)) }, description = g.name) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(tone))
                    Text(g.name, style = bsBody(15, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = if (on) BS.ink else BS.inkMuted)
                }
            }
            if (state.moving) CircularProgressIndicator(Modifier.padding(start = 4.dp).size(18.dp), color = BS.inkMuted, strokeWidth = 2.dp)
        }
    }
    val roster = body.roster(state.picked)
    if (roster != null) {
        RosterView(roster, body, state, act)
    } else {
        PlannerEmptyPanel(ClassesCopy.empty(body.groupName), Modifier.padding(top = 16.dp))
    }
}

@Composable
private fun RosterView(roster: ClassRoster, body: ClassesBody, state: JovenesClassesState, act: (ClassesAction) -> Unit) {
    val tone = PlannerTone.color(body.group)
    Row(Modifier.fillMaxWidth().padding(top = 20.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(body.groupName.uppercase(), style = bsLabel(11, 0.14f), color = tone)
            Text(roster.series.uppercase(), style = bsDisplay(28, tracking = 0.02.em), color = BS.ink)
            Text(ClassesCopy.held(roster.held, roster.total), style = bsBody(14), color = BS.inkDim)
        }
        if (body.rosters.size > 1) {
            var open by remember { mutableStateOf(false) }
            Box {
                PlannerQuiet("Rol", { open = true }, trailing = EditIcons.updown, description = "Rol: ${roster.series}")
                DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
                    body.rosters.forEach { r ->
                        DropdownMenuItem(
                            text = { Text(r.series, style = bsBody(16), color = BS.ink) },
                            trailingIcon = if (r.series == roster.series) ({ LineIcon(LineIcons.check, 16.dp, BS.accent) }) else null,
                            onClick = {
                                open = false
                                act(ClassesAction.Roster(r.series))
                            },
                        )
                    }
                }
            }
        }
    }
    if (roster.past.isNotEmpty()) {
        Row(
            Modifier
                .padding(top = 10.dp)
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button) { act(ClassesAction.TogglePast) }
                .semantics { stateDescription = if (state.showPast) "abiertas" else "cerradas" }
                .defaultMinSize(minHeight = 44.dp)
                .padding(end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LineIcon(LineIcons.chevronDown, 12.dp, BS.inkMuted, Modifier.rotate(if (state.showPast) 180f else 0f))
            Text("Anteriores (${roster.past.size})", style = bsBody(15, BodyWeight.Semibold), color = BS.inkMuted)
        }
        if (state.showPast) ClassCards(roster.past, roster, state, act)
    }
    if (roster.months.isEmpty()) {
        Text(ClassesCopy.NOTHING_AHEAD, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.padding(top = 16.dp))
    } else {
        roster.months.forEach { m ->
            Text(
                m.label.uppercase(),
                style = bsLabel(12, 0.14f),
                color = BS.inkDim,
                modifier = Modifier.padding(top = 22.dp, bottom = 10.dp).semantics { heading() },
            )
            ClassCards(m.classes, roster, state, act)
        }
    }
}

@Composable
private fun ClassCards(list: List<ClassCard>, roster: ClassRoster, state: JovenesClassesState, act: (ClassesAction) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        list.forEach { card ->
            ClassCardView(
                card = card,
                canSwap = ClassesChecks.swapCandidates(roster, card).isNotEmpty(),
                ticking = state.ticking != null,
                running = state.ticking == card.token,
                act = act,
            )
        }
    }
}

/**
 * One class (the web's card): date leaf, title with its track, the responsable's face, the marked-day note, the clock
 * and place, the notes; under a hairline, «Hecho» (no optimistic flip: the card greys while the door runs) and the menu.
 */
@Composable
fun ClassCardView(card: ClassCard, canSwap: Boolean, ticking: Boolean, running: Boolean, act: (ClassesAction) -> Unit) {
    val tone = PlannerTone.color(card.form.group)
    var menu by remember { mutableStateOf(false) }
    Column(
        Modifier
            .alpha((if (card.isGap) 0.75f else 1f) * (if (running) 0.6f else 1f))
            .plannerRail(listOf(tone), muted = !card.published)
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
    ) {
        Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            ToneLeaf(card.date, tone)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(card.heading.uppercase(), style = bsDisplay(22, tracking = 0.02.em), color = BS.ink, modifier = Modifier.padding(top = 2.dp))
                if (!card.isGap || !card.published) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!card.isGap) TrackChip(card.track, tone)
                        if (!card.published) PlannerStatePill(false)
                    }
                }
                if (!card.isGap) {
                    val face = card.responsable
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (face != null) {
                            Face(face.name, face.photo, 28.dp, mine = face.mine)
                            Text(face.name, style = bsBody(15), color = if (face.mine) BS.positive else BS.ink)
                        } else {
                            Text("Sin responsable", style = bsBody(15), color = BS.inkDim)
                        }
                    }
                    PlannerAwayNote(card.awayNames)
                    PlannerMeta(card.time, null, card.place)
                }
                card.notes?.let { PlannerNotes(it) }
            }
        }
        PlannerHairline(Modifier.padding(top = 14.dp, bottom = 6.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!card.isGap) DoneButton(card, enabled = card.rev != null && !ticking, running = running) { act(ClassesAction.Done(card)) }
            Spacer(Modifier.weight(1f))
            Box {
                PlannerQuiet(
                    "Opciones",
                    { menu = true },
                    enabled = card.rev != null,
                    trailing = LineIcons.chevronDown,
                    description = "Opciones de ${card.heading}, ${ServiceDay.longLabel(card.date)}",
                )
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                    MenuLine("Editar", AdminIcons.pencil) {
                        menu = false
                        act(ClassesAction.Edit(card))
                    }
                    if (card.open) {
                        MenuLine("No hubo clase: recorrer", LineIcons.calendarRange) {
                            menu = false
                            act(ClassesAction.Shift(card))
                        }
                        if (canSwap) {
                            MenuLine("Cambiar con…", EditIcons.swap) {
                                menu = false
                                act(ClassesAction.Swap(card))
                            }
                        }
                    }
                }
            }
        }
        if (card.rev == null) PlannerNoRevNote(Modifier.padding(top = 6.dp))
    }
}

@Composable
private fun MenuLine(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text, style = bsBody(16), color = BS.ink) },
        leadingIcon = { LineIcon(icon, 16.dp, BS.inkMuted) },
        onClick = onClick,
    )
}

/** «Libro» / «Corazón» beside the title; «Corazón» in the group's colour, as the web's chip. */
@Composable
private fun TrackChip(track: ClassTrack, tone: Color) {
    val accent = track == ClassTrack.Corazon
    Text(
        track.label,
        style = bsBody(12, BodyWeight.Semibold),
        color = if (accent) tone else BS.inkMuted,
        modifier = Modifier
            .clip(CircleShape)
            .background(if (accent) tone.copy(alpha = 0.12f) else BS.ink.copy(alpha = 0.05f))
            .border(1.dp, if (accent) tone.copy(alpha = 0.4f) else BS.ink.copy(alpha = 0.15f), CircleShape)
            .padding(horizontal = 9.dp, vertical = 3.dp),
    )
}

/** The card's «Hecho»: a round check with 44dp of room, a spinner while its door runs. */
@Composable
private fun DoneButton(card: ClassCard, enabled: Boolean, running: Boolean, onClick: () -> Unit) {
    HapticOn(if (card.done) 1 else 0, Haptic.Done)
    Row(
        Modifier
            .alpha(if (enabled || running) 1f else 0.5f)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = "Hecho: ${card.heading}, ${ServiceDay.longLabel(card.date)}"
                selected = card.done
            }
            .defaultMinSize(minHeight = 44.dp)
            .padding(end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .size(26.dp)
                .clip(CircleShape)
                .background(if (card.done) BS.positive else Color.Transparent)
                .border(1.5.dp, if (card.done) BS.positive else BS.ink.copy(alpha = 0.35f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            when {
                running -> CircularProgressIndicator(Modifier.size(12.dp), color = if (card.done) BS.base else BS.inkMuted, strokeWidth = 1.5.dp)
                card.done -> LineIcon(LineIcons.check, 12.dp, BS.base)
            }
        }
        Text("Hecho", style = bsBody(15), color = if (card.done) BS.ink else BS.inkMuted)
    }
}

// MARK: One class (create, edit, delete)

/** What the class sheet's content asks of its host. */
class ClassSheetHandlers(
    val edit: ((ClassForm) -> ClassForm) -> Unit = {},
    val pick: (PlannerChoice) -> Unit = {},
    val type: (String) -> Unit = {},
    val save: () -> Unit = {},
    val askDelete: (Boolean) -> Unit = {},
    val remove: () -> Unit = {},
)

/** «Nueva clase · grupo» / «Editar clase», in its sheet. [close] runs once it may close. */
@Composable
fun ClassSheetHost(sheet: ClassSheet, runner: AdminRunner, close: () -> Unit) {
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
        title = if (sheet.stored == null) "Nueva clase · ${sheet.body.groupName}" else "Editar clase",
        onClose = tryClose,
        canHide = state.status.published != null || !state.dirty && !state.status.saving && !state.status.frozen,
        cancel = if (state.status.published != null) "Cerrar" else "Cancelar",
        cancelEnabled = !state.status.saving,
    ) {
        val published = state.status.published
        if (published != null) {
            PublishedContent(published, close)
        } else {
            ClassSheetContent(
                form = state.form,
                status = state.status,
                stored = sheet.stored != null,
                suggestions = sheet.suggestions,
                people = sheet.body.pickerPeople,
                handlers = ClassSheetHandlers(
                    edit = sheet::edit,
                    pick = sheet::pick,
                    type = sheet::type,
                    save = { runner.act { sheet.save() } },
                    askDelete = sheet::askDelete,
                    remove = { runner.act { sheet.remove() } },
                ),
            )
        }
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** Rol with the group's rosters as suggestions, Fecha, Hora, Título, Tipo, Responsable, Lugar, Notas, Publicada. */
@Composable
fun ColumnScope.ClassSheetContent(
    form: ClassForm,
    status: ClassSheetStatus,
    stored: Boolean,
    suggestions: List<String>,
    people: List<PlannerPerson>,
    handlers: ClassSheetHandlers,
) {
    val locked = status.locked
    val tone = PlannerTone.color(form.group)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PlannerField("Rol (libro)", "Por ejemplo, El Caos Dentro de Mi", form.series, { s -> handlers.edit { it.copy(series = s) } }, 80, disabled = locked)
        if (suggestions.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                suggestions.forEach { s ->
                    PlannerChip(
                        s,
                        modifier = Modifier
                            .clip(CircleShape)
                            .clickable(enabled = !locked, role = Role.Button) { handlers.edit { it.copy(series = s) } }
                            .semantics { contentDescription = "Usar el rol $s" },
                    )
                }
            }
        }
    }
    PlannerDateField("Fecha", form.date, { d -> handlers.edit { it.copy(date = d) } }, disabled = locked)
    PlannerClockField("Hora", form.time, "11:40", { t -> handlers.edit { it.copy(time = t) } }, disabled = locked)
    PlannerField(
        "Título",
        if (form.track == ClassTrack.SinClase) "No hubo clase" else "Por ejemplo, Cap 5",
        form.title,
        { t -> handlers.edit { it.copy(title = t) } },
        80,
        disabled = locked,
    )
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PlannerFieldLabel("Tipo")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ClassTrack.entries.forEach { t ->
                val on = t == form.track
                PlannerPickPill(on, tone, enabled = !locked, onClick = { handlers.edit { it.copy(track = t) } }) {
                    Text(t.label, style = bsBody(15, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = if (on) BS.ink else BS.inkMuted)
                }
            }
        }
        if (form.track == ClassTrack.Corazon) Text(ClassesCopy.CORAZON_HELP, style = bsBody(13), color = BS.inkMuted)
    }
    if (form.track != ClassTrack.SinClase) {
        PersonPickRow(
            label = "Responsable",
            member = form.responsable.member,
            typedName = form.responsable.name,
            storedName = form.responsable.storedName,
            people = people,
            date = form.date,
            allowsTyped = true,
            disabled = locked,
            pick = handlers.pick,
            onType = handlers.type,
        )
    }
    PlannerField("Lugar", "Por ejemplo, Oasis Tepepan", form.place, { t -> handlers.edit { it.copy(place = t) } }, 120, disabled = locked)
    PlannerField("Notas", "", form.notes, { t -> handlers.edit { it.copy(notes = t) } }, 2000, oneLine = false, disabled = locked)
    PlannerPublishedRow(form.published, { p -> handlers.edit { it.copy(published = p) } }, ClassesCopy.PUBLISHED, disabled = locked)
    status.message?.let { PlannerMessage(it, BS.negative) }
    BrandButton(if (status.frozen) "Intentar de nuevo" else "Guardar", handlers.save, busy = status.saving, enabled = !status.saving && !status.settled)
    if (stored && !status.frozen) {
        PlannerDeleteRow("Borrar clase", status.confirmDelete, enabled = !locked, ask = { handlers.askDelete(true) }, confirm = handlers.remove)
    }
}

// MARK: «Nuevo libro» (D4d, D5, A2–A4)

/** What the book's content asks of its host. */
class BookHandlers(
    val edit: ((BookForm) -> BookForm) -> Unit = {},
    val pick: (Int, PlannerChoice) -> Unit = { _, _ -> },
    val type: (Int, String) -> Unit = { _, _ -> },
    val moveUp: (Int) -> Unit = {},
    val remove: (Int) -> Unit = {},
    val add: () -> Unit = {},
    val create: () -> Unit = {},
)

/** «Nuevo libro · grupo», in its sheet. Once «Crear clases» ran, «Cerrar» shows what landed so nobody repeats it. */
@Composable
fun BookSheetHost(sheet: BookSheet, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    var confirmDiscard by remember(sheet) { mutableStateOf(false) }
    LaunchedEffect(state.closed) { if (state.closed) close() }
    val tryClose = {
        if (!state.sending) {
            when (sheet.close()) {
                SheetClose.AskDiscard -> confirmDiscard = true
                SheetClose.Close -> close()
            }
        }
    }
    PlannerSheetFrame(
        title = "Nuevo libro · ${sheet.body.groupName}",
        onClose = tryClose,
        canHide = state.published != null || !state.dirty && !state.sending && !state.frozen,
        cancel = if (state.frozen) "Cerrar" else "Cancelar",
        cancelEnabled = !state.sending,
    ) {
        val published = state.published
        if (published != null) {
            PublishedContent(published, close)
        } else {
            BookFormContent(
                state = state,
                people = sheet.body.pickerPeople,
                peopleNames = sheet.peopleNames,
                handlers = BookHandlers(
                    edit = sheet::edit,
                    pick = sheet::pick,
                    type = sheet::type,
                    moveUp = sheet::moveUp,
                    remove = sheet::remove,
                    add = sheet::addResponsable,
                    create = { runner.act { sheet.create() } },
                ),
            )
        }
    }
    if (confirmDiscard) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmDiscard = false })
}

/** The book's form and the rows it will create (ticked as they land), apart so a test can draw it. */
@Composable
fun ColumnScope.BookFormContent(state: BookSheet.State, people: List<PlannerPerson>, peopleNames: Map<String, String>, handlers: BookHandlers) {
    val form = state.form
    val locked = state.locked
    PlannerField("Libro", "Por ejemplo, El Caos Dentro de Mi", form.series, { s -> handlers.edit { it.copy(series = s) } }, 80, disabled = locked)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        NumberRow("Desde el capítulo", form.firstChapter, 1..999, { n -> handlers.edit { it.copy(firstChapter = n) } }, locked)
        NumberRow("Cuántas clases", form.count, 1..ClassesChecks.MAX_NEW_CLASSES, { n -> handlers.edit { it.copy(count = n) } }, locked)
    }
    PlannerDateField("Primera clase", form.firstDate, { d -> handlers.edit { it.copy(firstDate = d) } }, disabled = locked)
    NumberRow("Cada cuántos días", form.everyDays, 1..60, { n -> handlers.edit { it.copy(everyDays = n) } }, locked)
    PlannerClockField("Hora", form.time, "11:40", { t -> handlers.edit { it.copy(time = t) } }, disabled = locked)
    PlannerField("Lugar", "Por ejemplo, Oasis Tepepan", form.place, { t -> handlers.edit { it.copy(place = t) } }, 120, disabled = locked)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PlannerFieldLabel("Responsables, en el orden en que rotan")
        form.rotation.forEachIndexed { i, p ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${i + 1}.", style = bsBody(15), color = BS.inkDim, textAlign = TextAlign.End, modifier = Modifier.width(22.dp).padding(top = 32.dp))
                Box(Modifier.weight(1f)) {
                    PersonPickRow(
                        label = "Responsable ${i + 1}",
                        member = p.member,
                        typedName = p.name,
                        storedName = null,
                        people = people,
                        date = null,
                        allowsTyped = true,
                        disabled = locked,
                        pick = { handlers.pick(i, it) },
                        onType = { handlers.type(i, it) },
                    )
                }
                if (form.rotation.size > 1) {
                    Column(Modifier.padding(top = 22.dp)) {
                        LineButton(EditIcons.arrowUp, "Subir responsable ${i + 1}", enabled = i > 0 && !locked) { handlers.moveUp(i) }
                        LineButton(EditIcons.minusCircle, "Quitar responsable ${i + 1}", enabled = !locked) { handlers.remove(i) }
                    }
                }
            }
        }
        if (form.rotation.size < ClassesChecks.MAX_NEW_CLASSES) {
            PlannerQuiet("Agregar responsable", handlers.add, icon = LineIcons.plus, enabled = !locked)
        }
    }
    PlannerPublishedRow(form.published, { p -> handlers.edit { it.copy(published = p) } }, ClassesCopy.PUBLISHED, disabled = locked)
    val rows = state.rows
    if (rows.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PlannerFieldLabel(ClassesCopy.willCreate(rows.size))
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.04f)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                rows.forEachIndexed { i, row ->
                    val done = i < state.created
                    Row(
                        Modifier.semantics(mergeDescendants = true) { if (done) stateDescription = "creada" },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (done) {
                            Box(Modifier.size(13.dp).clip(CircleShape).background(BS.positive), contentAlignment = Alignment.Center) {
                                LineIcon(LineIcons.check, 9.dp, BS.base)
                            }
                        } else {
                            Box(Modifier.size(13.dp).border(1.dp, BS.inkDim, CircleShape))
                        }
                        Text(
                            buildAnnotatedString {
                                withStyle(SpanStyle(color = BS.inkMuted)) { append("${ServiceDay.longLabel(row.date)} · ") }
                                withStyle(SpanStyle(color = BS.ink)) { append(row.title) }
                                withStyle(SpanStyle(color = BS.inkMuted)) { append(" · ${ClassesCopy.rowName(row.responsable, peopleNames)}") }
                            },
                            style = bsBody(14),
                        )
                    }
                }
            }
        }
    }
    state.message?.let { PlannerMessage(it, BS.negative) }
    BrandButton(if (state.frozen) "Intentar de nuevo" else "Crear clases", handlers.create, busy = state.sending, enabled = !state.sending)
}

/** A whole number with a field and − / + (the web's numeric inputs). */
@Composable
private fun NumberRow(label: String, value: Int, range: IntRange, onChange: (Int) -> Unit, disabled: Boolean) {
    val shown = value.coerceIn(range.first, range.last)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, style = bsBody(17), color = BS.ink, modifier = Modifier.weight(1f))
        PlannerTextBox(
            value = if (value == 0) "" else "$value",
            onChange = { text -> onChange(text.filter { it in '0'..'9' }.take(3).toIntOrNull() ?: 0) },
            placeholder = "",
            description = label,
            disabled = disabled,
            numbers = true,
            textAlign = TextAlign.End,
            modifier = Modifier.width(72.dp),
        )
        LineButton(LineIcons.minus, "Menos: $label", enabled = !disabled && shown > range.first) { onChange(shown - 1) }
        LineButton(LineIcons.plus, "Más: $label", enabled = !disabled && shown < range.last) { onChange(shown + 1) }
    }
}

// MARK: «Recorrer» (D3, D4e)

/** «No hubo clase: recorrer»: the server's preview, then one shift. */
@Composable
fun ShiftSheetHost(sheet: ShiftSheet, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    LaunchedEffect(sheet) { runner.act { sheet.load() } }
    LaunchedEffect(state.closed) { if (state.closed) close() }
    PlannerSheetFrame("No hubo clase: recorrer", onClose = { if (!state.sending) close() }, canHide = !state.sending, cancelEnabled = !state.sending) {
        ShiftContent(sheet.card, state, confirm = { runner.act { sheet.confirm() } }, retry = { runner.act { sheet.load() } })
    }
}

/** The preview: what moves where, a collision warning, «Recorrer». Apart so a test can draw it. */
@Composable
fun ColumnScope.ShiftContent(card: ClassCard, state: ShiftSheet.State, confirm: () -> Unit, retry: () -> Unit) {
    when (val preview = state.preview) {
        null -> Box(Modifier.fillMaxWidth().semantics { contentDescription = "Calculando el rol" }) { AdminSpinner() }
        is PlannerRead.Loaded -> {
            val p = preview.body
            Text(ClassesCopy.shiftLead(card.date, p.moves.size), style = bsBody(16), color = BS.ink)
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.04f)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                p.moves.forEach { m ->
                    Text(
                        buildAnnotatedString {
                            withStyle(SpanStyle(color = BS.ink)) { append(m.title ?: "Clase") }
                            withStyle(SpanStyle(color = BS.inkMuted)) { append(": ${ServiceDay.longLabel(m.from)} → ${ServiceDay.longLabel(m.to)}") }
                        },
                        style = bsBody(15),
                    )
                }
            }
            ClassesCopy.collisions(p.collisions)?.let { PlannerMessage(it, BS.warning) }
            Text(ClassesCopy.SHIFT_UNDO, style = bsBody(13), color = BS.inkDim)
            state.message?.let { PlannerMessage(it, BS.negative) }
            if (p.rev == null) PlannerNoRevNote() else BrandButton("Recorrer", confirm, busy = state.sending, enabled = !state.sending)
        }
        PlannerRead.Gone -> PlannerMessage(ClassesCopy.GONE, BS.negative)
        is PlannerRead.NotAllowed -> PlannerMessage(preview.line, BS.negative)
        PlannerRead.Unavailable -> PlannerMessage(JovenesCopy.UNAVAILABLE, BS.negative)
        PlannerRead.Failed -> {
            PlannerMessage(ClassesCopy.FAILED, BS.negative)
            PlannerQuiet("Intentar de nuevo", retry)
        }
    }
}

// MARK: «Cambiar con…» (D4f)

/** «Cambiar con…»: the roster's other open classes; pick one, «Cambiar». */
@Composable
fun SwapSheetHost(sheet: SwapSheet, runner: AdminRunner, close: () -> Unit) {
    val state by sheet.state.collectAsState()
    LaunchedEffect(state.closed) { if (state.closed) close() }
    PlannerSheetFrame("Cambiar con…", onClose = { if (!state.sending) close() }, canHide = !state.sending, cancelEnabled = !state.sending) {
        SwapContent(sheet.card, sheet.candidates, state, choose = sheet::choose, confirm = { runner.act { sheet.confirm() } })
    }
}

/** Who teaches when, the candidates to tap, «Cambiar». Apart so a test can draw it. */
@Composable
fun ColumnScope.SwapContent(card: ClassCard, candidates: List<ClassCard>, state: SwapSheet.State, choose: (ClassCard) -> Unit, confirm: () -> Unit) {
    Text(ClassesCopy.swapLead(card), style = bsBody(16), color = BS.ink)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        candidates.forEach { c ->
            val on = state.chosen?.token == c.token
            val shape = RoundedCornerShape(14.dp)
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(enabled = !state.sending, role = Role.RadioButton, onClick = felt(Haptic.Pick) { choose(c) })
                    .clip(shape)
                    .background(if (on) BS.accent.copy(alpha = 0.08f) else BS.card)
                    .border(if (on) 1.5.dp else 1.dp, if (on) BS.accent else BS.ink.copy(alpha = 0.12f), shape)
                    .semantics(mergeDescendants = true) {
                        selected = on
                        contentDescription = "${ServiceDay.longLabel(c.date)}, ${c.heading}, ${c.responsable?.name ?: "sin responsable"}"
                    }
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ToneLeaf(c.date, PlannerTone.color(c.form.group))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(c.heading, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    Text(c.responsable?.name ?: "Sin responsable", style = bsBody(14), color = BS.inkMuted)
                }
                if (on) {
                    Box(Modifier.size(22.dp).brandFill(CircleShape), contentAlignment = Alignment.Center) { LineIcon(LineIcons.check, 12.dp, BS.onBrand) }
                } else {
                    Box(Modifier.size(22.dp).border(1.5.dp, BS.inkDim, CircleShape))
                }
            }
        }
    }
    state.message?.let { PlannerMessage(it, BS.negative) }
    BrandButton("Cambiar", confirm, busy = state.sending, enabled = !state.sending && state.chosen != null)
}
