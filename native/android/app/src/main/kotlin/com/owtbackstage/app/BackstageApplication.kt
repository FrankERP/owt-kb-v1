package com.owtbackstage.app

import android.app.Application
import com.owtbackstage.core.ApiClient
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.AppController
import com.owtbackstage.core.CalendarController
import com.owtbackstage.core.MyAvailabilityCalls
import com.owtbackstage.core.MyAvailabilityStore
import com.owtbackstage.core.FileLaunchStorage
import com.owtbackstage.core.FileSongFiles
import com.owtbackstage.core.KeptSongs
import com.owtbackstage.core.LaunchCache
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.NoticesStore
import com.owtbackstage.core.OkHttpTransport
import com.owtbackstage.core.MemberActivity
import com.owtbackstage.core.MemberActivityOutcome
import com.owtbackstage.core.ProfileStore
import com.owtbackstage.core.PushChannel
import com.owtbackstage.core.PushOpen
import com.owtbackstage.core.Reentry
import com.owtbackstage.core.CalendarRead
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.DraftServicesStore
import com.owtbackstage.core.ServiceIntegrityStore
import com.owtbackstage.core.MonthPlanController
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.JovenesBody
import com.owtbackstage.core.JovenesPartSave
import com.owtbackstage.core.KidsMemberBody
import com.owtbackstage.core.MinistryChoice
import com.owtbackstage.core.MinistryStore
import com.owtbackstage.core.PushRegistrar
import com.owtbackstage.core.asksForNotifications
import com.owtbackstage.core.SessionAuthority
import com.owtbackstage.core.WeekendPick
import coil3.SingletonImageLoader
import com.owtbackstage.core.Phase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.SupervisorJob
import java.io.File

/**
 * Holds the one controller for the life of the process, so a rotation or a trip through the
 * browser never starts a second session or a second refresh.
 */
class BackstageApplication : Application() {
    /**
     * Where the controller runs: ONE background worker. One, so the controller's own fields are only
     * ever touched by a single thread and its steps keep their order; in the background, so the
     * Keystore and the kept-copy file are never read or written on the main thread.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val worker = Dispatchers.IO.limitedParallelism(1)
    val scope = CoroutineScope(SupervisorJob() + worker)

    /** The launch ran once for this process (a theme change makes a new activity). */
    var started = false

    /** The activity has been in front once: later returns check whether the list is stale. */
    var foregrounded = false

    /** The one session and the one client: the controller, the Calendario and «Mi disponibilidad» share them. */
    private val config by lazy { AppConfig(BuildConfig.BACKSTAGE_ORIGIN) }
    private val transport by lazy { OkHttpTransport() }
    private val authority by lazy { SessionAuthority(config, KeystoreTokenStore(noBackupFilesDir), transport) }
    // The versionCode goes on every call as `X-App-Build`, so the server can ask an old APK to update (Fable review 2026-12-23).
    val api by lazy { ApiClient(config, authority, transport, appBuild = BuildConfig.VERSION_CODE.toString()) }

    /** «Actualiza Backstage»: the server's line once any call answered 426, else null (never a sign-out). */
    val upgradeRequired: kotlinx.coroutines.flow.StateFlow<String?> get() = api.upgradeRequired

    /** The next setlists' songs, kept beside the launch copy for a rehearsal with no signal. */
    private val keptSongs by lazy { KeptSongs(FileSongFiles(File(noBackupFilesDir, "launch/songs"))) }

    /** The copy the app opens with when there is no signal, and all the home screen's widgets read. */
    val launchCache by lazy { LaunchCache(FileLaunchStorage(File(noBackupFilesDir, "launch/snapshot.json"))) }

    /** SÁB or DOM on the home screen's «Setlist». */
    val weekendPick by lazy { WeekendPick(PrefsKeyValueStore(this, "widgets")) }

    val controller: AppController by lazy {
        AppController(
            config, authority, api, launchCache,
            songs = keptSongs,
            // Its own coroutine: Inicio never waits for the songs.
            onServices = { today, services -> scope.launch { library.keepForServices(today, services) } },
        )
    }

    /** The Calendario tab's windows: on the same worker as the controller, so neither needs a lock. */
    val calendar: CalendarController by lazy { CalendarController(CalendarController.Calls.live(api, controller)) }

    /**
     * «Mi disponibilidad»: one store for the Calendario's row, the profile's row and the screen, so all three
     * say the same. Its timers (the lock after an unknown save) run on the same worker.
     */
    val availability: MyAvailabilityStore by lazy {
        MyAvailabilityStore(
            MyAvailabilityCalls.live(api, controller) { delayMillis, work ->
                scope.launch {
                    delay(delayMillis)
                    work()
                }
            },
        )
    }

    /**
     * «Avisos»: one store for the bell and the sheet, so both say the same. Its later re-ask after a push runs on
     * the same worker.
     */
    val notices: NoticesStore by lazy {
        NoticesStore(
            NoticesStore.Calls.live(api, controller) { delayMillis, work ->
                scope.launch {
                    delay(delayMillis)
                    work()
                }
            },
        )
    }

    /**
     * «Tu perfil»: one store for the sheet and the app's theme, so both read one truth. The theme is kept on the
     * phone so the next launch paints with it before the profile is read again.
     */
    val profile: ProfileStore by lazy {
        ProfileStore(
            ProfileStore.Calls.live(api, controller, aliasLanded = controller::aliasChanged, photoLanded = controller::photoChanged),
            PrefsKeyValueStore(this, "profile"),
        )
    }

    /** Jóvenes' page data, held in memory only (other people's names and photos): read when the page first shows. */
    val jovenes: MinistryStore<JovenesBody> by lazy { MinistryStore({ guarded(CalendarRead.Failed) { api.jovenes() } }, { it.today }) }

    /** Oasis Kids' page data. */
    val kids: MinistryStore<KidsMemberBody> by lazy { MinistryStore({ guarded(CalendarRead.Failed) { api.kids() } }, { it.today }) }

    /** The ministry showing, per person, across launches. */
    val ministryChoice: MinistryChoice by lazy { MinistryChoice(PrefsKeyValueStore(this, "main")) }

    /** The admin's proposals queue, read from launch for an admin (the Admin tab's badge, Inicio's row). */
    val adminProposals: AdminProposalsStore by lazy { AdminProposalsStore(AdminProposalsStore.Calls.live(api, controller)) }

    /** «Datos de servicios»: read at most every 5 minutes. */
    val serviceIntegrity: ServiceIntegrityStore by lazy { ServiceIntegrityStore(ServiceIntegrityStore.Calls.live(api, controller)) }

    /** «Generar mes»: one plan for the app, so a plan in progress survives leaving the page. */
    val monthPlan: MonthPlanController
        get() = heldPlan ?: MonthPlanController(MonthPlanController.Calls.live(api, controller, draftServices)) {
            DayMath.cdmxToday(System.currentTimeMillis()).take(7)
        }.also { heldPlan = it }
    private var heldPlan: MonthPlanController? = null

    /** «Copiar la banda»: pairs the server refused this session, remembered when the sheet opens again. */
    val bandCopyRefused: MutableSet<String> = mutableSetOf()

    /** «Servicios sin publicar». */
    val draftServices: DraftServicesStore by lazy { DraftServicesStore(DraftServicesStore.Calls.live(api, controller)) }

    /**
     * «Mi parte»'s open form, outside the activity so a rotation or a theme change keeps what was typed (Fable review
     * 2026-12-23). Touched on the main thread only (the screens), cleared on sign-out.
     */
    @Volatile var heldPart: com.owtbackstage.app.ui.OpenPartForm? = null

    /** «Mi parte»'s door. A session that ended goes to sign-in as on every call. */
    suspend fun saveJovenesPart(token: String, part: String, body: ByteArray): JovenesPartSave =
        guarded(JovenesPartSave.Unknown) { api.saveJovenesPart(token, part, body) }

    private suspend fun <T> guarded(failed: T, call: suspend () -> T): T = try {
        call()
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        controller.endIfSessionGone(e)
        failed
    }

    /** «Volver a entrar»: a second sign-in while signed in, for the email, the password and «Eliminar mi cuenta». */
    val reentry: Reentry by lazy { Reentry(config, Reentry.Calls.live(authority, api, controller, push, profile)) }

    /** «Actividad detallada»: the day ping and «abrió el servicio», for Alabanza's people. Silent whatever happens. */
    val activity: MemberActivity by lazy {
        MemberActivity({ opened ->
            try {
                api.recordActivity(opened)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                controller.endIfSessionGone(e)
                MemberActivityOutcome.Failed
            }
        })
    }

    /** Firebase started (this build has `google-services.json`): set in [onCreate], before anything reads [push]. */
    private var pushStarted = false

    /**
     * Push: this install's registration, one for the app so Inicio's row, the profile's rows and the messaging
     * service share it. Without Firebase its calls touch nothing and no push row shows.
     */
    val push: PushRegistrar by lazy {
        val calls = if (pushStarted) {
            PushRegistrar.Calls.live(
                api,
                controller,
                authorization = { PushPlatform.authorization(this) },
                fcmToken = { PushPlatform.token() },
                deleteFcmToken = { PushPlatform.deleteToken() },
                testSilenced = { PushPlatform.silenced(this, PushChannel.TEST) },
            )
        } else {
            PushRegistrar.Calls.inert
        }
        PushRegistrar(calls, PushPlatform.store(this), available = pushStarted)
    }

    /** A tapped push's path, held until the signed-in screens can open it (the iPhone's `pushTapped`). */
    val pushOpens = MutableStateFlow<PushOpen?>(null)

    /** The Biblioteca: the catalogue and the songs opened in this run, kept while the app lives, over the songs kept on the phone. */
    val library: LibraryStore by lazy { LibraryStore(LibraryStore.Calls.live(api, controller, keptSongs)) }

    /**
     * The rehearsal mixes' player: one for the app, so a mix keeps sounding from page to page and the bar
     * shows it everywhere. It lives on the main thread, where the phone's audio player wants its calls;
     * only the question «where is this mix's audio» goes to the worker, like every other read.
     */
    private val mixLazy = lazy {
        MixPlayer(MainScope(), mixAddress).also { it.engine = mixAudio }
    }
    private val mixAddress: suspend (String, String) -> MixPlayer.Source = { slug, key ->
        withContext(worker) { MixPlayer.live(api, controller)(slug, key) }
    }
    val mixPlayer: MixPlayer by mixLazy

    /** The sound itself (ExoPlayer), told what to play by [mixPlayer]. */
    @androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
    val mixAudio: MixAudio by lazy { MixAudio(this, mixAddress) { mixPlayer.events } }

    override fun onCreate() {
        super.onCreate()
        PushPlatform.appContext = this
        pushStarted = PushPlatform.start(this)
        PushPlatform.ensureChannel(this)
        // The phone's settings list the channels of the ministries this person has, and follow them if those change.
        scope.launch {
            controller.state.map { (it.phase as? Phase.SignedIn)?.me?.let(PushChannel::of) }
                .distinctUntilChanged()
                .collect { channels -> channels?.let { PushPlatform.setChannels(this@BackstageApplication, it) } }
        }
        // The home screen's widgets follow the copy they read. The controller writes (or clears) that copy in the same step
        // as it changes these, on this one worker, so by the time this runs the file already says it. When the list was read
        // counts too: after two weeks away the same list read again is what brings them back. And so does being signed out,
        // which an app that opens to find its session gone is from the start. Not while it starts: nothing has changed yet.
        scope.launch {
            controller.state.filter { it.phase !is Phase.Starting }
                .map { listOf(it.phase is Phase.SignedOut, (it.phase as? Phase.SignedIn)?.me?.id, it.services, it.servicesReadAt) }
                .distinctUntilChanged()
                .collect { HomeWidgets.refresh(this@BackstageApplication) }
        }
        // Push follows the session: registered for the person signed in (only those the app asks, as on the
        // iPhone), forgotten when the session ends, so a signed-out phone gets nothing.
        scope.launch {
            controller.state.map { (it.phase as? Phase.SignedIn)?.me?.takeIf { me -> me.asksForNotifications }?.id }
                .distinctUntilChanged()
                .filter { it != null }
                .collect { push.sessionStarted(it!!) }
        }
        // «Actividad detallada»'s day ping for the person signed in (on launch, after signing in, or as another person).
        scope.launch {
            controller.state.map { (it.phase as? Phase.SignedIn)?.me }.distinctUntilChanged { a, b -> a?.id == b?.id }.filter { it != null }.collect {
                activity.activeDay(it)
            }
        }
        // The bell's count when someone is signed in (on launch, after signing in, or as another person).
        scope.launch {
            controller.state.map { (it.phase as? Phase.SignedIn)?.me?.id }.distinctUntilChanged().filter { it != null }.collect {
                notices.refreshCount()
            }
        }
        // Signed out, by tap or because the session ended: the last person's team photos go too
        // (the iPhone app clears its image store the same way).
        scope.launch {
            controller.state.map { it.phase is Phase.SignedOut }.distinctUntilChanged().filter { it }.collect {
                // Nothing of the last person's calendar or days stays for the next one.
                calendar.reset()
                availability.reset()
                library.reset()
                notices.reset()
                profile.reset()
                activity.reset()
                jovenes.reset()
                kids.reset()
                adminProposals.reset()
                draftServices.reset()
                serviceIntegrity.reset()
                heldPlan = null
                bandCopyRefused.clear()
                weekendPick.clear()
                pushOpens.value = null
                heldPart = null
                push.signedOut()
                // The last person's mix stops: the audio door answers only Alabanza, and only them.
                if (mixLazy.isInitialized()) withContext(Dispatchers.Main) { mixPlayer.stop() }
                val images = SingletonImageLoader.get(this@BackstageApplication)
                images.memoryCache?.clear()
                images.diskCache?.clear()
            }
        }
    }
}
