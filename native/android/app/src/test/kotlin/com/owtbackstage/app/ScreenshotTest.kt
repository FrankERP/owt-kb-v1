package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AppActions
import com.owtbackstage.app.ui.Autoscroll
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.BrandButton
import com.owtbackstage.app.ui.HomeScreen
import com.owtbackstage.app.ui.QuietIcon
import com.owtbackstage.app.ui.QuietState
import com.owtbackstage.app.ui.Segment
import com.owtbackstage.app.ui.Segments
import com.owtbackstage.app.ui.ServicePage
import com.owtbackstage.app.ui.AvailabilityLens
import com.owtbackstage.app.ui.CalendarLens
import com.owtbackstage.app.ui.CalendarScreen
import com.owtbackstage.app.ui.MainTab
import com.owtbackstage.app.ui.MyAvailabilityEntry
import com.owtbackstage.app.ui.MyAvailabilityScreen
import com.owtbackstage.core.AppController
import com.owtbackstage.core.CalendarController
import com.owtbackstage.core.CalendarRead
import com.owtbackstage.core.MyAvailabilityCalls
import com.owtbackstage.core.MyAvailabilityReadOutcome
import com.owtbackstage.core.MyAvailabilitySaveOutcome
import com.owtbackstage.core.MyAvailabilityStore
import com.owtbackstage.core.LibraryRead
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.LibraryFilters
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongReading
import com.owtbackstage.core.SongTextScale
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.NoticesClock
import com.owtbackstage.core.NoticesCopy
import com.owtbackstage.core.NoticesStore
import com.owtbackstage.app.ui.NoticesSheet
import com.owtbackstage.app.ui.LocalMixPlayer
import com.owtbackstage.app.ui.MiniPlayerBar
import com.owtbackstage.app.ui.MixPlayerSheet
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.MainScope
import com.owtbackstage.app.ui.LibraryFiltersSheet
import com.owtbackstage.app.ui.LocalOpenSong
import com.owtbackstage.app.ui.PlayedSet
import com.owtbackstage.app.ui.LocalOpenStage
import com.owtbackstage.app.ui.LocalSongReading
import com.owtbackstage.app.ui.rememberSongReading
import com.owtbackstage.app.ui.SongPage
import com.owtbackstage.app.ui.StageView
import com.owtbackstage.core.Stage
import com.owtbackstage.core.following
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import com.owtbackstage.core.AppState
import com.owtbackstage.core.Connection
import com.owtbackstage.core.HomeHead
import com.owtbackstage.core.Phase
import com.owtbackstage.core.ServicesState
import kotlinx.coroutines.runBlocking
import com.owtbackstage.app.ui.ProfileSheet
import com.owtbackstage.app.ui.DeleteAccountContent
import com.owtbackstage.app.ui.ProfileHandlers
import com.owtbackstage.app.ui.ReauthCard
import com.owtbackstage.app.ui.PushProfileRows
import com.owtbackstage.core.MemoryKeyValueStore
import com.owtbackstage.core.CalendarFeed
import com.owtbackstage.core.ConnectedDevice
import com.owtbackstage.core.FeedUrls
import com.owtbackstage.core.Me
import com.owtbackstage.core.ProfileCopy
import com.owtbackstage.core.ProfileSettings
import com.owtbackstage.core.ProfileState
import com.owtbackstage.core.DeletionState
import com.owtbackstage.core.AccountDeletionCopy
import com.owtbackstage.core.ThemePref
import com.owtbackstage.core.PushAuthorization
import com.owtbackstage.core.PushRegistrar
import com.owtbackstage.core.PushTestOutcome
import androidx.compose.foundation.layout.Arrangement
import com.owtbackstage.app.ui.JovenesHandlers
import com.owtbackstage.app.ui.JovenesHomeScreen
import com.owtbackstage.app.ui.JovenesMeetingPage
import com.owtbackstage.app.ui.KidsScreen
import com.owtbackstage.app.ui.MinistryMenu
import com.owtbackstage.app.ui.PartFormSheet
import com.owtbackstage.app.ui.SetStepper
import com.owtbackstage.app.ui.TopBar
import com.owtbackstage.core.steps
import com.owtbackstage.core.AppMinistry
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.KidsMemberBody
import com.owtbackstage.core.MinistryPhase
import com.owtbackstage.core.MinistryState
import com.owtbackstage.core.MinistryStore
import com.owtbackstage.core.NoticeUnread
import com.owtbackstage.core.PartFormState
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Actions that do nothing, over a Calendario and a «Mi disponibilidad» fed from [SampleData]. Each test
 * makes its own, so one shot's marks never leak into another.
 */
private class FakeActions(
    override val mixes: MixPlayer? = null,
    override val notices: NoticesStore? = null,
    override val push: PushRegistrar? = null,
    override val kids: MinistryStore<KidsMemberBody>? = null,
) : AppActions {
    override fun signIn() = Unit
    override fun retryServices() = Unit
    override fun reconnect() = Unit
    override fun signOut() = Unit
    override suspend fun refresh() = Unit

    override val calendar = CalendarController(
        CalendarController.Calls(
            services = { CalendarRead.Failed },
            kids = { CalendarRead.Failed },
            jovenes = { CalendarRead.Failed },
            refreshMe = {},
        ),
        now = { SampleData.NOW },
    ).apply { present(SampleData.window, CalendarController.Reads.of(SampleData.everywhere)) }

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

    // Robolectric runs everything on one thread, so the work just runs here.
    override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = then(runBlocking { work() })
}


/**
 * Draws the screens to PNG (Roborazzi on Robolectric), so the app can be looked at from CI without
 * an emulator. `./gradlew :app:recordRoborazziDebug` writes them to app/build/outputs/roborazzi.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class ScreenshotTest {
    @get:Rule val compose = createComposeRule()

    /** A fresh set per test (JUnit makes a new instance for each). */
    private val NoActions: AppActions = FakeActions()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val signedIn = AppState(
        phase = Phase.SignedIn(SampleData.me),
        services = ServicesState.Loaded(SampleData.TODAY, SampleData.services),
    )

    @Test fun signIn() = shot("01-entrar") {
        BackstageApp(AppState(phase = Phase.SignedOut(null)), SampleData.NOW, NoActions)
    }

    @Test fun signInDisabled() = shot("02-entrar-acceso-desactivado") {
        BackstageApp(AppState(phase = Phase.SignedOut(AppController.ACCOUNT_DISABLED)), SampleData.NOW, NoActions)
    }

    /** Signed in with nothing kept on the phone yet: the first frame. */
    @Test fun launchSkeleton() = shot("145-abriendo") { BackstageApp(AppState(phase = Phase.Entering), SampleData.NOW, NoActions) }

    /** A tablet's blocks stand where its two columns will. */
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun tabletLaunchSkeleton() = shot("156-tablet-abriendo") { BackstageApp(AppState(phase = Phase.Entering), SampleData.NOW, NoActions) }

    @Test fun home() = shot("03-inicio") { BackstageApp(signedIn, SampleData.NOW, NoActions) }

    @Test fun homeLight() = shot("04-inicio-claro", dark = false) { BackstageApp(signedIn, SampleData.NOW, NoActions) }

    /**
     * A weekend with both services: the Saturday today and the Sunday after it, which is the one Anel serves. Each shot
     * has its own ids, since the day picked on Inicio is kept while the process lives.
     */
    private fun weekend(tag: String) = AppState(
        phase = Phase.SignedIn(SampleData.me),
        services = ServicesState.Loaded(
            SampleData.TODAY,
            listOf(SampleData.later[0].copy(id = "$tag-sat", date = SampleData.TODAY), SampleData.next.copy(id = "$tag-sun")) + SampleData.later.drop(1),
        ),
    )

    /** Saturday and Sunday as the two tabs of one block: it opens on the day the person serves. */
    @Test fun homeWeekend() = shot("214-inicio-sabado-domingo") { BackstageApp(weekend("a"), SampleData.NOW, NoActions) }

    /** A touch on «SÁB» and the same block is the Saturday, in its colour. */
    @Test fun homeWeekendSaturdayPicked() {
        val state = weekend("b")
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(state, SampleData.NOW, NoActions) } }
        val saturday = (state.services as ServicesState.Loaded).services.first()
        compose.onNode(hasContentDescription(HomeHead.spoken(saturday))).performClick()
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/215-inicio-sabado-elegido.png")
    }

    @Test fun homeWeekendLight() = shot("216-inicio-sabado-domingo-claro", dark = false) { BackstageApp(weekend("c"), SampleData.NOW, NoActions) }

    /** The largest text: «Tú» goes under the day in its tab, and the block says one thing per line. */
    @Test fun homeWeekendLargestText() = shot("217-inicio-sabado-domingo-letra-grande") {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 2f)) {
            BackstageApp(weekend("d"), SampleData.NOW, NoActions)
        }
    }

    @Config(qualifiers = "+h2600dp")
    @Test fun homeWhole() = shot("05-inicio-completo") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            HomeScreen(SampleData.me, null, ServicesState.Loaded(SampleData.TODAY, SampleData.services), false, {}, {}, {})
        }
    }

    @Config(qualifiers = "+h1150dp")
    @Test fun servicePage() = shot("06-servicio") {
        Column(Modifier.fillMaxWidth().background(BS.base)) { ServicePage(SampleData.later[0], SampleData.TODAY) }
    }

    @Test fun offline() = shot("07-sin-conexion") {
        BackstageApp(signedIn.copy(connection = Connection.Offline(SampleData.NOW - 2 * 3_600_000)), SampleData.NOW, NoActions)
    }

    @Test fun notInWorship() = shot("08-inicio-sin-alabanza") {
        BackstageApp(AppState(phase = Phase.SignedIn(SampleData.jovenes), services = ServicesState.NotInWorship), SampleData.NOW, NoActions)
    }

    @Test fun loading() = shot("09-cargando") {
        BackstageApp(AppState(phase = Phase.SignedIn(SampleData.me)), SampleData.NOW, NoActions)
    }

    @Test fun offlineScreen() = shot("10-sin-conexion-sin-copia") {
        BackstageApp(AppState(phase = Phase.Offline, banner = AppController.NO_CONNECTION), SampleData.NOW, NoActions)
    }

    private val everywhere = AppState(
        phase = Phase.SignedIn(SampleData.everywhere),
        services = ServicesState.Loaded(SampleData.TODAY, SampleData.services),
    )

    @Test fun calendar() = shot("11-calendario") {
        BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Calendar)
    }

    @Test fun calendarMonth() = shot("12-calendario-mes") {
        val actions = remember { FakeActions() }
        val state by actions.calendar.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            CalendarScreen(state, actions, open = {}, availabilityEntry = null, initialLens = CalendarLens.Month)
        }
    }

    @Test fun availability() = shot("13-mi-disponibilidad") { Availability(AvailabilityLens.Calendar) }

    @Test fun availabilityList() = shot("14-mi-disponibilidad-lista") { Availability(AvailabilityLens.List) }

    @Test fun availabilityLight() = shot("15-mi-disponibilidad-claro", dark = false) { Availability(AvailabilityLens.Calendar) }

    @Config(qualifiers = "w800dp-h1280dp-mdpi")
    @Test fun tabletHome() = shot("16-tablet-inicio") { BackstageApp(everywhere, SampleData.NOW, NoActions) }

    @Config(qualifiers = "w800dp-h1280dp-mdpi")
    @Test fun tabletCalendar() = shot("17-tablet-calendario") {
        BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Calendar)
    }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun tabletHomeAcross() = shot("150-tablet-inicio-horizontal") { BackstageApp(everywhere, SampleData.NOW, NoActions) }

    /** On a tablet the service chosen stands beside the list, and still does in a new activity. */
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun tabletCalendarKeepsTheServiceBesideTheList() {
        val restoring = StateRestorationTester(compose)
        restoring.setContent {
            BackstageTheme(dark = true) { BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Calendar) }
        }
        // With nothing chosen the next day already stands beside the list (iOS 1.1.0), so the side is never empty.
        compose.onNodeWithText("Elige un día para verlo aquí.").assertDoesNotExist()
        compose.onNodeWithText("NOCHEBUENA").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("EQUIPO").assertExists()
        compose.onNode(hasContentDescription("Agenda")).assertExists()
        restoring.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        compose.onNodeWithText("EQUIPO").assertExists()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/151-tablet-calendario-servicio.png")
    }

    /** On a phone the same tap opens the service's page over the list. */
    @Test fun phoneCalendarOpensThePage() {
        compose.setContent {
            BackstageTheme(dark = true) { BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Calendar) }
        }
        compose.onNodeWithText("NOCHEBUENA").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("EQUIPO").assertExists()
        compose.onNode(hasContentDescription("Agenda")).assertDoesNotExist()
        compose.onNode(hasContentDescription("Volver")).performClick()
        compose.waitForIdle()
        compose.onNode(hasContentDescription("Agenda")).assertExists()
    }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun tabletAvailability() = shot("18-tablet-disponibilidad-horizontal") { Availability(AvailabilityLens.Calendar) }

    @Test fun availabilityEntry() = shot("19-entrada-disponibilidad") {
        val actions = remember { FakeActions() }
        val state by actions.availability.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base)) { MyAvailabilityEntry(state.summary, onClick = {}) }
    }

    /** «Mi disponibilidad» with one day marked and not saved yet, so the dashed ring and the save bar show. */
    @Composable
    private fun Availability(lens: AvailabilityLens) {
        val actions = remember { FakeActions().also { it.availability.mark(listOf("2026-12-31")) } }
        val state by actions.availability.state.collectAsState()
        MyAvailabilityScreen(state, actions, back = {}, initialLens = lens)
    }

    /** The largest text: the buttons wrap instead of being cut, and one that is off is dimmed whole. */
    @Test fun buttonsAtTheLargestText() = shot("155-botones-letra-grande") {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 2f)) {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(24.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                QuietState("No pudimos cargar las canciones de esta semana.", QuietIcon.Failed, action = "Intentar de nuevo en un momento") {}
                BrandButton("Generar otra vez los servicios", {}, wide = false)
                BrandButton("Generar otra vez los servicios", {}, wide = false, enabled = false)
                Segments(listOf(Segment(0, "Todas", 3), Segment(1, "Pendientes")), 0, {})
            }
        }
    }

    // Part 2: the Biblioteca.

    /** The light around the next service, halfway round: the only shot taken while something moves. Any other waits until it is still. */
    @Test fun homeLit() {
        // A service of its own: a card has its light once while the tests' process lives.
        val services = SampleData.services.map { it.copy(id = "luz-${it.id}") }
        compose.mainClock.autoAdvance = false
        compose.setContent {
            BackstageTheme(dark = true) { BackstageApp(signedIn.copy(services = ServicesState.Loaded(SampleData.TODAY, services)), SampleData.NOW, NoActions) }
        }
        compose.mainClock.advanceTimeBy(930)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/163-inicio-luz.png")
    }

    /** What is found has slid to its place and is whole, and the line under the field is drawn all the way. */
    @Test fun librarySearch() {
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Library) } }
        compose.onNode(hasSetTextAction()).performTextInput("a")
        compose.waitForIdle()
        compose.onNodeWithText("RESULTADOS").assertExists()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/164-biblioteca-buscando.png")
    }

    @Test fun library() = shot("20-biblioteca") {
        BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Library)
    }

    @Config(qualifiers = "+h1700dp")
    @Test fun songChart() = shot("21-cancion-acordes") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            SongPage(SongSeed.of(SampleData.chart.song), SongLoad.Loaded(SampleData.chart), retry = {})
        }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun songLyricsLight() = shot("22-cancion-letra-claro", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            SongPage(SongSeed.of(SampleData.lyrics.song), SongLoad.Loaded(SampleData.lyrics), retry = {})
        }
    }

    /** Half way down the words: the menu stays on top and says which chorus this is. */
    @Config(qualifiers = "+h560dp")
    @Test fun songMenuStuck() = shot("165-cancion-menu") {
        val scroll = rememberScrollState(initial = 800)
        val auto = remember { Autoscroll(scroll) }
        Column(Modifier.fillMaxSize().background(BS.base).verticalScroll(scroll).onGloballyPositioned { auto.page = it }) {
            SongPage(SongSeed.of(SampleData.lyrics.song), SongLoad.Loaded(SampleData.lyrics), retry = {}, auto = auto)
        }
    }

    /** The menu's list of parts, and a jump: the tab says the part it went to. */
    @Test fun songMenuJumps() {
        compose.setContent {
            BackstageTheme(dark = true) {
                val scroll = rememberScrollState()
                val auto = remember { Autoscroll(scroll) }
                Column(Modifier.fillMaxSize().background(BS.base).verticalScroll(scroll).onGloballyPositioned { auto.page = it }) {
                    SongPage(SongSeed.of(SampleData.lyrics.song), SongLoad.Loaded(SampleData.lyrics), retry = {}, auto = auto)
                }
            }
        }
        compose.onNode(hasContentDescription("Letra, Verso")).performClick()
        compose.onNode(hasText("Coro (2)") and hasClickAction()).assertExists()
        compose.onNode(hasText("Verso 2") and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onNode(hasContentDescription("Letra, Verso 2")).assertIsDisplayed()
    }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun tabletLibrary() = shot("23-tablet-biblioteca-horizontal") {
        BackstageApp(everywhere, SampleData.NOW, NoActions, initialTab = MainTab.Library, initialSong = SongSeed.of(SampleData.chart.song))
    }

    @Config(qualifiers = "+h1400dp")
    @Test fun filters() = shot("24-filtros") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            LibraryFiltersSheet(SampleData.library, LibraryFilters(tipo = "up-beat", themes = setOf("gozo")), set = {}, close = {})
        }
    }

    @Test fun songLoading() = shot("25-cancion-cargando") {
        Column(Modifier.fillMaxWidth().background(BS.base).verticalScroll(rememberScrollState())) {
            SongPage(SongSeed.of(SampleData.chart.song), null, retry = {})
        }
    }

    // Part 2b: the rehearsal mixes.

    private fun player(status: MixPlayer.Status = MixPlayer.Status.Playing) =
        MixPlayer.fixture(MainScope(), SampleData.mixState(status))

    @Config(qualifiers = "+h1500dp")
    @Test fun songMixes() = shot("26-cancion-mezclas") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            SongPage(SongSeed.of(SampleData.mixed.song), SongLoad.Loaded(SampleData.mixed), retry = {})
        }
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun songMixPlaying() = shot("27-cancion-mezcla-sonando") {
        CompositionLocalProvider(LocalMixPlayer provides remember { player() }) {
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                SongPage(SongSeed.of(SampleData.mixed.song), SongLoad.Loaded(SampleData.mixed), retry = {})
            }
        }
    }

    @Test fun miniPlayer() = shot("28-barra-reproductor") {
        val actions = remember { FakeActions(player(MixPlayer.Status.Paused)) }
        BackstageApp(everywhere, SampleData.NOW, actions, initialTab = MainTab.Library)
    }

    @Test fun playerSheet() = shot("29-reproductor") {
        val mixes = remember { player() }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) { MixPlayerSheet(state, mixes) }
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun songMixFailedLight() = shot("30-cancion-mezcla-error-claro", dark = false) {
        val failed = MixPlayer.Status.Failed(MixPlayer.CHECK_CONNECTION)
        CompositionLocalProvider(LocalMixPlayer provides remember { player(failed) }) {
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                SongPage(SongSeed.of(SampleData.mixed.song), SongLoad.Loaded(SampleData.mixed), retry = {})
            }
        }
    }

    /** A part slowed down and repeating, with its two ends on the wave. */
    @Test fun playerPractice() = shot("144-reproductor-practica") {
        val mixes = remember {
            MixPlayer.fixture(MainScope(), SampleData.mixState(MixPlayer.Status.Playing).let { it.copy(rate = 0.75f, loop = MixPlayer.Loop(it.duration * 0.2, it.duration * 0.4)) })
        }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) { MixPlayerSheet(state, mixes) }
    }

    @Test fun miniPlayerAlone() = shot("31-barra-sola") {
        val mixes = remember { player() }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(12.dp)) { MiniPlayerBar(state, mixes) {} }
    }

    // Part 3: «Avisos».

    private val clock = NoticesClock(now = { java.time.Instant.ofEpochMilli(SampleData.NOW) }, zone = { java.time.ZoneId.of("America/Mexico_City") })

    @Composable
    private fun sheet(state: com.owtbackstage.core.NoticesState) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 16.dp)) {
            NoticesSheet(state, open = {}, retry = {}, markAll = {}, close = {}, clock = clock)
        }
    }

    @Test fun homeBell() = shot("32-inicio-campana") {
        val actions = remember { FakeActions(notices = NoticesStore.fixture(SampleData.noticesState())) }
        BackstageApp(signedIn, SampleData.NOW, actions)
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun notices() = shot("33-avisos") { sheet(SampleData.noticesState()) }

    @Test fun noticesLoading() = shot("34-avisos-cargando") { sheet(SampleData.noticesState(loaded = false, items = emptyList())) }

    @Test fun noticesEmptyLight() = shot("35-avisos-vacio-claro", dark = false) {
        sheet(SampleData.noticesState(items = emptyList()).copy(unread = com.owtbackstage.core.NoticeUnread()))
    }

    @Test fun noticesFailed() = shot("36-avisos-error") {
        sheet(SampleData.noticesState(loaded = false, items = emptyList(), line = NoticesCopy.LOAD_FAILED))
    }

    @Config(qualifiers = "+h1100dp")
    @Test fun noticesLight() = shot("37-avisos-claro", dark = false) {
        sheet(SampleData.noticesState().copy(markLine = NoticesCopy.MARK_FAILED))
    }

    @Config(qualifiers = "w800dp-h1280dp-mdpi")
    @Test fun tabletBell() = shot("38-tablet-campana") {
        val actions = remember { FakeActions(notices = NoticesStore.fixture(SampleData.noticesState().copy(unread = com.owtbackstage.core.NoticeUnread(mapOf(com.owtbackstage.core.AppMinistry.Worship to 12))))) }
        BackstageApp(everywhere, SampleData.NOW, actions)
    }

    // Push (part 3b): Inicio's invite and the profile's rows, each state the phone can be in.

    /** A registration that has read [authorization] from the phone and, if given, ran «Probar notificación». */
    private fun push(authorization: PushAuthorization, outcome: PushTestOutcome? = null): PushRegistrar {
        val calls = PushRegistrar.Calls.inert.let { inert ->
            PushRegistrar.Calls(
                authorization = { authorization },
                fcmToken = inert.fcmToken,
                deleteFcmToken = inert.deleteFcmToken,
                post = inert.post,
                delete = inert.delete,
                test = { outcome ?: PushTestOutcome.Failed },
                now = { SampleData.NOW },
            )
        }
        return PushRegistrar(calls, MemoryKeyValueStore(), available = true).apply {
            runBlocking {
                becameActive()
                if (outcome != null) test()
            }
        }
    }

    @Test fun homePushInvite() = shot("39-inicio-activa-notificaciones") {
        val actions = remember { FakeActions(push = push(PushAuthorization.NotDetermined)) }
        BackstageApp(signedIn, SampleData.NOW, actions)
    }

    @Test fun homePushInviteLight() = shot("40-inicio-activa-notificaciones-claro", dark = false) {
        val actions = remember { FakeActions(push = push(PushAuthorization.NotDetermined)) }
        BackstageApp(signedIn, SampleData.NOW, actions)
    }

    @Config(qualifiers = "+h1400dp")
    @Test fun pushRows() = shot("41-perfil-notificaciones-estados") {
        val states = remember {
            listOf(
                push(PushAuthorization.NotDetermined),
                push(PushAuthorization.Denied),
                push(PushAuthorization.Authorized),
                push(PushAuthorization.Authorized, PushTestOutcome.Sent(1)),
                push(PushAuthorization.Authorized, PushTestOutcome.Silenced("Alabanza")),
                push(PushAuthorization.Authorized, PushTestOutcome.NotSent("no_device", emptyList())),
                push(PushAuthorization.Authorized, PushTestOutcome.NotSent(null, listOf("messaging/registration-token-not-registered"))),
            ).map { it.state.value }
        }
        Column(
            Modifier.fillMaxWidth().background(BS.base).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            states.forEach { PushProfileRows(it, enable = {}, openSettings = {}, test = {}) }
        }
    }

    private val profileSettings = ProfileSettings(
        name = "Anel Torres",
        alias = "Anita",
        email = "anel@example.com",
        hasPassword = true,
        themePref = ThemePref.Dark,
        emailPrefs = mapOf("emailAssigned" to true, "emailRemoved" to true, "emailRoleChanged" to false, "emailSetlist" to true),
        pushPrefs = mapOf("assignments" to true, "setlist" to true, "proposals" to true, "reminders" to false),
        calendar = CalendarFeed.Ready(
            FeedUrls("https://x/a.ics", "https://x/a.ics?solo=mios", "webcal://x/a.ics", "webcal://x/m.ics", "https://calendar.google.com/a", "https://calendar.google.com/m"),
            preview = false,
            intro = "Suscríbete y en el calendario de tu teléfono aparecen los servicios de Alabanza con canciones, tonos y equipo, los domingos de Oasis Kids con sus parejas y las reuniones de Jóvenes con hora, lugar y equipo. Se actualiza solo; donde te toca servir lleva una ⭐.",
        ),
        devices = listOf(
            ConnectedDevice("d1", "android", "2026-12-10T11:58:00.000Z", null, current = true),
            ConnectedDevice("d2", "ios", "2026-11-02T18:00:00.000Z", "2026-12-09T03:00:00.000Z", current = false),
        ),
    )

    @Config(qualifiers = "+h3000dp")
    @Test fun profileWithPush() = shot("42-perfil") {
        val actions = remember { FakeActions() }
        val availability by actions.availability.state.collectAsState()
        val state = remember { push(PushAuthorization.Authorized, PushTestOutcome.Sent(1)).state.value }
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) {
            ProfileSheet(
                SampleData.me,
                ProfileState(phase = ProfileState.Phase.Ready, settings = profileSettings, theme = ThemePref.Dark, pushLine = ProfileCopy.NOT_SAVED),
                availabilityEntry = { MyAvailabilityEntry(availability.summary, onClick = {}) },
                notifications = { PushProfileRows(state, enable = {}, openSettings = {}, test = {}) },
            ) {}
        }
    }

    /** An admin in the three ministries: the push switches grouped, «Propuestas» in the emails, the light theme. */
    @Config(qualifiers = "+h3400dp")
    @Test fun profileThreeMinistriesLight() = shot("43-perfil-tres-ministerios-claro", dark = false) {
        val me = Me(id = "m3", name = "Pablo Ríos", role = "admin", ministries = listOf("worship", "jovenes", "kids"))
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) {
            ProfileSheet(
                me,
                ProfileState(
                    phase = ProfileState.Phase.Ready,
                    settings = profileSettings.copy(alias = null, themePref = ThemePref.Light, pushPrefs = mapOf("jovenesClasses" to false)),
                    theme = ThemePref.Light,
                    savingPrefs = setOf("kidsAssigned"),
                ),
            ) {}
        }
    }

    /** The first read failed: the retry row, and no switches. */
    @Config(qualifiers = "+h1400dp")
    @Test fun profileLoadFailed() = shot("44-perfil-sin-cargar") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) {
            ProfileSheet(SampleData.jovenes, ProfileState(phase = ProfileState.Phase.Failed(ProfileCopy.LOAD_FAILED))) {}
        }
    }

    /** «Eliminar mi cuenta» after a 403 reauth_required: «Volver a entrar» first, the button off until then. */
    @Config(qualifiers = "+h1300dp")
    @Test fun deleteAccountNeedsReentry() = shot("45-eliminar-cuenta-volver-a-entrar") {
        DeleteAccountContent(
            ProfileState(settings = profileSettings, deletion = DeletionState(needsReauth = true)),
            ProfileHandlers(),
            close = {},
            modifier = Modifier.fillMaxWidth(),
        )
    }

    /** No answer came back: the line, and «Reintentar». */
    @Config(qualifiers = "+h1300dp")
    @Test fun deleteAccountNoAnswer() = shot("46-eliminar-cuenta-sin-respuesta", dark = false) {
        DeleteAccountContent(
            ProfileState(settings = profileSettings, deletion = DeletionState(line = AccountDeletionCopy.NO_ANSWER, offersRetry = true)),
            ProfileHandlers(),
            close = {},
            modifier = Modifier.fillMaxWidth(),
        )
    }

    @Test fun reentryCard() = shot("47-volver-a-entrar") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(24.dp)) {
            ReauthCard(ProfileCopy.REAUTH_EMAIL, reenter = {}, renewed = {}) { _, _ -> }
        }
    }

    private val jovenesBody: JovenesBody by lazy {
        val raw = java.io.File("../../contract/jovenes-bodies.json").readText()
        val list = BackstageJson.parseToJsonElement(raw).jsonObject["list"]!!.jsonObject["body"]!!
        BackstageJson.decodeFromJsonElement(JovenesBody.serializer(), list)
    }

    @Config(qualifiers = "+h2600dp")
    @Test fun jovenesHome() = shot("48-jovenes-inicio") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            JovenesHomeScreen(MinistryState(MinistryPhase.Loaded(jovenesBody)), JovenesHandlers(), availability = {}, pushInvite = null)
        }
    }

    @Config(qualifiers = "+h2200dp")
    @Test fun jovenesMeeting() = shot("49-jovenes-reunion") {
        val meeting = jovenesBody.meetings.first { it.forms.isNotEmpty() }
        Column(Modifier.fillMaxWidth().background(BS.base)) { JovenesMeetingPage(meeting, jovenesBody) {} }
    }

    @Config(qualifiers = "+h1300dp")
    @Test fun jovenesPartForm() = shot("50-jovenes-mi-parte") {
        val meeting = jovenesBody.meetings.first { it.forms.any { f -> f.mine } }
        val form = meeting.myForms.first()
        val words = jovenesBody.words(form.part)!!
        val values = form.values.copy(note = "Vamos a orar por las familias del grupo", music = words.music?.last()?.value)
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            PartFormSheet(form, words, PartFormState(typed = values, base = form.values, rev = "r1", message = JovenesCopy.STALE), type = {}, save = {}, close = {})
        }
    }

    @Config(qualifiers = "+h1600dp")
    @Test fun kidsPage() = shot("51-kids") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsScreen(MinistryState(MinistryPhase.Loaded(KidsMemberBody(SampleData.TODAY, sundays = SampleData.window.kids.orEmpty()))), availability = {}, pushInvite = null, retry = {})
        }
    }

    @Test fun ministryMenu() = shot("52-menu-de-ministerio") {
        val options = listOf(AppMinistry.Worship, AppMinistry.Kids, AppMinistry.Jovenes)
        TopBar(SampleData.me, back = null, profile = {}, title = {
            MinistryMenu(options, AppMinistry.Jovenes, NoticeUnread(mapOf(AppMinistry.Worship to 2)), {})
        })
    }

    @Config(qualifiers = "+h1400dp")
    @Test fun kidsFailed() = shot("53-kids-sin-cargar", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            KidsScreen(MinistryState(MinistryPhase.Failed), availability = {}, pushInvite = null, retry = {})
        }
    }

    /** Opened from Sunday's setlist, which plays it in G: the pill, the chords and the capo in G, «orig. A» beside it. */
    @Config(qualifiers = "+h2100dp")
    @Test fun songFromSetlist() = shot("54-cancion-desde-setlist") {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            CompositionLocalProvider(LocalOpenStage provides {}) {
                SongPage(SongSeed.of(SampleData.next.songs[0], SampleData.next.songs)!!, SongLoad.Loaded(SampleData.played), retry = {}, next = {})
            }
        }
    }

    /** The bar over a set's songs: where this one stands, and the ones at its sides. */
    @Test fun songInItsSet() = shot("54b-cancion-2-de-4") {
        val songs = SampleData.next.songs
        val steps = SongSeed.of(songs[1], songs, 1)!!.steps!!
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            TopBar(SampleData.me, back = {}, profile = {}, title = { SetStepper(steps, songs[1].title) {} })
            TopBar(SampleData.me, back = {}, profile = {}, title = { SetStepper(SongSeed.of(songs[0], songs, 0)!!.steps!!, songs[0].title) {} })
        }
    }

    /** The same with «A+» at its end and «Acordes» off, both kept from another day. */
    @Config(qualifiers = "+h2300dp")
    @Test fun songLargeText() = shot("55-cancion-letra-grande-claro", dark = false) {
        val context = LocalContext.current
        remember {
            SongReading(PrefsKeyValueStore(context, "song")).apply {
                textScale = SongTextScale.steps.last()
                showChords = false
            }
        }
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            SongPage(SongSeed.of(SampleData.next.songs[0])!!, SongLoad.Loaded(SampleData.played), retry = {})
        }
    }

    /** The play's whole set, as the sheet draws it; the song it was opened from is marked. */
    @Config(qualifiers = "+h1000dp")
    @Test fun playedSet() = shot("69-set-completo") {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 20.dp)) {
            PlayedSet(SampleData.played.history.first(), "gracia-sin-fin")
        }
    }

    @Config(qualifiers = "+h1000dp")
    @Test fun playedSetLight() = shot("70-set-completo-claro", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 20.dp)) {
            PlayedSet(SampleData.played.history.first(), "gracia-sin-fin")
        }
    }

    /** The tap itself: the card opens the set, and a song of the set opens in that day's key (Frank 2026-12-24). */
    @Config(qualifiers = "+h2400dp")
    @Test fun aPlayOpensItsWholeSet() {
        var opened: SongSeed? = null
        compose.setContent {
            BackstageTheme(dark = true) {
                CompositionLocalProvider(LocalOpenSong provides { opened = it }) {
                    Column(Modifier.fillMaxWidth().background(BS.base)) {
                        SongPage(SongSeed.of(SampleData.next.songs[0])!!, SongLoad.Loaded(SampleData.played), retry = {})
                    }
                }
            }
        }
        // The day with nothing stored is there and is no button.
        compose.onNode(hasContentDescription("6 de septiembre de 2026", substring = true)).assertHasNoClickAction()
        compose.onNodeWithText("Set completo").assertDoesNotExist()
        compose.onNode(hasContentDescription("29 de noviembre de 2026", substring = true)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Set completo").assertExists()
        compose.onNodeWithText("Esta canción").assertExists()
        compose.onNodeWithText("Ven a reinar").performClick()
        compose.waitForIdle()
        assertEquals("ven-a-reinar", opened?.slug)
        assertEquals("D", opened?.serviceKey)
        compose.onNodeWithText("Set completo").assertDoesNotExist()
    }

    /** Kids through the whole app, so its margin is the phone's and not the test's. */
    @Test fun kidsInTheApp() = shot("56-kids-en-la-app") {
        val body = KidsMemberBody(SampleData.TODAY, sundays = SampleData.window.kids.orEmpty())
        val actions = remember { FakeActions(kids = MinistryStore<KidsMemberBody>({ CalendarRead.Loaded(body) }, { it.today })) }
        val me = SampleData.me.copy(ministries = listOf("kids"))
        BackstageApp(AppState(phase = Phase.SignedIn(me), services = ServicesState.NotInWorship), SampleData.NOW, actions, initialTab = MainTab.Kids)
    }

    // Atril (ADR-0102).

    /** [hint]: a phone that has not opened Atril yet, which is told where to tap. */
    @Composable
    private fun Stand(stage: Stage, load: SongLoad?, hint: Boolean = false, go: (Int) -> Unit = {}) {
        val context = LocalContext.current
        remember { SongReading(PrefsKeyValueStore(context, "song")).also { reading -> if (!hint) while (reading.stageOpens()) Unit } }
        StageView(stage, load, retry = {}, go = go, close = {})
    }

    /** A song of thirty lines, which no phone holds on one page. */
    private val long = SampleData.played.copy(
        charts = listOf(SampleData.played.charts[0].copy(content = (1..30).joinToString("\n") { "[G]Línea $it" })),
    )
    private fun line(number: Int) = compose.onNode(hasContentDescription("Línea $number"))

    /** A tap [across] the screen, over the words. */
    private fun tapWords(across: Float) {
        compose.onRoot().performTouchInput { click(Offset(width * across, height * 0.6f)) }
        compose.waitForIdle()
    }

    @Test fun atril() = shot("140-atril") { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(SampleData.played)) }

    @Test fun atrilLyricsLight() = shot("141-atril-letra-claro", dark = false) {
        Stand(Stage(SampleData.next.songs, 1), SongLoad.Loaded(SampleData.lyrics))
    }

    /** One song that cannot be read: the words say so, and the way on stays. */
    @Test fun atrilFailed() = shot("142-atril-sin-cargar") {
        Stand(Stage(SampleData.next.songs, 2), SongLoad.Failed(AppController.NO_CONNECTION))
    }

    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    @Test fun atrilTablet() = shot("143-atril-tablet") { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(SampleData.played)) }

    /** The first times: the two zones over the words, and what each one does. */
    @Test fun atrilFirstTime() = shot("148-atril-primera-vez") { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(long), hint = true) }

    /** «Acordes» off: the words say there are chords, and the way to them. */
    @Test fun atrilHiddenChords() = shot("149-atril-acordes-ocultos") {
        val context = LocalContext.current
        remember { SongReading(PrefsKeyValueStore(context, "song")).apply { showChords = false } }
        Stand(Stage(SampleData.next.songs), SongLoad.Loaded(SampleData.played))
    }

    /** The right of the screen turns pages and then the song; the left, from the song's top, goes back to the last page of the one before. */
    @Test fun aTapTurnsThePageAndThenTheSong() {
        var stage by mutableStateOf(Stage(SampleData.next.songs))
        compose.setContent {
            BackstageTheme(dark = true) { Stand(stage, SongLoad.Loaded(long)) { stage = stage.copy(index = it) } }
        }
        line(1).assertIsDisplayed()
        line(30).assertIsNotDisplayed()
        tapWords(0.8f)
        assertEquals("the first tap turns the page, not the song", 0, stage.index)
        line(1).assertIsNotDisplayed()
        var taps = 1
        while (stage.index == 0 && taps < 20) { tapWords(0.8f); taps += 1 }
        assertEquals(1, stage.index)
        line(1).assertIsDisplayed()
        tapWords(0.1f)
        assertEquals(0, stage.index)
        line(30).assertIsDisplayed()
        line(1).assertIsNotDisplayed()
    }

    /** The first tap puts the zones away AND does what its zone says. */
    @Test fun theFirstTapOnTheZonesAlreadyTurnsThePage() {
        compose.setContent {
            BackstageTheme(dark = true) { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(long), hint = true) }
        }
        line(1).assertIsDisplayed()
        tapWords(0.8f)
        line(1).assertIsNotDisplayed()
    }

    /** The phone goes dark at sunset: the activity is made again, and the page and the key moved by hand stay. */
    @Test fun aNewActivityKeepsThePageAndTheKey() {
        val restoring = StateRestorationTester(compose)
        restoring.setContent {
            BackstageTheme(dark = true) { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(long)) }
        }
        compose.onNode(hasContentDescription("Subir medio tono")).performClick()
        compose.waitForIdle()
        compose.onNode(hasContentDescription("Canción 1 de 4, Tono A bemol")).assertExists()
        tapWords(0.8f)
        line(1).assertIsNotDisplayed()
        restoring.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        compose.onNode(hasContentDescription("Canción 1 de 4, Tono A bemol")).assertExists()
        line(1).assertIsNotDisplayed()
    }

    /** The key moved in Atril is the one the song's page shows when it closes, on the dial and in the head. */
    @Config(qualifiers = "+h2400dp")
    @Test fun aKeyMovedInAtrilStaysOnThePage() {
        var standing by mutableStateOf(true)
        val songs = SampleData.next.songs
        compose.setContent {
            BackstageTheme(dark = true) {
                CompositionLocalProvider(LocalSongReading provides rememberSongReading()) {
                    if (standing) {
                        Stand(Stage(songs), SongLoad.Loaded(SampleData.played))
                    } else {
                        Column(Modifier.fillMaxWidth().background(BS.base)) {
                            SongPage(SongSeed.of(songs[0], songs, 0)!!, SongLoad.Loaded(SampleData.played), retry = {})
                        }
                    }
                }
            }
        }
        compose.onNode(hasContentDescription("Subir medio tono")).performClick()
        standing = false
        compose.waitForIdle()
        compose.onNode(hasContentDescription("Tono A bemol", substring = true)).assertExists()
        compose.onNodeWithText("orig. A").assertExists()
    }

    /** Larger letters in the middle of a song: the same words stay at the top. */
    @Test fun aNewLetterSizeKeepsTheTopLine() {
        compose.setContent {
            BackstageTheme(dark = true) { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(long)) }
        }
        tapWords(0.8f)
        val first = (1..30).first { number -> runCatching { line(number).assertIsDisplayed() }.isSuccess }
        compose.onNode(hasContentDescription("Letra más grande")).performClick()
        compose.waitForIdle()
        line(first).assertIsDisplayed()
        line(first - 1).assertIsNotDisplayed()
    }

    /** A chart in plain text cannot be moved to the service's G: Atril's head says the A it is written in. */
    @Test fun theHeadSaysTheKeyOfAPlainChart() {
        val plain = SampleData.played.copy(charts = listOf(SongChart(key = "A", content = "A   D\nSanto", chordPro = false)))
        compose.setContent {
            BackstageTheme(dark = true) { Stand(Stage(SampleData.next.songs), SongLoad.Loaded(plain)) }
        }
        compose.onNode(hasContentDescription("Canción 1 de 4, Tono A")).assertExists()
    }

    /** The arrows name the song they go to, and the one with nowhere to go does nothing. */
    @Test fun theArrowsGoToTheSongsBeside() {
        val songs = SampleData.next.songs
        val went = mutableListOf<Int>()
        compose.setContent {
            BackstageTheme(dark = true) { SetStepper(SongSeed.of(songs[0], songs, 0)!!.steps!!, songs[0].title) { went += it } }
        }
        compose.onNode(hasContentDescription("Canción siguiente: Ven a reinar, tono D")).performClick()
        compose.onNode(hasContentDescription("Es la primera canción")).performClick()
        assertEquals(listOf(1), went)
    }

    /** «Sigue» at the end of a song opened from the set, in that song's own key; never from the Biblioteca. */
    @Config(qualifiers = "+h2400dp")
    @Test fun sigueOpensTheNextSongOfTheSet() {
        var opened: SongSeed? = null
        val songs = SampleData.next.songs
        compose.setContent {
            BackstageTheme(dark = true) {
                Column(Modifier.fillMaxWidth().background(BS.base)) {
                    SongPage(SongSeed.of(songs[0], songs)!!, SongLoad.Loaded(SampleData.played), retry = {}, next = { opened = it })
                }
            }
        }
        compose.onNode(hasContentDescription("Sigue: Ven a reinar, tono D")).performClick()
        assertEquals("ven-a-reinar", opened?.slug)
        assertEquals("fuego-nuevo", opened?.following?.slug)
    }
}
