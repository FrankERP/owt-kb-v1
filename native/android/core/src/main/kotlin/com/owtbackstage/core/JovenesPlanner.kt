package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// «Planear Jóvenes» (J2a), the iPhone's API/JovenesPlanner.swift ported: the month (`GET /api/app/v1/jovenes/planner`),
// one meeting by token (`GET …/meetings/{token}`, J1's body shape, so a draft opens), the program
// (`GET|PATCH …/meetings/{token}/program`) and the meeting writes (`POST …/meetings`, `PATCH|DELETE …/meetings/{token}`).
// The phone sends the web's FORM with people as tokens; the door turns them back and builds the body with the web's own
// functions (D4). The checks below are the web's, run before sending only to say what is wrong sooner; the door runs them
// again (`native/contract/jovenes-planner-cases.json` pins them). Held in memory only (D8).

/** The writers' JSON: every key is sent, `null` included (the doors want exact keys, D4). */
internal val PlannerWireJson: Json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = true
    encodeDefaults = true
}

// The wire (D2)

/** Who a meeting is for, as stored: `ministry` (Todo Jóvenes) or `groups` with their ids. */
@Serializable
data class PlannerAudience(val kind: String, val groups: List<String>? = null) {
    val isWide: Boolean get() = kind == "ministry"
    /** The colour keys of the rail, in order (J1's tones). */
    val keys: List<String> get() = if (isWide) listOf("ministry") else groups.orEmpty()
}

/** A seat slot of the Saturday form: a token, or a typed name; `storedName` only draws «(ya no está en Jóvenes)». */
@Serializable
data class PlannerPick(
    val key: String? = null,
    val member: String? = null,
    val name: String? = null,
    val storedName: String? = null,
) {
    /** Typed mode: a name (possibly empty while typing) and no member. */
    val isTyped: Boolean get() = name != null

    /** The picker's answer applied (the iPhone's Saturday sheet). */
    fun picked(choice: PlannerChoice): PlannerPick = when (choice) {
        PlannerChoice.Nobody -> copy(member = null, name = null)
        is PlannerChoice.Member -> copy(member = choice.token, name = null)
        PlannerChoice.Typed -> copy(member = null, name = name ?: "")
    }

    companion object {
        val EMPTY = PlannerPick()
    }
}

/** The form's four columns (the web's `SATURDAY_PICKS`): a second «comparte» is optional. */
enum class PlannerPickRole(val label: String) {
    Encargado("Encargado"),
    Apoyo("Apoyo"),
    Comparte("Quién comparte"),
    Comparte2("Quién comparte (segundo, opcional)"),
}

@Serializable
data class PlannerPicks(
    val encargado: PlannerPick = PlannerPick(),
    val apoyo: PlannerPick = PlannerPick(),
    val comparte: PlannerPick = PlannerPick(),
    val comparte2: PlannerPick = PlannerPick(),
) {
    operator fun get(role: PlannerPickRole): PlannerPick = when (role) {
        PlannerPickRole.Encargado -> encargado
        PlannerPickRole.Apoyo -> apoyo
        PlannerPickRole.Comparte -> comparte
        PlannerPickRole.Comparte2 -> comparte2
    }

    fun with(role: PlannerPickRole, pick: PlannerPick): PlannerPicks = when (role) {
        PlannerPickRole.Encargado -> copy(encargado = pick)
        PlannerPickRole.Apoyo -> copy(apoyo = pick)
        PlannerPickRole.Comparte -> copy(comparte = pick)
        PlannerPickRole.Comparte2 -> copy(comparte2 = pick)
    }
}

/** A seat the four columns do not show (a third «comparte», a role the web added later): carried untouched. */
@Serializable
data class PlannerExtra(
    val key: String,
    val role: String,
    val member: String? = null,
    val name: String? = null,
    val storedName: String? = null,
)

/** The web's `SaturdayForm` with tokens: a whole-ministry meeting. */
@Serializable
data class PlannerSaturdayForm(
    /** The stored kind (`saturday`, or `ministry` for a board on another day); `saturday` for a new one. */
    val kind: String = "saturday",
    val date: String = "",
    val time: String = "",
    val arrival: String = "",
    val title: String = "",
    val place: String = "",
    val notes: String = "",
    val published: Boolean = false,
    val picks: PlannerPicks = PlannerPicks(),
    val extra: List<PlannerExtra> = emptyList(),
)

/** The web's `GroupEventForm`: one to three groups, no people. */
@Serializable
data class PlannerGroupForm(
    val date: String = "",
    val time: String = "",
    val title: String = "",
    val place: String = "",
    val notes: String = "",
    val groups: List<String> = emptyList(),
    val published: Boolean = false,
)

/** The form a card opens with, or a write sends. */
sealed interface PlannerForm {
    data class Saturday(val form: PlannerSaturdayForm) : PlannerForm
    data class Group(val form: PlannerGroupForm) : PlannerForm

    /** The door's `kind` (D4): which of the web's two forms this is. */
    val doorKind: String get() = when (this) {
        is Saturday -> "saturday"
        is Group -> "group"
    }

    val date: String get() = when (this) {
        is Saturday -> form.date
        is Group -> form.date
    }

    fun json(): JsonElement = when (this) {
        is Saturday -> PlannerWireJson.encodeToJsonElement(PlannerSaturdayForm.serializer(), form)
        is Group -> PlannerWireJson.encodeToJsonElement(PlannerGroupForm.serializer(), form)
    }
}

@Serializable
data class PlannerFace(val name: String, val photo: String? = null)

/** One of the three Saturday columns as the web's card draws it. */
@Serializable
data class PlannerColumn(val role: String, val label: String, val names: List<String> = emptyList(), val face: PlannerFace? = null)

/** A meeting on the planner (D2). A whole-ministry meeting carries the Saturday form, any other the group form. */
@Serializable(with = PlannerCardSerializer::class)
data class PlannerCard(
    val token: String,
    val rev: String? = null,
    val date: String,
    val heading: String,
    val published: Boolean = false,
    val time: String? = null,
    val arrival: String? = null,
    val place: String? = null,
    val notes: String? = null,
    val audience: PlannerAudience? = null,
    val kind: String? = null,
    /** The three Saturday columns (whole-ministry cards only). */
    val columns: List<PlannerColumn> = emptyList(),
    /** Admins, Saturday cards only: the assigned people who marked the date. */
    val awayNames: List<String> = emptyList(),
    /** A shared meeting's creator («Creada por …»); null otherwise. */
    val createdByName: String? = null,
    val createdByMe: Boolean = false,
    val canEdit: Boolean = false,
    val form: PlannerForm,
) {
    val isWide: Boolean get() = audience?.isWide == true
    val isJoint: Boolean get() = audience?.kind == "groups" && (audience.groups?.size ?: 0) > 1
    val railKeys: List<String> get() = audience?.keys.orEmpty()
}

@Serializable
private data class PlannerCardWire(
    val token: String,
    val rev: String? = null,
    val date: String,
    val heading: String,
    val published: Boolean = false,
    val time: String? = null,
    val arrival: String? = null,
    val place: String? = null,
    val notes: String? = null,
    val audience: PlannerAudience? = null,
    val kind: String? = null,
    val columns: List<PlannerColumn> = emptyList(),
    val awayNames: List<String> = emptyList(),
    val createdByName: String? = null,
    val createdByMe: Boolean = false,
    val canEdit: Boolean = false,
    val form: JsonElement = JsonNull,
)

object PlannerCardSerializer : KSerializer<PlannerCard> {
    override val descriptor: SerialDescriptor = PlannerCardWire.serializer().descriptor

    override fun deserialize(decoder: Decoder): PlannerCard {
        val w = decoder.decodeSerializableValue(PlannerCardWire.serializer())
        // The server's `cardOf`: the Saturday form on a whole-ministry meeting, the group form on any other.
        val form = if (w.audience?.isWide == true) {
            PlannerForm.Saturday(BackstageJson.decodeFromJsonElement(PlannerSaturdayForm.serializer(), w.form))
        } else {
            PlannerForm.Group(BackstageJson.decodeFromJsonElement(PlannerGroupForm.serializer(), w.form))
        }
        return PlannerCard(
            w.token, w.rev, w.date, w.heading, w.published, w.time, w.arrival, w.place, w.notes, w.audience, w.kind,
            w.columns, w.awayNames, w.createdByName, w.createdByMe, w.canEdit, form,
        )
    }

    override fun serialize(encoder: Encoder, value: PlannerCard) {
        val wire = PlannerCardWire(
            value.token, value.rev, value.date, value.heading, value.published, value.time, value.arrival, value.place, value.notes,
            value.audience, value.kind, value.columns, value.awayNames, value.createdByName, value.createdByMe, value.canEdit, value.form.json(),
        )
        encoder.encodeSerializableValue(PlannerCardWire.serializer(), wire)
    }
}

/**
 * A Jóvenes member the pickers offer. On the planner `away` crosses only to a Jóvenes admin; on «Clases» it follows the
 * web's audience (a leader gets the group they lead; ADR-0090 addenda).
 */
@Serializable
data class PlannerPerson(val token: String, val name: String, val groups: List<String> = emptyList(), val away: List<String>? = null) {
    /** The web's `isAway`: this person marked that day (dates only, never why). */
    fun isAway(on: String?): Boolean = on != null && away?.contains(on) == true
}

@Serializable
data class PlannerTitle(val name: String, val year: String)

@Serializable
data class PlannerLedePart(val text: String, val strong: Boolean = false)

@Serializable
data class PlannerGroupName(val id: String, val name: String, val monogram: String = "")

/** Who is looking, as the buttons need it (cosmetic: the writer decides again). */
@Serializable
data class PlannerViewer(
    val isManager: Boolean = false,
    val canCreateGroup: Boolean = false,
    val led: List<String> = emptyList(),
    val groups: List<PlannerGroupName> = emptyList(),
)

@Serializable
data class PlannerSaturday(val date: String, val meetings: List<PlannerCard> = emptyList())

@Serializable
data class PlannerMapEntry(val date: String, val audience: PlannerAudience? = null, val published: Boolean = false)

/** The planner's month (D1, D2). */
@Serializable
data class PlannerBody(
    val month: String,
    val title: PlannerTitle,
    val lede: List<PlannerLedePart> = emptyList(),
    val today: String,
    val prev: String,
    val next: String,
    val viewer: PlannerViewer = PlannerViewer(),
    val saturdays: List<PlannerSaturday> = emptyList(),
    val groupMeetings: List<PlannerCard> = emptyList(),
    val map: List<PlannerMapEntry> = emptyList(),
    val whatsapp: String = "",
    val people: List<PlannerPerson> = emptyList(),
    val newSaturday: PlannerSaturdayForm = PlannerSaturdayForm(),
    val newGroup: PlannerGroupForm = PlannerGroupForm(),
    /** The web's «Clases» link; unused on the phone since J2b (kept: the server still sends it for older builds). */
    val classesHref: String = "",
) {
    /** The default date of «Nueva reunión» (the server's: today in this month, else its first day). */
    val defaultDate: String get() = newSaturday.date

    /** A day of this month that already has a whole-ministry meeting (the sheet's «Ya hay una reunión ese día»). */
    fun hasWideMeeting(on: String): Boolean = saturdays.any { it.date == on && it.meetings.isNotEmpty() }

    fun groupName(id: String): String = viewer.groups.firstOrNull { it.id == id }?.name ?: id

    /** The audience as J1's chips draw it (a dot in its colour, the monogram beside a group's name, ADR-0086). */
    fun badges(audience: PlannerAudience?): List<JovenesAudience> {
        if (audience == null) return emptyList()
        if (audience.isWide) return listOf(JovenesAudience("ministry", "Todo Jóvenes", null))
        return audience.groups.orEmpty().map { id ->
            val g = viewer.groups.firstOrNull { it.id == id }
            JovenesAudience(id, g?.name ?: id, g?.monogram)
        }
    }
}

/**
 * A program line (the web's `LineForm`, people as tokens). A keyed part line carries what its responsable wrote (`note`,
 * `music`, `helpers`) untouched: the phone never edits those here (ADR-0089).
 */
@Serializable
data class PlannerLine(
    val key: String? = null,
    val label: String = "",
    val part: String? = null,
    val member: String? = null,
    val member2: String? = null,
    val note: String = "",
    val music: String? = null,
    val helpers: String = "",
    val storedName: String? = null,
    val storedName2: String? = null,
) {
    companion object {
        /** A new free line («Agregar línea»). */
        fun blank(): PlannerLine = PlannerLine()
    }
}

/**
 * A part line's spec, from the server's one table: how many people it takes (0 = Plática, given by «Comparte») and what
 * its responsable already filled, in the web's words.
 */
@Serializable
data class PlannerPartSpec(val part: String, val people: Int = 1, val filled: String? = null)

/**
 * One step of «Orden del programa» (ADR-0104): `part-<id>`, Alabanza included, or `line-<i>` for the free line at `i` of
 * `lines`.
 */
@Serializable
data class PlannerStep(val ref: String, val label: String = "")

/** The program read (D3). */
@Serializable
data class PlannerProgram(
    val token: String,
    val rev: String? = null,
    val date: String,
    val dayTitle: String = "",
    val name: String? = null,
    val lines: List<PlannerLine> = emptyList(),
    val parts: List<PlannerPartSpec> = emptyList(),
    /** Every step in the meeting's order; null from a server that does not know it, and then no order is shown or sent. */
    val steps: List<PlannerStep>? = null,
    val speakers: List<String> = emptyList(),
    val people: List<PlannerPerson> = emptyList(),
    val max: Int = 20,
) {
    fun spec(part: String?): PlannerPartSpec? = part?.let { p -> parts.firstOrNull { it.part == p } }
}

// Outcomes (D5)

private fun JsonObject?.str(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

internal fun jsonObjectOf(body: ByteArray): JsonObject? =
    runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject

/** A read: the body, or why not. */
sealed interface PlannerRead<out T> {
    data class Loaded<T>(val body: T) : PlannerRead<T>
    /** 404 `gone`: the meeting is not there for this reader on that date. */
    data object Gone : PlannerRead<Nothing>
    /** 403 `not_allowed`: not this reader's to edit or plan, in the server's words. */
    data class NotAllowed(val line: String) : PlannerRead<Nothing>
    /** The guard's 403 or the rollout's 404: Jóvenes (or planning) is no longer this account's. */
    data object Unavailable : PlannerRead<Nothing>
    /** 503, offline, or an answer the app cannot read. */
    data object Failed : PlannerRead<Nothing>

    companion object {
        fun <T> from(status: Int, body: ByteArray, deserializer: KSerializer<T>): PlannerRead<T> {
            val error = jsonObjectOf(body)
            return when (status) {
                200 -> try {
                    Loaded(BackstageJson.decodeFromString(deserializer, body.decodeToString()))
                } catch (e: Exception) {
                    Failed
                }
                404 -> if (error.str("error") == "gone") Gone else Unavailable
                403 -> if (error.str("error") == "not_allowed") NotAllowed(error.str("message")?.trim().orEmpty().ifEmpty { PlannerCopy.NOT_ALLOWED }) else Unavailable
                else -> Failed
            }
        }
    }
}

/** The by-token meeting read (J2a D3b) in J1's terms: `gone` aside, the member page's own read. */
fun PlannerRead<JovenesBody>.asCalendarRead(): CalendarRead<JovenesBody> = when (this) {
    is PlannerRead.Loaded -> CalendarRead.Loaded(body)
    PlannerRead.Gone, PlannerRead.Failed -> CalendarRead.Failed
    is PlannerRead.NotAllowed, PlannerRead.Unavailable -> CalendarRead.NoAccess
}

/** A write's answer (D5's table). */
sealed interface PlannerWrite {
    /** Stored; the answered revision. */
    data class Saved(val rev: String?) : PlannerWrite
    /** 409 `already_created`: a create repeated with the same token (never «creada»). */
    data object AlreadyCreated : PlannerWrite
    /** 409 `stale`: the meeting changed since the form opened. */
    data object Stale : PlannerWrite
    /** 404 `gone`: the meeting is not there for this reader. */
    data object Gone : PlannerWrite
    /** A writer's 403, in its words: stays in the sheet. */
    data class NotAllowed(val line: String) : PlannerWrite
    /** 400: the door's or the writer's Spanish. */
    data class Refused(val line: String) : PlannerWrite
    /** The guard's 403 or the rollout's 404: Jóvenes is no longer this account's. */
    data object NoAccess : PlannerWrite
    /** The guard's (or the door's own read's) 503 before any write: nothing ran. */
    data object NotRun : PlannerWrite
    /** The answer was lost or the writer threw: it may have landed. Never repeated blindly. */
    data object Unknown : PlannerWrite

    companion object {
        fun from(status: Int, body: ByteArray): PlannerWrite {
            val obj = jsonObjectOf(body)
            if (status in 200..299) {
                if ((obj?.get("ok") as? JsonPrimitive)?.booleanOrNull != true) return Unknown
                val rev = obj["rev"]
                if (rev != null && rev !is JsonNull && (rev as? JsonPrimitive)?.isString != true) return Unknown
                return Saved(obj.str("rev"))
            }
            val message = obj.str("message")?.trim().orEmpty()
            val error = obj.str("error")
            return when (status) {
                409 -> if (error == "already_created") AlreadyCreated else Stale
                404 -> if (error == "gone") Gone else NoAccess
                403 -> if (error == "not_allowed") NotAllowed(message.ifEmpty { PlannerCopy.NOT_ALLOWED }) else NoAccess
                400 -> Refused(message.ifEmpty { PlannerCopy.NOT_SAVED })
                503 -> if (error == "temporarily_unavailable") NotRun else Unknown
                else -> Unknown
            }
        }
    }
}

// Request bodies (D4)

data class PlannerCreateBody(val token: String, val kind: String, val form: PlannerForm) {
    /** The token lower-case: the door's schema takes only `^[0-9a-f-]{36}$`. */
    constructor(token: String, form: PlannerForm) : this(token.lowercase(), form.doorKind, form)

    fun encoded(): ByteArray = JsonObject(mapOf("token" to JsonPrimitive(token), "kind" to JsonPrimitive(kind), "form" to form.json())).toString().encodeToByteArray()
}

data class PlannerUpdateBody(
    val rev: String,
    /** The stored meeting's date (the door reads that day to find it), never the form's new one. */
    val seenDate: String,
    val kind: String,
    val form: PlannerForm,
) {
    constructor(rev: String, seenDate: String, form: PlannerForm) : this(rev, seenDate, form.doorKind, form)

    fun encoded(): ByteArray = JsonObject(
        mapOf("rev" to JsonPrimitive(rev), "seenDate" to JsonPrimitive(seenDate), "kind" to JsonPrimitive(kind), "form" to form.json()),
    ).toString().encodeToByteArray()
}

data class PlannerDeleteBody(val rev: String) {
    fun encoded(): ByteArray = JsonObject(mapOf("rev" to JsonPrimitive(rev))).toString().encodeToByteArray()
}

/** [order]: the steps' refs, first to last; left out when null. */
data class PlannerProgramBody(val rev: String, val seenDate: String, val lines: List<PlannerLine>, val order: List<String>? = null) {
    fun encoded(): ByteArray = JsonObject(
        buildMap {
            put("rev", JsonPrimitive(rev))
            put("seenDate", JsonPrimitive(seenDate))
            put("lines", JsonArray(lines.map { PlannerWireJson.encodeToJsonElement(PlannerLine.serializer(), it) }))
            if (order != null) put("order", JsonArray(order.map { JsonPrimitive(it) }))
        },
    ).toString().encodeToByteArray()
}

/** One planner write, as a controller hands it to the client (one entry point, one session rule). */
sealed interface PlannerWriteRequest {
    data class Create(val body: PlannerCreateBody) : PlannerWriteRequest
    data class Update(val token: String, val body: PlannerUpdateBody) : PlannerWriteRequest
    data class Delete(val token: String, val body: PlannerDeleteBody) : PlannerWriteRequest
    data class Program(val token: String, val body: PlannerProgramBody) : PlannerWriteRequest
}

// The web's checks (D9: `jovenes-planner-cases.json`)

object PlannerChecks {
    /** JavaScript's `\d`: ASCII digits only. */
    private fun digits(s: String): Boolean = s.isNotEmpty() && s.all { it in '0'..'9' }

    /** `isServiceTime`: `^([01]\d|2[0-3]):[0-5]\d$`. */
    fun isClock(v: String): Boolean {
        val p = v.split(":")
        if (p.size != 2 || p[0].length != 2 || p[1].length != 2 || !digits(p[0]) || !digits(p[1])) return false
        return p[0].toInt() <= 23 && p[1].toInt() <= 59
    }

    private fun dayShaped(v: String): Boolean {
        val p = v.split("-")
        return p.size == 3 && p[0].length == 4 && p[1].length == 2 && p[2].length == 2 && p.all(::digits)
    }

    /** `isIsoDay`: `YYYY-MM-DD` and a real calendar day. */
    fun isIsoDay(v: String): Boolean = dayShaped(v) && DayMath.isRealDay(v)

    private fun timeProblem(value: String, label: String, example: String): String? {
        val v = JovenesText.trim(value)
        return if (v.isNotEmpty() && !isClock(v)) "$label debe ser HH:mm (por ejemplo $example)." else null
    }

    /** The web's `saturdayProblem`. */
    fun saturdayProblem(date: String, time: String, arrival: String): String? {
        if (!isIsoDay(date)) return "Elige la fecha."
        return timeProblem(time, "La hora", "18:10") ?: timeProblem(arrival, "La llegada", "18:10")
    }

    /** The web's `groupEventProblem`. */
    fun groupEventProblem(form: PlannerGroupForm, isManager: Boolean, led: List<String>): String? {
        if (!dayShaped(form.date)) return "Elige la fecha."
        if (form.groups.isEmpty()) return "Elige al menos un grupo."
        if (form.groups.size > 3) return "Elige hasta tres grupos; para todos, usa una reunión de todo Jóvenes."
        if (!isManager && form.groups.none { it in led }) return "Incluye uno de los grupos que lideras."
        return timeProblem(form.time, "La hora", "19:30")
    }

    /** The web's `canEditGroupEvent` on a groups audience. */
    fun canEditGroup(groups: List<String>, createdByMe: Boolean, isManager: Boolean, led: List<String>): Boolean {
        if (isManager) return true
        if (groups.isEmpty()) return false
        if (groups.size == 1) return groups[0] in led
        return createdByMe && groups.any { it in led }
    }

    /** The web's `editLosesAccess`: this edit would leave a leader unable to edit the meeting again. */
    fun editLosesAccess(stored: List<String>?, createdByMe: Boolean, groups: List<String>, isManager: Boolean, led: List<String>): Boolean {
        if (stored == null || isManager) return false
        return canEditGroup(stored, createdByMe, false, led) && !canEditGroup(groups, createdByMe, false, led)
    }

    /** `isSaturday` (a date-only weekday). */
    fun isSaturday(date: String): Boolean = isIsoDay(date) && ServiceDay.weekday(date) == "sábado"

    /** The program editor's one check before sending: the same person twice on one part. */
    fun twice(lines: List<PlannerLine>): String? {
        val line = lines.firstOrNull { it.part != null && it.member != null && it.member == it.member2 } ?: return null
        return "${line.label}: elige a dos personas distintas, o deja la segunda sin asignar."
    }
}

/** What the program editor does with its steps: the web's `programOrder.ts`, over the same cases (`jovenes-planner-cases.json`). */
object ProgramOrder {
    fun ref(line: Int): String = "line-$line"

    /** The place in `lines` a free line's ref names; null for a fixed part. */
    fun line(ref: String): Int? = if (ref.startsWith("line-")) ref.removePrefix("line-").toIntOrNull() else null

    /** The steps as the program came: the server's, or only the free lines when it sent none. */
    fun opened(program: PlannerProgram): List<String> =
        program.steps?.map { it.ref } ?: program.lines.indices.filter { program.lines[it].part == null }.map(::ref)

    /** The step at [from] goes to stand at [to]; the ones between make room. A place outside the list changes nothing. */
    fun move(order: List<String>, from: Int, to: Int): List<String> {
        if (from == to || from !in order.indices || to !in order.indices) return order
        return order.toMutableList().also { it.add(to, it.removeAt(from)) }
    }

    /** The free line just added at [line] starts as the last step. */
    fun adding(line: Int, order: List<String>): List<String> = order + ref(line)

    /** The free line at [line] left the form: so does its step, and the lines after it are one place up. */
    fun removing(line: Int, order: List<String>): List<String> = order.mapNotNull { step ->
        val n = line(step)
        when {
            n == null || n < line -> step
            n == line -> null
            else -> ref(n - 1)
        }
    }
}

// Words

object PlannerCopy {
    const val NOT_SAVED = "No se pudo guardar. Intenta de nuevo."
    const val NOT_ALLOWED = "No tienes permiso para cambiar esta reunión."
    const val ALREADY_CREATED = "Esta reunión ya estaba creada. Ábrela de nuevo para ver cómo quedó."
    const val STALE = "Alguien más cambió esta reunión. Ábrela de nuevo para ver los cambios."
    const val GONE = "La reunión cambió o ya no existe."
    const val NO_REV = "Recarga el planeador para editar esta reunión."
    const val UNKNOWN_EDIT = "No pudimos confirmar si se guardó. Revisa la reunión antes de intentarlo de nuevo."
    const val UNKNOWN_CREATE = "No pudimos confirmar si se creó. Vuelve a intentarlo: si ya estaba creada, te lo diremos."
    const val NOT_RUN = "No se guardó. Intenta de nuevo."
    const val FAILED = "No pudimos leer las reuniones en este momento. Intenta de nuevo más tarde."
    /** A free line with no name yet, in «Orden del programa». */
    const val UNNAMED_STEP = "Sin nombre"
    const val PROGRAM_FAILED = "No pudimos abrir el programa. Intenta de nuevo."
    const val COPIED = "Rol copiado. Pégalo en WhatsApp."
    const val NO_GROUP_MEETINGS = "No hay reuniones de grupo este mes."
    const val SAME_DAY = "Ya hay una reunión ese día. Para cambiarla, usa «Editar» en su fila."
    const val TYPED_HELP = "Para quien no tiene cuenta en Jóvenes. No le aparece en su calendario."
    const val SHARED_NOTE = "Una reunión compartida la ven completa los grupos que participan. Solo quien la creó y los admins pueden cambiarla."
    const val LOSES_ACCESS = "Al compartirla con otro grupo, ya no podrás editarla: solo quien la creó y los admins."
    const val DISCARD = "¿Descartar los cambios?"
    /** Who sees a published meeting: under the switch, and once it is published. */
    const val SEEN_BY_ALL = "La ven todos los pastores"
    const val SEEN_BY_GROUPS = "La ven sus grupos"

    // The screen's own lines (JovenesPlannerViews.swift).
    const val LOST_PLANNING = "Ya no puedes planear Jóvenes."
    const val RELOAD_FAILED = "No pudimos actualizar el mes."
    const val DELETED = "Reunión borrada"
    const val REOPEN_TO_EDIT = "Vuelve a abrir el planeador para editar esta reunión."
    const val REOPEN_TO_DELETE = "Vuelve a abrir el planeador para borrar esta reunión."
    const val PROGRAM_SAVED = "Programa guardado"
    const val PROGRAM_REOPEN = "Vuelve a abrir el programa para editarlo."
    const val AWAY_THAT_DAY = "No disponible ese día."

    /**
     * «Reunión creada», « para el sábado 19 de diciembre» when it lands in another month (the web's toast). A draft says
     * so ([published] false): «Reunión creada» alone reads as if the group already saw it.
     */
    fun savedToast(created: Boolean, date: String, month: String, published: Boolean = true): String {
        val base = if (published) (if (created) "Reunión creada" else "Reunión guardada") else "Reunión guardada como borrador"
        val whenLine = if (date.startsWith(month)) base else "$base para el ${ServiceDay.longLabel(date)}"
        return if (published) whenLine else "$whenLine: $DRAFT_UNSEEN"
    }

    const val DRAFT_UNSEEN = "todavía no la ve nadie"

    /** «Anel: no disponible ese día», «Anel y Pau: …» (the web's `awayLine`). */
    fun awayLine(names: List<String>): String? {
        if (names.isEmpty()) return null
        return "${joinNames(names)}: no ${if (names.size == 1) "disponible" else "disponibles"} ese día"
    }

    /** A stored person the list no longer has. */
    fun unknownPerson(storedName: String?): String = "${storedName ?: "Persona anterior"} (ya no está en Jóvenes)"
}

// The person picker (D6)

/** What a pick row shows and the picker returns. */
sealed interface PlannerChoice {
    data object Nobody : PlannerChoice
    data class Member(val token: String) : PlannerChoice
    /** «Escribir un nombre…» (Saturday seats, a class's responsable, the book's rotation). */
    data object Typed : PlannerChoice

    companion object {
        fun of(member: String?, typedName: String?): PlannerChoice = when {
            typedName != null -> Typed
            member != null -> Member(member)
            else -> Nobody
        }

        /** The member a choice names (a program line has no typed mode). */
        fun member(choice: PlannerChoice): String? = (choice as? Member)?.token
    }
}

object PlannerPeople {
    private val marks = Regex("\\p{M}+")

    private fun fold(text: String): String = marks.replace(java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFD), "").lowercase()

    /** The picker's search: case- and accent-insensitive, the whole list for an empty query. */
    fun search(people: List<PlannerPerson>, query: String): List<PlannerPerson> {
        val q = query.trim()
        if (q.isEmpty()) return people
        val folded = fold(q)
        return people.filter { fold(it.name).contains(folded) }
    }

    /** A typed name as the field keeps it: one line, 60 at most. */
    fun typed(text: String): String = JovenesText.clip(JovenesText.oneLine(text), 60)
}

/** What one save or delete of a meeting sheet ended as, for the sheet to act on. */
sealed interface PlannerSheetEnd {
    /** Close, toast, read the month (or move to the meeting's month). */
    data class Close(val toast: AppToast, val month: String?) : PlannerSheetEnd
    /** Stay open with a message. */
    data class Stay(val line: String) : PlannerSheetEnd
    /** Stay open, frozen: an unknown create offers «Intentar de nuevo» with the same token and form. */
    data class Frozen(val line: String) : PlannerSheetEnd
    /** Stay open with the text kept and «Guardar» off: an unknown edit or delete (no blind repeat). */
    data class Settled(val line: String) : PlannerSheetEnd
    /** The guard said Jóvenes is no longer this account's. */
    data object Lost : PlannerSheetEnd

    companion object {
        /**
         * D5's table for a meeting write. `created`: a create; `date`: the form's date; `month`: the month on screen;
         * `published`: the form's «Publicada», so a draft's toast says nobody sees it yet.
         */
        fun of(write: PlannerWrite, created: Boolean, deleting: Boolean, date: String, month: String, published: Boolean = true): PlannerSheetEnd = when (write) {
            is PlannerWrite.Saved -> if (deleting) {
                Close(AppToast.good(PlannerCopy.DELETED), null)
            } else {
                Close(AppToast.good(PlannerCopy.savedToast(created, date, month, published)), if (!date.startsWith(month)) date.take(7) else null)
            }
            // A repeat of a create that landed: show the meeting's month, as a fresh «saved» would.
            PlannerWrite.AlreadyCreated -> Close(AppToast.info(PlannerCopy.ALREADY_CREATED), if (date.startsWith(month)) null else date.take(7))
            PlannerWrite.Stale -> Close(AppToast.bad(PlannerCopy.STALE), null)
            PlannerWrite.Gone -> Close(AppToast.bad(PlannerCopy.GONE), null)
            is PlannerWrite.NotAllowed -> Stay(write.line)
            is PlannerWrite.Refused -> Stay(write.line)
            PlannerWrite.NotRun -> Stay(PlannerCopy.NOT_RUN)
            PlannerWrite.NoAccess -> Lost
            PlannerWrite.Unknown -> if (created && !deleting) Frozen(PlannerCopy.UNKNOWN_CREATE) else Settled(PlannerCopy.UNKNOWN_EDIT)
        }
    }
}

/** A create token is minted when a sheet opens, so a repeat of the same create names the same meeting (W6). */
fun newPlannerToken(): String = java.util.UUID.randomUUID().toString().lowercase()
