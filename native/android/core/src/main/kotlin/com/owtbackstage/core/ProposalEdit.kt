package com.owtbackstage.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// «Editar la propuesta» (ADR-0091 A-M2; the iPhone's API/ProposalEdit.swift; spec
// `2026-12-05-native-edit-month-proposal-design.md`): the admin changes who serves in ONE service of a month proposal
// before «Crear». The phone reuses A-W4's sheet (`TeamEditController` on a `TeamEditTarget.Proposal`); the server
// answers with the chat card's proposal editor. This file holds what is the proposal's own: the waivers a forced seat
// leaves on the version, the save's answer (`MonthProposalSaveOutcome`, keyed on code AND detail, A1) and the phone's
// words for it (D6).

/**
 * A seat the admin assigned «de todos modos»: `apply_schedule` wants the version's exact list back on every create
 * call (D5). Names and the rule's sentence only (never an id or a rule key).
 */
@Serializable
data class MonthWaiver(val service: String, val members: List<String> = emptyList(), val rule: String) {
    /** «domingo 10 ene · BGV: Anel — Regla: …», the create confirmation's line. */
    val line: String get() = "$service: ${members.joinToString(", ")} — $rule"
}

/**
 * A save that landed: the new version (its handle), every service of it in the solve's shape, and the waivers its
 * forced seats carry (D3). No `unfilled`: the phone keeps the solve's (D6).
 */
@Serializable
data class ProposalEdited(
    val proposal: String,
    val revision: Int,
    val expiresAt: String? = null,
    val checked: Boolean = false,
    val services: List<PlannedService>,
    val waivers: List<MonthWaiver> = emptyList(),
)

sealed interface MonthProposalSaveOutcome {
    data class Saved(val answer: ProposalEdited) : MonthProposalSaveOutcome
    /** It may have landed (`outcome_unknown`, a lost answer, a 5xx): only the same body settles it. */
    data object Unknown : MonthProposalSaveOutcome
    /** Not written by this attempt, and the same body may go again (the store could not read). */
    data object Retry : MonthProposalSaveOutcome
    /** The version is over (edited elsewhere, started, expired, at its limit): the line says why. */
    data class Gone(val line: String) : MonthProposalSaveOutcome
    /** The rules' findings moved since the check: check the same edits again. */
    data object Recheck : MonthProposalSaveOutcome
    /** Not written: the line says so; the sheet stays open. */
    data class Refused(val line: String) : MonthProposalSaveOutcome
    data object Forbidden : MonthProposalSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthProposalSaveOutcome = when (status) {
            in 200..299 -> {
                val text = body.decodeToString()
                val obj = runCatching { BackstageJson.parseToJsonElement(text) as? JsonObject }.getOrNull()
                when {
                    obj == null -> Unknown
                    (obj["refused"] as? JsonPrimitive)?.booleanOrNull == true -> fromRefusal(
                        (obj["code"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: "",
                        (obj["detail"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull,
                    )
                    else -> runCatching { BackstageJson.decodeFromString(ProposalEdited.serializer(), text) }.getOrNull()?.let { Saved(it) } ?: Unknown
                }
            }
            403 -> Forbidden
            in 400..499 -> Refused(ProposalEditCopy.FAILED)
            else -> Unknown
        }

        /** A refused save, by code AND detail (A1). */
        fun fromRefusal(code: String, detail: String?): MonthProposalSaveOutcome {
            if (code == "outcome_unknown") return Unknown
            ProposalEditCopy.gone(code, detail)?.let { return Gone(it) }
            return when {
                code == "invalid_request" && (detail == "needs_confirmation" || detail == "stale_check") -> Recheck
                code == "read_failed" || code == "conflict" || (code == "integrity_conflict" && detail == "sources") -> Retry
                else -> Refused(ProposalEditCopy.FAILED)
            }
        }
    }
}

// MARK: The phone's words (D6)

object ProposalEditCopy {
    const val EDIT = "Editar"
    const val SUPERSEDED = "La propuesta cambió en otro lado. Genera de nuevo."
    const val STARTED_APPLYING = "Ya se empezó a crear este mes."
    const val CHANGED_SINCE = "Cambiaron los servicios o las reglas desde que generaste el mes. Genera de nuevo."
    const val EXPIRED = "La propuesta ya venció. Genera de nuevo."
    const val REVISION_LIMIT = "Llegaste al límite de cambios de esta propuesta. Genera de nuevo."
    const val FAILED = "No se pudo guardar el cambio."
    const val RECHECK = "Las reglas del mes cambiaron desde que revisaste el cambio. No se guardó nada; revísalo de nuevo."
    const val SERVICE_GONE = "Este servicio ya no está en la propuesta."
    const val SAVED = "Cambio guardado en la propuesta"

    // The sheet's «Guardar» confirmation
    const val CONFIRM_TITLE = "Guardar cambios en la propuesta"
    const val FORCED_HEADER = "Se asigna de todos modos:"
    const val NOBODY_NOTIFIED = "Nadie recibe aviso: todavía no se crea nada."

    // The plan
    const val UNSETTLED = "Tu último cambio no se confirmó."
    const val CONFIRM_UNSETTLED = "Confirmar cambio"
    const val UNSETTLED_REFUSED = "No se pudo confirmar tu último cambio. Genera de nuevo para seguir."
    const val UNCHECKED = "No se pudo revisar todo el mes después de tu cambio."
    const val BEFORE_EDITS = "Antes de tus cambios"
    const val CREATE_FORCED = "Se asignó de todos modos:"
    const val WAIVERS_CHANGED_TITLE = "¿Crear de todos modos?"
    const val WAIVERS_CHANGED = "Los cambios forzados ahora se ven así:"
    const val CREATE_ANYWAY = "Crear de todos modos"

    /** The edits a version has left once it is near its limit (D6: from revision 27 of 30), else null. */
    const val MAX_REVISION = 30

    fun remaining(revision: Int): String? {
        if (revision < MAX_REVISION - 3) return null
        return when (val left = maxOf(0, MAX_REVISION - revision)) {
            0 -> "Ya no quedan cambios en esta propuesta."
            1 -> "Te queda 1 cambio en esta propuesta."
            else -> "Te quedan $left cambios en esta propuesta."
        }
    }

    /** The refusals that end the version, on a check or a save (D6, A1); null for any other. */
    fun gone(code: String?, detail: String?): String? = when {
        code == "stale_revision" && detail == "superseded" -> SUPERSEDED
        code == "stale_revision" && detail == "started_applying" -> STARTED_APPLYING
        code == "stale_revision" && (detail == "target_lost" || detail == "rules_changed") -> CHANGED_SINCE
        code == "not_found" -> EXPIRED
        code == "invalid_request" && detail == "revision_limit" -> REVISION_LIMIT
        else -> null
    }
}
