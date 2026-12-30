package com.owtbackstage.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import com.owtbackstage.app.ui.SongSet
import com.owtbackstage.app.ui.SongTurn
import com.owtbackstage.app.ui.rememberSongTurn
import com.owtbackstage.app.ui.slidesSideways
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.SongSeed
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The finger over a set's songs (ADR-0113), on a page with what a song's has: a scroll, a button and a row that slides. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w390dp-h800dp-mdpi")
class SongSetTest {
    @get:Rule val compose = createComposeRule()

    private val set = listOf("Uno", "Dos", "Tres").map { AppSong(slug = it.lowercase(), title = it, key = "G") }
    private var song by mutableStateOf(SongSeed.of(set[1], set, 1)!!)
    private var pressed = 0
    private lateinit var turn: SongTurn

    @Composable
    private fun Page(song: SongSeed, next: (() -> Unit)?) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Text("Canción ${song.title}")
            Box(Modifier.testTag("boton ${song.slug}").fillMaxWidth().height(80.dp).clickable { pressed += 1 })
            Box(Modifier.testTag("fila ${song.slug}").fillMaxWidth().slidesSideways()) { Spacer(Modifier.width(900.dp).height(60.dp)) }
            Box(Modifier.testTag("cabe ${song.slug}").fillMaxWidth().slidesSideways()) { Spacer(Modifier.width(100.dp).height(60.dp)) }
            if (next != null) Text("Sigue", Modifier.clickable(onClick = next))
            Spacer(Modifier.height(1600.dp))
        }
    }

    private fun open() = compose.setContent {
        turn = rememberSongTurn()
        Box(Modifier.testTag("set").fillMaxSize()) { SongSet(song, turn, showing = true, change = { song = it }) { one, next -> Page(one, next) } }
    }

    private fun standsOn(title: String) {
        compose.waitForIdle()
        assertEquals(title, song.title)
        assertEquals(0f, turn.offset, 0f)
        assertEquals(null, turn.coming)
        compose.onNodeWithText("Canción $title").assertIsDisplayed()
    }

    @Test fun aSwipeGoesBothWaysAndStopsAtTheEnds() {
        open()
        compose.onNodeWithTag("set").performTouchInput { swipeLeft() }
        standsOn("Tres")
        compose.onNodeWithTag("set").performTouchInput { swipeLeft() }
        standsOn("Tres")
        compose.onNodeWithTag("set").performTouchInput { swipeRight() }
        standsOn("Dos")
        compose.onNodeWithTag("set").performTouchInput { swipeRight() }
        standsOn("Uno")
    }

    @Test fun aShortSlowDragChangesNothing() {
        open()
        compose.onNodeWithTag("set").performTouchInput { swipe(Offset(300f, 600f), Offset(220f, 600f), durationMillis = 1_000) }
        standsOn("Dos")
    }

    @Test fun thePageScrollsDownAsBefore() {
        open()
        compose.onNodeWithTag("set").performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertEquals("Dos", song.title)
    }

    @Test fun aSwipeOverAButtonDoesNotPressIt() {
        open()
        compose.onNodeWithTag("boton dos").performTouchInput { swipeLeft() }
        standsOn("Tres")
        assertEquals(0, pressed)
    }

    /** What still has somewhere to slide keeps the finger; what fits leaves it to the page. */
    @Test fun aRowThatSlidesKeepsTheFinger() {
        open()
        compose.onNodeWithTag("fila dos").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertEquals("Dos", song.title)
        compose.onNodeWithTag("cabe dos").performTouchInput { swipeLeft() }
        standsOn("Tres")
    }

    @Test fun sigueAndTheArrowsTakeTheSameStep() {
        open()
        compose.onNodeWithText("Sigue").performClick()
        standsOn("Tres")
        compose.runOnIdle { turn.go(-1) }
        standsOn("Dos")
        // In a hurry: two taps are two songs, whatever was still on its way.
        compose.runOnIdle { turn.go(-1); turn.go(1); turn.go(1) }
        standsOn("Tres")
    }

    @Test fun aSongWithNoSetDoesNotMove() {
        song = SongSeed("uno", "Uno")
        open()
        compose.onNodeWithTag("set").performTouchInput { swipeLeft() }
        standsOn("Uno")
    }
}
