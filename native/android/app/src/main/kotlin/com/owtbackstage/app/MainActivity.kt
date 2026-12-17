package com.owtbackstage.app

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.owtbackstage.app.ui.AppActions
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.AppController
import com.owtbackstage.core.Phase
import com.owtbackstage.core.SignInRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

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
        override fun signOut() { app.scope.launch { controller.signOut() } }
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
        override val notices get() = app.notices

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
        // A recreated activity (rotation, Recents) still holds the intent it was started with.
        if (savedInstanceState == null) handleCallback(intent)
        setContent {
            val state by controller.state.collectAsStateWithLifecycle()
            // The offline strip's «hace 5 min» moves on by itself.
            val now by produceState(System.currentTimeMillis()) {
                while (true) {
                    delay(60_000)
                    value = System.currentTimeMillis()
                }
            }
            BackstageTheme { BackstageApp(state, now, actions) }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        controller.pendingSignIn()?.let { (verifier, state) ->
            outState.putString(KEPT_VERIFIER, verifier)
            outState.putString(KEPT_STATE, state)
        }
    }

    override fun onStart() {
        super.onStart()
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(networkCallback)
        if (app.foregrounded) {
            app.scope.launch {
                controller.refreshIfStale()
                app.calendar.refreshIfStale()
                app.availability.refreshIfStale()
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
        const val KEPT_VERIFIER = "backstage.signIn.verifier"
        const val KEPT_STATE = "backstage.signIn.state"
    }
}
