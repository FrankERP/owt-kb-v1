package com.owtbackstage.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback

/**
 * What the phone may say to the finger, and the only four things it says (the same on the iPhone). Nothing for
 * navigating, scrolling or reading again. It goes through the view, so the system's own touch feedback setting rules.
 */
enum class Haptic(internal val type: HapticFeedbackType) {
    /** One value picked among several: a segment, a key, a filter, a row passing over another. */
    Pick(HapticFeedbackType.TextHandleMove),
    /** Something switched on or off, or lifted. */
    Toggle(HapticFeedbackType.VirtualKey),
    /** It is done, and the server said so. Never on the press. */
    Done(HapticFeedbackType.Confirm),
    /** It was refused, it failed, or what comes next deletes. */
    Warn(HapticFeedbackType.Reject),
}

@Composable
fun rememberHaptics(): (Haptic) -> Unit {
    val system = LocalHapticFeedback.current
    return remember(system) { { kind -> system.performHapticFeedback(kind.type) } }
}

/** [kind] each time [count] goes up (a decision that landed, an edit sent back). */
@Composable
fun HapticOn(count: Int, kind: Haptic) {
    val say = rememberHaptics()
    var seen by remember { mutableIntStateOf(count) }
    LaunchedEffect(count) {
        if (count > seen) say(kind)
        seen = count
    }
}

/** [act] for the control that asks for it, with its answer to the finger first: `onClick = felt(Haptic.Pick, onClick)`. */
@Composable
fun felt(kind: Haptic, act: () -> Unit): () -> Unit {
    val say = rememberHaptics()
    return {
        say(kind)
        act()
    }
}
