package com.owtbackstage.app

import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.core.NextUp
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The home screen's widget, drawn from the same RemoteViews the launcher gets. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class NextServiceWidgetTest {
    @get:Rule val compose = createComposeRule()

    private val service = NextUp.Service("sun-1", "2026-12-13", "Domingo", "Mañana · 11:00", "BGV", note = null)

    private fun drawn(next: NextUp): View {
        val app = RuntimeEnvironment.getApplication()
        return NextServiceWidget.views(app, next).apply(app, FrameLayout(app))
    }

    private fun View.says(id: Int): String? = findViewById<TextView>(id).takeIf { it.visibility == View.VISIBLE }?.text?.toString()

    @Test fun aServiceShowsItsDayItsTimeAndTheSeat() {
        val view = drawn(service)
        assertEquals(listOf("Dom", "13", "dic"), listOf(R.id.next_weekday, R.id.next_day, R.id.next_month).map { view.says(it) })
        assertEquals(listOf("Domingo", "Mañana · 11:00", "BGV", null), listOf(R.id.next_title, R.id.next_time, R.id.next_seat, R.id.next_note).map { view.says(it) })
        assertEquals(View.GONE, view.findViewById<View>(R.id.next_words).visibility)
        assertEquals(service.spoken, view.contentDescription)
    }

    @Test fun withNoServiceThereIsOneSentence() {
        val view = drawn(NextUp.Words(NextUp.SIGNED_OUT))
        assertEquals(NextUp.SIGNED_OUT, view.says(R.id.next_words))
        assertEquals(View.GONE, view.findViewById<View>(R.id.next_service).visibility)
    }

    private fun shot(name: String, next: NextUp) {
        compose.setContent {
            Box(Modifier.padding(16.dp).size(230.dp, 110.dp)) {
                AndroidView({ context -> NextServiceWidget.views(context, next).apply(context, FrameLayout(context)) }, Modifier.size(230.dp, 110.dp))
            }
        }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    @Test fun light() = shot("153-widget-claro", service)

    @Config(qualifiers = "+night")
    @Test fun dark() = shot("154-widget", service.copy(note = "Actualizado hace 8 días"))
}
