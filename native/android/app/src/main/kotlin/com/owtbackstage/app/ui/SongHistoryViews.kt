package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.SongPlay
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.Transpose

// «Últimas veces tocada» on a song's page, as on the iPhone (SongHistoryViews.swift). Frank, 2026-12-24: in the web's
// song sheet a tap on a play opens the whole set it was sung in, and the first version here was only text. So each play
// is the service card the app draws everywhere else ([ServiceFoldedCard]): the leaf and the rail in the day's colour,
// who led as faces, the set as covers. A chevron says it opens; a play with no set stored has none and is no button.

/** The song's last plays as cards; one that kept its set opens it. [slug] is the song this page shows. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SongHistorySection(history: List<SongPlay>, slug: String?) {
    var opened by remember(history) { mutableStateOf<SongPlay?>(null) }
    val openSong = LocalOpenSong.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SongSectionTitle("Últimas veces tocada", LineIcons.history)
        // One under another on a phone; on a wide screen a grid of phone-width cards, two or three across (the iPad's
        // AdaptiveCardStack, with its same narrowest card).
        AdaptiveCards(history, minWidth = 340.dp, spacing = 12.dp) { play ->
            SongPlayCard(play, if (play.songs.isEmpty()) null else ({ opened = play }))
        }
    }
    opened?.let { play ->
        BrandSheet(onDismissRequest = { opened = null }) {
            val pick: ((SongSeed) -> Unit)? = openSong?.let { open -> { seed -> opened = null; open(seed) } }
            CompositionLocalProvider(LocalOpenSong provides pick) { PlayedSet(play, slug, close = { opened = null }) }
        }
    }
}

/** The card in one breath for TalkBack. */
private val SongPlay.spoken: String
    get() = listOfNotNull(dayLabel, ledBy, key?.takeIf { it.isNotBlank() }?.let { "tono ${Transpose.spoken(it)}" }, countLine.takeIf { songs.isNotEmpty() }).joinToString(". ")

/** One play, in [ServiceFoldedCard]'s own parts, with the key it was sung in where a service has its clock and chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SongPlayCard(play: SongPlay, open: (() -> Unit)?) {
    val tap = if (open == null) Modifier else Modifier.clickable(onClick = open)
    Column(
        Modifier
            .then(tap)
            .cardSurface(play.kind)
            .clearAndSetSemantics {
                contentDescription = play.spoken
                if (open != null) {
                    role = Role.Button
                    onClick("Abrir el set completo") { open(); true }
                }
            }
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
    ) {
        SongPlayHead(play, opens = open != null) {
            if (play.songs.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { play.songs.take(5).forEach { Cover(it.cover, 28.dp) } }
                    Text(play.countLine, style = bsBody(14), color = BS.inkMuted)
                }
            }
        }
    }
}

/** The leaf and, beside it, the day in the display face, its date with the year, the key and who led; [more] goes under. */
@Composable
private fun SongPlayHead(play: SongPlay, opens: Boolean = false, more: @Composable () -> Unit = {}) {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        DateLeaf(play.date, play.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    play.dayName.uppercase(),
                    style = bsDisplay(22, tracking = 0.02.em),
                    color = BS.ink,
                    modifier = Modifier.weight(1f).padding(top = 2.dp),
                )
                if (opens) {
                    Box(
                        Modifier.offset(4.dp, (-4).dp).size(34.dp).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.chevronRight, 15.dp, BS.inkMuted) }
                }
            }
            play.dateLine?.let { Text(it, style = bsBody(15), color = BS.inkMuted) }
            play.key?.takeIf { it.isNotBlank() }?.let {
                // Named, as on the web's page: a bare pill said «G» without saying of what.
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Tono", style = bsBody(14), color = BS.inkMuted)
                    KeyPill(it)
                }
            }
            SongPlayLeaders(play, Modifier.padding(top = 2.dp))
            more()
        }
    }
}

/** «Dirigieron Gali y Hans» beside their faces; nothing when nobody knows who led. */
@Composable
private fun SongPlayLeaders(play: SongPlay, modifier: Modifier = Modifier) {
    play.ledBy?.let { line ->
        Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FaceStack(play.faces, max = 3, size = 24.dp)
            Text(line, style = bsBody(14), color = BS.inkMuted)
        }
    }
}

/**
 * «Set completo»: every song of that day in its order, each in the key it was played in, drawn by the service card's
 * own setlist. A tap opens that song in that key; the song the person came from is marked and opens nothing. Under the
 * sheet's own bar, as on the iPhone: its title in the middle and [close] («Cerrar») at its start.
 */
@Composable
internal fun PlayedSet(play: SongPlay, slug: String?, close: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        AdminSheetBar("Set completo", leading = close?.let { "Cerrar" }, onLeading = { close?.invoke() })
        PlayedSetCard(play, slug)
    }
}

@Composable
private fun PlayedSetCard(play: SongPlay, slug: String?) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Column(Modifier.cardSurface(play.kind)) {
            Box(Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp)) { SongPlayHead(play) }
            Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
            Box(Modifier.padding(start = 20.dp, end = 16.dp, top = 20.dp, bottom = 20.dp)) {
                CompositionLocalProvider(LocalCurrentSong provides slug) { Setlist(play.songs) }
            }
        }
    }
}
