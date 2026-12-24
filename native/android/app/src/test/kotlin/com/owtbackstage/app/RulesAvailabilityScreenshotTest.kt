package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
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
import com.owtbackstage.app.ui.RulesBarContent
import com.owtbackstage.app.ui.RulesContent
import com.owtbackstage.app.ui.RulesCountContent
import com.owtbackstage.app.ui.RulesGroupContent
import com.owtbackstage.app.ui.RulesListsContent
import com.owtbackstage.app.ui.RulesPairContent
import com.owtbackstage.app.ui.RulesPersonContent
import com.owtbackstage.app.ui.RulesPickerContent
import com.owtbackstage.app.ui.RulesQuiet
import com.owtbackstage.app.ui.RulesReviewContent
import com.owtbackstage.app.ui.RulesReviewFoot
import com.owtbackstage.app.ui.RulesSheetFoot
import com.owtbackstage.app.ui.RulesSheetHeader
import com.owtbackstage.app.ui.TeamAvailabilityConfirmContent
import com.owtbackstage.app.ui.TeamAvailabilityConfirmFoot
import com.owtbackstage.app.ui.TeamAvailabilityConflicts
import com.owtbackstage.app.ui.TeamAvailabilityDates
import com.owtbackstage.app.ui.TeamAvailabilityHeader
import com.owtbackstage.app.ui.TeamAvailabilityOptionsContent
import com.owtbackstage.app.ui.TeamAvailabilityPeople
import com.owtbackstage.app.ui.TeamAvailabilityServiceContent
import com.owtbackstage.app.ui.TeamAvailabilitySheetFoot
import com.owtbackstage.app.ui.TeamCapsuleButton
import com.owtbackstage.core.AvailabilityController
import com.owtbackstage.core.AvailabilityCopy
import com.owtbackstage.core.AvailabilityLens
import com.owtbackstage.core.AvailabilityReadOutcome
import com.owtbackstage.core.AvailabilityScreen
import com.owtbackstage.core.AvailabilitySweepOutcome
import com.owtbackstage.core.AvailabilityWriteOutcome
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.RuleAmount
import com.owtbackstage.core.RuleBalance
import com.owtbackstage.core.RuleKey
import com.owtbackstage.core.RulePattern
import com.owtbackstage.core.RuleToggle
import com.owtbackstage.core.RuleValue
import com.owtbackstage.core.RulesCheckOutcome
import com.owtbackstage.core.RulesController
import com.owtbackstage.core.RulesCountEditor
import com.owtbackstage.core.RulesGroupSheet
import com.owtbackstage.core.RulesListsEdit
import com.owtbackstage.core.RulesPairSheet
import com.owtbackstage.core.RulesPersonSheet
import com.owtbackstage.core.RulesReadOutcome
import com.owtbackstage.core.RulesSaveOutcome
import com.owtbackstage.core.RulesView
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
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
 * «Reglas del planeador» and «Disponibilidad del equipo» drawn to PNG (Roborazzi on Robolectric), as
 * PlannerScreenshotTest does for the planners: R1 as read and with a draft and its bar, R2 with a tick not yet handed
 * over, a person's sheet and its «¿Cuántas veces al mes?» step, a pair, a group, the picker, S4; the three lenses, «Otras
 * opciones», a service and «Aplicar de todos modos». Fed from native/contract's rules-bodies.json and
 * availability-bodies.json through the real controllers (their calls answer with those bodies); nothing is read from
 * Backstage. The sheets' contents are drawn under their header, without the bottom sheet's window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class RulesAvailabilityScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(java.io.File("../../contract/$name").readText()).jsonObject

    private fun bytes(element: JsonElement?): ByteArray = element!!.toString().encodeToByteArray()

    /** The screen's colour under whatever is drawn. */
    @Composable
    private fun Page(content: @Composable ColumnScope.() -> Unit) {
        Column(Modifier.fillMaxWidth().background(BS.base), content = content)
    }

    /** A sheet's body as the frame lays it out: 16dp in, 22dp between sections. */
    @Composable
    private fun SheetBody(horizontal: Int = 16, spacing: Int = 22, content: @Composable ColumnScope.() -> Unit) {
        Column(Modifier.fillMaxWidth().padding(start = horizontal.dp, end = horizontal.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(spacing.dp), content = content)
    }

    // «Reglas del planeador»

    private val rules: JsonObject by lazy { contract("rules-bodies.json") }

    /** Diego Bat no longer sings: the golden's one key the draft cannot send. */
    private val blockedPkey = "_yTw6-8L-EglP8Ur"

    private fun pattern(raw: JsonElement?): RulePattern {
        val p = raw!!.jsonObject
        return RulePattern(p["day"]!!.jsonPrimitive.content, p["seat"]!!.jsonPrimitive.content)
    }

    /** The golden draft's entries as keys and values (core's RulesTest reads them the same way). */
    private fun goldenChanges(withBlocked: Boolean): Map<RuleKey, RuleValue> {
        val out = LinkedHashMap<RuleKey, RuleValue>()
        for (entry in rules["draft"]!!.jsonArray) {
            val k = entry.jsonObject["key"]!!.jsonObject
            val v = entry.jsonObject["value"]!!.jsonObject
            val pkey = k["pkey"]?.jsonPrimitive?.contentOrNull ?: ""
            if (!withBlocked && pkey == blockedPkey) continue
            val key: RuleKey = when (k["kind"]!!.jsonPrimitive.content) {
                "pool" -> RuleKey.Pool(k["list"]!!.jsonPrimitive.content, pkey)
                "never" -> RuleKey.Never(pkey, pattern(k["pattern"]))
                "week" -> RuleKey.Week(pkey, k["week"]!!.jsonPrimitive.int, pattern(k["pattern"]))
                "count" -> RuleKey.Count(pkey, pattern(k["pattern"]), k["limit"]!!.jsonPrimitive.content)
                "cadence" -> RuleKey.Cadence(pkey)
                "balance" -> RuleKey.Balance(pkey)
                "pair" -> {
                    val keys = k["pkeys"]!!.jsonArray.map { it.jsonPrimitive.content }
                    RuleKey.pair(keys[0], keys[1], pattern(k["pattern"]))
                }
                else -> RuleKey.group(k["pkeys"]!!.jsonArray.map { it.jsonPrimitive.content }, pattern(k["pattern"]))
            }
            val value: RuleValue = when {
                v["on"]?.jsonPrimitive?.booleanOrNull != null -> RuleValue.Flag(v["on"]!!.jsonPrimitive.booleanOrNull!!)
                v["value"]?.jsonPrimitive?.intOrNull != null -> RuleValue.Amount(RuleAmount.Value(v["value"]!!.jsonPrimitive.int))
                v["minus"]?.jsonPrimitive?.intOrNull != null -> RuleValue.Amount(RuleAmount.Minus(v["minus"]!!.jsonPrimitive.int))
                v["none"] != null -> RuleValue.Amount(null)
                else -> RuleValue.Balance(if (v["balance"]?.jsonPrimitive?.contentOrNull == "exempt") RuleBalance.Exempt else RuleBalance.Plain)
            }
            out[key] = value
        }
        return out
    }

    /**
     * The real controller over the contract: the read, and the check's answer on the same `rev` (so it stands). With
     * [draft], the golden draft is committed as one «Listo» ([withBlocked]: with Diego Bat's key, which keeps the save shut).
     */
    private fun rulesController(draft: Boolean, withBlocked: Boolean = false): RulesController {
        val read = RulesReadOutcome.from(200, bytes(rules["readAnswer"]))
        val checked = (RulesCheckOutcome.from(200, bytes(rules["checkAnswer"])) as RulesCheckOutcome.Changed).result
        val controller = RulesController(
            RulesController.Calls(
                read = { read },
                check = { RulesCheckOutcome.Changed(checked.copy(rev = "rev-1")) },
                save = { _, _ -> RulesSaveOutcome.Unknown },
            ),
            now = { 0L },
        )
        runBlocking {
            controller.load()
            if (draft) controller.commit(goldenChanges(withBlocked), null)
        }
        return controller
    }

    private val readState: RulesController.State by lazy { rulesController(draft = false).state.value }
    private val base: RulesView by lazy { readState.base!! }
    private fun pkey(name: String): String = base.voices.first { it.name == name }.pkey

    @Test
    @Config(qualifiers = "+h1800dp")
    fun rules() = shot("110-reglas") {
        Page { RulesContent(readState, base, query = "", onQuery = {}, onlyChanged = false, onOnlyChanged = {}, act = {}) }
    }

    @Test
    @Config(qualifiers = "+h1700dp")
    fun rulesPerson() = shot("111-reglas-persona") {
        // Gali's card as read: «Nunca en sábado», «Semana 3 libre» and two numbers.
        val model = RulesPersonSheet.open(pkey("Gali"), readState, base)
        Page {
            RulesSheetHeader("Reglas de", model.name(base), model.name(base), base.photo(model.pkey)) {}
            SheetBody {
                RulesPersonContent(readState, base, model, onEdit = {}, openCount = {}, openWeek = {}, confirmClear = false, onClear = {})
            }
            RulesSheetFoot(model.footNote(readState, base), done = "Listo", enabled = model.canCommit(readState, base), commit = {}, cancel = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun rulesPair() = shot("112-reglas-pareja") {
        val pair = base.pairs.first { it.key != null }
        val model = RulesPairSheet.open(pair.key)
        Page {
            RulesSheetHeader(model.eyebrow, RulesPairSheet.TITLE) {}
            SheetBody { RulesPairContent(readState, base, model, pick = {}, onPattern = {}, remove = {}) }
            RulesSheetFoot(model.note(readState, base), done = model.doneLabel, enabled = model.canCommit(readState, base), commit = {}, cancel = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun rulesGroup() = shot("113-reglas-semana") {
        val group = base.groups.first { it.key != null }
        val model = RulesGroupSheet.open(group.key)
        Page {
            RulesSheetHeader(model.eyebrow, RulesGroupSheet.TITLE) {}
            SheetBody { RulesGroupContent(readState, base, model, onModel = {}, query = "", onQuery = {}, remove = {}) }
            RulesSheetFoot(model.note(readState, base), done = model.doneLabel, enabled = model.canCommit(readState, base), commit = {}, cancel = {})
        }
    }

    @Test
    @Config(qualifiers = "+h2000dp")
    fun rulesReview() = shot("114-reglas-revisar") {
        // The golden draft without its blocked key: the check answered, «Guardar reglas» can save.
        val state = rulesController(draft = true).state.value
        val result = (state.answer as RulesController.Answer.Changed).result
        Page {
            SheetBody { RulesReviewContent(state, result) {} }
            RulesReviewFoot(saving = false, enabled = com.owtbackstage.core.RulesScreen.canPressSave(state), save = {}, keepEditing = {})
        }
    }

    @Test
    @Config(qualifiers = "+h2700dp")
    fun rulesWithChanges() = shot("118-reglas-cambios") {
        // The whole golden draft: the cards drawn from the check's `after`, the bar with Diego Bat's blocked key.
        val state = rulesController(draft = true, withBlocked = true).state.value
        Page {
            RulesContent(state, state.base!!, query = "", onQuery = {}, onlyChanged = false, onOnlyChanged = {}, act = {})
            RulesBarContent(state, notesOpen = true, toggleNotes = {}, act = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun rulesLists() = shot("119-reglas-quien-puede") {
        // «Soporte» with one person ticked in and not yet handed to the draft: the foot's «Listo».
        val current = base.list("soporte")!!
        val row = current.candidates.first { !it.isIn && it.toggle == RuleToggle.Ok }
        val edit = RulesListsEdit().set(readState, current.list, row.pkey, true)
        Page {
            RulesListsContent(readState, base, current.list, onList = {}, edit = edit, onEdit = {}, query = "", onQuery = {}, hiddenOpen = true, onHidden = {})
            RulesSheetFoot(edit.footNote(readState), done = "Listo", enabled = edit.canCommit(readState), commit = {}, cancel = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun rulesCount() = shot("120-reglas-numero") {
        val model = RulesPersonSheet.open(pkey("Gali"), readState, base)
        val editor = RulesCountEditor.open(model.countIds(base).first(), model.edit)
        Page {
            SheetBody {
                RulesCountContent(base, model.edit, editor, onEditor = {}, canAdd = true, name = model.name(base), remove = {})
            }
            RulesSheetFoot(null, done = "Listo", enabled = editor.canCommit(model.edit), commit = {}, cancel = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1000dp")
    fun rulesPicker() = shot("121-reglas-elegir-persona") {
        Page {
            RulesSheetHeader("Reglas nuevas", "Elegir persona") {}
            SheetBody { RulesPickerContent(base, query = "", onQuery = {}, excluded = emptySet(), newCard = true, pick = {}) }
        }
    }

    // «Disponibilidad del equipo»

    private val availability: JsonObject by lazy { contract("availability-bodies.json") }

    /** The real controller over the contract's read; its writes answer «ok» and are never pressed here. */
    private val availabilityState: AvailabilityController.State by lazy {
        val read = AvailabilityReadOutcome.from(200, bytes(availability["readAnswer"]))
        val controller = AvailabilityController(
            AvailabilityController.Calls(
                read = { read },
                apply = { AvailabilityWriteOutcome.Done },
                keep = { AvailabilityWriteOutcome.Done },
                sweep = { AvailabilitySweepOutcome.Done(AvailabilityCopy.SWEPT) },
            ),
            now = { 1_765_382_400_000L },
        )
        runBlocking { controller.load() }
        controller.state.value
    }

    @Composable
    private fun Lens(lens: AvailabilityLens, content: @Composable ColumnScope.() -> Unit) {
        val state = availabilityState.copy(lens = lens)
        Page {
            TeamAvailabilityHeader(state, state.answer!!) {}
            Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(22.dp), content = content)
        }
    }

    @Test
    @Config(qualifiers = "+h1800dp")
    fun availabilityConflicts() = shot("115-disponibilidad-conflictos") {
        // Anel's Saturday with the solver's proposal, Leo's with a fallback that breaks two rules, Dani kept, one applied.
        Lens(AvailabilityLens.Conflicts) { TeamAvailabilityConflicts(availabilityState, availabilityState.answer!!, allApplied = false, showAllApplied = {}, act = {}) }
    }

    @Test
    @Config(qualifiers = "+h1000dp")
    fun availabilityOptions() = shot("116-disponibilidad-elegir-otro") {
        val conflict = availabilityState.answer!!.open.first { it.options.size > 1 }
        Page {
            SheetBody(horizontal = 20, spacing = 18) { TeamAvailabilityOptionsContent(availabilityState, conflict) {} }
            TeamAvailabilitySheetFoot {
                RulesQuiet(AvailabilityCopy.OPEN_SERVICE, {})
                Spacer(Modifier.weight(1f))
                TeamCapsuleButton("Cancelar", {})
            }
        }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun availabilityPeople() = shot("117-disponibilidad-personas") {
        Lens(AvailabilityLens.People) {
            TeamAvailabilityPeople(availabilityState.answer!!, query = "", onQuery = {}, filter = AvailabilityScreen.PeopleFilter.All, onFilter = {}, act = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun availabilityDates() = shot("122-disponibilidad-fechas") {
        Lens(AvailabilityLens.Dates) { TeamAvailabilityDates(availabilityState.answer!!, AvailabilityScreen.DatesFilter.All, onFilter = {}, act = {}) }
    }

    @Test
    @Config(qualifiers = "+h1100dp")
    fun availabilityService() = shot("123-disponibilidad-servicio") {
        val answer = availabilityState.answer!!
        val service = answer.overview.services.first { it.conflicts.isNotEmpty() }
        Page {
            SheetBody(horizontal = 20, spacing = 18) { TeamAvailabilityServiceContent(answer, service) {} }
            TeamAvailabilitySheetFoot {
                RulesQuiet(AvailabilityCopy.OPEN_SERVICE, {})
                Spacer(Modifier.weight(1f))
                TeamCapsuleButton("Cerrar", {})
            }
        }
    }

    @Test
    @Config(qualifiers = "+h950dp")
    fun availabilityConfirm() = shot("124-disponibilidad-aplicar") {
        // Leo's Saturday: Caro takes the choir, breaking two rules.
        val answer = availabilityState.answer!!
        val conflict = answer.open.first { !it.fallbacks.isNullOrEmpty() }
        val confirm = AvailabilityScreen.confirm(answer, conflict, conflict.fallbacks!!.first()).confirm
        Page {
            SheetBody(horizontal = 20, spacing = 18) { TeamAvailabilityConfirmContent(availabilityState, confirm, null) }
            TeamAvailabilitySheetFoot { TeamAvailabilityConfirmFoot(availabilityState, confirm, null, close = {}, apply = {}) }
        }
    }
}
