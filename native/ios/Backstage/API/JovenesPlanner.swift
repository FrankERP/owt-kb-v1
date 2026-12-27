import Foundation

// «Planear Jóvenes» on the iPhone (ADR-0091 J2a; spec `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md`):
// the month (`GET /api/app/v1/jovenes/planner`), one meeting by token (`GET …/meetings/{token}`, J1's body shape, so
// a draft opens), the program (`GET|PATCH …/meetings/{token}/program`) and the meeting writes (`POST …/meetings`,
// `PATCH|DELETE …/meetings/{token}`). The phone sends the web's FORM with people as tokens; the door turns them back
// and builds the body with the web's own functions (D4), so nothing here builds a writer's body. The checks below
// are the web's, run before sending only to say what is wrong sooner; the door runs them again
// (`native/contract/jovenes-planner-cases.json` pins them). Held in memory only (D8).

// MARK: The wire (D2)

/// Who a meeting is for, as stored: `ministry` (Todo Jóvenes) or `groups` with their ids.
struct PlannerAudience: Codable, Equatable, Hashable, Sendable {
    let kind: String
    let groups: [String]?

    var isWide: Bool { kind == "ministry" }
    /// The colour keys of the rail, in order (J1's `JovenesTone`).
    var keys: [String] { isWide ? ["ministry"] : (groups ?? []) }
}

/// A seat slot of the Saturday form: a token, or a typed name; `storedName` only draws «(ya no está en Jóvenes)».
struct PlannerPick: Codable, Equatable, Sendable {
    var key: String?
    var member: String?
    var name: String?
    var storedName: String?

    static let empty = PlannerPick(key: nil, member: nil, name: nil, storedName: nil)

    private enum CodingKeys: String, CodingKey { case key, member, name, storedName }

    /// Every key, `null` included: the door wants exact keys (D4).
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(member, forKey: .member)
        try c.encode(name, forKey: .name)
        try c.encode(storedName, forKey: .storedName)
    }

    /// Typed mode: a name (possibly empty while typing) and no member.
    var isTyped: Bool { name != nil }
}

/// The form's four columns (the web's `SATURDAY_PICKS`): a second «comparte» is optional.
enum PlannerPickRole: String, CaseIterable, Sendable {
    case encargado, apoyo, comparte, comparte2

    /// The sheet's field («Quién comparte»), as the web's `PICK_LABEL`.
    var label: String {
        switch self {
        case .encargado: "Encargado"
        case .apoyo: "Apoyo"
        case .comparte: "Quién comparte"
        case .comparte2: "Quién comparte (segundo, opcional)"
        }
    }
}

struct PlannerPicks: Codable, Equatable, Sendable {
    var encargado: PlannerPick
    var apoyo: PlannerPick
    var comparte: PlannerPick
    var comparte2: PlannerPick

    subscript(role: PlannerPickRole) -> PlannerPick {
        get {
            switch role {
            case .encargado: encargado
            case .apoyo: apoyo
            case .comparte: comparte
            case .comparte2: comparte2
            }
        }
        set {
            switch role {
            case .encargado: encargado = newValue
            case .apoyo: apoyo = newValue
            case .comparte: comparte = newValue
            case .comparte2: comparte2 = newValue
            }
        }
    }
}

/// A seat the four columns do not show (a third «comparte», a role the web added later): carried untouched.
struct PlannerExtra: Codable, Equatable, Sendable {
    let key: String
    let role: String
    let member: String?
    let name: String?
    let storedName: String?

    private enum CodingKeys: String, CodingKey { case key, role, member, name, storedName }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(role, forKey: .role)
        try c.encode(member, forKey: .member)
        try c.encode(name, forKey: .name)
        try c.encode(storedName, forKey: .storedName)
    }
}

/// The web's `SaturdayForm` with tokens: a whole-ministry meeting.
struct PlannerSaturdayForm: Codable, Equatable, Sendable {
    /// The stored kind (`saturday`, or `ministry` for a board on another day); `saturday` for a new one.
    var kind: String
    var date: String
    var time: String
    var arrival: String
    var title: String
    var place: String
    var notes: String
    var published: Bool
    var picks: PlannerPicks
    var extra: [PlannerExtra]
}

/// The web's `GroupEventForm`: one to three groups, no people.
struct PlannerGroupForm: Codable, Equatable, Sendable {
    var date: String
    var time: String
    var title: String
    var place: String
    var notes: String
    var groups: [String]
    var published: Bool
}

/// The form a card opens with, or a write sends.
enum PlannerForm: Equatable, Sendable, Encodable {
    case saturday(PlannerSaturdayForm)
    case group(PlannerGroupForm)

    /// The door's `kind` (D4): which of the web's two forms this is.
    var doorKind: String {
        switch self {
        case .saturday: "saturday"
        case .group: "group"
        }
    }

    var date: String {
        switch self {
        case .saturday(let f): f.date
        case .group(let f): f.date
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .saturday(let f): try c.encode(f)
        case .group(let f): try c.encode(f)
        }
    }
}

struct PlannerFace: Decodable, Equatable, Sendable {
    let name: String
    let photo: String?
}

/// One of the three Saturday columns as the web's card draws it.
struct PlannerColumn: Decodable, Equatable, Sendable {
    let role: String
    let label: String
    let names: [String]
    let face: PlannerFace?
}

/// A meeting on the planner (D2).
struct PlannerCard: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let rev: String?
    let date: String
    let heading: String
    let published: Bool
    let time: String?
    let arrival: String?
    let place: String?
    let notes: String?
    let audience: PlannerAudience?
    let kind: String?
    /// The three Saturday columns (whole-ministry cards only).
    let columns: [PlannerColumn]
    /// Admins, Saturday cards only: the assigned people who marked the date.
    let awayNames: [String]
    /// A shared meeting's creator («Creada por …»); nil otherwise.
    let createdByName: String?
    let createdByMe: Bool
    let canEdit: Bool
    let form: PlannerForm

    var id: String { token }
    var isWide: Bool { audience?.isWide == true }
    var isJoint: Bool { audience?.kind == "groups" && (audience?.groups?.count ?? 0) > 1 }
    var railKeys: [String] { audience?.keys ?? [] }

    private enum CodingKeys: String, CodingKey {
        case token, rev, date, heading, published, time, arrival, place, notes, audience, kind, columns, awayNames
        case createdByName, createdByMe, canEdit, form
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        token = try c.decode(String.self, forKey: .token)
        rev = try c.decodeIfPresent(String.self, forKey: .rev)
        date = try c.decode(String.self, forKey: .date)
        heading = try c.decode(String.self, forKey: .heading)
        published = try c.decode(Bool.self, forKey: .published)
        time = try c.decodeIfPresent(String.self, forKey: .time)
        arrival = try c.decodeIfPresent(String.self, forKey: .arrival)
        place = try c.decodeIfPresent(String.self, forKey: .place)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        audience = try c.decodeIfPresent(PlannerAudience.self, forKey: .audience)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        columns = try c.decode([PlannerColumn].self, forKey: .columns)
        awayNames = try c.decode([String].self, forKey: .awayNames)
        createdByName = try c.decodeIfPresent(String.self, forKey: .createdByName)
        createdByMe = try c.decode(Bool.self, forKey: .createdByMe)
        canEdit = try c.decode(Bool.self, forKey: .canEdit)
        // A whole-ministry meeting carries the Saturday form, any other the group form (the server's `cardOf`).
        if audience?.isWide == true {
            form = .saturday(try c.decode(PlannerSaturdayForm.self, forKey: .form))
        } else {
            form = .group(try c.decode(PlannerGroupForm.self, forKey: .form))
        }
    }
}

/// A Jóvenes member the pickers offer. On the planner `away` crosses only to a Jóvenes admin; on «Clases» it follows
/// the web's audience (a leader gets the group they lead; ADR-0090 addenda).
struct PlannerPerson: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let name: String
    let groups: [String]
    let away: [String]?

    var id: String { token }
    /// The web's `isAway`: this person marked that day (dates only, never why).
    func isAway(on date: String?) -> Bool {
        guard let date, let away else { return false }
        return away.contains(date)
    }
}

struct PlannerTitle: Decodable, Equatable, Sendable {
    let name: String
    let year: String
}

struct PlannerLedePart: Decodable, Equatable, Sendable {
    let text: String
    let strong: Bool
}

struct PlannerGroupName: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let monogram: String
}

/// Who is looking, as the buttons need it (cosmetic: the writer decides again).
struct PlannerViewer: Decodable, Equatable, Sendable {
    let isManager: Bool
    let canCreateGroup: Bool
    let led: [String]
    let groups: [PlannerGroupName]
}

struct PlannerSaturday: Decodable, Equatable, Sendable, Identifiable {
    let date: String
    let meetings: [PlannerCard]
    var id: String { date }
}

struct PlannerMapEntry: Decodable, Equatable, Sendable {
    let date: String
    let audience: PlannerAudience?
    let published: Bool
}

/// The planner's month (D1, D2).
struct PlannerBody: Decodable, Equatable, Sendable {
    let month: String
    let title: PlannerTitle
    let lede: [PlannerLedePart]
    let today: String
    let prev: String
    let next: String
    let viewer: PlannerViewer
    let saturdays: [PlannerSaturday]
    let groupMeetings: [PlannerCard]
    let map: [PlannerMapEntry]
    let whatsapp: String
    let people: [PlannerPerson]
    let newSaturday: PlannerSaturdayForm
    let newGroup: PlannerGroupForm
    /// The web's «Clases» link; unused on the phone since J2b (kept: the server still sends it for older builds).
    let classesHref: String

    /// The default date of «Nueva reunión» (the server's: today in this month, else its first day).
    var defaultDate: String { newSaturday.date }
    /// A day of this month that already has a whole-ministry meeting (the sheet's «Ya hay una reunión ese día»).
    func hasWideMeeting(on date: String) -> Bool {
        saturdays.contains { $0.date == date && !$0.meetings.isEmpty }
    }
    func groupName(_ id: String) -> String { viewer.groups.first { $0.id == id }?.name ?? id }

    /// The audience as J1's chips draw it (a dot in its colour, the monogram beside a group's name, ADR-0086).
    func badges(_ audience: PlannerAudience?) -> [JovenesAudience] {
        guard let audience else { return [] }
        if audience.isWide { return [JovenesAudience(key: "ministry", label: "Todo Jóvenes", monogram: nil)] }
        return (audience.groups ?? []).map { id in
            let g = viewer.groups.first { $0.id == id }
            return JovenesAudience(key: id, label: g?.name ?? id, monogram: g?.monogram)
        }
    }
}

/// A program line (the web's `LineForm`, people as tokens). A keyed part line carries what its responsable wrote
/// (`note`, `music`, `helpers`) untouched: the phone never edits those here (ADR-0089).
struct PlannerLine: Codable, Equatable, Sendable {
    var key: String?
    var label: String
    var part: String?
    var member: String?
    var member2: String?
    var note: String
    var music: String?
    var helpers: String
    var storedName: String?
    var storedName2: String?

    /// A new free line («Agregar línea»).
    static func blank() -> PlannerLine {
        PlannerLine(key: nil, label: "", part: nil, member: nil, member2: nil, note: "", music: nil, helpers: "", storedName: nil, storedName2: nil)
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, part, member, member2, note, music, helpers, storedName, storedName2
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(label, forKey: .label)
        try c.encode(part, forKey: .part)
        try c.encode(member, forKey: .member)
        try c.encode(member2, forKey: .member2)
        try c.encode(note, forKey: .note)
        try c.encode(music, forKey: .music)
        try c.encode(helpers, forKey: .helpers)
        try c.encode(storedName, forKey: .storedName)
        try c.encode(storedName2, forKey: .storedName2)
    }
}

/// A part line's spec, from the server's one table: how many people it takes (0 = Plática, given by «Comparte»)
/// and what its responsable already filled, in the web's words.
struct PlannerPartSpec: Decodable, Equatable, Sendable {
    let part: String
    let people: Int
    let filled: String?
}

/// One step of «Orden del programa» (ADR-0104): `part-<id>`, Alabanza included, or `line-<i>` for the free line at `i`
/// of `lines`.
struct PlannerStep: Decodable, Equatable, Sendable {
    let ref: String
    let label: String
}

/// The program read (D3).
struct PlannerProgram: Decodable, Equatable, Sendable {
    let token: String
    let rev: String?
    let date: String
    let dayTitle: String
    let name: String?
    let lines: [PlannerLine]
    let parts: [PlannerPartSpec]
    /// Every step in the meeting's order; nil from a server that does not know it, and then no order is shown or sent.
    let steps: [PlannerStep]?
    let speakers: [String]
    let people: [PlannerPerson]
    let max: Int

    func spec(_ part: String?) -> PlannerPartSpec? {
        guard let part else { return nil }
        return parts.first { $0.part == part }
    }
}

// MARK: Outcomes (D5)

private struct PlannerErrorBody: Decodable {
    let error: String?
    let message: String?
}

/// A read: the body, or why not.
enum PlannerRead<Body: Decodable & Equatable & Sendable>: Equatable, Sendable {
    case loaded(Body)
    /// 404 `gone`: the meeting is not there for this reader on that date.
    case gone
    /// 403 `not_allowed`: the program is not this reader's to edit, in the server's words.
    case notAllowed(String)
    /// The guard's 403 or the rollout's 404: Jóvenes (or planning) is no longer this account's.
    case unavailable
    /// 503, offline, or an answer the app cannot read.
    case failed

    static func from(status: Int, data: Data) -> PlannerRead<Body> {
        let error = try? JSONDecoder().decode(PlannerErrorBody.self, from: data)
        switch status {
        case 200:
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .failed }
            return .loaded(body)
        case 404:
            return error?.error == "gone" ? .gone : .unavailable
        case 403:
            if error?.error == "not_allowed" {
                let message = error?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                return .notAllowed(message.isEmpty ? PlannerCopy.notAllowed : message)
            }
            return .unavailable
        default:
            return .failed
        }
    }
}

/// A write's answer (D5's table).
enum PlannerWrite: Equatable, Sendable {
    /// Stored; the answered revision.
    case saved(rev: String?)
    /// 409 `already_created`: a create repeated with the same token (never «creada»).
    case alreadyCreated
    /// 409 `stale`: the meeting changed since the form opened.
    case stale
    /// 404 `gone`: the meeting is not there for this reader.
    case gone
    /// A writer's 403, in its words: stays in the sheet.
    case notAllowed(String)
    /// 400: the door's or the writer's Spanish.
    case refused(String)
    /// The guard's 403 or the rollout's 404: Jóvenes is no longer this account's.
    case noAccess
    /// The guard's (or the door's own read's) 503 before any write: nothing ran.
    case notRun
    /// The answer was lost or the writer threw: it may have landed. Never repeated blindly.
    case unknown

    static func from(status: Int, data: Data) -> PlannerWrite {
        let body = try? JSONDecoder().decode(PlannerErrorBody.self, from: data)
        if (200..<300).contains(status) {
            struct Answer: Decodable { let ok: Bool?; let rev: String? }
            guard let answer = try? JSONDecoder().decode(Answer.self, from: data), answer.ok == true else { return .unknown }
            return .saved(rev: answer.rev)
        }
        let message = body?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch status {
        case 409: return body?.error == "already_created" ? .alreadyCreated : .stale
        case 404: return body?.error == "gone" ? .gone : .noAccess
        case 403: return body?.error == "not_allowed" ? .notAllowed(message.isEmpty ? PlannerCopy.notAllowed : message) : .noAccess
        case 400: return .refused(message.isEmpty ? PlannerCopy.notSaved : message)
        case 503: return body?.error == "temporarily_unavailable" ? .notRun : .unknown
        default: return .unknown
        }
    }
}

// MARK: Request bodies (D4)

struct PlannerCreateBody: Encodable, Equatable {
    /// Lower-case: the door's schema takes only `^[0-9a-f-]{36}$` (Swift's `uuidString` is upper-case).
    let token: String
    let kind: String
    let form: PlannerForm

    init(token: String, form: PlannerForm) {
        self.token = token.lowercased()
        kind = form.doorKind
        self.form = form
    }
}

struct PlannerUpdateBody: Encodable, Equatable {
    let rev: String
    /// The stored meeting's date (the door reads that day to find it), never the form's new one.
    let seenDate: String
    let kind: String
    let form: PlannerForm

    init(rev: String, seenDate: String, form: PlannerForm) {
        self.rev = rev
        self.seenDate = seenDate
        kind = form.doorKind
        self.form = form
    }
}

struct PlannerDeleteBody: Encodable, Equatable {
    let rev: String
}

struct PlannerProgramBody: Encodable, Equatable {
    let rev: String
    let seenDate: String
    let lines: [PlannerLine]
    /// The steps' refs, first to last; left out when nil.
    var order: [String]?
}

// MARK: The web's checks (D9: `jovenes-planner-cases.json`)

enum PlannerChecks {
    private static func digits(_ s: Substring) -> Bool { !s.isEmpty && s.allSatisfy { $0.isASCII && $0.isNumber } }

    /// `isServiceTime`: `^([01]\d|2[0-3]):[0-5]\d$`.
    static func isClock(_ v: String) -> Bool {
        let p = v.split(separator: ":", omittingEmptySubsequences: false)
        guard p.count == 2, p[0].count == 2, p[1].count == 2, digits(p[0]), digits(p[1]),
              let h = Int(p[0]), let m = Int(p[1]) else { return false }
        return h <= 23 && m <= 59
    }

    /// `isIsoDay`: `YYYY-MM-DD` and a real calendar day.
    static func isIsoDay(_ v: String) -> Bool {
        let p = v.split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3, p[0].count == 4, p[1].count == 2, p[2].count == 2, p.allSatisfy(digits) else { return false }
        return DayMath.isRealDay(v)
    }

    private static func timeProblem(_ value: String, label: String, example: String) -> String? {
        let v = JovenesText.trim(value)
        return !v.isEmpty && !isClock(v) ? "\(label) debe ser HH:mm (por ejemplo \(example))." : nil
    }

    /// The web's `saturdayProblem`.
    static func saturdayProblem(date: String, time: String, arrival: String) -> String? {
        if !isIsoDay(date) { return "Elige la fecha." }
        return timeProblem(time, label: "La hora", example: "18:10") ?? timeProblem(arrival, label: "La llegada", example: "18:10")
    }

    /// The web's `groupEventProblem`.
    static func groupEventProblem(_ form: PlannerGroupForm, isManager: Bool, led: [String]) -> String? {
        let p = form.date.split(separator: "-", omittingEmptySubsequences: false)
        let shaped = p.count == 3 && p[0].count == 4 && p[1].count == 2 && p[2].count == 2 && p.allSatisfy(digits)
        if !shaped { return "Elige la fecha." }
        if form.groups.isEmpty { return "Elige al menos un grupo." }
        if form.groups.count > 3 { return "Elige hasta tres grupos; para todos, usa una reunión de todo Jóvenes." }
        if !isManager, !form.groups.contains(where: { led.contains($0) }) { return "Incluye uno de los grupos que lideras." }
        return timeProblem(form.time, label: "La hora", example: "19:30")
    }

    /// The web's `canEditGroupEvent` on a groups audience.
    static func canEditGroup(groups: [String], createdByMe: Bool, isManager: Bool, led: [String]) -> Bool {
        if isManager { return true }
        guard !groups.isEmpty else { return false }
        if groups.count == 1 { return led.contains(groups[0]) }
        return createdByMe && groups.contains(where: { led.contains($0) })
    }

    /// The web's `editLosesAccess`: this edit would leave a leader unable to edit the meeting again.
    static func editLosesAccess(stored: [String]?, createdByMe: Bool, groups: [String], isManager: Bool, led: [String]) -> Bool {
        guard let stored, !isManager else { return false }
        return canEditGroup(groups: stored, createdByMe: createdByMe, isManager: false, led: led)
            && !canEditGroup(groups: groups, createdByMe: createdByMe, isManager: false, led: led)
    }

    /// `isSaturday` (a date-only weekday, UTC).
    static func isSaturday(_ date: String) -> Bool {
        guard isIsoDay(date) else { return false }
        return ServiceDay.weekday(date) == "sábado"
    }

    /// The program editor's one check before sending: the same person twice on one part.
    static func twice(_ lines: [PlannerLine]) -> String? {
        guard let line = lines.first(where: { $0.part != nil && $0.member != nil && $0.member == $0.member2 }) else { return nil }
        return "\(line.label): elige a dos personas distintas, o deja la segunda sin asignar."
    }
}

/// What the program editor does with its steps: the web's `programOrder.ts`, over the same cases
/// (`jovenes-planner-cases.json`).
enum ProgramOrder {
    static func ref(line i: Int) -> String { "line-\(i)" }

    /// The place in `lines` a free line's ref names; nil for a fixed part.
    static func line(_ ref: String) -> Int? {
        ref.hasPrefix("line-") ? Int(ref.dropFirst(5)) : nil
    }

    /// The steps as the program came: the server's, or only the free lines when it sent none.
    static func opened(_ program: PlannerProgram) -> [String] {
        program.steps?.map(\.ref) ?? program.lines.indices.filter { program.lines[$0].part == nil }.map(ref(line:))
    }

    /// The step at `from` goes to stand at `to`; the ones between make room. A place outside the list changes nothing.
    static func move(_ order: [String], from: Int, to: Int) -> [String] {
        guard from != to, order.indices.contains(from), order.indices.contains(to) else { return order }
        var next = order
        next.insert(next.remove(at: from), at: to)
        return next
    }

    /// The free line just added at `i` starts as the last step.
    static func adding(line i: Int, to order: [String]) -> [String] { order + [ref(line: i)] }

    /// The free line at `i` left the form: so does its step, and the lines after it are one place up.
    static func removing(line i: Int, from order: [String]) -> [String] {
        order.compactMap { step in
            guard let n = line(step), n >= i else { return step }
            return n == i ? nil : ref(line: n - 1)
        }
    }
}

// MARK: Words

enum PlannerCopy {
    static let notSaved = "No se pudo guardar. Intenta de nuevo."
    static let notAllowed = "No tienes permiso para cambiar esta reunión."
    static let alreadyCreated = "Esta reunión ya estaba creada. Ábrela de nuevo para ver cómo quedó."
    static let stale = "Alguien más cambió esta reunión. Ábrela de nuevo para ver los cambios."
    static let gone = "La reunión cambió o ya no existe."
    static let noRev = "Recarga el planeador para editar esta reunión."
    static let unknownEdit = "No pudimos confirmar si se guardó. Revisa la reunión antes de intentarlo de nuevo."
    static let unknownCreate = "No pudimos confirmar si se creó. Vuelve a intentarlo: si ya estaba creada, te lo diremos."
    static let notRun = "No se guardó. Intenta de nuevo."
    static let failed = "No pudimos leer las reuniones en este momento. Intenta de nuevo más tarde."
    /// A free line with no name yet, in «Orden del programa».
    static let unnamedStep = "Sin nombre"
    static let programFailed = "No pudimos abrir el programa. Intenta de nuevo."
    static let copied = "Rol copiado. Pégalo en WhatsApp."
    static let noGroupMeetings = "No hay reuniones de grupo este mes."
    static let sameDay = "Ya hay una reunión ese día. Para cambiarla, usa «Editar» en su fila."
    static let typedHelp = "Para quien no tiene cuenta en Jóvenes. No le aparece en su calendario."
    static let sharedNote = "Una reunión compartida la ven completa los grupos que participan. Solo quien la creó y los admins pueden cambiarla."
    static let losesAccess = "Al compartirla con otro grupo, ya no podrás editarla: solo quien la creó y los admins."
    static let discard = "¿Descartar los cambios?"

    /// «Reunión creada», « para el sábado 19 de diciembre» when it lands in another month (the web's toast).
    /// A draft says so: «Reunión creada» alone reads as if the group already saw it.
    static func savedToast(created: Bool, published: Bool, date: String, month: String) -> String {
        let base = published ? (created ? "Reunión creada" : "Reunión guardada") : "Reunión guardada como borrador"
        let when = date.hasPrefix(month) ? base : "\(base) para el \(ServiceDay.longLabel(date))"
        return published ? when : "\(when): \(draftUnseen)"
    }

    static let draftUnseen = "todavía no la ve nadie"

    /// «Anel: no disponible ese día», «Anel y Pau: …» (the web's `awayLine`).
    static func awayLine(_ names: [String]) -> String? {
        guard !names.isEmpty else { return nil }
        return "\(joinNames(names)): no \(names.count == 1 ? "disponible" : "disponibles") ese día"
    }
}

// MARK: The doors

extension APIClient {
    static let plannerRoot = "/api/app/v1/jovenes"

    func plannerGET<Body: Decodable & Equatable & Sendable>(_ path: String) async throws -> PlannerRead<Body> {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return PlannerRead<Body>.from(status: status, data: data)
    }

    /// `send` repeats only after a `401`, which the guard answers before the writer runs. A lost answer may have
    /// landed: `.unknown`, never repeated here (D5).
    func plannerWrite<B: Encodable>(_ path: String, method: String, body: B) async throws -> PlannerWrite {
        guard let data = try? JSONEncoder().encode(body) else { return .refused(PlannerCopy.notSaved) }
        let (answer, status): (Data, Int)
        do {
            (answer, status) = try await send(path, method: method, body: data, timeout: 60)
        } catch APIError.session(.network) {
            return .unknown
        }
        return PlannerWrite.from(status: status, data: answer)
    }

    private static func meetingPath(_ token: String) -> String { "\(plannerRoot)/meetings/\(segment(token.lowercased()))" }

    /// A month, or (nil) the server's current CDMX month.
    func jovenesPlanner(month: String?) async throws -> PlannerRead<PlannerBody> {
        let query = month.map { "?month=\(Self.segment($0))" } ?? ""
        return try await plannerGET("\(Self.plannerRoot)/planner\(query)")
    }

    /// One meeting by token on its date (D3b), in J1's body shape, so a draft opens from the planner.
    func jovenesMeeting(token: String, date: String) async throws -> PlannerRead<JovenesBody> {
        try await plannerGET("\(Self.meetingPath(token))?date=\(Self.segment(date))")
    }

    func jovenesProgram(token: String, date: String) async throws -> PlannerRead<PlannerProgram> {
        try await plannerGET("\(Self.meetingPath(token))/program?date=\(Self.segment(date))")
    }

    func createJovenesMeeting(_ body: PlannerCreateBody) async throws -> PlannerWrite {
        try await plannerWrite("\(Self.plannerRoot)/meetings", method: "POST", body: body)
    }

    func updateJovenesMeeting(token: String, body: PlannerUpdateBody) async throws -> PlannerWrite {
        try await plannerWrite(Self.meetingPath(token), method: "PATCH", body: body)
    }

    func deleteJovenesMeeting(token: String, body: PlannerDeleteBody) async throws -> PlannerWrite {
        try await plannerWrite(Self.meetingPath(token), method: "DELETE", body: body)
    }

    func saveJovenesProgram(token: String, body: PlannerProgramBody) async throws -> PlannerWrite {
        try await plannerWrite("\(Self.meetingPath(token))/program", method: "PATCH", body: body)
    }
}

/// One planner write, as the controller hands it to the model (one entry point, one session rule).
enum PlannerWriteRequest: Equatable {
    case create(PlannerCreateBody)
    case update(token: String, body: PlannerUpdateBody)
    case delete(token: String, body: PlannerDeleteBody)
    case program(token: String, body: PlannerProgramBody)
}
