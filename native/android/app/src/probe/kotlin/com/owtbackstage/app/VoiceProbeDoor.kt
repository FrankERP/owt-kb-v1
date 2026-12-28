package com.owtbackstage.app

import androidx.compose.runtime.Composable
import com.owtbackstage.app.ui.AdminTintRow
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.LineIcons
import com.owtbackstage.core.ProbeCopy

/** The way into the hidden voice test (docs/VOICE_PROBE.md). A normal build compiles `src/noprobe`'s empty one instead. */
object VoiceProbeDoor {
    @Composable
    fun Entry(onClick: () -> Unit) = AdminTintRow(icon = LineIcons.waveform, tint = BS.accent, title = ProbeCopy.ENTRY, subtitle = ProbeCopy.ENTRY_SUBTITLE, onClick = onClick)

    @Composable
    fun Page() = ProbeScreen()
}
