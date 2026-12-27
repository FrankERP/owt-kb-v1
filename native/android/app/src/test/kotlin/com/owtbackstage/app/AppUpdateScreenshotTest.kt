package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.AppUpdateStripContent
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.LegalBlock
import com.owtbackstage.app.ui.ProfileSection
import com.owtbackstage.app.ui.UpgradeScreen
import com.owtbackstage.core.AppRelease
import com.owtbackstage.core.AppUpdateCopy
import com.owtbackstage.core.AppUpgrade
import com.owtbackstage.core.ProfileCopy
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Getting the new APK (ADR-0107), drawn to PNG (Roborazzi on Robolectric): the strip under the top bar when a newer
 * build is out, «Actualiza Backstage» with its download button, and the version at the foot of Perfil.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class AppUpdateScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val release = AppRelease(13, "1.1.1")

    @Composable
    private fun OnPage(content: @Composable () -> Unit) {
        Column(Modifier.fillMaxSize().background(BS.base)) { content() }
    }

    @Config(qualifiers = "+h240dp")
    @Test fun strip() = shot("210-version-nueva") { OnPage { AppUpdateStripContent(release, {}, {}) } }

    @Config(qualifiers = "+h240dp")
    @Test fun stripLight() = shot("211-version-nueva-claro", dark = false) { OnPage { AppUpdateStripContent(release, {}, {}) } }

    @Test fun upgradeScreen() = shot("212-actualiza-con-descarga") { OnPage { UpgradeScreen(AppUpgrade.MESSAGE) } }

    @Config(qualifiers = "+h320dp")
    @Test fun profileVersion() = shot("213-perfil-version") {
        OnPage {
            Column(Modifier.fillMaxWidth().padding(20.dp)) {
                ProfileSection(ProfileCopy.LEGAL_SECTION) {
                    LegalBlock("https://example.invalid/privacidad", "https://example.invalid/soporte", version = AppUpdateCopy.version("1.1.0", 12))
                }
            }
        }
    }
}
