package com.owtbackstage.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.core.ProbeCopy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The hidden voice test's screen (docs/VOICE_PROBE.md), drawn to PNG, and that this build may ask for the microphone. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h1700dp-xxhdpi")
class VoiceProbeScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private val context: Context get() = RuntimeEnvironment.getApplication()

    private fun shot(name: String, dark: Boolean = true) {
        compose.setContent {
            BackstageTheme(dark = dark) {
                val scope = rememberCoroutineScope()
                val probe = remember { ProbeController(context, scope) }
                Column(Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 16.dp)) { ProbeContent(probe, start = probe::start, share = {}) }
            }
        }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private fun tested() = context.getSharedPreferences("voice_probe", Context.MODE_PRIVATE).edit {
        putString(
            "earlier",
            """
            Audífonos: Bluetooth, Prueba
            1. Junto al micrófono: 187.0 ms (9.0) y 191.0 ms (9.0)
               Entre las dos capas: 0.5 ms. Con el valor guardado: 3.5 ms
               Durante un minuto: de 187.5 a 188.5 ms, oído 12 de 12
            2. Puestos: no se oyó (1.2). Cuarto -61.2 dB
            4. De oído: 195.0 ms (±21), a 8.0 ms de lo medido (empezó a 87.0 ms)
            """.trimIndent(),
        )
    }

    @Test fun empty() = shot("900-prueba-voces-vacia")

    @Test fun emptyLight() = shot("901-prueba-voces-vacia-claro", dark = false)

    @Config(qualifiers = "w411dp-h2300dp-xxhdpi")
    @Test fun results() {
        tested()
        shot("902-prueba-voces-resultados")
    }

    /** Without the permission a step says so, and nothing is recorded. */
    @Test fun withoutTheMicrophoneItSaysSo() {
        shot("903-prueba-voces-sin-permiso")
        compose.onNodeWithText("Grabar la primera").performClick()
        compose.onNodeWithText(ProbeFailure.NoMicrophone.words).assertExists()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/903-prueba-voces-sin-permiso.png")
    }

    /** The entry says who sees it. */
    @Test fun theEntry() {
        var opened = 0
        compose.setContent { BackstageTheme(dark = true) { VoiceProbeDoor.Entry { opened++ } } }
        compose.onNodeWithText(ProbeCopy.ENTRY).performClick()
        assertEquals(1, opened)
    }

    @Test fun thisBuildMayAskForTheMicrophone() {
        val asks = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions.orEmpty()
        assertTrue(Manifest.permission.RECORD_AUDIO in asks)
    }
}
