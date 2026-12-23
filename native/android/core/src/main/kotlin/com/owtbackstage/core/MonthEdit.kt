package com.owtbackstage.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// An admin edits a SAVED month from the app (ADR-0091 A-M3; spec `docs/superpowers/specs/2026-12-05-native-edit-month-
// design.md`; the iPhone's API/MonthEdit.swift). The server judges everything, as for one service (A-W4): the
// saved-month editor replays the whole month's edit list on the stored month, checks the solver's rules, signs what it
// judged and saves it through `/admin`'s own writer. This file holds the app's side of the wire:
//
//  - the edits, the steps that hold them, and the eight doors' bodies, key for key as
//    `native/contract/month-edit-bodies.json` says;
//  - what each door answered (`MonthCheckOutcome`, `MonthSaveOutcome`, and the immediate writes);
//  - `MonthEditCopy`, the phone's own words (the editor's text is a model's, D10).
//
// The rules that decide what an answer does to the screen live in MonthEditState.kt. A finding's `key` travels back as
// the server sent it: it is kept as the JSON value it came as (the iPhone's `JSONValue`) and only echoed in `confirms`.

// MARK: The edits

/** A seat of the month: the service, its row, and the person by the month's token. */
data class MonthSeatRef(val service: String, val row: String, val member: String) {
    val wire: JsonObject
        get() = JsonObject(mapOf("service" to JsonPrimitive(service), "row" to JsonPrimitive(row), "member" to JsonPrimitive(member)))
}

/**
 * A header edit: a new date (D4b), a special's name and time, «Cuenta para equidad», and the findings a date move makes
 * that the admin confirmed (`confirms`).
 */
data class MonthHeader(
    val service: String,
    val date: String? = null,
    val name: String? = null,
    /** `"HH:mm"`, or `""` to clear a special's time. */
    val time: String? = null,
    val countsForFairness: Boolean? = null,
    val confirms: List<JsonElement> = emptyList(),
) {
    /** Nothing to change: the edit would say nothing. */
    val isEmpty: Boolean get() = date == null && name == null && time == null && countsForFairness == null
}

/** One place of the month: a service's row. */
@Serializable
data class MonthCell(val service: String, val row: String)

/** One change the admin made, as the month door's schema takes it (`MONTH_EDIT`, D4j). */
sealed interface MonthEdit {
    data class Place(val service: String, val row: String, val member: String, val force: Boolean = false) : MonthEdit
    data class Clear(val service: String, val row: String, val member: String) : MonthEdit
    data class Exchange(val a: MonthSeatRef, val b: MonthSeatRef, val force: Boolean = false) : MonthEdit
    /** To a free place of another (or the same) service. */
    data class Move(val from: MonthSeatRef, val toService: String, val toRow: String, val force: Boolean = false) : MonthEdit
    data class Header(val header: MonthHeader) : MonthEdit
    /** A new instrument (`"instrument"`) or FOH role (`"foh"`) row for the month (D4a). */
    data class Row(val kind: String, val label: String) : MonthEdit

    /** The same edit with «… de todos modos»; a clear, a header or a row is never forced. */
    val forced: MonthEdit
        get() = when (this) {
            is Place -> copy(force = true)
            is Exchange -> copy(force = true)
            is Move -> copy(force = true)
            else -> this
        }

    val unforced: MonthEdit
        get() = when (this) {
            is Place -> copy(force = false)
            is Exchange -> copy(force = false)
            is Move -> copy(force = false)
            else -> this
        }

    /** Every service the edit names (a row names none: it reaches every service). */
    val services: Set<String>
        get() = when (this) {
            is Place -> setOf(service)
            is Clear -> setOf(service)
            is Exchange -> setOf(a.service, b.service)
            is Move -> setOf(from.service, toService)
            is Header -> setOf(header.service)
            is Row -> emptySet()
        }

    /** A seat edit (place, clear, exchange, move): what a date step may not follow (D6). */
    val isSeat: Boolean get() = this !is Header && this !is Row

    /** The (service, row) pairs it touches, for the preview's «Revisando…». */
    val cells: Set<MonthCell>
        get() = when (this) {
            is Place -> setOf(MonthCell(service, row))
            is Clear -> setOf(MonthCell(service, row))
            is Exchange -> setOf(MonthCell(a.service, a.row), MonthCell(b.service, b.row))
            is Move -> setOf(MonthCell(from.service, from.row), MonthCell(toService, toRow))
            is Header, is Row -> emptySet()
        }

    /** The wire object. `force` only when true, as the card sends it; a header only with what it changes. */
    fun wire(): JsonObject = JsonObject(
        buildMap {
            when (val e = this@MonthEdit) {
                is Place -> {
                    put("op", JsonPrimitive("place")); put("service", JsonPrimitive(e.service)); put("row", JsonPrimitive(e.row)); put("member", JsonPrimitive(e.member))
                    if (e.force) put("force", JsonPrimitive(true))
                }
                is Clear -> {
                    put("op", JsonPrimitive("clear")); put("service", JsonPrimitive(e.service)); put("row", JsonPrimitive(e.row)); put("member", JsonPrimitive(e.member))
                }
                is Exchange -> {
                    put("op", JsonPrimitive("exchange")); put("a", e.a.wire); put("b", e.b.wire)
                    if (e.force) put("force", JsonPrimitive(true))
                }
                is Move -> {
                    put("op", JsonPrimitive("move")); put("from", e.from.wire)
                    put("to", JsonObject(mapOf("service" to JsonPrimitive(e.toService), "row" to JsonPrimitive(e.toRow))))
                    if (e.force) put("force", JsonPrimitive(true))
                }
                is Header -> {
                    val h = e.header
                    put("op", JsonPrimitive("header")); put("service", JsonPrimitive(h.service))
                    h.date?.let { put("date", JsonPrimitive(it)) }
                    h.name?.let { put("name", JsonPrimitive(it)) }
                    h.time?.let { put("time", JsonPrimitive(it)) }
                    h.countsForFairness?.let { put("countsForFairness", JsonPrimitive(it)) }
                    if (h.confirms.isNotEmpty()) put("confirms", JsonArray(h.confirms))
                }
                is Row -> {
                    put("op", JsonPrimitive("row")); put("kind", JsonPrimitive(e.kind)); put("label", JsonPrimitive(e.label))
                }
            }
        },
    )

    companion object {
        /**
         * An edit the server answered as data (a fill's or a copy's `edits`): only the plain ops it makes. Anything else
         * is null, and the step that would carry it is not built.
         */
        fun from(wire: JsonElement): MonthEdit? {
            val o = wire as? JsonObject ?: return null
            fun str(obj: JsonObject, key: String) = (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            fun seat(v: JsonElement?): MonthSeatRef? {
                val obj = v as? JsonObject ?: return null
                return MonthSeatRef(str(obj, "service") ?: return null, str(obj, "row") ?: return null, str(obj, "member") ?: return null)
            }
            val force = (o["force"] as? JsonPrimitive)?.booleanOrNull ?: false
            return when (str(o, "op")) {
                "place" -> Place(str(o, "service") ?: return null, str(o, "row") ?: return null, str(o, "member") ?: return null, force)
                "clear" -> Clear(str(o, "service") ?: return null, str(o, "row") ?: return null, str(o, "member") ?: return null)
                "exchange" -> Exchange(seat(o["a"]) ?: return null, seat(o["b"]) ?: return null, force)
                "move" -> {
                    val from = seat(o["from"]) ?: return null
                    val to = o["to"] as? JsonObject ?: return null
                    Move(from, str(to, "service") ?: return null, str(to, "row") ?: return null, force)
                }
                else -> null
            }
        }
    }
}

/**
 * ONE admin action (D6): a pick, a removal, a move, a «Reemplazarlo», a copy, a fill, a date, a header, a new row.
 * «Deshacer» drops the last step; a refusal drops the step holding the edit.
 */
data class MonthStep(val kind: Kind, val edits: List<MonthEdit>) {
    enum class Kind {
        /** A pick, a removal, an exchange or a move: one edit. */
        Seat,
        /** «Cambiar por otra persona» / «Reemplazarlo»: a clear, then the place or move. */
        Replace,
        Copy,
        Fill,
        /** A header edit that moves the date (maybe with other fields). */
        Date,
        /** A header edit with no date. */
        Header,
        Row,
    }

    /** A rule refusal of this step may be forced (D6): a single edit, or a replacement's last edit. */
    val forceable: Boolean get() = if (edits.size == 1) edits[0].isSeat else kind == Kind.Replace

    /** The service a date or header step changes. */
    val headerService: String? get() = (edits.singleOrNull() as? MonthEdit.Header)?.header?.service

    /** The new date a date step asks for. */
    val newDate: String? get() = (edits.singleOrNull() as? MonthEdit.Header)?.header?.date

    /** A new row this step adds, as its row id (`instrumento:Violín`, `foh:Luces`). */
    val addedRow: String?
        get() {
            val row = edits.singleOrNull() as? MonthEdit.Row ?: return null
            return (if (row.kind == "foh") "foh:" else "instrumento:") + row.label
        }
}

/** The lookups a check may carry instead of judging the board (D4c, D4d). One at a time (D3). */
sealed interface MonthLookup {
    data class Seat(val service: String, val row: String) : MonthLookup
    data class Targets(val member: String, val row: String) : MonthLookup
    data class Fill(val services: List<String>) : MonthLookup
    data class Copy(val service: String, val row: String) : MonthLookup
}

// MARK: The bodies

object MonthEditBodies {
    private fun pair(a: String, av: String, b: String, bv: String) = JsonObject(mapOf(a to JsonPrimitive(av), b to JsonPrimitive(bv)))

    /** `{ month, edits, seat? | targets? | fill? | copy?, incoming? }` for `month-edits/check`. */
    fun check(month: String, edits: List<MonthEdit>, lookup: MonthLookup? = null, incoming: String? = null): String = JsonObject(
        buildMap {
            put("month", JsonPrimitive(month))
            put("edits", JsonArray(edits.map { it.wire() }))
            when (lookup) {
                is MonthLookup.Seat -> put("seat", pair("service", lookup.service, "row", lookup.row))
                is MonthLookup.Targets -> put("targets", pair("member", lookup.member, "row", lookup.row))
                is MonthLookup.Fill -> put("fill", JsonObject(mapOf("services" to JsonArray(lookup.services.map(::JsonPrimitive)))))
                is MonthLookup.Copy -> put("copy", pair("service", lookup.service, "row", lookup.row))
                null -> Unit
            }
            if (incoming != null) put("incoming", JsonArray(listOf(JsonPrimitive(incoming))))
        },
    ).toString()

    /** `{ month, changes }` for `month-edits/save`, `changes` exactly as the check answered them. */
    fun save(month: String, changes: JsonElement): String =
        JsonObject(mapOf("month" to JsonPrimitive(month), "changes" to changes)).toString()

    /** «Nuevo servicio» (`month-services`): the tool's own input. */
    fun create(form: MonthCreateForm): String = JsonObject(
        buildMap {
            put("date", JsonPrimitive(form.date))
            put("type", JsonPrimitive(form.type.wire))
            if (form.type == MonthCreateType.Special) {
                put("name", JsonPrimitive(form.name.trim()))
                if (form.time.isNotEmpty()) put("time", JsonPrimitive(form.time))
                put("worshipNight", JsonPrimitive(form.worshipNight))
            }
            if (form.countsForFairness != form.type.countsByDefault) put("countsForFairness", JsonPrimitive(form.countsForFairness))
        },
    ).toString()

    /** «Intercambiar» (`month-swaps`): the two services with the revisions the admin is looking at (service, rev). */
    fun swap(month: String, kind: MonthSwapKind, a: Pair<String, String>, b: Pair<String, String>): String = JsonObject(
        buildMap {
            put("month", JsonPrimitive(month))
            put("kind", JsonPrimitive(kind.wireKind))
            put("services", JsonArray(listOf(pair("serviceId", a.first, "rev", a.second), pair("serviceId", b.first, "rev", b.second))))
            kind.path?.let { put("path", JsonPrimitive(it)) }
        },
    ).toString()

    /** «Limpiar mes»: the check of the month's set. */
    fun deletesCheck(month: String, includePublished: Boolean): String =
        pair("month", month, "include", if (includePublished) "all" else "drafts").toString()

    /** The delete: the check's `deletes` and `token`, untouched (raw JSON). Null when the answer has neither. */
    fun delete(month: String, checkAnswer: String): String? {
        val obj = runCatching { BackstageJson.parseToJsonElement(checkAnswer) as? JsonObject }.getOrNull() ?: return null
        val deletes = obj["deletes"]?.takeIf { it !is JsonNull } ?: return null
        val token = (obj["token"] as? JsonPrimitive)?.takeIf { it.isString } ?: return null
        return JsonObject(mapOf("month" to JsonPrimitive(month), "deletes" to deletes, "token" to token)).toString()
    }

    /** «Registrar elegibilidad»: the server builds the body (D11). */
    fun register(month: String, expectedRev: String?): String =
        JsonObject(mapOf("month" to JsonPrimitive(month), "expectedRev" to (expectedRev?.let(::JsonPrimitive) ?: JsonNull))).toString()
}

// MARK: The month board

enum class MonthServiceKind {
    Sunday, Saturday, Special;

    companion object {
        fun of(type: String): MonthServiceKind = when (type) {
            "sunday_role" -> Sunday
            "saturday_role" -> Saturday
            else -> Special
        }
    }
}

/** The month as the check answered it: every service of the month, each with its rows. */
data class MonthBoard(val services: List<Service>) {
    @Serializable
    data class Member(
        val token: String,
        val name: String,
        val unavailable: Boolean = false,
        /** Their Tipo does not fit the row (D4f). */
        val tipoMismatch: Boolean = false,
        /** An instrument or FOH role they did not declare. */
        val undeclared: Boolean = false,
        /** Someone the month's roster no longer names. */
        val unknown: Boolean = false,
        /** Their photo, by token: a face for anyone a change brings in too (Frank 2026-12-10). */
        val photo: String? = null,
    ) {
        /** As the shared board draws a person. */
        val team: TeamCheckAnswer.Member get() = TeamCheckAnswer.Member(token, name, unavailable, photo)
    }

    @Serializable
    data class Seat(val row: String, val label: String, val target: Int? = null, val members: List<Member> = emptyList()) {
        val id: String get() = row

        /** How many places are still empty. */
        val missing: Int get() = maxOf(0, (target ?: 0) - members.size)

        val team: TeamCheckAnswer.Seat get() = TeamCheckAnswer.Seat(row, label, target, members.map { it.team })
    }

    @Serializable
    data class Service(
        val service: String,
        val label: String,
        /** The replayed date (a date step shows). */
        val date: String,
        /** `sunday_role`, `saturday_role`, `special_role`. */
        val type: String = "",
        val editable: Boolean,
        val seats: List<Seat> = emptyList(),
        val published: Boolean = false,
        /** The stored revision (a swap asserts it). */
        val rev: String? = null,
        /** The date cannot change (D4g): something depends on it. */
        val dateLocked: Boolean = false,
        /** A service of another month moving into this one (D4l). */
        val incoming: Boolean = false,
        @SerialName("storedDate") private val storedDateRaw: String? = null,
        /** «Cuenta para equidad», as replayed. */
        val countsForFairness: Boolean = true,
        /** A special's name and time, as replayed. */
        val name: String? = null,
        val time: String? = null,
    ) {
        val id: String get() = service

        /** The stored date (`date` is the replayed one). */
        val storedDate: String get() = storedDateRaw ?: date

        val kind: MonthServiceKind get() = MonthServiceKind.of(type)

        val tone: ServiceKind
            get() = when (kind) {
                MonthServiceKind.Sunday -> ServiceKind.Sunday
                MonthServiceKind.Saturday -> ServiceKind.Saturday
                MonthServiceKind.Special -> ServiceKind.Special
            }

        /** As the shared board draws one service. */
        val team: TeamCheckAnswer.Service get() = TeamCheckAnswer.Service(service, label, date, editable, seats.map { it.team })

        fun withSeats(seats: List<Seat>): Service = copy(seats = seats)

        val people: Int get() = seats.flatMap { s -> s.members.map { it.token } }.toSet().size
        val missing: Int get() = seats.sumOf { it.missing }

        /** Dated before today in Mexico City: read-only on the phone (A-W4's reach rule). */
        fun past(today: String): Boolean = date.take(10) < today.take(10)

        val moved: Boolean get() = date.take(10) != storedDate.take(10)

        companion object {
            /** A service built in code (tests, previews). */
            fun of(
                service: String, label: String, date: String, type: String, editable: Boolean, seats: List<Seat>, published: Boolean = false,
                rev: String? = null, dateLocked: Boolean = false, incoming: Boolean = false, storedDate: String? = null,
                countsForFairness: Boolean = true, name: String? = null, time: String? = null,
            ): Service = Service(service, label, date, type, editable, seats, published, rev, dateLocked, incoming, storedDate, countsForFairness, name, time)
        }
    }

    fun service(id: String): Service? = services.firstOrNull { it.service == id }
}

// MARK: The check's answer

@Serializable
data class MonthCheckAnswer(
    val refused: Boolean? = null,
    val code: String? = null,
    val detail: String? = null,
    val retry: Boolean? = null,
    val board: List<MonthBoard.Service>? = null,
    val changes: List<Change>? = null,
    val groups: List<List<String>>? = null,
    val refusal: Refusal? = null,
    val needsCard: Boolean? = null,
    val warnings: List<Warning>? = null,
    val monthCheck: MonthCheck? = null,
    val participation: Participation? = null,
    val seatFindings: List<SeatFinding>? = null,
    val unconfirmed: List<Unconfirmed>? = null,
    val candidates: List<TeamCheckAnswer.Candidate>? = null,
    val targets: List<Target>? = null,
    val fill: Fill? = null,
    val copy: Copy? = null,
    val maxGroup: Int? = null,
) {
    @Serializable
    data class Change(
        val service: String,
        val lines: List<String> = emptyList(),
        /** Display only (the save sends the raw `changes`). */
        @Serializable(with = LenientDiffSerializer::class) val diff: TeamCheckAnswer.Change.Diff? = null,
        /** The services signed with this one (a move's other side). */
        val unit: List<String> = emptyList(),
    ) {
        /** Who the change brings in (display only). */
        val addedTokens: Set<String> get() = diff?.added.orEmpty().map { it.member }.toSet()
    }

    @Serializable
    data class Refusal(
        val index: Int? = null,
        val code: String,
        val sentence: String? = null,
        val prompt: TeamCheckAnswer.Prompt? = null,
        /** A judge refusal on one service (a moved service's stranded occupant, D4b). */
        val service: String? = null,
        val seat: Seat? = null,
    ) {
        @Serializable data class Seat(val row: String, val member: String)
    }

    @Serializable data class Warning(val service: String, val sentence: String)

    @Serializable
    data class MonthCheck(
        val checked: Boolean = false,
        val rules: List<String> = emptyList(),
        val services: List<String> = emptyList(),
        val fairness: List<String> = emptyList(),
    )

    @Serializable
    data class Participation(
        val people: List<Person> = emptyList(),
        val weekendPeople: List<Person>? = null,
        val saturdays: List<Saturday> = emptyList(),
        val pool: List<PoolMember> = emptyList(),
    ) {
        @Serializable
        data class Person(
            val token: String,
            val name: String,
            val sunLead: Int = 0,
            val satLead: Int = 0,
            val sunBGV: Int = 0,
            val satBGV: Int = 0,
            val coro: Int = 0,
            val especial: Int = 0,
            val total: Int = 0,
            val instrWeeks: Int = 0,
            val fohWeeks: Int = 0,
        ) {
            val id: String get() = token
        }

        @Serializable data class Saturday(val token: String, val services: Int = 0)

        @Serializable
        data class PoolMember(
            val token: String,
            val name: String,
            val voces: Boolean = false,
            val instrumentos: Boolean = false,
            val unavailable: Boolean = false,
        ) {
            val id: String get() = token
        }
    }

    /** A rule the stored month breaks at a seat (D4f): `waived` when an override already covers it. */
    @Serializable
    data class SeatFinding(val service: String, val row: String, val members: List<String> = emptyList(), val sentence: String, val waived: Boolean = false)

    /** A finding a date move makes that no confirm covers yet (D4b): its key goes back in `confirms`. */
    @Serializable
    data class Unconfirmed(val service: String, val key: JsonElement = JsonNull, val sentence: String, val where: String? = null)

    /** Where a person could go (D4c): one place per editable, not-past service with that row. */
    @Serializable
    data class Target(
        val service: String,
        val row: String,
        val occupants: List<String> = emptyList(),
        val available: Boolean = true,
        val alreadyAssigned: Boolean = false,
        val undeclared: Boolean = false,
        val blocked: String? = null,
        val rule: String? = null,
    ) {
        val id: String get() = "$service|$row"
    }

    @Serializable
    data class Fill(val edits: List<JsonElement> = emptyList(), val unfilled: List<MonthCell> = emptyList()) {
        /** The fill's edits as the phone's own (a place each); null when one is not readable. */
        val monthEdits: List<MonthEdit>? get() = plainEdits(edits)
    }

    @Serializable
    data class Copy(val edits: List<JsonElement> = emptyList(), val skipped: List<Skipped> = emptyList()) {
        @Serializable data class Skipped(val service: String, val sentence: String)

        val monthEdits: List<MonthEdit>? get() = plainEdits(edits)
    }

    val month: MonthBoard? get() = board?.let { MonthBoard(it) }

    companion object {
        fun plainEdits(values: List<JsonElement>): List<MonthEdit>? = values.map { MonthEdit.from(it) ?: return null }
    }
}

sealed interface MonthCheckOutcome {
    /** A `200`: an answer, or the editor's refusal. [changes] keeps the raw JSON value for the save. */
    data class Answer(val answer: MonthCheckAnswer, val changes: JsonElement?) : MonthCheckOutcome
    /** `400`: a body the door refused (a phone bug; nothing was judged). */
    data object Invalid : MonthCheckOutcome
    /** `403`: not an admin any more. */
    data object Forbidden : MonthCheckOutcome
    /** A lost answer, `503`, or anything unreadable. */
    data object Failed : MonthCheckOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthCheckOutcome = when (status) {
            in 200..299 -> {
                val text = body.decodeToString()
                runCatching { BackstageJson.decodeFromString(MonthCheckAnswer.serializer(), text) }.getOrNull()
                    ?.let { Answer(it, TeamCheckOutcome.rawChanges(text)) } ?: Failed
            }
            400 -> Invalid
            403 -> Forbidden
            else -> Failed
        }
    }
}

/** A refusal's fields, read apart from the rest of an answer (`refused` is `true`, or `"eligibility"` on a register). */
internal data class MonthRefusalFields(val refused: Boolean?, val code: String?, val detail: String?, val retry: Boolean?) {
    companion object {
        fun read(obj: JsonObject): MonthRefusalFields {
            val flag = obj["refused"] as? JsonPrimitive
            val refused = when {
                flag == null || flag is JsonNull -> null
                flag.isString -> true
                else -> flag.booleanOrNull
            }
            return MonthRefusalFields(refused, obj.text("code"), obj.text("detail"), (obj["retry"] as? JsonPrimitive)?.booleanOrNull)
        }
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun parseObject(body: ByteArray): JsonObject? =
    runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()

// MARK: The save's answer (D6's table)

/** One service's status after a save, in the phone's words. */
data class MonthSaveStatus(val service: String, val status: String) {
    val settled: Boolean get() = status == "saved" || status == "already"
}

sealed interface MonthSaveOutcome {
    /** Every service `saved` or `already`. */
    data class Done(val statuses: List<MonthSaveStatus>, val noticesUnconfirmed: Boolean) : MonthSaveOutcome
    /** `stale_revision`: these services changed since the check. Nothing was written. */
    data class Stale(val services: List<String>) : MonthSaveOutcome
    /** The month could not be read (`retry: true`): the same body may go again. */
    data object Retry : MonthSaveOutcome
    /** Any other refusal: nothing was written by this attempt. */
    data class Refused(val code: String, val detail: String?) : MonthSaveOutcome
    /** `next: check_again`: part saved, the rest must be redone on the stored month. */
    data class CheckAgain(val statuses: List<MonthSaveStatus>) : MonthSaveOutcome
    /** `next: repeat_same_call` with no `unknown`: «Terminar de guardar» with the same body. */
    data class RepeatSame(val statuses: List<MonthSaveStatus>) : MonthSaveOutcome
    /** It may have landed (`outcome_unknown`, an `unknown` status, a lost answer, a 5xx). */
    data class Unknown(val statuses: List<MonthSaveStatus>) : MonthSaveOutcome
    data object Invalid : MonthSaveOutcome
    data object Forbidden : MonthSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthSaveOutcome = when (status) {
            in 200..299 -> answered(parseObject(body))
            400 -> Invalid
            403 -> Forbidden
            else -> Unknown(emptyList())
        }

        private fun answered(obj: JsonObject?): MonthSaveOutcome {
            obj ?: return Unknown(emptyList())
            val refusal = MonthRefusalFields.read(obj)
            if (refusal.refused == true) {
                if (refusal.code == "outcome_unknown") return Unknown(emptyList())
                if (refusal.retry == true) return Retry
                if (refusal.code == "stale_revision") {
                    val ids = (obj["services"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }.orEmpty()
                    return Stale(ids)
                }
                return Refused(refusal.code ?: "error", refusal.detail)
            }
            val statuses = when (val list = obj["services"]) {
                null, is JsonNull -> emptyList()
                is JsonArray -> list.map { row ->
                    val o = row as? JsonObject ?: return Unknown(emptyList())
                    MonthSaveStatus(o.text("service") ?: return Unknown(emptyList()), o.text("status") ?: return Unknown(emptyList()))
                }
                else -> return Unknown(emptyList())
            }
            val next = obj.text("next")
            val anyUnknown = statuses.any { it.status == "unknown" }
            if (next == "check_again") return CheckAgain(statuses)
            if (next == "repeat_same_call") return if (anyUnknown) Unknown(statuses) else RepeatSame(statuses)
            if (statuses.isNotEmpty() && statuses.all { it.settled }) {
                return Done(statuses, (obj["noticesUnconfirmed"] as? JsonPrimitive)?.booleanOrNull == true)
            }
            return Unknown(statuses)
        }
    }
}

// MARK: «Nuevo servicio» (D7)

enum class MonthCreateType(val wire: String, val title: String) {
    Sunday("sunday", "Domingo"),
    Saturday("saturday", "Sábado"),
    Special("special", "Especial"),
    ;

    /** «Cuenta para equidad» when nobody says otherwise (`countsForFairnessDefault`). */
    val countsByDefault: Boolean get() = this != Special

    val tone: ServiceKind
        get() = when (this) {
            Sunday -> ServiceKind.Sunday
            Saturday -> ServiceKind.Saturday
            Special -> ServiceKind.Special
        }
}

data class MonthCreateForm(
    val type: MonthCreateType = MonthCreateType.Sunday,
    val date: String = "",
    val name: String = "",
    val time: String = "",
    val worshipNight: Boolean = false,
    val countsForFairness: Boolean = true,
) {
    /** What is missing before «Crear servicio»; null when the form can go. */
    fun problem(today: String): String? {
        if (date.isEmpty()) return "Elige la fecha."
        if (date < today) return MonthEditCopy.CREATE_PAST
        return when {
            type == MonthCreateType.Sunday && MonthCalendar.weekday(date) != 0 -> "Esa fecha no es domingo."
            type == MonthCreateType.Saturday && MonthCalendar.weekday(date) != 6 -> "Esa fecha no es sábado."
            type == MonthCreateType.Special && name.trim().isEmpty() -> "Escribe el nombre del especial."
            else -> null
        }
    }
}

sealed interface MonthCreateOutcome {
    data class Created(val service: String?, val already: Boolean) : MonthCreateOutcome
    data class Refused(val code: String, val detail: String?) : MonthCreateOutcome
    /** It may have been created: «Crear de nuevo» sends the same body. */
    data object Unknown : MonthCreateOutcome
    data object Invalid : MonthCreateOutcome
    data object Forbidden : MonthCreateOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthCreateOutcome = when (status) {
            in 200..299 -> {
                val obj = parseObject(body)
                val refusal = obj?.let(MonthRefusalFields::read)
                when {
                    obj == null -> Unknown
                    refusal?.refused == true -> if (refusal.code == "outcome_unknown") Unknown else Refused(refusal.code ?: "error", refusal.detail)
                    else -> when (val s = obj.text("status")) {
                        "created", "already" -> Created(obj.text("service"), s == "already")
                        else -> Unknown
                    }
                }
            }
            400 -> Invalid
            403 -> Forbidden
            else -> Unknown
        }
    }
}

// MARK: «Intercambiar» (D7)

/** What a swap moves: the whole team, or one section (Lead, BGV, Coro, instrumentos, FOH). */
enum class MonthSwapKind(val title: String) {
    Team("Equipo completo"),
    Lead("Lead"),
    Bgv("BGV"),
    Coro("Coro"),
    Instruments("Instrumentos"),
    Foh("FOH"),
    ;

    val wireKind: String get() = if (this == Team) "team" else "section"

    /** The section's role field (`SEAT_PATHS`). */
    val path: String?
        get() = when (this) {
            Team -> null
            Lead -> "Lead"
            Bgv -> "BGVs"
            Coro -> "Chorus"
            Instruments -> "instruments"
            Foh -> "foh_team"
        }

    /** Whether a seat row belongs to what this swap moves. */
    fun moves(row: String): Boolean = when (this) {
        Team -> true
        Lead -> row == "lead"
        Bgv -> row == "bgv"
        Coro -> row == "coro"
        Instruments -> row.startsWith("instrumento:")
        Foh -> row.startsWith("foh:")
    }

    /**
     * The web planner's topology (D7): a whole team only between two Saturdays or two non-Saturdays; the Coro never with
     * a Saturday. The server refuses the rest anyway; the sheet says why first.
     */
    fun refusal(a: MonthServiceKind, b: MonthServiceKind): String? = when {
        this == Team && (a == MonthServiceKind.Saturday) != (b == MonthServiceKind.Saturday) -> MonthEditCopy.SWAP_SATURDAY_TEAM
        this == Coro && (a == MonthServiceKind.Saturday || b == MonthServiceKind.Saturday) -> MonthEditCopy.SWAP_SATURDAY_CORO
        else -> null
    }
}

sealed interface MonthSwapOutcome {
    data object Done : MonthSwapOutcome
    data class Refused(val code: String, val detail: String?, val service: String?) : MonthSwapOutcome
    /** Never resent: the month re-read shows whether both teams moved or neither. */
    data object Unknown : MonthSwapOutcome
    data object Invalid : MonthSwapOutcome
    data object Forbidden : MonthSwapOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthSwapOutcome = when (status) {
            in 200..299 -> {
                val obj = parseObject(body)
                val refusal = obj?.let(MonthRefusalFields::read)
                when {
                    obj == null -> Unknown
                    refusal?.refused == true ->
                        if (refusal.code == "outcome_unknown") Unknown else Refused(refusal.code ?: "error", refusal.detail, obj.text("service"))
                    (obj["ok"] as? JsonPrimitive)?.booleanOrNull == true -> Done
                    else -> Unknown
                }
            }
            400 -> Invalid
            403 -> Forbidden
            else -> Unknown
        }
    }
}

// MARK: «Limpiar mes» (D7)

@Serializable
data class MonthDeletesCheck(
    val deletes: List<Delete> = emptyList(),
    val token: String? = null,
    val kept: List<Kept> = emptyList(),
    val publishedSkipped: Int = 0,
    val overflow: Int = 0,
) {
    @Serializable data class Delete(val service: String, val baseRev: String = "", val line: String)
    @Serializable data class Kept(val label: String, val reason: String)
}

sealed interface MonthDeletesCheckOutcome {
    /** The list, and the raw answer the delete echoes untouched. */
    data class Listed(val check: MonthDeletesCheck, val raw: String) : MonthDeletesCheckOutcome
    data class Refused(val code: String, val detail: String?, val retry: Boolean) : MonthDeletesCheckOutcome
    data object Failed : MonthDeletesCheckOutcome
    data object Forbidden : MonthDeletesCheckOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthDeletesCheckOutcome = when (status) {
            in 200..299 -> {
                val text = body.decodeToString()
                val obj = runCatching { BackstageJson.parseToJsonElement(text) as? JsonObject }.getOrNull()
                val refusal = obj?.let(MonthRefusalFields::read)
                when {
                    obj == null -> Failed
                    refusal?.refused == true -> Refused(refusal.code ?: "error", refusal.detail, refusal.retry == true)
                    else -> runCatching { BackstageJson.decodeFromJsonElement(MonthDeletesCheck.serializer(), obj) }.getOrNull()
                        ?.let { Listed(it, text) } ?: Failed
                }
            }
            403 -> Forbidden
            else -> Failed
        }
    }
}

sealed interface MonthDeleteOutcome {
    /** Every service `deleted` or `gone`. */
    data class Done(val count: Int) : MonthDeleteOutcome
    /** «Borrar de nuevo» with the same body (`unknown`, `pending`, `notDeletedRepeat`, a lost answer). */
    data object RepeatSame : MonthDeleteOutcome
    /** The month changed: run the check again. */
    data class Recheck(val line: String) : MonthDeleteOutcome
    data class Refused(val code: String, val detail: String?) : MonthDeleteOutcome
    data object Forbidden : MonthDeleteOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthDeleteOutcome = when (status) {
            in 200..299 -> answered(parseObject(body))
            403 -> Forbidden
            400 -> Recheck(MonthEditCopy.DELETE_CHANGED)
            else -> RepeatSame
        }

        private fun answered(obj: JsonObject?): MonthDeleteOutcome {
            obj ?: return RepeatSame
            val refusal = MonthRefusalFields.read(obj)
            if (refusal.refused == true) {
                if (refusal.code == "outcome_unknown" || refusal.retry == true) return RepeatSame
                val detail = refusal.detail ?: ""
                return when {
                    refusal.code == "stale_revision" || detail in setOf("line", "not_the_checked", "not_in_month", "duplicate") ->
                        Recheck(MonthEditCopy.DELETE_CHANGED)
                    detail == "past" -> Recheck(MonthEditCopy.DELETE_PAST)
                    else -> Refused(refusal.code ?: "error", refusal.detail)
                }
            }
            val statuses = when (val list = obj["services"]) {
                null, is JsonNull -> emptyList()
                is JsonArray -> list.map { ((it as? JsonObject)?.text("status")) ?: return RepeatSame }
                else -> return RepeatSame
            }
            if (statuses.isNotEmpty() && statuses.all { it == "deleted" || it == "gone" }) return Done(statuses.count { it == "deleted" })
            if (obj.text("next") == "check_again" || statuses.any { it == "notDeletedRecheck" || it == "notDeleted" }) {
                return Recheck(MonthEditCopy.DELETE_CHANGED)
            }
            return RepeatSame
        }
    }
}

// MARK: «Equidad» and «Registrar elegibilidad» (D5, D11)

@Serializable
data class MonthFairness(
    val month: String,
    val engine: String = "",
    val environment: String = "",
    val registrable: Boolean = false,
    val recordBinds: Boolean = false,
    val record: Record? = null,
    val storedServices: Int = 0,
    val span: String = "",
    val chips: List<String> = emptyList(),
    val diagnostics: List<String> = emptyList(),
    val tabs: List<Tab>,
) {
    @Serializable data class Record(val rev: String, val recordedAt: String)

    @Serializable
    data class Row(
        val token: String,
        val name: String,
        val leTocaba: String = "—",
        val tuvo: Int = 0,
        val saldo: String = "—",
        val desde: String = "—",
        val motivo: String = "",
        val canto: Int = 0,
        /** In tenths (the ledger's integer form): positive, they are owed; negative, they had more. */
        val balance: Int = 0,
    ) {
        val id: String get() = token
    }

    @Serializable
    data class Tab(val tab: String, val label: String = "", val rows: List<Row> = emptyList(), val out: List<Row> = emptyList()) {
        val id: String get() = tab
    }

    /** «Registrar» is offered exactly when the web panel offers it (D11). */
    val offersRegister: Boolean get() = registrable && !recordBinds
}

sealed interface MonthFairnessOutcome {
    data class Loaded(val fairness: MonthFairness) : MonthFairnessOutcome
    data object Forbidden : MonthFairnessOutcome
    data object Failed : MonthFairnessOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthFairnessOutcome = when (status) {
            in 200..299 -> runCatching { BackstageJson.decodeFromString(MonthFairness.serializer(), body.decodeToString()) }.getOrNull()
                ?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            else -> Failed
        }
    }
}

sealed interface MonthRegisterOutcome {
    /** `create`, `replace` or `unchanged`. */
    data object Done : MonthRegisterOutcome
    /** The resolver's lines: the saved rules do not resolve for that month. */
    data class Eligibility(val lines: List<String>) : MonthRegisterOutcome
    data class Refused(val code: String, val detail: String?) : MonthRegisterOutcome
    data object Unknown : MonthRegisterOutcome
    data object Invalid : MonthRegisterOutcome
    data object Forbidden : MonthRegisterOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthRegisterOutcome = when (status) {
            in 200..299 -> {
                val obj = parseObject(body)
                val refusal = obj?.let(MonthRefusalFields::read)
                when {
                    obj == null -> Unknown
                    obj.text("refused") == "eligibility" ->
                        Eligibility((obj["lines"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }.orEmpty())
                    refusal?.refused == true -> if (refusal.code == "outcome_unknown") Unknown else Refused(refusal.code ?: "error", refusal.detail)
                    obj["status"]?.let { it !is JsonNull } == true -> Done
                    else -> Unknown
                }
            }
            400 -> Invalid
            403 -> Forbidden
            else -> Unknown
        }
    }
}

// MARK: The phone's words (D10)

object MonthEditCopy {
    const val TITLE = "Editar mes"
    const val ENTRY_SUBTITLE = "Cambia los equipos de un mes ya guardado"
    const val FORBIDDEN = "Editar mes es para los admins."
    const val LOAD_FAILED = "No se pudo cargar el mes."
    const val CHECK_FAILED = "No se pudo revisar. Revisa tu conexión."
    const val CHECK_INVALID = "No se pudo revisar ese cambio."
    const val UNCHECKED = "Sin revisar las reglas del mes."
    const val ALL_PAST = "Todos los servicios de este mes ya pasaron. Solo lectura."
    const val PAST_SERVICE = "Este servicio ya pasó. Solo lectura."
    const val TOO_MANY_EDITS = "Guarda tus cambios antes de seguir: ya son muchos para revisarlos juntos."
    const val OVER_CHANGES = "Son más de 31 servicios con cambios. Deshaz algunos y guarda por partes."
    const val MAX_GROUP = "Estos cambios mueven gente entre más de 6 servicios a la vez. Deshaz algunos y guarda por partes."
    const val NEEDS_CARD_NO_DATE = "Hay una regla sin confirmar en un servicio que no cambia de fecha. Deshaz el último cambio o descarta los cambios."
    const val FORCE_TITLE = "¿Asignar de todos modos?"
    const val MOVE_FORCE_TITLE = "¿Mover de todos modos?"
    const val REPLACE_FORCE_TITLE = "¿Reemplazar de todos modos?"
    const val MAY_HAVE_WRITTEN = "Puede que una parte ya se haya guardado. Revisa el mes como quedó y vuelve a hacer lo que falte."
    const val RETRY = "No se pudo leer el mes. No se guardó nada en este intento."
    const val UNKNOWN = "No sabemos si se guardó todo."
    const val INVALID = "No se pudo guardar."
    const val CREATE_PAST = "Esa fecha ya pasó."
    const val CREATE_UNKNOWN = "No sabemos si se creó."
    const val SWAP_UNKNOWN = "No sabemos si se intercambió."
    const val SWAP_SATURDAY_TEAM = "El sábado solo intercambia el equipo completo con otro sábado."
    const val SWAP_SATURDAY_CORO = "El Coro no se intercambia con un sábado."
    const val DELETE_CHANGED = "El mes cambió. Revisa de nuevo."
    const val DELETE_PAST = "Uno de esos servicios ya pasó; no se borra."
    const val DELETE_UNKNOWN = "No sabemos si se borró todo."
    const val REGISTER_UNKNOWN = "No sabemos si se registró."
    const val NOTICES_UNCONFIRMED = "No pudimos confirmar los avisos por correo."

    fun discard(count: Int, month: String): String =
        "¿Descartar ${if (count == 1) "el cambio" else "los $count cambios"} de ${month.lowercase()}?"

    fun finishFirst(count: Int, before: String): String =
        "Guarda o descarta tus $count ${if (count == 1) "cambio" else "cambios"} antes de $before."

    fun dateAfterSeats(label: String): String = "Guarda los cambios de $label antes de cambiarle la fecha."

    fun copyBreaks(sentence: String): String =
        "Esa copia rompe una regla: $sentence Hazlo persona por persona para asignarlo de todos modos."

    fun fillBreaks(sentence: String): String =
        "El llenado propuso a alguien que rompe una regla: $sentence Hazlo persona por persona para asignarlo de todos modos."

    fun saved(count: Int): String = if (count == 1) "Se guardó 1 servicio" else "Se guardaron $count servicios"

    fun stale(labels: List<String>): String {
        val names = if (labels.isEmpty()) "El mes" else joined(labels)
        return "$names cambió mientras editabas. No se guardó nada."
    }

    fun partial(saved: Int, total: Int): String = "Se guardaron $saved de $total."

    fun partialUnknown(saved: Int, total: Int, unknown: List<String>): String =
        "Se guardaron $saved de $total; de ${joined(unknown)} no sabemos todavía."

    fun unfinished(saved: Int, total: Int): String = "Se guardaron $saved de $total. Falta terminar."

    fun status(status: String): String = when (status) {
        "saved" -> "guardado"
        "already" -> "ya estaba guardado"
        "pending" -> "falta guardarlo"
        "unknown" -> "no sabemos todavía"
        "notSavedRepeat" -> "no se guardó; se puede intentar de nuevo"
        "notSavedRecheck" -> "no se guardó: cambió mientras tanto"
        "notSavedGroup" -> "no se guardó: va junto con otro que no se guardó"
        else -> "no se guardó"
    }

    fun joined(items: List<String>): String = when (items.size) {
        0 -> ""
        1 -> items[0]
        else -> items.dropLast(1).joinToString(", ") + " y " + items.last()
    }

    /** The replay's and the judge's refusals (A-W4's table, plus the month's). */
    fun refusal(refusal: MonthCheckAnswer.Refusal): String {
        val sentence = refusal.sentence
        if (refusal.code in TeamEditCopy.humanCodes && !sentence.isNullOrEmpty()) return sentence
        return byCode[refusal.code] ?: TeamEditCopy.byCode[refusal.code] ?: TeamEditCopy.FALLBACK
    }

    val byCode: Map<String, String> = mapOf(
        "unknown_service" to "Ese servicio no es de este mes.",
        "unknown_row" to "Ese lugar no existe en ese servicio.",
        "row_not_on_column" to "Ese lugar no existe en ese servicio.",
        "date_changed" to "Ese cambio de fecha no se puede hacer aquí.",
        "header_invalid" to "Ese cambio no es válido para ese servicio.",
        "too_many_edits" to TOO_MANY_EDITS,
    )

    /** A board-less refused check, by detail first. */
    fun refusedCheck(code: String?, detail: String?): String {
        when (detail ?: "") {
            "sources" -> return "No se pudo leer el mes. Intenta de nuevo."
            "month_only", "modes", "incoming" -> return CHECK_INVALID
        }
        if (code == "forbidden") return FORBIDDEN
        return code?.let { byCode[it] ?: TeamEditCopy.byCode[it] } ?: TeamEditCopy.FALLBACK
    }

    /** A save refused before any write, on its first attempt. */
    fun savedRefusal(code: String, detail: String?): String = when (detail ?: "") {
        "group_too_big" -> MAX_GROUP
        "unit_incomplete" -> "Una parte de un movimiento no estaba en lo que se iba a guardar. No se guardó nada en este intento."
        "date_invalid" -> "Una fecha ya no se puede cambiar así (algo depende de ella). No se guardó nada en este intento."
        "target" -> "Ese cambio de fecha no se puede guardar aquí. No se guardó nada en este intento."
        else -> TeamEditCopy.savedRefusal(code, detail)
    }

    fun createRefusal(code: String, detail: String?, typeTitle: String): String {
        val d = detail ?: ""
        return when {
            code == "ambiguous_target" -> "Ya hay un ${typeTitle.lowercase()} ese día."
            d == "date" -> "Esa fecha no es válida."
            d == "weekday" -> "Esa fecha no es ${typeTitle.lowercase()}."
            d == "name" -> "Escribe el nombre del especial."
            d == "time" -> "Esa hora no es válida (HH:mm)."
            code == "idempotency_key_retired" -> "Ese servicio ya se creó y se borró antes. Créalo desde la web."
            code == "dependency_conflict" -> "Otro documento de esa fecha lo impide; revísalo en la web."
            code == "integrity_conflict" -> "Los datos de esa fecha no cuadran; revisa la cola de integridad en la web."
            code == "forbidden" -> FORBIDDEN
            else -> "No se pudo crear el servicio."
        }
    }

    @Suppress("UNUSED_PARAMETER")
    fun swapRefusal(code: String, detail: String?, label: String?): String = when (code) {
        "stale_revision" -> "${label ?: "Un servicio"} cambió mientras lo veías. No se intercambió nada."
        "not_found" -> "Uno de los dos servicios ya no existe. No se intercambió nada."
        "invalid_request" -> "Esos dos servicios no se pueden intercambiar así. No se intercambió nada."
        "ambiguous_target", "integrity_conflict" ->
            "${label ?: "Uno de los dos servicios"} tiene datos que no cuadran; revísalo en la web. No se intercambió nada."
        "forbidden" -> FORBIDDEN
        else -> "No se pudo intercambiar. No se intercambió nada."
    }

    @Suppress("UNUSED_PARAMETER")
    fun registerRefusal(code: String, detail: String?): String = when (code) {
        "stale_revision" -> "El registro cambió mientras lo veías. Revisa y vuelve a intentar."
        "engine_not_v3" -> "El registro solo se usa con el planeador v3."
        "forbidden" -> FORBIDDEN
        else -> "No se pudo registrar. Revisa y vuelve a intentar."
    }

    const val REGISTER_BODY = "Guarda quién puede servir en cada lugar ese mes, según las reglas y los Tipos guardados. El saldo de equidad lo usa al generar."
    fun registerReplace(recordedAt: String): String = "Reemplaza el registro del ${recordedAt.take(10)}."
    const val REGISTER_FROZEN = "El mes ya tiene servicios guardados: después de registrar, su registro ya no se puede reemplazar."
    const val REGISTER_BINDS = "Este mes ya tiene servicios guardados: su registro ya no se puede reemplazar."
    const val REGISTER_DEV = "Estás en dev: el registro se guarda en los datos reales."
    const val REGISTER_SAVED_RULES = "Usa las reglas y los Tipos guardados ahora."
}
