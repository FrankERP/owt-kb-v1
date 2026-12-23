package com.owtbackstage.app.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.owtbackstage.app.PrefsKeyValueStore
import com.owtbackstage.core.SongReading
import com.owtbackstage.core.SongTextScale

/** How this phone reads songs ([SongReading]): what a page draws with, kept as soon as it changes. */
@Stable
internal class SongReadingState(private val kept: SongReading) {
    var textScale by mutableStateOf(kept.textScale)
        private set
    var chordsOn by mutableStateOf(kept.showChords)
        private set

    fun resize(scale: Float) {
        textScale = scale
        kept.textScale = scale
    }

    fun turnChords(on: Boolean) {
        chordsOn = on
        kept.showChords = on
    }
}

@Composable
internal fun rememberSongReading(): SongReadingState {
    val context = LocalContext.current
    return remember { SongReadingState(SongReading(PrefsKeyValueStore(context, "song"))) }
}

/** The style [by] times bigger. It multiplies the sp, so the phone's own text size still counts on top. */
internal fun TextStyle.scaled(by: Float): TextStyle =
    if (by == SongTextScale.DEFAULT) this else copy(fontSize = fontSize * by, lineHeight = lineHeight * by)

/** «Acordes» or «Letra» with «A−» and «A+» beside it: from the stand, the words have to be read at arm's length. */
@Composable
internal fun ReadingTitle(text: String, icon: ImageVector, reading: SongReadingState) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        SongSectionTitle(text, icon, Modifier.weight(1f))
        SizeStep("A−", "Letra más chica", SongTextScale.smaller(reading.textScale), reading::resize)
        SizeStep("A+", "Letra más grande", SongTextScale.larger(reading.textScale), reading::resize)
    }
}

/** [to] null: already at that end, so the button is off. */
@Composable
private fun SizeStep(text: String, label: String, to: Float?, resize: (Float) -> Unit) {
    val ink = BS.ink.copy(alpha = if (to != null) 1f else 0.35f)
    Box(
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(enabled = to != null, role = Role.Button) { if (to != null) resize(to) }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(38.dp).border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape), contentAlignment = Alignment.Center) {
            Text(text, style = bsBody(15, BodyWeight.Semibold), color = ink, maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
        }
    }
}
