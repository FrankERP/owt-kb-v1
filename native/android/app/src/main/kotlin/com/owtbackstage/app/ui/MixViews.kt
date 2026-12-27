package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.Mixes
import com.owtbackstage.core.RehearsalCopy
import com.owtbackstage.core.ServiceTone
import com.owtbackstage.core.SongDetail
import com.owtbackstage.core.SongMix
import com.owtbackstage.core.Transpose

// The rehearsal mixes on a song's page (the web's `RehearsalPlayer`, the iPhone's MixViews.swift): the whole
// band and each instrument on its own, in the server's order. What the phone adds: the person's own
// instrument first and the rest folded away, a mix that keeps sounding once the page closes, and the bar that
// follows it around the app.

/** The app's one player; null in a drawing test, where the rows draw at rest. */
val LocalMixPlayer = staticCompositionLocalOf<MixPlayer?> { null }

private val idle = MixPlayer.State()

@Composable
private fun MixPlayer?.watch(): MixPlayer.State {
    if (this == null) return idle
    val state by state.collectAsState()
    return state
}

// The section

/** [serviceKey]: the key the service plays it in, when the page was opened from a setlist. */
@Composable
fun MixSection(detail: SongDetail, serviceKey: String? = null) {
    val player = LocalMixPlayer.current
    val now = player.watch()
    /** The key the person picked; null = the service's when a mix sounds in it, else the song's own. */
    var pickedTone by rememberSaveable(detail.song.slug) { mutableStateOf<String?>(null) }
    var showingAll by rememberSaveable(detail.song.slug) { mutableStateOf(false) }

    val songTone = ServiceTone.mixKey(detail.mixes, serviceKey, detail.song.key)
    val tones = Mixes.tones(detail.mixes)
    val selection = Mixes.forKey(detail.mixes, pickedTone ?: songTone)
    val groups = Mixes.groups(selection.mixes)
    val highlighted = Mixes.preselected(selection.mixes, detail.preferredFamily)
    // What shows before «Ver todas»: the whole band and the person's own instrument.
    val featured = groups.filter { it.family == "full" || it.family == detail.preferredFamily }
    val folded = if (featured.isEmpty()) emptyList() else groups.filter { it !in featured }
    val foldedCount = folded.sumOf { it.mixes.size }
    fun track(mix: SongMix) = MixPlayer.Track.of(detail, mix)
    // A mix playing from the folded part opens it: its row must be on screen.
    val playingFolded = folded.any { group -> group.mixes.any { track(it).isSameMix(now.track) } }
    val open = showingAll || playingFolded
    val shown = if (featured.isEmpty() || open) groups else featured

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SongSectionTitle("Ensayo", LineIcons.waveform)
        val tone = selection.tone
        if (tones.size > 1 && tone != null) {
            TonePicker(tones, tone, missing = if (selection.exact) null else (pickedTone ?: songTone)) { pickedTone = it }
        } else if (!selection.exact && tone != null && songTone != null) {
            // One key only, and not the song's: say so, there is nothing to pick.
            Text("No hay mezcla en ${Transpose.shown(songTone)}. Se muestra ${Transpose.shown(tone)}.", style = bsBody(14), color = BS.inkMuted)
        }
        shown.forEach { group ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                // «Banda completa» is its own row's name: a title over it would say it twice.
                if (groups.size > 1 && group.family != "full") {
                    Text(
                        group.label,
                        style = bsBody(14),
                        color = BS.inkMuted,
                        modifier = Modifier.padding(bottom = 4.dp).semantics { heading() },
                    )
                }
                group.mixes.forEachIndexed { index, mix ->
                    if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
                    MixRow(mix, track(mix), mine = mix == highlighted, player = player, now = now)
                }
            }
        }
        if (folded.isNotEmpty() && !playingFolded) {
            Row(
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { showingAll = !showingAll },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    if (showingAll) "Ver menos" else "Ver todas las pistas ($foldedCount más)",
                    style = bsBody(15, BodyWeight.Semibold),
                    color = BS.accent,
                )
                LineIcon(if (showingAll) LineIcons.chevronUp else LineIcons.chevronDown, 12.dp, BS.accent)
            }
        }
    }
}

/** The mix of this song the app's player has loaded, whichever row it came from; null when none is. */
@Composable
internal fun SongDetail.loadedMix(): MixPlayer.Track? = LocalMixPlayer.current.watch().track?.takeIf { it.slug == song.slug }

/**
 * Play in the page's head, so the sound is one tap away with the words first: [mix] ([Mixes.first]), or the pause of
 * whatever of this song is already loaded, even when no mix is offered in the key the page opens in (as on the iPhone).
 * Nothing when there is neither.
 */
@Composable
internal fun SongPlayButton(detail: SongDetail, mix: SongMix?) {
    val player = LocalMixPlayer.current
    val now = player.watch()
    val loaded = now.track?.takeIf { it.slug == detail.song.slug }
    val track = loaded ?: mix?.let { MixPlayer.Track.of(detail, it) } ?: return
    val status = if (loaded == null) null else now.status
    val busy = status == MixPlayer.Status.Playing || status == MixPlayer.Status.Loading
    Box(
        Modifier
            .clip(CircleShape)
            .clickable(onClick = felt(Haptic.Toggle) { player?.toggle(track) })
            .clearAndSetSemantics { contentDescription = "${if (busy) "Pausar" else "Reproducir"} ${track.label}" },
    ) { PlayGlyph(status, 48.dp) }
}

/** The keys the song has mixes in. Rose, because it is a musical key (ADR-0071). */
@Composable
private fun TonePicker(tones: List<String>, tone: String, missing: String?, pick: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(missing?.let { "No hay mezcla en ${Transpose.shown(it)}. Se muestra ${Transpose.shown(tone)}." } ?: "Mezclas en", style = bsBody(14), color = BS.inkMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            tones.forEach { option ->
                val on = option == tone
                Box(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clickable(onClick = felt(Haptic.Pick) { pick(option) })
                        .semantics {
                            contentDescription = "Tono ${Transpose.spoken(option)}"
                            selected = on
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier
                            .defaultMinSize(minWidth = 48.dp, minHeight = 36.dp)
                            .clip(CircleShape)
                            .background(settling(BS.key.copy(alpha = if (on) 0.14f else 0f)))
                            .border(1.dp, settling(if (on) BS.key.copy(alpha = 0.45f) else BS.ink.copy(alpha = 0.16f)), CircleShape)
                            .padding(horizontal = 14.dp),
                        contentAlignment = Alignment.Center,
                    ) { Text(Transpose.shown(option), style = bsLabel(15, 0.02f), color = settling(if (on) BS.key else BS.inkMuted)) }
                }
            }
        }
    }
}

// A mix

@Composable
private fun MixRow(mix: SongMix, track: MixPlayer.Track, mine: Boolean, player: MixPlayer?, now: MixPlayer.State) {
    val status = if (track.isSameMix(now.track)) now.status else null
    val busy = status == MixPlayer.Status.Playing || status == MixPlayer.Status.Loading
    Column(Modifier.padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClick = felt(Haptic.Toggle) { player?.toggle(track) })
                .clearAndSetSemantics { contentDescription = "${if (busy) "Pausar" else "Reproducir"} ${mix.label}" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            PlayGlyph(status)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    mix.label,
                    style = bsBody(17, BodyWeight.Semibold),
                    color = if (mine) BS.accent else BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                when {
                    status is MixPlayer.Status.Failed -> Text(status.message, style = bsBody(14), color = BS.warning)
                    status != null -> Text(listOfNotNull(mix.tone?.let(Transpose::shown), clock(now)).joinToString(" · "), style = bsBody(14), color = BS.inkMuted)
                    mix.tone != null -> Text(Transpose.shown(mix.tone.orEmpty()), style = bsBody(14), color = BS.inkMuted)
                }
            }
        }
        AnimatedVisibility(player != null && status != null && status !is MixPlayer.Status.Failed, enter = Motion.Appear, exit = Motion.Vanish) {
            if (player != null) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    MixScrubber(mix.bars, now, player)
                    MixPractice(now, player)
                }
            }
        }
    }
}

/** «0:42 / 4:10». */
private fun clock(now: MixPlayer.State) =
    if (now.duration > 0) "${Mixes.clock(now.elapsed)} / ${Mixes.clock(now.duration)}" else Mixes.clock(now.elapsed)

/** The row's control: an open circle at rest, filled for the mix that is loaded. */
@Composable
private fun PlayGlyph(status: MixPlayer.Status?, size: Dp = 44.dp) {
    Box(
        if (status == null) Modifier.size(size).clip(CircleShape).background(BS.ink.copy(alpha = 0.08f)) else Modifier.size(size).brandFill(CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        when (status) {
            MixPlayer.Status.Loading -> CircularProgressIndicator(Modifier.size(size * 0.42f), color = BS.onBrand, strokeWidth = 2.dp)
            MixPlayer.Status.Playing -> PauseMark(size * 0.36f, BS.onBrand)
            else -> PlayMark(size * 0.36f, if (status == null) BS.ink else BS.onBrand)
        }
    }
}

/** A filled triangle, nudged right so it sits in the circle's visual centre. */
@Composable
internal fun PlayMark(size: Dp, color: Color) {
    Canvas(Modifier.size(size).padding(start = size * 0.08f)) {
        val path = Path().apply {
            moveTo(this@Canvas.size.width * 0.12f, 0f)
            lineTo(this@Canvas.size.width, this@Canvas.size.height / 2)
            lineTo(this@Canvas.size.width * 0.12f, this@Canvas.size.height)
            close()
        }
        drawPath(path, color)
    }
}

@Composable
internal fun PauseMark(size: Dp, color: Color) {
    Canvas(Modifier.size(size)) {
        val bar = this.size.width * 0.32f
        val radius = CornerRadius(bar / 3)
        drawRoundRect(color, Offset(this.size.width * 0.08f, 0f), Size(bar, this.size.height), radius)
        drawRoundRect(color, Offset(this.size.width * 0.92f - bar, 0f), Size(bar, this.size.height), radius)
    }
}

/**
 * The mix's waveform, filled up to the playhead; a touch or a drag moves it. A mix with no waveform draws a
 * plain line. While the finger is down the playhead follows it; the audio moves on release.
 */
@Composable
fun MixScrubber(bars: List<Int>, now: MixPlayer.State, player: MixPlayer, height: Dp = 40.dp, enabled: Boolean = true) {
    var dragging by remember { mutableStateOf<Double?>(null) }
    val progress = dragging ?: now.progress
    val played = BS.accent
    val rest = BS.ink.copy(alpha = 0.22f)
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(height)
            .then(
                if (!enabled) Modifier else Modifier
                    .pointerInput(player) {
                        detectTapGestures { offset -> if (size.width > 0) player.seekToFraction((offset.x / size.width).toDouble()) }
                    }
                    .pointerInput(player) {
                        detectHorizontalDragGestures(
                            onDragStart = { offset -> dragging = (offset.x / size.width).toDouble().coerceIn(0.0, 1.0) },
                            onDragEnd = {
                                dragging?.let(player::seekToFraction)
                                dragging = null
                            },
                            onDragCancel = { dragging = null },
                        ) { change, _ ->
                            if (size.width > 0) dragging = (change.position.x / size.width).toDouble().coerceIn(0.0, 1.0)
                        }
                    },
            )
            .semantics {
                contentDescription = "Posición"
                stateDescription = "${Mixes.clock(now.elapsed)} de ${Mixes.clock(now.duration)}"
                progressBarRangeInfo = ProgressBarRangeInfo(progress.toFloat(), 0f..1f)
                if (enabled) {
                    setProgress { target ->
                        player.seekToFraction(target.toDouble())
                        true
                    }
                }
            },
    ) {
        drawWave(bars, progress, played, rest)
        now.loop?.let { drawPart(it, now.duration, played) }
    }
}

/** The part being repeated, over the wave: its two ends, and a wash between them. */
private fun DrawScope.drawPart(part: MixPlayer.Loop, duration: Double, color: Color) {
    if (duration <= 0) return
    val line = 2.dp.toPx()
    fun x(seconds: Double) = (seconds / duration).toFloat().coerceIn(0f, 1f) * (size.width - line)
    val start = x(part.start)
    val end = part.end?.let(::x)
    if (end != null) drawRect(color.copy(alpha = 0.10f), Offset(start, 0f), Size(end - start, size.height))
    listOfNotNull(start, end).forEach { drawRect(color, Offset(it, 0f), Size(line, size.height)) }
}

private fun DrawScope.drawWave(bars: List<Int>, progress: Double, played: Color, rest: Color) {
    if (bars.isEmpty()) {
        val y = size.height / 2 - 2.dp.toPx()
        val line = Size(size.width, 4.dp.toPx())
        drawRoundRect(rest, Offset(0f, y), line, CornerRadius(2.dp.toPx()))
        drawRoundRect(played, Offset(0f, y), Size(size.width * progress.toFloat(), line.height), CornerRadius(2.dp.toPx()))
        return
    }
    val step = size.width / bars.size
    val width = maxOf(1.5.dp.toPx(), step * 0.58f)
    bars.forEachIndexed { index, value ->
        val h = maxOf(3.dp.toPx(), size.height * value.coerceIn(0, 100) / 100f)
        val before = (index + 0.5) / bars.size <= progress
        drawRoundRect(
            if (before) played else rest,
            Offset(index * step + (step - width) / 2, (size.height - h) / 2),
            Size(width, h),
            CornerRadius(width / 2),
        )
    }
}

// The bar that follows the mix around the app

/**
 * What is loaded, within reach on every page: the mix keeps sounding after its song's page closes, so its
 * pause and its stop have to stay close. A card floating over the page's bottom edge.
 */
@Composable
fun MiniPlayerBar(now: MixPlayer.State, player: MixPlayer, expand: (() -> Unit)?) {
    val track = now.track ?: return
    val failure = (now.status as? MixPlayer.Status.Failed)?.message
    val subtitle = failure ?: RehearsalCopy.caption(now)
    val busy = now.status == MixPlayer.Status.Playing || now.status == MixPlayer.Status.Loading
    Row(
        Modifier
            .fillMaxWidth()
            .shadow(12.dp, RoundedCornerShape(22.dp))
            .clip(RoundedCornerShape(22.dp))
            .background(BS.raised)
            .border(1.dp, BS.ink.copy(alpha = 0.10f), RoundedCornerShape(22.dp))
            .padding(start = 10.dp, end = 4.dp, top = 8.dp, bottom = 8.dp)
            .semantics { contentDescription = "Reproductor" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // The cover and the words open the full player, where the mix moves to any moment.
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(12.dp))
                .then(if (expand != null) Modifier.clickable(onClickLabel = "Abre el reproductor", onClick = expand) else Modifier)
                .clearAndSetSemantics { contentDescription = "${track.title}, $subtitle" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Cover(track.cover, 40.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(track.title, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, style = bsBody(13), color = if (failure != null) BS.warning else BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(onClick = felt(Haptic.Toggle) { player.toggle(track) })
                .clearAndSetSemantics { contentDescription = if (busy) "Pausar" else "Reproducir" },
            contentAlignment = Alignment.Center,
        ) { MiniToggle(now) }
        if (now.run?.hasNext == true) {
            Box(
                Modifier
                    .size(width = 40.dp, height = 44.dp)
                    .clip(CircleShape)
                    .clickable(onClick = felt(Haptic.Toggle) { player.next() })
                    .clearAndSetSemantics { contentDescription = "Siguiente canción" },
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.skipForward, 17.dp, BS.ink) }
        }
        Box(
            Modifier
                .size(width = 40.dp, height = 44.dp)
                .clip(CircleShape)
                .clickable { player.stop() }
                .clearAndSetSemantics { contentDescription = "Cerrar el reproductor" },
            contentAlignment = Alignment.Center,
        ) { LineIcon(LineIcons.close, 15.dp, BS.inkMuted) }
    }
}

/** The bar's pause and play, inside a ring that fills as the mix plays: the bar's only sign of progress. */
@Composable
private fun MiniToggle(now: MixPlayer.State) {
    val track = BS.ink.copy(alpha = 0.14f)
    val fill = BS.accent
    Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(30.dp)) {
            val stroke = 2.dp.toPx()
            drawCircle(track, radius = size.minDimension / 2 - stroke / 2, style = Stroke(stroke))
            drawArc(
                fill,
                startAngle = -90f,
                sweepAngle = 360f * now.progress.toFloat(),
                useCenter = false,
                topLeft = Offset(stroke / 2, stroke / 2),
                size = Size(size.width - stroke, size.height - stroke),
                style = Stroke(stroke, cap = StrokeCap.Round),
            )
        }
        when (now.status) {
            MixPlayer.Status.Loading -> CircularProgressIndicator(Modifier.size(14.dp), color = BS.ink, strokeWidth = 1.5.dp)
            MixPlayer.Status.Playing -> PauseMark(11.dp, BS.ink)
            else -> PlayMark(11.dp, BS.ink)
        }
    }
}

// The full player

/**
 * The loaded mix with room to move in it: its waveform to drag to any moment, fifteen seconds back or
 * forward. Opened from the bar, which has no room for that; the stop stays on the bar.
 */
@Composable
fun MixPlayerSheet(now: MixPlayer.State, player: MixPlayer) {
    val track = now.track ?: return
    val failure = (now.status as? MixPlayer.Status.Failed)?.message
    val busy = now.status == MixPlayer.Status.Playing || now.status == MixPlayer.Status.Loading
    Column(
        // A run lists its songs under the controls, and a long set is taller than the phone.
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 22.dp, top = 8.dp, bottom = 22.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Cover(track.cover, 64.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(track.title, style = bsBody(19, BodyWeight.Semibold), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    failure ?: RehearsalCopy.fullCaption(now),
                    style = bsBody(15),
                    color = if (failure != null) BS.warning else BS.inkMuted,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        // A mix that failed has nothing to move through: the wave, the clock and the practice pills dim as one, and the
        // pills stay where they were (as on the iPhone), right under the wave they act on.
        Column(Modifier.enabledLook(failure == null), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            MixScrubber(track.bars, now, player, height = 56.dp, enabled = failure == null)
            Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
                Text(Mixes.clock(now.elapsed), style = bsBody(13), color = BS.inkMuted)
                Spacer(Modifier.weight(1f))
                Text(if (now.duration > 0) Mixes.clock(now.duration) else "–:––", style = bsBody(13), color = BS.inkMuted)
            }
            MixPractice(now, player, enabled = failure == null)
        }
        val run = now.run
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(if (run == null) 36.dp else 8.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
            val canJump = now.duration > 0 && failure == null
            if (run != null) Skip(LineIcons.skipBack, "Canción anterior", enabled = true) { player.previous() }
            Jump(-15, "Regresar 15 segundos", canJump) { player.seekTo(now.elapsed - 15) }
            Box(
                Modifier
                    .clip(CircleShape)
                    .clickable(onClick = felt(Haptic.Toggle) { player.toggle(track) })
                    .clearAndSetSemantics { contentDescription = if (busy) "Pausar" else "Reproducir" },
            ) { PlayGlyph(now.status, 64.dp) }
            Jump(15, "Adelantar 15 segundos", canJump) { player.seekTo(now.elapsed + 15) }
            if (run != null) Skip(LineIcons.skipForward, "Siguiente canción", enabled = run.hasNext) { player.next() }
        }
        RunList(now, player)
    }
}

/** To the song before or after, in a run. */
@Composable
private fun Skip(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean, act: () -> Unit) {
    Box(
        Modifier
            .size(52.dp)
            .clip(CircleShape)
            .enabledLook(enabled)
            .clickable(enabled = enabled, onClick = felt(Haptic.Toggle, act))
            .clearAndSetSemantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 24.dp, BS.ink) }
}

/** A circular arrow with «15» inside, as on the lock screen. */
@Composable
private fun Jump(seconds: Int, label: String, enabled: Boolean, act: () -> Unit) {
    Box(
        Modifier
            .size(52.dp)
            .clip(CircleShape)
            .enabledLook(enabled)
            .clickable(enabled = enabled, onClick = act)
            .clearAndSetSemantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        LineIcon(if (seconds < 0) LineIcons.rewind else LineIcons.refresh, 30.dp, BS.ink)
        Text("15", style = bsLabel(9, 0f), color = BS.ink)
    }
}
