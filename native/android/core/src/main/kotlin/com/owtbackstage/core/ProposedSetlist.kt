package com.owtbackstage.core

/**
 * «Setlist propuesto»: what the Setlist section of Inicio's card draws for someone who reviews proposals, from the same
 * review the proposal's page uses ([AdminProposalReview]). Pure, so the rules are tested without drawing:
 *
 *  - the block is there only while the review holds a `pending` proposal that is still in the list;
 *  - its songs are the ones the review holds, so the revision «Aprobar» carries is the one drawn;
 *  - no songs, no «Aprobar»; a locked proposal offers «Recargar» in its place;
 *  - the line a decision leaves ([AdminProposalReview.State.note]) outlives the block: after an approval the block is
 *    gone and the line says what happened, where the admin is looking.
 */
data class ProposedSetlist(
    /** The proposal to draw; null when there is no block. */
    val proposal: AdminProposal?,
    /** The service already has a setlist: the block goes under it and says it would replace it. */
    val replaces: Boolean,
    val notice: Notice?,
    /** The block's filled button; null with no songs to approve (only «Ver propuesta» is left). */
    val main: Main?,
    val mainEnabled: Boolean,
) {
    /** One line over the block. [warns]: something the admin must look at, not a result. */
    data class Notice(val text: String, val warns: Boolean)

    enum class Main { Approve, Reload }

    /** One proposed song: its place, its title and the key it would be sung in. */
    data class Row(
        val number: Int,
        val title: String,
        val key: String,
        /** Part of a medley. */
        val medley: Boolean,
        /** How many songs the medley has, on its first song only. */
        val medleyOpens: Int?,
    )

    /** «De Anel · 4 canciones». */
    val detail: String get() = proposal?.pendingReviewDetail.orEmpty()

    val rows: List<Row>
        get() {
            val songs = proposal?.songs ?: return emptyList()
            val tags = songs.map { it.medleyTag }
            return songs.mapIndexed { index, song ->
                val before = MedleyTags.linked(tags, index - 1)
                val after = MedleyTags.linked(tags, index)
                var size = 1
                while (MedleyTags.linked(tags, index + size - 1)) size++
                Row(index + 1, song.title, AdminProposalCopy.sheetKey(song.playKey), before || after, if (after && !before) size else null)
            }
        }

    /** What approving also does, said before the buttons: nothing is approved without having been named. */
    val lines: List<String>
        get() {
            val shown = proposal ?: return emptyList()
            return listOfNotNull(
                NO_SONGS.takeIf { shown.songs.isEmpty() },
                REPLACES.takeIf { replaces && shown.songs.isNotEmpty() },
                WITH_PASTOR.takeIf { !shown.pastorMessage.isNullOrBlank() },
                WITH_TEAM.takeIf { !shown.teamNotes.isNullOrBlank() },
            )
        }

    val mainLabel: String?
        get() = when (main) {
            Main.Approve -> AdminProposalCopy.APPROVE
            Main.Reload -> AdminProposalCopy.RELOAD
            null -> null
        }

    /** Nothing to draw: the section is the one everybody else sees. */
    val isEmpty: Boolean get() = proposal == null && notice == null

    companion object {
        const val TITLE = "Setlist propuesto"
        const val LABEL = "Por revisar"
        const val OPEN = "Ver propuesta"
        const val REPLACES = "Si la apruebas, reemplaza al setlist de arriba."
        const val WITH_PASTOR = "Incluye un mensaje del pastor."
        const val WITH_TEAM = "Incluye un mensaje para el equipo."
        const val NO_SONGS = "Todavía no tiene canciones."

        private val warnings = setOf(AdminProposalCopy.MOVED, AdminProposalCopy.NO_LONGER_ADMIN, AdminProposalCopy.MISSING)

        /** [state]: the review of this service's proposal, null when none was ever waiting. [hasSetlist]: the service's own. */
        fun make(state: AdminProposalReview.State?, hasSetlist: Boolean): ProposedSetlist {
            val shown = state?.review?.takeIf { !it.gone && !it.archived && it.status == ProposalStatus.Pending }
            val note = state?.note
            val notice = when {
                note != null -> Notice(note, warns = note in warnings)
                shown == null -> null
                shown.locked -> Notice(
                    if (shown.lockReason == ProposalDecisionOutcome.Blocked) AdminProposalCopy.LOCK_BLOCKED_BODY else AdminProposalCopy.LOCK_CONFLICT_BODY,
                    warns = true,
                )
                // A read changed the songs or the notes under the card: the new ones are already drawn.
                !shown.changeSeen -> Notice(AdminProposalCopy.MOVED, warns = true)
                else -> null
            }
            val main = when {
                shown == null -> null
                shown.locked -> Main.Reload
                shown.proposal.songs.isEmpty() -> null
                else -> Main.Approve
            }
            val reloading = state?.reloading == true
            val enabled = shown != null && !reloading && when (main) {
                null -> false
                Main.Reload -> shown.canApply
                // The tap itself says the change was seen ([AdminProposalReview.openApproval]); every other rule holds.
                Main.Approve -> shown.copy().also { it.acknowledgeChange() }.canDecide(ProposalAction.Approve)
            }
            return ProposedSetlist(shown?.proposal, replaces = hasSetlist, notice = notice, main = main, mainEnabled = enabled)
        }
    }
}
