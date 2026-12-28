package com.owtbackstage.app

import androidx.compose.runtime.Composable

/** The hidden voice test is not in this build (docs/VOICE_PROBE.md): no screen and no microphone. `src/probe` has the real one. */
object VoiceProbeDoor {
    @Suppress("UNUSED_PARAMETER")
    @Composable
    fun Entry(onClick: () -> Unit) = Unit

    @Composable
    fun Page() = Unit
}
