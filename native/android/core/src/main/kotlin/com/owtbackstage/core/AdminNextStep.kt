package com.owtbackstage.core

/**
 * The one sentence at the top of «Admin»: what this admin should do next, from what the tab has already read (the iPhone's
 * and the web's `adminNextStep`). The first that applies wins, and nothing is said until every fact is known, so «Todo al
 * día» is never a guess.
 */
sealed interface AdminNextStep {
    /** Services of the next two weeks still unpublished: how many, and their months («enero»), in order. */
    data class Publish(val count: Int, val months: List<String>) : AdminNextStep
    /** Proposals waiting for a review, and the one whose service comes first. */
    data class Review(val count: Int, val first: String) : AdminNextStep
    /** Next month has no service yet, not even a draft («Enero»). */
    data class Plan(val month: String) : AdminNextStep
    data object Done : AdminNextStep

    val sentence: String
        get() = when (this) {
            is Publish -> if (count == 1) "Falta por publicar 1 servicio de ${joinNames(months)}" else "Faltan por publicar $count servicios de ${joinNames(months)}"
            is Review -> if (count == 1) "1 propuesta espera tu revisión" else "$count propuestas esperan tu revisión"
            is Plan -> "$month todavía no tiene servicios"
            Done -> "Todo al día"
        }

    /** Its one button; none when there is nothing to do. */
    val action: String?
        get() = when (this) {
            is Publish -> "Ver y publicar"
            is Review -> "Revisar"
            is Plan -> "Generar mes"
            Done -> null
        }

    companion object {
        const val DAYS_AHEAD = 14

        /** From this day of the month on, an empty next month is worth saying. */
        const val PLANNING_DAY = 15

        /**
         * [drafts] and [services] are every unpublished and published service from today on (95 days, so all of next
         * month); null while they are not read. [services] stays null for an admin outside Alabanza: an empty month then
         * cannot be told from one nobody read, and past the first two steps nothing is said.
         */
        fun of(today: String, drafts: List<DraftService>?, proposals: List<AdminProposal>?, services: List<AppService>?): AdminNextStep? {
            if (drafts == null || proposals == null) return null
            val soon = drafts.map { it.date }.filter { (ServiceDay.daysBetween(today, it) ?: -1) in 0..DAYS_AHEAD }.sorted()
            if (soon.isNotEmpty()) return Publish(soon.size, soon.map { CalendarMath.monthName(it.take(7)).lowercase() }.distinct())
            val waiting = proposals.filter { it.proposalStatus == ProposalStatus.Pending }
            waiting.minByOrNull { it.service.date }?.let { return Review(waiting.size, it.id) }
            if (services == null) return null
            val next = CalendarMath.addMonths(today.take(7), 1)
            val begun = (services.map { it.date } + drafts.map { it.date }).any { it.startsWith(next) }
            val day = today.takeLast(2).toIntOrNull() ?: 0
            return if (!begun && day >= PLANNING_DAY) Plan(CalendarMath.monthName(next)) else Done
        }
    }
}
