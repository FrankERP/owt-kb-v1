package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.LocalRehearse
import com.owtbackstage.app.ui.MiniPlayerBar
import com.owtbackstage.app.ui.MixPlayerSheet
import com.owtbackstage.app.ui.RehearsalContent
import com.owtbackstage.app.ui.ServiceFullCard
import com.owtbackstage.core.AppController
import com.owtbackstage.core.AppService
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.Rehearsal
import com.owtbackstage.core.RehearsalCopy
import com.owtbackstage.core.RehearsalList
import com.owtbackstage.core.RehearsalLoad
import com.owtbackstage.core.RehearsalResponse
import com.owtbackstage.core.RehearsalRun
import kotlinx.coroutines.MainScope
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** «Ensayar el setlist» (screens 200-206): the way in, the sheet and the run in the player. Songs and names are invented. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class RehearsalScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private val set: Rehearsal by lazy {
        val contract = BackstageJson.parseToJsonElement(File("../../contract/rehearsal.json").readText()).jsonObject
        BackstageJson.decodeFromJsonElement(RehearsalResponse.serializer(), contract["answer"]!!).rehearsal
    }

    @Composable
    private fun Sheet(load: RehearsalLoad, play: (RehearsalRun) -> Unit = {}, list: (RehearsalList) -> Unit = {}) {
        Column(Modifier.fillMaxWidth().background(BS.sheet).padding(20.dp)) { RehearsalContent(SampleData.next, load, play, list, retry = {}) }
    }

    private fun running(index: Int, missed: Set<Int> = emptySet()) = SampleData.mixState().let { now ->
        val tracks = set.mine!!.tracks.map { it.mix() }
        MixPlayer.fixture(MainScope(), now.copy(track = tracks[index], run = MixPlayer.Run(tracks, index, missed)))
    }

    @Config(qualifiers = "+h1500dp")
    @Test fun theWayInOnAService() {
        var asked: AppService? = null
        shot("200-ensayar-boton") {
            CompositionLocalProvider(LocalRehearse provides { asked = it }) {
                Column(Modifier.fillMaxWidth().background(BS.base).padding(16.dp)) { ServiceFullCard(SampleData.next, SampleData.TODAY) }
            }
        }
        compose.onNode(hasText(RehearsalCopy.TITLE)).performClick()
        assertEquals(SampleData.next, asked)
    }

    @Test fun theSheet() {
        var played: RehearsalRun? = null
        var opened: RehearsalList? = null
        shot("201-ensayar-hoja") { Sheet(RehearsalLoad.Loaded(set), { played = it }, { opened = it }) }
        compose.onNode(hasText("Guitarra eléctrica", substring = true)).performClick()
        assertEquals(set.mine, played)
        compose.onNode(hasText(RehearsalCopy.MUSICA, substring = true)).performClick()
        assertEquals(set.musica, opened)
    }

    @Test fun theSheetLight() = shot("202-ensayar-hoja-claro", dark = false) { Sheet(RehearsalLoad.Loaded(set)) }

    @Test fun nothingToHear() = shot("203-ensayar-sin-nada") {
        Sheet(RehearsalLoad.Loaded(Rehearsal(2, RehearsalRun(emptyList(), listOf("Alba", "Río de gracia")))))
    }

    @Test fun noSignal() = shot("204-ensayar-sin-senal") { Sheet(RehearsalLoad.Failed(AppController.NO_CONNECTION)) }

    @Test fun theRunInThePlayer() {
        shot("205-reproductor-de-corrido") {
            val mixes = remember { running(1, missed = setOf(0)) }
            val state by mixes.state.collectAsState()
            Column(Modifier.fillMaxWidth().background(BS.base).padding(top = 24.dp)) { MixPlayerSheet(state, mixes) }
        }
        compose.onNode(hasContentDescription("Siguiente canción")).assertIsEnabled()
    }

    @Test fun theBarSaysWhichSong() = shot("206-barra-de-corrido") {
        val mixes = remember { running(1) }
        val state by mixes.state.collectAsState()
        Column(Modifier.fillMaxWidth().background(BS.base).padding(12.dp)) { MiniPlayerBar(state, mixes) {} }
    }
}
