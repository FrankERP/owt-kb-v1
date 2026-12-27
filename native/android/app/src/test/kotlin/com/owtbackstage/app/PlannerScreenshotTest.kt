package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.BookFormContent
import com.owtbackstage.app.ui.BookHandlers
import com.owtbackstage.app.ui.ClassSheetContent
import com.owtbackstage.app.ui.ClassSheetHandlers
import com.owtbackstage.app.ui.GroupMeetingContent
import com.owtbackstage.app.ui.JovenesClassesContent
import com.owtbackstage.app.ui.JovenesPlannerContent
import com.owtbackstage.app.ui.KidsAvailabilityHandlers
import com.owtbackstage.app.ui.KidsAvailabilitySection
import com.owtbackstage.app.ui.KidsPairHandlers
import com.owtbackstage.app.ui.KidsPairSheetContent
import com.owtbackstage.app.ui.KidsPlannerContent
import com.owtbackstage.app.ui.KidsSaveBar
import com.owtbackstage.app.ui.KidsSeatPickerContent
import com.owtbackstage.app.ui.MeetingSheetHandlers
import com.owtbackstage.app.ui.PersonPickerContent
import com.owtbackstage.app.ui.PlannerSheetHeader
import com.owtbackstage.app.ui.ProgramEditorContent
import com.owtbackstage.app.ui.ProgramEditorHandlers
import com.owtbackstage.app.ui.SaturdayMeetingContent
import com.owtbackstage.app.ui.ShiftContent
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.BookForm
import com.owtbackstage.core.BookSheet
import com.owtbackstage.core.ClassPick
import com.owtbackstage.core.ClassSheetStatus
import com.owtbackstage.core.ClassesBody
import com.owtbackstage.core.JovenesClassesPhase
import com.owtbackstage.core.JovenesClassesState
import com.owtbackstage.core.JovenesPlannerPhase
import com.owtbackstage.core.JovenesPlannerState
import com.owtbackstage.core.KidsAvailability
import com.owtbackstage.core.KidsAwayEdit
import com.owtbackstage.core.KidsBoard
import com.owtbackstage.core.KidsPairDraft
import com.owtbackstage.core.KidsPairSheet
import com.owtbackstage.core.KidsPlannerBody
import com.owtbackstage.core.KidsPlannerPhase
import com.owtbackstage.core.KidsPlannerState
import com.owtbackstage.core.KidsProposal
import com.owtbackstage.core.KidsSeat
import com.owtbackstage.core.KidsSection
import com.owtbackstage.core.PlannerBody
import com.owtbackstage.core.PlannerChoice
import com.owtbackstage.core.PlannerForm
import com.owtbackstage.core.PlannerProgram
import com.owtbackstage.core.PlannerRead
import com.owtbackstage.core.PlannerSection
import com.owtbackstage.core.PlannerSheetStatus
import com.owtbackstage.core.ProgramEditor
import com.owtbackstage.core.ProgramOrder
import com.owtbackstage.core.ShiftPreview
import com.owtbackstage.core.ShiftSheet
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * «Planear Kids» and «Planear Jóvenes» drawn to PNG (Roborazzi on Robolectric), as AdminEditsScreenshotTest does for the
 * admin edits: the Kids month with a proposal and an unsaved seat, a pair, a volunteer's days, the seat picker; the
 * Jóvenes month, the Saturday and group sheets, the program editor, «Clases», a class, «Nuevo libro», «Recorrer» and the
 * person picker. Fed from the native/contract fixtures the core tests read; nothing is read from Backstage. The sheets'
 * contents are drawn under their header, without the bottom sheet's window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PlannerScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(java.io.File("../../contract/$name").readText()).jsonObject

    private fun <T> decode(serializer: KSerializer<T>, element: JsonElement?): T = BackstageJson.decodeFromJsonElement(serializer, element!!)

    /** A fixture's `{status, body}` entry's body. */
    private fun body(file: String, key: String): JsonElement? = contract(file)[key]?.jsonObject?.get("body")

    /** A sheet's header and its content, on the screen's colour. */
    @Composable
    private fun Sheet(title: String, content: @Composable ColumnScope.() -> Unit) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            PlannerSheetHeader(title)
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(20.dp), content = content)
        }
    }

    // «Planear Kids»

    private val kidsBody: KidsPlannerBody by lazy { decode(KidsPlannerBody.serializer(), contract("kids-bodies.json")["planner"]) }
    private val kidsProposal: KidsProposal by lazy { decode(KidsProposal.serializer(), contract("kids-bodies.json")["proposal"]) }

    /** The contract's month after «Generar mes» (option 1, a worship overlap, a seat the generator missed). */
    private val proposedBoard: KidsBoard by lazy { KidsBoard(kidsBody).adopt(kidsProposal, fresh = true).board }

    @Test
    @Config(qualifiers = "+h2600dp")
    fun kidsPlanner() = shot("81-kids-planear") {
        val board = proposedBoard
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsPlannerContent(
                state = KidsPlannerState(phase = KidsPlannerPhase.Loaded, board = board, month = board.month),
                view = board.view,
                section = KidsSection.Sundays,
                onSection = {},
                availability = null,
                act = {},
            )
            KidsSaveBar(board.dirtyDates.size, saving = false, enabled = true) {}
        }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun kidsPair() = shot("82-kids-pareja") {
        // «Vero y Anel» with its second member changed to Luis: the warning for published Sundays shows.
        val pair = kidsBody.pairs.first { it.id == "aB2" }
        val draft = KidsPairDraft.edit(pair).copy(second = "oTkoUkjNaMpeb-3zxCKfDw")
        Sheet("Editar pareja") {
            KidsPairSheetContent(KidsPairSheet.State(draft), kidsBody, KidsPairHandlers())
        }
    }

    @Test
    fun kidsAvailability() = shot("83-kids-disponibilidad") {
        // Anita's stored day (the 20th) and one more marked on screen (the 24th): «Guardar •».
        val edit = KidsAwayEdit("Xx6eOcnsLxOSx1YsNn3l0w", listOf("2026-12-20")).toggle("2026-12-24")
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp)) {
            KidsAvailabilitySection(KidsAvailability.State(edit = edit, month = "2026-12"), kidsBody.people, kidsBody.today, KidsAvailabilityHandlers())
        }
    }

    @Test
    fun kidsSeatPicker() = shot("92-kids-asiento") {
        val board = proposedBoard
        val view = board.view
        val seat = view.seat("2026-12-06", KidsSeat.Ensenanza)!!
        Sheet("${seat.seat.label} · Domingo 6 de diciembre") {
            KidsSeatPickerContent(seat, view.monthLoad, seat.assignedPairId?.let(board::pairName)) {}
        }
    }

    // «Planear Jóvenes»

    private val plannerBody: PlannerBody by lazy { decode(PlannerBody.serializer(), body("jovenes-planner-bodies.json", "adminPlanner")) }
    private val program: PlannerProgram by lazy { decode(PlannerProgram.serializer(), body("jovenes-planner-bodies.json", "program")) }
    private val classesBody: ClassesBody by lazy { decode(ClassesBody.serializer(), body("jovenes-classes-bodies.json", "classes")) }
    private val shiftPreview: ShiftPreview by lazy { decode(ShiftPreview.serializer(), body("jovenes-classes-bodies.json", "shiftPreview")) }

    @Test
    @Config(qualifiers = "+h2300dp")
    fun jovenesPlanner() = shot("84-jovenes-planear") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesPlannerContent(JovenesPlannerState(JovenesPlannerPhase.Loaded(plannerBody)), PlannerSection.Saturday, {}, null, {})
        }
    }

    @Test
    @Config(qualifiers = "+h1700dp")
    fun jovenesSaturday() = shot("85-jovenes-sabado") {
        val card = plannerBody.saturdays.first { it.date == "2026-12-12" }.meetings.first()
        val form = (card.form as PlannerForm.Saturday).form
        Sheet("Editar reunión") {
            SaturdayMeetingContent(form, PlannerSheetStatus(confirmDelete = true), card, plannerBody.people, sameDay = false, handlers = MeetingSheetHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun jovenesGroup() = shot("86-jovenes-grupo") {
        val card = plannerBody.groupMeetings.first()
        val form = (card.form as PlannerForm.Group).form
        Sheet("Editar reunión de grupo") {
            GroupMeetingContent(form, PlannerSheetStatus(), card, plannerBody.viewer.groups, losing = false, handlers = MeetingSheetHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h1700dp")
    fun jovenesProgram() = shot("87-jovenes-programa") {
        val state = ProgramEditor.State(phase = ProgramEditor.Phase.Loaded, program = program, lines = program.lines, opened = program.lines, order = ProgramOrder.opened(program), openedOrder = ProgramOrder.opened(program))
        Sheet("Programa") {
            ProgramEditorContent(state, ProgramEditorHandlers(), fillForOthers = {}, plannerPeople = plannerBody.people)
        }
    }

    @Test
    @Config(qualifiers = "+h1900dp")
    fun jovenesClasses() = shot("88-jovenes-clases") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp)) {
            JovenesClassesContent(JovenesClassesState(phase = JovenesClassesPhase.Loaded(classesBody), showPast = true)) {}
        }
    }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun jovenesClass() = shot("89-jovenes-clase") {
        val card = classesBody.rosters.first().months.first().classes.first()
        Sheet("Editar clase") {
            ClassSheetContent(card.form, ClassSheetStatus(), stored = true, suggestions = emptyList(), people = classesBody.pickerPeople, handlers = ClassSheetHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h1900dp")
    fun jovenesBook() = shot("90-jovenes-libro") {
        // Two responsables in rotation, the first three of six classes already stored (a retry after a stop).
        val form: BookForm = classesBody.newBook.copy(
            series = "Romanos",
            count = 6,
            rotation = listOf(ClassPick(member = "U4FjDQKEtLjAhhoRcpHrww"), ClassPick(name = "Todos")),
        )
        val state = BookSheet.State(form = form, opened = classesBody.newBook, created = 3, message = "Se crearon 3 de 6. No se pudo guardar. Intenta de nuevo.")
        Sheet("Nuevo libro · ${classesBody.groupName}") {
            BookFormContent(state, classesBody.pickerPeople, classesBody.people.associate { it.token to it.name }, BookHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h1000dp")
    fun jovenesShift() = shot("91-jovenes-recorrer") {
        val card = classesBody.rosters.first().months.first().classes.first()
        Sheet("No hubo clase: recorrer") {
            ShiftContent(card, ShiftSheet.State(preview = PlannerRead.Loaded(shiftPreview)), confirm = {}, retry = {})
        }
    }

    @Test
    fun personPicker() = shot("93-jovenes-persona") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            PersonPickerContent(
                title = "Encargado",
                people = plannerBody.people,
                date = "2026-12-12",
                current = PlannerChoice.Member("Wql439QmJG-AaMpvWKGyTQ"),
                unknownName = null,
                allowsTyped = true,
                query = "",
                onQuery = {},
                choose = {},
                close = {},
            )
        }
    }

    @Test
    @Config(qualifiers = "+h2300dp")
    fun jovenesPlannerLight() = shot("94-jovenes-planear-claro", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesPlannerContent(JovenesPlannerState(JovenesPlannerPhase.Loaded(plannerBody)), PlannerSection.Groups, {}, null, {})
        }
    }
}
