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
import com.owtbackstage.app.ui.MonthConfirmContent
import com.owtbackstage.app.ui.MonthDeletesContent
import com.owtbackstage.app.ui.MonthEditBar
import com.owtbackstage.app.ui.MonthEditBody
import com.owtbackstage.app.ui.MonthEditHandlers
import com.owtbackstage.app.ui.MonthEditHeader
import com.owtbackstage.app.ui.MonthFairnessContent
import com.owtbackstage.app.ui.MonthPersonContent
import com.owtbackstage.app.ui.MonthPlanBar
import com.owtbackstage.app.ui.MonthPlanContent
import com.owtbackstage.app.ui.MonthResultBanner
import com.owtbackstage.app.ui.MonthServicePage
import com.owtbackstage.app.ui.MonthSwapContent
import com.owtbackstage.app.ui.MonthTargetsContent
import com.owtbackstage.app.ui.TeamCandidateContent
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.MonthApplyOutcome
import com.owtbackstage.core.MonthCheckAnswer
import com.owtbackstage.core.MonthCheckOutcome
import com.owtbackstage.core.MonthCreateOutcome
import com.owtbackstage.core.MonthDeleteOutcome
import com.owtbackstage.core.MonthDeletesCheckOutcome
import com.owtbackstage.core.MonthDeletesSheet
import com.owtbackstage.core.MonthEdit
import com.owtbackstage.core.MonthEditController
import com.owtbackstage.core.MonthEditViews
import com.owtbackstage.core.MonthFairnessOutcome
import com.owtbackstage.core.MonthFairnessSheet
import com.owtbackstage.core.MonthHeader
import com.owtbackstage.core.MonthLens
import com.owtbackstage.core.MonthPersonOpen
import com.owtbackstage.core.MonthPlanSpecial
import com.owtbackstage.core.MonthPlanState
import com.owtbackstage.core.MonthRegisterOutcome
import com.owtbackstage.core.MonthSaveOutcome
import com.owtbackstage.core.MonthSolveOutcome
import com.owtbackstage.core.MonthStep
import com.owtbackstage.core.MonthSwapOutcome
import com.owtbackstage.core.MonthSwapSheet
import com.owtbackstage.core.TeamEditController
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * «Generar mes» and «Editar mes» drawn to PNG (Roborazzi on Robolectric), as PlannerScreenshotTest does for the planners:
 * the form, the solver's wait, the plan, the create done; the month in its three lenses with a draft and its bar, a
 * service's page, and the sheets (a seat's candidates, a person, «¿A dónde va?», «Intercambiar», «Limpiar mes»,
 * «Equidad», the save's confirmation). Fed from native/contract's month-plan-bodies.json and month-edit-bodies.json, the
 * fixtures the core tests read; nothing is read from Backstage. The sheets' contents are drawn without the bottom
 * sheet's window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class MonthScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(java.io.File("../../contract/$name").readText()).jsonObject

    private fun bytes(e: JsonElement?): ByteArray = e!!.toString().encodeToByteArray()

    /** The screen's colour under a column of content. */
    @Composable
    private fun Page(content: @Composable ColumnScope.() -> Unit) {
        Column(Modifier.fillMaxWidth().background(BS.base), content = content)
    }

    /** A sheet's content as its frame lays it out: 16dp in, 14dp apart. */
    @Composable
    private fun Sheet(content: @Composable ColumnScope.() -> Unit) {
        Column(
            Modifier.fillMaxWidth().background(BS.base).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }

    // «Generar mes»

    private val plan: JsonObject by lazy { contract("month-plan-bodies.json")["door"]!!.jsonObject }

    private fun solve(key: String): MonthSolveOutcome = MonthSolveOutcome.from(200, bytes(plan[key]))

    private fun applied(key: String): MonthApplyOutcome = MonthApplyOutcome.from(200, bytes(plan[key]))

    /** The form for January 2099 (the fixture's month), seen in December 2098, with a special and a Saturday out. */
    private fun form(): MonthPlanState = MonthPlanState("2098-12").also { state ->
        state.form = state.form.add(MonthPlanSpecial("2099-01-06", "Reyes", countsForFairness = true)).toggle("2099-01-10")
    }

    /** The contract's stored plan. */
    private fun planned(): MonthPlanState = MonthPlanState("2098-12").also { state ->
        val ticket = state.beginSolve()!!
        state.solveLanded(solve("solveStored"), ticket.ticket)
    }

    @Composable
    private fun PlanPage(state: MonthPlanState, stored: Set<String> = emptySet()) {
        Page {
            MonthPlanContent(state, stored, emptyMap(), act = {}, openFolds = true)
            MonthPlanBar(state) {}
        }
    }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun generateForm() = shot("95-generar-mes") { PlanPage(form(), stored = setOf("2099-01-04")) }

    @Test
    fun generateWaiting() = shot("96-generar-mes-esperando") {
        val state = form().also { it.beginSolve() }
        PlanPage(state)
    }

    @Test
    @Config(qualifiers = "+h2200dp")
    fun generateProposal() = shot("97-generar-mes-propuesta") { PlanPage(planned()) }

    @Test
    @Config(qualifiers = "+h2200dp")
    fun generateCreated() = shot("98-generar-mes-creado") {
        val state = planned().also {
            it.beginCreate()
            it.createLanded(applied("applyComplete"))
        }
        PlanPage(state)
    }

    // «Editar mes»

    private val month: JsonObject by lazy { contract("month-edit-bodies.json") }
    private val today = "2026-11-01"

    /** A controller whose doors answer with the contract's goldens. */
    private fun controller(): MonthEditController = MonthEditController(
        today,
        MonthEditController.Calls(
            check = { MonthCheckOutcome.from(200, bytes(month["checkAnswer"])) },
            save = { MonthSaveOutcome.Unknown(emptyList()) },
            create = { MonthCreateOutcome.Unknown },
            swap = { MonthSwapOutcome.Unknown },
            deletesCheck = { MonthDeletesCheckOutcome.from(200, bytes(month["deletesCheckAnswer"])) },
            delete = { MonthDeleteOutcome.RepeatSame },
            fairness = { MonthFairnessOutcome.from(200, bytes(month["fairnessAnswer"])) },
            register = { MonthRegisterOutcome.Unknown },
            changed = { },
        ),
        pause = { },
    )

    /** The contract's check body as the admin's steps: one step per edit, as the screens make them. */
    private val steps: List<MonthStep> by lazy {
        month["checkBody"]!!.jsonObject["edits"]!!.jsonArray.map { wire ->
            val edit = editOf(wire.jsonObject)
            val kind = when {
                edit is MonthEdit.Row -> MonthStep.Kind.Row
                edit is MonthEdit.Header && edit.header.date != null -> MonthStep.Kind.Date
                edit is MonthEdit.Header -> MonthStep.Kind.Header
                else -> MonthStep.Kind.Seat
            }
            MonthStep(kind, listOf(edit))
        }
    }

    /** One wire edit as the screens build it (`MonthEdit.from` reads only the ops a lookup answers with). */
    private fun editOf(wire: JsonObject): MonthEdit {
        fun text(key: String) = wire[key]!!.jsonPrimitive.content
        return when (text("op")) {
            "row" -> MonthEdit.Row(text("kind"), text("label"))
            "header" -> MonthEdit.Header(
                MonthHeader(text("service"), date = wire["date"]?.jsonPrimitive?.content, confirms = wire["confirms"]?.jsonArray.orEmpty()),
            )
            else -> MonthEdit.from(wire)!!
        }
    }

    /** November with the contract's draft checked and landed. */
    private fun drafted(): MonthEditController = controller().also { runBlocking { it.check(steps) } }

    private fun lookup(name: String): MonthCheckAnswer {
        val entry = month["lookups"]!!.jsonArray.map { it.jsonObject }.first { it["name"]!!.jsonPrimitive.content == name }
        return BackstageJson.decodeFromJsonElement(MonthCheckAnswer.serializer(), entry["answer"]!!)
    }

    @Composable
    private fun MonthPage(controller: MonthEditController, lens: MonthLens) {
        val st = controller.state.value
        Page {
            MonthEditHeader(
                months = controller.months.map { it to controller.monthLabel(it) },
                month = st.month,
                lens = lens,
                highlight = null,
                actionsEnabled = true,
                onMonth = {},
                onLens = {},
                clearHighlight = {},
                onActions = {},
            )
            Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                MonthResultBanner(st.edit, st.info, dismiss = {}) {}
                MonthEditBody(st, today, controller.monthLabel(st.month), lens, emptyMap(), MonthEditHandlers())
            }
            if (st.showsBar) MonthEditBar(st.edit, undo = {}, discard = {}, save = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1900dp")
    fun editMonth() = shot("99-editar-mes") { MonthPage(drafted(), MonthLens.Servicios) }

    @Test
    @Config(qualifiers = "+h1200dp")
    fun editAdd() = shot("100-editar-mes-agregar") {
        val candidates = lookup("seat").candidates
        val board = drafted().state.value.edit.board!!
        val seat = board.service("sun15")!!.seats.first { it.row == "bgv" }
        Page {
            TeamCandidateContent(
                seat = TeamEditController.SeatSheet(seat.row, seat.label, 1, seat.members.map { it.token }.toSet(), candidates = candidates),
                dayLine = "Domingo 15 nov",
                pick = {},
                close = {},
            )
        }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun editPerson() = shot("101-editar-mes-cambiar") {
        val controller = drafted()
        val edit = controller.state.value.edit
        val service = edit.board!!.service("sun15")!!
        val seat = service.seats.first { it.row == "lead" }
        val open = MonthPersonOpen(service, seat, seat.members.first())
        Sheet {
            MonthPersonContent(
                open = open,
                entering = false,
                count = MonthEditViews.personCount(edit, open.member.token, controller.monthLabel(controller.month)),
                photos = emptyMap(),
                change = {},
                exchange = { _, _ -> },
                moveElsewhere = {},
                seeInMonth = {},
                remove = {},
            )
        }
    }

    @Test
    fun editDeletes() = shot("102-editar-mes-borrar") {
        val controller = drafted()
        val sheet = MonthDeletesSheet(controller).also { runBlocking { it.runCheck() } }
        Sheet {
            MonthDeletesContent(sheet.title(), sheet.state.value, sheet.action, {}, {}, {}, {}, {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun editFairness() = shot("103-editar-mes-equidad") {
        val controller = controller().also { runBlocking { it.check(emptyList()) } }
        val sheet = MonthFairnessSheet(controller).also { runBlocking { it.read() } }
        Sheet {
            MonthFairnessContent(sheet, sheet.state.value, emptyMap(), sheet.canRegister, register = {}, retry = {}, selectTab = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun editSave() = shot("104-editar-mes-guardar") {
        val controller = drafted()
        Sheet { MonthConfirmContent(controller.state.value.edit, controller.monthLabel(controller.month), save = {}, keepEditing = {}) }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun editPlaces() = shot("105-editar-mes-lugares") { MonthPage(drafted(), MonthLens.Lugares) }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun editPeople() = shot("106-editar-mes-personas") { MonthPage(drafted(), MonthLens.Personas) }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun editService() = shot("107-editar-mes-servicio") {
        val controller = drafted()
        val st = controller.state.value
        Page {
            Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 32.dp)) {
                MonthServicePage(st, "sun15", today, emptyMap(), MonthEditHandlers())
            }
            MonthEditBar(st.edit, undo = {}, discard = {}, save = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun editSwap() = shot("108-editar-mes-intercambiar") {
        val controller = controller().also { runBlocking { it.check(emptyList()) } }
        val sheet = MonthSwapSheet(controller, "sun1").also { it.toggle("sun8") }
        Sheet { MonthSwapContent(controller.monthLabel(controller.month), sheet, sheet.state.value, swap = {}, reload = {}) }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun editTargets() = shot("109-editar-mes-a-donde") {
        val controller = drafted()
        val edit = controller.state.value.edit
        val service = edit.board!!.service("esp18")!!
        val seat = service.seats.first { it.row == "coro" }
        val open = MonthPersonOpen(service, seat, seat.members.first())
        val targets = lookup("targets").targets.orEmpty()
        Sheet {
            MonthTargetsContent(
                open = open,
                rows = MonthEditViews.targets(open, targets).map { it to MonthEditViews.targetRow(edit, open, it) },
                move = { _, _, _ -> },
            )
        }
    }
}
