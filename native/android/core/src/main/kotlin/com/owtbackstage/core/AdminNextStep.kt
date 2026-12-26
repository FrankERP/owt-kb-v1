package com.owtbackstage.core

/**
 * The one sentence at the top of «Admin»: what this admin should do next, from what the tab has already read (the iPhone's
 * and the web's `adminNextStep`). The first that applies wins, and nothing is said from a read that is missing or more than
 * ten minutes old, so «Todo al día» is never a guess.
 */
sealed interface AdminNextStep {
    /**
     * Something of the next two weeks is still unpublished. The two weeks say when to speak; [count] is every draft of those
     * [months] («enero»), in order, which is what its button shows.
     */
    data class Publish(val count: Int, val months: List<String>) : AdminNextStep
    /** Proposals waiting for a review, and the one whose service comes first. */
    data class Review(val count: Int, val first: String) : AdminNextStep
    /** Next month (`YYYY-MM`) has no service yet, not even a draft. */
    data class Plan(val month: String) : AdminNextStep
    data object Done : AdminNextStep

    val sentence: String
        get() = when (this) {
            is Publish -> if (count == 1) "Falta por publicar 1 servicio de ${joinNames(months)}" else "Faltan por publicar $count servicios de ${joinNames(months)}"
            is Review -> if (count == 1) "1 propuesta espera tu revisión" else "$count propuestas esperan tu revisión"
            is Plan -> "${CalendarMath.monthName(month)} todavía no tiene servicios"
            Done -> "Todo al día"
        }

    /** Its one button; none when there is nothing to do. */
    val action: String?
        get() = when (this) {
            is Publish -> "Ver y publicar"
            is Review -> "Revisar"
            is Plan -> "Planear ${CalendarMath.monthName(month).lowercase()}"
            Done -> null
        }

    companion object {
        const val DAYS_AHEAD = 14

        /** From this day of the month on, an empty next month is worth saying. */
        const val PLANNING_DAY = 15

        /** A read older than this says nothing: someone else may have published, or answered, since. */
        const val FRESH_MILLIS = AppController.STALE_AFTER_MILLIS

        fun fresh(readAt: Long?, now: Long): Boolean = readAt != null && now - readAt <= FRESH_MILLIS

        /** [of], from the tab's stores at [now]: a read that is old, or older than a publish, counts as not read. */
        fun from(
            now: Long,
            today: String,
            drafts: DraftServicesState,
            proposals: AdminProposalsState,
            services: List<AppService>?,
            servicesReadAt: Long?,
            clear: Boolean,
        ): AdminNextStep? = of(
            today,
            drafts.services.takeIf { fresh(drafts.readAt, now) && drafts.seenChanges == drafts.publicationChanges },
            proposals.proposals.takeIf { fresh(proposals.readAt, now) },
            services.takeIf { fresh(servicesReadAt, now) },
            clear,
        )

        /**
         * [drafts] and [services] are every unpublished and published service from today on (95 days, so all of next
         * month); null while they are not read. [services] stays null for an admin outside Alabanza: an empty month then
         * cannot be told from one nobody read, and past the first two steps nothing is said.
         *
         * [clear]: nothing else on the same screen waits for a look ([AdminOptionsCopy.clear]). «Todo al día» needs it, and
         * no draft of any date either; in between, no sentence at all.
         */
        fun of(today: String, drafts: List<DraftService>?, proposals: List<AdminProposal>?, services: List<AppService>?, clear: Boolean): AdminNextStep? {
            if (drafts == null || proposals == null) return null
            val months = drafts.map { it.date }.filter { (ServiceDay.daysBetween(today, it) ?: -1) in 0..DAYS_AHEAD }.map { it.take(7) }.distinct().sorted()
            if (months.isNotEmpty()) {
                val count = drafts.count { it.date.take(7) in months && it.date.take(10) >= today }
                return Publish(count, months.map { CalendarMath.monthName(it).lowercase() })
            }
            val waiting = proposals.filter { it.proposalStatus == ProposalStatus.Pending }
            waiting.minByOrNull { it.service.date }?.let { return Review(waiting.size, it.id) }
            if (services == null) return null
            val next = CalendarMath.addMonths(today.take(7), 1)
            val begun = (services.map { it.date } + drafts.map { it.date }).any { it.startsWith(next) }
            val day = today.takeLast(2).toIntOrNull() ?: 0
            return when {
                !begun && day >= PLANNING_DAY -> Plan(next)
                drafts.isEmpty() && clear -> Done
                else -> null
            }
        }
    }
}
