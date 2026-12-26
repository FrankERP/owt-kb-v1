package com.owtbackstage.core

import kotlin.math.pow

/** How a row held to be moved leans with the drag (docs/MOTION.md): the web's `reorderTilt`, the same numbers. */
object Reorder {
    /** The most it leans, in degrees. */
    const val TILT = 2f
    /** The speed that leans it all the way, in dp a millisecond. */
    private const val FAST_DRAG = 1.2f

    /** The lean [speed] asks for, down the page being positive. */
    fun tilt(speed: Float): Float = (speed / FAST_DRAG * TILT).coerceIn(-TILT, TILT)

    /**
     * The lean [millis] after [from], having moved [dp] in them: a fifth of the way each 60 Hz frame, so a hand that
     * shakes doesn't shake the row, and the same on a 120 Hz screen.
     */
    fun lean(from: Float, dp: Float, millis: Long): Float {
        if (millis <= 0) return from
        return from + (tilt(dp / millis) - from) * (1 - 0.8f.pow(millis / (1000 / 60f)))
    }
}
