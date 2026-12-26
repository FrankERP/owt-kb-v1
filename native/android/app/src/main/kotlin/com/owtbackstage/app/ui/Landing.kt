package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.ServicePart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

// Arriving at a service from a push or an aviso (package «Los momentos», J): its page scrolls to the part it is about
// and outlines it once, in the accent. With the phone's animations off it jumps there and the outline shows still for a
// moment. Opened any other way, the page starts at its top and nothing is outlined.

/** One arrival at a service, spent by the page that shows it: scrolling back over the part does not outline it again. */
@Stable
class ServiceLanding(val roleId: String, val part: ServicePart) {
    internal var spent = false
    internal var content: LayoutCoordinates? = null
    internal var target by mutableStateOf<LayoutCoordinates?>(null)
    internal val glow = Animatable(0f)
}

/** The arrival the page on screen is answering; null for any other way in. */
internal val LocalServiceLanding = compositionLocalOf<ServiceLanding?> { null }

/** Marks what [part] is on a service's card. [room]: how far outside its edges the outline is drawn. */
@Composable
internal fun Modifier.landing(part: ServicePart, radius: Dp, room: Dp = 0.dp): Modifier {
    val landing = LocalServiceLanding.current?.takeIf { it.part == part } ?: return this
    val accent = BS.accent
    return this
        .onGloballyPositioned { landing.target = it }
        .drawWithContent {
            drawContent()
            val alpha = landing.glow.value
            if (alpha > 0f) {
                val line = 2.dp.toPx()
                val out = room.toPx() - line / 2
                drawRoundRect(
                    accent.copy(alpha = alpha),
                    topLeft = Offset(-out, -out),
                    size = Size(size.width + 2 * out, size.height + 2 * out),
                    cornerRadius = CornerRadius(radius.toPx()),
                    style = Stroke(line),
                )
            }
        }
}

/** The page's half: waits for the part to be laid out, takes [scroll] to it and outlines it. */
@Composable
internal fun LandOn(landing: ServiceLanding?, scroll: ScrollState) {
    val above = with(LocalDensity.current) { 20.dp.roundToPx() }
    LaunchedEffect(landing) {
        if (landing == null || landing.spent) return@LaunchedEffect
        landing.spent = true
        // The head is the page's top, wherever a page that was already open had been scrolled to.
        if (landing.part == ServicePart.Head) scroll.animateScrollTo(0)
        // The page slides in first; a part this service does not have (no messages any more) leaves it at its top.
        delay(SETTLE_MILLIS)
        val target = withTimeoutOrNull(1_000) { snapshotFlow { landing.target }.filterNotNull().first() } ?: return@LaunchedEffect
        val content = landing.content
        if (content != null && content.isAttached && target.isAttached) {
            val top = content.localPositionOf(target, Offset.Zero).y.toInt()
            if (landing.part != ServicePart.Head) scroll.animateScrollTo((top - above).coerceAtLeast(0))
        }
        try {
            if (ValueAnimator.areAnimatorsEnabled()) {
                landing.glow.animateTo(1f, tween(PULSE_IN_MILLIS))
                landing.glow.animateTo(0f, tween(PULSE_OUT_MILLIS))
            } else {
                landing.glow.snapTo(1f)
                delay(STILL_MILLIS)
            }
        } finally {
            // Also when the page closes halfway: the same arrival may be shown again, and its outline must not be on.
            withContext(NonCancellable) { landing.glow.snapTo(0f) }
        }
    }
}

private const val SETTLE_MILLIS = 350L
private const val PULSE_IN_MILLIS = 200
private const val PULSE_OUT_MILLIS = 400
private const val STILL_MILLIS = 1_200L
