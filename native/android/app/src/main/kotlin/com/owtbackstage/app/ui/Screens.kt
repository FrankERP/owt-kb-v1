package com.owtbackstage.app.ui

import androidx.activity.BackEventCompat
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.width
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.foundation.ScrollState
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import com.owtbackstage.core.CalendarMath
import com.owtbackstage.core.CalendarPick
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.MemberNotice
import com.owtbackstage.core.MinistryCopy
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.LibraryFilters
import androidx.compose.runtime.collectAsState
import com.owtbackstage.core.Panes
import com.owtbackstage.core.PushOpen
import com.owtbackstage.core.ServicePart
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.owtbackstage.app.R
import com.owtbackstage.app.VoiceProbeDoor
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppUpgrade
import com.owtbackstage.core.AppState
import com.owtbackstage.core.CalendarController
import com.owtbackstage.core.MyAvailabilityStore
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.NoticeRoute
import com.owtbackstage.core.PushRegistrar
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.ProfileCopy
import com.owtbackstage.core.ProfileState
import com.owtbackstage.core.ProfileStore
import com.owtbackstage.core.ReauthOutcome
import com.owtbackstage.core.RehearsalLoad
import com.owtbackstage.core.AppMinistry
import com.owtbackstage.core.AdminProposal
import com.owtbackstage.core.AdminProposalReview
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.DraftService
import com.owtbackstage.core.DraftServicesStore
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.SongEditFinish
import com.owtbackstage.core.YearSummaryController
import com.owtbackstage.core.ActivityController
import com.owtbackstage.core.PeopleController
import com.owtbackstage.core.SongEditorController
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.MonthPlanPhotos
import com.owtbackstage.core.MonthRolesStore
import com.owtbackstage.core.PlannedService
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamEditTarget
import com.owtbackstage.core.AvailabilityController
import com.owtbackstage.core.RulesController
import com.owtbackstage.core.MonthEditController
import com.owtbackstage.core.MonthPlanController
import com.owtbackstage.core.ProgramEditor
import com.owtbackstage.core.PlannedMeeting
import com.owtbackstage.core.JovenesClassesController
import com.owtbackstage.core.JovenesPlannerController
import com.owtbackstage.core.KidsPlannerController
import com.owtbackstage.core.AdminOptionsCopy
import com.owtbackstage.core.ProposalComposer
import com.owtbackstage.core.ServiceIntegrityStore
import com.owtbackstage.core.Destination
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.JovenesForm
import com.owtbackstage.core.JovenesPartValues
import com.owtbackstage.core.JovenesPartWords
import com.owtbackstage.core.KidsMemberBody
import com.owtbackstage.core.MainDestinations
import com.owtbackstage.core.MinistryChoice
import com.owtbackstage.core.MinistryState
import com.owtbackstage.core.MinistryStore
import com.owtbackstage.core.PartForm
import com.owtbackstage.core.asksForNotifications
import kotlinx.coroutines.flow.StateFlow
import com.owtbackstage.core.NoticesState
import com.owtbackstage.core.NoticesStore
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.Stage
import com.owtbackstage.core.Connection
import com.owtbackstage.core.HomeGreeting
import com.owtbackstage.core.HomeHead
import com.owtbackstage.core.HomePick
import com.owtbackstage.core.Me
import com.owtbackstage.core.steps
import com.owtbackstage.core.Phase
import com.owtbackstage.core.ServiceMonth
import com.owtbackstage.core.ServicesState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.filterNotNull

/** What the screens can ask for. The activity wires it to the controller; a test passes no-ops. */
interface AppActions {
    fun signIn()
    fun retryServices()
    fun reconnect()
    fun signOut()
    suspend fun refresh()

    /** The Calendario tab's windows. */
    val calendar: CalendarController

    /** «Mi disponibilidad». */
    val availability: MyAvailabilityStore

    /** The Biblioteca and the songs' pages. */
    val library: LibraryStore

    /** The rehearsal mixes' player; none in a drawing test, where the mixes draw at rest. */
    val mixes: MixPlayer? get() = null

    /** «Ensayar el setlist»: a service's mixes in order and its YouTube lists; null when the session ended. */
    suspend fun rehearsal(service: AppService): RehearsalLoad? = null

    /** A YouTube list, in the browser; false when nothing could open it. */
    fun openList(url: String): Boolean = false

    /** «Avisos»: the bell's count and the sheet's list; none in a drawing test that does not show the bell. */
    val notices: NoticesStore? get() = null

    /** Push: this install's registration; none in a drawing test, where no push row shows. */
    val push: PushRegistrar? get() = null

    /** A tapped push, waiting to open; none in a drawing test. */
    val pushOpens: StateFlow<PushOpen?>? get() = null

    /** The tapped push has opened. */
    fun pushOpened() {}

    /** «Actualiza Backstage»: the server's line once a call answered 426; none in a drawing test. */
    val upgradeRequired: StateFlow<String?>? get() = null

    /** «Activar»: the phone's prompt, or its settings when the prompt already ran. */
    fun enablePush() {}

    /** «Abrir ajustes»: this app's notification settings. */
    fun openPushSettings() {}

    /** «Tu perfil»: the settings, the switches, the theme; none in a drawing test that does not open it. */
    val profile: ProfileStore? get() = null

    /** The site's address, for «Aviso de privacidad» and «Ayuda y soporte». */
    val origin: String get() = AppConfig.PRODUCTION_ORIGIN

    /** «Volver a entrar»: a second sign-in while signed in; [done] gets how it ended. */
    fun reenter(done: (ReauthOutcome) -> Unit) = done(ReauthOutcome.NotCompleted)

    /** How a «Volver a entrar» ended when the card that asked was gone; [reentrySaid] once it is shown. */
    val lateReentry: StateFlow<ReauthOutcome?>? get() = null
    fun reentrySaid() {}

    /** «Cambiar foto»: the phone's photo picker; the photo goes to the profile store. */
    fun pickPhoto() {}

    /** «Descargar mis servicios (.ics)»: the phone's own «save as», for the file the profile store holds. */
    fun saveCalendarFile() {}

    /** Jóvenes' page data; none in a drawing test that does not show it. */
    val jovenes: MinistryStore<JovenesBody>? get() = null

    /** Oasis Kids' page data. */
    val kids: MinistryStore<KidsMemberBody>? get() = null

    /** The ministry showing, kept per person across launches. */
    val ministryChoice: MinistryChoice? get() = null

    /** «Mi parte»: a form for one part, over Jóvenes' store. */
    fun partForm(token: String, form: JovenesForm, words: JovenesPartWords, rev: String?): PartForm? = null

    /** The admin's proposals queue (an admin or super-admin); none in a drawing test. */
    val adminProposals: AdminProposalsStore? get() = null

    /** «Servicios sin publicar». */
    val draftServices: DraftServicesStore? get() = null

    /** «Roles del mes»: one store per visit, opened on [month]. */
    fun monthRoles(month: String): MonthRolesStore? = null

    /** What the admin rows on a service's page and under Inicio's next service run with. */
    val serviceAdminTools: ServiceAdminTools? get() = null

    /** «Datos de servicios» on the Admin tab. */
    val serviceIntegrity: ServiceIntegrityStore? get() = null

    /** «Proponer setlist» for one service's Lead; [proposes] says whether this build can open it. */
    fun proposalComposer(roleId: String): ProposalComposer? = null
    val proposes: Boolean get() = false

    /** Whether this build has the Kids and Jóvenes planners (the server still decides who may plan). */
    val planners: Boolean get() = false

    /** The Kids planner (a Kids manager or a planner); [toast] may be called off the main thread. */
    fun kidsPlanner(toast: (AppToast) -> Unit): KidsPlannerController? = null

    /** «Planear» for Jóvenes: meetings, and the groups' classes. */
    fun jovenesPlanner(): JovenesPlannerController? = null
    fun jovenesClasses(): JovenesClassesController? = null

    /** A meeting opened from the planner, read by its token. */
    fun plannedMeeting(token: String, date: String): PlannedMeeting? = null

    /** «Editar el programa» from a member's meeting page. */
    fun programEditor(token: String, date: String, toast: (AppToast) -> Unit, launch: (suspend () -> Unit) -> Unit): ProgramEditor? = null

    /** «Mi parte» over a planned meeting's own store. */
    fun partFormOver(store: MinistryStore<JovenesBody>, token: String, form: JovenesForm, words: JovenesPartWords, rev: String?): PartForm? = null

    /** «Generar mes»: one plan for the whole app, so a plan in progress survives leaving the page. */
    val monthPlan: MonthPlanController? get() = null

    /** «Editar mes», «Reglas del planeador» and «Disponibilidad»: one controller per visit. */
    fun monthEdit(today: String): MonthEditController? = null
    fun plannerRules(): RulesController? = null
    fun teamAvailability(): AvailabilityController? = null

    /** «Editar equipo» over a proposed service of «Generar mes», or over a saved service. */
    fun proposalTeamEdit(target: TeamEditTarget.Proposal, planned: PlannedService, photos: Map<String, String>): TeamEditController? = null
    fun serviceTeamEdit(roleId: String, date: String): TeamEditController? = null

    /** Whether the signed-in person manages songs (the server still decides on every call). */
    val managesSongs: Boolean get() = false

    /** The song editor: a new song (null) or one song by id. */
    fun songEditor(songId: String?): SongEditorController? = null

    /** «Personas», «Actividad» and «Resumen del año»: one controller per visit. */
    fun people(): PeopleController? = null
    fun activity(): ActivityController? = null
    fun yearSummary(): YearSummaryController? = null

    /** A photo for someone else («Personas»): the picker, made square, then [done] with the JPEG. */
    fun pickPersonPhoto(done: (ByteArray) -> Unit) {}

    /** A draft service's publish flow. */
    fun draftPublication(roleId: String): PublicationController? = null

    /**
     * «Mi parte»'s open form, held by the app so a rotation or a theme change keeps what was typed (Fable review
     * 2026-12-23). A drawing test holds nothing.
     */
    var heldPart: OpenPartForm?
        get() = null
        set(_) {}

    /** A service's page (or Inicio's next service) showed: «abrió el servicio» for the admins' activity view. */
    fun serviceOpened(id: String) {}

    /** Inicio's services read again if they are more than ten minutes old. */
    fun refreshIfStale() {}

    /** Runs [work] where the controllers live (the app's worker), then [then] on the main thread with its answer. */
    fun <T> perform(work: suspend () -> T, then: (T) -> Unit = {})
}

/** «Abrió el servicio» (the admins' activity view): what a service's page and Inicio's next service call when shown. */
val LocalServiceOpened = androidx.compose.runtime.staticCompositionLocalOf<(String) -> Unit> { {} }

/**
 * The admin's rows on a service's page and under Inicio's next service, for an admin only (null for everyone else):
 * the tools, the proposals queue for the card's «Setlist propuesto», and how a proposal opens on Inicio.
 */
class ServiceAdminHost(val tools: ServiceAdminTools, val proposals: AdminProposalsStore?, val openProposal: (String) -> Unit)

val LocalServiceAdmin = androidx.compose.runtime.compositionLocalOf<ServiceAdminHost?> { null }

/** What the player reads when there is no player (a drawing test). */
private val NoMix = kotlinx.coroutines.flow.MutableStateFlow(MixPlayer.State())

/** What the bell reads when there is no store (a drawing test). */
private val NoNotices = kotlinx.coroutines.flow.MutableStateFlow(NoticesState())

/** What «Actualiza Backstage» reads when there is no client (a drawing test). */
private val NoUpgrade = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)

/** [AppActions.perform] with nothing to hand back. */
fun AppActions.act(work: suspend () -> Unit) = perform(work)

/** The whole app for one state: the sign-in screen, the offline screen, or Inicio and a service's page. */
@Composable
fun BackstageApp(state: AppState, now: Long, actions: AppActions, initialTab: MainTab = MainTab.Home, initialSong: SongSeed? = null) {
    val upgrade by (actions.upgradeRequired ?: NoUpgrade).collectAsState()
    Box(Modifier.fillMaxSize().background(BS.base)) {
        // A build the server no longer serves (426, Fable review 2026-12-23): one screen over everything, whatever
        // the phase, since every call would fail anyway. The session is kept, so the new build opens signed in.
        val line = upgrade
        if (line != null) {
            UpgradeScreen(line)
        } else {
            when (val phase = state.phase) {
                // Under the phone's own launch screen (MainActivity holds it), or a frame of the page's background.
                Phase.Starting -> Unit
                Phase.Entering -> BoxWithConstraints { LaunchSkeleton(Panes.two(maxWidth.value, maxHeight.value)) }
                is Phase.SignedOut -> SignInScreen(phase.notice, busy = false, onSignIn = actions::signIn)
                Phase.SigningIn -> SignInScreen(null, busy = true, onSignIn = {})
                Phase.Offline -> OfflineScreen(state.banner, actions::reconnect)
                is Phase.SignedIn -> SignedIn(phase.me, state, now, actions, initialTab, initialSong)
            }
        }
    }
}

/** Inicio before anything is known: its bar, its greeting and its cards as blocks, where they will be ([two]: a tablet's). */
@Composable
fun LaunchSkeleton(two: Boolean = false) {
    Column(Modifier.fillMaxSize().clearAndSetSemantics { contentDescription = "Abriendo Backstage" }) {
        Column(Modifier.background(BS.base).statusBarsPadding()) {
            Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp)) {
                Image(
                    painterResource(R.drawable.backstage_mark),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)),
                )
                Text("BACKSTAGE", style = bsLabel(15, 0.2f), color = BS.ink, modifier = Modifier.align(Alignment.Center))
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        }
        ReadingColumn(max = if (two) 1200.dp else 1000.dp) {
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 28.dp)) {
                SkeletonBlock(110.dp, 16.dp)
                Spacer(Modifier.height(12.dp))
                SkeletonBlock(260.dp, 40.dp, 10.dp)
                ServicesSkeleton(two)
            }
        }
    }
}

@Composable
fun SignInScreen(notice: String?, busy: Boolean, onSignIn: () -> Unit) {
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxSize().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Spacer(Modifier.weight(1f))
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Image(
                    painterResource(R.drawable.backstage_mark),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(88.dp).clip(RoundedCornerShape(22.dp)),
                )
                Text("BACKSTAGE", style = bsDisplay(44, tracking = 0.045.em), color = BS.ink)
                Text("OASIS", style = bsLabel(13, 0.22f), color = BS.sheetTitle)
            }
            Spacer(Modifier.weight(1f))
            if (notice != null) {
                Text(notice, style = bsBody(15), color = BS.warning, textAlign = TextAlign.Center, modifier = Modifier.announced())
            }
            BrandButton("Entrar", onSignIn, busy = busy)
            Text(
                "Se abrirá la página de Backstage para que entres con tu cuenta y confirmes.",
                style = bsBody(14),
                color = BS.inkDim,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** «Actualiza Backstage»: the server's line, and how to get the new APK (the /android page, ADR-0105). */
@Composable
fun UpgradeScreen(message: String) {
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Image(
                painterResource(R.drawable.backstage_mark),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(72.dp).clip(RoundedCornerShape(18.dp)),
            )
            Text(AppUpgrade.TITLE, style = bsDisplay(30), color = BS.ink, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
            Text(message, style = bsBody(17), color = BS.inkMuted, textAlign = TextAlign.Center)
            UpgradeDownloadButton()
            Text(AppUpgrade.HOW, style = bsBody(15), color = BS.inkDim, textAlign = TextAlign.Center)
        }
    }
}

@Composable
fun OfflineScreen(banner: String?, reconnect: () -> Unit) =
    QuietState(banner ?: "No pudimos conectar con Backstage.", QuietIcon.Offline, Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), run = reconnect)

/** The tabs, as on the iPhone: Inicio, and Calendario and Biblioteca for the worship team. */
enum class MainTab(val label: String) { Home("Inicio"), Calendar("Calendario"), Library("Biblioteca"), Admin("Admin"), Jovenes("Jóvenes"), Kids("Kids") }

private fun Destination.tab(): MainTab = when (this) {
    Destination.Home -> MainTab.Home
    Destination.Calendar -> MainTab.Calendar
    Destination.Library -> MainTab.Library
    Destination.Admin -> MainTab.Admin
    Destination.Jovenes -> MainTab.Jovenes
    Destination.Kids -> MainTab.Kids
}

/** A song's page kept across a rotation: the row's seed, as JSON. */
private val SeedSaver = Saver<MutableState<SongSeed?>, String>(
    save = { state -> state.value?.let { BackstageJson.encodeToString(SongSeed.serializer(), it) } ?: "" },
    restore = { saved -> mutableStateOf(saved.takeIf { it.isNotEmpty() }?.let { runCatching { BackstageJson.decodeFromString(SongSeed.serializer(), it) }.getOrNull() }) },
)

/** Atril kept across a theme change: the set on the stand and the song it shows. */
private val StageSaver = Saver<MutableState<Stage?>, String>(
    save = { state -> state.value?.let { BackstageJson.encodeToString(Stage.serializer(), it) } ?: "" },
    restore = { saved -> mutableStateOf(saved.takeIf { it.isNotEmpty() }?.let { runCatching { BackstageJson.decodeFromString(Stage.serializer(), it) }.getOrNull() }) },
)

private val FiltersSaver = Saver<MutableState<LibraryFilters>, String>(
    save = { BackstageJson.encodeToString(LibraryFilters.serializer(), it.value) },
    restore = { saved -> mutableStateOf(runCatching { BackstageJson.decodeFromString(LibraryFilters.serializer(), saved) }.getOrDefault(LibraryFilters())) },
)

/** The iPhone's `MainDestinations`: Alabanza (or a super-admin) gets the Calendario tab. */
fun Me.inWorship(): Boolean = role == "super-admin" || "worship" in ministries

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun SignedIn(me: Me, state: AppState, now: Long, actions: AppActions, initialTab: MainTab = MainTab.Home, initialSong: SongSeed? = null) {
    val worship = me.inWorship()
    // The ministry switch: someone in more than one ministry sees one at a time, kept per person across launches.
    val ministries = MainDestinations.ministries(me)
    var ministryWire by rememberSaveable(me.id) { mutableStateOf(actions.ministryChoice?.stored(me.id)) }
    val showing = MainDestinations.showing(ministryWire, ministries)
    val destinations = MainDestinations.of(me, showing)
    val tabs = destinations.map { it.tab() }
    // «Mi disponibilidad» lives on the Calendario when there is one, else on Inicio, else Jóvenes, else Kids.
    val availabilityTab = MainDestinations.availabilityIn(destinations).tab()
    var tabName by rememberSaveable { mutableStateOf(initialTab.name) }
    val tab = MainTab.entries.firstOrNull { it.name == tabName }?.takeIf { it in tabs } ?: tabs.first()
    var meetingToken by rememberSaveable { mutableStateOf<String?>(null) }
    // Admin: a proposal's page (on the Admin tab or pushed on Inicio), a past one, «Servicios sin publicar», a draft.
    var adminProposalId by rememberSaveable { mutableStateOf<String?>(null) }
    var homeProposalId by rememberSaveable { mutableStateOf<String?>(null) }
    var adminArchived by remember { mutableStateOf<AdminProposal?>(null) }
    var adminDraftsOn by rememberSaveable { mutableStateOf(false) }
    var adminDraft by remember { mutableStateOf<DraftService?>(null) }
    // «Roles del mes», and a published service opened from it.
    var adminRolesMonth by rememberSaveable { mutableStateOf<String?>(null) }
    val adminRoles = adminRolesMonth?.let { month -> remember(month) { actions.monthRoles(month) } }
    var adminService by remember { mutableStateOf<AppService?>(null) }
    var adminIntegrityOn by rememberSaveable { mutableStateOf(false) }
    // «Opciones de servicios»: «Generar mes» (plan), «Editar mes» (month), «Reglas» (rules), «Disponibilidad» (availability).
    var adminSection by rememberSaveable { mutableStateOf<String?>(null) }
    var rulesOverPlan by rememberSaveable { mutableStateOf(false) }
    var adminLeaveAsks by remember { mutableStateOf(0) }
    var addingSong by remember { mutableStateOf(false) }
    val songCatalog by actions.library.songCatalog.collectAsState()
    val monthPlanState by (actions.monthPlan?.state ?: NoMonthPlan).collectAsState()
    // «Proponer setlist»: the service whose composer is open, on the tab it was opened from.
    var proposingId by rememberSaveable { mutableStateOf<String?>(null) }
    var proposingTab by rememberSaveable { mutableStateOf<String?>(null) }
    var proposeLeaveAsks by remember { mutableStateOf(0) }
    // The planners: Kids' and Jóvenes' «Planear», a meeting opened from it, and the program editor.
    var kidsPlanOn by rememberSaveable { mutableStateOf(false) }
    var kidsLeaveAsks by remember { mutableStateOf(0) }
    var jovenesPlanOn by rememberSaveable { mutableStateOf(false) }
    var plannedToken by rememberSaveable { mutableStateOf<String?>(null) }
    var plannedDate by rememberSaveable { mutableStateOf<String?>(null) }
    var editingProgram by remember { mutableStateOf<Pair<String, String>?>(null) }
    val adminState by (actions.adminProposals?.state ?: NoAdminProposals).collectAsState()
    val draftsState by (actions.draftServices?.state ?: NoDrafts).collectAsState()
    val integrityState by (actions.serviceIntegrity?.state ?: NoIntegrity).collectAsState()
    var meetingListOn by rememberSaveable { mutableStateOf(false) }
    var meetingFilter by rememberSaveable { mutableStateOf("all") }
    // «Mi parte» (Fable review 2026-12-23): the open form lives in the app ([AppActions.heldPart]), so a rotation or a
    // theme change finds it with what was typed. Only which form is open (meeting token and part) and the typed words
    // go in the saved state, so after a process death the form opens again, once Jóvenes' data is read, with them.
    var fillingToken by rememberSaveable { mutableStateOf<String?>(null) }
    var fillingPart by rememberSaveable { mutableStateOf<String?>(null) }
    var fillingTyped by rememberSaveable(saver = PartValuesSaver) { mutableStateOf<JovenesPartValues?>(null) }
    var filling by remember {
        mutableStateOf(actions.heldPart?.takeIf { it.token == fillingToken && it.form.part == fillingPart })
    }
    fun openForm(open: OpenPartForm?) {
        filling = open
        actions.heldPart = open
        fillingToken = open?.token
        fillingPart = open?.form?.part
        fillingTyped = null
    }
    val jovenesState by (actions.jovenes?.state ?: NoJovenes).collectAsState()
    val kidsState by (actions.kids?.state ?: NoKids).collectAsState()
    var homeOpenId by rememberSaveable { mutableStateOf<String?>(null) }
    var calendarOpenId by rememberSaveable { mutableStateOf<String?>(null) }
    // A tablet's Calendario: a day of «Mes» or a meeting chosen to stand beside the list ([CalendarPick.wire]); a service
    // chosen there is [calendarOpenId], so it is still open as a page when the tablet turns into a phone's width.
    var calendarPickWire by rememberSaveable { mutableStateOf<String?>(null) }
    val calendarPick = CalendarPick.from(calendarPickWire) ?: calendarOpenId?.let { CalendarPick.service(it) }
    var availabilityOn by rememberSaveable { mutableStateOf(false) }
    // A song's page on top of each tab (from a setlist, or the Biblioteca's list).
    var homeSong by rememberSaveable(saver = SeedSaver) { mutableStateOf<SongSeed?>(null) }
    var calendarSong by rememberSaveable(saver = SeedSaver) { mutableStateOf<SongSeed?>(null) }
    var librarySong by rememberSaveable(saver = SeedSaver) { mutableStateOf(if (initialTab == MainTab.Library) initialSong else null) }
    var ministrySong by rememberSaveable(saver = SeedSaver) { mutableStateOf<SongSeed?>(null) }
    /** Atril, over everything while it is open. */
    var stage by rememberSaveable(saver = StageSaver) { mutableStateOf<Stage?>(null) }
    val stageOpener: (Stage) -> Unit = remember { { opened: Stage -> stage = opened } }
    // How songs are read here, and the key each one was moved to: the pages' and Atril's alike.
    val songReading = rememberSongReading()
    var libraryQuery by rememberSaveable { mutableStateOf("") }
    // A tablet's Biblioteca: the chosen song has the whole screen, the list put away (iOS `songAlone`).
    var libraryAlone by rememberSaveable { mutableStateOf(false) }
    var libraryFilters by rememberSaveable(saver = FiltersSaver) { mutableStateOf(LibraryFilters()) }
    var editingFilters by rememberSaveable { mutableStateOf(false) }
    // Kept outside the page: the tablet's split and the phone's list are the same list, wherever it is drawn.
    val libraryScroll = rememberLazyListState()
    val catalogue by actions.library.catalogue.collectAsState()
    val libraryBanner by actions.library.banner.collectAsState()
    var showingProfile by rememberSaveable { mutableStateOf(false) }
    var onlyMine by rememberSaveable { mutableStateOf(false) }
    var appToast by remember { mutableStateOf<AppToast?>(null) }
    val footBars = remember { FootBars() }
    val pageScrolls = remember { PageScrolls() }
    val mainHandler = remember { android.os.Handler(android.os.Looper.getMainLooper()) }
    val postToast: (AppToast) -> Unit = remember { { said -> mainHandler.post { appToast = said } } }
    val calendarState by actions.calendar.state.collectAsState()
    val availabilityState by actions.availability.state.collectAsState()
    val loaded = state.services as? ServicesState.Loaded
    val mixes = actions.mixes
    val mix by (mixes?.state ?: NoMix).collectAsState()
    var showingPlayer by rememberSaveable { mutableStateOf(false) }
    // The bar's stop, or a mix that ended the session, closes the full player too.
    LaunchedEffect(mix.track == null) { if (mix.track == null) showingPlayer = false }
    val noticesStore = actions.notices
    val notices by (noticesStore?.state ?: NoNotices).collectAsState()
    var showingNotices by rememberSaveable { mutableStateOf(false) }
    val pushStore = actions.push
    val push by (pushStore?.state ?: NoPush).collectAsState()
    val pushOpen by (actions.pushOpens ?: NoPushOpen).collectAsState()
    // The part of a service a tapped push or aviso is about, for the one page it opened.
    var landing by remember { mutableStateOf<ServiceLanding?>(null) }
    val profileStore = actions.profile
    val profileState by (profileStore?.state ?: NoProfile).collectAsState()
    // «Activa las notificaciones» on Inicio (only for the people the app asks), under «Mi disponibilidad».
    val pushInvite: (@Composable () -> Unit)? = if (pushStore != null && me.asksForNotifications) {
        {
            PushInviteRow(
                push, now,
                enable = actions::enablePush,
                notNow = { actions.act { pushStore.snoozeInvite() } },
            )
        }
    } else {
        null
    }

    val reads = CalendarController.Reads.of(me)
    LaunchedEffect(me.id, worship, reads) {
        if (worship) {
            actions.act {
                if (actions.calendar.attach(reads)) actions.calendar.reload()
                actions.calendar.loadIfNeeded()
            }
        }
    }
    // The entry rows say how many days are marked, so the read starts with the session, not with the screen.
    LaunchedEffect(me.id) { actions.act { actions.availability.loadIfNeeded() } }
    // Jóvenes and Kids read when their page first shows.
    LaunchedEffect(tab) {
        when (tab) {
            MainTab.Jovenes -> actions.jovenes?.let { store -> actions.act { store.loadIfNeeded() } }
            MainTab.Kids -> actions.kids?.let { store -> actions.act { store.loadIfNeeded() } }
            else -> Unit
        }
    }
    // A meeting that is not there after a reload: back to the list, with the same words as the iPhone.
    val openMeeting = meetingToken?.let { jovenesState.body?.meeting(it) }
    LaunchedEffect(meetingToken, jovenesState.body) {
        if (meetingToken != null && jovenesState.body != null && openMeeting == null) {
            meetingToken = null
            appToast = AppToast.bad(JovenesCopy.GONE)
        }
    }
    // The Biblioteca reads its list when it is opened, and again after ten minutes away.
    LaunchedEffect(tab) { if (tab == MainTab.Library) actions.act { actions.library.loadCatalogue() } }
    // A «Guardado» that lands after the screen closed («Guardar y salir») still shows, here.
    LaunchedEffect(availabilityState.toast, availabilityOn) {
        val line = availabilityState.toast
        if (!availabilityOn && line != null) {
            appToast = line
            actions.act { actions.availability.consumeToast() }
        }
    }
    LaunchedEffect(actions.lateReentry) {
        actions.lateReentry?.filterNotNull()?.collect { outcome ->
            appToast = outcome.toast
            actions.reentrySaid()
        }
    }
    LaunchedEffect(appToast) {
        if (appToast == null) return@LaunchedEffect
        delay(AppToast.MILLIS)
        appToast = null
    }

    val showingAvailability = availabilityOn && tab == availabilityTab
    fun openAvailability() {
        tabName = availabilityTab.name
        availabilityOn = true
    }
    val homeService = homeOpenId?.let { id -> loaded?.services?.firstOrNull { it.id == id } }
    val calendarService = calendarOpenId?.let { id ->
        calendarState.window?.services?.firstOrNull { it.id == id } ?: loaded?.services?.firstOrNull { it.id == id }
    }
    val openService = when {
        showingAvailability -> null
        tab == MainTab.Home -> homeService
        tab == MainTab.Calendar -> calendarService
        else -> null
    }
    val openSong = when {
        showingAvailability -> null
        tab == MainTab.Home -> homeSong
        tab == MainTab.Calendar -> calendarSong
        tab == MainTab.Library -> librarySong
        else -> ministrySong
    }
    // The songs under the one showing, per tab: a song opened from another song's «Set completo» goes back to it.
    var songTrails by remember { mutableStateOf<Map<String, List<SongSeed>>>(emptyMap()) }
    fun showSong(seed: SongSeed?) {
        when (tab) {
            MainTab.Home -> homeSong = seed
            MainTab.Calendar -> calendarSong = seed
            MainTab.Library -> librarySong = seed
            MainTab.Admin, MainTab.Jovenes, MainTab.Kids -> ministrySong = seed
        }
    }
    fun closeSong() {
        val trail = songTrails[tab.name].orEmpty()
        songTrails = songTrails + (tab.name to trail.dropLast(1))
        showSong(trail.lastOrNull())
    }
    fun closeService() {
        if (tab == MainTab.Home) {
            homeOpenId = null
        } else {
            calendarOpenId = null
            calendarPickWire = null
        }
    }
    // The admin's pages one over another, the one on top first.
    val adminPages: List<String> = when (tab) {
        MainTab.Admin -> listOfNotNull(
            adminDraft?.let { "draft:${it.id}" },
            adminService?.let { "s:${it.id}" },
            adminProposalId?.let { "p:$it" },
            adminArchived?.let { "a:${it.id}" },
            "roles".takeIf { adminRoles != null },
            "drafts".takeIf { adminDraftsOn },
            "integrity".takeIf { adminIntegrityOn },
            "rules".takeIf { rulesOverPlan },
            adminSection,
        )
        MainTab.Home -> listOfNotNull(homeProposalId?.takeIf { homeService == null }?.let { "p:$it" })
        else -> emptyList()
    }
    val adminKey: String? = adminPages.firstOrNull()
    fun openRoles() {
        adminRolesMonth = MonthRolesStore.start(draftsState.services, DayMath.cdmxToday(System.currentTimeMillis()))
    }
    fun closeAdmin() {
        if (tab == MainTab.Home) { homeProposalId = null; return }
        when {
            adminDraft != null -> adminDraft = null
            adminService != null -> adminService = null
            adminProposalId != null -> adminProposalId = null
            adminArchived != null -> adminArchived = null
            adminRoles != null -> adminRolesMonth = null
            adminDraftsOn -> adminDraftsOn = false
            adminIntegrityOn -> adminIntegrityOn = false
            adminKey in ADMIN_ASKS -> adminLeaveAsks++
            else -> adminSection = null
        }
    }
    val proposingService = proposingId?.takeIf { proposingTab == tab.name }?.let { id ->
        loaded?.services?.firstOrNull { it.id == id } ?: calendarState.window?.services?.firstOrNull { it.id == id }
    }
    val proposeOpener: ((AppService) -> Unit)? = if (!actions.proposes) null else { service ->
        proposingTab = tab.name
        proposingId = service.id
    }
    var rehearsing by remember { mutableStateOf<AppService?>(null) }
    val rehearseOpener: ((AppService) -> Unit)? = remember(mixes == null) { if (mixes == null) null else { service -> rehearsing = service } }
    val kidsRoot = MainDestinations.kidsOpensPlanner(me)
    val plannerKey: String? = when (tab) {
        MainTab.Kids -> if (kidsPlanOn && !kidsRoot) "kplan" else null
        MainTab.Jovenes -> plannedToken?.let { "pm:$it" } ?: if (jovenesPlanOn) "jplan" else null
        else -> null
    }
    fun closePlanner() {
        when {
            tab == MainTab.Kids -> kidsLeaveAsks++
            plannedToken != null -> { plannedToken = null; plannedDate = null }
            else -> jovenesPlanOn = false
        }
    }
    val inMeeting = tab == MainTab.Jovenes && openMeeting != null
    val inMeetingList = tab == MainTab.Jovenes && meetingListOn && !inMeeting
    fun back() = when {
        // The song alone on a tablet: Back brings the list back first, as the iPad's swipe does.
        libraryAlone && tab == MainTab.Library && librarySong != null -> libraryAlone = false
        openSong != null -> closeSong()
        inMeeting -> meetingToken = null
        inMeetingList -> meetingListOn = false
        proposingService != null -> proposeLeaveAsks++
        plannerKey != null && !inMeeting -> closePlanner()
        adminKey != null -> closeAdmin()
        else -> closeService()
    }
    val songOpener: (SongSeed) -> Unit = { seed ->
        songTrails = songTrails - tab.name
        showSong(seed)
    }
    /** From a song's page to another: the first one waits under it. */
    val songFromSong: (SongSeed) -> Unit = { seed ->
        openSong?.let { songTrails = songTrails + (tab.name to songTrails[tab.name].orEmpty() + it) }
        showSong(seed)
    }
    /** Another song of the set takes this one's place, so Back still returns to the service. */
    val songNext: (SongSeed) -> Unit = { seed -> showSong(seed) }
    val songTurn = rememberSongTurn()
    fun select(t: MainTab) {
        if (t == tab) {
            // The tab already on screen: back to its root, as on the iPhone.
            when (t) {
                MainTab.Home -> { homeOpenId = null; homeSong = null; homeProposalId = null }
                MainTab.Admin -> {
                    // Only what is on screen can ask: under another page it would never hear it.
                    if (adminKey in ADMIN_ASKS) {
                        adminLeaveAsks++
                    } else {
                        adminDraft = null; adminProposalId = null; adminArchived = null; adminDraftsOn = false; adminIntegrityOn = false
                        adminRolesMonth = null; adminService = null
                        adminSection = null; rulesOverPlan = false; ministrySong = null
                    }
                }
                MainTab.Calendar -> { calendarOpenId = null; calendarPickWire = null; calendarSong = null }
                MainTab.Library -> librarySong = null
                MainTab.Jovenes -> { meetingToken = null; meetingListOn = false; ministrySong = null; jovenesPlanOn = false; plannedToken = null }
                MainTab.Kids -> { ministrySong = null; if (kidsPlanOn) kidsLeaveAsks++ }
            }
        } else {
            tabName = t.name
        }
    }
    fun chooseMinistry(ministry: AppMinistry) {
        ministryWire = ministry.wire
        actions.ministryChoice?.keep(me.id, ministry)
        availabilityOn = false
    }
    /** What brought someone to Admin is newer than what it holds: it says what to do next only once it has read again. */
    fun readAdminAgain() {
        actions.reconnect()
        actions.serviceIntegrity?.let { store -> actions.act { store.load() } }
        actions.adminProposals?.let { store -> actions.act { store.loadAgain() } }
        actions.draftServices?.let { store -> actions.act { store.loadAgain() } }
    }
    /**
     * A tapped push or aviso opens what it is about: its ministry first (when the person has it), then its service on
     * Inicio, its Jóvenes meeting, or that ministry's page.
     */
    fun openRoute(route: NoticeRoute, fallback: AppMinistry?, part: ServicePart? = null) {
        landing = null
        showingNotices = false
        showingProfile = false
        showingPlayer = false
        rehearsing = null
        stage = null
        availabilityOn = false
        val ministry = route.ministry ?: fallback ?: AppMinistry.Worship
        if (ministry in ministries) chooseMinistry(ministry)
        when (route) {
            is NoticeRoute.JovenesMeeting -> {
                tabName = MainTab.Jovenes.name
                meetingListOn = false
                meetingToken = route.token
            }
            NoticeRoute.Jovenes -> {
                tabName = MainTab.Jovenes.name
                meetingToken = null
                meetingListOn = false
            }
            NoticeRoute.Kids -> tabName = MainTab.Kids.name
            NoticeRoute.AdminAvailability -> if (Destination.Admin in MainDestinations.of(me)) {
                adminDraft = null
                adminProposalId = null
                adminArchived = null
                adminDraftsOn = false
                adminRolesMonth = null
                adminService = null
                adminIntegrityOn = false
                rulesOverPlan = false
                adminSection = "availability"
                tabName = MainTab.Admin.name
                readAdminAgain()
            } else {
                tabName = MainTab.Home.name
            }
            NoticeRoute.Admin -> if (Destination.Admin in MainDestinations.of(me)) {
                adminDraft = null
                adminProposalId = null
                adminArchived = null
                adminDraftsOn = false
                adminRolesMonth = null
                adminService = null
                tabName = MainTab.Admin.name
                readAdminAgain()
            } else {
                tabName = MainTab.Home.name
            }
            is NoticeRoute.Proposal -> {
                val service = route.proposalService(loaded?.services.orEmpty())
                homeSong = null
                if (service != null) {
                    homeOpenId = null
                    proposingTab = MainTab.Home.name
                    proposingId = service.id
                    if (part == ServicePart.Review) landing = ServiceLanding(service.id, part)
                } else {
                    homeOpenId = route.serviceId(loaded?.services.orEmpty())
                }
                tabName = MainTab.Home.name
            }
            else -> when (ministry) {
                AppMinistry.Jovenes -> tabName = MainTab.Jovenes.name
                AppMinistry.Kids -> tabName = MainTab.Kids.name
                AppMinistry.Worship -> {
                    // A song opens over its service, which is where Back returns.
                    homeSong = route.song(loaded?.services.orEmpty())
                    songTrails = songTrails - MainTab.Home.name
                    homeOpenId = route.serviceId(loaded?.services.orEmpty())
                    val opened = homeOpenId
                    if (opened != null && part != null) landing = ServiceLanding(opened, part)
                    tabName = MainTab.Home.name
                }
            }
        }
    }
    // The system's back does what the top bar's arrow does, and the finger sees it coming: the page follows it, over the
    // one it uncovers. A page with something to lose has a handler of its own inside, which goes first while it is on.
    // How many pages are open over the tab's root, a song's apart.
    val pagesUp = adminPages.size + listOf(
        openService != null, inMeeting, tab == MainTab.Jovenes && meetingListOn, proposingService != null,
        tab == MainTab.Jovenes && jovenesPlanOn, tab == MainTab.Jovenes && plannedToken != null, plannerKey == "kplan",
    ).count { it }
    val overRoot = openService != null || inMeeting || inMeetingList || proposingService != null || plannerKey != null || adminKey != null
    var pull by remember { mutableStateOf<PagePull?>(null) }
    BackHandler(enabled = !showingAvailability && openSong == null && !overRoot && tab != tabs.first()) { tabName = tabs.first().name }
    PredictiveBackHandler(enabled = showingAvailability || openSong != null || overRoot) { finger ->
        try {
            finger.collect { pull = PagePull(it.progress, fromLeft = it.swipeEdge != BackEventCompat.EDGE_RIGHT) }
            pull = null
            if (showingAvailability) availabilityOn = false else back()
        } catch (e: CancellationException) {
            // Let go without leaving.
            pull = null
        }
    }

    // A tapped push opens what it is about, like a tapped notice: its service on Inicio when it is listed, else
    // Inicio. It waits while the services are still loading, so a push that launched the app still finds its service.
    LaunchedEffect(pushOpen, state.services is ServicesState.Loading) {
        val open = pushOpen ?: return@LaunchedEffect
        if (state.services is ServicesState.Loading) return@LaunchedEffect
        openRoute(NoticeRoute.from(open.path), null, ServicePart.of(open.kind, open.title))
        actions.pushOpened()
    }

    val entry: @Composable () -> Unit = { MyAvailabilityEntry(availabilityState.summary, { openAvailability() }) }

    val pageStates = rememberPageStates()

    // An admin's rows on a service's page and under Inicio's next service; a proposal opened there pushes on Inicio.
    val adminTools = actions.serviceAdminTools
    val adminHost = remember(me.reviewsProposals, adminTools) {
        if (me.reviewsProposals && adminTools != null) {
            ServiceAdminHost(adminTools, actions.adminProposals) { id ->
                homeSong = null
                homeOpenId = null
                homeProposalId = id
            }
        } else null
    }
    // The Admin tab's badge and Inicio's «Setlist propuesto» read the queue from launch.
    LaunchedEffect(me.id, me.reviewsProposals) {
        val store = actions.adminProposals
        if (me.reviewsProposals && store != null) actions.act { store.loadIfIdle() }
    }
    // A publish or unpublish: «Publicado»/«Despublicado», and Inicio's list reads again.
    LaunchedEffect(draftsState.toast) {
        val toast = draftsState.toast ?: return@LaunchedEffect
        appToast = toast
        actions.draftServices?.clearToast()
        actions.act { actions.refresh() }
    }

    CompositionLocalProvider(
        LocalMixPlayer provides mixes,
        LocalServiceOpened provides actions::serviceOpened,
        LocalServiceAdmin provides adminHost,
        LocalPropose provides proposeOpener,
        LocalRehearse provides rehearseOpener,
        LocalOpenStage provides stageOpener,
        LocalSongReading provides songReading,
        LocalFootBars provides footBars,
        LocalPageScrolls provides pageScrolls,
    ) {
    // Under Atril the app is still there and out of reach: TalkBack reads only the stand.
    BoxWithConstraints(Modifier.fillMaxSize().then(if (stage != null) Modifier.clearAndSetSemantics { } else Modifier)) {
        val screenWidth = maxWidth
        val wide = Panes.rail(maxWidth.value)
        val two = Panes.two(maxWidth.value, maxHeight.value)
        val bar = tabs.size > 1 && !showingAvailability
        // A tablet's Biblioteca and Calendario keep the list on the left and what was chosen in it on the right.
        val libraryTwo = Panes.library(maxWidth.value)
        val librarySplit = tab == MainTab.Library && libraryTwo
        val calendarSplit = tab == MainTab.Calendar && two
        // With no song beside the list, or no room for both sides, the list is all there is.
        LaunchedEffect(libraryTwo, librarySong == null) { if (!libraryTwo || librarySong == null) libraryAlone = false }
        val songAlone = libraryAlone && librarySplit && librarySong != null && !showingAvailability
        val pageSong = if (librarySplit) null else openSong
        val trail = songTrails[tab.name].orEmpty()
        /** The page with [song] on it, or with what is under every song. */
        fun page(song: SongSeed?, songsUnder: Int) = Page(
            tab,
            showingAvailability,
            // Beside its list it is no page of its own, unless another one covers them both.
            openService.takeUnless { calendarSplit && song == null && proposingService == null },
            song,
            meeting = if (showingAvailability || !inMeeting) null else meetingToken,
            meetingList = !showingAvailability && inMeetingList,
            admin = if (showingAvailability || song != null) null else adminKey,
            propose = if (showingAvailability || song != null) null else proposingService?.id,
            planner = if (showingAvailability || song != null || inMeeting) null else plannerKey,
            // «Mi disponibilidad» covers whatever its tab had open.
            depth = if (showingAvailability) 9 else pagesUp + if (song != null) 1 + songsUnder else 0,
        )
        val current = page(pageSong, if (pageSong != null) trail.size else 0)
        // What [back] uncovers, for the finger to see while it pulls. Null where there is nothing to show first: Back asks
        // («¿Salir sin guardar?»), it closes one side of the tablet, or the bars come back with the page.
        val under: Page? = when {
            showingAvailability -> null
            pageSong != null -> page(trail.lastOrNull(), maxOf(0, trail.size - 1))
            inMeeting -> current.copy(meeting = null, meetingList = meetingListOn, planner = plannerKey, depth = current.depth - 1)
            inMeetingList -> current.copy(meetingList = false, depth = current.depth - 1)
            proposingService != null || plannerKey == "kplan" || adminKey in ADMIN_ASKS -> null
            plannerKey != null -> current.copy(planner = "jplan".takeIf { plannedToken != null && jovenesPlanOn }, depth = current.depth - 1)
            adminKey != null -> current.copy(admin = adminPages.getOrNull(1), depth = current.depth - 1)
            current.service != null -> current.copy(service = null, depth = current.depth - 1)
            else -> null
        }
        val moving = rememberPageTransition(current, under, pull)
        LaunchedEffect(current.key) {
            // «Mi disponibilidad» and the tablet's split cover pages that are still open: nothing closed.
            if (showingAvailability || librarySplit) return@LaunchedEffect
            val open = setOf(
                Page(tab, false, null).key,
                Page(tab, false, openService).key,
                Page(tab, false, null, meeting = if (inMeeting) meetingToken else null).key,
                Page(tab, false, null, meetingList = tab == MainTab.Jovenes && meetingListOn).key,
                // Under a song, or under the draft opened from «Servicios sin publicar».
                Page(tab, false, openService, admin = adminKey, propose = proposingService?.id).key,
                Page(tab, false, null, admin = "drafts").key,
                // Under a service opened from «Roles del mes».
                Page(tab, false, null, admin = if (adminRoles != null) "roles" else null).key,
                // Under a meeting opened from Jóvenes' «Planear».
                Page(tab, false, null, planner = if (tab == MainTab.Jovenes && jovenesPlanOn) "jplan" else null).key,
            ) + trail.map { Page(tab, false, openService, it).key }
            pageStates.landed(current.key, "${tab.name}|", open)
        }
        Row(Modifier.fillMaxSize()) {
            if (bar && wide) {
                NavigationRail(containerColor = BS.base) {
                    Spacer(Modifier.height(12.dp))
                    tabs.forEach { t ->
                        NavigationRailItem(
                            selected = t == tab,
                            onClick = { select(t) },
                            icon = { TabIcon(t, t == tab, if (t == MainTab.Admin) adminState.pendingCount else 0) },
                            label = { Text(t.label, style = bsBody(13, BodyWeight.Semibold)) },
                            colors = NavigationRailItemDefaults.colors(
                                selectedTextColor = BS.accent,
                                unselectedTextColor = BS.inkDim,
                                indicatorColor = BS.accent.copy(alpha = 0.12f),
                            ),
                        )
                    }
                }
                Box(Modifier.fillMaxHeight().width(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            }
            // A song alone has the whole screen: no top bar over it, so it keeps clear of the phone's status bar itself.
            Column(Modifier.weight(1f).fillMaxHeight().then(if (songAlone) Modifier.statusBarsPadding() else Modifier)) {
                if (!showingAvailability) {
                    if (!songAlone) {
                        // A tab's own page, one column of it, tells the bar where it is; under any other the line stays.
                        val top = Page(tab, false, null).key
                        val told = current.key == top && !librarySplit && !calendarSplit &&
                            tab != MainTab.Admin && !(tab == MainTab.Kids && kidsRoot && actions.planners)
                        val edge = with(LocalDensity.current) { 8.dp.roundToPx() }
                        val songSteps = current.song?.steps
                        TopBar(
                            me,
                            back = if (current.key != Page(tab, false, null).key) ({ back() }) else null,
                            // A song of a set says there where it stands and what is at its sides.
                            title = if (songSteps != null) {
                                { SetStepper(songSteps, current.song?.title.orEmpty(), songTurn::go) }
                            } else if (ministries.size > 1) {
                                {
                                    MinistryMenu(
                                        ministries, showing, notices.unread, ::chooseMinistry,
                                        proposals = MinistryCopy.proposals(me.reviewsProposals, adminState.pendingCount),
                                    )
                                }
                            } else {
                                null
                            },
                            profile = { showingProfile = true },
                            bell = if (noticesStore != null) ({ NoticesBell(notices.totalUnread) { showingNotices = true } }) else null,
                            // iOS «Editar mes»: its back goes to Admin, and says so.
                            backLabel = if (current.admin == "month") "Volver a Admin" else "Volver",
                            under = { !told || pageScrolls.under(top, edge) },
                            // Edge to edge: a service's page wears its day up to the top of the screen, behind the
                            // phone's status bar. A song's page stays neutral there: its colour is its own record's,
                            // blurred behind its head, and there is no way yet to take that colour for the bar.
                            tint = if (current.isServicePage) current.service?.let { toneShade(it.kind) } else null,
                        )
                    }
                    (state.connection as? Connection.Offline)?.let { OfflineStrip(it.shownSince, now, actions::reconnect) }
                    AppUpdateStrip()
                }
                // The tab bar already stands on the phone's buttons, so inside it nobody makes room for them twice.
                val insets = if (bar && !wide) Modifier.consumeWindowInsets(WindowInsets.navigationBars) else Modifier
                // A loaded mix keeps its bar on every page; the page ends above it, so nothing hides behind.
                val playerBar = mixes != null && mix.track != null && !showingAvailability
                Box(Modifier.weight(1f).fillMaxWidth().then(insets)) {
                    moving.AnimatedContent(
                        // The page ends above the bar, and the bar above the phone's own buttons.
                        modifier = Modifier.fillMaxSize().then(if (playerBar) Modifier.navigationBarsPadding().padding(bottom = 76.dp) else Modifier),
                        transitionSpec = {
                            val way = if (targetState.tab != initialState.tab) {
                                Motion.Appear togetherWith Motion.Vanish
                            } else if (targetState.depth > initialState.depth) {
                                (slideInHorizontally(Motion.enter(Motion.SLOW)) { it / 3 } + Motion.Appear) togetherWith Motion.Vanish
                            } else {
                                val finger = pull
                                if (finger != null) EnterTransition.None togetherWith Motion.pulledAway(toRight = finger.fromLeft)
                                else Motion.Appear togetherWith (slideOutHorizontally(Motion.enter()) { it / 3 } + fadeOut(Motion.enter()))
                            }
                            // The deeper page stands over the other one, whichever of the two is leaving.
                            way.apply { targetContentZIndex = targetState.depth.toFloat() }
                        },
                        contentKey = { it.key },
                    ) { page ->
                        // A page hides the one under it; the one the finger holds has an edge of its own.
                        val held = pull != null && under != null && page.key == current.key
                        PageSurface(held) { pageStates.Keep(page.key) {
                        when {
                            page.availability -> Box(Modifier.statusBarsPadding()) {
                                MyAvailabilityScreen(availabilityState, actions, back = { availabilityOn = false }, services = loaded?.services.orEmpty())
                            }
                            page.song != null -> CompositionLocalProvider(LocalOpenSong provides songFromSong) {
                                SongSet(page.song, songTurn, page.key == current.key, change = songNext) { song, next ->
                                    SongScreen(song, actions, close = { closeSong() }, next = next?.let { go -> { go() } })
                                }
                            }
                            page.propose != null -> {
                                val service = proposingService
                                val composer = remember(page.propose) { actions.proposalComposer(page.propose) }
                                if (service != null && composer != null) {
                                    val runner = remember(actions) { actions.adminRunner() }
                                    ProposalComposerPage(
                                        service,
                                        composer,
                                        actions.library,
                                        runner,
                                        leave = { proposingId = null; proposingTab = null; actions.act { actions.refresh() } },
                                        showsClose = false,
                                        leaveRequests = proposeLeaveAsks,
                                        landing = landing?.takeIf { it.part == ServicePart.Review && it.roleId == service.id },
                                    )
                                }
                            }
                            page.service != null -> CompositionLocalProvider(LocalOpenSong provides if (worship) songOpener else null) {
                                ServicePage(
                                    page.service,
                                    if (page.tab == MainTab.Calendar) calendarState.window?.today ?: loaded?.today.orEmpty() else loaded?.today.orEmpty(),
                                    leave = { closeService() },
                                    landing = landing?.takeIf { page.tab == MainTab.Home && it.roleId == page.service.id },
                                    shaded = true,
                                )
                            }
                            page.admin == "plan" -> actions.monthPlan?.let { plan ->
                                val runner = remember(actions) { actions.adminRunner() }
                                val services = loaded?.services.orEmpty()
                                MonthPlanScreen(
                                    plan,
                                    runner,
                                    toast = { appToast = it },
                                    storedDates = remember(services) { services.map { it.date }.toSet() },
                                    photos = remember(services) { MonthPlanPhotos.from(services) },
                                    seeRules = { rulesOverPlan = true },
                                    openDrafts = { adminDraftsOn = true },
                                    teamEditFor = { target, planned, photos -> actions.proposalTeamEdit(target, planned, photos)!! },
                                    leave = { adminSection = null },
                                    leaveRequests = adminLeaveAsks,
                                )
                            }
                            page.admin == "month" -> {
                                val today = loaded?.today ?: DayMath.cdmxToday(System.currentTimeMillis())
                                val controller = remember { actions.monthEdit(today) }
                                val runner = remember(actions) { actions.adminRunner() }
                                val services = loaded?.services.orEmpty()
                                if (controller != null) {
                                    MonthEditScreen(controller, runner, remember(services) { MonthPlanPhotos.from(services) }, leave = { adminSection = null }, leaveRequests = adminLeaveAsks)
                                }
                            }
                            page.admin == "rules" -> {
                                val controller = remember(rulesOverPlan) { actions.plannerRules() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) {
                                    RulesScreen(
                                        controller,
                                        runner,
                                        postToast,
                                        leave = { if (rulesOverPlan) rulesOverPlan = false else adminSection = null },
                                        leaveRequests = adminLeaveAsks,
                                    )
                                }
                            }
                            page.admin == "availability" -> {
                                val controller = remember { actions.teamAvailability() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) {
                                    TeamAvailabilityScreen(
                                        controller,
                                        runner,
                                        postToast,
                                        teamEditFor = { roleId, date -> actions.serviceTeamEdit(roleId, date)!! },
                                        leave = { adminSection = null },
                                    )
                                }
                            }
                            page.admin == "activity" -> {
                                val controller = remember { actions.activity() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) ActivityScreen(controller, runner)
                            }
                            page.admin == "year" -> {
                                val controller = remember { actions.yearSummary() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) YearSummaryScreen(controller, runner)
                            }
                            page.admin == "probe" -> VoiceProbeDoor.Page()
                            page.admin == "people" -> {
                                val controller = remember { actions.people() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) {
                                    PeopleScreen(
                                        controller,
                                        runner,
                                        postToast,
                                        pickPhoto = { done -> actions.pickPersonPhoto(done) },
                                        reenter = actions::reenter,
                                    )
                                }
                            }
                            page.admin == "integrity" -> actions.serviceIntegrity?.let { store ->
                                val runner = remember(actions) { actions.adminRunner() }
                                ServiceIntegrityScreen(store, runner)
                            }
                            page.admin != null -> {
                                val proposals = actions.adminProposals
                                val drafts = actions.draftServices
                                val runner = remember(actions) { actions.adminRunner() }
                                val covers = remember(catalogue) { (catalogue as? Catalogue.Loaded)?.let { adminCovers(it) }.orEmpty() }
                                val id = page.admin.substringAfter(':')
                                when {
                                    page.admin.startsWith("p:") && proposals != null -> key(id) {
                                        val review = remember(id) { AdminProposalReview(id, proposals) }
                                        CompositionLocalProvider(LocalOpenSong provides songOpener) {
                                            AdminProposalDetail(review, proposals, runner, covers)
                                        }
                                    }
                                    // Kept with its page: closed, it is still drawn while the page leaves.
                                    page.admin.startsWith("a:") -> remember(id) { adminArchived }?.let { ArchivedProposalDetail(it, covers) }
                                    page.admin == "drafts" && drafts != null -> DraftServicesScreen(drafts, runner, openRoles = ::openRoles) { adminDraft = it }
                                    page.admin == "roles" -> remember { adminRoles }?.let { store ->
                                        MonthRolesScreen(store, runner, draftsState.publicationChanges) { service ->
                                            val held = loaded?.services?.firstOrNull { it.id == service.id }
                                            when {
                                                // One on its way: a second tap would leave a page under a page.
                                                store.state.value.opening != null -> {}
                                                !service.published -> adminDraft = service.draft
                                                held != null -> adminService = held
                                                // Outside the services list (a past day): that month's own read has it.
                                                else -> runner.perform({ store.open(service) }) { found ->
                                                    if (found != null && adminRolesMonth != null) adminService = found
                                                }
                                            }
                                        }
                                    }
                                    page.admin.startsWith("s:") -> remember(id) { adminService }?.let { opened ->
                                        CompositionLocalProvider(LocalOpenSong provides songOpener) {
                                            ServicePage(
                                                loaded?.services?.firstOrNull { it.id == opened.id } ?: opened,
                                                loaded?.today ?: DayMath.cdmxToday(System.currentTimeMillis()),
                                                leave = { adminService = null },
                                            )
                                        }
                                    }
                                    page.admin.startsWith("draft:") -> {
                                        val row = remember(id) { adminDraft }
                                        val controller = row?.let { r -> remember(r.id) { actions.draftPublication(r.id) } }
                                        val tools = actions.serviceAdminTools
                                        if (row != null && controller != null) {
                                            DraftServicePage(
                                                row,
                                                controller,
                                                runner,
                                                leave = { adminDraft = null },
                                                messages = tools?.let { t ->
                                                    {
                                                        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                                            ServiceEditRows(row.id, row.date, null, t)
                                                            ServiceMessagesEntry(row.id, t.messages, runner)
                                                        }
                                                    }
                                                },
                                            )
                                        }
                                    }
                                }
                            }
                            page.tab == MainTab.Admin -> {
                                val proposals = actions.adminProposals
                                val drafts = actions.draftServices
                                if (proposals != null && drafts != null) {
                                    val runner = remember(actions) { actions.adminRunner() }
                                    AdminTab(
                                        proposals,
                                        drafts,
                                        runner,
                                        open = { adminProposalId = it },
                                        openArchived = { adminArchived = it },
                                        openDrafts = { adminDraftsOn = true },
                                        openRoles = ::openRoles,
                                        options = {
                                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                                actions.monthPlan?.let { plan -> MonthPlanOption(plan) { adminSection = "plan" } }
                                                if (actions.monthPlan != null) {
                                                    MonthEditOption { adminSection = "month" }
                                                    RulesOption { adminSection = "rules" }
                                                    TeamAvailabilityOption { adminSection = "availability" }
                                                }
                                                actions.serviceIntegrity?.let { store -> ServiceIntegrityOption(store, runner) { adminIntegrityOn = true } }
                                                if (actions.planners) {
                                                    ActivityOption { adminSection = "activity" }
                                                    if (me.seesYearSummary) YearSummaryOption { adminSection = "year" }
                                                    if (me.managesPeople) PeopleOption { adminSection = "people" }
                                                    // Empty unless the build carries the hidden voice test (docs/VOICE_PROBE.md).
                                                    if (me.managesPeople) VoiceProbeDoor.Entry { adminSection = "probe" }
                                                }
                                            }
                                        },
                                        optionsAttention = AdminOptionsCopy.attention(monthPlanState.pending, integrityState.entry),
                                        services = loaded?.services,
                                        servicesReadAt = state.servicesReadAt,
                                        clear = { at -> actions.serviceIntegrity == null || AdminOptionsCopy.clear(monthPlanState.pending, integrityState, at) },
                                        integrityReadAt = integrityState.readAt,
                                        readOthers = { now ->
                                            if (now) actions.reconnect() else actions.refreshIfStale()
                                            actions.serviceIntegrity?.let { store -> actions.act { if (now) store.load() else store.loadIfNeeded() } }
                                        },
                                        plan = { month ->
                                            actions.monthPlan?.let { plan -> actions.act { plan.openOn(month) } }
                                            adminSection = "plan"
                                        },
                                    )
                                }
                            }
                            page.planner == "kplan" -> {
                                val controller = remember { actions.kidsPlanner(postToast) }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) {
                                    KidsPlannerScreen(
                                        controller,
                                        runner,
                                        postToast,
                                        lostAccess = { actions.act { actions.refresh(); actions.kids?.reload() } },
                                        leave = { kidsPlanOn = false },
                                        leaveRequests = kidsLeaveAsks,
                                    )
                                }
                            }
                            page.planner == "jplan" -> {
                                val planner = remember { actions.jovenesPlanner() }
                                val classes = remember { actions.jovenesClasses() }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (planner != null && classes != null) {
                                    JovenesPlannerScreen(
                                        planner,
                                        classes,
                                        runner,
                                        postToast,
                                        openMeeting = { token, date -> plannedDate = date; plannedToken = token },
                                        lostAccess = { actions.act { actions.refresh(); actions.jovenes?.reload() } },
                                        leave = { jovenesPlanOn = false },
                                    )
                                }
                            }
                            page.planner?.startsWith("pm:") == true -> {
                                val token = page.planner.removePrefix("pm:")
                                val planned = remember(token) { actions.plannedMeeting(token, plannedDate.orEmpty()) }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (planned != null) {
                                    PlannedMeetingPage(
                                        planned,
                                        token,
                                        runner,
                                        postToast,
                                        fill = { form, body ->
                                            val m = body.meeting(token)
                                            val words = body.words(form.part)
                                            val part = if (m != null && words != null) actions.partFormOver(planned.store, token, form, words, m.rev) else null
                                            if (part != null && words != null) openForm(OpenPartForm(token, form, words, part))
                                        },
                                        gone = { plannedToken = null; plannedDate = null },
                                    )
                                }
                            }
                            page.meeting != null -> {
                                val body = jovenesState.body
                                val meeting = body?.meeting(page.meeting)
                                if (body != null && meeting != null) {
                                    JovenesMeetingPage(
                                        meeting,
                                        body,
                                        editProgram = if (actions.planners) ({ editingProgram = meeting.token to meeting.date }) else null,
                                        // «+ FOTO» under the reader's own seat: the profile, where the photo is set (iOS).
                                        addPhoto = { showingProfile = true },
                                    ) { form -> openForm(startFilling(actions, meeting.token, meeting.rev, form, body)) }
                                }
                            }
                            page.tab == MainTab.Jovenes -> {
                                val store = actions.jovenes
                                Refreshable(page.key, { done -> actions.perform({ store?.reload() }) { done() } }) {
                                    ReadingColumn(max = 1000.dp) {
                                        val body = jovenesState.body
                                        if (page.meetingList && body != null) {
                                            JovenesListScreen(body, meetingFilter, { meetingFilter = it }) { meetingToken = it }
                                        } else {
                                            JovenesHomeScreen(
                                                jovenesState,
                                                JovenesHandlers(
                                                    open = { meetingToken = it },
                                                    fill = { token, form ->
                                                        val b = jovenesState.body
                                                        val m = b?.meeting(token)
                                                        if (b != null && m != null) openForm(startFilling(actions, token, m.rev, form, b))
                                                    },
                                                    calendar = { meetingListOn = true },
                                                    retry = { store?.let { s -> actions.act { s.retry() } } },
                                                    addPhoto = { showingProfile = true },
                                                ),
                                                availability = if (availabilityTab == MainTab.Jovenes) ({ openAvailability() }) else null,
                                                pushInvite = if (MainDestinations.invitesPush(me, AppMinistry.Jovenes)) pushInvite else null,
                                                plan = if (actions.planners) ({ jovenesPlanOn = true }) else null,
                                            )
                                        }
                                    }
                                }
                            }
                            page.tab == MainTab.Kids && kidsRoot && actions.planners -> {
                                val controller = remember { actions.kidsPlanner(postToast) }
                                val runner = remember(actions) { actions.adminRunner() }
                                if (controller != null) {
                                    KidsPlannerScreen(
                                        controller,
                                        runner,
                                        postToast,
                                        lostAccess = { actions.act { actions.refresh() } },
                                        leave = null,
                                    )
                                }
                            }
                            page.tab == MainTab.Kids -> {
                                val store = actions.kids
                                Refreshable(page.key, { done -> actions.perform({ store?.reload() }) { done() } }) {
                                    ReadingColumn(max = 1000.dp) {
                                        KidsScreen(
                                            kidsState,
                                            availability = if (availabilityTab == MainTab.Kids) ({ openAvailability() }) else null,
                                            pushInvite = if (MainDestinations.invitesPush(me, AppMinistry.Kids)) pushInvite else null,
                                            retry = { store?.let { s -> actions.act { s.retry() } } },
                                            plan = if (actions.planners) ({ kidsPlanOn = true }) else null,
                                        )
                                    }
                                }
                            }
                            page.tab == MainTab.Calendar -> {
                                // A tablet keeps beside the list whatever was chosen in it (iOS 1.1.0): a service, a Jóvenes
                                // meeting or a day of «Mes»; with nothing chosen, the next day that has anything.
                                val beside = if (two) rememberCalendarBeside(calendarState, calendarPick) else null
                                val openCalendarService: (AppService) -> Unit = { service ->
                                    calendarOpenId = service.id
                                    calendarPickWire = null
                                }
                                val besideMeeting: (String) -> Unit = { token ->
                                    calendarOpenId = null
                                    calendarPickWire = CalendarPick.meeting(token).wire
                                }
                                ListAndDetail(
                                    two,
                                    screenWidth,
                                    beside,
                                    { shown -> shown.joinToString("|") { it.id } },
                                    // The list marks every entry shown beside it itself (a day may show several).
                                    row = { null },
                                    nothing = { Box(Modifier.fillMaxSize()) },
                                    list = {
                                        Refreshable(page.key, { done -> actions.perform({ actions.calendar.reload() }) { done() } }) {
                                            ReadingColumn(max = 1100.dp) {
                                                CalendarScreen(
                                                    calendarState, actions, open = openCalendarService, availabilityEntry = entry,
                                                    openMeeting = when {
                                                        two -> besideMeeting
                                                        // Its page lives in Jóvenes, so the way there is a tapped aviso's.
                                                        AppMinistry.Jovenes in ministries -> {
                                                            { token: String -> openRoute(NoticeRoute.JovenesMeeting(token), AppMinistry.Jovenes) }
                                                        }
                                                        else -> null
                                                    },
                                                    beside = beside,
                                                    pickDay = if (two) {
                                                        { date: String ->
                                                            calendarOpenId = null
                                                            calendarPickWire = CalendarPick.Day(date).wire
                                                        }
                                                    } else {
                                                        null
                                                    },
                                                )
                                            }
                                        }
                                    },
                                ) { shown ->
                                    val window = calendarState.window
                                    val today = window?.today ?: loaded?.today.orEmpty()
                                    // «Quién ya lo vio»: only what was chosen, or what comes next from today, counts as opened.
                                    val opened = window != null && CalendarMath.opened(calendarPick, shown, window)
                                    CompositionLocalProvider(
                                        LocalOpenSong provides if (worship) songOpener else null,
                                        LocalServiceOpened provides (if (opened) actions::serviceOpened else NotOpened),
                                    ) {
                                        CalendarBeside(
                                            shown,
                                            today,
                                            open = openCalendarService,
                                            openMeeting = besideMeeting,
                                            service = { service -> ServicePage(service, today, leave = { closeService() }) },
                                            meeting = { meeting -> CalendarMeetingBeside(meeting, today, actions, postToast, ::openForm) {
                                                // A meeting that is gone: the next day takes its place, and the list is read again.
                                                calendarPickWire = null
                                                actions.act { actions.calendar.reload() }
                                            } },
                                        )
                                    }
                                }
                            }
                            page.tab == MainTab.Library -> ListAndDetail(
                                libraryTwo,
                                screenWidth,
                                librarySong,
                                { it.slug },
                                alone = songAlone,
                                nothing = { LibraryEmptyDetail(Modifier.fillMaxSize()) },
                                list = {
                                    // Its rows are lazy (170 songs), so the list scrolls itself and the page only hears how far it went.
                                    val here = remember(libraryScroll) { PageScroll(libraryScroll) }
                                    RefreshBox(page.key, here, { done -> actions.perform({ actions.library.loadCatalogue(force = true) }) { done() } }) {
                                        ReadingColumn(Modifier.fillMaxSize()) {
                                            LibraryScreen(
                                                catalogue, libraryQuery, { libraryQuery = it }, libraryFilters,
                                                editFilters = { editingFilters = true },
                                                open = songOpener,
                                                retry = { actions.act { actions.library.loadCatalogue(force = true) } },
                                                scroll = libraryScroll,
                                                banner = libraryBanner,
                                                add = if (actions.managesSongs) ({ addingSong = true }) else null,
                                                withoutLyrics = if (actions.managesSongs) songCatalog?.withoutLyrics?.toSet() else null,
                                            )
                                        }
                                    }
                                },
                            ) { song ->
                                Column(Modifier.fillMaxSize()) {
                                    SongAloneButton(songAlone) { libraryAlone = !libraryAlone }
                                    Box(Modifier.weight(1f).fillMaxWidth()) {
                                        CompositionLocalProvider(LocalOpenSong provides songFromSong) { SongScreen(song, actions) }
                                    }
                                }
                            }
                            else -> Refreshable(page.key, { done -> actions.perform({ actions.refresh() }) { done() } }) {
                                ReadingColumn(max = if (two) 1200.dp else 1000.dp) {
                                    CompositionLocalProvider(LocalOpenSong provides if (worship) songOpener else null) {
                                    HomeScreen(
                                        me, state.banner, state.services, onlyMine, { onlyMine = it },
                                        open = { homeOpenId = it.id },
                                        retry = actions::retryServices,
                                        availabilityEntry = if (availabilityTab == MainTab.Home) entry else null,
                                        pushInvite = pushInvite,
                                        two = two,
                                    )
                                    }
                                }
                            }
                        }
                        } }
                    }
                    PageToast(appToast, footBars, playerBar, Modifier.align(Alignment.BottomCenter))
                    if (playerBar && mixes != null) {
                        Box(
                            Modifier
                                .align(Alignment.BottomCenter)
                                // With no tab bar under it (a tablet, a phone on its side) the phone's buttons are there.
                                .navigationBarsPadding()
                                .widthIn(max = 640.dp)
                                .padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
                        ) { MiniPlayerBar(mix, mixes) { showingPlayer = true } }
                    }
                }
                if (bar && !wide) {
                    NavigationBar(containerColor = BS.base, tonalElevation = 0.dp) {
                        tabs.forEach { t ->
                            NavigationBarItem(
                                selected = t == tab,
                                onClick = { select(t) },
                                icon = { TabIcon(t, t == tab, if (t == MainTab.Admin) adminState.pendingCount else 0) },
                                label = { Text(t.label, style = bsBody(12, BodyWeight.Semibold)) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedTextColor = BS.accent,
                                    unselectedTextColor = BS.inkDim,
                                    indicatorColor = BS.accent.copy(alpha = 0.12f),
                                ),
                            )
                        }
                    }
                }
            }
        }
    }

    }

    // Atril rises into place and fades away, over the set it had when it closed. With the phone's animations off it is simply there.
    val stageRise = with(LocalDensity.current) { 8.dp.roundToPx() }
    var lastStage by remember { mutableStateOf(stage) }
    stage?.let { lastStage = it }
    CompositionLocalProvider(LocalSongReading provides songReading) {
        AnimatedVisibility(stage != null, enter = Motion.rise(stageRise), exit = Motion.Vanish) {
            // A pedal pressed while it fades turns nothing.
            lastStage?.let { open -> StageScreen(open, actions, go = { if (stage != null) stage = open.copy(index = it) }, close = { stage = null }) }
        }
    }

    if (showingPlayer && mixes != null && mix.track != null) {
        BrandSheet(onDismissRequest = { showingPlayer = false }) { MixPlayerSheet(mix, mixes) }
    }

    rehearsing?.let { service ->
        if (mixes != null) {
            RehearsalSheet(service, actions, mixes, said = { appToast = it }) { rehearsing = null }
        }
    }

    val filtering = catalogue as? Catalogue.Loaded
    if (editingFilters && filtering != null) {
        BrandSheet(onDismissRequest = { editingFilters = false }) {
            LibraryFiltersSheet(
                filtering.songs,
                libraryFilters,
                { libraryFilters = it },
                close = { editingFilters = false },
                withoutLyrics = if (actions.managesSongs) songCatalog?.withoutLyrics?.toSet() else null,
            )
        }
    }

    if (showingNotices && noticesStore != null) {
        // Read again each time it opens, as on the iPhone: what changed while it was closed shows at once.
        LaunchedEffect(Unit) { actions.act { noticesStore.load() } }
        val openNotice: (MemberNotice) -> Unit = { notice ->
            // Read at once (the dot goes, back if the door does not answer), then open what it is about,
            // as a tapped push does: its service on Inicio when it is listed, else Inicio itself.
            actions.act { noticesStore.markRead(notice.id) }
            openRoute(NoticeRoute.from(notice.path), notice.ministry, ServicePart.of(notice.kind, notice.title))
        }
        // A pull reads the list again, as the iPhone's sheet does.
        val refreshNotices: (() -> Unit) -> Unit = { done -> actions.perform({ noticesStore.load() }) { done() } }
        val screen = LocalConfiguration.current
        if (Panes.two(screen.screenWidthDp.toFloat(), screen.screenHeightDp.toFloat())) {
            // A tablet (iOS 1.1.0 on an iPad): a page with the list and, beside it, the aviso chosen in it, whole.
            var chosenNotice by rememberSaveable { mutableStateOf<String?>(null) }
            NoticesPage(onDismissRequest = { showingNotices = false }) {
                CompositionLocalProvider(LocalServiceOpened provides actions::serviceOpened) {
                    NoticesSplit(
                        notices,
                        chosen = chosenNotice?.let { id -> notices.items.firstOrNull { it.id == id } },
                        // Reading it there is reading it, as opening it is on a phone.
                        choose = { notice ->
                            chosenNotice = notice.id
                            actions.act { noticesStore.markRead(notice.id) }
                        },
                        open = openNotice,
                        service = { notice ->
                            (NoticeRoute.from(notice.path) as? NoticeRoute.Service)?.let { route -> loaded?.services?.firstOrNull { it.id == route.roleId } }
                        },
                        today = loaded?.today.orEmpty(),
                        retry = { actions.act { noticesStore.load() } },
                        markAll = { actions.act { noticesStore.markAllRead() } },
                        close = { showingNotices = false },
                        refresh = refreshNotices,
                    )
                }
            }
        } else {
            BrandSheet(onDismissRequest = { showingNotices = false }) {
                NoticesSheet(
                    notices,
                    open = openNotice,
                    retry = { actions.act { noticesStore.load() } },
                    markAll = { actions.act { noticesStore.markAllRead() } },
                    close = { showingNotices = false },
                    refresh = refreshNotices,
                )
            }
        }
    }

    // A manager's Biblioteca: «sin letra» from the song catalogue, and «Nueva canción».
    LaunchedEffect(tab == MainTab.Library, actions.managesSongs) {
        if (tab == MainTab.Library && actions.managesSongs && songCatalog == null) actions.act { actions.library.loadSongCatalog() }
    }
    if (addingSong) {
        val runner = remember(actions) { actions.adminRunner() }
        val editor = remember { actions.songEditor(null) }
        if (editor != null) {
            SongEditorSheet(editor, runner, postToast, close = { addingSong = false }, finished = { done ->
                addingSong = false
                if (done is SongEditFinish.Created) songOpener(SongSeed(done.slug, done.title))
            })
        }
    }

    editingProgram?.let { (token, date) ->
        val runner = remember(actions) { actions.adminRunner() }
        val editor = remember(token) { actions.programEditor(token, date, postToast) { work -> runner.act(work) } }
        if (editor != null) ProgramEditorSheet(editor, runner, close = { editingProgram = null })
    }

    // After a process death the app's holder is empty: open the same form again from the saved token and part once
    // Jóvenes' data is there, with the words that were typed. A form no longer in the data is let go.
    LaunchedEffect(fillingToken, fillingPart, jovenesState.body) {
        if (filling != null) return@LaunchedEffect
        val token = fillingToken ?: return@LaunchedEffect
        val partId = fillingPart ?: return@LaunchedEffect
        val body = jovenesState.body ?: return@LaunchedEffect
        val meeting = body.meeting(token)
        val form = meeting?.forms?.firstOrNull { it.part == partId }
        val typed = fillingTyped
        val open = if (meeting != null && form != null) startFilling(actions, token, meeting.rev, form, body) else null
        openForm(open)
        if (open != null && typed != null) open.part.type { typed }
    }

    filling?.let { open ->
        val form = open.form
        val words = open.words
        val part = open.part
        val formState by part.state.collectAsState()
        // Kept in the saved state as it is typed, for a process death (see fillingTyped).
        LaunchedEffect(formState.typed) { fillingTyped = formState.typed }
        // A 200: the toast, and the form closes (the reload already runs).
        LaunchedEffect(formState.closed) {
            if (formState.closed) {
                appToast = AppToast.good(JovenesCopy.savedToast(form.mine, words.label))
                openForm(null)
            }
        }
        // A swipe never throws away what was typed: the form's own «Cerrar» asks first.
        val dirty by androidx.compose.runtime.rememberUpdatedState(formState.changed && !formState.landed || formState.saving)
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !dirty })
        BrandSheet(onDismissRequest = { if (!dirty) openForm(null) }, sheetState = sheet) {
            PartFormSheet(form, words, formState, type = part::type, save = { actions.act { part.save() } }, close = { openForm(null) })
        }
    }

    if (showingProfile) {
        // Read again each time it opens, as on the iPhone: the devices, the calendar, whether the last sign-in is recent.
        if (profileStore != null) LaunchedEffect(Unit) { actions.act { profileStore.load() } }
        // Opened whole: half open, its foot and the toast on it would be under the screen's edge.
        BrandSheet(onDismissRequest = { showingProfile = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            Box {
                ProfileSheet(
                    me,
                    profileState,
                    profileHandlers(actions, profileStore),
                    privacyUrl = actions.origin + "/privacidad",
                    supportUrl = actions.origin + "/soporte",
                    availabilityEntry = {
                        MyAvailabilityEntry(availabilityState.summary, {
                            showingProfile = false
                            openAvailability()
                        })
                    },
                    notifications = if (pushStore != null && me.asksForNotifications) {
                        {
                            PushProfileRows(
                                push,
                                enable = actions::enablePush,
                                openSettings = actions::openPushSettings,
                                test = { actions.act { pushStore.test() } },
                            )
                        }
                    } else {
                        null
                    },
                ) {
                    showingProfile = false
                    actions.signOut()
                }
                // The sheet covers the page and its toast: an answer that comes while it is open shows here.
                ToastHost(appToast, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 16.dp))
            }
        }
    }
}

/** The app's toast 16 dp above whatever is at the foot: the page's own bar, the mix's ([playerBar]), or the phone's buttons. */
@Composable
private fun PageToast(toast: AppToast?, bars: FootBars, playerBar: Boolean, modifier: Modifier) {
    val bar = with(LocalDensity.current) { bars.height.toDp() }
    ToastHost(
        toast,
        modifier
            // A page's bar already makes room for the phone's buttons, unless the mix's bar stands under it and does.
            .then(if (bar == 0.dp || playerBar) Modifier.navigationBarsPadding() else Modifier)
            .padding(bottom = bar + if (playerBar) 92.dp else 16.dp),
    )
}

/** «Mi parte»'s form for one part, or null when this build has no store (a drawing test). */
private fun startFilling(actions: AppActions, token: String, rev: String?, form: JovenesForm, body: JovenesBody): OpenPartForm? {
    val words = body.words(form.part) ?: return null
    val part = actions.partForm(token, form, words, rev) ?: return null
    return OpenPartForm(token, form, words, part)
}

/** A tab's icon; Admin's carries how many proposals wait on a review, as the iPhone's badge. */
@Composable
private fun TabIcon(tab: MainTab, selected: Boolean, badge: Int) {
    val icon: @Composable () -> Unit = { LineIcon(tab.icon(), 22.dp, if (selected) BS.accent else BS.inkDim) }
    if (badge > 0) BadgedBox(badge = { Badge { Text(if (badge > 99) "99+" else "$badge") } }) { icon() } else icon()
}

private val NoAdminProposals = kotlinx.coroutines.flow.MutableStateFlow(com.owtbackstage.core.AdminProposalsState())
private val NoDrafts = kotlinx.coroutines.flow.MutableStateFlow(com.owtbackstage.core.DraftServicesState())
private val NoMonthPlan = kotlinx.coroutines.flow.MutableStateFlow(com.owtbackstage.core.MonthPlanController.State())
private val NoIntegrity = kotlinx.coroutines.flow.MutableStateFlow(ServiceIntegrityStore.State())

/** «Mi parte»'s open form: which meeting and part, its words, and the form with what was typed. */
class OpenPartForm(val token: String, val form: JovenesForm, val words: JovenesPartWords, val part: PartForm)

/** The typed words of «Mi parte», for the saved state (Fable review 2026-12-23). Nothing typed: nothing saved. */
private val PartValuesSaver = Saver<MutableState<JovenesPartValues?>, ArrayList<String>>(
    save = { state ->
        state.value?.let { v -> arrayListOf(v.note, v.music.orEmpty(), if (v.music == null) "0" else "1", v.helpers) }
    },
    restore = { saved ->
        mutableStateOf(
            saved.takeIf { it.size == 4 }?.let { JovenesPartValues(note = it[0], music = if (it[2] == "1") it[1] else null, helpers = it[3]) },
        )
    },
)

/** What Jóvenes' and Kids' pages read in a drawing test with no store. */
private val NoJovenes = kotlinx.coroutines.flow.MutableStateFlow(MinistryState<JovenesBody>())
private val NoKids = kotlinx.coroutines.flow.MutableStateFlow(MinistryState<KidsMemberBody>())

/** The profile's blocks, each running on the app's worker. Without a store (a drawing test) they do nothing. */
private fun profileHandlers(actions: AppActions, store: ProfileStore?): ProfileHandlers {
    if (store == null) return ProfileHandlers()
    return ProfileHandlers(
        retry = { actions.act { store.load() } },
        saveAlias = { alias, done -> actions.perform({ store.saveAlias(alias) }, done) },
        setPushPref = { field, on -> actions.act { store.setPushPref(field, on) } },
        setEmailPref = { field, on -> actions.act { store.setEmailPref(field, on) } },
        chooseTheme = { actions.act { store.chooseTheme(it) } },
        rotateFeed = { actions.act { store.rotateFeed() } },
        downloadIcs = { actions.perform({ store.downloadIcs() }) { ready -> if (ready) actions.saveCalendarFile() } },
        closeDevice = { id, done -> actions.perform({ store.closeDevice(id) }, done) },
        saveEmail = { email, done -> actions.perform({ store.saveEmail(email) }, done) },
        changePassword = { current, next, done -> actions.perform({ store.changePassword(current, next) }, done) },
        signedInRecently = { store.signedInRecently(System.currentTimeMillis()) },
        reenter = actions::reenter,
        pickPhoto = actions::pickPhoto,
        askToDelete = store::askToDelete,
        cancelDelete = store::cancelDelete,
        confirmDelete = { actions.act { store.confirmDelete() } },
        deleteReauthRenewed = store::deleteReauthRenewed,
        deletionClosed = store::deletionClosed,
    )
}

/** What a page beside a tablet's list records as opened when nobody chose it (another month's next day). */
private val NotOpened: (String) -> Unit = {}

/**
 * A Jóvenes meeting beside a tablet's Calendario: its page over the by-token door (iOS `PlannedMeetingScreen`), so a month
 * far from the Jóvenes tab's own window opens too and «Mi parte» saves as there. [gone] when it is not there any more.
 */
@Composable
private fun CalendarMeetingBeside(
    meeting: JovenesMeeting,
    today: String,
    actions: AppActions,
    toast: (AppToast) -> Unit,
    openForm: (OpenPartForm?) -> Unit,
    gone: () -> Unit,
) {
    val planned = remember(meeting.token) { actions.plannedMeeting(meeting.token, meeting.date) }
    if (planned == null) {
        // A drawing test, with no door to read it by: the meeting as the list has it.
        Column(Modifier.fillMaxSize().padding(20.dp)) { JovenesMeetingCard(meeting, today) }
        return
    }
    val runner = remember(actions) { actions.adminRunner() }
    PlannedMeetingPage(
        planned,
        meeting.token,
        runner,
        toast,
        fill = { form, body ->
            val shown = body.meeting(meeting.token)
            val words = body.words(form.part)
            val part = if (shown != null && words != null) actions.partFormOver(planned.store, meeting.token, form, words, shown.rev) else null
            if (part != null && words != null) openForm(OpenPartForm(meeting.token, form, words, part))
        },
        gone = gone,
    )
}

/**
 * The Biblioteca's song beside its list on a tablet: the button that gives it the whole screen, and the same one that
 * brings the list back (iOS `PageCornerButton` with `songAlone`).
 */
@Composable
private fun SongAloneButton(alone: Boolean, toggle: () -> Unit) {
    val label = if (alone) "Mostrar la lista" else "Ver la canción a pantalla completa"
    Row(Modifier.fillMaxWidth().padding(start = 10.dp, top = 6.dp)) {
        Box(
            Modifier
                .size(48.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = toggle)
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.size(36.dp).clip(CircleShape).background(BS.ink.copy(alpha = 0.05f)).border(1.dp, BS.ink.copy(alpha = 0.10f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { LineIcon(if (alone) SongAloneIcons.minimize else SongAloneIcons.maximize, 15.dp, BS.ink) }
        }
    }
}

/** The song's «pantalla completa» glyphs (lucide maximize-2 / minimize-2), drawn as [LineIcons] are: 2 px, round, no fill. */
private object SongAloneIcons {
    private fun icon(name: String, vararg paths: String): androidx.compose.ui.graphics.vector.ImageVector {
        val builder = androidx.compose.ui.graphics.vector.ImageVector.Builder(
            name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f,
        )
        for (d in paths) {
            builder.addPath(
                pathData = androidx.compose.ui.graphics.vector.addPathNodes(d),
                fill = null,
                stroke = androidx.compose.ui.graphics.SolidColor(androidx.compose.ui.graphics.Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = androidx.compose.ui.graphics.StrokeCap.Round,
                strokeLineJoin = androidx.compose.ui.graphics.StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    val maximize = icon("maximize-2", "M15 3h6v6", "M9 21H3v-6", "m21 3-7 7", "m3 21 7-7")
    val minimize = icon("minimize-2", "M4 14h6v6", "M20 10h-6V4", "m14 10 7-7", "m3 21 7-7")
}

/** The admin's pages that may ask before they close: Back tells the page, and the page leaves by itself. */
private val ADMIN_ASKS = setOf("plan", "month", "rules")

/** A page's own ground, so it hides the one under it. [held] by the finger it is a card, with corners and an edge. */
@Composable
private fun PageSurface(held: Boolean, content: @Composable () -> Unit) {
    val card = RoundedCornerShape(24.dp)
    Box(Modifier.fillMaxSize().then(if (held) Modifier.clip(card).border(1.dp, BS.ink.copy(alpha = 0.12f), card) else Modifier).background(BS.base)) { content() }
}

/** What the signed-in area shows: a tab's root, a service on it, a song on either, or «Mi disponibilidad». */
private data class Page(
    val tab: MainTab,
    val availability: Boolean,
    val service: AppService?,
    val song: SongSeed? = null,
    /** Jóvenes: a meeting's page, or the list of what is coming. */
    val meeting: String? = null,
    val meetingList: Boolean = false,
    /** Admin: a proposal, a past proposal, «Servicios sin publicar» or a draft service. */
    val admin: String? = null,
    /** «Proponer setlist»: the service whose composer is open. */
    val propose: String? = null,
    /** A planner: Kids' («kplan»), Jóvenes' («jplan») or a meeting opened from it («pm:token»). */
    val planner: String? = null,
    /** How many pages stand under this one: the deeper of two is the one on top. */
    val depth: Int = 0,
) {
    /** A service's own page is what shows: the top bar wears its day. */
    val isServicePage: Boolean get() = service != null && !availability && song == null && propose == null

    /** One page for all the songs of a set: from one to another they pass inside it ([SongSet]). */
    private val songKey: String? get() = song?.let { if (it.steps != null) "set${it.set.hashCode()}" else "${it.slug}|${it.serviceKey}|${it.setIndex}" }
    val key: String get() = "${tab.name}|$availability|${service?.id}|$songKey|$meeting|$meetingList|$admin|$propose|$planner"
}

private fun MainTab.icon() = when (this) {
    MainTab.Home -> LineIcons.home
    MainTab.Calendar -> LineIcons.calendar
    MainTab.Library -> LineIcons.library
    MainTab.Admin -> LineIcons.shield
    MainTab.Jovenes -> LineIcons.users
    MainTab.Kids -> LineIcons.baby
}

/**
 * A list, and beside it on a tablet ([split]) the page of what was [chosen] in it. The list is the same one either way, so
 * its scroll and its filters stay when the tablet turns; what was chosen is the caller's to keep. [key] tells one choice
 * from another; [row] is the list row it marks ([LocalChosenRow]), null where the list marks its rows itself. [alone]:
 * what was chosen has the whole width, the list put away until it is asked back (the Biblioteca's song, iOS 1.1.0).
 */
@Composable
private fun <T : Any> ListAndDetail(
    split: Boolean,
    width: Dp,
    chosen: T?,
    key: (T) -> String,
    row: (T) -> String? = key,
    alone: Boolean = false,
    nothing: @Composable () -> Unit,
    list: @Composable () -> Unit,
    detail: @Composable (T) -> Unit,
) {
    Row(Modifier.fillMaxSize()) {
        // Put away, the list slides out; its scroll and what was typed are the caller's, so they are there when it is back.
        AnimatedVisibility(
            !(split && alone),
            modifier = (if (split) Modifier else Modifier.weight(1f)).fillMaxHeight(),
            enter = expandHorizontally(Motion.enter(Motion.SLOW)) + Motion.Appear,
            exit = shrinkHorizontally(Motion.enter()) + Motion.Vanish,
        ) {
            Row(Modifier.fillMaxHeight()) {
                Box((if (split) Modifier.width(Panes.list(width.value).dp) else Modifier.weight(1f)).fillMaxHeight()) {
                    CompositionLocalProvider(LocalChosenRow provides chosen?.takeIf { split }?.let(row)) { list() }
                }
                if (split) Box(Modifier.fillMaxHeight().width(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            }
        }
        if (split) {
            Box(Modifier.weight(1f).fillMaxHeight()) {
                AnimatedContent(chosen, transitionSpec = { Motion.Appear togetherWith Motion.Vanish }, contentKey = { it?.let(key) }, label = "detail") { one ->
                    if (one == null) nothing() else detail(one)
                }
            }
        }
    }
}

/**
 * [first] and [second] side by side on a tablet ([two]), one under the other on a phone. Always the same two in the same
 * place for Compose, so what was opened inside them stays open when the tablet turns.
 */
@Composable
private fun TwoColumns(two: Boolean, first: @Composable () -> Unit, second: @Composable () -> Unit) {
    Layout({
        Column { first() }
        Column { second() }
    }) { columns, room ->
        val gap = if (two) 28.dp.roundToPx() else 0
        val width = if (two) (room.maxWidth - gap) / 2 else room.maxWidth
        val (a, b) = columns.map { it.measure(Constraints(minWidth = width, maxWidth = width)) }
        layout(room.maxWidth, if (two) maxOf(a.height, b.height) else a.height + b.height) {
            a.placeRelative(0, 0)
            if (two) b.placeRelative(width + gap, 0) else b.placeRelative(0, a.height)
        }
    }
}

/** A page that is one column and pulls to refresh. [page]: its key, for the bar over it. */
@Composable
private fun Refreshable(page: String, start: (done: () -> Unit) -> Unit, scroll: ScrollState = rememberScrollState(), content: @Composable () -> Unit) {
    val here = remember(scroll) { PageScroll(scroll) }
    RefreshBox(page, here, start) {
        Column(Modifier.fillMaxSize().verticalScroll(scroll).onPlaced { here.content = it }.navigationBarsPadding()) { content() }
    }
}

/** Pull to refresh: [start] begins the reload and calls its `done` when it has landed. [here]: how far what is inside went. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RefreshBox(page: String, here: PageScroll, start: (done: () -> Unit) -> Unit, content: @Composable () -> Unit) {
    var refreshing by remember { mutableStateOf(false) }
    val scrolls = LocalPageScrolls.current
    DisposableEffect(scrolls, page, here) {
        scrolls?.stands(page, here)
        onDispose { scrolls?.gone(page, here) }
    }
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            refreshing = true
            start { refreshing = false }
        },
        modifier = Modifier.fillMaxSize(),
    ) {
        CompositionLocalProvider(LocalPageScroll provides here) { content() }
    }
}

/** The mark, «BACKSTAGE» (or a back arrow on a service's page), the bell of «Avisos» and the avatar that opens the profile. */
@Composable
fun TopBar(
    me: Me,
    back: (() -> Unit)?,
    profile: () -> Unit,
    bell: (@Composable () -> Unit)? = null,
    title: (@Composable () -> Unit)? = null,
    /** What TalkBack says for the arrow: «Volver», or where it goes («Volver a Admin» from «Editar mes», as on iOS). */
    backLabel: String = "Volver",
    /** Whether the page has gone under the bar, which is when its line shows; asked on every scroll, so it only reads. */
    under: () -> Boolean = { true },
    /** The colour of the page under the bar when it has one of its own (a service's day, a song's key): the bar and the phone's status bar wear it. */
    tint: Color? = null,
) {
    val asked by rememberUpdatedState(under)
    val lined by remember { derivedStateOf { asked() } }
    val line = animateFloatAsState(if (lined && tint == null) 0.08f else 0f, Motion.enter(), label = "bar line")
    val ink = BS.ink
    Column(Modifier.background(settling(tint ?: BS.base)).statusBarsPadding()) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (back != null) {
                    Box(
                        Modifier
                            .barReach()
                            .clip(CircleShape)
                            .clickable(role = Role.Button, onClick = back)
                            .semantics { contentDescription = backLabel },
                        contentAlignment = Alignment.Center,
                    ) {
                        // Over a page's colour the way back floats on a veil of the page's own, as the iPhone's glass does.
                        val veil = if (tint != null) BS.base.copy(alpha = 0.32f) else Color.Transparent
                        Box(Modifier.size(36.dp).clip(CircleShape).background(veil).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape), contentAlignment = Alignment.Center) {
                            LineIcon(LineIcons.arrowLeft, 16.dp, BS.ink)
                        }
                    }
                } else {
                    Image(
                        painterResource(R.drawable.backstage_mark),
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)),
                    )
                }
                Spacer(Modifier.weight(1f))
                bell?.let {
                    it()
                    Spacer(Modifier.width(4.dp))
                }
                Box(Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = profile).semantics { contentDescription = "Tu perfil" }) {
                    Face(me.displayName, me.photoUrl, 36.dp)
                }
            }
            Box(Modifier.align(Alignment.Center)) {
                if (title != null) title() else Text("BACKSTAGE", style = bsLabel(15, 0.2f), color = BS.ink, modifier = Modifier.semantics { heading() })
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).drawBehind { drawRect(ink.copy(alpha = line.value)) })
    }
}

/**
 * 48 dp to the finger and to TalkBack (Android's least; iOS gives its corner button 44 pt), while the bar lays it out as
 * its 36 dp circle: the bar keeps its height and the arrow stands where the mark does on a tab's root.
 */
private fun Modifier.barReach(): Modifier = layout { measurable, _ ->
    val reach = 48.dp.roundToPx()
    val shown = 36.dp.roundToPx()
    val placeable = measurable.measure(Constraints.fixed(reach, reach))
    layout(shown, shown) { placeable.place((shown - reach) / 2, (shown - reach) / 2) }
}

/** Inicio: the greeting, the next service whole, then the rest by month. */
@Composable
fun HomeScreen(
    me: Me,
    banner: String?,
    services: ServicesState,
    onlyMine: Boolean,
    setOnlyMine: (Boolean) -> Unit,
    open: (AppService) -> Unit,
    retry: () -> Unit,
    availabilityEntry: (@Composable () -> Unit)? = null,
    pushInvite: (@Composable () -> Unit)? = null,
    /** A tablet: the next service on one side and the ones after it on the other. */
    two: Boolean = false,
) {
    val hello = me.displayName.split(Regex("\\s+")).firstOrNull()?.takeIf { it.isNotEmpty() }?.let { "Hola, $it" }
    Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        banner?.let { Banner(it, Modifier.padding(top = 16.dp)) }
        when (services) {
            // «Mi disponibilidad» and the push invite in every state, as iOS's RootView: a slow or failed read of the
            // services is no reason to hide the way to the days someone cannot serve.
            ServicesState.Loading -> {
                Greeting(HomeGreeting(hello, "Hola", "", null, null), hideLead = true)
                AvailabilityRow(availabilityEntry, pushInvite)
                ServicesSkeleton(two)
            }
            ServicesState.NotInWorship -> {
                Greeting(HomeGreeting(hello, "Bienvenido", "", null, null), hideLead = false)
                AvailabilityRow(availabilityEntry, pushInvite)
                QuietState("Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.", QuietIcon.Closed)
            }
            is ServicesState.Failed -> {
                Greeting(HomeGreeting(hello, "Hola", "", null, null), hideLead = true)
                AvailabilityRow(availabilityEntry, pushInvite)
                QuietState(services.message, QuietIcon.Failed, run = retry)
            }
            is ServicesState.Loaded -> Loaded(me, services.today, services.services, onlyMine, setOnlyMine, open, availabilityEntry, pushInvite, two)
        }
    }
}

@Composable
private fun Loaded(
    me: Me,
    today: String,
    list: List<AppService>,
    onlyMine: Boolean,
    setOnlyMine: (Boolean) -> Unit,
    open: (AppService) -> Unit,
    availabilityEntry: (@Composable () -> Unit)?,
    pushInvite: (@Composable () -> Unit)?,
    two: Boolean,
) {
    val greeting = HomeGreeting.make(me.displayName, today, list)
    val head = HomeHead.make(list)
    // The line under the greeting says the rest only when the card cannot: not for either day of its weekend, or it
    // would come and go, and move the card, each time the day changes.
    Greeting(greeting, hideLead = false, showSub = !head.holds(greeting.serviceId))
    AvailabilityRow(availabilityEntry, pushInvite)
    val first = list.firstOrNull()
    val next = head.shown(homePick, today)
    if (first == null || next == null) {
        QuietState("Todavía no hay servicios publicados para los próximos tres meses.", LineIcons.calendar)
        return
    }
    val arrival = rememberArrival()
    TwoColumns(two, first = {
        SheetTitle("Próximo servicio", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true)
        val opened = LocalServiceOpened.current
        // The next service shown whole counts as opened. The other day of its weekend only once the person stays on it,
        // or touches something in it (`HomeHead.seenAfter`): leaving it before then cancels the wait.
        val wait = head.seenAfter(next.id)
        LaunchedEffect(next.id, wait) {
            if (wait > 0) delay((wait * 1000).toLong())
            opened(next.id)
        }
        // A lead's proposal for the day shown, for whoever reviews them: inside the card's Setlist, with «Aprobar».
        // Keyed by the service, so the other day's tab starts clean (no line, no open sheet carried over).
        val proposed = LocalServiceAdmin.current?.let { host ->
            host.proposals?.let { store ->
                key(next.id) { rememberProposedSetlist(store, host.tools.runner, next.id, next.songs.isNotEmpty(), host.openProposal) }
            }
        }
        // The light and the arrival are the card's, once: not again for the other day.
        Box(Modifier.arrives(arrival, 0).litOnce("service ${first.id}")) {
            ServiceFullCard(
                next,
                today,
                days = head.days,
                pickDay = { homePick = HomePick(today, it.id) },
                touched = if (wait > 0) ({ opened(next.id) }) else null,
                proposed = proposed,
            )
        }
        LocalServiceAdmin.current?.let { host ->
            Box(Modifier.padding(top = 10.dp)) { NextServiceAdminFold(next, host.tools) }
        }
    }, second = {
        val rest = head.after(list).filter { !onlyMine || it.isMine }
        Row(Modifier.padding(top = if (two) 28.dp else 40.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetTitle("Después")
            Box(Modifier.weight(1f).height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
            MineFilter(onlyMine, setOnlyMine)
        }
        if (rest.isEmpty()) {
            QuietState(
                if (onlyMine) "No tienes más servicios asignados en los próximos tres meses."
                else "No hay más servicios publicados en los próximos tres meses.",
                LineIcons.calendar,
            )
        }
        ServiceMonth.group(rest).forEach { month ->
            SheetTitle(month.title, Modifier.padding(top = 20.dp, bottom = 10.dp), count = month.services.size)
            AdaptiveCards(month.services) { service ->
                Box(Modifier.arrives(arrival, 1 + rest.indexOf(service))) { ServiceFoldedCard(service, today) { open(service) } }
            }
        }
    })
}

/** Saturday or Sunday on Inicio's big card, when a weekend has both (`HomeHead`): kept while the app stays open. */
private var homePick by mutableStateOf<HomePick?>(null)

/** «Mi disponibilidad», then «Activa las notificaciones» under it (iOS `availabilityRow`); either may be absent. */
@Composable
private fun AvailabilityRow(availabilityEntry: (@Composable () -> Unit)?, pushInvite: (@Composable () -> Unit)?) {
    availabilityEntry?.let { Box(Modifier.padding(top = 20.dp)) { it() } }
    pushInvite?.let { Box(Modifier.padding(top = if (availabilityEntry == null) 20.dp else 10.dp)) { it() } }
}

@Composable
private fun Greeting(greeting: HomeGreeting, hideLead: Boolean, showSub: Boolean = true) {
    Column(Modifier.fillMaxWidth().padding(top = 28.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        greeting.hello?.let { Text(it, style = bsBody(17), color = BS.inkMuted) }
        if (!hideLead) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.ink)) { append(greeting.lead) }
                    withStyle(SpanStyle(color = BS.positive)) { append(greeting.day) }
                },
                style = bsDisplay(52).copy(lineHeight = 50.sp),
                modifier = Modifier.leavesUnderBar(),
            )
        }
        val sub = greeting.sub
        if (showSub && !sub.isNullOrEmpty()) {
            Text(sub, style = bsBody(17), color = BS.ink, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

/** «Todos / Los míos». */
@Composable
private fun MineFilter(onlyMine: Boolean, set: (Boolean) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Pill("Todos", !onlyMine) { set(false) }
        Pill("Los míos", onlyMine) { set(true) }
    }
}

@Composable
private fun Pill(title: String, selected: Boolean, onClick: () -> Unit) {
    SegmentSpot(selected, onClick) {
        Text(
            title,
            style = bsBody(13, if (selected) BodyWeight.Semibold else BodyWeight.Regular),
            color = chosenInk(selected),
            modifier = Modifier.chosen(selected).padding(horizontal = 12.dp, vertical = 6.dp),
        )
    }
}

@Composable
internal fun ServicesSkeleton(two: Boolean = false) {
    TwoColumns(two, first = {
        Spacer(Modifier.height(28.dp))
        SkeletonBlock(140.dp, 12.dp)
        Spacer(Modifier.height(14.dp))
        SkeletonCard(5)
    }, second = {
        Spacer(Modifier.height(if (two) 28.dp else 40.dp))
        SkeletonBlock(120.dp, 12.dp)
        Spacer(Modifier.height(14.dp))
        SkeletonCard(2)
        Spacer(Modifier.height(12.dp))
        SkeletonCard(2)
    })
}

/** A card to come: its leaf, its title, and [lines] of words. */
@Composable
internal fun SkeletonCard(lines: Int) {
    Row(Modifier.cardSurface().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        SkeletonBlock(58.dp, 76.dp, 12.dp)
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SkeletonBlock(140.dp, 20.dp)
            SkeletonBlock(70.dp, 12.dp)
            repeat(lines) { SkeletonBlock(if (it % 2 == 0) 200.dp else 150.dp, 12.dp) }
        }
    }
}

/** A service's own page: the full card. [landing]: what the push or aviso that opened it is about. */
@Composable
fun ServicePage(service: AppService, today: String, leave: () -> Unit = {}, landing: ServiceLanding? = null, shaded: Boolean = false) {
    val opened = LocalServiceOpened.current
    LaunchedEffect(service.id) { opened(service.id) }
    val scroll = rememberScrollState()
    LandOn(landing, scroll)
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(scroll)
            .onGloballyPositioned { landing?.content = it }
            .navigationBarsPadding()
            .padding(bottom = 12.dp),
    ) {
        ReadingColumn {
            Column {
                // The day's colour from the top of the page: the page is the service, not a card on a page.
                CompositionLocalProvider(LocalServiceLanding provides landing) { ServiceFullCard(service, today, page = true, shaded = shaded) }
                LocalServiceAdmin.current?.let { host -> Box(Modifier.padding(start = 16.dp, end = 16.dp, top = 18.dp)) { ServicePageAdmin(service, host.tools, leave) } }
            }
        }
    }
}

/**
 * «Tu perfil» (the iPhone's ProfileSheet): who is signed in, then Perfil, «Mi disponibilidad», Notificaciones,
 * Calendario, Apariencia, Seguridad, Privacidad y ayuda and «Cerrar sesión». It scrolls; every block reads [state].
 */
@Composable
fun ProfileSheet(
    me: Me,
    state: ProfileState = ProfileState(),
    handlers: ProfileHandlers = ProfileHandlers(),
    privacyUrl: String = AppConfig.PRODUCTION_ORIGIN + "/privacidad",
    supportUrl: String = AppConfig.PRODUCTION_ORIGIN + "/soporte",
    availabilityEntry: (@Composable () -> Unit)? = null,
    notifications: (@Composable () -> Unit)? = null,
    signOut: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            // Room under «Cerrar sesión» for the toast.
            .padding(start = 20.dp, end = 20.dp, bottom = 88.dp)
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(26.dp),
    ) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Face(me.displayName, state.settings?.photoUrl ?: me.photoUrl, 72.dp)
            if (state.settings != null) PhotoChange(state, handlers)
            Text(me.displayName, style = bsDisplay(28), color = BS.ink, textAlign = TextAlign.Center)
            Text(me.roleLabel, style = bsBody(15), color = BS.inkMuted, textAlign = TextAlign.Center)
        }
        ProfileSection("Perfil") { ProfileInfoBlock(me, state, handlers) }
        availabilityEntry?.invoke()
        ProfileSection("Notificaciones") {
            if (me.asksForNotifications) {
                notifications?.invoke()
                PushPrefsBlock(me, state, handlers)
            }
            EmailPrefsBlock(me, state, handlers)
        }
        if (showsCalendar(state)) ProfileSection("Calendario") { CalendarBlock(state, handlers) }
        ProfileSection("Apariencia") { AppearanceBlock(state, handlers) }
        ProfileSection("Seguridad") {
            SecurityBlock(state, handlers)
            DevicesBlock(state, handlers)
        }
        ProfileSection(ProfileCopy.LEGAL_SECTION) { LegalBlock(privacyUrl, supportUrl) }
        Text(
            "Cerrar sesión",
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.warning,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = signOut)
                .clip(CircleShape)
                .border(1.dp, BS.warning.copy(alpha = 0.4f), CircleShape)
                .padding(vertical = 14.dp),
        )
    }
}
