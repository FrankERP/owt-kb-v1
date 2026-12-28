package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageApp
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.MainTab
import com.owtbackstage.app.ui.ServicePage
import com.owtbackstage.core.AppState
import com.owtbackstage.core.NoticeUnread
import com.owtbackstage.core.NoticesStore
import com.owtbackstage.core.Phase
import com.owtbackstage.core.ServicesState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The transitions, frame by frame, over the invented data. Only on the throwaway branch: never merged. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xhdpi")
class MotionFramesTest {
    @get:Rule val compose = createComposeRule()

    private var frame = 0

    private fun film(name: String, frames: Int, each: (Int) -> Unit = {}) {
        repeat(frames) { i ->
            each(i)
            compose.mainClock.advanceTimeBy(16)
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/film-$name/%04d.png".format(frame++))
        }
    }

    private fun state(prefix: String) = AppState(
        phase = Phase.SignedIn(SampleData.me),
        services = ServicesState.Loaded(SampleData.TODAY, SampleData.services.map { it.copy(id = "$prefix-${it.id}") }),
    )

    @Test fun arriving() {
        val actions = FakeActions()
        compose.mainClock.autoAdvance = false
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(state("film"), SampleData.NOW, actions) } }
        film("1-llegar", 100)
    }

    @Test fun scrolling() {
        val actions = FakeActions()
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(state("scroll"), SampleData.NOW, actions) } }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        compose.onRoot().performTouchInput { down(center) }
        film("2-bajar", 60) { compose.onRoot().performTouchInput { moveBy(Offset(0f, -8f)) } }
        film("2-bajar", 40) { compose.onRoot().performTouchInput { moveBy(Offset(0f, 12f)) } }
    }

    @Test fun searching() {
        val actions = FakeActions()
        compose.setContent {
            BackstageTheme(dark = true) {
                BackstageApp(state("buscar").copy(phase = Phase.SignedIn(SampleData.everywhere)), SampleData.NOW, actions, initialTab = MainTab.Library)
            }
        }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        film("3-buscar", 10)
        compose.onNode(hasSetTextAction()).performClick()
        film("3-buscar", 40)
        compose.onNode(hasSetTextAction()).performTextInput("a")
        film("3-buscar", 40)
        compose.onNode(hasSetTextAction()).performTextInput("l")
        film("3-buscar", 50)
    }

    @Test fun counting() {
        val none = FakeActions(notices = NoticesStore.fixture(SampleData.noticesState().copy(unread = NoticeUnread())))
        val some = FakeActions(notices = NoticesStore.fixture(SampleData.noticesState()))
        var actions by mutableStateOf(none)
        compose.setContent { BackstageTheme(dark = true) { BackstageApp(state("campana"), SampleData.NOW, actions) } }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        film("4-campana", 15)
        actions = some
        film("4-campana", 45)
    }

    @Test fun folding() {
        compose.setContent {
            BackstageTheme(dark = true) { Column(Modifier.fillMaxWidth().background(BS.base).fillMaxSize()) { ServicePage(SampleData.later[0], SampleData.TODAY) } }
        }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        film("5-pliegue", 10)
        compose.onAllNodesWithText("Banda", substring = true, useUnmergedTree = true)[0].performClick()
        film("5-pliegue", 45)
    }
}
