package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AdminNextStepCard
import com.owtbackstage.app.ui.AdminOptionsFold
import com.owtbackstage.app.ui.AdminProposalContent
import com.owtbackstage.app.ui.AdminProposalDetail
import com.owtbackstage.app.ui.AdminProposalList
import com.owtbackstage.app.ui.AdminRunner
import com.owtbackstage.app.ui.AdminTab
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.DecisionSheetContent
import com.owtbackstage.app.ui.DraftServicePage
import com.owtbackstage.app.ui.DraftServicesEntry
import com.owtbackstage.app.ui.DraftServicesList
import com.owtbackstage.app.ui.MonthRolesContent
import com.owtbackstage.app.ui.PublicationConfirmContent
import com.owtbackstage.app.ui.PublishedContent
import com.owtbackstage.app.ui.ProposedSetlistBlock
import com.owtbackstage.app.ui.ProposedSetlistNotice
import com.owtbackstage.app.ui.ServiceAdminActions
import com.owtbackstage.app.ui.ServiceAdminTools
import com.owtbackstage.app.ui.ServiceFullCard
import com.owtbackstage.app.ui.ServiceMessagesContent
import com.owtbackstage.app.ui.ServiceMessagesEntryRow
import com.owtbackstage.app.ui.rememberProposedSetlist
import com.owtbackstage.app.ui.ServiceMessagesHandlers
import com.owtbackstage.app.ui.ServiceOptionsToggle
import com.owtbackstage.app.ui.ServicePageAdmin
import com.owtbackstage.app.ui.ServiceSeenBlock
import com.owtbackstage.core.AdminFilter
import com.owtbackstage.core.AdminNextStep
import com.owtbackstage.core.AdminProposal
import com.owtbackstage.core.AdminProposalReview
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.AdminRead
import com.owtbackstage.core.ApprovedHistory
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.DraftService
import com.owtbackstage.core.DraftServicesStore
import com.owtbackstage.core.MonthRolesPerson
import com.owtbackstage.core.MonthRolesResponse
import com.owtbackstage.core.MonthRolesSeat
import com.owtbackstage.core.MonthRolesService
import com.owtbackstage.core.MonthRolesStore
import com.owtbackstage.core.MonthRolesVoices
import com.owtbackstage.core.ProposalAction
import com.owtbackstage.core.ProposalDecisionOutcome
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ProposalReviewState
import com.owtbackstage.core.ProposedSetlist
import com.owtbackstage.core.Publication
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.PublicationState
import com.owtbackstage.core.PublicationWrite
import com.owtbackstage.core.PublicationWriteOutcome
import com.owtbackstage.core.PublishedResult
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.ServiceMessages
import com.owtbackstage.core.ServiceMessagesController
import com.owtbackstage.core.ServiceMessagesState
import com.owtbackstage.core.ServiceSeenLoad
import com.owtbackstage.core.ServiceSeenRead
import com.owtbackstage.core.ServiceSeenStore
import com.owtbackstage.core.ServiceWriteOutcome
import com.owtbackstage.core.TeamNotesTarget
import com.owtbackstage.core.ThreadMessage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Admin tab's first slice drawn to PNG (Roborazzi on Robolectric), as ScreenshotTest does for the member screens:
 * «Propuestas», a proposal and its decision sheet, «Aprobadas», «Servicios sin publicar» and a draft's page, «Mensajes
 * del servicio», «Quién ya lo vio» and the rows under Inicio's next service. Made-up data, nothing read from Backstage.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class AdminScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    /** Robolectric runs everything on one thread, so the work just runs here. */
    private object Inline : AdminRunner {
        override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = then(runBlocking { work() })
    }

    // The proposals

    private fun song(id: String, title: String, author: String, key: String, playKey: String, medley: String? = null) =
        AdminProposal.Song(songId = id, title = title, author = author, key = key, playKey = playKey, medleyTag = medley)

    private val sunday = AdminProposal(
        id = "p1",
        rev = "r1",
        status = "pending",
        service = AdminProposal.Service(ServiceKind.Sunday, "2026-12-13", "Domingo"),
        leadName = "Daniela",
        coLeads = listOf("Marcos"),
        songs = listOf(
            song("s1", "Gracia sin fin", "Equipo Oasis", "A", "G"),
            song("s2", "Ven a reinar", "Coro Abierto", "D", "D", medley = "m1"),
            song("s3", "Fuego nuevo", "Coro Abierto", "E", "D", medley = "m1"),
            song("s4", "Mi refugio", "Casa de Luz", "Bb", "Bb"),
        ),
        pastorMessage = "Esta semana cerramos la serie de Adviento. Gracias por servir con alegría.",
        teamNotes = "Ensayo el sábado a las 17:00. Lleguen 15 minutos antes para la prueba de sonido.",
        messages = listOf(
            ThreadMessage(key = "k1", authorName = "Daniela", authorRole = "lead", body = "Propongo bajar Gracia sin fin a G para el coro.", at = "2026-12-10T18:00:00.000Z"),
            ThreadMessage(key = "k2", authorName = "Anel Torres", authorRole = "admin", body = "Me parece bien. ¿Quién dirige Mi refugio?", at = "2026-12-11T02:00:00.000Z", mine = true),
            ThreadMessage(key = "k3", authorName = "Daniela", authorRole = "lead", body = "Marcos.", at = "2026-12-11T03:10:00.000Z"),
        ),
        threadOpen = true,
        serviceId = "sun-1",
    )

    private val proposals = listOf(
        sunday,
        AdminProposal(
            id = "p2",
            rev = "r1",
            status = "pending",
            service = AdminProposal.Service(ServiceKind.Saturday, "2026-12-19", "Sábado"),
            leadName = "Marcos",
            songs = listOf(song("s5", "Santo", "Casa de Luz", "C", "C"), song("s6", "Digno", "Equipo Oasis", "G", "A"), song("s1", "Gracia sin fin", "Equipo Oasis", "A", "A")),
            serviceId = "sat-1",
        ),
        AdminProposal(
            id = "p3",
            rev = "r4",
            status = "changes_requested",
            service = AdminProposal.Service(ServiceKind.Special, "2026-12-24", "Nochebuena"),
            leadName = "Susana",
            songs = listOf(song("s7", "Noche de paz", "Tradicional", "C", "D")),
            serviceId = "sp-1",
        ),
        AdminProposal(
            id = "p4",
            rev = "r2",
            status = "approved",
            service = AdminProposal.Service(ServiceKind.Sunday, "2026-12-20", "Domingo"),
            leadName = "Iván",
            songs = listOf(song("s2", "Ven a reinar", "Coro Abierto", "D", "D")),
            serviceId = "sun-2",
        ),
    )

    private val past = listOf(
        AdminProposal(
            id = "h1",
            rev = "r9",
            status = "approved",
            service = AdminProposal.Service(ServiceKind.Sunday, "2026-12-06", "Domingo"),
            leadName = "Marcos",
            songs = listOf(song("s5", "Santo", "Casa de Luz", "C", "C"), song("s6", "Digno", "Equipo Oasis", "G", "G")),
        ),
        AdminProposal(
            id = "h2",
            rev = "r3",
            status = "approved",
            service = AdminProposal.Service(ServiceKind.Saturday, "2026-12-05", "Sábado"),
            leadName = "Daniela",
            songs = listOf(song("s4", "Mi refugio", "Casa de Luz", "Bb", "Bb")),
        ),
    )

    private fun proposalsStore(): AdminProposalsStore = AdminProposalsStore(
        AdminProposalsStore.Calls(
            list = { AdminRead.Loaded(proposals) },
            history = { month -> AdminRead.Loaded(if (month == "2026-12") past else emptyList()) },
            decide = { _, _ -> ProposalDecisionOutcome.Failed },
            postMessage = { _, _ -> ProposalMessageOutcome.Failed },
        ),
    ).also { runBlocking { it.load() } }

    // The drafts and a publication

    private val drafts = listOf(
        DraftService("sat-2", ServiceKind.Saturday, "2027-01-09", title = "Sábado", leads = listOf("Marcos"), bgvs = listOf("Susana", "Iván")),
        DraftService("sun-5", ServiceKind.Sunday, "2027-01-10", title = "Domingo", leads = listOf("Daniela", "Iván"), bgvs = listOf("Susana"), chorus = listOf("Rebeca", "Tomás", "Elena", "Bruno", "Lilí")),
        DraftService("sp-2", ServiceKind.Special, "2027-01-15", time = "19:30", title = "Noche de alabanza"),
    )

    private fun draftsStore(): DraftServicesStore = DraftServicesStore(DraftServicesStore.Calls(list = { AdminRead.Loaded(drafts) }))

    private val draftRead = Publication(
        service = Publication.Service(id = "sat-2", kind = ServiceKind.Saturday, date = "2027-01-09", time = "19:00", title = "Sábado", leads = listOf("Marcos")),
        team = listOf(
            Publication.Seat("Lead", listOf("Marcos")),
            Publication.Seat("BGV", listOf("Susana", "Iván")),
            Publication.Seat("Keys", listOf("Pablo")),
            Publication.Seat("Drums", listOf("Luis")),
            Publication.Seat("FOH: Console", listOf("Rafa")),
        ),
        setlist = "incomplete",
        state = Publication.State.Draft,
        rev = "rev-7",
        canOverride = true,
        workflow = listOf(Publication.Line("setlist_incomplete", "El setlist no está completo"), Publication.Line("bass_missing", "Falta bajo")),
        assignees = 6,
    )

    private fun publication(read: Publication, mode: PublicationController.Mode) = PublicationController(
        read.service.id,
        PublicationController.Calls(
            load = { AdminRead.Loaded(read) },
            publish = { _, _ -> PublicationWriteOutcome.Unknown },
            unpublish = { _, _ -> PublicationWriteOutcome.Unknown },
            landed = {},
            changed = {},
        ),
        mode,
    )

    // «Mensajes del servicio»

    private val messages = ServiceMessages(
        service = ServiceMessages.Service(id = "sun-1", kind = ServiceKind.Sunday, date = "2026-12-13", title = "Domingo", published = true, leads = listOf("Daniela", "Marcos")),
        open = true,
        pastorMessage = ServiceMessages.PastorMessage(
            body = "Esta semana cerramos la serie de Adviento. Gracias por servir con alegría.",
            authorName = "Anel Torres",
            at = "2026-12-09T16:00:00.000Z",
            stamp = "st-1",
        ),
        teamNotes = ServiceMessages.TeamNotes.Target(
            "Ensayo el sábado a las 17:00. Lleguen 15 minutos antes para la prueba de sonido.",
            TeamNotesTarget("setlist-1", "r3"),
        ),
        proposal = ServiceMessages.Proposal(status = "approved"),
        serviceMessages = listOf(
            ThreadMessage(key = "m1", authorName = "Anel Torres", authorRole = "admin", body = "¿Pueden confirmar quién abre con la oración?", at = "2026-12-11T15:00:00.000Z", mine = true, editable = true),
            ThreadMessage(key = "m2", authorName = "Marcos", authorRole = "lead", body = "La abre Daniela.", at = "2026-12-11T17:30:00.000Z"),
        ),
        proposalMessages = listOf(
            ThreadMessage(key = "k1", authorName = "Daniela", authorRole = "lead", body = "Propongo bajar Gracia sin fin a G para el coro.", at = "2026-12-10T18:00:00.000Z"),
        ),
    )

    private fun messagesController() = ServiceMessagesController(
        "sun-1",
        ServiceMessagesController.Calls(
            load = { AdminRead.Loaded(messages) },
            post = { _, _ -> ServiceWriteOutcome.Failed },
            edit = { _, _, _ -> ServiceWriteOutcome.Failed },
            delete = { _, _ -> ServiceWriteOutcome.Failed },
            setPastor = { _, _ -> ServiceWriteOutcome.Failed },
            saveTeamNotes = { _, _ -> ServiceWriteOutcome.Failed },
        ),
    )

    // «Quién ya lo vio»

    private val seenRead: ServiceSeenRead by lazy {
        val raw = java.io.File("../../contract/service-views-bodies.json").readText()
        val answer = BackstageJson.parseToJsonElement(raw).jsonObject["answer"]!!
        BackstageJson.decodeFromJsonElement(ServiceSeenRead.serializer(), answer)
    }

    private fun tools(): ServiceAdminTools = ServiceAdminTools(
        runner = Inline,
        messages = { messagesController() },
        unpublish = { id -> publication(draftRead.copy(service = draftRead.service.copy(id = id), state = Publication.State.Published, canUnpublish = true), PublicationController.Mode.UnpublishRow) },
        seen = { id -> ServiceSeenStore(id) { ServiceSeenLoad.Loaded(seenRead) } },
    )

    // The shots

    @Config(qualifiers = "+h1300dp")
    @Test fun adminTab() {
        val store = proposalsStore()
        val draftList = draftsStore()
        shot("54-admin-tab") {
            Box(Modifier.fillMaxSize().background(BS.base)) {
                AdminTab(store, draftList, Inline, open = {}, openArchived = {}, openDrafts = {}, openRoles = {}, options = {}, services = SampleData.services, today = SampleData.TODAY)
            }
        }
    }

    @Test fun adminNextStep() = shot("152-admin-lo-que-sigue") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            listOf(AdminNextStep.Publish(3, listOf("enero")), AdminNextStep.Review(2, "p1"), AdminNextStep.Plan("2027-01"), AdminNextStep.Done)
                .forEach { AdminNextStepCard(it) {} }
        }
    }

    @Config(qualifiers = "+h2200dp")
    @Test fun adminProposal() {
        val store = proposalsStore()
        val review = AdminProposalReview("p1", store)
        shot("55-admin-propuesta") {
            Box(Modifier.fillMaxSize().background(BS.base)) { AdminProposalDetail(review, store, Inline) }
        }
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun adminDecide() = shot("56-admin-decidir") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            DecisionSheetContent(ProposalAction.Approve, sunday, text = "", onText = {}, sending = false, problem = null, confirm = {}, cancel = {})
        }
    }

    @Config(qualifiers = "+h1700dp")
    @Test fun adminApproved() {
        val store = proposalsStore()
        val history = ApprovedHistory("2026-12-12").apply {
            begin()?.let { landed(it, past) }
            begin()?.let { landed(it, emptyList()) }
        }
        shot("57-admin-aprobadas") { AdminApproved(store, history) }
    }

    @Composable
    private fun AdminApproved(store: AdminProposalsStore, history: ApprovedHistory) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            AdminProposalList(store.state.value, AdminFilter.Approved, setFilter = {}, open = {}, retry = {}, history = history) {
                DraftServicesEntry(AdminRead.Loaded(drafts)) {}
                AdminOptionsFold(open = false, toggle = {}, attention = null) {}
            }
        }
    }

    @Test fun draftServices() = shot("58-servicios-sin-publicar") {
        Column(Modifier.fillMaxWidth().background(BS.base)) { DraftServicesList(AdminRead.Loaded(drafts), open = {}, retry = {}, openRoles = {}) }
    }

    // «Roles del mes»

    private fun roles(
        id: String,
        kind: ServiceKind,
        date: String,
        published: Boolean,
        leads: List<String>,
        bgvs: List<String>,
        chorus: List<String>,
        title: String = "",
        time: String? = null,
        band: List<Pair<String, String>> = listOf("Drums" to "Luis", "Bass" to "Pablo", "EG" to "Maximiliano", "EG" to "Gina", "Keys" to "Elena"),
        booth: List<Pair<String, String>> = emptyList(),
    ): MonthRolesService {
        // The admin holding the phone is Daniela, and Pablo marked the 10th.
        fun person(name: String) = MonthRolesPerson(name, mine = name == "Daniela", away = name in listOf("Pablo", "Lilí") && date == "2027-01-10")
        fun seats(list: List<Pair<String, String>>) = list.map { (seat, name) -> person(name).let { MonthRolesSeat(seat, it.name, it.mine, it.away) } }
        return MonthRolesService(
            id, kind, date, time, title, published, leads, bgvs, chorus, seats(band), seats(booth),
            MonthRolesVoices(leads.map(::person), bgvs.map(::person), chorus.map(::person)),
        )
    }

    private val monthRoles = MonthRolesStore.State(
        "2027-01",
        AdminRead.Loaded(
            MonthRolesResponse(
                "2027-01-05",
                "2027-01",
                listOf(
                    roles("sun-3", ServiceKind.Sunday, "2027-01-03", true, listOf("Daniela", "Iván"), listOf("Susana"), listOf("Rebeca", "Tomás", "Elena", "Bruno", "Lilí")),
                    roles("sat-9", ServiceKind.Saturday, "2027-01-09", true, listOf("Marcos"), listOf("Susana", "Iván"), emptyList(), band = listOf("Drums" to "Daniela", "EG" to "Luis", "Keys" to "Elena", "Sax" to "Tomás"), booth = listOf("Console" to "Rafa", "Lyrics" to "Bruno")),
                    roles("sun-10", ServiceKind.Sunday, "2027-01-10", false, listOf("Tomás", "Lilí"), listOf("Daniela", "Juan Carlos", "Luis Tomás", "Eva Elena"), listOf("Rebeca", "Elena", "Bruno", "Iván", "Marcos")),
                    roles("sp-15", ServiceKind.Special, "2027-01-15", false, listOf("Rebeca"), emptyList(), listOf("Susana", "Tomás"), "Noche de alabanza", "19:30", band = emptyList()),
                    roles("sun-17", ServiceKind.Sunday, "2027-01-17", false, emptyList(), emptyList(), emptyList(), band = emptyList()),
                ),
            ),
        ),
    )

    @Composable
    private fun Roles() = Column(Modifier.fillMaxWidth().background(BS.base)) {
        MonthRolesContent(monthRoles, move = {}, open = {}, retry = {})
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun monthRoles() = shot("157-roles-del-mes") { Roles() }

    @Config(qualifiers = "+h1500dp")
    @Test fun monthRolesLight() = shot("158-roles-del-mes-claro", dark = false) { Roles() }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun monthRolesTablet() = shot("159-roles-del-mes-tableta") { Roles() }

    @Config(qualifiers = "+h2600dp")
    @Test fun monthRolesLargeType() = shot("160-roles-del-mes-letra-grande") {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 1.8f)) { Roles() }
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun publish() {
        val controller = publication(draftRead, PublicationController.Mode.DraftPage)
        shot("59-publicar") {
            Box(Modifier.fillMaxSize().background(BS.base)) {
                DraftServicePage(drafts.first(), controller, Inline, leave = {}) { ServiceMessagesEntryRow {} }
            }
        }
    }

    @Config(qualifiers = "+h2200dp")
    @Test fun serviceMessages() = shot("60-mensajes-del-servicio") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) {
            ServiceMessagesContent(ServiceMessagesState(messages), generation = 0, threadNotice = null, handlers = ServiceMessagesHandlers(Inline))
        }
    }

    @Test fun serviceSeen() = shot("61-quien-lo-vio") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp)) { ServiceSeenBlock(seenRead) }
    }

    // Inicio's «Setlist propuesto»: the lead's proposal inside the card's Setlist section, with «Aprobar».

    /** Inicio's card for an admin, as `Loaded` draws it: the card with its proposal, then the folded options. */
    @Composable
    private fun HomeWithProposal(store: AdminProposalsStore, tools: ServiceAdminTools, service: com.owtbackstage.core.AppService) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp, vertical = 16.dp)) {
            ServiceFullCard(service, SampleData.TODAY, proposed = rememberProposedSetlist(store, Inline, service.id, service.songs.isNotEmpty()) {})
            Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) { ServiceOptionsToggle(open = false) {} }
        }
    }

    /** The service already has a setlist: the proposal goes under it and says it would replace it. */
    @Config(qualifiers = "+h2300dp")
    @Test fun homePendingProposal() {
        val store = proposalsStore()
        val tools = tools()
        shot("62-inicio-propuesta-por-revisar") { HomeWithProposal(store, tools, SampleData.next) }
    }

    /** No setlist yet: the proposal stands where «Setlist pendiente» was. */
    @Config(qualifiers = "+h1700dp")
    @Test fun homeProposedSetlist() {
        val store = proposalsStore()
        val tools = tools()
        shot("62a-inicio-setlist-propuesto") { HomeWithProposal(store, tools, SampleData.next.copy(songs = emptyList())) }
    }

    @Config(qualifiers = "+h1700dp")
    @Test fun homeProposedSetlistLight() {
        val store = proposalsStore()
        val tools = tools()
        shot("62b-inicio-setlist-propuesto-claro", dark = false) { HomeWithProposal(store, tools, SampleData.next.copy(songs = emptyList())) }
    }

    /** A phone 360 dp wide: the two buttons still fit side by side. */
    @Config(qualifiers = "w360dp-h1700dp-xxhdpi")
    @Test fun homeProposedSetlistNarrow() {
        val store = proposalsStore()
        val tools = tools()
        shot("62c-inicio-setlist-propuesto-360") { HomeWithProposal(store, tools, SampleData.next.copy(songs = emptyList())) }
    }

    /** «Aprobar» never approves with one tap: the sheet the proposal's page opens, with the songs once more. */
    @Config(qualifiers = "+h1100dp")
    @Test fun homeProposedSetlistConfirm() = shot("62d-inicio-setlist-propuesto-confirmar") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            DecisionSheetContent(ProposalAction.Approve, sunday, published = true, text = "", onText = {}, sending = false, problem = null, confirm = {}, cancel = {})
        }
    }

    /** The block's other states, one under another: large type, a change a read brought, no songs, and the line an approval leaves. */
    @Config(qualifiers = "+h2600dp")
    @Test fun homeProposedSetlistStates() {
        val changed = ProposalReviewState(sunday).also { it.apply(listOf(sunday.copy(rev = "r2", songs = sunday.songs.drop(1), pastorMessage = null))) }
        val empty = ProposalReviewState(sunday.copy(songs = emptyList(), pastorMessage = null, teamNotes = null))
        val approved = ProposalReviewState(sunday.copy(status = "approved"))
        shot("62e-inicio-setlist-propuesto-estados") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 1.8f)) {
                    ProposedSetlistBlock(ProposedSetlist.make(AdminProposalReview.State(ProposalReviewState(sunday)), hasSetlist = true), {}, {})
                }
                listOf(changed, empty).forEach { review ->
                    val model = ProposedSetlist.make(AdminProposalReview.State(review), hasSetlist = false)
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        model.notice?.let { ProposedSetlistNotice(it) }
                        ProposedSetlistBlock(model, {}, {})
                    }
                }
                ProposedSetlist.make(AdminProposalReview.State(approved, note = "Setlist publicado."), hasSetlist = true).notice?.let { ProposedSetlistNotice(it) }
            }
        }
    }

    @Config(qualifiers = "+h2000dp")
    @Test fun adminProposalChangedLight() {
        // A read that changed the songs under the open detail, and a decision the server refused as stale.
        val review = ProposalReviewState(sunday)
        review.apply(listOf(sunday.copy(songs = sunday.songs.drop(1))))
        review.finishDecision(ProposalDecisionOutcome.Conflict)
        shot("63-admin-propuesta-cambio-claro", dark = false) { ChangedProposal(review) }
    }

    @Composable
    private fun ChangedProposal(review: ProposalReviewState) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) {
            AdminProposalContent(
                review = review,
                covers = emptyMap(),
                note = null,
                reloading = false,
                decide = {},
                acknowledgeChange = {},
                reload = {},
                post = { ProposalMessageOutcome.NotSent },
                verify = { null },
                runner = Inline,
            )
        }
    }

    @Test fun adminRequestChangesLight() = shot("64-admin-pedir-cambios", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            DecisionSheetContent(
                ProposalAction.RequestChanges,
                sunday,
                text = "Cambien Mi refugio por una más rápida para cerrar.",
                onText = {},
                sending = false,
                problem = com.owtbackstage.core.AdminProposalCopy.FAILED,
                confirm = {},
                cancel = {},
            )
        }
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun publishConfirm() = shot("65-publicar-confirmar") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            PublicationConfirmContent(
                PublicationState.Confirmation(draftRead, PublicationWrite.Override),
                PublicationState.Phase.Idle,
                notice = null,
                confirm = {},
                cancel = {},
                recheck = {},
            )
        }
    }

    @Test fun published() = shot("146-publicado") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp)) {
            PublishedContent(PublishedResult("Servicio publicado", "Domingo 13 de diciembre · 11:00", told = 12)) {}
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun servicePageAdmin() {
        val tools = tools()
        shot("66-servicio-admin") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp)) { ServicePageAdmin(SampleData.next, tools) }
        }
    }
}
