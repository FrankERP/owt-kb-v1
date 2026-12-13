package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AppActions
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.HomeScreen
import com.owtbackstage.app.ui.ServicePage
import com.owtbackstage.core.AppController
import com.owtbackstage.core.AppState
import com.owtbackstage.core.Connection
import com.owtbackstage.core.Phase
import com.owtbackstage.core.ServicesState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private object NoActions : AppActions {
    override fun signIn() = Unit
    override fun retryServices() = Unit
    override fun reconnect() = Unit
    override fun signOut() = Unit
    override suspend fun refresh() = Unit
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

    @Test fun home() = shot("03-inicio") { BackstageApp(signedIn, SampleData.NOW, NoActions) }

    @Test fun homeLight() = shot("04-inicio-claro", dark = false) { BackstageApp(signedIn, SampleData.NOW, NoActions) }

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
}
