package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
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
import kotlinx.coroutines.delay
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

    private var front by mutableStateOf<SongSeed?>(null)
    private var change: (SongSeed) -> Unit = {}
    private var travel = 0f

    /** Where the pages were when the finger took them: not at rest when it caught them on their way. */
    private var caught = 0f
    private var job: Job? = null
    private var landing = false

    /** A finger has the page. An arrow takes it away: that finger moves nothing more. */
    var held = false
        private set

    private val span: Float get() = width + SongTurns.GAP * density
    private val still: Boolean get() = !ValueAnimator.areAnimatorsEnabled()

    /** What [SongSet] draws now, and how the rest of the app hears of another song. */
    fun shows(song: SongSeed, change: (SongSeed) -> Unit) {
        // Another song from outside (a notice, another tab): what was passing belongs to the one before.
        if (front != null && front != song) rest()
        front = song
        this.change = change
    }

    /** Where a page stands: 0 for the one in front, while nothing moves; the others wait at its sides. */
    fun x(song: SongSeed): Float {
        val at = front ?: return offset
        if (song == at) return offset
        return (if (song == at.neighbour(1)) span else -span) + offset
    }

    // The finger. Whatever slides sideways inside the page, and a mix's timeline, took it before it got here; the screen's
    // edges are the phone's own way back.

    /** What was still sliding is the finger's from where it is seen. */
    fun begin() = Snapshot.withMutableSnapshot {
        caught = take()
        offset = caught
        held = true
        travel = 0f
    }

    fun drag(by: Float) {
        if (!held) return
        travel += by
        if (still) return
        val total = caught + travel
        val side = SongTurns.side(total)
        val song = front?.neighbour(side)
        if (song == null) {
            coming = null
            offset = SongTurns.resisted(total / density) * density
        } else {
            if (coming?.song != song) coming = Coming(song, side)
            offset = total
        }
    }

    fun release(velocity: Float) {
        if (!held) return
        held = false
        if (still) {
            if (SongTurns.isClear(travel / density)) front?.neighbour(SongTurns.side(travel))?.let(::swap) else rest()
            return
        }
        val side = SongTurns.turns(travel / density, (caught + travel) / density, velocity / density, width / density)
        val song = if (side == 0) null else front?.neighbour(side)
        if (song == null) return goBack(velocity)
        coming = Coming(song, side)
        land(velocity)
    }

    /** The bar's arrows and «Sigue»: the same slide. */
    fun go(side: Int) {
        val seen = take()
        val song = front?.neighbour(side)
        offset = seen
        if (song == null) return goBack(0f)
        if (still) return swap(song)
        coming = Coming(song, side)
        land(0f)
    }

    private fun goBack(velocity: Float) {
        slide(0f, velocity, Motion.BASE) { rest() }
    }

    private fun land(velocity: Float) {
        val side = coming?.side ?: return
        landing = true
        slide(-side * span, velocity, Motion.SLOW) { finish() }
    }

    /** With no bounce, and at the finger's pace: a page thrown fast arrives fast. */
    private fun slide(to: Float, velocity: Float, millis: Int, there: () -> Unit) {
        val pace = (2 * Math.PI / (millis / 1_000.0)).toFloat()
        val left = to - offset
        // Faster than this it would run past its place, and the other way it would first go back.
        val start = if (left == 0f) 0f else (velocity / left).coerceIn(0f, pace * 0.95f) * left
        job = scope.launch {
            animate(offset, to, start, spring(stiffness = pace * pace, visibilityThreshold = 0.5f)) { value, _ -> offset = value }
            // Not from inside this same job, which [rest] cancels.
            job = null
            there()
        }
    }

    /** Whoever was on the way in is the song on screen from here on. Answers where the pages are seen, from its place. */
    private fun take(): Float {
        val on = coming
        val seen = offset
        if (!landing || on == null) {
            rest()
            return seen
        }
        swap(on.song)
        return seen + on.side * span
    }

    /** Whatever was on its way is there now. */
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
        caught = 0f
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

/** False on a song that waits beside the one on screen: it is drawn, and nothing of it runs. */
internal val LocalSongInFront = compositionLocalOf { true }

/** How long the page on screen has been still before the ones beside it are built. */
private const val QUIET = 250L

/**
 * A song's page and the ones beside it in its set, built while nothing moves: a long song takes the phone a moment, and the
 * finger must not be the one who waits. A song with no set is its page and nothing else. [showing]: false on a page that is
 * on its way out, whose songs no longer pass. [page] draws one song; its `next` is «Sigue».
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
        val around = listOfNotNull(song.neighbour(1), song.neighbour(-1)).takeIf { passes && showing }.orEmpty()
        var built by remember { mutableStateOf(emptyList<SongSeed>()) }
        LaunchedEffect(song, around) {
            // Another song took its place: the page it came from is one of these already.
            for (one in around) {
                if (one in built) continue
                do delay(QUIET) while (turn.held)
                built = built.filter { it == song || it in around } + one
            }
            built = built.filter { it == song || it in around } + listOf(song).filter { it !in built }
        }
        val coming = turn.coming?.song?.takeIf { showing }
        // By the song: the page that came in beside the other is the same one, words and all, once it is alone.
        for (one in (listOfNotNull(song, coming) + built.filter { it in around }).distinct()) {
            key(one.slug, one.serviceKey, one.setIndex) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .graphicsLayer { translationX = if (showing) turn.x(one) else 0f }
                        // What is on its way in is not there yet for TalkBack.
                        .then(if (one == song) Modifier else Modifier.clearAndSetSemantics {}),
                ) {
                    CompositionLocalProvider(LocalSongInFront provides (one == song)) {
                        page(one, if (passes) ({ turn.go(1) }) else null)
                    }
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
