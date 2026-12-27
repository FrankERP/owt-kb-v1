package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.owtbackstage.app.PrefsKeyValueStore
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.SongPicks
import com.owtbackstage.core.SongReading
import com.owtbackstage.core.SongTextScale
import com.owtbackstage.core.TextScale

/**
 * How this phone reads songs ([SongReading]), kept as soon as it changes, and the key each song was moved to
 * ([SongPicks]). One for the whole app ([LocalSongReading]), so a song's page and Atril over it never differ.
 */
@Stable
internal class SongReadingState(private val kept: SongReading, picks: SongPicks = SongPicks()) {
    var picks by mutableStateOf(picks)
    var textScale by mutableStateOf(kept.textScale)
        private set
    var chordsOn by mutableStateOf(kept.showChords)
        private set

    /** Atril's own size; null until the person picks one. */
    var stageScale by mutableStateOf(kept.stageScale)
        private set

    fun resize(scale: Float) {
        textScale = scale
        kept.textScale = scale
    }

    fun turnChords(on: Boolean) {
        chordsOn = on
        kept.showChords = on
    }

    fun resizeStage(scale: Float) {
        stageScale = scale
        kept.stageScale = scale
    }

    /** Atril opens: whether it says where to tap ([SongReading.stageOpens]). */
    fun stageOpens(): Boolean = kept.stageOpens()
}

/** The app's one [SongReadingState]; null in a drawing test, where each page makes its own. */
internal val LocalSongReading = staticCompositionLocalOf<SongReadingState?> { null }

/** The app's, or a new one whose picked keys survive a theme change and a process death. */
@Composable
internal fun rememberSongReading(): SongReadingState {
    val shared = LocalSongReading.current
    return if (shared != null) {
        shared
    } else {
        val context = LocalContext.current
        rememberSaveable(
            saver = Saver<SongReadingState, String>(
                save = { BackstageJson.encodeToString(SongPicks.serializer(), it.picks) },
                restore = { saved ->
                    val picks = runCatching { BackstageJson.decodeFromString(SongPicks.serializer(), saved) }.getOrDefault(SongPicks())
                    SongReadingState(SongReading(PrefsKeyValueStore(context, "song")), picks)
                },
            ),
        ) { SongReadingState(SongReading(PrefsKeyValueStore(context, "song"))) }
    }
}

/** The style [by] times bigger. It multiplies the sp, so the phone's own text size still counts on top. */
internal fun TextStyle.scaled(by: Float): TextStyle =
    if (by == SongTextScale.DEFAULT) this else copy(fontSize = fontSize * by, lineHeight = lineHeight * by)

/**
 * «Acordes» or «Letra», and «Aa» at its end: what a person sets once and forgets (the letter size, whether the chords
 * show) opens under it instead of standing in a row each above the first chord. [chords]: there are chords to hide.
 * [named]: the page's menu right above already says the title. [stand]: opens Atril. [auto]: the page can move by
 * itself, a row of the panel (Frank, 2026-12-27: «puede ser una opción secundaria»).
 */
@Composable
internal fun ReadingHeader(
    text: String,
    icon: ImageVector,
    reading: SongReadingState,
    chords: Boolean,
    named: Boolean = false,
    stand: (() -> Unit)? = null,
    auto: Autoscroll? = null,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (named) {
                stand?.let { StageButton(it) }
                Spacer(Modifier.weight(1f))
            } else {
                SongSectionTitle(text, icon, Modifier.weight(1f))
                stand?.let { StageButton(it) }
            }
            Box(
                Modifier
                    .size(48.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button) { open = !open }
                    .semantics {
                        contentDescription = "Tamaño de letra y acordes"
                        stateDescription = if (open) "Abierto" else "Cerrado"
                    },
                contentAlignment = Alignment.Center,
            ) { RoundLabel("Aa", if (open) BS.accent else BS.ink) }
        }
        AnimatedVisibility(open, enter = Motion.Unfold, exit = Motion.Fold) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(BS.card)
                    .border(1.dp, BS.ink.copy(alpha = 0.10f), RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 4.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SizeSteps(SongTextScale, reading.textScale, reading::resize)
                    Spacer(Modifier.weight(1f))
                    if (chords) {
                        val say = rememberHaptics()
                        Row(
                            Modifier
                                .heightIn(min = 48.dp)
                                .toggleable(value = reading.chordsOn, role = Role.Switch, onValueChange = { on ->
                                    say(Haptic.Toggle)
                                    reading.turnChords(on)
                                })
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("Acordes", style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                            BrandSwitch(reading.chordsOn, null)
                        }
                    }
                }
                auto?.let { AutoscrollRow(it) }
            }
        }
    }
}

/** «A−» and «A+» along [scale]: from the stand, the words have to be read at arm's length. */
@Composable
internal fun SizeSteps(scale: TextScale, size: Float, resize: (Float) -> Unit) {
    Row {
        SizeStep("A−", "Letra más chica", scale.smaller(size), resize)
        SizeStep("A+", "Letra más grande", scale.larger(size), resize)
    }
}

/** [to] null: already at that end, so the button is off. */
@Composable
private fun SizeStep(text: String, label: String, to: Float?, resize: (Float) -> Unit) {
    Box(
        Modifier
            .size(48.dp)
            .enabledLook(to != null)
            .clip(CircleShape)
            .clickable(enabled = to != null, role = Role.Button, onClick = felt(Haptic.Pick) { if (to != null) resize(to) })
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { RoundLabel(text, BS.ink) }
}

/** The letters of a round button, in its ring; the button says its own name. */
@Composable
private fun RoundLabel(text: String, ink: Color) {
    Box(Modifier.size(38.dp).border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape), contentAlignment = Alignment.Center) {
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = ink, maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
    }
}

/** What a chart leaves behind with its chords off: that there are some, and the way to them. */
@Composable
internal fun HiddenChords(show: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = show)
            .semantics { contentDescription = "Acordes ocultos. Mostrar" },
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            buildAnnotatedString {
                append("Acordes ocultos · ")
                withStyle(SpanStyle(color = BS.accent, fontFamily = BackstageFonts.bodySemibold)) { append("Mostrar") }
            },
            style = bsBody(15),
            color = BS.inkMuted,
        )
    }
}

/** A song page's quiet pill («Atril», a chart's version): 48 dp to touch, 40 to see. [end]: a mark after the words. */
@Composable
internal fun SongPill(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    active: Boolean = false,
    label: String = text,
    end: ImageVector? = null,
) {
    val tint = if (active) BS.accent else BS.ink
    Row(
        modifier
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .padding(vertical = 4.dp)
            .defaultMinSize(minHeight = 40.dp)
            .clip(CircleShape)
            .background(if (active) BS.accent.copy(alpha = 0.12f) else Color.Transparent)
            .border(1.dp, if (active) BS.accent.copy(alpha = 0.35f) else BS.ink.copy(alpha = 0.16f), CircleShape)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        icon?.let { LineIcon(it, 14.dp, tint) }
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = tint, maxLines = 1)
        end?.let { LineIcon(it, 12.dp, tint) }
    }
}
