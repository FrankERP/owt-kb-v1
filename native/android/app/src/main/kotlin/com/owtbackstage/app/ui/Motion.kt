package com.owtbackstage.app.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.TweenSpec
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally

/**
 * The web's motion tokens (docs/MOTION.md, `app/brand.css`): the same times and the same curve on the three apps. No screen
 * writes its own duration (`GrammarTest`). With the phone's animations off the system makes all of them immediate.
 */
object Motion {
    /** Colour, a press going in, anything that leaves. */
    const val FAST = 120
    /** A press coming back, switches, menus, small reveals. */
    const val BASE = 200
    /** Sheets, panels, a section that opens, a page that slides in. */
    const val SLOW = 320
    /** A page arriving at once, on the web. */
    const val REVEAL = 480
    /** One crossing of the loading light. */
    const val SHIMMER = 1_600

    /** «Mantén para borrar»: how long the finger stays. */
    const val HOLD = 1_000
    /** The light over «Aprobada», once. */
    const val SHINE = 600
    /** What a notice was about, outlined once: in with [BASE], out with this. */
    const val PULSE_OUT = 400
    /** A solved month filling its seats, every row included. */
    const val FILL = 560

    /** What enters. */
    val Out = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    /** What leaves. */
    val In = CubicBezierEasing(0.4f, 0f, 1f, 1f)
    /** What crosses. */
    val InOut = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)

    /** How much of a page's way back is the finger's: the page only fades in the rest, once it is let go. */
    const val PULL = FAST / BASE.toFloat()

    fun <T> enter(millis: Int = BASE): TweenSpec<T> = tween(millis, easing = Out)
    fun <T> leave(): TweenSpec<T> = tween(FAST, easing = In)

    /** Something that is simply there, or not. */
    val Appear: EnterTransition = fadeIn(enter())
    val Vanish: ExitTransition = fadeOut(leave())
    /** The same, coming up [by] pixels into its place (a toast, Atril). */
    fun rise(by: Int): EnterTransition = Appear + slideInVertically(enter()) { by }
    /**
     * The page the finger pulls away going back: it shrinks and leans to where the finger goes, over the page it uncovers.
     * It moves with [enter], so the first bit of a pull already shows, and fades after [PULL].
     */
    fun pulledAway(toRight: Boolean): ExitTransition =
        scaleOut(enter(), targetScale = 0.9f) + slideOutHorizontally(enter()) { (if (toRight) it else -it) / 12 } +
            fadeOut(tween(BASE - FAST, delayMillis = FAST, easing = In))
    /** Something that makes room for itself under a header. */
    val Unfold: EnterTransition = expandVertically(enter(SLOW)) + Appear
    val Fold: ExitTransition = shrinkVertically(enter()) + Vanish
}
