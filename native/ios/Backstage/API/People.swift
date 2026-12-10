import Foundation

// «Personas» on the iPhone (ADR-0091 N-PE1; spec `docs/superpowers/specs/2026-12-10-native-people-design.md`):
// the web's `/super-admin` people list for the super-admin. The doors live under `/api/app/v1/admin/people`;
// people cross as opaque tokens (never a member id), and the form sends ONLY the fields the person changed
// (D5, D6: no client revision, because `_rev` moves on every visit). Everything the screens decide (the scope,
// the search, the filters, the letters, the diff, the client checks, the words) lives here so the tests pin
// it. The list carries other people's emails, so it is held in memory only, never written to disk (A8).

// MARK: The wire

/// A leveled ministry's level for one person (Jóvenes: level, groups, the groups a leader leads).
struct PersonLevel: Codable, Equatable, Hashable, Sendable {
    var ministry: String
    var level: String
    var groups: [String]
    var leaderOf: [String]
}

struct TeamPerson: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    let name: String
    let alias: String?
    let email: String
    let role: String
    let memberType: [String]
    let instruments: [String]
    let singsAndPlays: Bool
    let hasPassword: Bool
    let photoUrl: String?
    let disabled: Bool
    let ministries: [String]
    let managesMinistries: [String]
    let ministryRoles: [PersonLevel]
    let emailPrefs: [String: Bool]
    /// The caller themself: no delete, no access switch, no app-session close (D11, D12).
    let isSelf: Bool
    var id: String { token }

    private enum CodingKeys: String, CodingKey {
        case token, name, alias, email, role, memberType, instruments, singsAndPlays, hasPassword, photoUrl, disabled
        case ministries, managesMinistries, ministryRoles, emailPrefs
        case isSelf = "self"
    }

    /// The name the list shows: the alias when there is one (the web's `displayName`).
    var shownName: String {
        let trimmed = alias?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? name : trimmed
    }
}

struct PeopleChoice: Decodable, Equatable, Hashable, Sendable {
    let value: String
    let label: String
}

struct PeopleLeveled: Decodable, Equatable, Sendable {
    let value: String
    let label: String
    let groups: [PeopleChoice]
}

struct PeoplePrefRow: Decodable, Equatable, Sendable, Identifiable {
    let field: String
    let label: String
    let hint: String
    let adminOnly: Bool
    var id: String { field }
}

/// The form's lists, from the server (D3), so the phone hard-codes none.
struct PeopleOptions: Decodable, Equatable, Sendable {
    let roles: [PeopleChoice]
    let roleWords: [String: String]
    let types: [PeopleChoice]
    let instruments: [String]
    let ministries: [PeopleChoice]
    let manageable: [PeopleChoice]
    let leveled: [PeopleLeveled]
    let levels: [PeopleChoice]
    let emailPrefs: [PeoplePrefRow]

    func typeWord(_ value: String) -> String { types.first { $0.value == value }?.label ?? value }
    func ministryWord(_ value: String) -> String { ministries.first { $0.value == value }?.label ?? value }
    func levelWord(_ value: String) -> String { levels.first { $0.value == value }?.label ?? value }
    func roleWord(_ value: String) -> String { roleWords[value] ?? value }
    func leveled(_ ministry: String) -> PeopleLeveled? { leveled.first { $0.value == ministry } }

    func groupWord(_ ministry: String, _ group: String) -> String {
        leveled(ministry)?.groups.first { $0.value == group }?.label ?? group
    }

    /// The email switches a person of `role` sees (the web's `visibleEmailPrefRows`).
    func prefRows(role: String) -> [PeoplePrefRow] {
        let admin = role == "admin" || role == "super-admin"
        return emailPrefs.filter { admin || !$0.adminOnly }
    }
}

struct PeopleRead: Decodable, Equatable, Sendable {
    let people: [TeamPerson]
    let options: PeopleOptions
}

enum PeopleLoad: Equatable, Sendable {
    case loaded(PeopleRead)
    case forbidden
    /// 503, offline, or an answer the app cannot read (D14): its own state, never an empty list.
    case failed

    static func from(status: Int, data: Data) -> PeopleLoad {
        switch status {
        case 200:
            guard let read = try? JSONDecoder().decode(PeopleRead.self, from: data) else { return .failed }
            return .loaded(read)
        case 403: return .forbidden
        default: return .failed
        }
    }
}

// MARK: Write outcomes

struct PersonAnswer: Decodable, Equatable, Sendable {
    /// Nil when the re-read after the write found nobody: the list is read again.
    let person: TeamPerson?
}

struct PersonEditAnswer: Decodable, Equatable, Sendable {
    let person: TeamPerson?
    let ruleLines: [String]
    let ruleNotes: [String]
}

/// The person's new photo (144 px); nil only if the stored asset had no URL — the list is read again.
struct PersonPhotoAnswer: Decodable, Equatable, Sendable {
    let photoUrl: String?
}

struct RevokeAnswer: Decodable, Equatable, Sendable {
    let revoked: Int
}

struct PeopleRefusal: Equatable, Sendable {
    let text: String
    let code: String?
    /// The delete refused because the person is referenced: offer «Deshabilitar acceso» (D12).
    var offerRetire = false
    /// The person was deleted but the rules' cleanup failed: offer «Reintentar» (D12).
    var deleted = false
}

/// One write of a people door. Never repeated by itself (D4, D14).
enum PeopleWrite<Answer: Equatable & Sendable>: Equatable, Sendable {
    case saved(Answer)
    /// 403 `reauth_required` (D7): nothing was written; «Volver a entrar», what was typed kept.
    case reauthRequired
    /// 404 `gone`: the person no longer exists; the list is read again.
    case gone
    /// The writer's or the door's own refusal, in Spanish.
    case refused(PeopleRefusal)
    /// The answer was lost or the writer threw: it may have landed. Never repeated; the list is read again.
    case unknown
    /// Nothing was written (a read failed first, 503).
    case failed

    private struct ErrorBody: Decodable {
        let error: String?
        let code: String?
        let offerRetire: Bool?
        let deleted: Bool?
    }

    static func from(status: Int, data: Data, decode: (Data) -> Answer?) -> PeopleWrite {
        if (200..<300).contains(status) {
            guard let answer = decode(data) else { return .unknown }
            return .saved(answer)
        }
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        if status == 403, body?.code == "reauth_required" { return .reauthRequired }
        if status == 403 { return .refused(PeopleRefusal(text: PeopleCopy.forbidden, code: "forbidden")) }
        // Only the door's own «gone» means the person no longer exists; any other 404 (a writer's
        // «Miembro no encontrado.», or a deployment without these routes) is said as it is, never «done».
        if status == 404, body?.code == "gone" { return .gone }
        if status == 503 { return .failed }
        if status >= 500 { return .unknown }
        let line = body?.error?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return .refused(PeopleRefusal(
            text: line.isEmpty ? PeopleCopy.notSaved : line,
            code: body?.code,
            offerRetire: body?.offerRetire == true,
            deleted: body?.deleted == true
        ))
    }
}

// MARK: The list's rules (D13)

/// Which ministry's people the list shows. Alabanza first (the web's default view), then Todos.
enum PeopleScope: Hashable, Sendable {
    case ministry(String)
    case all
}

enum PeopleOrder: String, CaseIterable, Hashable, Sendable {
    case asc, desc
}

/// The «Filtros» sheet: Tipo, Rol, Orden (the web's). Empty = no filter.
struct PeopleFilters: Equatable, Sendable {
    var type: String?
    var role: String?
    var sort: PeopleOrder = .asc

    var count: Int { (type == nil ? 0 : 1) + (role == nil ? 0 : 1) + (sort == .desc ? 1 : 0) }
    var isEmpty: Bool { count == 0 }
}

enum PeopleList {
    static let worship = "worship"

    /// Case and accents folded, so «Ñ» and «N», «José» and «jose» meet.
    static func fold(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_MX")).lowercased()
    }

    /// The scope bar: Alabanza, Todos, then the other ministries in the server's order, each with its count.
    static func scopes(_ people: [TeamPerson], options: PeopleOptions) -> [(scope: PeopleScope, label: String, count: Int)] {
        var out: [(PeopleScope, String, Int)] = []
        let worshipWord = options.ministryWord(worship)
        out.append((.ministry(worship), worshipWord, people.filter { $0.ministries.contains(worship) }.count))
        out.append((.all, "Todos", people.count))
        for ministry in options.ministries where ministry.value != worship {
            out.append((.ministry(ministry.value), ministry.label, people.filter { $0.ministries.contains(ministry.value) }.count))
        }
        return out.map { (scope: $0.0, label: $0.1, count: $0.2) }
    }

    /// Scope, then Tipo and Rol, then the search (a contains over alias, name and email, folded — not
    /// fuzzy: predictable on a phone), sorted by the shown name.
    static func shown(_ people: [TeamPerson], scope: PeopleScope, filters: PeopleFilters, query: String) -> [TeamPerson] {
        var list = people
        if case .ministry(let id) = scope { list = list.filter { $0.ministries.contains(id) } }
        if let type = filters.type { list = list.filter { $0.memberType.contains(type) } }
        if let role = filters.role { list = list.filter { $0.role == role } }
        let q = fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        if !q.isEmpty {
            list = list.filter { person in
                [person.alias ?? "", person.name, person.email].contains { fold($0).contains(q) }
            }
        }
        return list.sorted { a, b in
            let (x, y) = (fold(a.shownName), fold(b.shownName))
            if x == y { return a.token < b.token }
            return filters.sort == .asc ? x < y : x > y
        }
    }

    struct LetterGroup: Identifiable, Equatable {
        let letter: String
        let people: [TeamPerson]
        var id: String { letter }
    }

    /// Letter sections in the list's order («#» for a name that starts with anything else, at the end of an
    /// A→Z list and the start of a Z→A one, where the sort puts it).
    static func byLetter(_ sorted: [TeamPerson]) -> [LetterGroup] {
        var groups: [LetterGroup] = []
        for person in sorted {
            let first = fold(person.shownName).trimmingCharacters(in: .whitespaces).first.map { String($0).uppercased() } ?? ""
            let letter = first.count == 1 && first >= "A" && first <= "Z" ? first : "#"
            if let last = groups.last, last.letter == letter {
                groups[groups.count - 1] = LetterGroup(letter: letter, people: last.people + [person])
            } else if let index = groups.firstIndex(where: { $0.letter == letter }) {
                groups[index] = LetterGroup(letter: letter, people: groups[index].people + [person])
            } else {
                groups.append(LetterGroup(letter: letter, people: [person]))
            }
        }
        return groups
    }

    /// The row's second line: Tipos (the web's words) and instruments, «Voz · Líder Dom · Guitarra».
    static func facts(_ person: TeamPerson, options: PeopleOptions) -> String {
        (person.memberType.map(options.typeWord) + person.instruments).joined(separator: " · ")
    }

    /// The row's word on the right: «Sin acceso», else the role unless «Miembro».
    static func status(_ person: TeamPerson, options: PeopleOptions) -> String? {
        if person.disabled { return PeopleCopy.noAccess }
        return person.role == "member" ? nil : options.roleWord(person.role)
    }
}

// MARK: The form (D4, D5, D13)

/// One encodable value of a people body: the writer's keys, one shape each.
enum PeopleValue: Encodable, Equatable, Sendable {
    case string(String)
    case bool(Bool)
    case strings([String])
    case levels([PersonLevel])
    case prefs([String: Bool])

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let v): try container.encode(v)
        case .bool(let v): try container.encode(v)
        case .strings(let v): try container.encode(v)
        case .levels(let v): try container.encode(v)
        case .prefs(let v): try container.encode(v)
        }
    }
}

typealias PeopleBody = [String: PeopleValue]

/// The keys whose change needs a recent sign-in (D7), the server's `ACCESS_KEYS`.
enum PeopleAccessKeys {
    static let all: Set<String> = ["email", "role", "ministries", "ministryRoles", "managesMinistries"]
    static func carried(by body: PeopleBody) -> Bool { body.keys.contains { all.contains($0) } }
}

/// What the form holds. Made from the person as read (an edit) or empty (a create); the body is the diff
/// against that original (an edit) or the whole form (a create).
struct PersonDraft: Equatable, Sendable {
    struct Level: Equatable, Sendable {
        var level = "member"
        var groups: [String] = []
        var leaderOf: [String] = []
    }

    var name = ""
    var alias = ""
    var email = ""
    var role = "member"
    var memberType: [String] = []
    /// Kept while «Instrumento» is unticked, so re-ticking restores it (the web's).
    var instruments: [String] = []
    var singsAndPlays = false
    var ministries: [String] = [PeopleList.worship]
    var managesMinistries: [String] = []
    /// Per leveled ministry, kept while it is unticked; only ticked ones are sent.
    var levels: [String: Level] = [:]
    var emailPrefs: [String: Bool] = [:]

    init() {}

    init(person: TeamPerson) {
        name = person.name
        alias = person.alias ?? ""
        email = person.email
        role = person.role
        memberType = person.memberType
        instruments = person.instruments
        singsAndPlays = person.singsAndPlays
        ministries = person.ministries
        managesMinistries = person.managesMinistries
        for entry in person.ministryRoles {
            levels[entry.ministry] = Level(level: entry.level, groups: entry.groups, leaderOf: entry.leaderOf)
        }
        emailPrefs = person.emailPrefs
    }

    // MARK: Edits (the web form's rules)

    static func toggled(_ list: [String], _ value: String) -> [String] {
        list.contains(value) ? list.filter { $0 != value } : list + [value]
    }

    func level(_ ministry: String) -> Level { levels[ministry] ?? Level() }

    /// Changing the level clears «Lidera» (an explicit choice, fail closed).
    mutating func setLevel(_ ministry: String, _ next: String) {
        var current = level(ministry)
        guard current.level != next else { return }
        current.level = next
        current.leaderOf = []
        levels[ministry] = current
    }

    /// Unticking a group drops it from «Lidera» too (`leaderOf` ⊆ `groups`).
    mutating func toggleGroup(_ ministry: String, _ group: String) {
        var current = level(ministry)
        if current.groups.contains(group) {
            current.groups.removeAll { $0 == group }
            current.leaderOf.removeAll { $0 == group }
        } else {
            current.groups.append(group)
        }
        levels[ministry] = current
    }

    mutating func toggleLed(_ ministry: String, _ group: String) {
        var current = level(ministry)
        guard current.groups.contains(group) else { return }
        current.leaderOf = Self.toggled(current.leaderOf, group)
        levels[ministry] = current
    }

    /// The `ministryRoles` sent beside `ministries`: one per TICKED leveled ministry, in the options' order.
    func ministryRoles(leveled: [String]) -> [PersonLevel] {
        leveled.filter { ministries.contains($0) }.map { id in
            let l = level(id)
            return PersonLevel(ministry: id, level: l.level, groups: l.groups, leaderOf: l.leaderOf)
        }
    }

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedAlias: String { alias.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    // MARK: The client checks (D13; the server judges everything again)

    /// The first problem, in the web's words, or nil, judged on what travels: the email only when it is
    /// sent (a create, or an edit that changes it), the levels only when `ministries` is sent.
    func problem(body: PeopleBody, leveled: [String]) -> String? {
        if trimmedName.count < 2 { return PeopleCopy.nameShort }
        if body["email"] != nil, !Self.looksLikeEmail(trimmedEmail) { return PeopleCopy.badEmail }
        let sendsMinistries = body["ministries"] != nil
        if sendsMinistries, ministries.isEmpty { return PeopleCopy.noMinistry }
        if sendsMinistries, ministryRoles(leveled: leveled).contains(where: { $0.level == "leader" && $0.leaderOf.isEmpty }) {
            return PeopleCopy.leaderWithoutGroup
        }
        return nil
    }

    static func looksLikeEmail(_ text: String) -> Bool {
        let parts = text.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty, !text.contains(" ") else { return false }
        let domain = parts[1].split(separator: ".", omittingEmptySubsequences: false)
        return domain.count >= 2 && domain.allSatisfy { !$0.isEmpty }
    }

    // MARK: The bodies

    /// «Agregar» (D4): the whole form; the switches are not on a create (the web's).
    func createBody(leveled: [String]) -> PeopleBody {
        var body: PeopleBody = [
            "member_name": .string(trimmedName),
            "email": .string(trimmedEmail),
            "role": .string(role),
            "memberType": .strings(memberType),
            "ministries": .strings(ministries),
            "ministryRoles": .levels(ministryRoles(leveled: leveled)),
            "managesMinistries": .strings(managesMinistries),
        ]
        if !trimmedAlias.isEmpty { body["alias"] = .string(trimmedAlias) }
        if !instruments.isEmpty { body["instruments"] = .strings(instruments) }
        if singsAndPlays { body["singsAndPlays"] = .bool(true) }
        return body
    }

    /// «Editar» (D5): only what differs from the person as read. Lists compare as sets (the stored order is
    /// not the form's); `ministries` and `ministryRoles` travel together; an untouched form sends nothing.
    func editBody(from original: TeamPerson, leveled: [String]) -> PeopleBody {
        var body: PeopleBody = [:]
        let base = PersonDraft(person: original)
        if trimmedName != original.name { body["member_name"] = .string(trimmedName) }
        if trimmedAlias != (original.alias ?? "") { body["alias"] = .string(trimmedAlias) }
        if trimmedEmail != original.email { body["email"] = .string(trimmedEmail) }
        if role != original.role { body["role"] = .string(role) }
        if Set(memberType) != Set(original.memberType) { body["memberType"] = .strings(memberType) }
        if Set(instruments) != Set(original.instruments) { body["instruments"] = .strings(instruments) }
        if singsAndPlays != original.singsAndPlays { body["singsAndPlays"] = .bool(singsAndPlays) }
        let rolesNow = Self.comparable(ministryRoles(leveled: leveled))
        let rolesBefore = Self.comparable(base.ministryRoles(leveled: leveled))
        if Set(ministries) != Set(original.ministries) || rolesNow != rolesBefore {
            body["ministries"] = .strings(ministries)
            body["ministryRoles"] = .levels(ministryRoles(leveled: leveled))
        }
        if Set(managesMinistries) != Set(original.managesMinistries) { body["managesMinistries"] = .strings(managesMinistries) }
        var prefs: [String: Bool] = [:]
        for (field, on) in emailPrefs where original.emailPrefs[field] != on { prefs[field] = on }
        if !prefs.isEmpty { body["emailPrefs"] = .prefs(prefs) }
        return body
    }

    /// A level list compared without its arrays' order.
    private static func comparable(_ roles: [PersonLevel]) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for role in roles {
            out[role.ministry] = [role.level, role.groups.sorted().joined(separator: ","), role.leaderOf.sorted().joined(separator: ",")]
        }
        return out
    }
}

// MARK: The words

enum PeopleCopy {
    static let title = "Personas"
    static let entrySubtitle = "Agrega y edita al equipo, su acceso y sus contraseñas."
    static let forbidden = "Personas es para el super admin."
    static let failed = "No se pudo cargar la lista."
    static let retry = "Intentar de nuevo"
    static let empty = "Sin resultados"
    static func emptyFor(_ query: String) -> String { "Sin resultados para «\(query)»" }
    static let searchPrompt = "Buscar por nombre, alias o email"
    static let noAccess = "Sin acceso"
    static let withPassword = "Con contraseña"
    static let ssoOnly = "Solo SSO"
    static let impersonation = "«Ver como este miembro» está en la web."
    static let notSaved = "No se pudo guardar. Intenta de nuevo."
    static let unknown = "No sabemos si se guardó. Revisa la lista."
    static let gone = "Esta persona ya no existe."
    static let reauth = "Por seguridad, vuelve a entrar para hacer este cambio."

    static let nameShort = "Escribe el nombre completo (al menos 2 letras)."
    static let badEmail = "Escribe un correo válido."
    static let noMinistry = "Elige al menos un ministerio."
    static let leaderWithoutGroup = "Un líder necesita liderar al menos un grupo."
    static let passwordShort = "Mínimo 8 caracteres."
    static let passwordMismatch = "Las contraseñas no coinciden."

    static let added = "Miembro agregado."
    static let deleted = "Miembro eliminado."
    static let passwordSet = "Contraseña establecida."
    static let photoChanged = "Foto actualizada."
    static let accessOff = "Acceso deshabilitado."
    static let accessOn = "Acceso restaurado."

    /// The web's «Miembro actualizado; N reglas cambiaron de nombre.» plus the writer's notes.
    static func updated(ruleLines: [String], notes: [String]) -> String {
        let n = ruleLines.count
        let head = n == 0 ? "Miembro actualizado." : "Miembro actualizado; \(n == 1 ? "1 regla cambió" : "\(n) reglas cambiaron") de nombre."
        return ([head] + notes).joined(separator: " ")
    }

    static func revoked(_ n: Int) -> String {
        switch n {
        case 0: return "No tenía sesiones abiertas."
        case 1: return "Se cerró 1 sesión."
        default: return "Se cerraron \(n) sesiones."
        }
    }

    static func people(_ n: Int) -> String { n == 1 ? "1 persona" : "\(n) personas" }

    static func disableQuestion(_ name: String) -> String { "¿Deshabilitar el acceso de \(name)?" }
    static let disableDetail = "No podrá iniciar sesión. No cambia su Tipo, sus asignaciones ni su historial."
    static func deleteQuestion(_ name: String) -> String { "¿Eliminar a \(name)?" }
    static let deleteDetail = "Esta acción no se puede deshacer."
    static func revokeQuestion(_ name: String) -> String { "¿Cerrar las sesiones de la app de \(name)?" }
    static let revokeDetail = "Tendrá que volver a entrar en su iPhone. La web no se cierra."
}

// MARK: The client

extension APIClient {
    private static let peopleRoot = "/api/app/v1/admin/people"

    private static func personPath(_ token: String, _ tail: String = "") -> String {
        "\(peopleRoot)/\(segment(token))\(tail)"
    }

    func people() async throws -> PeopleLoad {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.peopleRoot, method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return PeopleLoad.from(status: status, data: data)
    }

    func createPerson(_ body: PeopleBody) async throws -> PeopleWrite<PersonAnswer> {
        try await peopleWrite(Self.peopleRoot, method: "POST", body: try? Self.encoded(body)) {
            try? JSONDecoder().decode(PersonAnswer.self, from: $0)
        }
    }

    func editPerson(_ token: String, _ body: PeopleBody) async throws -> PeopleWrite<PersonEditAnswer> {
        try await peopleWrite(Self.personPath(token), method: "PATCH", body: try? Self.encoded(body)) {
            try? JSONDecoder().decode(PersonEditAnswer.self, from: $0)
        }
    }

    func deletePerson(_ token: String) async throws -> PeopleWrite<Done> {
        try await peopleWrite(Self.personPath(token), method: "DELETE", body: nil) { _ in Done() }
    }

    func setPersonAccess(_ token: String, disabled: Bool) async throws -> PeopleWrite<PersonAnswer> {
        try await peopleWrite(Self.personPath(token, "/access"), method: "PATCH", body: try? JSONEncoder().encode(["disabled": disabled])) {
            try? JSONDecoder().decode(PersonAnswer.self, from: $0)
        }
    }

    /// The password is never logged, echoed or kept (D8).
    func setPersonPassword(_ token: String, password: String) async throws -> PeopleWrite<Done> {
        try await peopleWrite(Self.personPath(token, "/password"), method: "POST", body: try? JSONEncoder().encode(["password": password])) { _ in Done() }
    }

    /// The square JPEG the profile's picker makes (N-PF1 D5), as the multipart field `photo`.
    func uploadPersonPhoto(_ token: String, jpeg: Data) async throws -> PeopleWrite<PersonPhotoAnswer> {
        let boundary = "Backstage-\(UUID().uuidString)"
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"photo\"; filename=\"foto.jpg\"\r\n".utf8))
        body.append(Data("Content-Type: image/jpeg\r\n\r\n".utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return try await peopleWrite(
            Self.personPath(token, "/photo"), method: "POST", body: body,
            contentType: "multipart/form-data; boundary=\(boundary)", timeout: 60
        ) { try? JSONDecoder().decode(PersonPhotoAnswer.self, from: $0) }
    }

    func revokePersonSessions(_ token: String) async throws -> PeopleWrite<RevokeAnswer> {
        try await peopleWrite(Self.personPath(token, "/app-sessions/revoke"), method: "POST", body: nil, requiresBody: false) {
            try? JSONDecoder().decode(RevokeAnswer.self, from: $0)
        }
    }

    static func encoded(_ body: PeopleBody) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(body)
    }

    /// `send` repeats a request only after a `401`, which the door's guard answers before any writer runs,
    /// so a repeat never writes twice. A lost answer may have landed: `.unknown`, never repeated.
    private func peopleWrite<Answer: Equatable & Sendable>(
        _ path: String,
        method: String,
        body: Data?,
        requiresBody: Bool? = nil,
        contentType: String? = nil,
        timeout: TimeInterval? = nil,
        decode: (Data) -> Answer?
    ) async throws -> PeopleWrite<Answer> {
        let needsBody = requiresBody ?? (method != "DELETE")
        if needsBody, body == nil { return .failed }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: method, body: body, timeout: timeout, contentType: contentType)
        } catch APIError.session(.network) {
            return .unknown
        }
        return PeopleWrite.from(status: status, data: data, decode: decode)
    }
}
