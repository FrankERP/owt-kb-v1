package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AppActions
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.CalendarScreen
import com.owtbackstage.app.ui.HomeScreen
import com.owtbackstage.app.ui.MainTab
import com.owtbackstage.app.ui.MyAvailabilityEntry
import com.owtbackstage.app.ui.NoticesSplit
import com.owtbackstage.app.ui.TopBar
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppState
import com.owtbackstage.core.CalendarController
import com.owtbackstage.core.CalendarRead
import com.owtbackstage.core.CalendarWindow
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.LibraryRead
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.MemberNotice
import com.owtbackstage.core.MyAvailabilityCalls
import com.owtbackstage.core.MyAvailabilityReadOutcome
import com.owtbackstage.core.MyAvailabilitySaveOutcome
import com.owtbackstage.core.MyAvailabilityStore
import com.owtbackstage.core.NoticesClock
import com.owtbackstage.core.NoticesCopy
import com.owtbackstage.core.Phase
import com.owtbackstage.core.PlannedMeeting
import com.owtbackstage.core.PlannerRead
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.ServicesState
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.AppMinistry
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Actions over a Calendario fed from [window], a «Mi disponibilidad» and a Biblioteca from [SampleData], and Jóvenes'
 * by-token door answering with the window's own meetings, so a meeting opens beside the list as on a device.
 */
private class TabletActions(window: CalendarWindow = SampleData.window) : AppActions {
    override fun signIn() = Unit
    override fun retryServices() = Unit
    override fun reconnect() = Unit
    override fun signOut() = Unit
    override suspend fun refresh() = Unit

    private val meetings = window.jovenes.orEmpty()

    override val calendar = CalendarController(
        CalendarController.Calls(
            services = { CalendarRead.Failed },
            kids = { CalendarRead.Failed },
            jovenes = { CalendarRead.Failed },
            refreshMe = {},
        ),
        now = { SampleData.NOW },
    ).apply { present(window, CalendarController.Reads.of(SampleData.everywhere)) }

    override val availability = MyAvailabilityStore(
        MyAvailabilityCalls(
            read = { MyAvailabilityReadOutcome.Loaded(SampleData.availability) },
            save = { MyAvailabilitySaveOutcome.Unknown },
            memberId = { SampleData.me.id },
            now = { SampleData.NOW },
            after = { _, _ -> },
        ),
    ).apply { runBlocking { read() } }

    override val library = LibraryStore(
        LibraryStore.Calls(
            songs = { LibraryRead.Loaded(SampleData.library) },
            song = { slug -> LibraryRead.Loaded(if (slug == SampleData.lyrics.song.slug) SampleData.lyrics else SampleData.chart) },
        ),
        now = { SampleData.NOW },
    ).apply { runBlocking { loadCatalogue() } }

    override fun plannedMeeting(token: String, date: String) =
        PlannedMeeting({ PlannerRead.Loaded(JovenesBody(today = SampleData.TODAY, meetings = meetings)) }, now = { SampleData.NOW })

    // Robolectric runs everything on one thread, so the work just runs here.
    override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = then(runBlocking { work() })
}

/**
 * The tablet and navigation details of iOS 1.1.0 on Android, drawn to PNG (Roborazzi on Robolectric): «Avisos» in two
 * panes, the Calendario's other side (the next day by itself, a day with several things, a meeting's page), «Ministerio»
 * as the shared segments, «Mi disponibilidad» on Inicio when the services fail, the Biblioteca's song alone, and the top
 * bar's arrow. Shots 200-209; the people are made up.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class TabletParityScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val clock = NoticesClock(now = { java.time.Instant.ofEpochMilli(SampleData.NOW) }, zone = { java.time.ZoneId.of("America/Mexico_City") })

    private val everywhere = AppState(
        phase = Phase.SignedIn(SampleData.everywhere),
        services = ServicesState.Loaded(SampleData.TODAY, SampleData.services),
    )

    // «Avisos» on a tablet.

    private val serviceNotice = MemberNotice(
        "t1", AppMinistry.Worship, "setlist", "Setlist de la semana", "Ya están las canciones del domingo. Ensaya la nueva en Re.",
        "/?service=${SampleData.next.id}", "2026-12-12T17:48:00.000Z", unread = false,
    )
    private val noticesItems = listOf(serviceNotice) + SampleData.notices.drop(1)

    @Composable
    private fun split(chosen: MemberNotice?) {
        Box(Modifier.fillMaxSize().background(BS.sheet)) {
            NoticesSplit(
                SampleData.noticesState(items = noticesItems),
                chosen = chosen,
                choose = {},
                open = {},
                service = { notice -> SampleData.next.takeIf { notice.id == serviceNotice.id } },
                today = SampleData.TODAY,
                retry = {},
                markAll = {},
                close = {},
                clock = clock,
            )
        }
    }

    /** The list on the left, the aviso whole on the right: its service's card and «Abrir el servicio». */
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun noticesBesideTheList() {
        shot("200-tablet-avisos-elegido") { split(serviceNotice) }
        compose.onNodeWithText(NoticesCopy.open(serviceNotice.path)).assertExists()
        compose.onNodeWithText("EQUIPO").assertExists()
    }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun noticesNothingChosenLight() {
        shot("201-tablet-avisos-vacio-claro", dark = false) { split(null) }
        compose.onNodeWithText(NoticesCopy.CHOOSE).assertExists()
    }

    // The Calendario's other side.

    /** Nothing chosen: the next day stands beside the list by itself, and its card wears the edge. */
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun calendarShowsTheNextDayBeside() {
        val actions = TabletActions()
        shot("202-tablet-calendario-proximo") { BackstageApp(everywhere, SampleData.NOW, actions, initialTab = MainTab.Calendar) }
        compose.onNodeWithText("EQUIPO").assertExists()
    }

    private val crowded = SampleData.window.copy(
        services = SampleData.services + AppService(id = "sun-20", kind = ServiceKind.Sunday, date = "2026-12-20", time = "11:00", title = "Domingo"),
        jovenes = SampleData.window.jovenes.orEmpty() +
            JovenesMeeting(token = "j-20", date = "2026-12-20", time = "17:00", place = "Salón B", heading = "Convivencia de Jóvenes", published = true),
    )

    /** A day of «Mes» with a service, Kids' Sunday and a meeting: its long date and each one whole, with «Abrir…». */
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun calendarDayBesideTheList() {
        val actions = TabletActions(crowded)
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(everywhere, SampleData.NOW, actions, initialTab = MainTab.Calendar) } }
        compose.onNode(hasText("Mes")).performClick()
        compose.onNode(hasContentDescription("20 de diciembre", substring = true)).performScrollTo().performClick()
        compose.waitForIdle()
        // The day's long date heads the side; Kids' Sunday card under it says the same date, so the heading is the one.
        compose.onNode(hasText("Domingo 20 de diciembre") and isHeading()).assertExists()
        compose.onNodeWithText("Abrir la reunión").assertExists()
        compose.onNodeWithText("Abrir el servicio").assertExists()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/203-tablet-calendario-dia.png")
        // «Abrir la reunión» puts the meeting's own page beside the list.
        compose.onNodeWithText("Abrir la reunión").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Abrir la reunión").assertDoesNotExist()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/204-tablet-calendario-reunion.png")
    }

    /** «Ministerio» is the same cyan segments as «Agenda · Mes» under it. */
    @Test fun calendarMinistryAsSegments() = shot("205-calendario-ministerio") {
        val actions = remember { TabletActions() }
        val state by actions.calendar.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            CalendarScreen(state, actions, open = {}, availabilityEntry = null)
        }
    }

    // Inicio.

    /** The services could not be read: «Mi disponibilidad» is still there, as on the iPhone. */
    @Test fun homeFailedKeepsAvailability() {
        shot("206-inicio-error-disponibilidad") {
            val actions = remember { TabletActions() }
            val availability by actions.availability.state.collectAsState()
            Column(Modifier.fillMaxSize().background(BS.base)) {
                HomeScreen(
                    SampleData.me, null, ServicesState.Failed("No pudimos cargar los servicios."), false, {},
                    open = {}, retry = {},
                    availabilityEntry = { MyAvailabilityEntry(availability.summary, {}) },
                )
            }
        }
        compose.onNodeWithText("Mi disponibilidad", substring = true).assertExists()
    }

    // The Biblioteca's song alone.

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun librarySongAlone() {
        val actions = TabletActions()
        compose.setContent {
            BackstageTheme(dark = true) {
                BackstageApp(everywhere, SampleData.NOW, actions, initialTab = MainTab.Library, initialSong = SongSeed.of(SampleData.chart.song))
            }
        }
        compose.onNodeWithContentDescription("Ver la canción a pantalla completa").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Mostrar la lista").assertExists()
        compose.onNodeWithContentDescription("Tu perfil").assertDoesNotExist()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/207-tablet-cancion-sola.png")
        compose.onNodeWithContentDescription("Mostrar la lista").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Tu perfil").assertExists()
    }

    // The top bar's arrow.

    /** 48 dp to the finger and to TalkBack, in a bar no taller than before; «Volver a Admin» where iOS says it. */
    @Test fun backArrowReach() {
        shot("208-barra-volver") {
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                TopBar(SampleData.me, back = {}, profile = {})
                TopBar(SampleData.me, back = {}, profile = {}, backLabel = "Volver a Admin")
            }
        }
        compose.onNodeWithContentDescription("Volver").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        compose.onNodeWithContentDescription("Volver a Admin").assertExists()
    }
}
