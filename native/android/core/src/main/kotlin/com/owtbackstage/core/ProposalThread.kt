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

    /** The same words on the three apps (the web's `STATUS_LABEL`). */
    val label: String
        get() = when (this) {
            Draft -> "Borrador"
            Pending -> "En revisión"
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

    /** `SETLIST_SONGS_MAX` (app/utils/setlistWriteRequest.ts). */
    const val SONGS_MAX = 60

    fun fits(text: String): Boolean = text.length <= NOTES_MAX
}

/**
 * The web's `app/utils/medley.ts`, ported (the iPhone's `MedleyTags`). Both are tested against
 * `native/contract/medley-normalize.json`, so the two cannot drift.
 */
object MedleyTags {
    /** The songs at [index] and `index + 1` are in one medley. */
    fun linked(tags: List<String?>, index: Int): Boolean {
        if (index < 0 || index + 1 >= tags.size) return false
        val a = tags[index] ?: return false
        return a == tags[index + 1]
    }

    /**
     * Every maximal run of two or more consecutive songs with the same tag gets a fresh tag; a lone tagged song loses
     * its tag. Called after every reorder and removal.
     */
    fun normalize(tags: List<String?>, newTag: () -> String): List<String?> {
        val result = tags.toMutableList()
        var i = 0
        while (i < result.size) {
            val tag = result[i]
            if (tag.isNullOrEmpty()) {
                result[i] = null
                i += 1
                continue
            }
            var j = i
            while (j + 1 < result.size && result[j + 1] == tag) j += 1
            if (j - i + 1 < 2) {
                result[i] = null
            } else {
                val fresh = newTag()
                for (k in i..j) result[k] = fresh
            }
            i = j + 1
        }
        return result
    }

    /**
     * The web's `toggleMedleyLink`: links the songs at [index] and `index + 1` (merging their medleys), or splits the
     * medley between them when they are already linked.
     */
    fun toggle(tags: List<String?>, index: Int, newTag: () -> String): List<String?> {
        if (index < 0 || index + 1 >= tags.size) return tags
        val next = tags.toMutableList()
        val a = next[index]
        val b = next[index + 1]
        when {
            a != null && b != null && a == b -> {
                val group = next.indices.filter { next[it] == a }
                val split = group.indexOf(index + 1).takeIf { it >= 0 } ?: group.size
                val left = group.subList(0, split)
                val right = group.subList(split, group.size)
                if (left.size < 2) for (k in left) next[k] = null
                if (right.size >= 2) {
                    val t = newTag()
                    for (k in right) next[k] = t
                } else {
                    for (k in right) next[k] = null
                }
            }
            a != null && b != null -> for (k in next.indices) if (next[k] == b) next[k] = a
            a != null -> next[index + 1] = a
            b != null -> next[index] = b
            else -> {
                val t = newTag()
                next[index] = t
                next[index + 1] = t
            }
        }
        return next
    }

    /** A new tag, unique enough within one proposal: the web uses seven random characters too. */
    fun random(): String = java.util.UUID.randomUUID().toString().replace("-", "").lowercase().take(7)
}

/**
 * What the app saw of the service's ONE shared proposal (or setlist). The server refuses a save unless it is still
 * exactly this (or, for [None], unless none exists yet). The wire: `{ state: "none" }` or `{ state: "single", id, rev }`.
 */
@Serializable(with = ObservedTargetSerializer::class)
sealed interface ObservedTarget {
    data object None : ObservedTarget
    data class Single(val id: String, val rev: String) : ObservedTarget

    val exists: Boolean get() = this is Single

    fun json(): JsonObject = when (this) {
        None -> JsonObject(mapOf("state" to JsonPrimitive("none")))
        is Single -> JsonObject(mapOf("state" to JsonPrimitive("single"), "id" to JsonPrimitive(id), "rev" to JsonPrimitive(rev)))
    }

    companion object {
        /** null for anything but the two shapes (the iPhone's decode throws). */
        fun from(element: kotlinx.serialization.json.JsonElement?): ObservedTarget? {
            val o = element as? JsonObject ?: return null
            fun text(key: String) = (o[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            return when (text("state")) {
                "none" -> None
                "single" -> {
                    val id = text("id") ?: return null
                    val rev = text("rev") ?: return null
                    Single(id, rev)
                }
                else -> null
            }
        }
    }
}

internal object ObservedTargetSerializer : kotlinx.serialization.KSerializer<ObservedTarget> {
    override val descriptor = kotlinx.serialization.json.JsonElement.serializer().descriptor

    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): ObservedTarget {
        val element = (decoder as kotlinx.serialization.json.JsonDecoder).decodeJsonElement()
        return ObservedTarget.from(element) ?: throw kotlinx.serialization.SerializationException("unknown observed state")
    }

    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: ObservedTarget) {
        (encoder as kotlinx.serialization.json.JsonEncoder).encodeJsonElement(value.json())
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
