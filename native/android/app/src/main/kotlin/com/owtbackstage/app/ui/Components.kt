package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.withInfiniteAnimationFrameMillis
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import coil3.compose.AsyncImage
import com.owtbackstage.core.Moves
import com.owtbackstage.core.OfflineCopy
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.AppPerson
import com.owtbackstage.core.uniqueFaces
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A card with an edge: the card colour, a hairline and a soft shadow. A day's card says its day on the head of its date
 * leaf, and with a [kind] that head lights the card's corner: no rail on the edge, no hard line, only the day falling on
 * the card. [light]: how much of it (a month of cards takes less).
 */
@Composable
fun Modifier.cardSurface(kind: ServiceKind? = null, light: Float = 1f): Modifier {
    val glow = kind?.let { toneGlow(it) }
    return railSurface(null).then(if (glow != null) Modifier.dayLight(glow, light) else Modifier)
}

/** How far a day's light reaches before it dies out. */
val DayLightReach = 290.dp

/**
 * A day's light on a surface: strongest at ([x], [y]) of this box, where the block that throws it is, gone
 * [DayLightReach] away, with no edge of its own. It only draws, behind what the box holds.
 */
fun Modifier.dayLight(color: Color, strength: Float = 1f, x: Float = 0f, y: Float = 0f): Modifier = drawBehind {
    val alpha = color.alpha * strength
    val brush = Brush.radialGradient(
        0f to color.copy(alpha = alpha),
        0.5f to color.copy(alpha = alpha * 0.44f),
        0.8f to color.copy(alpha = alpha * 0.12f),
        1f to color.copy(alpha = 0f),
        center = Offset(x, y),
        radius = DayLightReach.toPx(),
    )
    drawRect(brush)
}

/**
 * [cardSurface] with a state: [rail] (unsaved, clashing, owed) colours the card's whole edge and washes it faintly. Never a
 * rail on one side (ADR-0111). null: the plain card.
 */
@Composable
fun Modifier.railSurface(rail: Color?): Modifier {
    val shape = RoundedCornerShape(PanelRadius)
    val card = BS.card
    val border = BS.ink.copy(alpha = 0.08f)
    return this
        .fillMaxWidth()
        .shadow(elevation = 3.dp, shape = shape, ambientColor = Color.Black.copy(alpha = 0.12f), spotColor = Color.Black.copy(alpha = 0.12f))
        .clip(shape)
        .background(card)
        .then(if (rail != null) Modifier.background(rail.copy(alpha = 0.07f)) else Modifier)
        .border(if (rail != null) 1.5.dp else 1.dp, rail?.copy(alpha = 0.85f) ?: border, shape)
}

/** The cards that had their light since the app opened. */
private val litAlready = mutableSetOf<String>()

/**
 * The light that goes once around the edge of ONE card, the one that says what comes next, and rests: Inicio's next service
 * and Jóvenes' next meeting, nowhere else (`GrammarTest`; docs/MOTION.md, «The beam»). Once per [card] while the app stays
 * open, so changing tabs does not light it again; left halfway, it does not come back. Goes outside the card and takes no
 * touch. With the phone's animations off there is no light.
 */
@Composable
internal fun Modifier.litOnce(card: String): Modifier {
    val pass = remember(card) { Animatable(0f) }
    LaunchedEffect(card) {
        if (!litAlready.add(card) || !ValueAnimator.areAnimatorsEnabled()) return@LaunchedEffect
        // Even here, and curved below: its brightness follows the time, only its way around has the curve.
        pass.animateTo(1f, tween(Motion.LIT, delayMillis = Motion.REVEAL, easing = LinearEasing))
    }
    val light = BS.accent
    return drawWithContent {
        drawContent()
        val at = pass.value
        if (at <= 0f || at >= 1f) return@drawWithContent
        // A sweep starts at three o'clock and the web's at twelve: a quarter back.
        val turn = Motion.InOut.transform(at) - 1.25f
        val stops = Moves.beam(turn).map { (place, strength) -> place to light.copy(alpha = 0.9f * strength * Moves.lit(at)) }
        val line = 1.dp.toPx()
        drawRoundRect(
            Brush.sweepGradient(*stops.toTypedArray(), center = Offset(size.width / 2, size.height / 2)),
            topLeft = Offset(line / 2, line / 2),
            size = Size(size.width - line, size.height - line),
            cornerRadius = CornerRadius(PanelRadius.toPx() - line / 2),
            style = Stroke(line),
        )
    }
}

/**
 * The line under a field: grey, and while it is [on] the accent is drawn over it from the left, where the words start. It
 * leaves by fading, never backwards. With the phone's animations off it only changes colour.
 */
@Composable
internal fun SweepLine(on: Boolean, modifier: Modifier = Modifier) {
    val along = remember { Animatable(if (on) 1f else 0f) }
    val shown = remember { Animatable(if (on) 1f else 0f) }
    LaunchedEffect(on) {
        if (on) {
            launch { shown.animateTo(1f, Motion.enter(Motion.FAST)) }
            along.animateTo(1f, Motion.enter(Motion.SLOW))
        } else {
            shown.animateTo(0f, Motion.leave())
            along.snapTo(0f)
        }
    }
    val accent = BS.accent
    Box(
        modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.16f)).drawBehind {
            drawRect(accent.copy(alpha = shown.value), size = Size(size.width * along.value, size.height))
        },
    )
}

/** «PRÓXIMO SERVICIO ———— 3»: Jura in capitals, an optional hairline and count. */
@Composable
fun SheetTitle(text: String, modifier: Modifier = Modifier, hairline: Boolean = false, count: Int? = null) {
    Row(modifier.semantics { heading() }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(text.uppercase(), style = bsLabel(12, 0.22f), color = BS.sheetTitle)
        if (hairline) Box(Modifier.weight(1f).height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
        if (count != null) Text("$count", style = bsLabel(12), color = BS.sheetTitle)
    }
}

/** The brand's cyan behind this, with the edge that keeps it apart from a light page. Its words are [BackstageColors.onBrand]. */
@Composable
fun Modifier.brandFill(shape: Shape): Modifier = clip(shape).background(BS.brand).border(1.dp, BS.brandEdge, shape)

/**
 * One value among several, chosen or not: the same look for every segment, chip and pill of the app, and it fades from one
 * to the other ([settling]). Its words are [chosenInk].
 */
@Composable
fun Modifier.chosen(on: Boolean, shape: Shape = CircleShape): Modifier =
    clip(shape)
        .background(settling(if (on) BS.brand else BS.ink.copy(alpha = 0.05f)))
        .border(1.dp, settling(if (on) BS.brandEdge else BS.ink.copy(alpha = 0.10f)), shape)

@Composable
fun chosenInk(on: Boolean): Color = settling(if (on) BS.onBrand else BS.inkMuted)

/**
 * A card whose page stands beside its list on a tablet (the iPhone's `shownBeside`): the cyan edge over the card's own,
 * and TalkBack reads it as chosen. Goes outside the card, so it draws on the card's shape whatever is inside.
 */
@Composable
fun Modifier.shownBeside(on: Boolean): Modifier =
    if (!on) this else border(2.dp, BS.accent, RoundedCornerShape(PanelRadius)).semantics { selected = true }

/** A colour of what is chosen among several: it goes to [to] with the panels' time, never at once. */
@Composable
fun settling(to: Color): Color = animateColorAsState(to, Motion.enter(Motion.SLOW), label = "chosen").value

/**
 * A control that cannot be pressed now: all of it at half, the same everywhere (`GrammarTest`). A row that says why keeps
 * that line whole, since it is what is left to read there: the look goes on its other parts.
 */
fun Modifier.enabledLook(enabled: Boolean): Modifier = if (enabled) this else alpha(0.5f)

/**
 * The brand's one button: a cyan capsule with dark words in both themes, full width. [busy]: what it asked for is on its
 * way ([busyText] says it beside the spinner). [done]: the server said yes, in the button itself («Guardado»,
 * [rememberJustLanded]) instead of a toast. [wide] false: beside other words, as wide as its own.
 */
@Composable
fun BrandButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false,
    enabled: Boolean = true,
    done: String? = null,
    wide: Boolean = true,
    icon: ImageVector? = null,
    busyText: String? = null,
) {
    val active = enabled && !busy && done == null
    Row(
        modifier
            .then(if (wide) Modifier.fillMaxWidth() else Modifier)
            .defaultMinSize(minHeight = 50.dp)
            .enabledLook(enabled || busy || done != null)
            .clickable(enabled = active, role = Role.Button, onClick = onClick)
            .brandFill(RoundedCornerShape(25.dp))
            .padding(horizontal = if (wide) 20.dp else 24.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (done != null) {
            DoneWords(done, BS.onBrand)
            return@Row
        }
        if (busy) CircularProgressIndicator(Modifier.size(if (busyText != null) 18.dp else 22.dp), color = BS.onBrand, strokeWidth = 2.dp)
        else if (icon != null) LineIcon(icon, 15.dp, BS.onBrand)
        (if (busy) busyText else text)?.let {
            Text(it, style = bsBody(17, BodyWeight.Semibold), color = BS.onBrand, textAlign = TextAlign.Center)
        }
    }
}

/**
 * The quiet one, for the thing to do where there is nothing to show ([QuietState]): the outline of a chip that is not
 * chosen, as wide as its words. It never competes with a screen's own [BrandButton].
 */
@Composable
fun QuietButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .defaultMinSize(minHeight = 44.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .chosen(false, RoundedCornerShape(22.dp))
            .padding(horizontal = 20.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, textAlign = TextAlign.Center) }
}

/**
 * The brand's one switch: the system's own, on in the cyan with the same edge ([tone]: in red, for what deletes). A row
 * that is pressed whole passes [onChange] null and says [Haptic.Toggle] itself.
 */
@Composable
fun BrandSwitch(checked: Boolean, onChange: ((Boolean) -> Unit)?, enabled: Boolean = true, tone: Color? = null) {
    val say = rememberHaptics()
    Switch(
        checked = checked,
        onCheckedChange = onChange?.let { change ->
            { on ->
                say(Haptic.Toggle)
                change(on)
            }
        },
        modifier = Modifier.enabledLook(enabled),
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Color.White,
            checkedTrackColor = tone ?: BS.brand,
            checkedBorderColor = if (tone == null) BS.brandEdge else Color.Transparent,
            uncheckedThumbColor = BS.inkMuted,
            uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
            uncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
            // Its own colours when it is off limits too: [enabledLook] is what dims it.
            disabledCheckedThumbColor = Color.White,
            disabledCheckedTrackColor = tone ?: BS.brand,
            disabledCheckedBorderColor = if (tone == null) BS.brandEdge else Color.Transparent,
            disabledUncheckedThumbColor = BS.inkMuted,
            disabledUncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
            disabledUncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
        ),
    )
}

/** «✓ Guardado» in the button that was pressed; TalkBack says it, since nothing else on screen does. */
@Composable
fun DoneWords(text: String, tint: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LineIcon(LineIcons.check, 17.dp, tint)
        Text(text, style = bsBody(17, BodyWeight.Semibold), color = tint, textAlign = TextAlign.Center, modifier = Modifier.announced())
    }
}

/** How long a button carries its result before it goes back to its words. */
const val DONE_MILLIS = 1_500L

/**
 * True for [DONE_MILLIS] each time [count] (the saves that landed) moves past the value it had when the screen opened.
 * Read in the same frame as the count, so nothing flickers between the progress and its result.
 */
@Composable
fun rememberJustLanded(count: Int): Boolean {
    var seen by remember { mutableIntStateOf(count) }
    LaunchedEffect(count) {
        if (count != seen) {
            delay(DONE_MILLIS)
            seen = count
        }
    }
    return count != seen
}

@Composable
fun LineIcon(icon: ImageVector, size: Dp = 14.dp, tint: Color = BS.inkMuted, modifier: Modifier = Modifier) {
    Icon(icon, contentDescription = null, modifier = modifier.size(size), tint = tint)
}

/** The date as a calendar leaf: the weekday on the day's solid block, the day number, the month. */
@Composable
fun DateLeaf(date: String, kind: ServiceKind) = ToneLeaf(date, BS.onDay, toneFill(kind))

/** A leaf whose head is a solid block of [fill] (an Oasis Kids Sunday, a Jóvenes meeting), as a service's: [BackstageColors.onDay] on it. */
@Composable
fun SolidLeaf(date: String, fill: Color) = ToneLeaf(date, BS.onDay, fill)

/** A card with the light of the block on its date leaf in its corner, and no rail: [glow] is that block's colour. */
@Composable
fun Modifier.litSurface(glow: Color?, strength: Float = 1f): Modifier =
    railSurface(null).then(if (glow != null) Modifier.dayLight(glow.copy(alpha = 0.26f), strength) else Modifier)

/** [DateLeaf] in any colour: [tone] is the weekday's words, [wash] what is behind them. */
@Composable
fun ToneLeaf(date: String, tone: Color, wash: Color = tone.copy(alpha = 0.14f)) {
    val (weekday, day, month) = ServiceDay.leaf(date)
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier
            .width(58.dp)
            .clip(shape)
            .background(BS.base.copy(alpha = 0.6f))
            .border(1.dp, BS.ink.copy(alpha = 0.12f), shape),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            weekday.uppercase(),
            style = bsLabel(10, 0.16f),
            color = tone,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().background(wash).padding(vertical = 3.dp),
        )
        Text(day, style = bsDisplay(28), color = BS.ink, modifier = Modifier.padding(top = 6.dp))
        Text(month.uppercase(), style = bsLabel(10, 0.16f), color = BS.inkDim, modifier = Modifier.padding(top = 2.dp, bottom = 6.dp))
    }
}

/**
 * «En 4 días»: a quiet outlined chip. The last hour before it starts is in the accent, and «En curso» in the green of
 * «tú» with its dot. Nothing moves: the words already say it.
 */
@Composable
fun CountdownChip(countdown: ServiceDay.Countdown) {
    val tint = when (countdown.look) {
        ServiceDay.Look.Quiet -> BS.inkMuted
        ServiceDay.Look.Soon -> BS.accent
        ServiceDay.Look.Running -> BS.positive
    }
    val quiet = countdown.look == ServiceDay.Look.Quiet
    val running = countdown.look == ServiceDay.Look.Running
    Row(
        Modifier
            .clip(CircleShape)
            .background(if (running) tint.copy(alpha = 0.15f) else Color.Transparent)
            .border(1.dp, if (quiet) BS.ink.copy(alpha = 0.16f) else tint.copy(alpha = 0.40f), CircleShape)
            .clearAndSetSemantics { contentDescription = countdown.spoken }
            .padding(horizontal = 10.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (running) Box(Modifier.size(6.dp).clip(CircleShape).background(tint))
        Text(countdown.text, style = bsLabel(12, 0f), color = tint)
    }
}

/**
 * «0:12» with every digit in a cell as wide as the widest, so nothing beside it moves while it counts: the brand's letters
 * have no figures of one width.
 */
@Composable
fun SteadyDigits(text: String, style: TextStyle, color: Color, modifier: Modifier = Modifier) {
    val cell = with(LocalDensity.current) { (style.fontSize * 0.61f).toDp() }
    Row(modifier.clearAndSetSemantics { contentDescription = text }) {
        text.forEach { char ->
            Text("$char", style = style, color = color, textAlign = TextAlign.Center, maxLines = 1, softWrap = false, modifier = if (char.isDigit()) Modifier.width(cell) else Modifier)
        }
    }
}

/**
 * The clock for something that counts down on screen: it moves at each full minute, only while the screen is in front,
 * and at once when it comes back. No live region: TalkBack reads it when asked, never by itself.
 */
@Composable
fun rememberMinuteClock(): Long {
    val lifecycle = LocalLifecycleOwner.current
    val now by produceState(System.currentTimeMillis(), lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                value = System.currentTimeMillis()
                delay(60_000 - value % 60_000)
            }
        }
    }
    return now
}

/** [countdown] followed by a clock only on its own day, when its words count the hours; null [time]: an unknown hour. */
@Composable
fun rememberCountdown(today: String, date: String, time: String?, countdown: (now: Long) -> ServiceDay.Countdown?): ServiceDay.Countdown? =
    countdown(if (time != null && ServiceDay.daysBetween(today, date) == 0) rememberMinuteClock() else 0L)

/** «Tú · EG» with the seat's glyph in the app's one green; a seat with no name says «Te toca». */
@Composable
fun MineChip(seats: List<String>) {
    val green = BS.positive
    Row(
        Modifier
            .clip(CircleShape)
            .background(green.copy(alpha = 0.10f))
            .border(1.dp, green.copy(alpha = 0.35f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(SeatGlyph.forSeat(seats.firstOrNull().orEmpty()), 11.dp, green)
        Text(if (seats.isEmpty()) "Te toca" else "Tú · ${seats.joinToString(", ")}", style = bsLabel(12, 0f), color = green)
    }
}

@Composable
fun ClockLine(time: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LineIcon(LineIcons.clock, 13.dp, BS.inkDim)
        Text(time, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
    }
}

/** A remote picture over its fallback: the fallback shows until (and unless) the picture loads. */
@Composable
fun RemoteImage(url: String?, modifier: Modifier, fallback: @Composable () -> Unit) {
    Box(modifier) {
        fallback()
        if (!url.isNullOrBlank()) {
            AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/** A member as a face: the photo, or two initials. «Tú» takes the green ring. */
@Composable
fun Face(name: String, photo: String?, size: Dp = 36.dp, mine: Boolean = false, badge: ImageVector? = null) {
    Box {
        RemoteImage(
            photo,
            Modifier
                .size(size)
                .clip(CircleShape)
                .border(if (mine) 2.dp else 1.dp, if (mine) BS.positive else BS.ink.copy(alpha = 0.10f), CircleShape),
        ) {
            Box(Modifier.fillMaxSize().background(BS.raised), contentAlignment = Alignment.Center) {
                Text(name.trim().take(2).uppercase(), style = bsLabel((size.value * 0.3f).toInt()), color = if (mine) BS.positive else BS.ink)
            }
        }
        if (badge != null) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset(4.dp, 4.dp)
                    .size(18.dp)
                    .clip(CircleShape)
                    .background(BS.base)
                    .border(1.dp, BS.ink.copy(alpha = 0.14f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { LineIcon(badge, 10.dp, if (mine) BS.positive else BS.inkMuted) }
        }
    }
}

/** Several faces overlapped, then «+N». One face per person. */
@Composable
fun FaceStack(people: List<AppPerson>, max: Int = 5, size: Dp = 28.dp) {
    val unique = uniqueFaces(people)
    Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
        unique.take(max).forEach { person ->
            Box(Modifier.clip(CircleShape).background(BS.card).padding(2.dp)) {
                Face(person.name, person.photo, size, person.mine)
            }
        }
        if (unique.size > max) {
            Box(Modifier.clip(CircleShape).background(BS.card).padding(2.dp)) {
                Box(
                    Modifier.size(size).clip(CircleShape).background(BS.raised).border(1.dp, BS.ink.copy(alpha = 0.10f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Text("+${unique.size - max}", style = bsLabel((size.value * 0.36f).toInt()), color = BS.inkMuted) }
            }
        }
    }
}

/** A song's cover, or a neutral tile with a note; `number` is its place in the set. */
@Composable
fun Cover(url: String?, size: Dp = 52.dp, number: Int? = null) {
    val radius = if (size >= 52.dp) 10.dp else if (size >= 40.dp) 8.dp else 6.dp
    val shape = RoundedCornerShape(radius)
    Box {
        val wash = Brush.linearGradient(listOf(BS.ink.copy(alpha = 0.10f), BS.ink.copy(alpha = 0.03f)))
        val dim = BS.inkDim
        RemoteImage(url, Modifier.size(size).clip(shape).border(1.dp, BS.ink.copy(alpha = 0.10f), shape)) {
            Box(Modifier.fillMaxSize().background(wash), contentAlignment = Alignment.Center) {
                LineIcon(LineIcons.note, size * 0.34f, dim)
            }
        }
        if (number != null) {
            Box(
                Modifier
                    .offset((-6).dp, (-6).dp)
                    .defaultMinSize(19.dp, 19.dp)
                    .clip(CircleShape)
                    .background(BS.base)
                    .border(1.dp, BS.ink.copy(alpha = 0.14f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { Text("$number", style = bsLabel(10, 0f), color = BS.inkMuted, modifier = Modifier.padding(horizontal = 5.dp)) }
        }
    }
}

/**
 * A block where something will be, with the web's light passing over it (`.brand-skeleton`). Every block reads the same
 * clock, the frame's own, so the light crosses a whole screen of them at once. With the phone's animations off it is still.
 */
@Composable
fun SkeletonBlock(width: Dp?, height: Dp, radius: Dp = 6.dp) {
    val along = remember { mutableFloatStateOf(STILL) }
    LaunchedEffect(Unit) {
        if (!ValueAnimator.areAnimatorsEnabled()) return@LaunchedEffect
        while (true) withInfiniteAnimationFrameMillis { along.floatValue = (it % Motion.SHIMMER) / Motion.SHIMMER.toFloat() }
    }
    val light = BS.skeletonLight
    val clear = light.copy(alpha = 0f)
    val base = if (width != null) Modifier.width(width) else Modifier.fillMaxWidth()
    Box(
        base.height(height).clip(RoundedCornerShape(radius)).background(BS.skeleton).drawBehind {
            // Read here, so a frame of the light only draws.
            if (along.floatValue == STILL) return@drawBehind
            val x = size.width * (along.floatValue * 2 - 1)
            drawRect(
                Brush.linearGradient(
                    0.2f to clear, 0.5f to light, 0.8f to clear,
                    start = Offset(x, size.height * 0.4f), end = Offset(x + size.width, size.height * 0.6f),
                ),
            )
        },
    )
}

/** No light at all. */
private const val STILL = -1f

/** A warning line on a soft wash of its colour, no rule on its side: Backstage answered with an error. */
@Composable
fun Banner(text: String, modifier: Modifier = Modifier) {
    val warning = BS.warning
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(warning.copy(alpha = 0.12f))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(LineIcons.warning, 16.dp, warning)
        Text(text, style = bsBody(14), color = warning, modifier = Modifier.announced())
    }
}

/** «Sin conexión · Mostrando lo guardado hace 2 h · Reintentar», under the top bar. */
@Composable
fun OfflineStrip(shownSince: Long?, now: Long, retry: () -> Unit) {
    val warning = BS.warning
    Row(
        Modifier
            .fillMaxWidth()
            .background(BS.card)
            .drawBehind { drawRect(warning.copy(alpha = 0.35f), topLeft = Offset(0f, size.height - 1.dp.toPx()), size = Size(size.width, 1.dp.toPx())) }
            .padding(start = 16.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(LineIcons.wifiOff, 16.dp, warning)
        Column(Modifier.weight(1f)) {
            // Only this line: the one under it counts the minutes and would be read again at each one.
            Text(OfflineCopy.TITLE, style = bsBody(14, BodyWeight.Semibold), color = warning, modifier = Modifier.announced())
            Text(OfflineCopy.detail(shownSince, now), style = bsBody(13), color = BS.inkMuted, maxLines = 2)
        }
        Text(
            OfflineCopy.RETRY,
            style = bsBody(14, BodyWeight.Semibold),
            color = warning,
            modifier = Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = retry).padding(horizontal = 10.dp, vertical = 12.dp),
        )
    }
}

/** A box drawn with a dashed hairline («Setlist pendiente»). */
@Composable
fun Modifier.dashedBorder(color: Color, radius: Dp): Modifier = drawBehind {
    val stroke = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())))
    drawRoundRect(color, style = stroke, cornerRadius = CornerRadius(radius.toPx()))
}

