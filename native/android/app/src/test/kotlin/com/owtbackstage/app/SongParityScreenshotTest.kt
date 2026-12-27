package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.KeyStepper
import com.owtbackstage.app.ui.LocalOpenStage
import com.owtbackstage.app.ui.MixPlayerSheet
import com.owtbackstage.app.ui.PlayedSet
import com.owtbackstage.app.ui.ReadingColumn
import com.owtbackstage.app.ui.SONG_WIDE
import com.owtbackstage.app.ui.SongPage
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongLoad
import com.owtbackstage.core.SongReading
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongTextScale
import kotlinx.coroutines.MainScope
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The song page as the iPhone 1.1.0 draws it (screens 170-179): two columns of words and a grid of plays on a tablet,
 * «Sigue» with nothing read, the key stepper's rose pill, the player sheet's practice pills and «Set completo»'s bar.
 * The words are invented.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class SongParityScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    /** «Gracia sin fin» long enough for two columns: two verses, the chorus twice and a bridge. */
    private val long = SampleData.played.copy(
        charts = listOf(
            SongChart(
                key = "A",
                chordPro = true,
                content = listOf(
                    "# Verso 1\n[A]Tu gracia me en[E/G#]contró\ncuando [F#m]nadie más me [D]vio\n[A]en la orilla del [E]mar\nme en[D]señaste a cantar",
                    "# Coro\n[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin\nque me le[A]vanta y me hace [E]vivir\n[A]Gracia sin [E]fin, [F#m]nunca se [D]va\n[A]siempre me [E]vuelve a en[A]contrar",
                    "# Verso 2\n[A]Cuando el camino se [E/G#]cerró\n[F#m]tu voz de nuevo me [D]llamó\n[A]y en la noche más [E]fría\n[D]tu luz fue mi guía",
                    "# Puente\n[D]Nada me puede apar[A]tar\n[E]nada me puede apar[F#m]tar\n[D]de tu amor, de tu [E]paz",
                    "# Coro\n[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin\nque me le[A]vanta y me hace [E]vivir",
                ).joinToString("\n\n"),
            ),
        ),
    )

    @Composable
    private fun TabletPage(load: SongLoad) {
        Column(Modifier.fillMaxWidth().background(BS.base)) {
            ReadingColumn(max = SONG_WIDE) {
                CompositionLocalProvider(LocalOpenStage provides {}) {
                    SongPage(SongSeed.of(SampleData.next.songs[0], SampleData.next.songs)!!, load, retry = {}, next = {})
                }
            }
        }
    }

    /** A tablet: verses on the left, chorus and bridge on the right, and the last plays three across (the iPad's 65). */
    @Config(qualifiers = "w1180dp-h1900dp-mdpi")
    @Test fun tabletTwoColumns() = shot("170-tablet-cancion-dos-columnas") { TabletPage(SongLoad.Loaded(long)) }

    /** The same at «A+»'s end: a column would be narrower than a phone, so the words go back to one. */
    @Config(qualifiers = "w1180dp-h2600dp-mdpi")
    @Test fun tabletLargeTextOneColumn() = shot("171-tablet-cancion-letra-grande") {
        val context = LocalContext.current
        remember { SongReading(PrefsKeyValueStore(context, "song")).apply { textScale = SongTextScale.steps.last() } }
        TabletPage(SongLoad.Loaded(long))
    }

    /** No signal and nothing kept: the song does not open, and «Sigue» still offers the set's next song. */
    @Test fun nextWithNoSignal() {
        shot("172-cancion-sigue-sin-senal") {
            Column(Modifier.fillMaxWidth().background(BS.base)) {
                SongPage(SongSeed.of(SampleData.next.songs[0], SampleData.next.songs)!!, SongLoad.Failed("Sin conexión. Revisa tu internet."), retry = {}, next = {})
            }
        }
        compose.onNode(hasContentDescription("Sigue:", substring = true)).assertExists()
    }

    /** The key stepper's rose pill: at home, and moved three half steps with the way back inside it. */
    @Test fun keyStepperPill() = shot("173-tono-pastilla-claro", dark = false) {
        Column(Modifier.fillMaxWidth().background(BS.base).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            KeyStepper("A", 0, null) {}
            KeyStepper("A", 3, null) {}
            KeyStepper("A", -2, "G") {}
        }
    }

    /** A mix that failed: the wave, the clock and the practice pills dim together, the pills still under the wave. */
    @Test fun playerFailed() = shot("174-reproductor-error") {
        val mixes = remember { MixPlayer.fixture(MainScope(), SampleData.mixState(MixPlayer.Status.Failed(MixPlayer.CHECK_CONNECTION))) }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) { MixPlayerSheet(state, mixes) }
    }

    /** Practising: speed and the repeated part right under the wave and its clock, above play and ±15. */
    @Test fun playerPracticeOrder() = shot("175-reproductor-practica-orden") {
        val mixes = remember {
            MixPlayer.fixture(MainScope(), SampleData.mixState(MixPlayer.Status.Playing).let { it.copy(rate = 0.75f, loop = MixPlayer.Loop(it.duration * 0.2, it.duration * 0.4)) })
        }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) { MixPlayerSheet(state, mixes) }
    }

    /** «Set completo» with its own bar: the title in the middle and «Cerrar», as on the iPhone. */
    @Config(qualifiers = "+h1000dp")
    @Test fun playedSetBar() {
        var closed = false
        shot("176-set-completo-cerrar") {
            Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 20.dp)) {
                PlayedSet(SampleData.played.history.first(), "gracia-sin-fin", close = { closed = true })
            }
        }
        compose.onNode(hasText("Cerrar")).performClickAndCheck { closed }
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteraction.performClickAndCheck(done: () -> Boolean) {
        performClick()
        compose.waitForIdle()
        org.junit.Assert.assertTrue(done())
    }
}
