package com.owtbackstage.app

import android.Manifest
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import android.view.ViewTreeObserver
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.owtbackstage.app.ui.AppActions
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.OpenPartForm
import androidx.activity.SystemBarStyle
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.LaunchedEffect
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.ProfileCopy
import com.owtbackstage.core.RehearsalLoad
import com.owtbackstage.core.PushOpen
import com.owtbackstage.core.ThemePref
import com.owtbackstage.core.ReauthOutcome
import com.owtbackstage.core.JovenesForm
import com.owtbackstage.core.JovenesPartWords
import com.owtbackstage.core.PartForm
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.ServiceMessagesController
import com.owtbackstage.core.ServiceSeenStore
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.SetlistEditController
import com.owtbackstage.core.BandCopyController
import com.owtbackstage.core.ProposalComposer
import com.owtbackstage.core.KidsPlannerController
import com.owtbackstage.core.JovenesPlannerController
import com.owtbackstage.core.JovenesClassesController
import com.owtbackstage.core.PlannedMeeting
import com.owtbackstage.core.ProgramEditor
import com.owtbackstage.core.MonthEditController
import com.owtbackstage.core.MonthRolesStore
import com.owtbackstage.core.YearSummaryController
import com.owtbackstage.core.ActivityController
import com.owtbackstage.core.PeopleController
import com.owtbackstage.core.SongEditorController
import com.owtbackstage.core.RulesController
import com.owtbackstage.core.AvailabilityController
import com.owtbackstage.core.TeamEditTarget
import com.owtbackstage.core.PlannedService
import com.owtbackstage.core.MinistryStore
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.app.ui.ServiceAdminTools
import com.owtbackstage.app.ui.adminRunner
import androidx.activity.result.PickVisualMediaRequest
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.AppController
import com.owtbackstage.core.Phase
import com.owtbackstage.core.PushAuthorization
import com.owtbackstage.core.SignInRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The one activity. Signing in opens Backstage's page in a Chrome Auth Tab (the Android twin of
 * ASWebAuthenticationSession): Chrome hands the callback straight back to this activity, and for an
 * https callback it first checks the App Link, so another app cannot catch the code.
 */
class MainActivity : ComponentActivity() {
    private val app get() = application as BackstageApplication
    private val controller: AppController get() = app.controller

    // Registered before the activity starts, as the Activity Result API requires.
    private val authTab = AuthTabIntent.registerActivityResultLauncher(this) { result ->
        app.scope.launch {
            when (result.resultCode) {
                AuthTabIntent.RESULT_OK -> controller.finishSignIn(result.resultUri?.toString())
                // Chrome could not check the App Link against /.well-known/assetlinks.json.
                AuthTabIntent.RESULT_VERIFICATION_FAILED, AuthTabIntent.RESULT_VERIFICATION_TIMED_OUT ->
                    controller.signInLinkUnverified()
                else -> controller.finishSignIn(null)
            }
        }
    }

    /** «Volver a entrar»'s answer goes to the card that asked. */
    private var reentryDone: ((ReauthOutcome) -> Unit)? = null

    /**
     * A «Volver a entrar» was under way when this activity was recreated (Fable review 2026-12-23): Chrome rotated, the
     * theme changed or Android ended the activity while the Auth Tab was open. The card's callback cannot be saved, so
     * this flag is (the activity's own rememberSaveable), and the answer that arrives with no card waiting is still
     * shown, as the app's toast, instead of vanishing. The profile store already knows a renewed sign-in either way.
     */
    private var reentryWasPending = false
    private val lateReentry = MutableStateFlow<ReauthOutcome?>(null)

    // A second Auth Tab for «Volver a entrar»: its answer never touches the sign-in under way, nor the screen.
    private val reentryTab = AuthTabIntent.registerActivityResultLauncher(this) { result ->
        val uri = if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri?.toString() else null
        app.scope.launch {
            val outcome = app.reentry.finish(uri)
            withContext(Dispatchers.Main) {
                val done = reentryDone
                if (done != null) {
                    done(outcome)
                } else if (reentryWasPending) {
                    lateReentry.value = outcome
                }
                reentryDone = null
                reentryWasPending = false
            }
        }
    }

    // «Personas»: a photo for someone else, handed back made square; null while no pick is open.
    private var personPhotoDone: ((ByteArray) -> Unit)? = null
    private val personPhotoPicker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val done = personPhotoDone
        personPhotoDone = null
        if (uri == null || done == null) return@registerForActivityResult
        app.scope.launch {
            val jpeg = PhotoPrep.squareJpeg(this@MainActivity, uri) ?: return@launch
            runOnUiThread { done(jpeg) }
        }
    }

    // «Cambiar foto»: the phone's photo picker (no permission needed); the chosen photo is made square and sent.
    private val photoPicker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@registerForActivityResult
        app.scope.launch {
            val jpeg = PhotoPrep.squareJpeg(this@MainActivity, uri)
            if (jpeg == null) app.profile.photoUnreadable() else app.profile.uploadPhoto(jpeg)
        }
    }

    // «Descargar mis servicios (.ics)»: the person picks where it goes (no permission needed). Backing out saves
    // nothing and says nothing.
    private val calendarSaver = registerForActivityResult(ActivityResultContracts.CreateDocument("text/calendar")) { uri ->
        val file = app.profile.takeIcs()
        if (uri == null) return@registerForActivityResult
        app.scope.launch {
            // No file: the app was restarted while the person chose, or they signed out. The document is left as it
            // is, since it may be an earlier download they picked to replace.
            val saved = file != null && withContext(Dispatchers.IO) {
                runCatching { contentResolver.openOutputStream(uri, "wt")!!.use { it.write(file) } }.isSuccess
            }
            app.profile.icsSaved(saved)
        }
    }

    // Android 13+'s notification prompt, run only by «Activar». Whatever the answer, the prompt has now run, so a
    // later «no» shows «Notificaciones apagadas» with the phone's settings instead of asking again.
    private val notificationPrompt = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        PushPlatform.markAsked(this)
        app.scope.launch { app.push.permissionAnswered() }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            app.scope.launch { controller.connectivityChanged(true) }
        }

        override fun onLost(network: Network) {
            app.scope.launch { controller.connectivityChanged(false) }
        }
    }

    private val actions = object : AppActions {
        override fun signIn() = openSignIn()
        override fun retryServices() { app.scope.launch { controller.retryServices() } }
        override fun reconnect() { app.scope.launch { controller.reconnect() } }
        override fun signOut() {
            app.scope.launch {
                // The server forgets this phone first, while the session still works (at most 5 s), so no push
                // for this person reaches it after «Cerrar sesión»; the rest follows the sign-out.
                withTimeoutOrNull(5_000) { app.push.forgetOnServer() }
                controller.signOut()
            }
        }
        // On the app's scope, only awaited here: leaving the screen mid-refresh must not cancel the read.
        override suspend fun refresh() = app.scope.launch {
            controller.reload()
            // Pull to refresh on Inicio asks the bell again too, as on the iPhone.
            if (controller.state.value.phase is Phase.SignedIn) app.notices.refreshCount()
        }.join()
        override val calendar get() = app.calendar
        override val availability get() = app.availability
        override val library get() = app.library
        override val mixes get() = app.mixPlayer
        // On the app's one worker, like every other read of the session.
        override suspend fun rehearsal(service: AppService) = app.scope.async {
            RehearsalLoad.read(app.api, app.controller, service)
        }.await()
        override fun openList(url: String) = this@MainActivity.openList(url)
        override val notices get() = app.notices
        override val push get() = app.push
        override val pushOpens get() = app.pushOpens
        override val upgradeRequired get() = app.upgradeRequired
        override fun pushOpened() { app.pushOpens.value = null }
        override fun enablePush() = askForNotifications()
        override fun openPushSettings() = openNotificationSettings()
        override val profile get() = app.profile
        override val origin get() = BuildConfig.BACKSTAGE_ORIGIN
        override fun reenter(done: (ReauthOutcome) -> Unit) = openReentry(done)
        override val lateReentry get() = this@MainActivity.lateReentry
        override fun reentrySaid() { this@MainActivity.lateReentry.value = null }
        override fun refreshIfStale() {
            app.scope.launch { controller.refreshIfStale() }
        }
        override val adminProposals get() = app.adminProposals
        override val draftServices get() = app.draftServices
        override fun monthRoles(month: String) = MonthRolesStore(month, MonthRolesStore.Calls.live(app.api, app.controller))
        override val serviceAdminTools: ServiceAdminTools by lazy {
            ServiceAdminTools(
                adminRunner(),
                messages = { id -> ServiceMessagesController(id, ServiceMessagesController.Calls.live(app.api, app.controller)) },
                unpublish = { id ->
                    PublicationController(id, PublicationController.Calls.live(app.api, app.controller, app.draftServices), PublicationController.Mode.UnpublishRow)
                },
                seen = { id -> ServiceSeenStore(id) { roleId -> app.api.serviceViews(roleId) } },
                teamEdit = { id, date, service ->
                    TeamEditController(id, date, TeamEditController.Calls.live(app.api, app.controller, app.draftServices), service)
                },
                setlistEdit = { id -> SetlistEditController(id, SetlistEditController.Calls.live(app.api, app.controller, app.draftServices)) },
                bandCopy = { id -> BandCopyController(id, BandCopyController.Calls.live(app.api, app.controller, app.draftServices), app.bandCopyRefused) },
                library = app.library,
            )
        }
        override val serviceIntegrity get() = app.serviceIntegrity
        override val proposes get() = true
        override fun proposalComposer(roleId: String) = ProposalComposer(roleId, ProposalComposer.Calls.live(app.api, app.controller))
        override val planners get() = true
        override fun kidsPlanner(toast: (AppToast) -> Unit) = KidsPlannerController(KidsPlannerController.Calls.live(app.api, app.controller, toast))
        override fun jovenesPlanner() = JovenesPlannerController(JovenesPlannerController.Calls.live(app.api, app.controller))
        override fun jovenesClasses() = JovenesClassesController(JovenesClassesController.Calls.live(app.api, app.controller))
        override fun plannedMeeting(token: String, date: String) = PlannedMeeting.live(app.api, app.controller, token, date)
        override fun programEditor(token: String, date: String, toast: (AppToast) -> Unit, launch: (suspend () -> Unit) -> Unit) =
            ProgramEditor(ProgramEditor.Calls.meeting(app.api, app.controller, app.jovenes), token, date, toast, launch)
        override fun partFormOver(store: MinistryStore<JovenesBody>, token: String, form: JovenesForm, words: JovenesPartWords, rev: String?) =
            PartForm(token, form, words, rev, store, app::saveJovenesPart)
        override val monthPlan get() = app.monthPlan
        override fun monthEdit(today: String) = MonthEditController(today, MonthEditController.Calls.live(app.api, app.controller, app.draftServices))
        override fun plannerRules() = RulesController(RulesController.Calls.live(app.api, app.controller))
        override fun teamAvailability() = AvailabilityController(AvailabilityController.Calls.live(app.api, app.controller))
        override fun proposalTeamEdit(target: TeamEditTarget.Proposal, planned: PlannedService, photos: Map<String, String>) =
            TeamEditController(target, planned, photos, TeamEditController.Calls.liveProposal(app.api, app.controller, app.monthPlan))
        override fun serviceTeamEdit(roleId: String, date: String) =
            TeamEditController(roleId, date, TeamEditController.Calls.live(app.api, app.controller, app.draftServices))
        override val managesSongs get() = (controller.state.value.phase as? Phase.SignedIn)?.me?.managesSongs == true
        override fun songEditor(songId: String?) = SongEditorController(SongEditorController.Calls.live(app.api, app.controller, app.library), songId)
        override fun people() = PeopleController(PeopleController.Calls.live(app.api, app.controller))
        override fun activity() = ActivityController(ActivityController.Calls.live(app.api, app.controller))
        override fun yearSummary() = YearSummaryController(YearSummaryController.Calls.live(app.api, app.controller))
        override fun pickPersonPhoto(done: (ByteArray) -> Unit) {
            personPhotoDone = done
            runCatching { personPhotoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        }
        override fun draftPublication(roleId: String) =
            PublicationController(roleId, PublicationController.Calls.live(app.api, app.controller, app.draftServices), PublicationController.Mode.DraftPage)
        override val jovenes get() = app.jovenes
        override val kids get() = app.kids
        override val ministryChoice get() = app.ministryChoice
        override fun partForm(token: String, form: JovenesForm, words: JovenesPartWords, rev: String?) =
            PartForm(token, form, words, rev, app.jovenes, app::saveJovenesPart)
        override var heldPart: OpenPartForm?
            get() = app.heldPart
            set(value) { app.heldPart = value }
        override fun pickPhoto() {
            runCatching { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        }
        override fun saveCalendarFile() {
            // A phone with no app to pick a place answers here.
            runCatching { calendarSaver.launch(ProfileCopy.ICS_NAME) }.onFailure {
                app.profile.takeIcs()
                app.profile.icsSaved(false)
            }
        }
        override fun serviceOpened(id: String) {
            app.scope.launch { app.activity.serviceOpened((controller.state.value.phase as? Phase.SignedIn)?.me, id) }
        }

        // The controllers live on the app's one worker; only the answer comes back to the screen.
        override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) {
            app.scope.launch {
                val answer = work()
                withContext(Dispatchers.Main) { then(answer) }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        reentryWasPending = savedInstanceState?.getBoolean(KEPT_REENTRY) ?: false
        if (!app.started) {
            app.started = true
            val verifier = savedInstanceState?.getString(KEPT_VERIFIER)
            val state = savedInstanceState?.getString(KEPT_STATE)
            if (verifier != null && state != null) {
                // Android ended the app while Chrome was open: the sign-in carries on when it answers.
                app.scope.launch { controller.resumeSignIn(verifier, state) }
            } else {
                app.scope.launch { controller.start() }
            }
        }
        // A recreated activity (a theme change, Recents) still holds the intent it was started with.
        if (savedInstanceState == null) {
            handleCallback(intent)
            handlePushTap(intent)
        }
        setContent {
            val state by controller.state.collectAsStateWithLifecycle()
            SideEffect { if (state.phase != Phase.Starting) firstPageReady = true }
            // The offline strip's «hace 5 min» moves on by itself.
            val now by produceState(System.currentTimeMillis()) {
                while (true) {
                    delay(60_000)
                    value = System.currentTimeMillis()
                }
            }
            // «Apariencia»: the profile's choice (kept on the phone, so the first frame already has it), else the phone's.
            val profile by app.profile.state.collectAsStateWithLifecycle()
            val systemDark = isSystemInDarkTheme()
            val dark = when (profile.theme) {
                ThemePref.System -> systemDark
                ThemePref.Dark -> true
                ThemePref.Light -> false
            }
            LaunchedEffect(dark) {
                // The status and navigation bar icons follow the app's theme, not only the phone's.
                val bars = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark }
                enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
            }
            BackstageTheme(dark) { BackstageApp(state, now, actions) }
        }
        holdLaunchScreen()
    }

    /** The screens have something to draw: the kept copy, the skeleton, or «Entrar». Main thread only. */
    private var firstPageReady = false

    /**
     * The phone's launch screen (the brand's navy and the mark, `themes.xml`) stays until the app's first page is
     * composed, so the two follow each other with no empty frame between them. That is a read of the phone's own
     * storage; if it ever hangs, the app shows itself after [LAUNCH_HOLD_MILLIS] anyway.
     */
    private fun holdLaunchScreen() {
        val content = findViewById<View>(android.R.id.content)
        val until = SystemClock.uptimeMillis() + LAUNCH_HOLD_MILLIS
        content.viewTreeObserver.addOnPreDrawListener(
            object : ViewTreeObserver.OnPreDrawListener {
                override fun onPreDraw(): Boolean {
                    val ready = firstPageReady || SystemClock.uptimeMillis() > until
                    if (ready) content.viewTreeObserver.removeOnPreDrawListener(this)
                    return ready
                }
            },
        )
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (reentryDone != null || reentryWasPending) outState.putBoolean(KEPT_REENTRY, true)
        controller.pendingSignIn()?.let { (verifier, state) ->
            outState.putString(KEPT_VERIFIER, verifier)
            outState.putString(KEPT_STATE, state)
        }
    }

    override fun onStart() {
        super.onStart()
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(networkCallback)
        // The person may have turned notifications on or off in the phone's settings meanwhile.
        app.scope.launch { app.push.becameActive() }
        // «Actividad detallada»: the CDMX day's first time in front (Alabanza's people only, silent).
        app.scope.launch { app.activity.activeDay((controller.state.value.phase as? Phase.SignedIn)?.me) }
        if (app.foregrounded) {
            app.scope.launch {
                controller.refreshIfStale()
                app.calendar.refreshIfStale()
                app.availability.refreshIfStale()
                app.jovenes.refreshIfStale()
                app.kids.refreshIfStale()
                // A push may have arrived while the app was away (N-N1 D6).
                if (controller.state.value.phase is Phase.SignedIn) app.notices.refreshCount()
            }
        }
        app.foregrounded = true
    }

    override fun onStop() {
        super.onStop()
        runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(networkCallback) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleCallback(intent)
        handlePushTap(intent)
    }

    /**
     * A tapped push: the system's own notification (app closed) carries the server's `data.path` as an extra, and
     * the one [PushPlatform.show] drew (app open) carries it the same way. Held until the signed-in screens open it.
     */
    private fun handlePushTap(intent: Intent?) {
        val path = intent?.getStringExtra(PushPlatform.PATH_EXTRA) ?: return
        val open = PushOpen(path, intent.getStringExtra(PushPlatform.KIND_EXTRA), intent.getStringExtra(PushPlatform.TITLE_EXTRA))
        intent.removeExtra(PushPlatform.PATH_EXTRA)
        app.pushOpens.value = open
        app.scope.launch {
            if (controller.state.value.phase is Phase.SignedIn) app.notices.pushArrived()
        }
    }

    /** «Activar»: the system prompt when the phone has one and it never ran; otherwise the phone's settings. */
    private fun askForNotifications() {
        if (PushPlatform.promptExists && PushPlatform.authorization(this) == PushAuthorization.NotDetermined) {
            notificationPrompt.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            openNotificationSettings()
        }
    }

    /** «Abrir ajustes»: this app's notification page in the phone's settings. Coming back runs [onStart]. */
    private fun openNotificationSettings() {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        runCatching { startActivity(intent) }
    }

    /** A browser without the Auth Tab that opened the App Link instead: the same callback, by intent. */
    private fun handleCallback(intent: Intent?) {
        val data = intent?.data ?: return
        if (intent.action != Intent.ACTION_VIEW) return
        val expected = Uri.parse(redirectUri)
        if (data.scheme != expected.scheme || data.host != expected.host || data.path != expected.path) return
        intent.data = null
        app.scope.launch { controller.linkCallback(data.toString()) }
    }

    private fun openSignIn() {
        // Only Chrome's Auth Tab, never a plain Custom Tab: a Custom Tab returns through an intent
        // any app could register for, the Auth Tab returns to this activity alone.
        val supported = CustomTabsClient.isAuthTabSupported(this, CHROME)
        app.scope.launch {
            val request: SignInRequest = controller.beginSignIn() ?: return@launch
            if (!supported) {
                controller.signInUnavailable(AppController.NEEDS_CHROME)
                return@launch
            }
            val opened = withContext(Dispatchers.Main) { runCatching { openTab(request) }.isSuccess }
            if (!opened) controller.signInUnavailable(AppController.NEEDS_CHROME)
        }
    }

    private fun openReentry(done: (ReauthOutcome) -> Unit) {
        if (reentryDone != null) return
        if (!CustomTabsClient.isAuthTabSupported(this, CHROME)) {
            done(ReauthOutcome.NotCompleted)
            return
        }
        val request = app.reentry.begin() ?: return done(ReauthOutcome.NotCompleted)
        reentryDone = done
        val opened = runCatching {
            val tab = AuthTabIntent.Builder().build()
            tab.intent.setPackage(CHROME)
            val uri = Uri.parse(request.url)
            val scheme = request.redirectScheme
            if (scheme != null) tab.launch(reentryTab, uri, scheme) else tab.launch(reentryTab, uri, request.callbackHost!!, request.callbackPath!!)
        }.isSuccess
        if (!opened) {
            app.reentry.abandon()
            reentryDone = null
            done(ReauthOutcome.NotCompleted)
        }
    }

    /**
     * The list opens in a tab of the browser and not in the YouTube app: YouTube turns this kind of address into a list on
     * its own web page, and nothing says the app reads it. From that page the person can still go on in the app.
     */
    private fun openList(url: String): Boolean {
        val uri = Uri.parse(url)
        val browser = CustomTabsClient.getPackageName(this, null)
        return runCatching {
            if (browser == null) {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } else {
                CustomTabsIntent.Builder().build().also { it.intent.setPackage(browser) }.launchUrl(this, uri)
            }
        }.isSuccess
    }

    private fun openTab(request: SignInRequest) {
        val tab = AuthTabIntent.Builder().build()
        tab.intent.setPackage(CHROME)
        val uri = Uri.parse(request.url)
        val scheme = request.redirectScheme
        if (scheme != null) {
            tab.launch(authTab, uri, scheme)
        } else {
            tab.launch(authTab, uri, request.callbackHost!!, request.callbackPath!!)
        }
    }

    private val redirectUri by lazy { AppConfig(BuildConfig.BACKSTAGE_ORIGIN).redirectUri }

    private companion object {
        const val CHROME = "com.android.chrome"
        const val LAUNCH_HOLD_MILLIS = 2_000L
        const val KEPT_VERIFIER = "backstage.signIn.verifier"
        const val KEPT_STATE = "backstage.signIn.state"
        const val KEPT_REENTRY = "backstage.reentry.pending"
    }
}
