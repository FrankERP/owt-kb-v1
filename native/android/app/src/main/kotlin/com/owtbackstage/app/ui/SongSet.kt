package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.animate
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.SetSteps
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.SongTitle
import com.owtbackstage.core.SongTurns
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.neighbour
import com.owtbackstage.core.steps
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

// A set's songs side by side (ADR-0113): the page that follows the finger, its neighbour coming in beside it, and
// «‹ 2 de 5 ›» in the top bar, which stays still while they pass.

/** Which song is on screen, which one is coming in beside it and how far the two have moved. One for the signed-in area. */
@Stable
internal class SongTurn(private val scope: CoroutineScope, private val density: Float) {
    /** The song coming in, and from where: 1 from the right (the next one), -1 from the left. */
    data class Coming(val song: SongSeed, val side: Int)

    var coming by mutableStateOf<Coming?>(null)
        private set

    /** In pixels, as [width]. */
    var offset by mutableFloatStateOf(0f)
        private set
    var width = 0

    private var front: SongSeed? = null
    private var change: (SongSeed) -> Unit = {}
    private var travel = 0f
    private var job: Job? = null
    private var landing = false

    /** A finger has the page. An arrow takes it away: that finger moves nothing more. */
    private var held = false

    private val span: Float get() = width + SongTurns.GAP * density
    private val still: Boolean get() = !ValueAnimator.areAnimatorsEnabled()

    /** What [SongSet] draws now, and how the rest of the app hears of another song. */
    fun shows(song: SongSeed, change: (SongSeed) -> Unit) {
        // Another song from outside (a notice, another tab): what was passing belongs to the one before.
        if (front != null && front != song) rest()
        front = song
        this.change = change
    }

    /** Where a page stands: 0 for the one in front, while nothing moves. */
    fun x(song: SongSeed): Float {
        val beside = coming?.takeIf { it.song == song } ?: return offset
        return beside.side * span + offset
    }

    // The finger. Whatever slides sideways inside the page, and a mix's timeline, took it before it got here; the screen's
    // edges are the phone's own way back.

    fun begin() {
        finish()
        held = true
        travel = 0f
    }

    fun drag(by: Float) {
        if (!held) return
        travel += by
        if (still) return
        val side = SongTurns.side(travel)
        val song = front?.neighbour(side)
        if (song == null) {
            coming = null
            offset = SongTurns.resisted(travel / density) * density
        } else {
            if (coming?.song != song) coming = Coming(song, side)
            offset = travel
        }
    }

    fun release(velocity: Float) {
        if (!held) return
        held = false
        val side = SongTurns.side(travel)
        when {
            still -> if (SongTurns.isClear(travel / density)) front?.neighbour(side)?.let(::swap) else rest()
            coming != null && SongTurns.lands(travel / density, velocity / density, width / density) -> land()
            else -> job = scope.launch {
                animate(offset, 0f, animationSpec = Motion.enter()) { value, _ -> offset = value }
                rest()
            }
        }
    }

    /** The bar's arrows and «Sigue»: the same slide. */
    fun go(side: Int) {
        finish()
        val song = front?.neighbour(side) ?: return
        if (still) return swap(song)
        coming = Coming(song, side)
        land()
    }

    private fun land() {
        val side = coming?.side ?: return
        landing = true
        job = scope.launch {
            animate(offset, -side * span, animationSpec = Motion.enter(Motion.SLOW)) { value, _ -> offset = value }
            // Not from inside this same job, which [rest] cancels.
            job = null
            finish()
        }
    }

    /** Whatever was on its way is there now: two quick swipes are two songs. */
    private fun finish() {
        val song = coming?.song
        if (landing && song != null) swap(song) else rest()
    }

    /** In one step, so no frame shows the new song out of its place. */
    private fun swap(song: SongSeed) = Snapshot.withMutableSnapshot {
        front = song
        rest()
        change(song)
    }

    private fun rest() {
        job?.cancel()
        job = null
        held = false
        landing = false
        coming = null
        offset = 0f
    }
}

@Composable
internal fun rememberSongTurn(): SongTurn {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current.density
    return remember(density) { SongTurn(scope, density) }
}

/**
 * A song's page and, while they pass, the one beside it in its set. A song with no set is its page and nothing else.
 * [showing]: false on a page that is on its way out, whose songs no longer pass. [page] draws one song; its `next` is «Sigue».
 */
@Composable
internal fun SongSet(
    song: SongSeed,
    turn: SongTurn,
    showing: Boolean,
    change: (SongSeed) -> Unit,
    page: @Composable (song: SongSeed, next: (() -> Unit)?) -> Unit,
) {
    val passes = song.steps != null
    SideEffect { if (showing) turn.shows(song, change) }
    val finger = rememberDraggableState { turn.drag(it) }
    Box(
        Modifier
            .fillMaxSize()
            .clipToBounds()
            .onSizeChanged { turn.width = it.width }
            .draggable(
                finger,
                Orientation.Horizontal,
                enabled = passes && showing,
                onDragStarted = { turn.begin() },
                onDragStopped = { velocity -> turn.release(velocity) },
            ),
    ) {
        val beside = turn.coming?.song?.takeIf { showing && it != song }
        // By the song: the page that came in beside the other is the same one, words and all, once it is alone.
        for (one in listOfNotNull(song, beside)) {
            key(one.slug, one.serviceKey, one.setIndex) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .graphicsLayer { translationX = if (showing) turn.x(one) else 0f }
                        // What is on its way in is not there yet for TalkBack.
                        .then(if (one == song) Modifier else Modifier.clearAndSetSemantics {}),
                ) {
                    page(one, if (passes) ({ turn.go(1) }) else null)
                }
            }
        }
    }
}

/**
 * «‹ 2 de 5 ›»: it says that there are songs at the sides, and its arrows are the way for whoever does not swipe. At either
 * end its arrow stays there, dimmed. A change is said by the middle, «Casa de luz, canción 3 de 5», as Atril does.
 */
@Composable
internal fun SetStepper(steps: SetSteps, title: String, go: (Int) -> Unit) {
    // Drawn, and laid out, as tall as the bar's other buttons; touched at 48. The bar keeps its height.
    val tall = Modifier.layout { measurable, constraints ->
        val stepper = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        val shown = 36.dp.roundToPx()
        layout(stepper.width, shown) { stepper.place(0, (shown - stepper.height) / 2) }
    }
    Box(tall, contentAlignment = Alignment.Center) {
        Box(Modifier.matchParentSize().padding(vertical = 6.dp).clip(CircleShape).background(BS.ink.copy(alpha = 0.06f)).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape))
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepArrow(steps, -1, go)
            Text(
                "${steps.index + 1} de ${steps.total}",
                style = bsBody(13, BodyWeight.Semibold),
                color = BS.ink,
                maxLines = 1,
                modifier = Modifier.clearAndSetSemantics {
                    contentDescription = "${SongTitle.main(title)}, canción ${steps.index + 1} de ${steps.total}"
                    liveRegion = LiveRegionMode.Polite
                },
            )
            StepArrow(steps, 1, go)
        }
    }
}

@Composable
private fun StepArrow(steps: SetSteps, side: Int, go: (Int) -> Unit) {
    val song = steps.beside(side)
    val label = if (song == null) {
        if (side > 0) "Es la última canción" else "Es la primera canción"
    } else {
        val key = song.serviceKey?.let { ", tono ${Transpose.spoken(it)}" }.orEmpty()
        (if (side > 0) "Canción siguiente: " else "Canción anterior: ") + SongTitle.main(song.title) + key
    }
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(enabled = song != null, role = Role.Button) { go(side) }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        LineIcon(if (side > 0) LineIcons.chevronRight else LineIcons.chevronLeft, 16.dp, BS.ink, Modifier.alpha(if (song == null) 0.3f else 1f))
    }
}

/**
 * A row that goes on past the edge of a song's page. While it has somewhere to go the finger is its own; when all of it is
 * in view it leaves the finger to the page, whose songs pass with it.
 */
@Composable
internal fun Modifier.slidesSideways(row: ScrollState = rememberScrollState()): Modifier = horizontalScroll(row, enabled = row.maxValue > 0)
