package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.owtbackstage.app.Metronome
import com.owtbackstage.app.MetronomeSound
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.Mixes
import com.owtbackstage.core.Practice

// Practising alone on a song's page: the metronome on its tempo, the words that move by themselves, and a mix slowed
// down or repeated by parts. The numbers are in `core/Practice.kt` and the parts' rules in `core/MixPlayer.kt`.

// The metronome

/** «72 BPM», and a tap away its click, with the pill lighting on every beat. It stops with the page and in the background. */
@Composable
internal fun TempoPill(bpm: Int, timeSig: String?) {
    var mine by remember(bpm, timeSig) { mutableStateOf<MetronomeSound?>(null) }
    val sound = mine?.takeIf { it === Metronome.sounding }
    DisposableEffect(bpm, timeSig, LocalSongInFront.current) { onDispose { mine?.let(Metronome::stop) } }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { mine?.let(Metronome::stop) }

    // 1 on the beat, fading until the next. Read off the sound itself, so the light never leaves the click.
    val light = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(sound) {
        light.floatValue = 0f
        // With the phone's animations off the pill is only tinted; the click is sound, not motion.
        if (sound == null || !ValueAnimator.areAnimatorsEnabled()) return@LaunchedEffect
        while (true) withFrameNanos { light.floatValue = 1f - (sound.beats() % 1.0).toFloat() }
    }
    val on = sound != null
    // Lime is the tempo's own colour, here as on a setlist's row: the pill is not cyan, though a touch starts its click.
    val accent = BS.tempo
    val ink = accent
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button) { if (sound != null) Metronome.stop(sound) else mine = Metronome.start(bpm, timeSig) }
            .semantics { contentDescription = if (on) "Detener el clic, $bpm BPM" else "Marcar el tempo con clic, $bpm BPM" },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .clip(CircleShape)
                // Sounding: a soft lime fill that stays, a heavier edge and the light on each beat, so it is not the edge alone.
                .drawBehind { drawRect(accent.copy(alpha = (if (on) 0.20f else 0f) + 0.30f * light.floatValue)) }
                .border(if (on) 2.dp else 1.dp, accent.copy(alpha = if (on) 0.90f else 0.40f), CircleShape)
                .padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            LineIcon(LineIcons.metronome, 12.dp, ink)
            Text("$bpm BPM", style = bsLabel(13), color = ink)
        }
    }
}

// Autoscroll

/** The page moving by itself at the song's tempo, for hands that are on an instrument. One per song page. */
@Stable
internal class Autoscroll(val scroll: ScrollState) {
    var on by mutableStateOf(false)
        private set
    var paused by mutableStateOf(false)
    var rate by mutableFloatStateOf(1f)

    /** The words' height in pixels and the lines painted in it: with the tempo, the speed. */
    var height by mutableIntStateOf(0)
        private set
    var lines by mutableIntStateOf(0)

    /** A finger rests on the page: it waits, whether the finger moves or not. */
    var touched = false

    /** The scrolled page and the words in it, to know when the last line is on screen. */
    var page: LayoutCoordinates? = null
    private var words: LayoutCoordinates? = null

    fun place(coordinates: LayoutCoordinates) {
        words = coordinates
        height = coordinates.size.height
    }

    fun start() {
        paused = false
        on = true
    }

    fun stop() {
        on = false
    }

    /** The words stand in two columns ([SongColumns]): scrolling down one would leave the other behind. */
    var inTwoColumns by mutableStateOf(false)
        private set

    /** Told by the words as they are drawn: in two columns it stops and is not offered, as on the iPad. */
    fun drawn(inTwoColumns: Boolean) {
        this.inTwoColumns = inTwoColumns
        if (inTwoColumns) stop()
    }

    /** Whether the words need it: a song that fits on the screen has nothing to move. */
    fun fits(foot: Float): Boolean = lines == 0 || height <= scroll.viewportSize - foot

    /** The last line stands above [foot], or the page has no more to give. */
    fun finished(foot: Float): Boolean {
        if (scroll.value >= scroll.maxValue) return true
        val page = page?.takeIf { it.isAttached } ?: return false
        val words = words?.takeIf { it.isAttached } ?: return false
        val end = page.localPositionOf(words, Offset.Zero).y + words.size.height
        return end - scroll.value <= scroll.viewportSize - foot
    }
}

/** What the bar covers at the foot of the page. */
private val BAR_FOOT = 76.dp

/** The page's own scroll, watched by [auto]: goes before `verticalScroll`. */
internal fun Modifier.watchedBy(auto: Autoscroll): Modifier = pointerInput(auto) {
    awaitPointerEventScope {
        while (true) auto.touched = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }
    }
}

/** «Autoscroll», a row of «Aa»'s panel: it says what it is, and its pill what it does. Not there when nothing has to move. */
@Composable
internal fun AutoscrollRow(auto: Autoscroll) {
    val foot = with(LocalDensity.current) { BAR_FOOT.toPx() }
    if (auto.inTwoColumns || (!auto.on && auto.fits(foot))) return
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Autoscroll", style = bsBody(15, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
        if (auto.on) SongPill("Detener", auto::stop, active = true, label = "Detener el autoscroll")
        else SongPill("Empezar", auto::start, label = "Empezar el autoscroll")
    }
}

/** While the words move: slower, pause, faster and stop, always at hand, since the row that started them scrolls away. */
@Composable
internal fun AutoscrollBar(auto: Autoscroll, bpm: Int?, modifier: Modifier = Modifier) {
    if (!auto.on) return
    val density = LocalDensity.current
    LaunchedEffect(auto, bpm) {
        val foot = with(density) { BAR_FOOT.toPx() }
        var last = 0L
        while (true) withFrameNanos { now ->
            // A phone that stalled moves the page by one slow step, never by a leap.
            val passed = if (last == 0L) 0L else (now - last).coerceAtMost(MAX_FRAME_NANOS)
            last = now
            // The finger first: under it, and until its own scroll has settled, the page is the person's.
            if (auto.paused || auto.touched || auto.scroll.isScrollInProgress) return@withFrameNanos
            val speed = Practice.autoscrollSpeed(auto.height / density.density, auto.lines, bpm) * auto.rate
            auto.scroll.dispatchRawDelta(speed * density.density * passed / 1_000_000_000f)
            if (auto.finished(foot)) auto.stop()
        }
    }
    val slower = Practice.stepAutoscroll(auto.rate, -1)
    val faster = Practice.stepAutoscroll(auto.rate, 1)
    Row(
        Modifier
            .footBar()
            .then(modifier)
            .shadow(12.dp, CircleShape)
            .clip(CircleShape)
            .background(BS.raised)
            .border(1.dp, BS.accent.copy(alpha = 0.30f), CircleShape)
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BarButton("Más lento", enabled = slower != null, onClick = { slower?.let { auto.rate = it } }) { LineIcon(LineIcons.minus, 16.dp, BS.ink) }
        BarButton(if (auto.paused) "Seguir" else "Pausar", onClick = { auto.paused = !auto.paused }) {
            if (auto.paused) PlayMark(16.dp, BS.ink) else PauseMark(16.dp, BS.ink)
        }
        BarButton("Más rápido", enabled = faster != null, onClick = { faster?.let { auto.rate = it } }) { LineIcon(LineIcons.plus, 16.dp, BS.ink) }
        val rate = Practice.rateLabel(auto.rate)
        Text(
            rate,
            style = bsBody(14),
            color = BS.inkMuted,
            textAlign = TextAlign.Center,
            maxLines = 1,
            modifier = Modifier.widthIn(min = 48.dp).announced().semantics { contentDescription = "Velocidad $rate" },
        )
        BarButton("Detener autoscroll", onClick = auto::stop) { LineIcon(LineIcons.close, 16.dp, BS.ink) }
    }
}

/** The longest a single frame may count for. */
private const val MAX_FRAME_NANOS = 50_000_000L

@Composable
private fun BarButton(label: String, enabled: Boolean = true, onClick: () -> Unit, mark: @Composable () -> Unit) {
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { mark() }
}

// The loaded mix

/**
 * How a part is learned: slower, and again. Under the mix that is loaded, and only there. [enabled] false: a mix that
 * failed, whose pills stay in their place, dimmed by what holds them, and take no touch (the player sheet, as on the iPhone).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MixPractice(now: MixPlayer.State, player: MixPlayer, enabled: Boolean = true) {
    val start = now.loop?.start
    val end = now.loop?.end
    val mark = felt(Haptic.Toggle) { if (enabled) player.markLoop() }
    val clear = felt(Haptic.Toggle) { if (enabled) player.clearLoop() }
    val rate = Practice.rateLabel(now.rate)
    val off = if (enabled) Modifier else Modifier
        .pointerInput(Unit) {
            // Nothing under it hears the finger: no ripple, no tap.
            awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } }
        }
        .clearAndSetSemantics {
            contentDescription = "Velocidad $rate"
            disabled()
        }
    FlowRow(off, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SongPill(rate, felt(Haptic.Pick) { if (enabled) player.nextRate() }, active = now.rate != 1f, label = "Velocidad $rate. Cambiar")
        when {
            start == null -> SongPill("Repetir una parte", mark, icon = LineIcons.repeat)
            // Two taps on the music itself: the part is found by ear, with nothing to drag.
            end == null -> {
                SongPill("Inicio ${Mixes.clock(start)} · marca el final", mark, icon = LineIcons.repeat, active = true)
                SongPill("Cancelar", clear, label = "Cancelar la repetición")
            }
            else -> {
                val part = "Repite ${Mixes.clock(start)} a ${Mixes.clock(end)}"
                SongPill(part, clear, active = true, label = "$part. Quitar", end = LineIcons.close)
            }
        }
    }
}
