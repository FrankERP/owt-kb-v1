package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import java.time.Instant
import java.time.ZoneId

// «Actividad detallada», the member's side (MA1 D4, D8; the iPhone's MemberActivity.swift): the day ping and «abrió el
// servicio». Fire and forget for the member: a failure never shows anything, and a 403 (not in Alabanza) stops the
// sending for the rest of this launch.

/** A worship member (a super-admin counts as one): the only people whose activity the admins see. */
val Me.sharesActivity: Boolean get() = "worship" in ministries || role == "super-admin"

object MemberActivityCopy {
    const val PROFILE_LINE = "Los admins pueden ver cuándo entras, qué servicios abres, cuándo cambias tu disponibilidad y qué avisos lees y cuándo."
}

/** `POST /api/app/v1/me/activity`'s answer, as the app acts on it. */
enum class MemberActivityOutcome {
    Recorded,
    /** `403`: not a worship member. Nothing more is sent this launch. */
    NotInWorship,
    Failed;

    companion object {
        fun from(status: Int): MemberActivityOutcome = when (status) {
            in 200..299 -> Recorded
            403 -> NotInWorship
            else -> Failed
        }
    }
}

object MemberActivityBody {
    /** `{}` for the day ping, `{"opened": roleId}` for a service just opened. */
    fun encoded(opened: String?): ByteArray =
        (if (opened == null) "{}" else kotlinx.serialization.json.JsonObject(mapOf("opened" to kotlinx.serialization.json.JsonPrimitive(opened))).toString())
            .encodeToByteArray()
}

/**
 * What has been sent this launch, in memory only: the day ping at most once per CDMX calendar day, «abrió» at most once
 * per service every 30 minutes, and nothing at all after a `403`.
 */
class MemberActivityThrottle {
    var pingedDay: String? = null
        private set
    private val opened = mutableMapOf<String, Long>()
    var stopped = false
        private set

    fun takeDay(day: String): Boolean {
        if (stopped || pingedDay == day) return false
        pingedDay = day
        return true
    }

    /** A ping that failed: the next foreground on the same day tries again. */
    fun giveBackDay(day: String) {
        if (pingedDay == day) pingedDay = null
    }

    fun takeOpened(roleId: String, now: Long): Boolean {
        if (stopped || roleId.isEmpty()) return false
        val last = opened[roleId]
        if (last != null && now - last < OPENED_WINDOW_MILLIS) return false
        opened[roleId] = now
        return true
    }

    fun stop() {
        stopped = true
    }

    companion object {
        const val OPENED_WINDOW_MILLIS = 30L * 60 * 1000
        private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

        /** Today in Mexico City, `YYYY-MM-DD`, from the phone's clock. */
        fun day(now: Long): String = Instant.ofEpochMilli(now).atZone(CDMX).toLocalDate().toString()
    }
}

/**
 * The two moments, for the signed-in person. [send] posts one body; the throttle decides whether it goes. A new person
 * starts with a fresh throttle ([reset]).
 */
class MemberActivity(private val send: suspend (opened: String?) -> MemberActivityOutcome, private val now: () -> Long = System::currentTimeMillis) {
    private var throttle = MemberActivityThrottle()

    /** The CDMX day's first foreground. A failure gives the day back, so the next foreground tries again. */
    suspend fun activeDay(me: Me?) {
        if (me == null || !me.sharesActivity) return
        val day = MemberActivityThrottle.day(now())
        if (!throttle.takeDay(day)) return
        if (post(null) == MemberActivityOutcome.Failed) throttle.giveBackDay(day)
    }

    /** A service's page (or Inicio's next-service card) showed. */
    suspend fun serviceOpened(me: Me?, roleId: String) {
        if (me == null || !me.sharesActivity) return
        if (!throttle.takeOpened(roleId, now())) return
        post(roleId)
    }

    private suspend fun post(opened: String?): MemberActivityOutcome {
        val outcome = try {
            send(opened)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            MemberActivityOutcome.Failed
        }
        if (outcome == MemberActivityOutcome.NotInWorship) throttle.stop()
        return outcome
    }

    fun reset() {
        throttle = MemberActivityThrottle()
    }
}
