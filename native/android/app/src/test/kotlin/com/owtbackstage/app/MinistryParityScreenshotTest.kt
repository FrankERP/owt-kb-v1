package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import com.owtbackstage.app.ui.JovenesHandlers
import com.owtbackstage.app.ui.JovenesHomeScreen
import com.owtbackstage.app.ui.JovenesMeetingPage
import com.owtbackstage.app.ui.KidsScreen
import com.owtbackstage.app.ui.LineIcons
import com.owtbackstage.app.ui.MinistryMenu
import com.owtbackstage.app.ui.QuietChip
import com.owtbackstage.app.ui.TopBar
import com.owtbackstage.core.AppMinistry
import com.owtbackstage.core.JovenesAudience
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesForm
import com.owtbackstage.core.JovenesHomeSections
import com.owtbackstage.core.JovenesLede
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.JovenesPartWords
import com.owtbackstage.core.JovenesPerson
import com.owtbackstage.core.JovenesSeat
import com.owtbackstage.core.JovenesStep
import com.owtbackstage.core.KidsMemberBody
import com.owtbackstage.core.MinistryPhase
import com.owtbackstage.core.MinistryState
import com.owtbackstage.core.NoticeUnread
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The member's Jóvenes and Kids pages after the iOS 1.1.0 parity pass, drawn to PNG (Roborazzi on Robolectric): meetings
 * coloured by group (rail, leaf, chips), «Tú · Mara» with «+ FOTO», seats two a row, the notes box, the last meeting held,
 * «Ver el calendario» as a button, the Kids Sunday's accent rail, the quiet buttons and the ministry switch. The people
 * are made up.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class MinistryParityScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val ministry = JovenesAudience("ministry", "Todo Jóvenes")
    private val otroNivel = JovenesAudience("otro-nivel", "Otro Nivel", "ON")
    private val invencibles = JovenesAudience("invencibles", "Invencibles", "IN")
    private val guerreras = JovenesAudience("guerreras", "Guerreras", "GU")

    private val next = JovenesMeeting(
        token = "m-next", rev = "r1", date = "2026-12-12", time = "18:00", arrival = "17:30", place = "Auditorio",
        heading = "Sábado de Jóvenes", published = true, audience = listOf(ministry),
        seats = listOf(
            JovenesSeat("encargado", "Encargado", "Mara Quintero", mine = true),
            JovenesSeat("comparte", "Comparte", "Iván Robles"),
            JovenesSeat("oracion", "Oración", "Sofía Lara"),
            JovenesSeat("bienvenida", "Bienvenida"),
        ),
        program = listOf(
            JovenesStep("s1", "Bienvenida", name = "Sofía Lara"),
            JovenesStep("s2", "Dinámica", part = "dinamica", people = listOf(JovenesPerson("Mara Quintero", mine = true)), music = "Con pista", pending = true),
            JovenesStep("s3", "Mensaje", name = "Iván Robles", note = "Romanos 12"),
        ),
        notes = "Traer las playeras del campamento y llegar media hora antes para ensayar.",
        mine = listOf("Encargado"),
        forms = listOf(JovenesForm("dinamica", "Dinámica", mine = true, owes = true)),
    )

    private val clase = JovenesMeeting(
        token = "m-clase", date = "2026-12-15", time = "19:30", place = "Salón 2", heading = "Clase: Romanos", published = true,
        audience = listOf(otroNivel), seats = listOf(JovenesSeat("encargado", "Encargado", "Iván Robles")),
    )

    private val junta = JovenesMeeting(
        token = "m-junta", date = "2027-01-09", time = "17:00", heading = "Junta de grupos", published = true,
        audience = listOf(otroNivel, invencibles, guerreras),
        seats = listOf(JovenesSeat("comparte", "Comparte", "Mara Quintero", mine = true)),
        mine = listOf("Comparte"),
    )

    private val held = JovenesMeeting(
        token = "m-held", date = "2026-12-05", time = "18:00", heading = "Sábado de Jóvenes", published = true,
        audience = listOf(ministry), seats = listOf(JovenesSeat("encargado", "Encargado", "Sofía Lara")), notes = "Gracias a todos.",
    )

    private val body = JovenesBody(
        today = "2026-12-10",
        lede = JovenesLede("4 reuniones", "Te toca en 2"),
        parts = listOf(JovenesPartWords("dinamica", "Dinámica")),
        home = JovenesHomeSections(
            next = next.token,
            upcoming = listOf(clase.token, junta.token),
            later = 3,
            turns = listOf(next.token, junta.token),
            turnsTotal = 2,
            previous = held.token,
        ),
        meetings = listOf(held, next, clase, junta),
    )

    @Config(qualifiers = "+h3000dp")
    @Test fun jovenesHomeByGroup() = shot("180-jovenes-inicio-por-grupo") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesHomeScreen(MinistryState(MinistryPhase.Loaded(body)), JovenesHandlers(addPhoto = {}), availability = {}, pushInvite = null, plan = {})
        }
    }

    @Config(qualifiers = "+h3000dp")
    @Test fun jovenesHomeByGroupLight() = shot("181-jovenes-inicio-por-grupo-claro", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesHomeScreen(MinistryState(MinistryPhase.Loaded(body)), JovenesHandlers(addPhoto = {}), availability = {}, pushInvite = null, plan = {})
        }
    }

    /** A meeting for three groups: the rail in three bands, the chips with their dots; «Tú · Mara» with «+ FOTO». */
    @Config(qualifiers = "+h1600dp")
    @Test fun jovenesMeetingByGroup() = shot("182-jovenes-reunion-por-grupo") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesMeetingPage(junta.copy(notes = "Cada grupo trae su lista."), body, addPhoto = {}) {}
        }
    }

    /** The next meeting's page: seats two a row, the notes box, the countdown. */
    @Config(qualifiers = "+h2000dp")
    @Test fun jovenesMeetingPage() = shot("183-jovenes-reunion-equipo", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) { JovenesMeetingPage(next, body, addPhoto = {}) {} }
    }

    /** Kids: the Sundays on the accent rail, «Mi disponibilidad» and «Planear Kids» as quiet outlined buttons. */
    @Config(qualifiers = "+h1600dp")
    @Test fun kidsAccentRail() = shot("184-kids-riel-domingo") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsScreen(
                MinistryState(MinistryPhase.Loaded(KidsMemberBody(SampleData.TODAY, canPlan = true, sundays = SampleData.window.kids.orEmpty()))),
                availability = {},
                pushInvite = null,
                retry = {},
                plan = {},
            )
        }
    }

    /** The quiet button in its uses: with an icon, wide with a trailing arrow, alone, off; both themes. */
    @Test fun quietButtons() = shot("185-botones-quietos", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuietChip("Disponibilidad", {}, icon = LineIcons.calendarMinus)
                QuietChip("Planear", {}, icon = LineIcons.calendar)
            }
            QuietChip("Ver el calendario · 3 reuniones más", {}, Modifier.fillMaxWidth(), trailingIcon = LineIcons.arrowRight)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuietChip("Hoy", {})
                QuietChip("Abrir el servicio", {}, enabled = false)
            }
        }
    }

    @Test fun quietButtonsDark() = shot("186-botones-quietos-oscuro") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuietChip("Mi disponibilidad", {}, icon = LineIcons.calendarMinus)
                QuietChip("Planear Kids", {}, icon = LineIcons.calendar)
            }
            QuietChip("Ver el calendario", {}, Modifier.fillMaxWidth(), trailingIcon = LineIcons.arrowRight)
        }
    }

    /** The ministry switch keeps the bar as tall as on a page without it, with 48 dp to the finger. */
    @Test fun ministrySwitchReach() = shot("187-menu-de-ministerio-alcance") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            TopBar(SampleData.me, back = null, profile = {}, title = {
                MinistryMenu(listOf(AppMinistry.Worship, AppMinistry.Jovenes), AppMinistry.Jovenes, NoticeUnread(mapOf(AppMinistry.Worship to 1)), {})
            })
            TopBar(SampleData.me, back = null, profile = {})
        }
    }
}
