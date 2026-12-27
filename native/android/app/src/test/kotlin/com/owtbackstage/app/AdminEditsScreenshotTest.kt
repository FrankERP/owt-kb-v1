package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AdminRunner
import com.owtbackstage.app.ui.AdminOptionsFold
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.BandCopyContent
import com.owtbackstage.app.ui.EditConfirmContent
import com.owtbackstage.app.ui.ProposalActionBar
import com.owtbackstage.app.ui.ProposalComposerContent
import com.owtbackstage.app.ui.ProposalHandlers
import com.owtbackstage.app.ui.ProposeEntryRow
import com.owtbackstage.app.ui.ServiceAdminActions
import com.owtbackstage.app.ui.ServiceAdminTools
import com.owtbackstage.app.ui.ServiceIntegrityEntry
import com.owtbackstage.app.ui.ServiceIntegrityList
import com.owtbackstage.app.ui.SetlistEditContent
import com.owtbackstage.app.ui.SetlistEditHandlers
import com.owtbackstage.app.ui.SongKeysContent
import com.owtbackstage.app.ui.SongKeysHead
import com.owtbackstage.app.ui.SongPickerContent
import com.owtbackstage.app.ui.TeamCandidateContent
import com.owtbackstage.app.ui.TeamEditContent
import com.owtbackstage.app.ui.TeamEditHandlers
import com.owtbackstage.app.ui.TeamEditHeader
import com.owtbackstage.app.ui.TeamPersonContent
import com.owtbackstage.app.ui.TeamRuleContent
import com.owtbackstage.app.ui.TeamSaveBar
import com.owtbackstage.core.AdminOptionsCopy
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.BandCopyController
import com.owtbackstage.core.BandCopyOutcome
import com.owtbackstage.core.BandCopyRead
import com.owtbackstage.core.BandCopyReadOutcome
import com.owtbackstage.core.BandCopyState
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.DraftSong
import com.owtbackstage.core.IntegrityAnswer
import com.owtbackstage.core.IntegrityLoad
import com.owtbackstage.core.ObservedTarget
import com.owtbackstage.core.ProposalComposer
import com.owtbackstage.core.ProposalEditorResponse
import com.owtbackstage.core.ProposalLoad
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ProposalSaveOutcome
import com.owtbackstage.core.ProposalStatus
import com.owtbackstage.core.Publication
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.PublicationWriteOutcome
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.ServiceMessagesController
import com.owtbackstage.core.ServiceSeenLoad
import com.owtbackstage.core.ServiceSeenStore
import com.owtbackstage.core.ServiceWriteOutcome
import com.owtbackstage.core.SetlistEditController
import com.owtbackstage.core.SetlistEditCopy
import com.owtbackstage.core.SetlistEditState
import com.owtbackstage.core.SetlistEditorRead
import com.owtbackstage.core.SetlistLoad
import com.owtbackstage.core.SetlistSaveOutcome
import com.owtbackstage.core.SongKeyHistory
import com.owtbackstage.core.TeamCheckAnswer
import com.owtbackstage.core.TeamCheckOutcome
import com.owtbackstage.core.TeamEdit
import com.owtbackstage.core.TeamEditContext
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamEditState
import com.owtbackstage.core.TeamPartner
import com.owtbackstage.core.TeamSaveOutcome
import com.owtbackstage.core.TeamSeatRef
import com.owtbackstage.core.TeamSection
import com.owtbackstage.core.ThreadMessage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The admin edit screens drawn to PNG (Roborazzi on Robolectric), as AdminScreenshotTest does for the first admin
 * slice: «Editar equipo» (the board, a row's candidates, a person, a rule), «Editar setlist» and its confirmation,
 * «Copiar la banda», «Datos de servicios», «Proponer setlist» and the admin rows on a service's page. Fed from the
 * native/contract fixtures the core tests read, or small made-up models; nothing is read from Backstage.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class AdminEditsScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    /** Robolectric runs everything on one thread, so the work just runs here. */
    private object Inline : AdminRunner {
        override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = then(runBlocking { work() })
    }

    private fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(java.io.File("../../contract/$name").readText()).jsonObject

    // «Editar equipo»

    /** A whole team, one change landed (Lorena comes in) and one warning. Made-up names. */
    private val teamAnswer = """
        {
          "board": [{
            "service": "sun-1", "label": "domingo 13 dic", "date": "2026-12-13", "editable": true,
            "seats": [
              {"row": "lead", "label": "Lead", "target": 2, "members": [{"token": "tD", "name": "Daniela"}, {"token": "tM", "name": "Marcos"}]},
              {"row": "bgv", "label": "BGV", "target": 3, "members": [
                {"token": "tS", "name": "Susana"}, {"token": "tI", "name": "Iván", "unavailable": true}, {"token": "tL", "name": "Lorena"}]},
              {"row": "coro", "label": "Coro", "target": null, "members": []},
              {"row": "instrumento:keys", "label": "Keys", "target": 1, "members": [{"token": "tP", "name": "Pablo"}]},
              {"row": "instrumento:drums", "label": "Drums", "target": 1, "members": [{"token": "tU", "name": "Luis"}]},
              {"row": "instrumento:bass", "label": "Bass", "target": 1, "members": []},
              {"row": "instrumento:eg", "label": "EG", "target": 1, "members": [{"token": "tJ", "name": "Jorge"}]},
              {"row": "foh:console", "label": "FOH: Console", "target": 1, "members": [{"token": "tR", "name": "Rafa"}]}
            ]
          }],
          "changes": [{"service": "sun-1", "lines": ["domingo 13 dic · BGV: entra Lorena"], "diff": {"added": [{"row": "bgv", "member": "tL"}], "removed": []}}],
          "warnings": [{"service": "sun-1", "sentence": "domingo 13 dic · Iván marcó que no está disponible ese día."}],
          "monthCheck": {"checked": true, "rules": []}
        }
    """.trimIndent()

    /** A state whose check of [edits] landed [answer] (the raw body a 200 carries). */
    private fun teamState(answer: String, edits: List<TeamEdit>, roleId: String = "sun-1", month: String = "2026-12"): TeamEditState {
        val state = TeamEditState(roleId, month)
        val ticket = state.begin(edits)!!
        state.land(ticket, TeamCheckOutcome.from(200, answer.encodeToByteArray()))
        return state
    }

    private val teamContext = TeamEditContext.of("2026-12-13", SampleData.next)

    @Composable
    private fun TeamEditor(state: TeamEditState, context: TeamEditContext = teamContext) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            TeamEditHeader(context, canClose = true) {}
            Column(Modifier.padding(16.dp)) {
                TeamEditContent(state, context.photos, canEdit = true, handlers = TeamEditHandlers())
            }
            TeamSaveBar(state, undo = {}, save = {})
        }
    }

    private fun candidate(token: String, name: String, load: Int, rule: String? = null, available: Boolean = true, blocked: String? = null, already: Boolean = false) =
        TeamCheckAnswer.Candidate(token = token, name = name, available = available, alreadyAssigned = already, blocked = blocked, rule = rule, load = load)

    private val candidates = listOf(
        candidate("tC", "Carla", 2),
        candidate("tT", "Tomás", 1),
        candidate("tA", "Andrés", 2, rule = "Andrés máximo 2 veces al mes"),
        candidate("tB", "Beto", 0, available = false),
        candidate("tN", "Nico", 3, blocked = "Ya toca Keys este día", already = true),
    )

    // «Editar setlist»

    private fun setlistRead(index: Int): SetlistEditorRead {
        val read = contract("setlist-edit-bodies.json")["reads"]!!.jsonArray[index].jsonObject["answer"]!!
        return BackstageJson.decodeFromJsonElement(SetlistEditorRead.serializer(), read)
    }

    /** The contract's weekend setlist, with a key changed and a song from the Biblioteca added: «Guardar» is on. */
    private fun editedSetlist(): SetlistEditState = SetlistEditState(setlistRead(0)).apply {
        setPlayKey("A", 2)
        add("Mi refugio", "Mi refugio", "Casa de Luz", "Bb", listOf("Bb", "C"))
    }

    // «Copiar la banda»

    private val bandRead: BandCopyRead by lazy {
        BackstageJson.decodeFromJsonElement(BandCopyRead.serializer(), contract("band-copy-bodies.json")["listAnswer"]!!)
    }

    // «Datos de servicios»

    private val integrity: IntegrityAnswer by lazy {
        BackstageJson.decodeFromJsonElement(IntegrityAnswer.serializer(), contract("service-integrity-bodies.json")["issues"]!!)
    }

    // «Proponer setlist»

    private val proposalEditor = ProposalEditorResponse(
        role = ProposalEditorResponse.Role("sun-1", ServiceKind.Sunday, "2026-12-13", "Domingo"),
        observed = ObservedTarget.Single("setlistProposal.sun-1", "rev-3"),
        proposal = ProposalEditorResponse.Proposal(
            status = "changes_requested",
            songs = listOf(
                ProposalEditorResponse.Song("Gracia sin fin", "Gracia sin fin", "Equipo Oasis", "A", "G", null, listOf("G", "A")),
                ProposalEditorResponse.Song("Ven a reinar", "Ven a reinar", "Coro Abierto", "D", "D", "m1", listOf("D")),
                ProposalEditorResponse.Song("Fuego nuevo", "Fuego nuevo", "Coro Abierto", "E", "D", "m1"),
                ProposalEditorResponse.Song("Mi refugio", "Mi refugio", "Casa de Luz", "Bb", "Bb"),
            ),
            contributors = listOf(ProposalEditorResponse.Contributor("Daniela", mine = true), ProposalEditorResponse.Contributor("Marcos")),
            teamNotes = "Ensayo el sábado a las 17:00.",
            adminNotes = "Cambien Mi refugio por una más rápida para cerrar.",
            messages = listOf(
                ThreadMessage(key = "k1", authorName = "Daniela", authorRole = "lead", body = "Propongo bajar Gracia sin fin a G para el coro.", at = "2026-12-10T18:00:00.000Z", mine = true),
                ThreadMessage(key = "k2", authorName = "Anel Torres", authorRole = "admin", body = "Va. ¿Pueden cambiar la última?", at = "2026-12-11T02:00:00.000Z"),
            ),
        ),
        serviceThread = ProposalEditorResponse.ServiceThread(pastorMessage = "Esta semana cerramos la serie de Adviento."),
    )

    /** «Ver tonos», from the contract's own answers. «Mi refugio» has none: its row waits as it was. */
    private val keysPlayed: Map<String, SongKeyHistory> by lazy {
        BackstageJson.decodeFromJsonElement(MapSerializer(String.serializer(), SongKeyHistory.serializer()), contract("song-key-history.json")["answer"]!!)
    }
    private val histories: Map<String, SongKeyHistory> by lazy {
        mapOf("Gracia sin fin" to keysPlayed.getValue("rio"), "Ven a reinar" to keysPlayed.getValue("canto"), "Fuego nuevo" to keysPlayed.getValue("nueva"))
    }

    private fun composer(): ProposalComposer = ProposalComposer(
        "sun-1",
        ProposalComposer.Calls(
            load = { ProposalLoad.Loaded(proposalEditor) },
            previousKeys = { emptyMap() },
            save = { ProposalSaveOutcome.Failed },
            postMessage = { _, _ -> ProposalMessageOutcome.NotSent },
            keyHistories = { _, _ -> histories },
        ),
    ).also { runBlocking { it.load() } }

    // The admin rows on a service's page

    private val unpublishRead = Publication(
        service = Publication.Service(id = "sun-1", kind = ServiceKind.Sunday, date = "2026-12-13", time = "11:00", title = "Domingo", leads = listOf("Daniela")),
        team = emptyList(),
        setlist = "ready",
        state = Publication.State.Published,
        rev = "rev-1",
        canUnpublish = true,
        assignees = 6,
    )

    private fun tools(): ServiceAdminTools = ServiceAdminTools(
        runner = Inline,
        messages = { id ->
            ServiceMessagesController(
                id,
                ServiceMessagesController.Calls(
                    load = { AdminRead.Missing },
                    post = { _, _ -> ServiceWriteOutcome.Failed },
                    edit = { _, _, _ -> ServiceWriteOutcome.Failed },
                    delete = { _, _ -> ServiceWriteOutcome.Failed },
                    setPastor = { _, _ -> ServiceWriteOutcome.Failed },
                    saveTeamNotes = { _, _ -> ServiceWriteOutcome.Failed },
                ),
            )
        },
        unpublish = { id ->
            PublicationController(
                id,
                PublicationController.Calls(
                    load = { AdminRead.Loaded(unpublishRead) },
                    publish = { _, _ -> PublicationWriteOutcome.Unknown },
                    unpublish = { _, _ -> PublicationWriteOutcome.Unknown },
                    landed = {},
                    changed = {},
                ),
                PublicationController.Mode.UnpublishRow,
            )
        },
        seen = { id -> ServiceSeenStore(id) { ServiceSeenLoad.Hidden } },
        teamEdit = { id, date, service ->
            TeamEditController(id, date, TeamEditController.Calls(check = { _, _ -> TeamCheckOutcome.Failed }, save = { _, _ -> TeamSaveOutcome.Unknown }, saved = {}), service)
        },
        setlistEdit = { id ->
            SetlistEditController(id, SetlistEditController.Calls(load = { SetlistLoad.Missing }, save = { _, _ -> SetlistSaveOutcome.Unknown }, previousKeys = { emptyMap() }, saved = {}))
        },
        bandCopy = { id -> BandCopyController(id, BandCopyController.Calls(read = { BandCopyReadOutcome.Failed }, copy = { BandCopyOutcome.Unknown }, copied = {})) },
        today = { SampleData.TODAY },
    )

    // The shots

    @Config(qualifiers = "+h1500dp")
    @Test fun teamEdit() {
        val state = teamState(teamAnswer, listOf(TeamEdit.Place("bgv", "tL")))
        shot("67-editar-equipo") { TeamEditor(state) }
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun teamEditSeat() = shot("68-editar-equipo-asiento") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            TeamCandidateContent(
                TeamEditController.SeatSheet(row = "instrumento:bass", label = "Bass", number = 1, seated = emptySet(), candidates = candidates),
                dayLine = teamContext.dayLine,
                pick = {},
                close = {},
            )
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun setlistEdit() {
        val state = editedSetlist()
        shot("69-editar-setlist") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) {
                SetlistEditContent(state, covers = emptyMap(), reloading = false, handlers = SetlistEditHandlers())
            }
        }
    }

    @Test fun setlistEditConfirm() {
        val confirmation = SetlistEditController.State(phase = SetlistEditController.Phase.Ready, edit = editedSetlist()).confirmation
        shot("70-editar-setlist-confirmar") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 24.dp, vertical = 40.dp)) {
                EditConfirmContent(SetlistEditCopy.CONFIRM_TITLE, confirmation, SetlistEditCopy.SAVE, SetlistEditCopy.CANCEL)
            }
        }
    }

    @Config(qualifiers = "+h1400dp")
    @Test fun bandCopy() {
        val band = BandCopyState("sun-1213").apply {
            direction = BandCopyState.Direction.Bring
            readLanded(BandCopyReadOutcome.Loaded(bandRead))
        }
        shot("71-copiar-banda") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp)) {
                BandCopyContent(band, bandRead, setDirection = {}, choose = {}, retry = {})
            }
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun serviceIntegrity() = shot("72-datos-de-servicios") {
        Column(Modifier.fillMaxWidth().background(BS.base), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) { ServiceIntegrityEntry(IntegrityLoad.Loaded(integrity)) {} }
            ServiceIntegrityList(IntegrityLoad.Loaded(integrity), retry = {})
        }
    }

    @Config(qualifiers = "+h2300dp")
    @Test fun proposeSetlist() {
        val composer = composer()
        shot("73-proponer-setlist") {
            val state = composer.state.value
            val draft = state.draft!!
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                Column(Modifier.padding(16.dp)) {
                    ProposalComposerContent(
                        service = SampleData.next,
                        state = state,
                        draft = draft,
                        covers = emptyMap(),
                        threadOpen = true,
                        handlers = ProposalHandlers(Inline),
                    )
                }
                ProposalActionBar(draft, saved = null, canSend = state.canSend, saveDraft = {}, send = {})
            }
        }
    }

    /** «Ver tonos»: a song both leads have led, in the key it goes in now, and one the reader never led. */
    @Config(qualifiers = "+h1200dp")
    @Test fun songKeys() = shot("161-tonos-de-una-cancion") { KeysSheetBody("Gracia sin fin", "D", "Db", "rio") }

    @Config(qualifiers = "+h1200dp")
    @Test fun songKeysNotLed() = shot("162-tonos-sin-dirigirla", dark = false) { KeysSheetBody("Ven a reinar", "G", "A", "canto") }

    @Composable
    private fun KeysSheetBody(title: String, original: String, playKey: String, id: String) {
        Column(Modifier.fillMaxWidth().background(BS.sheet).padding(20.dp)) {
            val song = DraftSong(title, title, "Equipo Oasis", original, playKey, null, emptyList())
            SongKeysHead(song, cover = null, Modifier.padding(bottom = 24.dp))
            SongKeysContent(song, keysPlayed.getValue(id), pick = {}, openPlays = {})
        }
    }

    /** The bar's one result at a time, and the row on the service once the proposal is approved. */
    @Test fun proposalResults() {
        val composer = composer()
        shot("147-propuesta-resultados") {
            val state = composer.state.value
            val draft = state.draft!!
            Column(Modifier.fillMaxWidth().background(BS.base), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                ProposeEntryRow(ProposalStatus.Approved) {}
                ProposalActionBar(draft, saved = ProposalStatus.Draft, canSend = true, saveDraft = {}, send = {})
                ProposalActionBar(draft, saved = ProposalStatus.Pending, canSend = true, saveDraft = {}, send = {})
            }
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun serviceAdminOptions() {
        val tools = tools()
        shot("74-servicio-opciones-admin") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                ProposeEntryRow(ProposalStatus.ChangesRequested) {}
                ServiceAdminActions(SampleData.next, tools)
            }
        }
    }

    @Config(qualifiers = "+h1000dp")
    @Test fun teamEditPerson() {
        val seat = TeamCheckAnswer.Seat("bgv", "BGV", 3, listOf(TeamCheckAnswer.Member("tI", "Iván", unavailable = true)))
        val partners = listOf(
            TeamPartner(TeamSeatRef("lead", "tD"), "Daniela", "Lead", TeamSection.Voces, null),
            TeamPartner(TeamSeatRef("instrumento:keys", "tP"), "Pablo", "Keys", TeamSection.Banda, null),
            TeamPartner(TeamSeatRef("instrumento:drums", "tU"), "Luis", "Drums", TeamSection.Banda, null),
            TeamPartner(TeamSeatRef("foh:console", "tR"), "Rafa", "FOH: Console", TeamSection.Cabina, null),
        )
        shot("75-editar-equipo-persona") {
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                TeamPersonContent(seat, seat.members.first(), partners, photo = null, dayLine = teamContext.dayLine, entering = false) {}
            }
        }
    }

    @Config(qualifiers = "+h1000dp")
    @Test fun teamEditRule() = shot("76-editar-equipo-regla") {
        Column(Modifier.fillMaxWidth().background(BS.card)) {
            TeamRuleContent(TeamEditController.RulePrompt.Pick(TeamEditController.RulePick("instrumento:bass", "Bass", candidates[2], replacing = null))) {}
        }
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun teamEditContractLight() {
        // The contract's own answer: a forced placing, its line, a warning and the month's rule.
        val fixture = contract("team-edit-bodies.json")
        val state = teamState(fixture["checkAnswer"].toString(), listOf(TeamEdit.Place("bgv", "tokA", force = true)), roleId = "sun-8", month = "2099-01")
        shot("77-editar-equipo-contrato-claro", dark = false) { TeamEditor(state, TeamEditContext.of("2099-01-11")) }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun songPicker() = shot("78-agregar-canciones") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            SongPickerContent(Catalogue.Loaded(SampleData.library), chosen = setOf("Gracia sin fin", "Ven a reinar"), pick = {}, retry = {}, close = {})
        }
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun setlistWorshipNightLight() {
        // The contract's worship night: a leader who left Lead blocks «Guardar» until cleared.
        val state = SetlistEditState(setlistRead(1))
        shot("79-editar-setlist-noche-claro", dark = false) {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) {
                SetlistEditContent(state, covers = emptyMap(), reloading = false, handlers = SetlistEditHandlers())
            }
        }
    }

    @Test fun adminOptionsIntegrity() = shot("80-admin-opciones-datos") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp)) {
            AdminOptionsFold(open = true, toggle = {}, attention = AdminOptionsCopy.attention(generatePending = false, integrity = IntegrityLoad.Loaded(integrity))) {
                ServiceIntegrityEntry(IntegrityLoad.Loaded(integrity)) {}
            }
        }
    }
}
