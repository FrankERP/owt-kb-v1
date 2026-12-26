package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// An admin changes who serves in ONE service from the app (ADR-0091 A-W4; the iPhone's API/TeamEdit.swift and the logic
// of Views/TeamEditViews.swift; spec `docs/superpowers/specs/2026-12-02-native-team-edit-design.md`). The server judges
// everything: the chat card's editor replays the edit list on the stored month, checks the solver's rules, signs what it
// judged and saves it through `/admin`'s own writer. This file holds the app's side:
//
//  - the edits and the two bodies, key for key as `native/contract/team-edit-bodies.json` says;
//  - what a check or a save answered (`TeamCheckOutcome`, `TeamSaveOutcome`);
//  - `TeamEditCopy`, the phone's own words for every refusal (the editor's text is a model's, D10);
//  - `TeamEditState`, the one place that decides what an answer does to the screen (D8): only the newest check lands;
//    the board on screen is a landed answer's, or, while a check is on its way, a PREVIEW of that one edit drawn over
//    a landed clean board and marked «Revisando…» (A7: it only shows; it is never saved and never judged); «Guardar»
//    sends the landed answer's `changes` as they came; a save whose answer was lost is re-sent as the SAME body.
//
// Two targets, as on the iPhone: a saved service of a month (A-W4), or a service of a month proposal not created yet
// (A-M2, «Editar la propuesta», from «Generar mes»). Only the bodies' keys, the doors and the save's outcome differ.

// MARK: The edits

/** A seat of the service: its row and the person, by the month's token (never a member id). */
data class TeamSeatRef(val row: String, val member: String)

/** One change the admin made. Every edit names the one service the screen edits (D4). */
sealed interface TeamEdit {
    data class Place(val row: String, val member: String, val force: Boolean = false) : TeamEdit
    data class Clear(val row: String, val member: String) : TeamEdit
    data class Exchange(val a: TeamSeatRef, val b: TeamSeatRef, val force: Boolean = false) : TeamEdit

    /** The same edit with «Asignar de todos modos» (D6); a clear is never forced. */
    val forced: TeamEdit
        get() = when (this) {
            is Place -> copy(force = true)
            is Exchange -> copy(force = true)
            is Clear -> this
        }

    /** The same edit, `force` aside: a forced resend previews as the edit it forces. */
    val unforced: TeamEdit
        get() = when (this) {
            is Place -> copy(force = false)
            is Exchange -> copy(force = false)
            is Clear -> this
        }

    /** The rows this edit touches (the preview marks them «Revisando…»). */
    val rows: Set<String>
        get() = when (this) {
            is Place -> setOf(row)
            is Clear -> setOf(row)
            is Exchange -> setOf(a.row, b.row)
        }

    /** The wire object, as the editor's schema takes it. `force` only when true, as the card sends it. */
    fun wire(service: String): JsonObject {
        fun seat(ref: TeamSeatRef) = JsonObject(mapOf("service" to JsonPrimitive(service), "row" to JsonPrimitive(ref.row), "member" to JsonPrimitive(ref.member)))
        return when (this) {
            is Place -> JsonObject(
                buildMap {
                    put("op", JsonPrimitive("place")); put("service", JsonPrimitive(service)); put("row", JsonPrimitive(row)); put("member", JsonPrimitive(member))
                    if (force) put("force", JsonPrimitive(true))
                },
            )
            is Clear -> JsonObject(mapOf("op" to JsonPrimitive("clear"), "service" to JsonPrimitive(service), "row" to JsonPrimitive(row), "member" to JsonPrimitive(member)))
            is Exchange -> JsonObject(
                buildMap {
                    put("op", JsonPrimitive("exchange")); put("a", seat(a)); put("b", seat(b))
                    if (force) put("force", JsonPrimitive(true))
                },
            )
        }
    }
}

/**
 * What the sheet edits: a saved service of a month (A-W4), or a service of a month proposal not created yet (A-M2).
 * Only the bodies' keys, the doors and the save's outcome differ.
 */
sealed interface TeamEditTarget {
    data class Service(val month: String, val roleId: String) : TeamEditTarget {
        override val service: String get() = roleId
    }

    /** The proposal's handle and the service's draft id (`PlannedService.draftId`). */
    data class Proposal(val handle: String, override val service: String) : TeamEditTarget

    /** The service every edit names. */
    val service: String

    val isProposal: Boolean get() = this is Proposal

    /** The body's keys that say where: `{ month }` or `{ proposal, service }` (A-M2 D2). */
    fun whereKeys(): Map<String, JsonElement> = when (this) {
        is Service -> mapOf("month" to JsonPrimitive(month))
        is Proposal -> mapOf("proposal" to JsonPrimitive(handle), "service" to JsonPrimitive(service))
    }
}

object TeamEditBodies {
    /** `{ month, edits, seat? }` for the check door. */
    fun check(month: String, service: String, edits: List<TeamEdit>, seatRow: String? = null): String =
        check(TeamEditTarget.Service(month, service), edits, seatRow)

    /** `{ month, changes }` for the save door, with `changes` exactly as the check answered them. */
    fun save(month: String, changes: JsonElement): String = save(TeamEditTarget.Service(month, ""), changes)

    /** `{ month | proposal + service, edits, seat? }` for the target's check door. */
    fun check(target: TeamEditTarget, edits: List<TeamEdit>, seatRow: String? = null): String {
        val service = target.service
        return JsonObject(
            buildMap {
                putAll(target.whereKeys())
                put("edits", JsonArray(edits.map { it.wire(service) }))
                if (seatRow != null) put("seat", JsonObject(mapOf("service" to JsonPrimitive(service), "row" to JsonPrimitive(seatRow))))
            },
        ).toString()
    }

    /** `{ month | proposal + service, changes }` for the target's save door, `changes` as they came. */
    fun save(target: TeamEditTarget, changes: JsonElement): String =
        JsonObject(target.whereKeys() + ("changes" to changes)).toString()
}

// MARK: The answers

@Serializable
data class TeamCheckAnswer(
    val refused: Boolean? = null,
    val code: String? = null,
    val detail: String? = null,
    val retry: Boolean? = null,
    val board: List<Service>? = null,
    val changes: List<Change>? = null,
    val refusal: Refusal? = null,
    val needsCard: Boolean? = null,
    val warnings: List<Warning>? = null,
    val monthCheck: MonthCheck? = null,
    val candidates: List<Candidate>? = null,
) {
    @Serializable
    data class Member(
        val token: String,
        val name: String,
        val unavailable: Boolean = false,
        /** Their photo, by token (the app doors only): a face for anyone a change brings in too. */
        val photo: String? = null,
    )

    @Serializable
    data class Seat(
        val row: String,
        val label: String,
        /** How many the month's plan wants in this row; null when it says nothing. */
        val target: Int? = null,
        val members: List<Member> = emptyList(),
    ) {
        val id: String get() = row
    }

    @Serializable
    data class Service(
        val service: String,
        val label: String,
        val date: String,
        val editable: Boolean = false,
        val seats: List<Seat> = emptyList(),
    )

    @Serializable
    data class Change(
        val service: String,
        /** The lines the confirmation shows, as the save compares them on a fresh read. */
        val lines: List<String> = emptyList(),
        /**
         * Display only: the board draws «Entra» from it. A missing or unreadable diff draws no marks and never fails
         * the answer (the save sends the raw `changes`, not this).
         */
        @Serializable(with = LenientDiffSerializer::class) val diff: Diff? = null,
    ) {
        /** Who a change takes in and out of each row, against the stored service. */
        @Serializable
        data class Diff(val added: List<DiffSeat>? = null, val removed: List<DiffSeat>? = null)

        @Serializable
        data class DiffSeat(val row: String, val member: String)
    }

    @Serializable
    data class Rule(val sentence: String)

    @Serializable
    data class Prompt(val rules: List<Rule> = emptyList())

    @Serializable
    data class Refusal(
        /** The edit the replay refused; null when the judge refused the result as a whole. */
        val index: Int? = null,
        val code: String,
        /** Present only for the planner's own reasons (the door drops the rest, D10). */
        val sentence: String? = null,
        val prompt: Prompt? = null,
    )

    @Serializable
    data class Warning(
        val service: String,
        val sentence: String,
        /** A proposal's check (A-M2): true on the findings the save confirms. */
        val confirm: Boolean? = null,
    )

    @Serializable
    data class MonthCheck(val checked: Boolean, val rules: List<String> = emptyList())

    @Serializable
    data class Candidate(
        val token: String,
        val name: String,
        /** False when they marked this date unavailable: information, never a block (D6). */
        val available: Boolean = true,
        val alreadyAssigned: Boolean = false,
        val undeclared: Boolean = false,
        /** A seat clash: shown, never forceable. */
        val blocked: String? = null,
        /** A solver rule: forceable after «¿Asignar de todos modos?». */
        val rule: String? = null,
        val load: Int = 0,
        /** Their photo, by token (the app doors only, Frank 2026-12-10). */
        val photo: String? = null,
    ) {
        val id: String get() = token
    }

    /** The one service's board (the door narrows it, D5). */
    val service: Service? get() = board?.firstOrNull()
}

/** A diff that does not read as one is no diff (never a failed answer). */
internal object LenientDiffSerializer : KSerializer<TeamCheckAnswer.Change.Diff?> {
    override val descriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): TeamCheckAnswer.Change.Diff? {
        val element = (decoder as JsonDecoder).decodeJsonElement()
        if (element is JsonNull) return null
        return runCatching { BackstageJson.decodeFromJsonElement(TeamCheckAnswer.Change.Diff.serializer(), element) }.getOrNull()
    }

    override fun serialize(encoder: Encoder, value: TeamCheckAnswer.Change.Diff?) {
        val element = value?.let { BackstageJson.encodeToJsonElement(TeamCheckAnswer.Change.Diff.serializer(), it) } ?: JsonNull
        (encoder as JsonEncoder).encodeJsonElement(element)
    }
}

sealed interface TeamCheckOutcome {
    /** A `200`: an answer, or the editor's refusal. [changes] keeps the raw JSON value for the save. */
    data class Answer(val answer: TeamCheckAnswer, val changes: JsonElement?) : TeamCheckOutcome
    /** `400`: a body the door refused (a phone bug; nothing was judged). */
    data object Invalid : TeamCheckOutcome
    /** `403`: not an admin any more. */
    data object Forbidden : TeamCheckOutcome
    /** `404`: the service is not in that month any more. */
    data object NotFound : TeamCheckOutcome
    /** A lost answer, `503`, or anything unreadable. */
    data object Failed : TeamCheckOutcome

    companion object {
        fun from(status: Int, body: ByteArray): TeamCheckOutcome = when (status) {
            in 200..299 -> {
                val text = body.decodeToString()
                runCatching { BackstageJson.decodeFromString(TeamCheckAnswer.serializer(), text) }.getOrNull()
                    ?.let { Answer(it, rawChanges(text)) } ?: Failed
            }
            400 -> Invalid
            403 -> Forbidden
            404 -> NotFound
            else -> Failed
        }

        /** The answer's `changes` as the JSON value it came as, never re-encoded from classes (D8). */
        fun rawChanges(text: String): JsonElement? {
            val obj = runCatching { BackstageJson.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null
            return obj["changes"]?.takeIf { it !is JsonNull }
        }
    }
}

sealed interface TeamSaveOutcome {
    /** Every service `saved` or `already`. */
    data class Done(val noticesUnconfirmed: Boolean) : TeamSaveOutcome
    /** `stale_revision`: someone changed the service since the check. */
    data object Changed : TeamSaveOutcome
    /** The month could not be read (`retry: true`): the same body may go again. */
    data object Retry : TeamSaveOutcome
    /** Any other refusal: not written by this attempt. The code picks the line. */
    data class Refused(val code: String, val detail: String?) : TeamSaveOutcome
    /** The save stopped with something not written: read the stored state again. */
    data object Recheck : TeamSaveOutcome
    /** It may have landed: only the same body again settles it. */
    data object Unknown : TeamSaveOutcome
    /** The door refused the body before the editor (`400`). */
    data object Invalid : TeamSaveOutcome
    /** `404`: the service is gone. */
    data object NotFound : TeamSaveOutcome
    data object Forbidden : TeamSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): TeamSaveOutcome = when (status) {
            in 200..299 -> answered(body.decodeToString())
            400 -> Invalid
            403 -> Forbidden
            404 -> NotFound
            else -> Unknown
        }

        private fun answered(text: String): TeamSaveOutcome {
            val obj = runCatching { BackstageJson.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return Unknown
            fun str(key: String) = (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            fun bool(key: String) = (obj[key] as? JsonPrimitive)?.booleanOrNull
            // A refusal's fields, read apart: a refusal's `services` is a list of ids, a save's a list of `{service, status}`.
            if (bool("refused") == true) {
                return when (val code = str("code")) {
                    "outcome_unknown" -> Unknown
                    "stale_revision" -> Changed
                    else -> if (bool("retry") == true) Retry else Refused(code ?: "error", str("detail"))
                }
            }
            val services = obj["services"]
            val statuses = when (services) {
                null, is JsonNull -> emptyList()
                is JsonArray -> services.map { row ->
                    ((row as? JsonObject)?.get("status") as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: return Unknown
                }
                else -> return Unknown
            }
            if (statuses.isNotEmpty() && statuses.all { it == "saved" || it == "already" }) return Done(bool("noticesUnconfirmed") == true)
            if (str("next") == "check_again" || statuses.any { it == "notSavedRecheck" || it == "notSavedGroup" }) return Recheck
            return Unknown
        }
    }
}

// MARK: The phone's words (D10)

object TeamEditCopy {
    const val TITLE = "Editar equipo"
    const val ENTRY_SUBTITLE = "Quién sirve en este servicio"
    const val EYEBROW = "EDITAR EQUIPO"
    const val FORBIDDEN = "Editar equipo es para los admins."
    const val GONE = "Este servicio ya no existe en ese mes."
    const val READ_ONLY = "Este servicio no se puede editar aquí; hazlo en la web."
    const val CHECK_FAILED = "No se pudo revisar. Revisa tu conexión."
    const val CHECK_INVALID = "No se pudo revisar ese cambio."
    const val UNCHECKED = "Sin revisar las reglas del mes."
    const val NEEDS_CARD = "Hay una regla sin confirmar; vuelve a asignar a esa persona para confirmarla."
    const val NO_NEW_ROW = "Para agregar otro instrumento, usa la web."
    const val FORCE_TITLE = "¿Asignar de todos modos?"
    const val SAVED = "Equipo guardado"
    const val SAVED_NOTICES_UNCONFIRMED = "Equipo guardado. No pudimos confirmar los avisos por correo."
    const val CHANGED = "Alguien cambió este servicio mientras lo editabas."
    const val RETRY = "No se pudo leer el mes. No se guardó nada en este intento."
    const val RECHECK = "No se guardó el cambio."
    const val UNKNOWN = "No sabemos si se guardó."
    const val INVALID = "No se pudo guardar."
    const val FALLBACK = "No se pudo hacer este cambio."

    // The screen's own words (Views/TeamEditViews.swift).
    const val SAVING = "Guardando…"
    const val REVISING = "Revisando…"
    const val SAVE = "Guardar"
    const val CANCEL = "Cancelar"
    const val CLOSE = "Cerrar"
    const val UNDO = "Deshacer"
    const val TRY_AGAIN = "Intentar de nuevo"
    const val SAVE_AGAIN = "Guardar de nuevo"
    const val DISCARD_AND_RELOAD = "Descartar y volver a cargar"
    const val RELOAD = "Volver a cargar"
    const val CHECK_AGAIN = "Revisar de nuevo"
    const val CONFIRM_TITLE = "¿Guardar?"
    const val ADD = "Añadir"
    const val NOBODY_YET = "Nadie todavía"
    const val UNAVAILABLE = "No disponible"
    const val ENTERS = "Entra"
    const val LOADING = "Cargando el equipo"
    const val NO_CHANGES_YET = "Sin cambios todavía"
    const val NOTHING_TO_SAVE = "Nada que guardar"
    const val PERSON_UNAVAILABLE = "Marcó que no está disponible ese día."
    const val CHANGE_PERSON = "Cambiar por otra persona"
    const val SWAP_WITH = "Intercambiar lugar con"
    const val SWAP_HINT = "Toca a alguien y cambian de lugar entre sí."
    const val RULE_NOTHING_SAVED = "Nada se guarda todavía: después aún falta «Guardar»."
    const val RULE_NO = "No asignar"
    const val RULE_YES = "Asignar de todos modos"
    const val RULE_LEAD_ASK = "Este cambio rompe una regla del planeador."
    const val PICKER_ADD = "Añadir a"
    const val PICKER_NOBODY = "No hay nadie más para este lugar."
    const val PICKER_SEARCH = "Buscar por nombre"
    const val PICKER_NO_MATCH = "Nadie se llama así."
    const val PICKER_LOAD = "VECES ESTE MES"
    const val PICKER_ASKS = "Te pregunta antes de asignar"
    const val PICKER_SEARCHING = "Buscando a quién poner"

    fun changeHint(name: String, label: String): String = "Sale $name y eliges quién entra a $label"
    fun removeFrom(label: String): String = "Quitar de $label"
    fun pickerInstead(name: String): String = "En lugar de $name"
    fun ruleLeadPick(name: String, label: String, replacing: String?): String =
        "Poner a $name en $label${replacing?.let { " en lugar de $it" } ?: ""} rompe una regla del planeador."
    fun load(n: Int): String = "Lleva $n ${if (n == 1) "vez" else "veces"} este mes."
    fun toSave(n: Int): String = "$n ${if (n == 1) "cambio" else "cambios"} por guardar"
    fun more(n: Int): String = "y $n más"
    fun warnings(n: Int): String = "$n ${if (n == 1) "aviso" else "avisos"}"

    /** «2 de 2» (short while under the target); a row with no target shows its count alone; null for an empty one. */
    fun count(seat: TeamCheckAnswer.Seat): Pair<String, Boolean>? {
        val n = seat.members.size
        val target = seat.target
        return when {
            target != null -> "$n de $target" to (n < target)
            n > 0 -> "$n" to false
            else -> null
        }
    }

    /** The replay's refusals whose sentence is the planner's own reason (the door keeps only these). */
    val humanCodes: Set<String> = setOf("hard_rule", "same_category_double", "member_not_eligible", "date_invalid", "row_exists")

    /** Every refusal code the editor answers, in the phone's words. */
    val byCode: Map<String, String> = mapOf(
        // The replay (`ReplayCode`).
        "unknown_service" to "Ese servicio no es de este mes.",
        "column_not_created" to READ_ONLY,
        "unknown_row" to "Ese lugar no existe en este servicio.",
        "row_not_on_column" to "Ese lugar no existe en este servicio.",
        "already_in_cell" to "Esa persona ya está en ese lugar.",
        "member_not_in_cell" to "Esa persona ya no está en ese lugar.",
        "member_not_eligible" to "Esa persona no puede servir en ese lugar.",
        "same_category_double" to "Esa persona ya tiene otro lugar de ese tipo en este servicio.",
        "same_seat" to "Es el mismo lugar.",
        "hard_rule" to "Ese cambio rompe una regla.",
        "cell_limit" to "Ese lugar ya está lleno.",
        "too_many_edits" to "Son demasiados cambios a la vez; guarda primero.",
        "server_error" to "No se pudo revisar este cambio.",
        "judge_disagreement" to "No se pudo revisar este cambio.",
        // The judge (`JudgeCode`).
        "not_editable" to READ_ONLY,
        "date_changed" to "Este cambio no se puede hacer desde el iPhone.",
        "type_changed" to "Este cambio no se puede hacer desde el iPhone.",
        "header_invalid" to "Este cambio no se puede hacer desde el iPhone.",
        "past_counts" to "«Cuenta para equidad» no se puede cambiar en un mes que ya pasó.",
        "date_invalid" to "Esa fecha no es válida para este servicio.",
        "row_exists" to "Ese lugar ya existe en este mes.",
        // The editor's own refusals before any judgement.
        "forbidden" to FORBIDDEN,
        "integrity_conflict" to "El servidor no puede revisar las reglas ahora.",
    )

    /** A save's refusal details, which say more than the code. */
    val saveDetail: Map<String, String> = mapOf(
        "not_the_checked" to "El servicio o las reglas cambiaron desde que lo revisaste. No se guardó nada en este intento.",
        "needs_card" to "Falta confirmar una regla. No se guardó nada en este intento.",
        "not_editable" to "Este servicio no se puede editar aquí. No se guardó nada en este intento.",
        "engine_not_v3" to "El servidor no puede revisar las reglas ahora. No se guardó nada en este intento.",
        "no_secret" to "El servidor no puede revisar las reglas ahora. No se guardó nada en este intento.",
        "sources" to RETRY,
    )

    fun refusal(refusal: TeamCheckAnswer.Refusal): String {
        val sentence = refusal.sentence
        if (refusal.code in humanCodes && !sentence.isNullOrEmpty()) return sentence
        return byCode[refusal.code] ?: FALLBACK
    }

    /** A board-less refused check: the detail when it says more, else the code. */
    fun refusedCheck(code: String?, detail: String?): String {
        if (detail == "sources") return "No se pudo leer el mes. Intenta de nuevo."
        if (detail != null && detail != "not_the_checked" && detail != "needs_card") {
            saveDetail[detail]?.let { return it.replace(" No se guardó nada en este intento.", "") }
        }
        return code?.let { byCode[it] } ?: FALLBACK
    }

    fun savedRefusal(code: String, detail: String?): String {
        if (detail != null) saveDetail[detail]?.let { return it }
        return (byCode[code] ?: "No se pudo guardar este cambio.") + " No se guardó nada en este intento."
    }
}

// MARK: The rules (D8)

/**
 * The editor's state and every transition an answer causes. Pure: no network, no clock. Mutable like the iPhone's
 * struct; [copy] gives the snapshot a screen observes.
 */
class TeamEditState private constructor(private var s: Fields) {
    /** A check that landed, with the list it was checked for and its `changes` as the JSON value it came as. */
    data class Landed(val answer: TeamCheckAnswer, val changes: JsonElement?, val edits: List<TeamEdit>)

    /** A board check on its way: its number and the list it carries. */
    data class Ticket(val number: Int, val edits: List<TeamEdit>)

    /** A landed answer with no refusal: the board that list comes to, a preview's base. */
    data class CleanBoard(val edits: List<TeamEdit>, val service: TeamCheckAnswer.Service)

    /** The candidates a row's check answered, for the list it was asked with, over the board they were asked over. */
    data class CachedCandidates(val edits: List<TeamEdit>, val board: TeamCheckAnswer.Service?, val list: List<TeamCheckAnswer.Candidate>)

    data class SeatAsk(val row: String, val edits: List<TeamEdit>, val board: TeamCheckAnswer.Service?)

    /** What the board draws: a landed board, or the in-flight edit over a clean one (A7). */
    data class Shown(
        val service: TeamCheckAnswer.Service,
        /** The rows the in-flight check may still change; empty when nothing is on its way. */
        val revising: Set<String>,
    )

    /** «¿Asignar de todos modos?» for the last edit (D6). */
    data class ForceAsk(val sentence: String, val rules: List<String>)

    /** What the last save came to, for the screen. */
    sealed interface SaveResult {
        data class Done(val noticesUnconfirmed: Boolean) : SaveResult
        /** Someone changed the service: «Volver a cargar» re-opens from the stored state. */
        data object Changed : SaveResult
        /** The same body may go again («Intentar de nuevo»). */
        data object Retry : SaveResult
        /** Not written by this attempt: «Revisar de nuevo» checks the same list again. */
        data class Refused(val reason: String) : SaveResult
        /** Something was not written: «Revisar de nuevo» re-opens from the stored state. */
        data object Recheck : SaveResult
        /** It may have landed: «Guardar de nuevo» sends the same body. */
        data object Unknown : SaveResult
        /** The door refused (`400`/`404`): «Revisar de nuevo» re-opens. */
        data class Failed(val reason: String) : SaveResult
        data object Forbidden : SaveResult

        val line: String
            get() = when (this) {
                is Done -> if (noticesUnconfirmed) TeamEditCopy.SAVED_NOTICES_UNCONFIRMED else TeamEditCopy.SAVED
                Changed -> TeamEditCopy.CHANGED
                Retry -> TeamEditCopy.RETRY
                is Refused -> reason
                Recheck -> TeamEditCopy.RECHECK
                Unknown -> TeamEditCopy.UNKNOWN
                is Failed -> reason
                Forbidden -> TeamEditCopy.FORBIDDEN
            }
    }

    private data class Fields(
        val target: TeamEditTarget,
        val edits: List<TeamEdit> = emptyList(),
        val landed: Landed? = null,
        val inFlight: Ticket? = null,
        val checks: Int = 0,
        val seatNumber: Int = 0,
        val notice: String? = null,
        val ask: ForceAsk? = null,
        val openFailed: Boolean = false,
        val gone: Boolean = false,
        val forbidden: Boolean = false,
        val pending: String? = null,
        val saving: Boolean = false,
        val saveResult: SaveResult? = null,
        val clean: List<CleanBoard> = emptyList(),
        val known: Map<String, TeamCheckAnswer.Member> = emptyMap(),
        val candidates: Map<String, CachedCandidates> = emptyMap(),
        val seatAsk: SeatAsk? = null,
        val carried: String? = null,
        val sentBack: Int = 0,
        val ended: String? = null,
    )

    constructor(roleId: String, month: String) : this(Fields(target = TeamEditTarget.Service(month, roleId)))

    constructor(target: TeamEditTarget) : this(Fields(target = target))

    val target: TeamEditTarget get() = s.target
    /** The service the edits name (a role id, or a proposal's draft id). */
    val roleId: String get() = s.target.service
    /** The month a saved service's doors read (`YYYY-MM`); empty for a proposal. */
    val month: String get() = (s.target as? TeamEditTarget.Service)?.month ?: ""
    /** The list the admin built, in order. */
    val edits: List<TeamEdit> get() = s.edits
    val landed: Landed? get() = s.landed
    val inFlight: Ticket? get() = s.inFlight
    /** Candidate checks count apart: a candidate answer never lands on the board (D8). */
    val seatNumber: Int get() = s.seatNumber
    /** A line under the board: why the last edit went, or why a check failed. */
    val notice: String? get() = s.notice
    val ask: ForceAsk? get() = s.ask
    /** The opening check failed: the screen has only the line and «Intentar de nuevo». */
    val openFailed: Boolean get() = s.openFailed
    /** The service is gone from that month (404). */
    val gone: Boolean get() = s.gone
    val forbidden: Boolean get() = s.forbidden
    /** An unsettled save body; leaving the screen keeps it. */
    val pending: String? get() = s.pending
    val saving: Boolean get() = s.saving
    val saveResult: SaveResult? get() = s.saveResult
    /** Counts what the server sent back (a dropped edit, a prompt, a refused list): the warning haptic. */
    val sentBack: Int get() = s.sentBack
    /**
     * A proposal target only: the version is over (A-M2 D6). The sheet closes with this line and the plan offers
     * «Generar de nuevo».
     */
    val ended: String? get() = s.ended

    val board: TeamCheckAnswer.Service? get() = s.landed?.answer?.service
    val editable: Boolean get() = board?.editable == true
    val checking: Boolean get() = s.inFlight != null
    /** No new edit while a save is unsettled or a prompt is open. */
    val canEdit: Boolean get() = editable && s.pending == null && !s.saving && s.ask == null && !s.gone && !s.forbidden && s.ended == null

    /** «Guardar»: the landed answer is for the list on screen and has exactly one clean change. */
    val canSave: Boolean
        get() {
            val landed = s.landed ?: return false
            if (s.inFlight != null || s.pending != null || s.saving || s.ask != null || s.saveResult != null) return false
            val answer = landed.answer
            return answer.refusal == null && answer.needsCard != true && answer.changes?.size == 1 &&
                landed.changes != null && landed.edits == s.edits
        }

    /**
     * The board to draw (A7). With no check on its way, the landed board. While one is: the clean board of the same
     * list (an undo, a re-check), or the clean board of the list less its last edit with that edit drawn over it.
     * Anything it cannot draw for certain shows the landed board.
     */
    val shown: Shown?
        get() {
            val board = board ?: return null
            val flight = s.inFlight ?: return Shown(board, emptySet())
            val target = flight.edits
            cleanBoard(target)?.let { same -> return Shown(same, differingRows(board, same)) }
            val last = target.lastOrNull()
            if (last != null) {
                val base = cleanBoard(target.dropLast(1))
                val next = base?.let { apply(last, it, s.known) }
                if (next != null) return Shown(next, last.rows)
            }
            return Shown(board, emptySet())
        }

    private fun cleanBoard(list: List<TeamEdit>): TeamCheckAnswer.Service? {
        val wanted = list.map { it.unforced }
        return s.clean.lastOrNull { board -> board.edits.map { it.unforced } == wanted }?.service
    }

    /** A row's candidates, if they were asked with the list on screen. */
    fun cachedCandidates(row: String): List<TeamCheckAnswer.Candidate>? {
        val kept = s.candidates[row] ?: return null
        if (kept.edits != s.edits || kept.board != board || checking) return null
        return kept.list
    }

    private fun remember(service: TeamCheckAnswer.Service) {
        val known = s.known.toMutableMap()
        for (seat in service.seats) for (member in seat.members) known[member.token] = member
        s = s.copy(known = known)
    }

    /** The preview bases and the candidates go with the stored state they came from. */
    private fun forgetBoards() {
        s = s.copy(clean = emptyList())
        forgetCandidates()
    }

    /** A fresh sitting or a refused save: the rows' candidates are asked again (others may have changed who is free). */
    fun forgetCandidates() {
        s = s.copy(candidates = emptyMap(), seatAsk = null)
    }

    /** The lines the confirmation shows. */
    val confirmationLines: List<String> get() = s.landed?.answer?.changes?.firstOrNull()?.lines.orEmpty()

    /**
     * The rule findings the save confirms (A-M2 A2): when the landed change carries `confirms`, the strip's sentences the
     * check marked `confirm`, so every confirmed finding is on screen at the tap.
     */
    val confirmedSentences: List<String>
        get() {
            val first = (s.landed?.changes as? JsonArray)?.firstOrNull() as? JsonObject ?: return emptyList()
            val confirms = first["confirms"] as? JsonArray
            if (confirms.isNullOrEmpty()) return emptyList()
            return s.landed?.answer?.warnings.orEmpty().filter { it.confirm == true }.map { it.sentence }
        }

    /** The «Guardar» confirmation's title and message, by target. */
    val confirmationTitle: String get() = if (s.target.isProposal) ProposalEditCopy.CONFIRM_TITLE else TeamEditCopy.CONFIRM_TITLE

    val confirmationMessage: String
        get() {
            if (!s.target.isProposal) return confirmationLines.joinToString("\n")
            val parts = confirmationLines.toMutableList()
            val forced = confirmedSentences
            if (forced.isNotEmpty()) parts += listOf("", ProposalEditCopy.FORCED_HEADER) + forced
            parts += listOf("", ProposalEditCopy.NOBODY_NOTIFIED)
            return parts.joinToString("\n")
        }

    // MARK: Board checks

    /** A check of [next]; null when no check may start (a save unsettled, or too many edits). */
    fun begin(next: List<TeamEdit>): Ticket? {
        if (s.pending != null || s.saving) return null
        if (next.size > MAX_EDITS) {
            s = s.copy(notice = TeamEditCopy.byCode["too_many_edits"])
            return null
        }
        val ticket = Ticket(s.checks + 1, next)
        s = s.copy(checks = ticket.number, inFlight = ticket, edits = next, ask = null)
        return ticket
    }

    /**
     * One check's answer. Only the newest lands. Answers the list to check next, if any (a refused edit is dropped and
     * the rest judged again, as the card does).
     */
    fun land(ticket: Ticket, outcome: TeamCheckOutcome): List<TeamEdit>? {
        if (s.inFlight != ticket) return null
        val carry = s.carried
        s = s.copy(inFlight = null, carried = null)
        when (outcome) {
            is TeamCheckOutcome.Answer -> {
                val answer = outcome.answer
                if (answer.board == null) {
                    // A proposal that is over (edited elsewhere, started, expired): the sheet closes (A-M2 D6).
                    val over = if (s.target.isProposal && answer.refused == true) ProposalEditCopy.gone(answer.code, answer.detail) else null
                    if (over != null) {
                        s = s.copy(ended = over)
                        return null
                    }
                    // A refused check with nothing to show (the month unreadable, a bad token): keep the last landed
                    // answer, and drop the edit that could not be checked.
                    s = s.copy(sentBack = s.sentBack + 1)
                    revert(TeamEditCopy.refusedCheck(answer.code, answer.detail))
                    if (answer.code == "forbidden") s = s.copy(forbidden = true)
                    return null
                }
                s = s.copy(landed = Landed(answer, outcome.changes, ticket.edits), openFailed = false)
                answer.service?.let { service ->
                    remember(service)
                    if (answer.refusal == null) {
                        val clean = s.clean.filter { it.edits != ticket.edits } + CleanBoard(ticket.edits, service)
                        s = s.copy(clean = if (clean.size > MAX_EDITS + 1) clean.drop(1) else clean)
                    }
                }
                val refusal = answer.refusal
                if (refusal == null) {
                    s = s.copy(notice = carry)
                    return null
                }
                s = s.copy(sentBack = s.sentBack + 1)
                val index = refusal.index
                if (index != null) {
                    if (refusal.code == "hard_rule" && index == ticket.edits.size - 1) {
                        s = s.copy(ask = ForceAsk(TeamEditCopy.refusal(refusal), refusal.prompt?.rules?.map { it.sentence }.orEmpty()), notice = null)
                        return null
                    }
                    val line = TeamEditCopy.refusal(refusal)
                    s = s.copy(notice = line)
                    if (index !in ticket.edits.indices) return null
                    s = s.copy(carried = line)
                    return ticket.edits.filterIndexed { i, _ -> i != index }
                }
                // The judge refused the result as a whole: «Guardar» stays off; «Deshacer» stays.
                s = s.copy(notice = TeamEditCopy.refusal(refusal))
                return null
            }
            TeamCheckOutcome.NotFound -> s = s.copy(gone = true)
            TeamCheckOutcome.Forbidden -> s = s.copy(forbidden = true, notice = TeamEditCopy.FORBIDDEN)
            TeamCheckOutcome.Invalid -> revert(TeamEditCopy.CHECK_INVALID)
            TeamCheckOutcome.Failed -> revert(TeamEditCopy.CHECK_FAILED)
        }
        return null
    }

    private fun revert(line: String) {
        // The landed list, less the edit its own answer refused: that edit is never put back.
        val landed = s.landed
        var back = landed?.edits.orEmpty()
        val index = landed?.answer?.refusal?.index
        if (index != null && index in back.indices) back = back.filterIndexed { i, _ -> i != index }
        s = s.copy(edits = back, notice = line, openFailed = if (landed == null) true else s.openFailed)
    }

    /** «Asignar» forces the last edit; «Cancelar» drops it. Answers the list to check next. */
    fun answerAsk(force: Boolean): List<TeamEdit>? {
        val last = s.edits.lastOrNull()
        if (s.ask == null || last == null) return null
        s = s.copy(ask = null)
        return if (force) s.edits.dropLast(1) + last.forced else s.edits.dropLast(1)
    }

    // MARK: Candidates

    fun beginSeat(row: String? = null): Int {
        s = s.copy(seatNumber = s.seatNumber + 1, seatAsk = row?.let { SeatAsk(it, s.edits, board) })
        return s.seatNumber
    }

    /** Closing the sheet or picking someone: a late answer is dropped. */
    fun closeSeat() {
        s = s.copy(seatNumber = s.seatNumber + 1)
    }

    /** What a candidate check did to the sheet; null for a late answer (the sheet moved on). */
    sealed interface SeatAnswer {
        data class Candidates(val list: List<TeamCheckAnswer.Candidate>) : SeatAnswer
        /** The sheet closes; its line is the screen's [notice]. */
        data object Closed : SeatAnswer
    }

    /** One candidate check's answer. It never touches the board or [landed] (D8). */
    fun landSeat(number: Int, outcome: TeamCheckOutcome): SeatAnswer? {
        if (number != s.seatNumber) return null
        when (outcome) {
            is TeamCheckOutcome.Answer -> {
                val answer = outcome.answer
                val list = answer.candidates
                if (list != null) {
                    val known = s.known.toMutableMap()
                    for (c in list) if (known[c.token] == null) known[c.token] = TeamCheckAnswer.Member(c.token, c.name, !c.available, c.photo)
                    val ask = s.seatAsk
                    val candidates = if (ask != null) s.candidates + (ask.row to CachedCandidates(ask.edits, ask.board, list)) else s.candidates
                    s = s.copy(known = known, candidates = candidates)
                    return SeatAnswer.Candidates(list)
                }
                val over = if (s.target.isProposal && answer.refused == true) ProposalEditCopy.gone(answer.code, answer.detail) else null
                if (over != null) {
                    s = s.copy(ended = over, seatNumber = s.seatNumber + 1)
                    return SeatAnswer.Closed
                }
                if (answer.code == "forbidden") s = s.copy(forbidden = true)
                s = s.copy(notice = answer.refusal?.let(TeamEditCopy::refusal) ?: TeamEditCopy.refusedCheck(answer.code, answer.detail))
            }
            TeamCheckOutcome.NotFound -> s = s.copy(gone = true)
            TeamCheckOutcome.Forbidden -> s = s.copy(forbidden = true, notice = TeamEditCopy.FORBIDDEN)
            TeamCheckOutcome.Invalid -> s = s.copy(notice = TeamEditCopy.CHECK_INVALID)
            TeamCheckOutcome.Failed -> s = s.copy(notice = TeamEditCopy.CHECK_FAILED)
        }
        s = s.copy(seatNumber = s.seatNumber + 1)
        return SeatAnswer.Closed
    }

    // MARK: Save

    /** «Guardar» confirmed: the body, built from the landed answer's raw `changes`. */
    fun beginSave(): String? {
        if (!canSave) return null
        val changes = s.landed?.changes ?: return null
        val body = TeamEditBodies.save(s.target, changes)
        s = s.copy(pending = body, saving = true, saveResult = null)
        return body
    }

    /** «Guardar de nuevo» / «Intentar de nuevo»: the SAME body, never another. */
    fun resendSave(): String? {
        val pending = s.pending
        if (pending == null || s.saving) return null
        s = s.copy(saving = true, saveResult = null)
        return pending
    }

    fun settle(outcome: TeamSaveOutcome) {
        s = s.copy(saving = false)
        s = when (outcome) {
            is TeamSaveOutcome.Done -> s.copy(pending = null, saveResult = SaveResult.Done(outcome.noticesUnconfirmed))
            TeamSaveOutcome.Changed -> s.copy(pending = null, saveResult = SaveResult.Changed)
            TeamSaveOutcome.Retry -> s.copy(saveResult = SaveResult.Retry)
            is TeamSaveOutcome.Refused -> s.copy(pending = null, saveResult = SaveResult.Refused(TeamEditCopy.savedRefusal(outcome.code, outcome.detail)))
            TeamSaveOutcome.Recheck -> s.copy(pending = null, saveResult = SaveResult.Recheck)
            TeamSaveOutcome.Unknown -> s.copy(saveResult = SaveResult.Unknown)
            TeamSaveOutcome.Invalid -> s.copy(pending = null, saveResult = SaveResult.Failed(TeamEditCopy.INVALID))
            TeamSaveOutcome.NotFound -> s.copy(pending = null, saveResult = SaveResult.Failed(TeamEditCopy.GONE))
            TeamSaveOutcome.Forbidden -> s.copy(pending = null, forbidden = true, saveResult = SaveResult.Forbidden)
        }
    }

    /**
     * A proposal save's answer (A-M2 D6): saved closes the sheet; a version that is over closes it with its line; an
     * answer that may have landed keeps the SAME body for «Guardar de nuevo».
     */
    fun settleProposal(outcome: MonthProposalSaveOutcome) {
        s = s.copy(saving = false)
        s = when (outcome) {
            is MonthProposalSaveOutcome.Saved -> s.copy(pending = null, saveResult = SaveResult.Done(false))
            MonthProposalSaveOutcome.Unknown -> s.copy(saveResult = SaveResult.Unknown)
            MonthProposalSaveOutcome.Retry -> s.copy(saveResult = SaveResult.Retry)
            is MonthProposalSaveOutcome.Gone -> s.copy(pending = null, saveResult = null, ended = outcome.line)
            MonthProposalSaveOutcome.Recheck -> s.copy(pending = null, saveResult = SaveResult.Refused(ProposalEditCopy.RECHECK))
            is MonthProposalSaveOutcome.Refused -> s.copy(pending = null, saveResult = SaveResult.Refused(outcome.line))
            MonthProposalSaveOutcome.Forbidden -> s.copy(pending = null, forbidden = true, saveResult = SaveResult.Forbidden)
        }
    }

    /** After a save result that re-opens from the stored state (changed, recheck, failed): the list is dropped, never replayed. */
    fun dropEdits() {
        if (s.pending != null || s.saving) return
        // The old board goes too: a re-open that fails must not show it, or its signed change, as current.
        s = s.copy(landed = null)
        forgetBoards()
        s = s.copy(edits = emptyList(), saveResult = null, notice = null)
    }

    /**
     * «Descartar y volver a cargar» after an answer that stayed unknown: the unsent-again body goes, and the screen
     * re-opens from the stored state. Safe: a later save is checked against the stored revision.
     */
    fun discardPending() {
        // Never on a proposal (D6): a landed save has superseded the base, so a fresh check would answer «superseded»
        // and lose the body. Only «Generar de nuevo» / «Cambiar fechas» drop it.
        if (s.pending == null || s.saving || s.target.isProposal) return
        s = s.copy(pending = null, saveResult = null, landed = null)
        forgetBoards()
        s = s.copy(edits = emptyList(), notice = null)
    }

    /** After a refused save: the result line goes, the list stays for a fresh check. */
    fun clearSaveResult() {
        if (s.pending != null || s.saving) return
        s = s.copy(saveResult = null)
        forgetCandidates()
    }

    // MARK: Building edits

    fun adding(row: String, member: String): List<TeamEdit> = s.edits + TeamEdit.Place(row, member, false)
    fun removing(row: String, member: String): List<TeamEdit> = s.edits + TeamEdit.Clear(row, member)
    fun swapping(a: TeamSeatRef, b: TeamSeatRef): List<TeamEdit> = s.edits + TeamEdit.Exchange(a, b, false)
    val undoing: List<TeamEdit> get() = s.edits.dropLast(1)

    fun copy(): TeamEditState = TeamEditState(s)

    override fun equals(other: Any?): Boolean = other is TeamEditState && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        /** The longest list the door takes (D4). */
        const val MAX_EDITS = 40

        /**
         * «Editar equipo» is offered only for a service dated today or later in Mexico City: an edit of a past one
         * would mail people about a service that already happened. A UI narrowing only; the doors keep the web's reach.
         */
        fun offered(date: String, today: String): Boolean =
            date.length >= 10 && today.length >= 10 && date.take(10) >= today.take(10)

        private fun differingRows(a: TeamCheckAnswer.Service, b: TeamCheckAnswer.Service): Set<String> {
            val before = HashMap<String, List<String>>()
            for (seat in a.seats) before.putIfAbsent(seat.row, seat.members.map { it.token })
            return b.seats.filter { before[it.row] != it.members.map { m -> m.token } }.map { it.row }.toSet()
        }

        /**
         * One edit drawn over a board, or null when it does not fit what the board shows (the server would refuse it;
         * the preview then keeps the landed board rather than guess).
         */
        fun apply(edit: TeamEdit, service: TeamCheckAnswer.Service, known: Map<String, TeamCheckAnswer.Member>): TeamCheckAnswer.Service? {
            val seats = service.seats.toMutableList()
            fun index(row: String) = seats.indexOfFirst { it.row == row }.takeIf { it >= 0 }
            when (edit) {
                is TeamEdit.Place -> {
                    val i = index(edit.row) ?: return null
                    val member = known[edit.member] ?: return null
                    if (seats[i].members.any { it.token == edit.member }) return null
                    seats[i] = seats[i].copy(members = seats[i].members + member)
                }
                is TeamEdit.Clear -> {
                    val i = index(edit.row) ?: return null
                    if (seats[i].members.none { it.token == edit.member }) return null
                    seats[i] = seats[i].copy(members = seats[i].members.filter { it.token != edit.member })
                }
                is TeamEdit.Exchange -> {
                    if (edit.a.row == edit.b.row) return null
                    val i = index(edit.a.row) ?: return null
                    val j = index(edit.b.row) ?: return null
                    val ai = seats[i].members.indexOfFirst { it.token == edit.a.member }.takeIf { it >= 0 } ?: return null
                    val bj = seats[j].members.indexOfFirst { it.token == edit.b.member }.takeIf { it >= 0 } ?: return null
                    if (seats[i].members.any { it.token == edit.b.member } || seats[j].members.any { it.token == edit.a.member }) return null
                    val first = seats[i].members.toMutableList()
                    val second = seats[j].members.toMutableList()
                    val moving = first[ai]
                    first[ai] = second[bj]
                    second[bj] = moving
                    seats[i] = seats[i].copy(members = first)
                    seats[j] = seats[j].copy(members = second)
                }
            }
            return service.copy(seats = seats)
        }
    }
}

// MARK: The screen's pure pieces (Views/TeamEditViews.swift)

/**
 * The three parts of a team, as the service card draws them: the row id says which (the planner's `instrumento:` and
 * `foh:` rows; every other row is a voice).
 */
enum class TeamSection(val id: String, val title: String) {
    Voces("voces", "Voces"),
    Banda("banda", "Banda"),
    Cabina("cabina", "Cabina"),
    ;

    /**
     * The seat whose glyph goes on a face: none in Voces (the section says it), the seat's own label elsewhere. The
     * app turns it into its glyph (its `SeatGlyph`, with this section's [id]).
     */
    fun badge(label: String): String? = if (this == Voces) null else label

    companion object {
        fun of(row: String): TeamSection = when {
            row.startsWith("instrumento:") -> Banda
            row.startsWith("foh:") -> Cabina
            else -> Voces
        }
    }
}

/** What the editor knows about its service before the board lands: the header, and the photos. */
data class TeamEditContext(
    val date: String,
    val title: String,
    val time: String?,
    /** The header's colour, as a service's kind. */
    val tone: ServiceKind,
    /** A seated person's photo by name, only where that name has one photo on the service. */
    val photos: Map<String, String>,
) {
    /** «Domingo 6 dic», then the time. */
    val dayLine: String
        get() {
            val leaf = ServiceDay.leaf(date)
            val day = "${ServiceDay.weekday(date).capitalizedFirst()} ${leaf.second} ${leaf.third}"
            return time?.let { "$day, $it" } ?: day
        }

    companion object {
        /** A service of a month proposal (A-M2): its label and colour; photos by the plan's names. */
        fun of(planned: PlannedService, photos: Map<String, String>): TeamEditContext =
            TeamEditContext(date = planned.date, title = planned.service, time = null, tone = planned.tone, photos = photos)

        fun of(date: String, service: AppService? = null): TeamEditContext = TeamEditContext(
            date = date,
            title = service?.title ?: ServiceDay.weekday(date).capitalizedFirst(),
            time = service?.time,
            tone = service?.kind ?: toneOf(date),
            photos = photosOf(service),
        )

        internal fun toneOf(date: String): ServiceKind = when (ServiceDay.weekday(date)) {
            "domingo" -> ServiceKind.Sunday
            "sábado" -> ServiceKind.Saturday
            else -> ServiceKind.Special
        }

        private fun photosOf(service: AppService?): Map<String, String> {
            val seen = LinkedHashMap<String, MutableSet<String>>()
            for (person in service?.people.orEmpty()) seen.getOrPut(person.name) { mutableSetOf() }.add(person.photo ?: "")
            // Two people with one name, or one with a photo and one without: no photo, never a wrong one.
            return seen.mapNotNull { (name, photos) -> photos.singleOrNull()?.takeIf { it.isNotEmpty() }?.let { name to it } }.toMap()
        }
    }
}

/** The board's pure helpers (the iPhone's `TeamEditBoardView` statics). */
object TeamEditBoard {
    /**
     * A face's photo: the member's own, else the service's by name. Someone a change brings in, or a row the check on
     * its way may change, may only share a name with a person there, so they show initials.
     */
    fun photo(photos: Map<String, String>, member: TeamCheckAnswer.Member, row: String, entering: Set<TeamSeatRef>, revising: Set<String>): String? {
        member.photo?.let { return it }
        if (row in revising || TeamSeatRef(row, member.token) in entering) return null
        return photos[member.name]
    }

    /** Who the landed answer brings into a row that the stored service did not have there. */
    fun entering(state: TeamEditState): Set<TeamSeatRef> =
        state.landed?.answer?.changes?.firstOrNull()?.diff?.added.orEmpty().map { TeamSeatRef(it.row, it.member) }.toSet()

    /** The shown board's seats of one section, in order. */
    fun seats(service: TeamCheckAnswer.Service, section: TeamSection): List<TeamCheckAnswer.Seat> =
        service.seats.filter { TeamSection.of(it.row) == section }

    /** How many people a section holds (each once). */
    fun people(seats: List<TeamCheckAnswer.Seat>): Int = seats.flatMap { seat -> seat.members.map { it.token } }.toSet().size
}

/** The bar by «Guardar» (the iPhone's `TeamEditBar`). */
object TeamEditBar {
    /** The landed change's lines, trimmed of the service they all name. */
    fun lines(state: TeamEditState): List<String> {
        val label = state.board?.label.orEmpty()
        return state.landed?.answer?.changes?.firstOrNull()?.lines.orEmpty().map { trim(it, label) }
    }

    /** The warnings, then the month's rules, trimmed the same way. */
    fun warnings(state: TeamEditState): List<String> {
        val answer = state.landed?.answer
        val label = state.board?.label.orEmpty()
        return (answer?.warnings.orEmpty().map { it.sentence } + answer?.monthCheck?.rules.orEmpty()).map { trim(it, label) }
    }

    fun needsCard(state: TeamEditState): Boolean = state.landed?.answer?.needsCard == true

    /** «Sin revisar las reglas del mes.» under the summary. */
    fun unchecked(state: TeamEditState): Boolean =
        state.landed?.answer?.monthCheck?.checked == false && !state.checking && !state.saving

    fun canUndo(state: TeamEditState): Boolean = state.pending == null && !state.saving && !state.checking && state.ask == null

    /** The summary's first line. */
    fun summary(state: TeamEditState): String {
        val lines = lines(state)
        return when {
            state.saving -> TeamEditCopy.SAVING
            state.checking -> TeamEditCopy.REVISING
            lines.isNotEmpty() -> TeamEditCopy.toSave(lines.size)
            state.edits.isEmpty() -> TeamEditCopy.NO_CHANGES_YET
            else -> TeamEditCopy.NOTHING_TO_SAVE
        }
    }

    /**
     * The server's lines start with the service («domingo 11 ene · BGV: entra Anel»); in its own editor the service goes
     * without saying.
     */
    fun trim(line: String, label: String): String {
        val prefix = "$label · "
        if (label.isEmpty() || !line.startsWith(prefix)) return line
        return line.removePrefix(prefix).capitalizedFirst()
    }
}

/** Someone in another row, for an exchange. */
data class TeamPartner(val ref: TeamSeatRef, val name: String, val label: String, val section: TeamSection, val photo: String?) {
    val id: String get() = "${ref.row}|${ref.member}"
}

/** The candidate picker's groups and search (the iPhone's `TeamCandidateSheet`). */
enum class TeamCandidateKind(val title: String) {
    Can("Pueden"),
    Warned("Con aviso"),
    Blocked("No se puede"),
    ;

    companion object {
        fun of(candidate: TeamCheckAnswer.Candidate): TeamCandidateKind = when {
            candidate.blocked != null -> Blocked
            candidate.rule != null || !candidate.available || candidate.undeclared -> Warned
            else -> Can
        }

        /** Case and accents folded, so «noe» finds Nidia. */
        fun matching(list: List<TeamCheckAnswer.Candidate>, query: String): List<TeamCheckAnswer.Candidate> {
            val wanted = Library.fold(query.trim())
            if (wanted.isEmpty()) return list
            return list.filter { Library.fold(it.name).contains(wanted) }
        }

        /** The groups that have someone, in order, each with its people in the planner's order. */
        fun groups(list: List<TeamCheckAnswer.Candidate>): List<Pair<TeamCandidateKind, List<TeamCheckAnswer.Candidate>>> =
            entries.mapNotNull { kind -> list.filter { of(it) == kind }.takeIf { it.isNotEmpty() }?.let { kind to it } }

        /** Why this group: a clash alone when it cannot go in; otherwise each warning, then a seat already held. */
        fun notes(candidate: TeamCheckAnswer.Candidate): List<Note> {
            candidate.blocked?.let { return listOf(Note(it, Note.Tone.Dim)) }
            return buildList {
                candidate.rule?.let { add(Note(it, Note.Tone.Warning)) }
                if (!candidate.available) add(Note("No disponible ese día", Note.Tone.Warning))
                if (candidate.undeclared) add(Note("No dijo que toca esto", Note.Tone.Warning))
                if (candidate.alreadyAssigned) add(Note("Ya sirve en otro lugar este día", Note.Tone.Dim))
            }
        }
    }

    data class Note(val text: String, val tone: Tone) {
        enum class Tone { Warning, Dim }
    }
}

// MARK: The screen's controller

/**
 * «Editar equipo» for one service (the iPhone's `TeamEditEntry` and `TeamEditSheet` without the drawing): one board
 * check at a time, the candidate picker, the person's three actions, the rule prompt and the save. The controller
 * outlives the sheet, so closing it while a save's answer is unknown keeps that save's body, and opening it again offers
 * «Guardar de nuevo».
 */
class TeamEditController(
    target: TeamEditTarget,
    context: TeamEditContext,
    private val calls: Calls,
) {
    /** A saved service of a month (A-W4). */
    constructor(
        roleId: String,
        /** `YYYY-MM-DD`; the month the editor reads is its first seven characters. */
        date: String,
        calls: Calls,
        service: AppService? = null,
    ) : this(TeamEditTarget.Service(date.take(7), roleId), TeamEditContext.of(date, service), calls)

    /** A service of a month proposal (A-M2): «Editar» on a card of «Generar mes». */
    constructor(target: TeamEditTarget.Proposal, planned: PlannedService, photos: Map<String, String>, calls: Calls) :
        this(target, TeamEditContext.of(planned, photos), calls)

    class Calls(
        /** The target's check door (a proposal's ignores the role id). */
        val check: suspend (roleId: String, body: String) -> TeamCheckOutcome,
        val save: suspend (roleId: String, body: String) -> TeamSaveOutcome,
        /** After a save landed: the toast and the lists (and the page) read again. */
        val saved: suspend (noticesUnconfirmed: Boolean) -> Unit,
        /**
         * A proposal's save door (A-M2), sent for the handle; the plan takes a landed version at once. Null for a saved
         * service.
         */
        val saveProposal: (suspend (handle: String, body: String) -> MonthProposalSaveOutcome)? = null,
        /** A proposal that is over: the plan shows the line and «Generar de nuevo» (A-M2 D6). */
        val ended: (line: String, handle: String) -> Unit = { _, _ -> },
        /** The sheet closed over a proposal save whose answer never came: the plan keeps the body («Confirmar cambio»). */
        val keepUnsettled: (handle: String, service: String, body: String) -> Unit = { _, _, _ -> },
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                check = { id, body -> adminGuarded(app, TeamCheckOutcome.Failed) { api.teamEditCheck(id, body) } },
                save = { id, body -> adminGuarded(app, TeamSaveOutcome.Unknown) { api.teamEditSave(id, body) } },
                saved = { unconfirmed ->
                    drafts.edited(if (unconfirmed) AppToast.info(TeamEditCopy.SAVED_NOTICES_UNCONFIRMED) else AppToast.good(TeamEditCopy.SAVED))
                },
            )

            /** A proposal's service (A-M2): the proposal editor's doors, and the plan that keeps the version. */
            fun liveProposal(api: ApiClient, app: AppController, plan: MonthPlanController): Calls = Calls(
                check = { _, body -> adminGuarded(app, TeamCheckOutcome.Failed) { api.proposalEditCheck(body) } },
                save = { _, _ -> TeamSaveOutcome.Invalid },
                saved = { },
                saveProposal = { handle, body ->
                    val outcome = adminGuarded(app, MonthProposalSaveOutcome.Unknown) { api.proposalEditSave(body) }
                    plan.proposalSaved(outcome, handle)
                    outcome
                },
                ended = plan::proposalEnded,
                keepUnsettled = plan::keepUnsettled,
            )
        }
    }

    /** The candidate sheet for one row, while it is open. */
    data class SeatSheet(
        val row: String,
        val label: String,
        val number: Int,
        /** Who already holds this row: never offered again. */
        val seated: Set<String>,
        /** «Cambiar por otra persona»: who leaves this row when the pick goes in, in the same check. */
        val replacing: TeamCheckAnswer.Member? = null,
        /** null while they are asked for. */
        val candidates: List<TeamCheckAnswer.Candidate>? = null,
    ) {
        /** Who the sheet offers. */
        val offered: List<TeamCheckAnswer.Candidate>? get() = candidates?.filter { it.token !in seated }
    }

    data class RulePick(val row: String, val label: String, val candidate: TeamCheckAnswer.Candidate, val replacing: TeamCheckAnswer.Member?)

    /** The rule sheet: a pick that breaks a rule, or the server's «¿Asignar de todos modos?». */
    sealed interface RulePrompt {
        data class Pick(val pick: RulePick) : RulePrompt
        data class Ask(val ask: TeamEditState.ForceAsk) : RulePrompt

        /** The sheet's lead line. */
        val lead: String
            get() = when (this) {
                is Pick -> TeamEditCopy.ruleLeadPick(pick.candidate.name, pick.label, pick.replacing?.name)
                is Ask -> TeamEditCopy.RULE_LEAD_ASK
            }

        /** The rules it lists. */
        val rules: List<String>
            get() = when (this) {
                is Pick -> listOfNotNull(pick.candidate.rule)
                is Ask -> listOf(ask.sentence) + ask.rules.filter { it != ask.sentence }
            }

        /** «Lleva n veces este mes.» on a pick. */
        val load: String? get() = (this as? Pick)?.let { TeamEditCopy.load(it.pick.candidate.load) }
    }

    /** What the person sheet asked for. */
    sealed interface PersonAction {
        data class Change(val seat: TeamCheckAnswer.Seat, val member: TeamCheckAnswer.Member) : PersonAction
        data class Swap(val a: TeamSeatRef, val b: TeamSeatRef) : PersonAction
        data class Remove(val row: String, val member: String) : PersonAction
    }

    private data class Replacement(val clear: TeamEdit, val place: TeamEdit)

    data class State(
        val edit: TeamEditState,
        val context: TeamEditContext,
        val seat: SeatSheet? = null,
        val prompt: RulePrompt? = null,
        /** Counts the edits the admin started: the light haptic (never the automatic checks). */
        val taps: Int = 0,
        /** A save landed: the sheet closes (the toast and the reads are on their way). */
        val closed: Int = 0,
    ) {
        /** Nothing new starts while a check is on its way: every edit is judged on the last answer. */
        val canEdit: Boolean get() = edit.canEdit && !edit.checking

        /** Who the landed change brings in («Entra»). */
        val entering: Set<TeamSeatRef> get() = TeamEditBoard.entering(edit)

        /** A proposal that is over: the sheet closes with this line (A-M2 D6). */
        val ended: String? get() = edit.ended

        /** The sheet may be swiped away: never while a save runs, nor over a proposal save whose answer is unknown. */
        val dismissible: Boolean get() = !edit.saving && !(edit.target.isProposal && edit.pending != null)

        /** «Descartar y volver a cargar» after an unknown save: never on a proposal (A-M2 D6). */
        val canDiscard: Boolean get() = !edit.target.isProposal

        /** The entry row's second line: the service, or a save whose fate is unknown. */
        val entrySubtitle: String get() = if (edit.pending == null) TeamEditCopy.ENTRY_SUBTITLE else TeamEditCopy.UNKNOWN

        /** Everyone seated in ANOTHER row of this service (an exchange swaps two filled seats). */
        fun partners(seat: TeamCheckAnswer.Seat, member: TeamCheckAnswer.Member): List<TeamPartner> {
            val board = edit.shown?.service ?: return emptyList()
            val entering = entering
            return board.seats.filter { it.row != seat.row }.flatMap { other ->
                other.members.filter { it.token != member.token }.map {
                    TeamPartner(
                        ref = TeamSeatRef(other.row, it.token),
                        name = it.name,
                        label = other.label,
                        section = TeamSection.of(other.row),
                        photo = it.photo ?: if (TeamSeatRef(other.row, it.token) in entering) null else context.photos[it.name],
                    )
                }
            }
        }

        /** The person sheet's face. */
        fun personPhoto(seat: TeamCheckAnswer.Seat, member: TeamCheckAnswer.Member): String? =
            member.photo ?: if (TeamSeatRef(seat.row, member.token) in entering) null else context.photos[member.name]
    }

    private var edit = TeamEditState(target)
    private var replacements = mutableListOf<Replacement>()
    private val _state = MutableStateFlow(State(edit.copy(), context))
    val state: StateFlow<State> = _state.asStateFlow()
    /** The line [Calls.ended] was told, so a proposal's end reaches the plan once. */
    private var toldEnded: String? = null

    private fun publish(update: (State) -> State = { it }) {
        // A proposal that is over: the plan shows why, and the sheet closes (A-M2 D6).
        val over = edit.ended
        val target = edit.target
        if (over != null && toldEnded == null && target is TeamEditTarget.Proposal) {
            toldEnded = over
            calls.ended(over, target.handle)
            val base = update(_state.value)
            _state.value = base.copy(edit = edit.copy(), seat = null, prompt = null, closed = base.closed + 1)
            return
        }
        val next = update(_state.value)
        // The server's «¿Asignar de todos modos?» opens the rule sheet; answered, it closes it.
        val ask = edit.ask
        val prompt = when {
            ask != null -> RulePrompt.Ask(ask)
            next.prompt is RulePrompt.Ask -> null
            else -> next.prompt
        }
        _state.value = next.copy(edit = edit.copy(), prompt = prompt)
    }

    /**
     * The sheet opened: every opening judges the list again on a fresh read. A sheet re-opened over an unsettled save
     * keeps it; one re-opened after a save that said «read the stored state again» drops the list (D8).
     */
    suspend fun open() {
        if (edit.pending != null || edit.saving || edit.checking) return
        when (edit.saveResult) {
            is TeamEditState.SaveResult.Refused -> edit.clearSaveResult()
            null -> Unit
            else -> edit.dropEdits()
        }
        // A new sitting asks the rows' candidates again: others may have changed who is free.
        edit.forgetCandidates()
        check(edit.edits)
    }

    /** «Intentar de nuevo» after a failed opening. */
    suspend fun retry() = check(edit.edits)

    /** «Deshacer». */
    suspend fun undo() {
        if (!TeamEditBar.canUndo(edit)) return
        check(edit.undoing)
    }

    /** One board check of [next]; a refused edit is dropped and the rest judged again (D8). */
    private suspend fun check(next: List<TeamEdit>) {
        val ticket = edit.begin(next)
        publish()
        if (ticket == null) return
        val outcome = calls.check(edit.roleId, TeamEditBodies.check(edit.target, ticket.edits))
        val rest = edit.land(ticket, outcome)
        publish()
        if (rest == null) return
        // A refused edit was dropped: if it was a replacement's placing, its clearing goes too.
        val again = if (rest.size + 1 == ticket.edits.size) {
            val index = ticket.edits.indices.firstOrNull { it >= rest.size || ticket.edits[it] != rest[it] } ?: rest.size
            withoutOrphanedClear(rest, ticket.edits[index], index)
        } else {
            rest
        }
        check(again)
    }

    /**
     * [list] once [dropped] left it at [index]: when [dropped] placed someone in a replacement, the clearing just before
     * it leaves too, so declining a change never leaves a plain removal.
     */
    private fun withoutOrphanedClear(list: List<TeamEdit>, dropped: TeamEdit, index: Int): List<TeamEdit> {
        if (index <= 0 || index > list.size || Replacement(list[index - 1], dropped.unforced) !in replacements) return list
        return list.filterIndexed { i, _ -> i != index - 1 }
    }

    /**
     * A row's candidates. «Cambiar por otra persona» asks them with the leaving person already out; that list is not
     * the one on screen, so it is never kept as the row's.
     */
    suspend fun openSeat(seat: TeamCheckAnswer.Seat, replacing: TeamCheckAnswer.Member? = null) {
        if (!_state.value.canEdit) return
        val number = edit.beginSeat(if (replacing == null) seat.row else null)
        val kept = if (replacing == null) edit.cachedCandidates(seat.row) else null
        val sheet = SeatSheet(seat.row, seat.label, number, seat.members.map { it.token }.toSet(), replacing, kept)
        publish { it.copy(seat = sheet) }
        // The same list asked again answers the same: the kept candidates show at once (A7).
        if (kept != null) return
        val asked = replacing?.let { edit.removing(seat.row, it.token) } ?: edit.edits
        val outcome = calls.check(edit.roleId, TeamEditBodies.check(edit.target, asked, seat.row))
        when (val answer = edit.landSeat(number, outcome)) {
            is TeamEditState.SeatAnswer.Candidates -> publish { st ->
                st.copy(seat = st.seat?.takeIf { it.number == number }?.copy(candidates = answer.list) ?: st.seat)
            }
            TeamEditState.SeatAnswer.Closed -> publish { st -> st.copy(seat = st.seat?.takeIf { it.number != number }) }
            null -> publish()
        }
    }

    /** The candidate sheet closed without a pick: a late answer is dropped. */
    fun closeSeat() {
        edit.closeSeat()
        publish { it.copy(seat = null) }
    }

    /** The list with [token] placed in [row]; a replacement takes the leaving person out first, in one check. */
    private fun placing(token: String, row: String, replacing: TeamCheckAnswer.Member?, force: Boolean): List<TeamEdit> {
        val next = edit.edits.toMutableList()
        val place = TeamEdit.Place(row, token, force)
        if (replacing != null) {
            val clear = TeamEdit.Clear(row, replacing.token)
            next.add(clear)
            replacements.add(Replacement(clear, place.unforced))
        }
        next.add(place)
        return next
    }

    /** A pick in the open candidate sheet: a seat clash does nothing, a rule asks first, anyone else goes in. */
    suspend fun pick(candidate: TeamCheckAnswer.Candidate) {
        val open = _state.value.seat ?: return
        edit.closeSeat()
        publish { it.copy(seat = null) }
        if (candidate.blocked != null) return
        if (candidate.rule != null) {
            publish { it.copy(prompt = RulePrompt.Pick(RulePick(open.row, open.label, candidate, open.replacing))) }
            return
        }
        if (!_state.value.canEdit) return
        publish { it.copy(taps = it.taps + 1) }
        check(placing(candidate.token, open.row, open.replacing, force = false))
    }

    /** What the person sheet asked for, once it has closed. */
    suspend fun person(action: PersonAction) {
        if (!_state.value.canEdit) return
        when (action) {
            is PersonAction.Change -> openSeat(action.seat, action.member)
            is PersonAction.Swap -> {
                publish { it.copy(taps = it.taps + 1) }
                check(edit.swapping(action.a, action.b))
            }
            is PersonAction.Remove -> {
                publish { it.copy(taps = it.taps + 1) }
                check(edit.removing(action.row, action.member))
            }
        }
    }

    /** The rule sheet's two buttons: «Asignar de todos modos» ([assign]) or «No asignar». */
    suspend fun answerPrompt(assign: Boolean) {
        val prompt = _state.value.prompt ?: return
        publish { it.copy(prompt = null) }
        when (prompt) {
            // «Asignar» forces the edit the server asked about; «No asignar» drops it.
            is RulePrompt.Ask -> {
                val last = edit.edits.lastOrNull()
                var next = edit.answerAsk(assign) ?: return publish()
                if (!assign && last != null) next = withoutOrphanedClear(next, last, next.size)
                check(next)
            }
            is RulePrompt.Pick -> {
                if (!assign || !_state.value.canEdit) return
                publish { it.copy(taps = it.taps + 1) }
                check(placing(prompt.pick.candidate.token, prompt.pick.row, prompt.pick.replacing, force = true))
            }
        }
    }

    /** «Guardar», after its confirmation. */
    suspend fun save() {
        val body = edit.beginSave() ?: return
        send(body)
    }

    /** «Guardar de nuevo» / «Intentar de nuevo»: the same body. */
    suspend fun resend() {
        val body = edit.resendSave() ?: return
        send(body)
    }

    /** One save at the target's door; a proposal's landed version reaches the plan in [Calls.saveProposal]. */
    private suspend fun send(body: String) {
        publish()
        val target = edit.target
        val proposalSave = calls.saveProposal
        if (target is TeamEditTarget.Proposal && proposalSave != null) {
            edit.settleProposal(proposalSave(target.handle, body))
        } else {
            edit.settle(calls.save(edit.roleId, body))
        }
        publish()
        val result = edit.saveResult as? TeamEditState.SaveResult.Done ?: return
        edit = TeamEditState(target)
        replacements = mutableListOf()
        publish { it.copy(seat = null, prompt = null, closed = it.closed + 1) }
        // The plan already shows a proposal's new version.
        if (!target.isProposal) calls.saved(result.noticesUnconfirmed)
    }

    /**
     * The sheet closed (any way). A proposal save whose answer never came stays with the plan (A-M2 D6: «Confirmar
     * cambio»); a saved service's unknown save stays here for «Guardar de nuevo».
     */
    fun dismissed() {
        val target = edit.target as? TeamEditTarget.Proposal ?: return
        val body = edit.pending ?: return
        if (edit.saving) return
        calls.keepUnsettled(target.handle, target.service, body)
    }

    /** «Descartar y volver a cargar» after an unknown save. */
    suspend fun discardAndReload() {
        edit.discardPending()
        publish()
        check(emptyList())
    }

    /** «Volver a cargar» / «Revisar de nuevo» after a save that re-opens: from the stored state, the list dropped (D8). */
    suspend fun reopen() {
        edit.dropEdits()
        publish()
        check(emptyList())
    }

    /** «Revisar de nuevo» after a refused save: the same list checked again. */
    suspend fun checkAgain() {
        edit.clearSaveResult()
        publish()
        check(edit.edits)
    }
}
