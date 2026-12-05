import Foundation

// «Editar la propuesta» (ADR-0091 A-M2; spec `2026-12-05-native-edit-month-proposal-design.md`): the
// admin changes who serves in ONE service of a month proposal before «Crear». The phone reuses
// A-W4's sheet (`TeamEditSheet` with a `TeamEditTarget.proposal`); the server answers with the
// chat card's proposal editor. This file holds what is the proposal's own: the waivers a forced seat
// leaves on the version, the save's answer (`MonthProposalSaveOutcome`, keyed on code AND detail, A1)
// and the phone's words for it (D6).

/// A seat the admin assigned «de todos modos»: `apply_schedule` wants the version's exact list back
/// on every create call (D5). Names and the rule's sentence only (never an id or a rule key).
struct MonthWaiver: Codable, Equatable, Hashable, Sendable {
    let service: String
    let members: [String]
    let rule: String

    /// «domingo 10 ene · BGV: Anel — Regla: …», the create confirmation's line.
    var line: String { "\(service): \(members.joined(separator: ", ")) — \(rule)" }
}

/// A save that landed: the new version (its handle), every service of it in the solve's shape, and
/// the waivers its forced seats carry (D3). No `unfilled`: the phone keeps the solve's (D6).
struct ProposalEdited: Decodable, Equatable, Sendable {
    let proposal: String
    let revision: Int
    let expiresAt: String?
    let checked: Bool
    let services: [PlannedService]
    let waivers: [MonthWaiver]
}

enum MonthProposalSaveOutcome: Equatable, Sendable {
    case saved(ProposalEdited)
    /// It may have landed (`outcome_unknown`, a lost answer, a 5xx): only the same body settles it.
    case unknown
    /// Not written by this attempt, and the same body may go again (the store could not read).
    case retry
    /// The version is over (edited elsewhere, started, expired, at its limit): the line says why.
    case gone(String)
    /// The rules' findings moved since the check: check the same edits again.
    case recheck
    /// Not written: the line says so; the sheet stays open.
    case refused(String)
    case forbidden

    private struct Refusal: Decodable {
        let refused: Bool?
        let code: String?
        let detail: String?
    }

    static func from(status: Int, data: Data) -> MonthProposalSaveOutcome {
        switch status {
        case 200..<300:
            guard let flag = try? JSONDecoder().decode(Refusal.self, from: data) else { return .unknown }
            if flag.refused == true { return fromRefusal(code: flag.code ?? "", detail: flag.detail) }
            guard let saved = try? JSONDecoder().decode(ProposalEdited.self, from: data) else { return .unknown }
            return .saved(saved)
        case 403: return .forbidden
        case 400..<500: return .refused(ProposalEditCopy.failed)
        default: return .unknown
        }
    }

    /// A refused save, by code AND detail (A1).
    static func fromRefusal(code: String, detail: String?) -> MonthProposalSaveOutcome {
        if code == "outcome_unknown" { return .unknown }
        if let line = ProposalEditCopy.gone(code: code, detail: detail) { return .gone(line) }
        switch (code, detail ?? "") {
        case ("invalid_request", "needs_confirmation"), ("invalid_request", "stale_check"): return .recheck
        case ("read_failed", _), ("conflict", _), ("integrity_conflict", "sources"): return .retry
        default: return .refused(ProposalEditCopy.failed)
        }
    }
}

// MARK: The phone's words (D6)

enum ProposalEditCopy {
    static let edit = "Editar"
    static let superseded = "La propuesta cambió en otro lado. Genera de nuevo."
    static let startedApplying = "Ya se empezó a crear este mes."
    static let changedSince = "Cambiaron los servicios o las reglas desde que generaste el mes. Genera de nuevo."
    static let expired = "La propuesta ya venció. Genera de nuevo."
    static let revisionLimit = "Llegaste al límite de cambios de esta propuesta. Genera de nuevo."
    static let failed = "No se pudo guardar el cambio."
    static let recheck = "Las reglas del mes cambiaron desde que revisaste el cambio. No se guardó nada; revísalo de nuevo."
    static let serviceGone = "Este servicio ya no está en la propuesta."
    static let saved = "Cambio guardado en la propuesta"

    // The sheet's «Guardar» confirmation
    static let confirmTitle = "Guardar cambios en la propuesta"
    static let forcedHeader = "Se asigna de todos modos:"
    static let nobodyNotified = "Nadie recibe aviso: todavía no se crea nada."

    // The plan
    static let unsettled = "Tu último cambio no se confirmó."
    static let confirmUnsettled = "Confirmar cambio"
    static let unsettledRefused = "No se pudo confirmar tu último cambio. Genera de nuevo para seguir."
    static let unchecked = "No se pudo revisar todo el mes después de tu cambio."
    static let beforeEdits = "Antes de tus cambios"
    static let createForced = "Se asignó de todos modos:"
    static let waiversChangedTitle = "¿Crear de todos modos?"
    static let waiversChanged = "Los cambios forzados ahora se ven así:"
    static let createAnyway = "Crear de todos modos"

    /// The edits a version has left once it is near its limit (D6: from revision 27 of 30), else nil.
    static let maxRevision = 30
    static func remaining(revision: Int) -> String? {
        guard revision >= maxRevision - 3 else { return nil }
        let left = max(0, maxRevision - revision)
        switch left {
        case 0: return "Ya no quedan cambios en esta propuesta."
        case 1: return "Te queda 1 cambio en esta propuesta."
        default: return "Te quedan \(left) cambios en esta propuesta."
        }
    }

    /// The refusals that end the version, on a check or a save (D6, A1); nil for any other.
    static func gone(code: String?, detail: String?) -> String? {
        switch (code ?? "", detail ?? "") {
        case ("stale_revision", "superseded"): superseded
        case ("stale_revision", "started_applying"): startedApplying
        case ("stale_revision", "target_lost"), ("stale_revision", "rules_changed"): changedSince
        case ("not_found", _): expired
        case ("invalid_request", "revision_limit"): revisionLimit
        default: nil
        }
    }
}
