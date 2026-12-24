import Foundation

/// What can go wrong with the session, sorted by what the app shows.
enum SessionError: Error, Equatable {
    /// No session, or the server ended it: show the sign-in screen.
    case signedOut
    /// The member is no longer active: sign-in screen with «Tu acceso está desactivado». Also the server's
    /// `account_deleted` (AD1 D5), which sets the «delete sent» mark first, so the app says «Tu cuenta se eliminó.».
    case accountDisabled
    /// The server is briefly unavailable (Sanity, a lost refresh race): keep everything, retry.
    case unavailable
    /// No connection. Never retried automatically (a silent retry of a refresh is a reuse).
    case network
    /// The server answered something this build does not expect.
    case server(status: Int)
}

/// Sends one HTTP request. A protocol so tests can answer without a network.
protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

struct URLSessionTransport: HTTPTransport {
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.waitsForConnectivity = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        session = URLSession(configuration: configuration)
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        // Every request the app sends goes through here, so this one stamp covers the API, the token and revoke
        // doors alike (Fable review 2026-12-23).
        let (data, response) = try await session.data(for: AppBuild.stamp(request))
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

/// The build that sends each request (Fable review 2026-12-23): the server compares `X-App-Build` with its minimum
/// and answers a build too old to talk to it with a 426 `upgrade_required` (`UpgradeRequired`), instead of letting
/// it fail in ways nobody can explain.
enum AppBuild {
    static let header = "X-App-Build"

    /// `CFBundleVersion` («69», «68.1»): the TestFlight run's build number. Nil when the bundle has none.
    static var current: String? {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    }

    /// The Mac app shares the iPhone's client but counts its builds separately (its own TestFlight run numbers),
    /// so it says it is the Mac and the server compares it with the Mac's minimum, never the iPhone's.
    static let platformHeader = "X-App-Platform"
    static var isMac: Bool {
        #if targetEnvironment(macCatalyst)
        return true
        #else
        return false
        #endif
    }

    /// The request with the build header added, unless it already carries one or there is no build to send.
    static func stamp(_ request: URLRequest, build: String? = AppBuild.current) -> URLRequest {
        guard let build, !build.isEmpty, request.value(forHTTPHeaderField: header) == nil else { return request }
        var stamped = request
        stamped.setValue(build, forHTTPHeaderField: header)
        if isMac { stamped.setValue("mac", forHTTPHeaderField: platformHeader) }
        return stamped
    }
}

/// Keeps the app running for a moment while a token POST is on its way (Fable review 2026-12-23): a refresh token
/// rotates on the server as soon as the POST lands, so a phone locked right after sending, and suspended before the
/// answer is stored, would wake holding a token the server already replaced. `begin` asks the system for time;
/// the `Held` it answers gives that time back, and must be ended on every path.
struct BackgroundGrace: Sendable {
    struct Held: Sendable {
        let end: @Sendable () async -> Void
    }

    let begin: @Sendable () async -> Held

    /// Asks for nothing: tests, and any process with no app to keep alive.
    static let inert = BackgroundGrace { Held {} }
}

/// The one owner of the tokens. An actor, so refreshes are SINGLE-FLIGHT (MOBILE.md): however
/// many requests find the access token stale at once, one refresh runs and every caller waits for
/// it and uses what it stored. This app presents a refresh token again only when the server never
/// saw it rotate (a plain 503 or a lost connection); one the server says was superseded is dropped.
actor SessionAuthority {
    private let config: AppConfig
    private let store: TokenStoring
    private let transport: HTTPTransport
    private let now: @Sendable () -> Date
    /// «Eliminar mi cuenta»'s mark (AD1 D5 step 4), beside the tokens.
    private let deleteMark: DeleteMarkStoring
    /// The delete's POST is on its way: an answer to another call, which may have left before the delete
    /// committed, does not clear the mark until the delete's own answer is back.
    private var deleteInFlight = false
    /// After a delete whose outcome is not known: until then a success says nothing about it. The server forgets
    /// the deleted account's cached access only on the instance that ran the delete; the others trust it for up to
    /// 30 s, so a background call can still get a 2xx from an account that is already gone.
    private var markQuietUntil: Date?
    /// How long after a delete's unknown answer a success does not clear the mark (the server's 30 s cache, plus slack).
    static let markQuietSeconds: TimeInterval = 35
    /// Time asked of the system while a token POST is out (Fable review 2026-12-23).
    private let backgroundGrace: BackgroundGrace

    private var tokens: TokenSet?
    private var loaded = false
    private var refreshFlight: Task<TokenSet, Error>?
    /// Bumped by every sign-out. A token answer that arrives for an older generation is thrown
    /// away, so a refresh in flight when the person signs out cannot bring the session back.
    private var generation = 0

    init(
        config: AppConfig,
        store: TokenStoring,
        transport: HTTPTransport,
        now: @escaping @Sendable () -> Date = { Date() },
        deleteMark: DeleteMarkStoring = MemoryDeleteMark(),
        backgroundGrace: BackgroundGrace = .inert
    ) {
        self.config = config
        self.store = store
        self.transport = transport
        self.now = now
        self.deleteMark = deleteMark
        self.backgroundGrace = backgroundGrace
    }

    /// Reads the Keychain once. Throws when the Keychain cannot answer (e.g. before the first
    /// unlock): that is «try again», never «signed out».
    func restore() throws -> Bool {
        try ensureLoaded()
        return tokens != nil
    }

    private func ensureLoaded() throws {
        guard !loaded else { return }
        tokens = try store.load()
        loaded = true
    }

    // MARK: Sign-in

    /// Redeems the code of a callback this app started. Called once per code: a failed exchange
    /// means signing in again, never resending the same code.
    func exchange(code: String, verifier: String) async throws {
        // The code is single-use: a sign-in suspended mid-POST is a sign-in lost (Fable review 2026-12-23).
        try await withBackgroundGrace { try await self.exchangeKeeping(code: code, verifier: verifier) }
    }

    private func exchangeKeeping(code: String, verifier: String) async throws {
        let started = generation
        let outcome = try await postToken([
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": config.redirectURI,
            "client_id": AppConfig.clientID,
            "code_verifier": verifier,
        ], generation: started)
        switch outcome {
        case .tokens(let fresh):
            adopt(fresh)
        case .accountDisabled:
            throw SessionError.accountDisabled
        case .accountDeleted:
            deleteMark.set()
            throw SessionError.accountDisabled
        case .invalidGrant:
            throw SessionError.signedOut
        case .unavailable, .refreshInProgress:
            throw SessionError.unavailable
        case .failure(let status):
            throw SessionError.server(status: status)
        }
    }

    // MARK: Re-entry (N-PF1 D3)

    /// A sign-in redeemed for the profile's «Volver a entrar», held by the caller and never stored
    /// here until `adoptCandidate`. `generation` is the session it was started in.
    struct Candidate: Equatable, Sendable {
        let tokens: TokenSet
        let generation: Int
    }

    /// Redeems a re-entry's code WITHOUT touching the current tokens (D3 step 2): the session in use
    /// stays exactly as it is until the caller has checked who signed in.
    func exchangeCandidate(code: String, verifier: String) async throws -> Candidate {
        let started = generation
        // Not through `postToken`: its generation check would drop a pair that arrived after a
        // sign-out without revoking it, leaving a phantom session in «Apps conectadas».
        var request = URLRequest(url: config.tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.form([
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": config.redirectURI,
            "client_id": AppConfig.clientID,
            "code_verifier": verifier,
        ])
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch {
            throw generation == started ? SessionError.network : SessionError.signedOut
        }
        let outcome = TokenEndpoint.classify(
            status: response.statusCode,
            body: data,
            retryAfter: response.value(forHTTPHeaderField: "Retry-After"),
            now: now()
        )
        if generation != started {
            if case .tokens(let orphan) = outcome { _ = await revoke(refreshToken: orphan.refreshToken) }
            throw SessionError.signedOut
        }
        switch outcome {
        case .tokens(let fresh):
            return Candidate(tokens: fresh, generation: started)
        case .accountDisabled, .accountDeleted:
            // The session in use is untouched here (D3): its own next call ends it, with its line.
            throw SessionError.accountDisabled
        case .invalidGrant:
            throw SessionError.signedOut
        case .unavailable, .refreshInProgress:
            throw SessionError.unavailable
        case .failure(let status):
            throw SessionError.server(status: status)
        }
    }

    /// Stores a candidate of the SAME person (the caller compared the member id, D3 step 4) in one
    /// step, as `exchange` does, and returns the refresh token it replaced, for the caller to revoke.
    /// Throws `.signedOut` when the session ended (or another began) meanwhile: nothing is stored,
    /// and the caller revokes the candidate.
    func adoptCandidate(_ candidate: Candidate) throws -> String {
        guard candidate.generation == generation, let replaced = tokens else { throw SessionError.signedOut }
        adopt(candidate.tokens)
        return replaced.refreshToken
    }

    /// Tells the server to end the grant behind `refreshToken` (RFC 7009). True only on its `200`;
    /// the server answers `200` for a token it no longer knows too.
    func revoke(refreshToken: String) async -> Bool {
        var request = URLRequest(url: config.revokeURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Self.form(["token": refreshToken, "client_id": AppConfig.clientID])
        guard let (_, response) = try? await transport.send(request) else { return false }
        return response.statusCode == 200
    }

    /// Forgets the session here at once, then tells the server (best effort: a failed revoke still
    /// signs this phone out; the person can close the grant from «Apps conectadas»).
    func signOut() async {
        // The pair may not be read yet (the Keychain is read lazily): read it so it can be revoked.
        // A Keychain that cannot answer leaves nothing to revoke; the local sign-out still happens.
        try? ensureLoaded()
        let refreshToken = tokens?.refreshToken
        end()
        guard let refreshToken else { return }
        _ = await revoke(refreshToken: refreshToken)
    }

    /// Drops the tokens without calling the server (the server already ended the session). `deleted`: the server
    /// said `account_deleted`, its own word that the account is gone, so the «delete sent» mark is set and the app
    /// says «Tu cuenta se eliminó.» even when this phone never sent the delete (AD1 D5).
    func end(deleted: Bool = false) {
        if deleted { deleteMark.set() }
        generation += 1
        refreshFlight?.cancel()
        refreshFlight = nil
        tokens = nil
        loaded = true
        store.clear()
    }

    // MARK: «Eliminar mi cuenta» (AD1 D5 step 4)

    /// Just before the delete's POST: the mark goes beside the tokens, so whatever ends this session next (a
    /// background call, a refresh, a relaunch) reads as the deletion.
    func markDeleteSent() {
        deleteMark.set()
        deleteInFlight = true
        markQuietUntil = nil
    }

    /// The delete's POST came back, or was lost. A definite refusal (400, 403, 409, 503) clears the mark: nothing
    /// was deleted. A lost answer keeps it: the delete may have landed.
    func deleteAnswered(refused: Bool) {
        deleteInFlight = false
        if refused {
            deleteMark.clear()
            markQuietUntil = nil
        } else {
            markQuietUntil = now().addingTimeInterval(Self.markQuietSeconds)
        }
    }

    /// A successful authenticated answer: the account is alive, so a mark left by a delete that did not commit goes
    /// (an admin's later disable is then never misread as a deletion).
    func sessionAnswered() {
        guard !deleteInFlight, deleteMark.isSet() else { return }
        if let until = markQuietUntil, now() < until { return }
        markQuietUntil = nil
        deleteMark.clear()
    }

    /// Keeps a new pair. If the Keychain refuses it, the stored pair is now superseded and would
    /// be a reuse on the next launch, so it is cleared: this launch keeps working from memory.
    private func adopt(_ fresh: TokenSet) {
        do { try store.save(fresh) } catch { store.clear() }
        tokens = fresh
        loaded = true
    }

    // MARK: Access tokens

    /// A usable access token, refreshing first if it is about to lapse.
    func accessToken() async throws -> String {
        try loadOrUnavailable()
        guard let current = tokens else { throw SessionError.signedOut }
        if current.accessIsFresh(at: now()) { return current.accessToken }
        return try await refreshed().accessToken
    }

    /// After a `401 invalid_token` on `rejected`: if another call already refreshed, use its
    /// token; otherwise refresh once.
    func accessToken(replacing rejected: String) async throws -> String {
        try loadOrUnavailable()
        guard let current = tokens else { throw SessionError.signedOut }
        if current.accessToken != rejected { return current.accessToken }
        return try await refreshed().accessToken
    }

    private func loadOrUnavailable() throws {
        do { try ensureLoaded() } catch { throw SessionError.unavailable }
    }

    private func refreshed() async throws -> TokenSet {
        if let flight = refreshFlight { return try await flight.value }
        guard let presented = tokens?.refreshToken else { throw SessionError.signedOut }
        let started = generation
        let flight = Task { try await self.performRefresh(presenting: presented, generation: started) }
        refreshFlight = flight
        defer { if refreshFlight == flight { refreshFlight = nil } }
        return try await flight.value
    }

    /// The refresh runs under a background task until the answer is stored, not only until it arrives: the pair
    /// must reach the Keychain before the app may be suspended (Fable review 2026-12-23).
    private func performRefresh(presenting refreshToken: String, generation started: Int) async throws -> TokenSet {
        try await withBackgroundGrace { try await self.refreshAndAdopt(presenting: refreshToken, generation: started) }
    }

    private func refreshAndAdopt(presenting refreshToken: String, generation started: Int) async throws -> TokenSet {
        let outcome = try await postToken([
            "grant_type": "refresh_token",
            "refresh_token": refreshToken,
            "client_id": AppConfig.clientID,
        ], generation: started)
        // Superseded while in flight. Signed out: nothing to return (A8). A re-entry adopted a new
        // pair (N-PF1 D3): that pair answers, whatever this flight's outcome was, so an old grant's
        // `invalid_grant` after its revoke never ends the session the person just renewed.
        guard let current = tokens else { throw SessionError.signedOut }
        if current.refreshToken != refreshToken { return current }
        switch outcome {
        case .tokens(let fresh):
            adopt(fresh)
            return fresh
        case .refreshInProgress:
            // The server already rotated this token for another request. Adopt the pair that
            // request stored (another process sharing the Keychain) if there is one; otherwise the
            // winner's answer is lost, and presenting this token again would be a reuse that
            // revokes the grant, so the session ends here and the person signs in again.
            if let stored = try? store.load(), stored.refreshToken != refreshToken {
                tokens = stored
                return stored
            }
            end()
            throw SessionError.signedOut
        case .unavailable:
            // The server did not rotate (MOBILE.md): the same token may be presented later. A pair
            // another process stored meanwhile still wins.
            if let stored = try? store.load(), stored.refreshToken != refreshToken {
                tokens = stored
                return stored
            }
            throw SessionError.unavailable
        case .accountDisabled:
            end()
            throw SessionError.accountDisabled
        case .accountDeleted:
            end(deleted: true)
            throw SessionError.accountDisabled
        case .invalidGrant:
            end()
            throw SessionError.signedOut
        case .failure(let status):
            throw SessionError.server(status: status)
        }
    }

    // MARK: Transport

    /// `body` with system time held for it; the time is given back whether it answers or throws.
    private func withBackgroundGrace<T>(_ body: () async throws -> T) async throws -> T {
        let held = await backgroundGrace.begin()
        do {
            let value = try await body()
            await held.end()
            return value
        } catch {
            await held.end()
            throw error
        }
    }

    /// One token POST, never retried. If the person signed out while it was in flight (sign-out
    /// bumps `generation` and cancels the flight), whatever came back, an answer or an error,
    /// belongs to a session they ended: it is reported as `.signedOut` and nothing is stored.
    private func postToken(_ fields: [String: String], generation started: Int) async throws -> TokenEndpointOutcome {
        var request = URLRequest(url: config.tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.form(fields)
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch {
            throw generation == started ? SessionError.network : SessionError.signedOut
        }
        guard generation == started else { throw SessionError.signedOut }
        return TokenEndpoint.classify(
            status: response.statusCode,
            body: data,
            retryAfter: response.value(forHTTPHeaderField: "Retry-After"),
            now: now()
        )
    }

    /// `application/x-www-form-urlencoded`, keys sorted so a request is reproducible in tests.
    static func form(_ fields: [String: String]) -> Data {
        // RFC 3986 unreserved characters, ASCII only: everything else is percent-encoded.
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let body = fields.keys.sorted().map { key in
            let value = fields[key] ?? ""
            let k = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
            let v = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
            return "\(k)=\(v)"
        }.joined(separator: "&")
        return Data(body.utf8)
    }
}
