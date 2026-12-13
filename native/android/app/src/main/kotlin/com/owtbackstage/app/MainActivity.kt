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
import com.owtbackstage.core.AppController
import com.owtbackstage.core.SignInRequest
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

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
        val uri = if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri?.toString() else null
        app.scope.launch { controller.finishSignIn(uri) }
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
        override suspend fun refresh() = controller.reload()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (!app.started) {
            app.started = true
            app.scope.launch { controller.start() }
        }
        handleCallback(intent)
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

    override fun onStart() {
        super.onStart()
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(networkCallback)
        if (app.foregrounded) app.scope.launch { controller.refreshIfStale() }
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
        if (intent.action != Intent.ACTION_VIEW || data.path != com.owtbackstage.core.AppConfig.CALLBACK_PATH) return
        app.scope.launch { controller.finishSignIn(data.toString()) }
    }

    private fun openSignIn() {
        // Only Chrome's Auth Tab, never a plain Custom Tab: a Custom Tab returns through an intent
        // any app could register for, the Auth Tab returns to this activity alone.
        if (!CustomTabsClient.isAuthTabSupported(this, CHROME)) {
            controller.beginSignIn() ?: return
            controller.signInUnavailable(AppController.NEEDS_CHROME)
            return
        }
        val request: SignInRequest = controller.beginSignIn() ?: return
        val tab = AuthTabIntent.Builder().build()
        tab.intent.setPackage(CHROME)
        val uri = Uri.parse(request.url)
        try {
            val scheme = request.redirectScheme
            if (scheme != null) {
                tab.launch(authTab, uri, scheme)
            } else {
                tab.launch(authTab, uri, request.callbackHost!!, request.callbackPath!!)
            }
        } catch (e: Exception) {
            controller.signInUnavailable(AppController.NEEDS_CHROME)
        }
    }

    private companion object {
        const val CHROME = "com.android.chrome"
    }
}
