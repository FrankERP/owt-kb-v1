package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.TweenSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.Moves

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
    /** The light around the next service's card and the next meeting's, once ([litOnce]): the web's `brand-lit-pass`. */
    const val LIT = 900
    /** How long after a card the next one comes in ([arrives]): the web's `[data-reveal]`. */
    const val STEP = 40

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

    /** How fast a page that was thrown may start: any more and it would run past its place. */
    fun pace(millis: Int): Float = (2 * Math.PI / (millis / 1_000.0)).toFloat()

    /** What a finger let go of goes on at its speed and stops with no bounce, as good as there in [millis]. In pixels. */
    fun thrown(millis: Int): SpringSpec<Float> = spring(stiffness = pace(millis) * pace(millis), visibilityThreshold = 0.5f)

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
    /** Something that makes room for itself under a header: what is inside stays still and is uncovered from the top. */
    val Unfold: EnterTransition = expandVertically(enter(SLOW), expandFrom = Alignment.Top) + Appear
    val Fold: ExitTransition = shrinkVertically(enter(), shrinkTowards = Alignment.Top) + Vanish

    /** The app's one spring that bounces, the web's `SPRINGS.pop` (stiffness 520, damping 30): a count that comes up because something arrived. */
    private val Pop = spring<Float>(dampingRatio = 0.66f, stiffness = 520f)
    val PopIn: EnterTransition = scaleIn(Pop, initialScale = 0.6f) + fadeIn(enter(FAST))
    val PopOut: ExitTransition = scaleOut(leave(), targetScale = 0.8f) + Vanish
}

/** The arrow of something that opens: half a turn while it is [open], in the time of the touch that opened it. */
@Composable
internal fun Modifier.turned(open: Boolean): Modifier {
    val angle = animateFloatAsState(if (open) 180f else 0f, Motion.enter(), label = "turned")
    return graphicsLayer { rotationZ = angle.value }
}

/** One clock for a page's cards, so a card that is added later is simply there. */
@Stable
internal class Arrival(private val clock: Animatable<Float, AnimationVector1D>) {
    /** How much card [index] is in its place: 0 not yet, 1 there. */
    fun at(index: Int): Float = Motion.Out.transform(Moves.arrived(clock.value, index, Motion.STEP, Motion.BASE))
}

/**
 * A page's cards come in one after another the first time it has them ([arrives]). Coming back to it, by Back, from another
 * tab or after a turn, they are where they were: nobody waits for a card they already saw. With the phone's animations off
 * they are there from the first frame.
 */
@Composable
internal fun rememberArrival(): Arrival {
    val whole = Moves.arriving(Motion.STEP, Motion.BASE)
    var came by rememberSaveable { mutableStateOf(false) }
    val clock = remember { Animatable(if (came || !ValueAnimator.areAnimatorsEnabled()) whole.toFloat() else 0f) }
    LaunchedEffect(clock) {
        came = true
        if (clock.value < whole) clock.animateTo(whole.toFloat(), tween(whole, easing = LinearEasing))
    }
    return remember(clock) { Arrival(clock) }
}

/** Card [index] of an [arrival]: up 8 dp into its place while it appears. Only drawn, so the page is laid out once. */
internal fun Modifier.arrives(arrival: Arrival, index: Int): Modifier = graphicsLayer {
    val there = arrival.at(index)
    alpha = there
    translationY = (1f - there) * 8.dp.toPx()
}
