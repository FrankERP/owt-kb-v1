package com.owtbackstage.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// The pieces of a proposal's conversation that the admin's screens share with the lead's editor (the iPhone's
// API/Proposals.swift, only what the admin side needs): the proposal status, a thread message, and what a message's
// answer means.

/** A proposal's status. The wire carries a string, so a status this build does not know never fails a list. */
enum class ProposalStatus(val wire: String) {
    Draft("draft"),
    Pending("pending"),
    Approved("approved"),
    ChangesRequested("changes_requested"),
    ;

    /** The web's `STATUS_LABEL`. */
    val label: String
        get() = when (this) {
            Draft -> "Borrador"
            Pending -> "Pendiente de revisión"
            Approved -> "Aprobada"
            ChangesRequested -> "Cambios solicitados"
        }

    companion object {
        fun from(wire: String?): ProposalStatus? = entries.firstOrNull { it.wire == wire }
    }
}

/** One message of a proposal's or a service's thread. */
@Serializable
data class ThreadMessage(
    val key: String,
    val authorName: String? = null,
    val authorRole: String? = null,
    val kind: String? = null,
    val body: String,
    val at: String? = null,
    val editedAt: String? = null,
    val mine: Boolean = false,
    /**
     * The caller may edit or delete it from the app (only an admin's own message in an open service thread, A-W2).
     * Absent on the other doors' rows: never editable.
     */
    val editable: Boolean? = null,
) {
    val id: String get() = key
}

/** `POST …/proposal-messages/{id}` and the service thread's message doors: the web composer's `{ body }`. */
object ProposalMessageBody {
    fun encoded(body: String): ByteArray = JsonObject(mapOf("body" to JsonPrimitive(body))).toString().encodeToByteArray()
}

/**
 * A message door's 200: the thread after the append (`null` when it could not be read back: keep what is shown, never
 * blank it), the revision after the append, and the one read just before.
 */
@Serializable
data class ProposalMessageResponse(
    val messages: List<ThreadMessage>? = null,
    val rev: String? = null,
    val observedRev: String? = null,
)

/** What became of one message, as the composer needs it. */
sealed interface ProposalMessageOutcome {
    data class Posted(val answer: ProposalMessageResponse) : ProposalMessageOutcome
    /** `403`: no longer allowed to write here. */
    data object Forbidden : ProposalMessageOutcome
    /** `400 thread_closed`: the service day has passed. */
    data object Closed : ProposalMessageOutcome
    /** `400 messages_full`: the thread holds its maximum. */
    data object Full : ProposalMessageOutcome
    /** Any other `400`: the server refused the text. */
    data object Invalid : ProposalMessageOutcome
    /** `404`, or a `409` other than `stale_revision`: gone or needs an admin; sending again would not help. */
    data object Refused : ProposalMessageOutcome
    /** `503`, a `409 stale_revision`, any other status, a timeout or a lost answer: it may or may not have landed. */
    data object Failed : ProposalMessageOutcome
    /** Nothing was sent: the screen could not post at that moment. The composer says nothing and keeps the text. */
    data object NotSent : ProposalMessageOutcome

    companion object {
        fun from(status: Int, body: ByteArray): ProposalMessageOutcome = when (status) {
            in 200..299 -> runCatching { BackstageJson.decodeFromString(ProposalMessageResponse.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Posted(it) } ?: Failed
            400 -> {
                val issues = WireRefusal.issues(body)
                when {
                    "thread_closed" in issues -> Closed
                    "messages_full" in issues -> Full
                    else -> Invalid
                }
            }
            403 -> Forbidden
            404 -> Refused
            409 -> if (WireRefusal.code(body) == "stale_revision") Failed else Refused
            else -> Failed
        }
    }
}

/** The server's limits, checked before sending so a 400 is never the first thing an admin hears. */
object ProposalLimits {
    /** `PROPOSAL_NOTES_MAX` (app/utils/proposalNotesLimit.ts), in UTF-16 units as JavaScript counts (as Kotlin does). */
    const val NOTES_MAX = 4000

    fun fits(text: String): Boolean = text.length <= NOTES_MAX
}

/** The web's medley links, only what a read-only list needs. */
object MedleyTags {
    /** The songs at [index] and `index + 1` are in one medley. */
    fun linked(tags: List<String?>, index: Int): Boolean {
        if (index < 0 || index + 1 >= tags.size) return false
        val a = tags[index] ?: return false
        return a == tags[index + 1]
    }
}

/** A refusal's `error` and `details.issues`, the only parts of a refusal the app branches on. */
internal object WireRefusal {
    private fun obj(body: ByteArray): JsonObject? =
        runCatching { BackstageJson.parseToJsonElement(body.decodeToString()).jsonObject }.getOrNull()

    fun code(body: ByteArray): String? = runCatching { obj(body)?.get("error")?.jsonPrimitive?.contentOrNull }.getOrNull()

    fun issues(body: ByteArray): List<String> = runCatching {
        obj(body)?.get("details")?.jsonObject?.get("issues")?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }
    }.getOrNull().orEmpty()
}
