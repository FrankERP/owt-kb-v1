import Foundation

// «Tu perfil» (N-PF1, docs/superpowers/specs/2026-12-10-native-profile-design.md): the shapes of the
// doors under `/api/app/v1/me/*`, pinned by `native/contract/profile-bodies.json` (D10).

/// `themePref`: one value per person, shared with the web (D7). Unknown values read as `.system`.
enum ThemePref: String, CaseIterable, Sendable, Equatable {
    case system, dark, light

    init(raw: String?) { self = raw.flatMap(ThemePref.init(rawValue:)) ?? .system }

    /// The web's labels (`ThemeControl.tsx`), in its order.
    var label: String {
        switch self {
        case .system: "Dispositivo"
        case .dark: "Oscuro"
        case .light: "Claro"
        }
    }
}

/// The member's private calendar addresses (ADR-0057). Held in memory only, never written to disk.
struct FeedUrls: Decodable, Equatable, Sendable {
    let all: String
    let mine: String
    let webcalAll: String
    let webcalMine: String
    let googleAll: String
    let googleMine: String
}

/// `calendar` in `/settings`, and the answer of «Generar un enlace nuevo».
enum CalendarFeed: Decodable, Equatable, Sendable {
    /// `intro`: what this person's calendar carries, worded by the server. `nil` from a server that does not say it.
    case ready(urls: FeedUrls, preview: Bool, intro: String?)
    case unavailable(message: String)

    private enum Keys: String, CodingKey { case kind, urls, preview, intro, message }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "ready":
            self = .ready(
                urls: try c.decode(FeedUrls.self, forKey: .urls),
                preview: (try? c.decode(Bool.self, forKey: .preview)) ?? false,
                intro: try? c.decode(String.self, forKey: .intro)
            )
        default:
            self = .unavailable(message: (try? c.decode(String.self, forKey: .message)) ?? ProfileCopy.calendarUnavailable)
        }
    }
}

/// One live app session of the person («Dispositivos conectados», D8).
struct ConnectedDevice: Decodable, Equatable, Sendable, Identifiable {
    let id: String
    let platform: String?
    let createdAt: String?
    let lastUsedAt: String?
    let current: Bool
}

/// `GET /api/app/v1/me/settings`.
struct ProfileSettings: Decodable, Equatable, Sendable {
    var name: String?
    var alias: String?
    var email: String?
    var photoUrl: String?
    var hasPassword: Bool
    var themePref: ThemePref
    var emailPrefs: [String: Bool]
    /// The four Alabanza push switches (N-N1 D9), as `optedIn` reads them. A key the server did not send reads as on
    /// (`pushPref`), so an older server's answer still decodes.
    var pushPrefs: [String: Bool]
    var calendar: CalendarFeed?
    /// `nil`: the list could not be read («no se pudo cargar»), never «no devices».
    var devices: [ConnectedDevice]?
    var recentSignIn: Bool
    var recentUntil: String?

    private enum Keys: String, CodingKey {
        case name, alias, email, photoUrl, hasPassword, themePref, emailPrefs, pushPrefs, calendar, devices, recentSignIn, recentUntil
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        alias = try c.decodeIfPresent(String.self, forKey: .alias)
        email = try c.decodeIfPresent(String.self, forKey: .email)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        hasPassword = (try c.decodeIfPresent(Bool.self, forKey: .hasPassword)) ?? false
        themePref = ThemePref(raw: try c.decodeIfPresent(String.self, forKey: .themePref))
        emailPrefs = (try c.decodeIfPresent([String: Bool].self, forKey: .emailPrefs)) ?? [:]
        // Defensive: a missing or unreadable object leaves every switch on, never a failed profile.
        pushPrefs = (try? c.decodeIfPresent([String: Bool].self, forKey: .pushPrefs)) ?? [:]
        calendar = try? c.decodeIfPresent(CalendarFeed.self, forKey: .calendar)
        devices = try? c.decodeIfPresent([ConnectedDevice].self, forKey: .devices)
        recentSignIn = (try c.decodeIfPresent(Bool.self, forKey: .recentSignIn)) ?? false
        recentUntil = try c.decodeIfPresent(String.self, forKey: .recentUntil)
    }

    /// Until when the server counts the last sign-in as recent (D3), read from `recentUntil`.
    var recentUntilDate: Date? { recentSignIn ? recentUntil.flatMap(ProfileDates.parse) : nil }

    /// The id of the grant this phone is using, so a failed revoke of it after a re-entry can be
    /// retried through the devices door (A3).
    var currentDeviceId: String? { devices?.first(where: \.current)?.id }
}

/// One email switch the web shows (`EmailPrefToggles`; A12: mirrored, guarded by the golden).
struct EmailPrefRow: Equatable, Sendable, Identifiable {
    let field: String
    let label: String
    let hint: String
    let adminOnly: Bool
    var id: String { field }

    static let all: [EmailPrefRow] = [
        EmailPrefRow(
            field: "emailAssigned",
            label: "Nuevas asignaciones",
            hint: "Cuando te asignan a un servicio o a una reunión de Jóvenes, el recordatorio un día antes de servir y los recordatorios de las reuniones.",
            adminOnly: false
        ),
        EmailPrefRow(field: "emailRemoved", label: "Avisos de baja", hint: "Cuando ya no participas en un servicio.", adminOnly: false),
        EmailPrefRow(field: "emailRoleChanged", label: "Cambios de rol", hint: "Cuando cambia tu rol dentro de un servicio.", adminOnly: false),
        EmailPrefRow(field: "emailSetlist", label: "Setlist", hint: "Cuando el setlist queda listo o cambia.", adminOnly: false),
        EmailPrefRow(field: "emailProposals", label: "Propuestas", hint: "Mensajes de la propuesta y propuestas nuevas.", adminOnly: true),
    ]

    /// The web's `visibleEmailPrefRows`: «Propuestas» only for admins and super-admins.
    static func visible(role: String) -> [EmailPrefRow] {
        let admin = role == "admin" || role == "super-admin"
        return all.filter { admin || !$0.adminOnly }
    }
}

/// One push switch (N-N1 D9): the four categories `sendPush` filters by, in the spec's order. The hints say what each
/// category really carries (docs/NOTIFICATIONS.md's push table): a Lead gets «Mensaje del pastor» under `proposals`,
/// not `assignments`, and the admins' team and availability pushes are `proposals` too.
struct PushPrefRow: Equatable, Sendable, Identifiable {
    let field: String
    let label: String
    let hint: String
    var id: String { field }

    static let assignments = PushPrefRow(
        field: "assignments",
        label: "Asignaciones y mensajes",
        hint: "Cuando te asignan, se publica tu servicio o cambia tu participación. También el mensaje para el equipo y el del pastor si no diriges."
    )
    static let setlist = PushPrefRow(field: "setlist", label: "Setlist", hint: "Cuando el setlist queda listo o cambia.")
    static let proposals = PushPrefRow(
        field: "proposals",
        label: "Propuestas y conversaciones",
        hint: "Mensajes de tu propuesta o de tu servicio, cuando la revisan, y el mensaje del pastor si diriges."
    )
    /// The same switch for an admin, who also gets new proposals, team changes and availability conflicts.
    static let proposalsAdmin = PushPrefRow(
        field: "proposals",
        label: "Propuestas y conversaciones",
        hint: "Propuestas y mensajes nuevos, revisiones, cambios en el equipo, conflictos de disponibilidad y el mensaje del pastor si diriges."
    )
    static let reminders = PushPrefRow(
        field: "reminders",
        label: "Recordatorios",
        hint: "Un día antes de servir y, si diriges, cuando tu setlist sigue pendiente."
    )

    /// All four for everyone asked for push (each reaches non-admins too); only the proposals hint changes for an
    /// admin or super-admin.
    static func visible(role: String) -> [PushPrefRow] {
        let admin = role == "admin" || role == "super-admin"
        return [assignments, setlist, admin ? proposalsAdmin : proposals, reminders]
    }

    // N-N2: Jóvenes' five switches (unset = on, as the server reads them).
    static let jovenesAssigned = PushPrefRow(field: "jovenesAssigned", label: "Te toca en Jóvenes", hint: "Cuando te asignan una parte o un lugar en una reunión.")
    static let jovenesDates = PushPrefRow(field: "jovenesDates", label: "Cambios de fecha", hint: "Cuando una reunión en la que tienes algo cambia de día.")
    static let jovenesClasses = PushPrefRow(field: "jovenesClasses", label: "Clases de tu grupo", hint: "Cuando te dan, te quitan o te mueven una clase.")
    static let jovenesReminders = PushPrefRow(
        field: "jovenesReminders",
        label: "Recordatorios de Jóvenes",
        hint: "Dos semanas y una antes de una reunión si te falta llenar algo, y antes de tu clase."
    )
    static let jovenesMusic = PushPrefRow(field: "jovenesMusic", label: "Piden música", hint: "Cuando una parte pide que alguien de alabanza toque.")

    static let kidsAssigned = PushPrefRow(field: "kidsAssigned", label: "Te toca en Kids", hint: "Cuando publican tu domingo o cambia tu lugar.")

    /// The rows a person sees, grouped by ministry: Alabanza's four for Alabanza's people and super-admins,
    /// Jóvenes' for Jóvenes' members (the music request only reaches super-admins, so only they see it), Kids' for Kids'.
    static func sections(role: String, ministries: [String]) -> [(title: String?, rows: [PushPrefRow])] {
        let superAdmin = role == "super-admin"
        var out: [(title: String?, rows: [PushPrefRow])] = []
        let worship = ministries.contains("worship") || superAdmin
        let jovenes = ministries.contains("jovenes")
        if worship { out.append((jovenes || superAdmin ? "Alabanza" : nil, visible(role: role))) }
        if jovenes || superAdmin {
            var rows = jovenes ? [jovenesAssigned, jovenesDates, jovenesClasses, jovenesReminders] : []
            if superAdmin { rows.append(jovenesMusic) }
            if !rows.isEmpty { out.append((worship ? "Jóvenes" : nil, rows)) }
        }
        if ministries.contains("kids") {
            out.append((out.isEmpty ? nil : "Oasis Kids", [kidsAssigned]))
        }
        return out
    }
}

// MARK: Answers

struct ProfileAnswer: Decodable, Equatable, Sendable {
    let alias: String?
    let email: String?
}

struct PhotoAnswer: Decodable, Equatable, Sendable {
    let photoUrl: String
}

struct ThemeAnswer: Decodable, Equatable, Sendable {
    let themePref: String
}

/// An answer whose body says nothing the phone needs.
struct Done: Equatable, Sendable {}

/// One write of the profile's doors. Never retried by itself: each is idempotent for the person
/// (the same alias, the same switch, the same theme) except the password and the photo, which the
/// person repeats by hand.
enum ProfileWrite<Answer: Equatable & Sendable>: Equatable, Sendable {
    case saved(Answer)
    /// 403 `reauth_required` (D3): nothing was written; «Volver a entrar».
    case reauthRequired
    /// A refusal with the server's own line («La contraseña actual es incorrecta.», 429…).
    case refused(String)
    /// No answer, a server error, or an answer this build cannot read.
    case failed

    private struct ErrorBody: Decodable {
        let error: String?
        let code: String?
    }

    static func from(status: Int, data: Data, decode: (Data) -> Answer?) -> ProfileWrite {
        if (200..<300).contains(status) {
            guard let answer = decode(data) else { return .failed }
            return .saved(answer)
        }
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        if status == 403, body?.code == "reauth_required" { return .reauthRequired }
        if let line = body?.error?.trimmingCharacters(in: .whitespacesAndNewlines), !line.isEmpty, status < 500 || status == 503 {
            return .refused(line)
        }
        return .failed
    }
}

// MARK: Dates

enum ProfileDates {
    static func parse(_ iso: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: iso) { return date }
        return ISO8601DateFormatter().date(from: iso)
    }

    /// «10 de diciembre de 2026», in CDMX, as the web's «Apps conectadas».
    static func day(_ iso: String?) -> String? {
        guard let iso, let date = parse(iso) else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "d 'de' MMMM 'de' y"
        return f.string(from: date)
    }
}

// MARK: Calls

extension APIClient {
    private static let profileRoot = "/api/app/v1/me"

    /// Everything «Tu perfil» shows, from one read (no-store on the server, A9).
    func profileSettings() async throws -> ProfileSettings { try await get(Self.profileRoot + "/settings") }

    /// Alias and/or email. An email that differs needs a recent sign-in (D3).
    func saveProfile(alias: String?, email: String?) async throws -> ProfileWrite<ProfileAnswer> {
        var body: [String: String] = [:]
        if let alias { body["alias"] = alias }
        if let email { body["email"] = email }
        return try await profileWrite("/profile", body: try? JSONEncoder().encode(body)) {
            try? JSONDecoder().decode(ProfileAnswer.self, from: $0)
        }
    }

    /// Sets the first password (`current` nil) or changes it. Always needs a recent sign-in (D3).
    func changePassword(current: String?, next: String) async throws -> ProfileWrite<Done> {
        var body: [String: String] = ["next": next]
        if let current { body["current"] = current }
        return try await profileWrite("/password", body: try? JSONEncoder().encode(body)) { _ in Done() }
    }

    /// A square JPEG made on the phone (D5), as the web's multipart field `photo`.
    func uploadPhoto(jpeg: Data) async throws -> ProfileWrite<PhotoAnswer> {
        let boundary = "Backstage-\(UUID().uuidString)"
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"photo\"; filename=\"foto.jpg\"\r\n".utf8))
        body.append(Data("Content-Type: image/jpeg\r\n\r\n".utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return try await profileWrite("/photo", body: body, contentType: "multipart/form-data; boundary=\(boundary)", timeout: 60) {
            try? JSONDecoder().decode(PhotoAnswer.self, from: $0)
        }
    }

    /// One or more email switches; the answer is all five as stored.
    func saveEmailPrefs(_ changes: [String: Bool]) async throws -> ProfileWrite<[String: Bool]> {
        try await profileWrite("/email-prefs", body: try? JSONEncoder().encode(changes)) {
            try? JSONDecoder().decode([String: Bool].self, from: $0)
        }
    }

    /// One push switch (N-N1 D9): only the changed key; the answer is all four as `optedIn` reads them.
    func savePushPrefs(_ changes: [String: Bool]) async throws -> ProfileWrite<[String: Bool]> {
        try await profileWrite("/push-prefs", body: try? JSONEncoder().encode(changes)) {
            try? JSONDecoder().decode([String: Bool].self, from: $0)
        }
    }

    func saveTheme(_ theme: ThemePref) async throws -> ProfileWrite<ThemePref> {
        try await profileWrite("/theme", body: try? JSONEncoder().encode(["theme": theme.rawValue])) { data in
            (try? JSONDecoder().decode(ThemeAnswer.self, from: data)).map { ThemePref(raw: $0.themePref) }
        }
    }

    /// «Generar un enlace nuevo»: every calendar subscribed with the old link stops updating.
    func rotateCalendarFeed() async throws -> ProfileWrite<CalendarFeed> {
        try await profileWrite("/calendar-feed", body: Data("{}".utf8)) {
            try? JSONDecoder().decode(CalendarFeed.self, from: $0)
        }
    }

    /// «Descargar mis servicios (.ics)»: the subscription's own events (D6). `nil` on any failure.
    func calendarICS() async throws -> Data? {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.profileRoot + "/calendar.ics", method: "GET", body: nil)
        } catch APIError.session(.network) {
            return nil
        }
        guard (200..<300).contains(status), String(decoding: data.prefix(15), as: UTF8.self).hasPrefix("BEGIN:VCALENDAR") else { return nil }
        return data
    }

    /// «Cerrar sesión ahí» on another device (D8). This phone's own grant answers 400 `use_sign_out`.
    func revokeDevice(id: String) async throws -> ProfileWrite<Done> {
        try await profileWrite("/app-sessions/\(Self.segment(id))/revoke", body: Data("{}".utf8)) { _ in Done() }
    }

    /// `GET /me` with a token that is NOT the session's (D3 step 3): the re-entry's candidate. No
    /// refresh, no sign-out: any failure is the caller's «no se completó».
    func me(bearer: String) async throws -> Me {
        var request = URLRequest(url: config.url(Self.profileRoot))
        request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await transport.send(request)
        guard response.statusCode == 200 else { throw APIError.session(.server(status: response.statusCode)) }
        do { return try JSONDecoder().decode(Me.self, from: data) } catch { throw APIError.decoding }
    }

    /// `send` repeats a request only after a `401`, which the door's guard answers before any writer
    /// runs, so the repeat never writes twice. A lost answer is `.failed`.
    private func profileWrite<Answer: Equatable & Sendable>(
        _ path: String,
        body: Data?,
        contentType: String? = nil,
        timeout: TimeInterval? = nil,
        decode: (Data) -> Answer?
    ) async throws -> ProfileWrite<Answer> {
        guard let body else { return .failed }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.profileRoot + path, method: "POST", body: body, timeout: timeout, contentType: contentType)
        } catch APIError.session(.network) {
            return .failed
        }
        return ProfileWrite.from(status: status, data: data, decode: decode)
    }
}
