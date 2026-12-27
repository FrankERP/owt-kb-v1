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
import com.owtbackstage.app.ui.AdminProposalContent
import com.owtbackstage.app.ui.AdminRunner
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.DecisionSheetContent
import com.owtbackstage.app.ui.EditConfirmContent
import com.owtbackstage.app.ui.KidsPublishQuestion
import com.owtbackstage.app.ui.MeetingSheetHandlers
import com.owtbackstage.app.ui.PlannerSheetHeader
import com.owtbackstage.app.ui.PublishedContent
import com.owtbackstage.app.ui.SaturdayMeetingContent
import com.owtbackstage.core.AdminProposal
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.KidsBoard
import com.owtbackstage.core.KidsCopy
import com.owtbackstage.core.KidsPlannerBody
import com.owtbackstage.core.KidsProposal
import com.owtbackstage.core.PlannerBody
import com.owtbackstage.core.PlannerCopy
import com.owtbackstage.core.PlannerForm
import com.owtbackstage.core.PlannerSheetStatus
import com.owtbackstage.core.ProposalAction
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ProposalReviewState
import com.owtbackstage.core.PublishedResult
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.SongEditCopy
import kotlinx.coroutines.runBlocking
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
 * The admin details the iPhone's 1.1.0 fixes brought (Dec 23 2026), drawn to PNG: Kids asks before it publishes and says
 * who hears about it, an approval on a draft service says nobody sees it yet, the sheets that ask «¿Descartar los
 * cambios?», a Jóvenes result that ends with its time and «Guardando…» beside the spinner. Made-up data and the
 * contract's fixtures, nothing read from Backstage.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class AdminParityScreenshotTest {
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

    private fun <T> decode(serializer: KSerializer<T>, element: JsonElement?): T = BackstageJson.decodeFromJsonElement(serializer, element!!)

    // «Planear Kids»: the contract's month after «Generar mes»

    private val kidsBody: KidsPlannerBody by lazy { decode(KidsPlannerBody.serializer(), contract("kids-bodies.json")["planner"]) }
    private val kidsProposal: KidsProposal by lazy { decode(KidsProposal.serializer(), contract("kids-bodies.json")["proposal"]) }
    private val board: KidsBoard by lazy { KidsBoard(kidsBody).adopt(kidsProposal, fresh = true).board }

    @Test fun kidsPublishAsks() = shot("190-kids-publicar-pregunta") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsPublishQuestion("2026-12-13", board, today = "2026-12-10", waits = false, enabled = true, problem = null, publish = {}, cancel = {})
        }
    }

    @Test fun kidsPublishing() = shot("191-kids-publicando", dark = false) {
        // A Sunday already gone tells nobody; the press is on its way, «Cancelar» keeps its place.
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsPublishQuestion("2026-12-06", board, today = "2026-12-10", waits = true, enabled = true, problem = null, publish = {}, cancel = {})
        }
    }

    @Test fun kidsTakeBackAsks() = shot("192-kids-despublicar-pregunta") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(24.dp)) {
            EditConfirmContent(
                title = KidsCopy.askPublish("2026-12-13", next = false),
                message = KidsCopy.publishNotice("2026-12-13", next = false, today = "2026-12-10"),
                confirm = "Despublicar",
                cancel = "Cancelar",
            )
        }
    }

    // A proposal on a service that is still a draft

    private val draftSunday = AdminProposal(
        id = "p9",
        rev = "r2",
        status = "pending",
        service = AdminProposal.Service(ServiceKind.Sunday, "2027-01-10", "Domingo"),
        leadName = "Mara Quintero",
        songs = listOf(
            AdminProposal.Song(songId = "s1", title = "Gracia sin fin", author = "Equipo Oasis", key = "A", playKey = "G"),
            AdminProposal.Song(songId = "s4", title = "Mi refugio", author = "Casa de Luz", key = "Bb", playKey = "Bb"),
        ),
        threadOpen = true,
        serviceId = "sun-5",
    )

    @Config(qualifiers = "+h1000dp")
    @Test fun approveOnADraft() = shot("193-admin-aprobar-borrador") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            DecisionSheetContent(ProposalAction.Approve, draftSunday, published = false, text = "", onText = {}, sending = false, problem = null, confirm = {}, cancel = {})
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun approvedOnADraft() = shot("194-admin-aprobada-borrador") {
        val review = ProposalReviewState(draftSunday.copy(status = "approved"))
        Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) {
            AdminProposalContent(
                review = review,
                covers = emptyMap(),
                note = "Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie.",
                reloading = false,
                decide = {},
                acknowledgeChange = {},
                reload = {},
                post = { ProposalMessageOutcome.NotSent },
                verify = { null },
                runner = Inline,
                published = false,
            )
        }
    }

    // The sheets that ask before they throw away what was typed

    @Test fun discardAndRemoveChart() = shot("195-descartar-y-quitar-acorde") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(24.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            EditConfirmContent(title = PlannerCopy.DISCARD, message = null, confirm = "Descartar", cancel = "Seguir editando", destructive = true)
            EditConfirmContent(
                title = SongEditCopy.REMOVE_CHART_QUESTION,
                message = null,
                confirm = SongEditCopy.REMOVE_CHART,
                cancel = SongEditCopy.CANCEL,
                destructive = true,
            )
        }
    }

    // How publishing ends: a Jóvenes meeting with its time, a service with its time

    @Test fun jovenesPublishedWithTime() = shot("196-jovenes-publicada-hora") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp), verticalArrangement = Arrangement.spacedBy(32.dp)) {
            PublishedContent(PublishedResult.meeting("Reunión publicada", "Posada", "2026-12-19", "18:10")) {}
            PublishedContent(PublishedResult("Servicio publicado", "Noche de alabanza · Viernes 15 de enero · 19:30", told = 6)) {}
        }
    }

    // «Guardando…» beside the spinner in a Jóvenes meeting's «Guardar»

    private val plannerBody: PlannerBody by lazy {
        decode(PlannerBody.serializer(), contract("jovenes-planner-bodies.json")["adminPlanner"]?.jsonObject?.get("body"))
    }

    @Config(qualifiers = "+h1700dp")
    @Test fun jovenesSaving() = shot("197-jovenes-guardando") {
        val card = plannerBody.saturdays.first { it.date == "2026-12-12" }.meetings.first()
        val form = (card.form as PlannerForm.Saturday).form
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            PlannerSheetHeader("Editar reunión", enabled = false)
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                SaturdayMeetingContent(form, PlannerSheetStatus(saving = true), card, plannerBody.people, sameDay = false, handlers = MeetingSheetHandlers())
            }
        }
    }
}
