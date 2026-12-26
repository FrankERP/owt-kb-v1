package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The one press of the app, in place of the system's ripple ([BackstageTheme] hands it to every `clickable`): what is
 * touched sinks a little, in [Motion.FAST] and back in [Motion.BASE], and never fades. A button by 3 %, a card or a wide
 * row by half of that (a [BrandButton] across the screen too), which moves its edges about the same. With the phone's animations off it dims a little instead.
 * Keyboard and switch users keep a ring on what has the focus, and a mouse its wash.
 *
 * It moves only what is written after `clickable`, so that goes BEFORE `clip`, `background` and `border` (`GrammarTest`).
 */
object PressIndication : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = PressNode(interactionSource)
    override fun equals(other: Any?) = other === this
    override fun hashCode() = System.identityHashCode(this)
}

private class PressNode(private val interactions: InteractionSource) :
    Modifier.Node(),
    DrawModifierNode,
    CompositionLocalConsumerModifierNode {
    /** 0 at rest, 1 all the way in. */
    private val sunk = Animatable(0f)
    private var focused by mutableStateOf(false)
    private var hovered by mutableStateOf(false)
    private var still = false
    private var going: Job? = null

    override fun onAttach() {
        coroutineScope.launch {
            interactions.interactions.collect { interaction ->
                when (interaction) {
                    is PressInteraction.Press -> sink()
                    is PressInteraction.Release -> rise(finish = true)
                    is PressInteraction.Cancel -> rise(finish = false)
                    is FocusInteraction.Focus -> focused = true
                    is FocusInteraction.Unfocus -> focused = false
                    is HoverInteraction.Enter -> hovered = true
                    is HoverInteraction.Exit -> hovered = false
                }
            }
        }
    }

    private fun sink() {
        still = !ValueAnimator.areAnimatorsEnabled()
        going?.cancel()
        going = coroutineScope.launch { sunk.animateTo(1f, Motion.enter(Motion.FAST)) }
    }

    /** [finish]: a quick tap still goes all the way in before it comes back; a scroll that took the finger away does not. */
    private fun rise(finish: Boolean) {
        val sinking = going
        going = coroutineScope.launch {
            if (finish) {
                sinking?.join()
                if (still) delay(Motion.FAST.toLong())
            }
            sunk.animateTo(0f, Motion.enter())
        }
    }

    override fun ContentDrawScope.draw() {
        val amount = sunk.value
        when {
            amount == 0f -> drawContent()
            still -> drawIntoCanvas { canvas ->
                canvas.saveLayer(Rect(Offset.Zero, size), Paint().apply { alpha = 1f - DIM * amount })
                drawContent()
                canvas.restore()
            }
            else -> scale(1f - (if (size.width > WIDE.toPx()) CARD else BUTTON) * amount) { this@draw.drawContent() }
        }
        if (!focused && !hovered) return
        val colors = currentValueOf(LocalBackstageColors)
        val line = 2.dp.toPx()
        // A round button of one icon has a round ring; a row or a card, the panel's corner.
        val round = size.maxDimension <= ROUND.toPx() && abs(size.width - size.height) <= 4.dp.toPx()
        val corner = CornerRadius(if (round) size.minDimension / 2 else minOf(PanelRadius.toPx(), size.height / 2))
        if (hovered) drawRoundRect(colors.ink.copy(alpha = 0.05f), cornerRadius = corner)
        if (focused) {
            drawRoundRect(colors.accent, Offset(line / 2, line / 2), Size(size.width - line, size.height - line), corner, Stroke(line))
        }
    }

    private companion object {
        const val BUTTON = 0.03f
        const val CARD = 0.015f
        const val DIM = 0.2f

        /** Wider than this is a row or a card: no small button of the app gets there. */
        val WIDE = 240.dp

        /** As tall as wide and no bigger than this is a round button: a cover or a card is larger. */
        val ROUND = 72.dp
    }
}
