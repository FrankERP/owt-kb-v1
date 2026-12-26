package com.owtbackstage.app.ui

import androidx.compose.animation.core.CubicBezierEasing

/** The web's motion tokens (docs/MOTION.md, `app/brand.css`), the same numbers on the three apps. */
object Motion {
    /** Colour, a press going in, anything that leaves. */
    const val FAST = 120
    /** A press coming back, switches, menus, small reveals. */
    const val BASE = 200
    /** Sheets, panels, a section that opens. */
    const val SLOW = 320
    /** A page arriving. */
    const val REVEAL = 480
    /** One crossing of the loading light. */
    const val SHIMMER = 1_600

    /** What enters. */
    val Out = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    /** What leaves. */
    val In = CubicBezierEasing(0.4f, 0f, 1f, 1f)
    /** What crosses. */
    val InOut = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)
}
