package com.owtbackstage.core

import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * What the home screen's widget says: the person's next service, or one sentence when there is none to show. Read from the
 * copy the phone already keeps to open with no signal ([LaunchSnapshot]), so the widget puts nothing more on disk and goes
 * with it when the session ends. Only published services are in it, and only this person's seat is read.
 */
sealed interface NextUp {
    data class Service(
        val id: String,
        val date: String,
        /** «Mañana». By days and never by the hour: the widget is redrawn every half hour at most. */
        val countdown: String,
        /** «11:00», after its name only when that is not the day over again: «Nochebuena · 20:00». */
        val time: String,
        /** «Tú · BGV», or «Te toca» for a seat with no name. */
        val seat: String,
        /** Said when the copy is old enough for the team to have changed without this phone knowing. */
        val note: String?,
    ) : NextUp {
        /** Where a tap opens: the address a push for this service carries ([NoticeRoute]). */
        val path: String get() = "/?service=" + URLEncoder.encode(id, "UTF-8")
        val spoken: String get() = listOfNotNull("Tu próximo servicio", countdown, ServiceDay.longLabel(date), time, seat, note).joinToString(", ")
    }

    data class Words(val text: String) : NextUp

    companion object {
        const val SIGNED_OUT = "Entra a Backstage para ver tu próximo servicio"
        const val NOT_READ = "Abre Backstage para ver tu próximo servicio"
        const val NOT_IN_WORSHIP = "Aquí aparece tu próximo servicio de Alabanza"
        const val NONE = "No tienes servicios próximos"

        private const val OLD_DAYS = 7L

        /** [kept] null: signed out, or nothing kept yet. */
        fun from(kept: LaunchSnapshot?, now: Long): NextUp {
            if (kept == null) return Words(SIGNED_OUT)
            if (kept.notInWorship) return Words(NOT_IN_WORSHIP)
            val (today, services) = kept.shownServices(AppController.cdmxDay(now)) ?: return Words(NOT_READ)
            val next = services.firstOrNull { it.isMine } ?: return Words(NONE)
            val age = kept.servicesSavedAt?.let { TimeUnit.MILLISECONDS.toDays(now - it) } ?: 0
            val weekend = next.kind == ServiceKind.Sunday || next.kind == ServiceKind.Saturday
            return Service(
                id = next.id,
                date = next.date,
                countdown = ServiceDay.countdown(today, next.date).orEmpty(),
                // The hour first: one line, and it is the name that can go without its end.
                time = next.time?.takeIf { weekend } ?: listOfNotNull(next.time, next.title).joinToString(" · "),
                seat = if (next.mySeats.isEmpty()) "Te toca" else "Tú · " + next.mySeats.joinToString(", "),
                note = if (age >= OLD_DAYS) "Actualizado hace $age días" else null,
            )
        }
    }
}
