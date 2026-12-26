package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.time.ZoneId

/** Where the app stands: which screen the root shows. */
sealed interface Phase {
    /** Reading the stored session; nothing to show yet. */
    /** Finding out whether there is a session: the phone's own launch screen is still up. */
    data object Starting : Phase
    /** There is one and nothing kept to show: its first read is on the way, over the page's skeleton. */
    data object Entering : Phase
    data class SignedOut(val notice: String?) : Phase
    data object SigningIn : Phase
    data class SignedIn(val me: Me) : Phase
    /** A session exists but nothing could be read or shown (no copy kept, no connection). */
    data object Offline : Phase
}

sealed interface ServicesState {
    data object Loading : ServicesState
    data class Loaded(val today: String, val services: List<AppService>) : ServicesState
    /** The services read was a 403: a Jóvenes or Kids member, not in Alabanza. */
    data object NotInWorship : ServicesState
    /** The first load failed; a later failure keeps the last list and shows the banner. */
    data class Failed(val message: String) : ServicesState
}

sealed interface Connection {
    data object Online : Connection
    /** No connection while something is on screen: the «Sin conexión» strip, with when the list was read. */
    data class Offline(val shownSince: Long?) : Connection
}

data class AppState(
    val phase: Phase = Phase.Starting,
    val services: ServicesState = ServicesState.Loading,
    val banner: String? = null,
    val connection: Connection = Connection.Online,
)

/** What the activity needs to open the sign-in page: the URL to load and the callback it waits for. */
data class SignInRequest(val url: String, val redirectScheme: String?, val callbackHost: String?, val callbackPath: String?)

/**
 * The app's state machine, the iPhone's AppModel without the screens: launch, sign-in, the reads,
 * sign-out and what each failure shows. Plain Kotlin, so it is tested on the JVM; the Android
 * ViewModel only holds it and opens the browser.
 */
class AppController(
    private val config: AppConfig,
    private val authority: SessionAuthority,
    private val api: ApiClient,
    private val cache: LaunchCache,
    private val now: () -> Long = System::currentTimeMillis,
    /** The songs kept for their pages with no signal: cleared wherever [cache] is. */
    private val songs: KeptSongs? = null,
    /** The services were read from the server just now (never from the kept copy): the CDMX today and the list. */
    private val onServices: (String, List<AppService>) -> Unit = { _, _ -> },
) {
    private val _state = MutableStateFlow(AppState())
    val state: StateFlow<AppState> = _state.asStateFlow()

    /** Bumped by every sign-out: a read that lands for an older generation is dropped. */
    private var generation = 0
    private var servicesLoadedAt: Long? = null
    private var servicesShownSince: Long? = null
    private var reconnecting = false

    // Read from the main thread when the activity saves its state; everything else runs on the app's one worker.
    @Volatile private var pendingVerifier: String? = null
    @Volatile private var pendingState: String? = null

    // Launch

    suspend fun start() {
        val hasSession = try {
            authority.restore()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The store could not answer (the phone not unlocked yet, a keystore hiccup): not signed out.
            _state.update { it.copy(phase = Phase.Offline, banner = SESSION_NOT_READY) }
            return
        }
        if (!hasSession) {
            enterSignedOut(null)
            return
        }
        // Open at once with what the phone kept: the launch never waits on the network when there is something to show.
        val kept = cache.load()
        if (kept != null) showKept(kept) else _state.update { it.copy(phase = Phase.Entering) }
        reload()
    }

    private fun showKept(kept: LaunchSnapshot) {
        val shown = kept.shownServices(cdmxDay(now()))
        _state.update {
            it.copy(
                phase = Phase.SignedIn(kept.me),
                services = when {
                    shown != null -> ServicesState.Loaded(shown.first, shown.second)
                    kept.notInWorship -> ServicesState.NotInWorship
                    else -> it.services
                },
            )
        }
        if (shown != null) servicesShownSince = kept.servicesSavedAt
    }

    // Reads

    suspend fun reload(freshSignIn: Boolean = false) {
        val started = generation
        try {
            val (me, bytes) = api.meForLaunch()
            if (started != generation) return
            cache.saveMe(bytes, me.id)
            songs?.keepOnlyFor(me.id)
            _state.update { it.copy(banner = null, connection = Connection.Online, phase = Phase.SignedIn(me)) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (started != generation) return
            show(e)
            return
        }
        loadServices()
    }

    suspend fun loadServices() {
        val started = generation
        val readFor = memberId
        try {
            val (answer, bytes) = api.servicesForLaunch()
            if (started != generation) return
            val at = now()
            servicesLoadedAt = at
            servicesShownSince = at
            _state.update { it.copy(services = ServicesState.Loaded(answer.today, answer.services), connection = Connection.Online) }
            if (readFor != null && readFor == memberId) {
                cache.saveServices(bytes, readFor, at)
                onServices(answer.today, answer.services)
            }
        } catch (e: ApiException.Forbidden) {
            if (started != generation) return
            _state.update { it.copy(services = ServicesState.NotInWorship, connection = Connection.Online) }
            if (readFor != null && readFor == memberId) {
                cache.saveNotInWorship(readFor, now())
                songs?.clear()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (started != generation) return
            when (val cause = sessionError(e)) {
                SessionError.SignedOut, SessionError.AccountDisabled -> show(e)
                SessionError.Network -> _state.update {
                    val services = if (it.services is ServicesState.Loaded) it.services else ServicesState.Failed(message(cause))
                    val offline = it.services is ServicesState.Loaded || it.phase is Phase.SignedIn
                    it.copy(services = services, connection = if (offline) Connection.Offline(servicesShownSince) else it.connection)
                }
                else -> _state.update {
                    if (it.services is ServicesState.Loaded) {
                        it.copy(connection = Connection.Online, banner = message(cause))
                    } else {
                        it.copy(connection = Connection.Online, services = ServicesState.Failed(message(cause)))
                    }
                }
            }
        }
    }

    /** «Intentar de nuevo» after a failed first load: the spinner while it tries. */
    suspend fun retryServices() {
        _state.update { it.copy(services = ServicesState.Loading) }
        loadServices()
    }

    /** The app came back to the foreground: try again when offline, and reload a list older than ten minutes. */
    suspend fun refreshIfStale() {
        val current = _state.value
        if (current.phase is Phase.Offline || (current.phase is Phase.SignedIn && current.connection is Connection.Offline)) {
            reconnect()
            return
        }
        val loadedAt = servicesLoadedAt ?: return
        if (current.phase is Phase.SignedIn && now() - loadedAt > STALE_AFTER_MILLIS) reload()
    }

    /** The phone's connection changed. */
    suspend fun connectivityChanged(connected: Boolean) {
        val current = _state.value
        if (connected) {
            if (current.phase is Phase.Offline || (current.phase is Phase.SignedIn && current.connection is Connection.Offline)) reconnect()
        } else if (current.phase is Phase.SignedIn) {
            _state.update { it.copy(connection = Connection.Offline(servicesShownSince)) }
        }
    }

    /** An automatic read, one at a time. */
    suspend fun reconnect() {
        if (reconnecting) return
        reconnecting = true
        try {
            reload()
        } finally {
            reconnecting = false
        }
    }

    // Sign-in

    /**
     * Starts a sign-in: makes the PKCE pair and the state, and answers the page to open. Null when one
     * is already under way (a double tap).
     */
    fun beginSignIn(): SignInRequest? {
        if (_state.value.phase == Phase.SigningIn) return null
        val verifier = Pkce.makeVerifier()
        val state = Pkce.makeState()
        pendingVerifier = verifier
        pendingState = state
        _state.update { it.copy(phase = Phase.SigningIn) }
        return SignInRequest(
            url = config.authorizeUrl(Pkce.challenge(verifier), state),
            redirectScheme = if (config.isLocal) AppConfig.LOCAL_SCHEME else null,
            callbackHost = config.callbackHost,
            callbackPath = if (config.isLocal) null else AppConfig.CALLBACK_PATH,
        )
    }

    /** The browser could not be opened (no Chrome with Auth Tab): back to the sign-in screen with why. */
    fun signInUnavailable(notice: String) {
        clearPending()
        if (_state.value.phase == Phase.SigningIn) enterSignedOut(notice)
    }

    /**
     * The Auth Tab closed. `callbackUri` is null when the person closed it without finishing. The
     * pending pair is spent here whatever happens: the Auth Tab answers once per sign-in.
     */
    suspend fun finishSignIn(callbackUri: String?) {
        val verifier = pendingVerifier
        val expectedState = pendingState
        clearPending()
        if (_state.value.phase != Phase.SigningIn) {
            // A finished page whose sign-in this process no longer holds (Android ended the app while
            // Chrome was open, and nothing was saved): say so instead of a silent «Entrar».
            if (callbackUri != null && _state.value.phase is Phase.SignedOut) enterSignedOut(SIGN_IN_FAILED)
            return
        }
        if (callbackUri == null || verifier == null || expectedState == null) {
            enterSignedOut(null)
            return
        }
        when (val result = AuthCallback.parse(callbackUri, expectedState, config.issuer)) {
            AuthCallbackResult.Denied -> enterSignedOut(null)
            AuthCallbackResult.Invalid -> enterSignedOut(SIGN_IN_FAILED)
            is AuthCallbackResult.Code -> exchange(result.code, verifier)
        }
    }

    /**
     * The same callback arriving by intent (a browser without the Auth Tab opened the App Link). Any
     * app can send this activity an intent, so one that does not match the sign-in under way is
     * ignored, never allowed to cancel it (docs/MOBILE.md).
     */
    suspend fun linkCallback(callbackUri: String) {
        val verifier = pendingVerifier ?: return
        val expectedState = pendingState ?: return
        if (_state.value.phase != Phase.SigningIn) return
        val result = AuthCallback.parse(callbackUri, expectedState, config.issuer)
        if (result == AuthCallbackResult.Invalid) return
        clearPending()
        when (result) {
            is AuthCallbackResult.Code -> exchange(result.code, verifier)
            else -> enterSignedOut(null)
        }
    }

    /** Chrome could not verify the App Link the page returns through: nothing reached the app. */
    fun signInLinkUnverified() {
        clearPending()
        if (_state.value.phase == Phase.SigningIn) enterSignedOut(LINK_UNVERIFIED)
    }

    /** The sign-in under way, to keep across the process ending while Chrome is open. */
    fun pendingSignIn(): Pair<String, String>? {
        val verifier = pendingVerifier ?: return null
        val state = pendingState ?: return null
        return if (_state.value.phase == Phase.SigningIn) verifier to state else null
    }

    /** Puts back a sign-in kept by [pendingSignIn] in a new process, before the Auth Tab answers. */
    fun resumeSignIn(verifier: String, state: String) {
        pendingVerifier = verifier
        pendingState = state
        _state.update { it.copy(phase = Phase.SigningIn) }
    }

    private suspend fun exchange(code: String, verifier: String) {
        try {
            authority.exchange(code, verifier)
            // Signed in from here on: a failure loading the profile is «try again», never the sign-in screen.
            _state.update { it.copy(phase = Phase.Entering) }
            reload(freshSignIn = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: SessionException) {
            if (e.error == SessionError.SignedOut) {
                // The code was refused (it lives 60 s, and is good once).
                enterSignedOut(SIGN_IN_FAILED)
            } else {
                show(e)
            }
        } catch (e: Exception) {
            show(e)
        }
    }

    private fun clearPending() {
        pendingVerifier = null
        pendingState = null
    }

    suspend fun signOut() {
        authority.signOut()
        enterSignedOut(null)
    }

    /**
     * «Eliminar mi cuenta» was sent: until a clear «no» comes back, whatever ends the session next reads as the
     * deletion (a lost answer may have landed), as on the iPhone.
     */
    private var deleteSent = false

    suspend fun <T> deleting(call: suspend () -> T): T {
        deleteSent = true
        return call()
    }

    /** A definite «no» to the deletion: nothing was deleted, so the mark goes. */
    fun deletionRefused() {
        deleteSent = false
    }

    /** The account is gone: the session ends here with «Tu cuenta se eliminó.». */
    suspend fun accountDeleted() {
        deleteSent = true
        authority.end()
        enterSignedOut(null)
    }

    /** «Tu perfil» uploaded a new photo: the face everywhere follows. */
    fun photoChanged(url: String) {
        _state.update { s -> (s.phase as? Phase.SignedIn)?.let { s.copy(phase = Phase.SignedIn(it.me.copy(photoUrl = url))) } ?: s }
    }

    /** «Tu perfil» saved a new alias: the name everywhere follows, without a new read. */
    fun aliasChanged(alias: String?) {
        _state.update { s -> (s.phase as? Phase.SignedIn)?.let { s.copy(phase = Phase.SignedIn(it.me.copy(alias = alias))) } ?: s }
    }

    /**
     * A call made by another screen (Calendario, «Mi disponibilidad») ended the session: shown as on every
     * other call. True when it did; anything else is that screen's own state.
     */
    fun endIfSessionGone(error: Throwable): Boolean {
        val cause = sessionError(error)
        if (cause != SessionError.SignedOut && cause != SessionError.AccountDisabled) return false
        show(error as? Exception ?: Exception(error))
        return true
    }

    // Helpers

    private fun enterSignedOut(notice: String?) {
        val shown = if (deleteSent) AccountDeletionCopy.SIGNED_OUT else notice
        deleteSent = false
        generation += 1
        cache.clear()
        songs?.clear()
        servicesLoadedAt = null
        servicesShownSince = null
        _state.value = AppState(phase = Phase.SignedOut(shown))
    }

    private fun show(error: Exception) {
        when (val cause = sessionError(error)) {
            SessionError.SignedOut -> enterSignedOut(null)
            SessionError.AccountDisabled -> enterSignedOut(ACCOUNT_DISABLED)
            else -> {
                val message = message(cause)
                when (_state.value.phase) {
                    is Phase.SignedIn -> _state.update {
                        val services = if (it.services is ServicesState.Loading) ServicesState.Failed(message) else it.services
                        if (cause == SessionError.Network) {
                            it.copy(connection = Connection.Offline(servicesShownSince), services = services)
                        } else {
                            // The server answered: the connection is there, Backstage is not.
                            it.copy(connection = Connection.Online, banner = message, services = services)
                        }
                    }
                    Phase.SigningIn -> enterSignedOut(message)
                    else -> _state.update { it.copy(phase = Phase.Offline, banner = message) }
                }
            }
        }
    }

    /** Who is signed in, or null. */
    internal val memberId: String? get() = (_state.value.phase as? Phase.SignedIn)?.me?.id

    companion object {
        const val STALE_AFTER_MILLIS = 10 * 60 * 1000L
        const val SIGN_IN_FAILED = "No se pudo terminar de entrar. Intenta de nuevo."
        const val LINK_UNVERIFIED = "No se pudo confirmar el regreso a la app. Actualiza Backstage e intenta de nuevo."
        const val ACCOUNT_DISABLED = "Tu acceso está desactivado. Habla con un administrador."
        const val SESSION_NOT_READY = "No se pudo abrir tu sesión todavía. Intenta de nuevo."
        const val NO_CONNECTION = "No hay conexión. Revisa tu internet e intenta de nuevo."
        const val UNAVAILABLE = "Backstage no responde en este momento. Intenta de nuevo en un rato."
        const val NEEDS_CHROME = "Para entrar necesitas Chrome actualizado. Instálalo o actualízalo desde Play Store e intenta de nuevo."

        private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

        /** Today in Mexico City, `YYYY-MM-DD`: the day the server's `today` is counted in. */
        fun cdmxDay(millis: Long): String = Instant.ofEpochMilli(millis).atZone(CDMX).toLocalDate().toString()

        fun sessionError(error: Throwable): SessionError = when (error) {
            is SessionException -> error.error
            is ApiException.Session -> error.error
            is ApiException.Forbidden -> SessionError.Server(403)
            is ApiException.NotFound -> SessionError.Server(404)
            else -> SessionError.Server(0)
        }

        fun message(error: SessionError): String = if (error == SessionError.Network) NO_CONNECTION else UNAVAILABLE
    }
}
