package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.SongPlay

/** «Últimas veces tocada», the web song sheet's rows: the day in full, who led under it, the key it was played in. */
@Composable
internal fun SongHistorySection(history: List<SongPlay>) {
    Column {
        SongSectionTitle("Últimas veces tocada", LineIcons.history, Modifier.padding(bottom = 6.dp))
        history.forEachIndexed { index, play ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .padding(vertical = 8.dp)
                    .clearAndSetSemantics {
                        contentDescription = listOfNotNull(play.dayLabel, play.ledBy, play.key?.let { "tono $it" }).joinToString(". ")
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(play.dayLabel, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    // No names stored: only the date, never a guess.
                    play.ledBy?.let { Text(it, style = bsBody(14), color = BS.inkMuted) }
                }
                play.key?.takeIf { it.isNotBlank() }?.let { KeyPill(it) }
            }
        }
    }
}
