import Foundation

/// The signed-in person (`GET /api/app/v1/me`). `role` and `ministries` only decide which tabs
/// the app shows; the server still judges every call on the person's LIVE access.
struct Me: Decodable, Equatable, Sendable {
    let id: String
    let name: String?
    let alias: String?
    let photoUrl: String?
    let role: String
    let ministries: [String]
    /// The ministries this account manages (K D0): a Kids manager who is not a Kids member still gets the Kids tab.
    /// Defaults to none, so an older server's answer still decodes (that only hides the tab from such a manager).
    var managesMinistries: [String] = []

    var displayName: String {
        let candidates = [alias, name].compactMap { $0?.trimmingCharacters(in: .whitespaces) }
        return candidates.first { !$0.isEmpty } ?? "Bienvenido"
    }

    var roleLabel: String {
        switch role {
        case "super-admin": "Super admin"
        case "admin": "Administrador"
        case "content-editor": "Editor"
        default: "Miembro"
        }
    }

    /// An admin or super-admin: the web's rule for «Propuestas» (A-W1). Only hides the tab; the
    /// server decides every call on live access.
    var reviewsProposals: Bool { role == "admin" || role == "super-admin" }

    var ministryLabels: [String] {
        ministries.map { id in
            switch id {
            case "worship": "Alabanza"
            case "kids": "Oasis Kids"
            case "jovenes": "Jóvenes"
            default: id
            }
        }
    }
}

extension Me {
    private enum CodingKeys: String, CodingKey { case id, name, alias, photoUrl, role, ministries, managesMinistries }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            id: try c.decode(String.self, forKey: .id),
            name: try c.decodeIfPresent(String.self, forKey: .name),
            alias: try c.decodeIfPresent(String.self, forKey: .alias),
            photoUrl: try c.decodeIfPresent(String.self, forKey: .photoUrl),
            role: try c.decode(String.self, forKey: .role),
            ministries: try c.decode([String].self, forKey: .ministries),
            managesMinistries: try c.decodeIfPresent([String].self, forKey: .managesMinistries) ?? []
        )
    }
}

/// A save's request left and no answer came back: it may have landed (`myAvailabilitySave`).
struct MyAvailabilityAnswerLost: Error {}

enum APIError: Error, Equatable {
    case session(SessionError)
    /// `403`: the person lacks the level this endpoint needs.
    case forbidden
    /// `404`: nothing at that address (a song that left the catalogue).
    case notFound
    case decoding
    /// `426 upgrade_required` (Fable review 2026-12-23): this build is below the server's minimum. The words are the
    /// server's. Never a session end: the tokens and everything kept stay as they are.
    case upgradeRequired(String)
}

/// The server's refusal of a build too old to talk to it (Fable review 2026-12-23): any session-gated door answers
/// `426 {"error": "<words>", "code": "upgrade_required"}` when `X-App-Build` is below its minimum.
enum UpgradeRequired {
    static let status = 426
    static let fallbackMessage = "Hay una versión nueva de Backstage. Actualízala para seguir usándola."
    /// The app's App Store page (Apple ID 6838949445), opened by «Abrir App Store».
    static let appStoreURL = URL(string: "https://apps.apple.com/mx/app/id6838949445")!

    private struct Body: Decodable {
        let error: String?
        let code: String?
    }

    /// The words to show when the answer is the upgrade refusal; nil for any other answer, a 426 without the code
    /// included (a proxy's, say), so only the server's own refusal stops the app.
    static func message(status: Int, data: Data) -> String? {
        guard status == Self.status, let body = try? JSONDecoder().decode(Body.self, from: data),
              body.code == "upgrade_required" else { return nil }
        let words = body.error?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return words.isEmpty ? fallbackMessage : words
    }
}

/// Where a 426 is told to the app (Fable review 2026-12-23). Every read and write ends in `APIClient.send` or
/// `getKeepingBytes`, but not every caller passes its error up to the model (many fold it into `.failed`), so the
/// client tells the gate directly and the model shows «Actualiza Backstage» whichever screen asked.
final class UpgradeGate: @unchecked Sendable {
    private let lock = NSLock()
    private var handler: (@Sendable (String) -> Void)?

    func onRequired(_ handler: @escaping @Sendable (String) -> Void) {
        lock.lock()
        self.handler = handler
        lock.unlock()
    }

    func required(_ message: String) {
        lock.lock()
        let handler = self.handler
        lock.unlock()
        handler?(message)
    }
}

/// Calls `/api/app/v1/*` with the bearer token: one refresh on `401 invalid_token`, then sign-in.
struct APIClient: Sendable {
    let config: AppConfig
    let authority: SessionAuthority
    let transport: HTTPTransport
    /// Told of a 426 `upgrade_required` (Fable review 2026-12-23). Defaulted, so a test's client needs none.
    var upgradeGate: UpgradeGate? = nil

    func me() async throws -> Me { try await get("/api/app/v1/me") }

    /// The launch's two reads, with the bytes the server sent, so the phone can keep them for a launch with no
    /// signal (`LaunchCache`). Thirty seconds, not the system's sixty: both are plain GETs, so giving up early
    /// costs nothing, and with poor signal the saved copy is already on screen.
    func meForLaunch() async throws -> (Me, Data) { try await getKeepingBytes("/api/app/v1/me", timeout: Self.launchTimeout) }

    func servicesForLaunch() async throws -> (ServicesResponse, Data) {
        try await getKeepingBytes("/api/app/v1/services", timeout: Self.launchTimeout)
    }

    static let launchTimeout: TimeInterval = 30

    func services() async throws -> ServicesResponse { try await get("/api/app/v1/services") }

    /// The Calendario's window (N-C1): the three months from `month`, the same read and rules.
    func services(month: String) async throws -> ServicesResponse {
        try await get("/api/app/v1/services?month=\(Self.segment(month))")
    }

    func songs() async throws -> SongsResponse { try await get("/api/app/v1/songs") }

    /// One song and the bytes it came in, which the phone keeps for opening it with no signal (`SongCache`).
    func song(slug: String) async throws -> (SongResponse, Data) {
        // The slug is one path segment: anything that would not be one is escaped, never spliced.
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        let segment = slug.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        return try await getKeepingBytes("/api/app/v1/songs/\(segment)")
    }

    /// Where one rehearsal mix's audio lives. Asked for each time a mix is played: the address
    /// is handed out only to someone who is in Alabanza right now.
    func mixAudio(slug: String, key: String) async throws -> MixAudioResponse {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        let song = slug.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        let mix = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        return try await get("/api/app/v1/songs/\(song)/mixes/\(mix)")
    }

    /// «Ensayar el setlist»: a service's mixes in order and its YouTube lists (`404` = no longer published on that day).
    func rehearsal(serviceId: String, date: String) async throws -> Rehearsal {
        let answer: RehearsalResponse = try await get("/api/app/v1/services/\(Self.segment(serviceId))/rehearsal?date=\(Self.segment(date))")
        return answer.rehearsal
    }

    /// The setlist-proposal editor for a service the caller leads (`404` when they do not).
    func proposalEditor(roleId: String) async throws -> ProposalEditorResponse {
        try await get("/api/app/v1/proposals/\(Self.segment(roleId))")
    }

    /// «Tonos anteriores» for songs about to be added: `{ songId: [keys] }`.
    func previousKeys(songIds: [String]) async throws -> [String: [String]] {
        guard !songIds.isEmpty else { return [:] }
        var components = URLComponents()
        components.queryItems = [URLQueryItem(name: "ids", value: songIds.prefix(50).joined(separator: ","))]
        return try await get("/api/app/v1/songs/previous-keys?\(components.percentEncodedQuery ?? "")")
    }

    /// «Ver tonos» for a proposal's songs, for a lead of that service: `{ songId: history }`.
    func keyHistories(roleId: String, songIds: [String]) async throws -> [String: SongKeyHistory] {
        guard !songIds.isEmpty else { return [:] }
        var components = URLComponents()
        components.queryItems = [
            URLQueryItem(name: "role", value: roleId),
            URLQueryItem(name: "ids", value: songIds.prefix(50).joined(separator: ",")),
        ]
        return try await get("/api/app/v1/songs/key-history?\(components.percentEncodedQuery ?? "")")
    }

    /// Saves the shared proposal. Never retried by itself: a lost answer is `.failed`, and the
    /// lead's own retry is what the server judges (a 409 if the first one had landed). A session
    /// problem still throws, as on every other call; a 401 is answered before the writer runs, so
    /// the one resend after a refresh cannot write twice.
    func saveProposal(_ body: ProposalSaveBody) async throws -> ProposalSaveOutcome {
        let encoded: Data
        do { encoded = try JSONEncoder().encode(body) } catch { return .invalid }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/proposals", method: "POST", body: encoded)
        } catch APIError.session(.network) {
            return .failed
        }
        switch status {
        case 200..<300:
            guard let answer = try? JSONDecoder().decode(ProposalSaveResponse.self, from: data) else { return .failed }
            return .saved(answer)
        case 400: return .invalid
        case 403: return .forbidden
        case 409:
            let code = (try? JSONDecoder().decode(ErrorCode.self, from: data))?.error ?? ""
            return .conflict(code: code)
        default: return .failed
        }
    }

    /// One message into a saved proposal's thread (W1b). A lost answer is `.failed`: the message may
    /// have landed, and the composer keeps the text.
    func postProposalMessage(proposalId: String, body text: String) async throws -> ProposalMessageOutcome {
        let encoded: Data
        do { encoded = try JSONEncoder().encode(ProposalMessageBody(body: text)) } catch { return .invalid }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/proposal-messages/\(Self.segment(proposalId))", method: "POST", body: encoded)
        } catch APIError.session(.network) {
            return .failed
        }
        return ProposalMessageOutcome.from(status: status, data: data)
    }

    // MARK: Admin: proposals (A-W1)

    /// The proposals an admin reviews: the queue, plus every other one still ahead.
    func adminProposals() async throws -> AdminProposalsResponse { try await get("/api/app/v1/admin/proposals") }

    /// The approved proposals of one past month (`YYYY-MM`), for the «Aprobadas» history.
    func approvedHistory(month: String) async throws -> AdminProposalsResponse {
        try await get("/api/app/v1/admin/proposals?month=\(Self.segment(month))")
    }

    /// One decision. Never retried by itself: a lost answer is `.failed`, and the admin's own retry
    /// is what the server judges (an identical decision that had landed is a no-write replay).
    func decideProposal(proposalId: String, body: ProposalDecisionBody) async throws -> ProposalDecisionOutcome {
        let encoded: Data
        do { encoded = try JSONEncoder().encode(body) } catch { return .invalid }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/proposals/\(Self.segment(proposalId))", method: "PATCH", body: encoded)
        } catch APIError.session(.network) {
            return .failed
        }
        return ProposalDecisionOutcome.from(status: status, data: data)
    }

    /// One admin message into a proposal's thread. A lost answer is `.failed`: it may have landed.
    func postAdminProposalMessage(proposalId: String, body text: String) async throws -> ProposalMessageOutcome {
        let encoded: Data
        do { encoded = try JSONEncoder().encode(ProposalMessageBody(body: text)) } catch { return .invalid }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/proposal-messages/\(Self.segment(proposalId))", method: "POST", body: encoded)
        } catch APIError.session(.network) {
            return .failed
        }
        return ProposalMessageOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Mensajes del servicio» (A-W2)

    /// The upcoming services that are still drafts, for the Admin tab (amendment A11).
    func draftServices() async throws -> DraftServicesResponse { try await get("/api/app/v1/admin/draft-services") }

    /// «Roles del mes» (2026-12-26): one month's services with everyone who serves, unpublished ones included.
    func monthRoles(month: String) async throws -> MonthRolesResponse {
        try await get("/api/app/v1/admin/month-roles?month=\(Self.segment(month))")
    }

    /// One service's pastor's message, team note and conversation with its leads.
    func serviceMessages(roleId: String) async throws -> ServiceMessages {
        try await get(Self.serviceThreadPath(roleId))
    }

    /// One admin message into the service's thread. No idempotency on the server: a lost answer is
    /// `.failed`, and the conversation reads the thread before offering it again.
    func postServiceMessage(roleId: String, body text: String) async throws -> ServiceWriteOutcome<ServiceThreadAnswer> {
        try await serviceWrite(Self.serviceThreadPath(roleId) + "/messages", method: "POST", body: ProposalMessageBody(body: text))
    }

    /// Edits one of the caller's own messages. A resend sets the same text again and notifies nobody.
    func editServiceMessage(roleId: String, key: String, body text: String) async throws -> ServiceWriteOutcome<ServiceThreadAnswer> {
        try await serviceWrite(
            Self.serviceThreadPath(roleId) + "/messages/\(Self.segment(key))", method: "PATCH", body: ProposalMessageBody(body: text)
        )
    }

    /// Deletes one of the caller's own messages. A resend of one that landed answers `404`.
    func deleteServiceMessage(roleId: String, key: String) async throws -> ServiceWriteOutcome<ServiceThreadAnswer> {
        try await serviceWrite(Self.serviceThreadPath(roleId) + "/messages/\(Self.segment(key))", method: "DELETE", body: Optional<ProposalMessageBody>.none)
    }

    /// Sets (or, with `""`, clears) the pastor's message against the stamp the edit started from.
    func setPastorMessage(roleId: String, body: PastorMessageBody) async throws -> ServiceWriteOutcome<PastorAnswer> {
        try await serviceWrite(Self.serviceThreadPath(roleId) + "/pastor-message", method: "PUT", body: body)
    }

    /// Saves the team note against the setlist revision it was started on. Notifies nobody.
    func saveTeamNotes(roleId: String, body: TeamNotesBody) async throws -> ServiceWriteOutcome<TeamNotesAnswer> {
        try await serviceWrite(Self.serviceThreadPath(roleId) + "/team-notes", method: "PUT", body: body)
    }

    // MARK: Admin: «Publicar / despublicar» (A-W3)

    /// One service's header, team, verdict and revision, from one server snapshot (spec D2).
    func publication(roleId: String) async throws -> Publication {
        try await get(Self.publicationPath(roleId))
    }

    /// Publishes a draft against the revision its confirmation showed. Never retried by itself: a
    /// lost answer is `.unknown`, and only a read decides what happened (spec D5).
    func publish(roleId: String, body: PublishBody) async throws -> PublicationWriteOutcome {
        try await publicationWrite(Self.publicationPath(roleId) + "/publish", body: body)
    }

    /// Hides a published service. Notifies nobody; never retried by itself either.
    func unpublish(roleId: String, body: UnpublishBody) async throws -> PublicationWriteOutcome {
        try await publicationWrite(Self.publicationPath(roleId) + "/unpublish", body: body)
    }

    private static func publicationPath(_ roleId: String) -> String {
        "/api/app/v1/admin/publication/\(segment(roleId))"
    }

    /// `send` repeats a request only after a `401`, which the door's guard answers before any
    /// writer runs, so that repeat can never write twice (A7).
    private func publicationWrite<Body: Encodable>(_ path: String, body: Body) async throws -> PublicationWriteOutcome {
        // An encoding failure sends nothing: a refusal, never «maybe».
        guard let encoded = try? JSONEncoder().encode(body) else { return .refused("invalid_request") }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: "POST", body: encoded)
        } catch APIError.session(.network) {
            return .unknown
        }
        return PublicationWriteOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Editar equipo» (A-W4)

    /// One check of the edit list against the stored month. A lost answer is `.failed`: a check
    /// writes nothing, and the screen keeps the last board that landed (spec D8).
    func teamEditCheck(roleId: String, body: Data) async throws -> TeamCheckOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.teamEditPath(roleId) + "/check", method: "POST", body: body)
        } catch APIError.session(.network) {
            return .failed
        }
        return TeamCheckOutcome.from(status: status, data: data)
    }

    /// Saves the one change the check signed. Never retried by itself: a lost answer is `.unknown`,
    /// and only the SAME body again settles it (the editor answers «ya estaba» for what landed). The
    /// writer may take up to 45 s, so the wait is longer than a read's.
    func teamEditSave(roleId: String, body: Data) async throws -> TeamSaveOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.teamEditPath(roleId) + "/save", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return TeamSaveOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Editar mes» (A-M3)

    private static let monthDoors = "/api/app/v1/admin"

    /// One check of the month's steps (or one lookup). A lost answer is `.failed`: a check writes
    /// nothing. A full month's check reads the ledger too, so the wait is longer than a read's.
    func monthEditCheck(body: Data) async throws -> MonthCheckOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-edits/check", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .failed
        }
        return MonthCheckOutcome.from(status: status, data: data)
    }

    /// Saves every change one check signed. Never retried by itself: a lost answer is `.unknown`,
    /// and only the SAME body again settles it (spec D6).
    func monthEditSave(body: Data) async throws -> MonthSaveOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-edits/save", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown(statuses: [])
        }
        return MonthSaveOutcome.from(status: status, data: data)
    }

    /// «Nuevo servicio». A lost answer is `.unknown`: the same body again answers «ya estaba».
    func monthCreate(body: Data) async throws -> MonthCreateOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-services", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return MonthCreateOutcome.from(status: status, data: data)
    }

    /// «Intercambiar». A lost answer is `.unknown`, and is never resent: the month re-read settles it.
    func monthSwap(body: Data) async throws -> MonthSwapOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-swaps", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return MonthSwapOutcome.from(status: status, data: data)
    }

    /// «Limpiar mes»'s check: what would be deleted. Writes nothing.
    func monthDeletesCheck(body: Data) async throws -> MonthDeletesCheckOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-deletes/check", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .failed
        }
        return MonthDeletesCheckOutcome.from(status: status, data: data)
    }

    /// «Limpiar mes»'s delete, the check's list untouched. A lost answer: the same body again.
    func monthDelete(body: Data) async throws -> MonthDeleteOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/month-deletes/delete", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .repeatSame
        }
        return MonthDeleteOutcome.from(status: status, data: data)
    }

    /// «Equidad»: the month's ledger as the web panel shows it, members as tokens.
    func monthFairness(month: String) async throws -> MonthFairnessOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/fairness?month=\(Self.segment(month))", method: "GET", body: nil)
        } catch APIError.session(.network) {
            return .failed
        }
        switch status {
        case 200..<300:
            guard let fairness = try? JSONDecoder().decode(MonthFairness.self, from: data) else { return .failed }
            return .loaded(fairness)
        case 403: return .forbidden
        default: return .failed
        }
    }

    /// «Registrar elegibilidad». A lost answer is `.unknown`: the sheet reads the record again.
    func monthRegister(body: Data) async throws -> MonthRegisterOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/fairness/register", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return MonthRegisterOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Reglas del planeador» (A-M4)

    /// The rules as the server draws them. A lost answer or a `503` is `.failed`.
    func rulesRead() async throws -> RulesReadOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/rules", method: "GET", body: nil)
        } catch APIError.session(.network) {
            return .failed
        }
        switch status {
        case 200..<300:
            guard let read = RulesRead.decode(data) else { return .failed }
            return .loaded(read)
        case 403: return .forbidden
        default: return .failed
        }
    }

    /// One check of the derived ops. Writes nothing: a lost answer is `.failed`.
    func rulesCheck(body: Data) async throws -> RulesCheckOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/rules/check", method: "POST", body: body, timeout: 45)
        } catch APIError.session(.network) {
            return .failed
        }
        return RulesCheckOutcome.from(status: status, data: data)
    }

    /// The save of exactly the checked ops. Never retried by itself: a lost answer is `.unknown` (D6h).
    func rulesSave(body: Data) async throws -> RulesSaveOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/rules/save", method: "POST", body: body, timeout: 45)
        } catch APIError.session(.network) {
            return .unknown
        }
        return RulesSaveOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Disponibilidad» (A-M5)

    /// The one read of the screen. A lost answer is `.failed`. The judge can take ~30 s: 75 s covers the
    /// door's `maxDuration` of 60 s (spec D9).
    func availabilityRead() async throws -> AvailabilityReadOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/availability", method: "GET", body: nil, timeout: 75)
        } catch APIError.session(.network) {
            return .failed
        }
        return AvailabilityReadOutcome.from(status: status, data: data)
    }

    /// «Aplicar» (any of its three forms). Never retried by itself: a lost answer is `.unknown` (D8).
    func availabilityApply(body: Data) async throws -> AvailabilityWriteOutcome {
        try await availabilityWrite("/availability/apply", body: body)
    }

    /// «Mantener así» or «Deshacer». A lost answer is `.unknown` (D8).
    func availabilityKeep(body: Data) async throws -> AvailabilityWriteOutcome {
        try await availabilityWrite("/availability/keep", body: body)
    }

    /// «Revisar ahora». A lost answer reads as a failed review: the sweep re-judges and is safe to run again.
    func availabilitySweep() async throws -> AvailabilitySweepOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + "/availability/sweep", method: "POST", body: Data("{}".utf8), timeout: 75)
        } catch APIError.session(.network) {
            return .failed(AvailabilityCopy.sweepFailed)
        }
        return AvailabilitySweepOutcome.from(status: status, data: data)
    }

    private func availabilityWrite(_ path: String, body: Data) async throws -> AvailabilityWriteOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.monthDoors + path, method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return AvailabilityWriteOutcome.from(status: status, data: data)
    }

    // MARK: «Mi disponibilidad» (M-D1)

    /// The person's own days and the calendar's dots. A lost answer is `.failed` (a read changes nothing).
    func myAvailabilityRead() async throws -> MyAvailabilityReadOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/me/availability", method: "GET", body: nil, timeout: 30)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return .failed
        }
        return MyAvailabilityReadOutcome.from(status: status, data: data)
    }

    /// A save of changes (spec D4, D5). Only a request that may have reached the server is `.unknown`: a token
    /// call that failed, before the first send or after a 401, sent nothing (`.notSent`). A session that ended
    /// throws, so the app signs out as on every call. 75 s covers the door's `maxDuration` of 60 s.
    func myAvailabilitySave(body: Data) async throws -> MyAvailabilitySaveOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/me/availability", method: "POST", body: body, timeout: 75, lostAs: MyAvailabilityAnswerLost())
        } catch is MyAvailabilityAnswerLost {
            return .unknown
        } catch APIError.session(let cause) where cause == .signedOut || cause == .accountDisabled {
            throw APIError.session(cause)
        } catch {
            return .notSent
        }
        return MyAvailabilitySaveOutcome.from(status: status, data: data)
    }

    // MARK: Notificaciones (N-P1)

    private struct PushDeviceBody: Encodable { let token: String }

    /// `POST /api/app/v1/me/push-device`: true when the server kept the token (2xx). A session that
    /// ended throws, so the app signs out as on every call; anything else is false (retried later).
    func registerPushDevice(token: String) async throws -> Bool {
        let body = try JSONEncoder().encode(PushDeviceBody(token: token))
        let status: Int
        do {
            (_, status) = try await send("/api/app/v1/me/push-device", method: "POST", body: body, timeout: 30)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return false
        }
        return (200..<300).contains(status)
    }

    /// `DELETE /api/app/v1/me/push-device`, 5 s: the result is not read (N-P1 D7 step 1).
    func unregisterPushDevice(token: String) async throws {
        let body = try JSONEncoder().encode(PushDeviceBody(token: token))
        _ = try await send("/api/app/v1/me/push-device", method: "DELETE", body: body, timeout: 5)
    }

    /// `POST /api/app/v1/me/push-test` («Probar notificación»).
    func pushTest() async throws -> PushTestOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/me/push-test", method: "POST", body: nil, timeout: 30)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return .failed
        }
        return PushTestOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Editar la propuesta» (A-M2)

    /// One check of the edit list against the proposal as saved. A lost answer is `.failed`: a
    /// check stores nothing.
    func proposalEditCheck(body: Data) async throws -> TeamCheckOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/month-plans/edits/check", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .failed
        }
        return TeamCheckOutcome.from(status: status, data: data)
    }

    /// Saves the one change the check answered, as a new version of the proposal. Never retried by
    /// itself: a lost answer is `.unknown`, and the SAME body again finds what a lost attempt saved
    /// (the door derives the save's id from the body, D3).
    func proposalEditSave(body: Data) async throws -> MonthProposalSaveOutcome {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/month-plans/edits/save", method: "POST", body: body, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return MonthProposalSaveOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Generar mes» (A-M1)

    /// One solve. A lost answer is `.failed`: nothing the admin can reach was stored (spec D4). The
    /// solve's own budget ends at 52 s, so the wait is longer than a read's.
    func solveMonth(_ body: MonthPlanRequest) async throws -> MonthSolveOutcome {
        let encoded = try JSONEncoder().encode(body)
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/month-plans", method: "POST", body: encoded, timeout: 75)
        } catch APIError.session(.network) {
            return .failed
        }
        return MonthSolveOutcome.from(status: status, data: data)
    }

    /// One create call. Never retried here: a lost answer is `.unknown`, and the same proposal
    /// again settles it (receipts: nothing is created twice).
    func applyMonth(proposal: String, waivers: [MonthWaiver] = []) async throws -> MonthApplyOutcome {
        let encoded = try JSONEncoder().encode(MonthApplyBody(proposal: proposal, waivers: waivers))
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send("/api/app/v1/admin/month-plans/apply", method: "POST", body: encoded, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return MonthApplyOutcome.from(status: status, data: data)
    }

    // MARK: Admin: «Editar setlist» (A-W5)

    /// One service's live setlist as `/admin`'s editor reads it, under the web editor's own gate.
    func setlistEditor(roleId: String) async throws -> SetlistEditorRead {
        try await get(Self.setlistPath(roleId))
    }

    /// Saves the whole list against the observation it was read at. Never retried by itself: a
    /// lost answer is `.unknown`, and only a read settles it (spec D8). The wait is longer than the
    /// door's 60 s, so a lost answer usually means the server is done.
    func saveSetlist(roleId: String, body: SetlistSaveBody) async throws -> SetlistSaveOutcome {
        // An encoding failure sends nothing: a refusal, never «maybe».
        guard let encoded = try? JSONEncoder().encode(body) else {
            return .refused(status: 400, code: "invalid_request", position: nil)
        }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.setlistPath(roleId), method: "PUT", body: encoded, timeout: 75)
        } catch APIError.session(.network) {
            return .unknown
        }
        return SetlistSaveOutcome.from(status: status, data: data)
    }

    private static func setlistPath(_ roleId: String) -> String {
        "/api/app/v1/admin/setlists/\(segment(roleId))"
    }

    private static func teamEditPath(_ roleId: String) -> String {
        "/api/app/v1/admin/team-edits/\(segment(roleId))"
    }

    private static func serviceThreadPath(_ roleId: String) -> String {
        "/api/app/v1/admin/service-threads/\(segment(roleId))"
    }

    /// One write to a service-thread door. Never retried by itself: a lost answer is `.failed`, and
    /// what a retry may do is the sheet's rule per write (spec D5). A session problem still throws.
    private func serviceWrite<Body: Encodable, Answer: Decodable & Equatable & Sendable>(
        _ path: String, method: String, body: Body?
    ) async throws -> ServiceWriteOutcome<Answer> {
        var encoded: Data?
        if let body {
            do { encoded = try JSONEncoder().encode(body) } catch { return .invalid }
        }
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: method, body: encoded)
        } catch APIError.session(.network) {
            return .failed
        }
        return ServiceWriteOutcome<Answer>.from(status: status, data: data)
    }

    private struct ErrorCode: Decodable { let error: String }

    static func segment(_ value: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }

    /// One authenticated request, with the same refresh-once rule as `get`; any status other than
    /// a 401 comes back to the caller with its body. A 401 `account_disabled` or `account_deleted`, or a second
    /// 401, ends the session and throws. A 2xx clears the «delete sent» mark (AD1 D5) unless `keepsDeleteMark`
    /// (the delete's own POST, whose answer decides the mark itself).
    /// `lostAs`: what a transport failure throws (default `.session(.network)`), so a caller can tell a request
    /// that may have reached the server from one that never left (the token calls throw their own errors).
    /// `contentType`: the body's type when it is not JSON (the profile photo's multipart, N-PF1 D5).
    func send(
        _ path: String,
        method: String,
        body: Data?,
        timeout: TimeInterval? = nil,
        lostAs: Error? = nil,
        contentType: String? = nil,
        keepsDeleteMark: Bool = false
    ) async throws -> (Data, Int) {
        var token = try await sessionCall { try await authority.accessToken() }
        for attempt in 0..<2 {
            var request = URLRequest(url: config.url(path))
            request.httpMethod = method
            if let timeout { request.timeoutInterval = timeout }
            request.httpBody = body
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            if body != nil { request.setValue(contentType ?? "application/json", forHTTPHeaderField: "Content-Type") }
            let data: Data
            let response: HTTPURLResponse
            do {
                (data, response) = try await transport.send(request)
            } catch {
                throw lostAs ?? APIError.session(.network)
            }
            // Before any status a caller maps: a too-old build is not a refusal of this one call (Fable review
            // 2026-12-23). The server answers it before any writer runs, so nothing was written.
            if let words = UpgradeRequired.message(status: response.statusCode, data: data) {
                upgradeGate?.required(words)
                throw APIError.upgradeRequired(words)
            }
            guard response.statusCode == 401 else {
                if !keepsDeleteMark, (200..<300).contains(response.statusCode) { await authority.sessionAnswered() }
                return (data, response.statusCode)
            }
            switch APIUnauthorized.classify(body: data) {
            case .accountDisabled:
                await authority.end()
                throw APIError.session(.accountDisabled)
            case .accountDeleted:
                await authority.end(deleted: true)
                throw APIError.session(.accountDisabled)
            case .invalidToken:
                break
            }
            guard attempt == 0 else {
                await authority.end()
                throw APIError.session(.signedOut)
            }
            let rejected = token
            token = try await sessionCall { try await authority.accessToken(replacing: rejected) }
        }
        throw APIError.session(.signedOut)
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        let (value, _): (T, Data) = try await getKeepingBytes(path)
        return value
    }

    /// `get`, answering the decoded value and the exact bytes it came from.
    func getKeepingBytes<T: Decodable>(_ path: String, timeout: TimeInterval? = nil) async throws -> (T, Data) {
        var token = try await sessionCall { try await authority.accessToken() }
        for attempt in 0..<2 {
            var request = URLRequest(url: config.url(path))
            if let timeout { request.timeoutInterval = timeout }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            let data: Data
            let response: HTTPURLResponse
            do {
                (data, response) = try await transport.send(request)
            } catch {
                throw APIError.session(.network)
            }
            if let words = UpgradeRequired.message(status: response.statusCode, data: data) {
                upgradeGate?.required(words)
                throw APIError.upgradeRequired(words)
            }
            switch response.statusCode {
            case 200..<300:
                await authority.sessionAnswered()
                do { return (try JSONDecoder().decode(T.self, from: data), data) } catch { throw APIError.decoding }
            case 401:
                switch APIUnauthorized.classify(body: data) {
                case .accountDisabled:
                    await authority.end()
                    throw APIError.session(.accountDisabled)
                case .accountDeleted:
                    await authority.end(deleted: true)
                    throw APIError.session(.accountDisabled)
                case .invalidToken:
                    break
                }
                guard attempt == 0 else {
                    await authority.end()
                    throw APIError.session(.signedOut)
                }
                let rejected = token
                token = try await sessionCall { try await authority.accessToken(replacing: rejected) }
            case 403:
                throw APIError.forbidden
            case 404:
                throw APIError.notFound
            case 503:
                throw APIError.session(.unavailable)
            default:
                throw APIError.session(.server(status: response.statusCode))
            }
        }
        throw APIError.session(.signedOut)
    }

    private func sessionCall(_ body: () async throws -> String) async throws -> String {
        do { return try await body() } catch let error as SessionError { throw APIError.session(error) }
    }
}
