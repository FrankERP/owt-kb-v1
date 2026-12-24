import Foundation

// «Clases del grupo» on the iPhone (ADR-0091 J2b; spec `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md`):
// a group's class rosters (`GET /api/app/v1/jovenes/classes`), «Recorrer»'s preview (`GET …/classes/{token}/shift`)
// and the class writes (`POST …/classes`, `PATCH …/classes/{token}`, `POST …/{token}/done`, `POST …/classes/book`,
// `POST …/{token}/shift`, `POST …/{token}/swap`; delete is J2a's `DELETE …/meetings/{token}`). The phone sends the
// web's FORM with people as `app-jovenes` tokens; the door builds every body with the web's own functions. The
// checks and the «Nuevo libro» rows below are the web's, run here only to say what is wrong sooner and to show the
// list before «Crear»; `native/contract/jovenes-classes-cases.json` pins them. Held in memory only.

// MARK: The wire (D1)

/// A responsable on the wire: a member token, a typed name («Todos»), or nobody. `storedName` only draws
/// «(ya no está en Jóvenes)» for a stored person the list no longer has.
struct ClassResponsable: Codable, Equatable, Sendable {
    var member: String?
    var name: String?
    var storedName: String?

    static let nobody = ClassResponsable(member: nil, name: nil, storedName: nil)

    private enum CodingKeys: String, CodingKey { case member, name, storedName }

    /// Every key, `null` included: the door wants exact keys (D4).
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(member, forKey: .member)
        try c.encode(name, forKey: .name)
        try c.encode(storedName, forKey: .storedName)
    }
}

/// One responsable of «Nuevo libro»'s rotation: `{member, name}` exactly.
struct ClassPick: Codable, Equatable, Sendable {
    var member: String?
    var name: String?

    static let nobody = ClassPick(member: nil, name: nil)

    private enum CodingKeys: String, CodingKey { case member, name }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(member, forKey: .member)
        try c.encode(name, forKey: .name)
    }
}

/// The class's track (`LESSON_TRACKS`) and its words (`TRACK_LABEL`).
enum ClassTrack: String, Codable, CaseIterable, Sendable {
    case libro, corazon
    case sinClase = "sin_clase"

    var label: String {
        switch self {
        case .libro: "Libro"
        case .corazon: "Corazón"
        case .sinClase: "No hubo clase"
        }
    }
}

/// The web's `ClassForm`, with the responsable as a token.
struct ClassForm: Codable, Equatable, Sendable {
    var group: String
    var series: String
    var date: String
    var time: String
    var place: String
    var title: String
    var track: ClassTrack
    var done: Bool
    var responsable: ClassResponsable
    var notes: String
    var published: Bool
}

/// The web's `BookForm`, with each rotation member as a token.
struct BookForm: Codable, Equatable, Sendable {
    var group: String
    var series: String
    var firstChapter: Int
    var count: Int
    var firstDate: String
    var everyDays: Int
    var time: String
    var place: String
    var rotation: [ClassPick]
    var published: Bool
}

struct ClassFace: Decodable, Equatable, Sendable {
    let name: String
    let photo: String?
    let mine: Bool
}

/// One class as the web's card draws it.
struct ClassCard: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let rev: String?
    let date: String
    let title: String?
    let time: String?
    let place: String?
    let notes: String?
    let published: Bool
    let track: ClassTrack
    let done: Bool
    /// `isOpenClass`: not held and not «No hubo clase» — «Recorrer» and «Cambiar con…» need it.
    let open: Bool
    let responsable: ClassFace?
    /// The people on the class who marked its date (ADR-0090; empty unless this reader may see it).
    let awayNames: [String]
    let form: ClassForm

    var id: String { token }
    var isGap: Bool { track == .sinClase }
    /// The heading: the title, or the track's name.
    var heading: String { title ?? track.label }
}

struct ClassMonth: Decodable, Equatable, Sendable, Identifiable {
    let month: String
    let label: String
    let classes: [ClassCard]

    var id: String { month }
}

/// One roster (`lesson.series`): «Anteriores» and the months to come (`splitRoster`).
struct ClassRoster: Decodable, Equatable, Sendable, Identifiable {
    let series: String
    let held: Int
    let total: Int
    let past: [ClassCard]
    let months: [ClassMonth]

    var id: String { series }
    /// Every class of the roster, as the web's `r.classes` (past first).
    var all: [ClassCard] { past + months.flatMap(\.classes) }
}

struct ClassesGroup: Decodable, Equatable, Sendable, Identifiable {
    let id: String
    let name: String
    let monogram: String
}

/// A member of the shown group. `away` crosses only where `awayVisibleTo` allows (D2).
struct ClassesPerson: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let name: String
    let away: [String]?

    var id: String { token }
}

struct ClassesBody: Decodable, Equatable, Sendable {
    let today: String
    let group: String
    let groups: [ClassesGroup]
    let rosters: [ClassRoster]
    let people: [ClassesPerson]
    let newClass: ClassForm
    let newBook: BookForm

    var groupName: String { groups.first { $0.id == group }?.name ?? group }

    /// The person pickers' list, in J2a's shape (one group).
    var pickerPeople: [PlannerPerson] {
        people.map { PlannerPerson(token: $0.token, name: $0.name, groups: [group], away: $0.away) }
    }

    /// The roster on screen: the picked one while it exists, else the first (`groupRosters`' order).
    func roster(_ picked: String?) -> ClassRoster? {
        if let picked, let r = rosters.first(where: { $0.series == picked }) { return r }
        return rosters.first
    }

    func personName(_ token: String?) -> String? {
        guard let token else { return nil }
        return people.first { $0.token == token }?.name
    }
}

/// «Recorrer»'s preview (D3): the web's own `shiftPreview`, computed by the server.
struct ShiftPreview: Decodable, Equatable, Sendable {
    struct Move: Decodable, Equatable, Sendable, Identifiable {
        let token: String
        let title: String?
        let from: String
        let to: String

        var id: String { token }
    }

    let rev: String?
    let moves: [Move]
    let collisions: [String]
    let marker: String
}

// MARK: Request bodies (D4)

struct ClassCreateBody: Encodable, Equatable {
    let token: String
    let form: ClassForm

    init(token: String, form: ClassForm) {
        self.token = token.lowercased()
        self.form = form
    }
}

struct ClassUpdateBody: Encodable, Equatable {
    let rev: String
    /// The stored class's date (the door reads that day to find it), never the form's new one.
    let seenDate: String
    let form: ClassForm
}

struct ClassDoneBody: Encodable, Equatable {
    let rev: String
    let seenDate: String
    let done: Bool
}

struct ClassShiftBody: Encodable, Equatable {
    let rev: String
    let seenDate: String
    let marker: String
    let moves: [String]
}

struct ClassSwapBody: Encodable, Equatable {
    struct Other: Encodable, Equatable {
        let token: String
        let rev: String
        let seenDate: String
    }

    let rev: String
    let seenDate: String
    let with: Other
}

struct BookChunkBody: Encodable, Equatable {
    let form: BookForm
    let tokens: [String]
    let from: Int
}

/// One class write, as the controller hands it to the model.
enum ClassWriteRequest: Equatable {
    case create(ClassCreateBody)
    case update(token: String, body: ClassUpdateBody)
    case done(token: String, body: ClassDoneBody)
    case shift(token: String, body: ClassShiftBody)
    case swap(token: String, body: ClassSwapBody)
    /// J2a's meeting DELETE (D4g).
    case delete(token: String, body: PlannerDeleteBody)
}

// MARK: Answers (D5)

private struct ClassesErrorBody: Decodable {
    let ok: Bool?
    let error: String?
    let message: String?
    let created: Int?
}

enum ClassesAnswer {
    /// J2a's table, except «Recorrer»'s held later class: the writer's words, said on the preview (the web keeps its
    /// dialog). `shift_changed` stays J2a's `stale` (close and read again).
    static func write(status: Int, data: Data) -> PlannerWrite {
        if status == 409, let body = try? JSONDecoder().decode(ClassesErrorBody.self, from: data), body.error == "shift_done" {
            let message = body.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return .refused(message.isEmpty ? ClassesCopy.shiftDone : message)
        }
        return PlannerWrite.from(status: status, data: data)
    }

    /// The preview's read: J2a's, except a 400 (`invalid_shift`, the class can no longer be moved) says why.
    static func preview(status: Int, data: Data) -> PlannerRead<ShiftPreview> {
        if status == 400 {
            let body = try? JSONDecoder().decode(ClassesErrorBody.self, from: data)
            let message = body?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return .notAllowed(message.isEmpty ? ClassesCopy.cannotShift : message)
        }
        return PlannerRead<ShiftPreview>.from(status: status, data: data)
    }
}

/// One «Nuevo libro» chunk's answer (D4d step 5).
enum BookAnswer: Equatable, Sendable {
    /// `{ok: true, created}`: rows before `created` are stored.
    case progress(created: Int)
    /// `{ok: false, created, message}`: a writer refusal stopped the chunk at row `created`.
    case stopped(created: Int, message: String)
    /// A refusal before any write (no `created`): the form, the group, the tokens.
    case refused(String)
    /// 503 `temporarily_unavailable`: a read failed before the chunk's first write; nothing ran.
    case notRun
    /// The guard's 403 or the rollout's 404: Jóvenes is no longer this account's.
    case noAccess
    /// Lost, or the writer threw: some rows may have landed. Repeated with the same tokens, never fresh ones.
    case unknown

    static func from(status: Int, data: Data) -> BookAnswer {
        let body = try? JSONDecoder().decode(ClassesErrorBody.self, from: data)
        let message = body?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if (200..<300).contains(status) {
            guard body?.ok == true, let created = body?.created else { return .unknown }
            return .progress(created: created)
        }
        if let created = body?.created {
            return .stopped(created: created, message: message.isEmpty ? PlannerCopy.notSaved : message)
        }
        switch status {
        case 503: return body?.error == "temporarily_unavailable" ? .notRun : .unknown
        case 403: return body?.error == "not_allowed" ? .refused(message.isEmpty ? ClassesCopy.notPlannable : message) : .noAccess
        case 404: return .noAccess
        case 400, 409: return .refused(message.isEmpty ? PlannerCopy.notSaved : message)
        default: return .unknown
        }
    }
}

/// «Nuevo libro»'s run (D4d, D5, A2–A4): one token per row, minted once; chunk after chunk from `created`. The ONLY
/// way to duplicate a book is to unfreeze after a row may have landed, so the rule for that lives here, tested.
struct BookRun: Equatable, Sendable {
    let tokens: [String]
    /// The rows known stored (the next chunk's `from`).
    private(set) var created = 0
    /// A lost answer: some rows may have landed although `created` does not say so.
    private(set) var sawUnknown = false

    var total: Int { tokens.count }

    init(tokens: [String]) {
        self.tokens = tokens
    }

    enum Step: Equatable, Sendable {
        /// Send the next chunk from here.
        case next(from: Int)
        /// Every row is stored: close, «N clases creadas».
        case finished(Int)
        /// Stay frozen with these words; «Intentar de nuevo» resumes at `created` with the same tokens.
        case stopped(String)
        /// Nothing was written: the form opens again and the tokens go (the person fixes the form).
        case unfrozen(String)
        /// Jóvenes is no longer this account's.
        case lost
    }

    /// True while nothing can have been written (A4).
    private var untouched: Bool { created == 0 && !sawUnknown }

    mutating func land(_ answer: BookAnswer) -> Step {
        switch answer {
        case .progress(let k):
            // A3: every ok answer moves forward. One that does not breaks the contract: stop (frozen) rather than
            // send the same chunk forever.
            guard k > created || k >= total else {
                sawUnknown = true
                return .stopped(ClassesCopy.bookUnknown)
            }
            created = max(created, min(k, total))
            return created >= total ? .finished(total) : .next(from: created)
        case .stopped(let i, let words):
            created = max(created, min(i, total))
            if untouched { return .unfrozen(words) }
            return .stopped(ClassesCopy.stoppedAt(created, of: total, words))
        case .refused(let words):
            if untouched { return .unfrozen(words) }
            return .stopped(created > 0 ? ClassesCopy.stoppedAt(created, of: total, words) : words)
        case .notRun:
            if untouched { return .unfrozen(ClassesCopy.bookNotRun) }
            return .stopped(ClassesCopy.bookNotRun)
        case .unknown:
            sawUnknown = true
            return .stopped(ClassesCopy.bookUnknown)
        case .noAccess:
            return .lost
        }
    }
}

// MARK: The web's checks (D7: `jovenes-classes-cases.json`)

enum ClassesChecks {
    static let maxNewClasses = 60

    /// `^\d{4}-\d{2}-\d{2}$`: the shape only (the web's class checks never ask for a real day).
    static func isDayShaped(_ v: String) -> Bool {
        let p = v.split(separator: "-", omittingEmptySubsequences: false)
        return p.count == 3 && p[0].count == 4 && p[1].count == 2 && p[2].count == 2
            && p.allSatisfy { part in part.allSatisfy { ch in ch.isASCII && ch.isNumber } }
    }

    private static func badClock(_ time: String) -> Bool { !time.isEmpty && !PlannerChecks.isClock(time) }

    /// The web's `classProblem`.
    static func classProblem(_ f: ClassForm) -> String? {
        if JovenesText.trim(f.series).isEmpty { return "Escribe el nombre del rol (por ejemplo, el libro)." }
        if JovenesText.length(f.series) > 80 { return "El nombre del rol es demasiado largo." }
        if !isDayShaped(f.date) { return "Elige la fecha." }
        if badClock(f.time) { return "La hora debe ser HH:mm, por ejemplo 11:40." }
        if let name = f.responsable.name, JovenesText.trim(name).isEmpty { return "Escribe el nombre o elige a una persona." }
        return nil
    }

    /// The web's `bookProblem`.
    static func bookProblem(_ f: BookForm) -> String? {
        if JovenesText.trim(f.series).isEmpty { return "Escribe el nombre del libro." }
        if JovenesText.length(f.series) > 80 { return "El nombre del libro es demasiado largo." }
        if f.firstChapter < 1 || f.firstChapter > 999 { return "El primer capítulo debe ser un número." }
        if f.count < 1 || f.count > maxNewClasses { return "Entre 1 y \(maxNewClasses) clases." }
        if !isDayShaped(f.firstDate) { return "Elige la fecha de la primera clase." }
        if f.everyDays < 1 || f.everyDays > 60 { return "Cada cuántos días: entre 1 y 60." }
        if badClock(f.time) { return "La hora debe ser HH:mm, por ejemplo 11:40." }
        if f.rotation.contains(where: { p in p.name.map { JovenesText.trim($0).isEmpty } ?? false }) {
            return "Escribe el nombre o elige a una persona."
        }
        return nil
    }

    /// The web's `bookRows`: «Cap N», a date every N days, the rotation by index.
    static func bookRows(_ f: BookForm) -> [ClassForm] {
        let people = f.rotation.isEmpty ? [ClassPick.nobody] : f.rotation
        let count = max(0, min(f.count, maxNewClasses))
        return (0..<count).map { i in
            let p = people[i % people.count]
            return ClassForm(
                group: f.group,
                series: JovenesText.trim(f.series),
                date: DayMath.add(f.firstDate, i * f.everyDays),
                time: f.time,
                place: f.place,
                title: "Cap \(f.firstChapter + i)",
                track: .libro,
                done: false,
                responsable: ClassResponsable(member: p.member, name: p.name, storedName: nil),
                notes: "",
                published: f.published
            )
        }
    }

    /// The web's `swapCandidates`: the roster's other open classes.
    static func swapCandidates(_ roster: ClassRoster, _ card: ClassCard) -> [ClassCard] {
        roster.all.filter { $0.token != card.token && $0.open }
    }
}

// MARK: Words

enum ClassesCopy {
    static let notPlannable = "No planeas las clases de este grupo."
    static let created = "Clase creada"
    static let saved = "Clase guardada"
    static let savedDraft = "Clase guardada como borrador: \(PlannerCopy.draftUnseen)"
    static let deleted = "Clase borrada"
    static let shifted = "Rol recorrido una semana"
    static let swapped = "Clases cambiadas"
    static let failed = "No pudimos leer las clases en este momento. Intenta de nuevo más tarde."
    static let reloadFailed = "No pudimos actualizar las clases."
    static let nothingAhead = "No hay clases por venir en este rol."
    static let stale = "Alguien más cambió esta clase. Ábrela de nuevo para ver los cambios."
    static let gone = "La clase cambió o ya no existe."
    static let alreadyCreated = "Esta clase ya estaba creada. Ábrela de nuevo para ver cómo quedó."
    static let noRev = "Recarga las clases para editar esta."
    static let shiftDone = "Hay clases marcadas como hechas después de esta fecha; quítales la palomita o muévelas a mano."
    static let cannotShift = "Esta clase ya no se puede recorrer."
    static let shiftChanged = "El rol cambió. Ábrelo de nuevo para ver los cambios."
    static let shiftUndo = "No se puede deshacer de un toque; para regresarlo hay que mover las fechas a mano."
    static let swapAsk = "¿Con quién cambia? Cada quien toma el día y el capítulo del otro."
    static let unknownWrite = "No pudimos confirmar si se guardó. Revisa el rol antes de intentarlo de nuevo."
    static let bookNotRun = "No se pudo crear ahora. Intenta de nuevo."
    static let bookUnknown = "No pudimos confirmar cuántas se crearon. Intenta de nuevo: no se duplica ninguna."
    static let corazonHelp = "Un mensaje que no está basado en el libro, sino en lo que Dios haya hablado a tu corazón en las semanas previas."
    static let published = "La ven los pastores del grupo"

    static func empty(_ group: String) -> String { "\(group) todavía no tiene clases. Empieza con «Nuevo libro»." }

    static func held(_ held: Int, of total: Int) -> String {
        "\(held) de \(total) \(total == 1 ? "clase hecha" : "clases hechas")"
    }

    static func booked(_ n: Int) -> String { n == 1 ? "1 clase creada" : "\(n) clases creadas" }

    static func stoppedAt(_ created: Int, of total: Int, _ words: String) -> String {
        "Se crearon \(created) de \(total). \(words)"
    }

    static func willCreate(_ n: Int) -> String {
        "Se crearán \(n) \(n == 1 ? "clase" : "clases") (máximo \(ClassesChecks.maxNewClasses))"
    }

    /// The preview's first sentence (GroupClasses.tsx).
    static func shiftLead(anchor: String, moves: Int) -> String {
        let what = moves == 1 ? "esta clase se mueve" : "estas \(moves) clases se mueven"
        return "El \(ServiceDay.longLabel(anchor)) queda como «No hubo clase» (solo lo ven los líderes), y \(what) una semana, cada una con su responsable:"
    }

    static func collisions(_ dates: [String]) -> String? {
        guard !dates.isEmpty else { return nil }
        return "Ojo: \(dates.map(ServiceDay.longLabel).joined(separator: ", ")) ya \(dates.count == 1 ? "tiene" : "tienen") otra reunión del grupo."
    }

    static func swapLead(_ card: ClassCard) -> String {
        "\(card.responsable?.name ?? "Sin responsable") da \(card.title ?? "la clase") el \(ServiceDay.longLabel(card.date)). \(swapAsk)"
    }
}

// MARK: The doors

extension APIClient {
    private static let classesRoot = "/api/app/v1/jovenes/classes"

    private static func classPath(_ token: String) -> String { "\(classesRoot)/\(segment(token.lowercased()))" }

    /// A group's rosters, or (nil) the first group this person plans.
    func jovenesClasses(group: String?) async throws -> PlannerRead<ClassesBody> {
        let query = group.map { "?group=\(Self.segment($0))" } ?? ""
        return try await plannerGET("\(Self.classesRoot)\(query)")
    }

    func jovenesShiftPreview(token: String) async throws -> PlannerRead<ShiftPreview> {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("\(Self.classPath(token))/shift", method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return ClassesAnswer.preview(status: status, data: data)
    }

    /// `send` repeats only after a `401`, which the guard answers before the writer runs. A lost answer may have
    /// landed: `.unknown`, never repeated here (D5).
    private func classWrite<B: Encodable>(_ path: String, method: String, body: B) async throws -> PlannerWrite {
        guard let data = try? JSONEncoder().encode(body) else { return .refused(PlannerCopy.notSaved) }
        let (answer, status): (Data, Int)
        do {
            (answer, status) = try await send(path, method: method, body: data, timeout: 60)
        } catch APIError.session(.network) {
            return .unknown
        }
        return ClassesAnswer.write(status: status, data: answer)
    }

    func jovenesClassWrite(_ request: ClassWriteRequest) async throws -> PlannerWrite {
        switch request {
        case .create(let body):
            return try await classWrite(Self.classesRoot, method: "POST", body: body)
        case .update(let token, let body):
            return try await classWrite(Self.classPath(token), method: "PATCH", body: body)
        case .done(let token, let body):
            return try await classWrite("\(Self.classPath(token))/done", method: "POST", body: body)
        case .shift(let token, let body):
            return try await classWrite("\(Self.classPath(token))/shift", method: "POST", body: body)
        case .swap(let token, let body):
            return try await classWrite("\(Self.classPath(token))/swap", method: "POST", body: body)
        case .delete(let token, let body):
            return try await deleteJovenesMeeting(token: token, body: body)
        }
    }

    /// One «Nuevo libro» chunk. A lost answer is `.unknown`: the phone repeats THAT chunk with the same tokens.
    func jovenesBookChunk(_ body: BookChunkBody) async throws -> BookAnswer {
        guard let data = try? JSONEncoder().encode(body) else { return .refused(PlannerCopy.notSaved) }
        let (answer, status): (Data, Int)
        do {
            (answer, status) = try await send("\(Self.classesRoot)/book", method: "POST", body: data, timeout: 60)
        } catch APIError.session(.network) {
            return .unknown
        }
        return BookAnswer.from(status: status, data: answer)
    }
}
