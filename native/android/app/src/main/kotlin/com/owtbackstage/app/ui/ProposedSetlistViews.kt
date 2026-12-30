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
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AdminProposalReview
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.DecisionSheet
import com.owtbackstage.core.ProposedSetlist

// «Setlist propuesto» (the iPhone's ProposedSetlistViews.swift): on Inicio's card, in the Setlist section, the lead's
// proposal that waits on this admin, with «Aprobar» right there. Where the service has no setlist yet it stands in the
// place of «Setlist pendiente»; where it has one it goes under it and says it would replace it.
//
// It decides nothing by itself. The review is the one the proposal's page uses (core's AdminProposalReview), the sheet
// is the page's (`ProposalDecisionSheet`), and what to draw comes from core's `ProposedSetlist`, which is tested there.

/** What the card's Setlist section draws for a reviewer, and what its buttons do. */
class ProposedSetlistSlot(val model: ProposedSetlist, val main: () -> Unit, val open: () -> Unit)

/**
 * The review of [serviceId]'s waiting proposal, kept for as long as Inicio shows that service: made when a proposal
 * waits, and held after it is decided so the line the decision left stays where the admin is looking. Another day's
 * tab is another service: nothing of this one (its line, its open sheet) goes with it. Null when there is nothing to
 * draw, and then the section is the one everybody else sees.
 */
@Composable
fun rememberProposedSetlist(store: AdminProposalsStore, runner: AdminRunner, serviceId: String, hasSetlist: Boolean, open: (String) -> Unit): ProposedSetlistSlot? {
    val list by store.state.collectAsState()
    val pending = list.pendingProposal(serviceId)
    val held = remember(serviceId) { arrayOfNulls<AdminProposalReview>(1) }
    val review = remember(serviceId, pending?.id) {
        // Opened here, not in an effect: the block is in the card's first frame, with no «Setlist pendiente» before it.
        if (pending != null) AdminProposalReview(pending.id, store).also { it.open(); held[0] = it } else held[0]
    } ?: return null
    val state by review.state.collectAsState()
    var sheet by remember(review) { mutableStateOf<DecisionSheet?>(null) }
    ProposalReviewEffects(review, store, runner)
    ProposalDecisionSheet(review, state, sheet, runner) { sheet = null }
    val model = ProposedSetlist.make(state, hasSetlist)
    if (model.isEmpty) return null
    return ProposedSetlistSlot(
        model,
        main = {
            when (model.main) {
                ProposedSetlist.Main.Approve -> runner.perform({ review.openApproval() }) { sheet = it }
                ProposedSetlist.Main.Reload -> runner.act { review.reload() }
                null -> Unit
            }
        },
        open = { model.proposal?.let { open(it.id) } },
    )
}

/** The line a decision left, or what the admin must look at before deciding. Read out when it appears. */
@Composable
fun ProposedSetlistNotice(notice: ProposedSetlist.Notice) {
    Box(Modifier.announced()) {
        if (notice.warns) {
            AdminTintBox(BS.warning) { AdminLine(notice.text, LineIcons.refresh, BS.warning, size = 14) }
        } else {
            InfoBanner(notice.text, AdminIcons.info)
        }
    }
}

/**
 * The block. Drawn so it cannot be taken for the setlist: a dashed edge, «Por revisar» in words, no covers and nothing
 * to play; the songs in the muted ink, which still reads at 4.5:1 on the card. [quiet]: the section already has its
 * filled button («Ensayar el setlist»), so «Aprobar» is drawn in the accent's wash and the card keeps one.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProposedSetlistBlock(model: ProposedSetlist, main: () -> Unit, open: () -> Unit, quiet: Boolean = model.replaces) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .background(BS.ink.copy(alpha = 0.03f), shape)
            .dashedBorder(BS.ink.copy(alpha = 0.28f), 16.dp)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            // The name and «Por revisar» on one line; with a large type the label goes under the name, which stays whole.
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(6.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Text(ProposedSetlist.TITLE, style = bsBody(17, BodyWeight.Semibold), color = BS.ink)
                Row(
                    Modifier
                        .background(BS.ink.copy(alpha = 0.07f), CircleShape)
                        .border(1.dp, BS.ink.copy(alpha = 0.16f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    LineIcon(AdminIcons.hourglass, 12.dp, BS.inkMuted)
                    Text(ProposedSetlist.LABEL, style = bsLabel(12), color = BS.inkMuted, maxLines = 1)
                }
            }
            if (model.detail.isNotEmpty()) Text(model.detail, style = bsBody(14), color = BS.inkMuted)
        }
        val rows = model.rows
        if (rows.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                rows.forEach { row ->
                    row.medleyOpens?.let { size ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            LineIcon(LineIcons.link, 11.dp, BS.inkDim)
                            Text("MEDLEY · $size CANCIONES SEGUIDAS", style = bsLabel(10, 0.18f), color = BS.inkDim)
                        }
                    }
                    ProposedSongLine(row)
                }
            }
        }
        if (model.lines.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                model.lines.forEach { Text(it, style = bsBody(14), color = BS.inkMuted) }
            }
        }
        val label = model.mainLabel
        val mainButton: @Composable (Modifier) -> Unit = { modifier ->
            if (label != null) {
                if (quiet) WashButton(label, main, modifier, enabled = model.mainEnabled) else BrandButton(label, main, modifier, enabled = model.mainEnabled)
            }
        }
        // With large type the two no longer fit side by side: one over the other, each as wide as the block.
        if (label == null) {
            AdminTextButton(ProposedSetlist.OPEN, open, Modifier.defaultMinSize(minHeight = 48.dp), fill = true)
        } else if (LocalDensity.current.fontScale > 1.3f) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                mainButton(Modifier)
                AdminTextButton(ProposedSetlist.OPEN, open, Modifier.defaultMinSize(minHeight = 48.dp), fill = true)
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                mainButton(Modifier.weight(1f))
                AdminTextButton(ProposedSetlist.OPEN, open, Modifier.defaultMinSize(minHeight = 48.dp).padding(horizontal = 6.dp))
            }
        }
    }
}

/** One proposed song: its place, its title, the key it would be sung in. A medley's songs hang from one thread. */
@Composable
private fun ProposedSongLine(row: ProposedSetlist.Row) {
    val thread = BS.ink.copy(alpha = 0.22f)
    Row(
        Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {}
            .then(
                if (row.medley) {
                    Modifier
                        .drawBehind {
                            val x = 1.dp.toPx()
                            drawLine(thread, Offset(x, -4.dp.toPx()), Offset(x, size.height + 4.dp.toPx()), strokeWidth = 2.dp.toPx())
                        }
                        .padding(start = 10.dp)
                } else {
                    Modifier
                },
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("${row.number}", style = bsLabel(13, 0f), color = BS.inkDim, textAlign = TextAlign.End, modifier = Modifier.width(18.dp))
        Text(row.title, style = bsBody(16), color = BS.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(row.key, style = bsLabel(14, 0f), color = BS.key, modifier = Modifier.semantics { contentDescription = "Tono ${row.key}" })
    }
}

/** A button in the accent's wash, as tall as the filled one: the thing to do in a section whose filled button is taken. */
@Composable
private fun WashButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Box(
        modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 50.dp)
            .enabledLook(enabled)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .background(BS.accent.copy(alpha = 0.12f))
            .border(1.dp, BS.accent.copy(alpha = 0.45f), CircleShape)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = bsBody(17, BodyWeight.Semibold), color = BS.accent, textAlign = TextAlign.Center)
    }
}
