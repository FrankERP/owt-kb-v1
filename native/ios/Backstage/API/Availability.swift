import Foundation

// «Disponibilidad» on the iPhone (ADR-0091 A-M5, spec `2026-12-08-native-availability-design.md`). The
// phone is the second client of the web tab's functions (ADR-0079): one read carries the conflicts with
// their proposals, the kept and applied lists and the next 14 services; every write sends back exactly
// the option the read gave. People are opaque tokens (`people[token]` names them), never ids, and a
// fallback's waiver is a sealed string the phone only echoes. Every sentence is the server's except
// the few this file words.

// MARK: The read (D5)

struct AvailabilityPerson: Decodable, Equatable, Sendable {
    let name: String
    let photo: String?
}

/// A conflict on the wire: the service, its day and the person's token.
struct AvailabilityKey: Codable, Hashable, Sendable {
    let roleId: String
    let date: String
    let person: String

    /// List identity, stable across reads.
    var id: String { "\(roleId)|\(date)|\(person)" }
}

/// One seat of an option: who takes it (`to`, nil = left empty) and, for a moved-up singer, the seat they leave.
struct AvailabilitySeat: Decodable, Equatable, Sendable, Identifiable {
    let rowId: String
    let seat: String
    let to: String?
    let movedFrom: String?
    var id: String { rowId }
}

/// The body slice the apply door takes back for an option. `to` is always sent (`null` leaves the seat empty).
struct AvailabilityReplacement: Codable, Equatable, Sendable {
    let rowId: String
    let to: String?

    private enum CodingKeys: String, CodingKey { case rowId, to }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(rowId, forKey: .rowId)
        try c.encode(to, forKey: .to)
    }
}

struct AvailabilityOption: Decodable, Equatable, Sendable {
    let replacements: [AvailabilityReplacement]
    let seats: [AvailabilitySeat]
}

struct AvailabilityFallback: Decodable, Equatable, Sendable {
    struct Break: Decodable, Equatable, Sendable { let line: String }
    let replacements: [AvailabilityReplacement]
    let seats: [AvailabilitySeat]
    /// Sealed by the server; echoed verbatim, never read.
    let waive: String
    let breaks: [Break]
}

struct AvailabilityNone: Decodable, Equatable, Sendable {
    struct Seat: Decodable, Equatable, Sendable { let rowId: String; let seat: String }
    /// `no_candidate`, `song_lead` or `unchecked`.
    let reason: String
    let message: String
    let seats: [Seat]
}

struct AvailabilityOpen: Decodable, Equatable, Sendable, Identifiable {
    let key: AvailabilityKey
    let roleRev: String
    let recordRev: String?
    let serviceKind: String
    let published: Bool
    let service: String
    let note: String?
    let options: [AvailabilityOption]
    let none: AvailabilityNone?
    let fallbacks: [AvailabilityFallback]?
    var id: String { key.id }
}

struct AvailabilityKept: Decodable, Equatable, Sendable, Identifiable {
    let key: AvailabilityKey
    let recordRev: String
    let serviceKind: String
    let published: Bool
    let service: String
    let note: String?
    var id: String { key.id }
}

struct AvailabilityApplied: Decodable, Equatable, Sendable, Identifiable {
    struct Seat: Decodable, Equatable, Sendable { let seat: String; let fromName: String; let toName: String? }
    let id: String
    let service: String
    let date: String
    let seats: [Seat]
}

struct AvailabilityOverview: Decodable, Equatable, Sendable {
    struct SeatLabel: Decodable, Equatable, Sendable {
        let label: String
        /// `voz`, `instrumento` or `foh`.
        let category: String
    }

    struct Assigned: Decodable, Equatable, Sendable {
        let person: String
        let seats: [SeatLabel]
    }

    struct Marked: Decodable, Equatable, Sendable {
        let person: String
        let note: String?
        let assigned: Bool
        let kept: Bool
    }

    struct Service: Decodable, Equatable, Sendable, Identifiable {
        let roleId: String
        let date: String
        /// `sunday_role`, `saturday_role` or `special_role`.
        let kind: String
        let service: String
        let published: Bool
        let editable: Bool
        let assigned: [Assigned]
        let marked: [Marked]
        var id: String { roleId }

        var tone: ServiceTone {
            switch kind {
            case "sunday_role": .sunday
            case "saturday_role": .saturday
            default: .special
            }
        }

        var conflicts: [Marked] { marked.filter(\.assigned) }
        var away: [Marked] { marked.filter { !$0.assigned } }
        func seats(of person: String) -> [SeatLabel] { assigned.first { $0.person == person }?.seats ?? [] }
    }

    struct Day: Decodable, Equatable, Sendable {
        let date: String
        let note: String?
    }

    struct RunPart: Decodable, Equatable, Sendable {
        let text: String
        let iso: String?
    }

    struct Person: Decodable, Equatable, Sendable, Identifiable {
        let person: String
        let marked: [Day]
        let run: [RunPart]
        var id: String { person }
    }

    let services: [Service]
    let people: [Person]
    let unassignedUnmarked: [String: Int]
}

struct AvailabilityAnswer: Decodable, Equatable, Sendable {
    struct Counts: Decodable, Equatable, Sendable { let toResolve: Int; let kept: Int }

    let readAt: String
    /// `incoherent` or `engine`: the server read everything but cannot judge proposals.
    let blocked: String?
    let blockedMessage: String?
    let counts: Counts
    let people: [String: AvailabilityPerson]
    let open: [AvailabilityOpen]
    let kept: [AvailabilityKept]
    let applied: [AvailabilityApplied]
    let overview: AvailabilityOverview

    func person(_ token: String?) -> AvailabilityPerson? { token.flatMap { people[$0] } }
    func name(_ token: String) -> String { people[token]?.name ?? AvailabilityCopy.nobody }

    /// The one state of a person on a service (UX §6).
    func state(_ person: String, on service: AvailabilityOverview.Service) -> AvailabilityMark {
        let assigned = service.assigned.contains { $0.person == person }
        let away = service.marked.contains { $0.person == person }
        switch (assigned, away) {
        case (true, true): return .conflict
        case (true, false): return .assigned
        case (false, true): return .away
        case (false, false): return .none
        }
    }
}

/// The four marks of the matrix (UX §6), each with a shape and words so colour is never the only signal.
enum AvailabilityMark: CaseIterable, Sendable {
    case conflict, assigned, away, none

    var words: String {
        switch self {
        case .conflict: "Asignado y no disponible"
        case .assigned: "Asignado"
        case .away: "No disponible"
        case .none: "Sin asignar y sin marcar"
        }
    }
}

enum AvailabilityReadOutcome: Equatable, Sendable {
    case loaded(AvailabilityAnswer)
    /// `503`: the server could not read its sources (the server's sentence, when it gave one).
    case unavailable(String?)
    case forbidden
    /// A lost answer or anything unreadable.
    case failed

    private struct Unavailable: Decodable { let message: String? }

    static func from(status: Int, data: Data) -> AvailabilityReadOutcome {
        switch status {
        case 200..<300:
            guard let answer = try? JSONDecoder().decode(AvailabilityAnswer.self, from: data) else { return .failed }
            return .loaded(answer)
        case 403: return .forbidden
        case 503: return .unavailable((try? JSONDecoder().decode(Unavailable.self, from: data))?.message)
        default: return .failed
        }
    }
}

// MARK: The writes (D6, D7, D8)

/// «Aplicar», «Aplicar esta», «Aplicar de todos modos»: the read's option, echoed.
struct AvailabilityApplyBody: Encodable, Equatable, Sendable {
    let key: AvailabilityKey
    let rev: String
    let replacements: [AvailabilityReplacement]
    let waive: String?

    static func of(_ conflict: AvailabilityOpen, option: AvailabilityOption) -> AvailabilityApplyBody {
        AvailabilityApplyBody(key: conflict.key, rev: conflict.roleRev, replacements: option.replacements, waive: nil)
    }

    static func of(_ conflict: AvailabilityOpen, fallback: AvailabilityFallback) -> AvailabilityApplyBody {
        AvailabilityApplyBody(key: conflict.key, rev: conflict.roleRev, replacements: fallback.replacements, waive: fallback.waive)
    }
}

/// «Mantener así» (`kept: true`) and «Deshacer» (`kept: false`). `rev` is the RECORD's revision.
struct AvailabilityKeepBody: Encodable, Equatable, Sendable {
    let key: AvailabilityKey
    let serviceKind: String
    let published: Bool
    let kept: Bool
    let rev: String?

    static func keep(_ conflict: AvailabilityOpen) -> AvailabilityKeepBody {
        AvailabilityKeepBody(key: conflict.key, serviceKind: conflict.serviceKind, published: conflict.published, kept: true, rev: conflict.recordRev)
    }

    static func undo(_ kept: AvailabilityKept) -> AvailabilityKeepBody {
        AvailabilityKeepBody(key: kept.key, serviceKind: kept.serviceKind, published: kept.published, kept: false, rev: kept.recordRev)
    }
}

enum AvailabilityBody {
    static func encode<T: Encodable>(_ value: T) -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return (try? encoder.encode(value)) ?? Data("{}".utf8)
    }
}

enum AvailabilityWriteOutcome: Equatable, Sendable {
    case done
    /// `409 changed`: the service moved under the screen.
    case changed(String)
    /// Any other refusal, in the server's words (`unjudgeable`, a seat clash, `refused`).
    case refused(String)
    case forbidden
    /// `503`: refused before the writer ran — nothing was written.
    case notSaved
    /// No answer, a timeout, a `500 unknown`, a `502`/`504`, or a body that is not the door's: only a reread can tell.
    case unknown

    private struct Body: Decodable {
        let ok: Bool?
        let code: String?
        let message: String?
    }

    static func from(status: Int, data: Data) -> AvailabilityWriteOutcome {
        let body = try? JSONDecoder().decode(Body.self, from: data)
        switch status {
        case 200..<300:
            return body?.ok == true ? .done : .unknown
        case 403:
            return .forbidden
        case 503:
            return .notSaved
        case 400..<500:
            guard let body else { return .unknown }
            if body.code == "changed" { return .changed(body.message ?? AvailabilityCopy.changed) }
            return .refused(body.message ?? AvailabilityCopy.notSaved)
        default:
            return .unknown
        }
    }
}

enum AvailabilitySweepOutcome: Equatable, Sendable {
    case done(String)
    case failed(String)
    case forbidden

    private struct Body: Decodable { let ok: Bool?; let message: String? }

    static func from(status: Int, data: Data) -> AvailabilitySweepOutcome {
        if status == 403 { return .forbidden }
        let body = try? JSONDecoder().decode(Body.self, from: data)
        if (200..<300).contains(status), body?.ok == true { return .done(body?.message ?? AvailabilityCopy.swept) }
        return .failed(body?.message ?? AvailabilityCopy.sweepFailed)
    }
}

// MARK: Copy (the phone's own words; every other sentence is the server's)

enum AvailabilityCopy {
    static let title = "Disponibilidad del equipo"
    static let entrySubtitle = "Quién no puede y quién lo cubre"
    static let loading = "Cargando disponibilidad"
    static let unsure = "No podemos confirmar si hay conflictos."
    static let loadFailed = "No se pudo cargar la disponibilidad. \(unsure)"
    static let retry = "Reintentar"
    static let forbidden = "Ya no tienes acceso de administrador."

    /// What the screen says with nothing read: why, when the server said why, and always that no conflict shown is not
    /// the same as none. Someone who lost the access has nothing to confirm.
    static func failed(_ detail: String?) -> String {
        guard let detail, !detail.isEmpty else { return loadFailed }
        return detail == forbidden || detail.hasSuffix(unsure) ? detail : "\(detail) \(unsure)"
    }

    static let nobody = "alguien que ya no está en la lista"
    static let lede = "No cambio ningún servicio por mi cuenta: tú decides. «Aplicar» guarda el cambio como si lo hicieras en Servicios."
    static let emptyConflicts = "Nadie asignado tiene marcada una fecha en la que le toca servir."
    static let fallbackIntro = "Nadie pasa todas las reglas. Estas opciones rompen alguna; aplícala solo si estás de acuerdo:"
    static let emptySeat = "queda vacío"
    static let changed = "El servicio cambió; vuelve a revisar."
    static let notSaved = "No se pudo guardar. Intenta de nuevo."
    static let unknown = "No sabemos si se guardó."
    static let check = "Comprobar"
    static let settled = "Ya no está pendiente."
    static let keptToast = "Se queda así; no te lo vuelvo a proponer."
    static let undoneToast = "Listo: la próxima revisión lo vuelve a juzgar."
    static let swept = "Revisado."
    static let sweepFailed = "No se pudo revisar. Intenta de nuevo."
    static let sweepHint = "Vuelve a juzgar todos los conflictos y avisa de los nuevos."
    static let sweepTitle = "Revisar ahora"
    static let sweeping = "Revisando…"
    static let saving = "Guardando…"
    static let staleWrites = "Actualiza antes de aplicar."
    static let uncheckedFoot = "Algunos servicios quedaron sin revisar. «Revisar ahora» o volver a cargar los retoma."
    static let appliedLede = "Solo servicios por venir."
    static let noOther = "No hay otra opción que pase las reglas."
    static let confirmFoot = "Se vuelve a revisar al guardar; si algo cambió, no se aplica."
    static let noServices = "No hay servicios próximos."
    static let noPeople = "Sin datos para mostrar."
    static let noMatch = "Nadie se llama así."
    static let openService = "Abrir el servicio"
    static let keep = "Mantener así"

    static func applied(_ service: String) -> String { "Aplicado en el \(service.lowercasedFirst)." }

    static func stale(_ time: String) -> String { "No se pudo actualizar. Lo que ves es de las \(time)." }

    static func keepDetail(_ name: String) -> String {
        "\(name) sirve ese día aunque lo marcó. No te lo vuelvo a proponer mientras ese conflicto siga."
    }

    static func keptRow(_ name: String, _ service: String) -> String {
        "\(name) sirve el \(service.lowercasedFirst) aunque lo marcó como no disponible."
    }

    static func publishedLine(_ published: Bool) -> String {
        published ? "El servicio está publicado: el equipo ve el cambio en cuanto se guarda." : "El servicio es un borrador."
    }

    static func state(_ published: Bool) -> String { published ? "publicado" : "borrador" }

    /// «1 conflicto por resolver», «3 conflictos por resolver».
    static func conflicts(_ n: Int) -> String { n == 1 ? "1 conflicto" : "\(n) conflictos" }

    /// «Anel y Lia no pueden», «Anel, Lia y 2 más no pueden».
    static func cannot(_ names: [String]) -> String {
        if names.count <= 3 { return "\(joinNames(names)) \(names.count == 1 ? "no puede" : "no pueden")" }
        return "\(names.prefix(2).joined(separator: ", ")) y \(names.count - 2) más no pueden"
    }

    static func otherPeople(_ n: Int) -> String {
        n == 1 ? "Otra persona no está asignada ni marcó este día." : "Los otros \(n) no están asignados ni marcaron este día."
    }
}

extension String {
    /// «Sábado 12 dic» → «sábado 12 dic», for «no puede el …».
    var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}
