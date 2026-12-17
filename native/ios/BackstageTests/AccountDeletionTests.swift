import XCTest
@testable import Backstage

// «Eliminar mi cuenta» (AD1, docs/superpowers/specs/2026-12-15-account-deletion-design.md D5, D7 iOS): the request,
// every answer, the screen's rule that only the alert's «Eliminar» sends, and the «delete sent» mark that makes any
// later end of the session read as the deletion.

private let config = AppConfig(origin: "https://owt-backstage.vercel.app")
private let mePath = "/api/app/v1/me"
private let tokenPath = "/api/app/v1/auth/token"
private let revokePath = "/api/app/v1/auth/revoke"
private let pushDevicePath = "/api/app/v1/me/push-device"
private let meJSON = #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#
private let deletedLine = "Tu cuenta se eliminó."
private let disabledLine = "Tu acceso está desactivado. Habla con un administrador."

private func freshTokens() -> MemoryTokenStore {
    MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600)))
}

/// The request and the answers (D2).
final class AccountDeletionAnswerTests: XCTestCase {
    func testTheRequestIsOnePostWithTheConfirmBodyAndTheSessionsBearer() async throws {
        let transport = ScriptedTransport()
        transport.enqueue(APIClient.deleteAccountPath, .init(status: 200, json: #"{"ok":true}"#))
        let authority = SessionAuthority(config: config, store: freshTokens(), transport: transport)
        let api = APIClient(config: config, authority: authority, transport: transport)

        let outcome = try await api.deleteAccount()
        XCTAssertEqual(outcome, .deleted)
        let sent = transport.requests(to: APIClient.deleteAccountPath)
        XCTAssertEqual(sent.count, 1)
        let request = try XCTUnwrap(sent.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "https://owt-backstage.vercel.app/api/app/v1/me/delete-account")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer a1", "authenticated like every /me call")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: String])
        XCTAssertEqual(body, ["confirm": "delete-account"])
    }

    func testALostAnswerIsFailedNeverARefusal() async throws {
        let transport = ScriptedTransport()
        let authority = SessionAuthority(config: config, store: freshTokens(), transport: transport)
        let api = APIClient(config: config, authority: authority, transport: transport)
        let outcome = try await api.deleteAccount()
        XCTAssertEqual(outcome, .failed)
        XCTAssertFalse(outcome.refusedForSure, "it may have landed: the mark stays")
    }

    func testEveryAnswerDecodes() {
        func from(_ status: Int, _ json: String) -> AccountDeletion { AccountDeletion.from(status: status, data: Data(json.utf8)) }

        XCTAssertEqual(from(200, #"{"ok":true}"#), .deleted)
        XCTAssertEqual(from(200, ""), .deleted, "a 2xx means step B committed")
        XCTAssertEqual(
            from(403, #"{"error":"Por seguridad, vuelve a entrar para hacer este cambio.","code":"reauth_required"}"#),
            .reauthRequired
        )
        let superAdmin = "Una cuenta de super-admin no se borra desde la app. Pide a otro super-admin que te quite ese rol primero."
        XCTAssertEqual(from(403, #"{"error":"\#(superAdmin)","code":"super_admin"}"#), .refused(superAdmin))
        XCTAssertEqual(from(409, #"{"error":"Algo cambió mientras tanto. Intenta de nuevo.","code":"changed"}"#), .refused("Algo cambió mientras tanto. Intenta de nuevo."))
        XCTAssertEqual(from(400, #"{"error":"Solicitud inválida."}"#), .refused("Solicitud inválida."))
        XCTAssertEqual(from(400, "{}"), .refused(AccountDeletionCopy.notDeleted))
        XCTAssertEqual(from(503, #"{"error":"No se pudo eliminar ahora.","code":"unavailable"}"#), .unavailable("No se pudo eliminar ahora."))
        XCTAssertEqual(from(503, "no es json"), .unavailable(AccountDeletionCopy.unavailable), "any 503 offers «Reintentar»")
        XCTAssertEqual(from(500, #"{"error":"x"}"#), .failed)
    }

    func testOnlyADefiniteRefusalClearsTheMark() {
        XCTAssertTrue(AccountDeletion.reauthRequired.refusedForSure)
        XCTAssertTrue(AccountDeletion.refused("x").refusedForSure)
        XCTAssertTrue(AccountDeletion.unavailable("x").refusedForSure)
        XCTAssertFalse(AccountDeletion.deleted.refusedForSure)
        XCTAssertFalse(AccountDeletion.failed.refusedForSure)
    }

    func testTheNewServerCodeIsReadBesideAccountDisabled() {
        XCTAssertEqual(APIUnauthorized.classify(body: Data(#"{"error":"account_deleted"}"#.utf8)), .accountDeleted)
        XCTAssertEqual(APIUnauthorized.classify(body: Data(#"{"error":"account_disabled"}"#.utf8)), .accountDisabled)
        XCTAssertEqual(APIUnauthorized.classify(body: Data(#"{"error":"invalid_token"}"#.utf8)), .invalidToken)
        let now = Date()
        XCTAssertEqual(
            TokenEndpoint.classify(status: 400, body: Data(#"{"error":"invalid_grant","error_description":"account_deleted"}"#.utf8), retryAfter: nil, now: now),
            .accountDeleted
        )
        XCTAssertEqual(
            TokenEndpoint.classify(status: 400, body: Data(#"{"error":"invalid_grant","error_description":"account_disabled"}"#.utf8), retryAfter: nil, now: now),
            .accountDisabled
        )
    }

    func testTheScreensTextSaysWhatGoesAndWhatStays() {
        let text = AccountDeletionCopy.explanation
        XCTAssertTrue(text.hasPrefix("Se borran tu nombre, correo, foto, contraseña,"))
        XCTAssertTrue(text.contains("y se cierran tus sesiones."), "P7")
        XCTAssertTrue(text.contains("«Exmiembro»"))
        XCTAssertTrue(text.hasSuffix("Esto no se puede deshacer."))
        for copy in [text, AccountDeletionCopy.alertTitle, AccountDeletionCopy.alertMessage, AccountDeletionCopy.signedOut, AccountDeletionCopy.noAnswer] {
            XCTAssertFalse(copy.contains("\u{2014}"), "no long dash in what the person reads")
        }
        XCTAssertEqual(AccountDeletionCopy.alertTitle, "¿Eliminar tu cuenta?")
        XCTAssertEqual(AccountDeletionCopy.alertMessage, "No se puede deshacer.")
        XCTAssertEqual(AccountDeletionCopy.signedOut, deletedLine)
    }
}

/// The screen's rules over fake calls (D5 steps 1 to 3).
@MainActor
final class AccountDeletionStoreTests: XCTestCase {
    private var suite = ""
    private var defaults: UserDefaults!

    override func setUp() {
        suite = "account-deletion-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    private func store(_ answer: @escaping @MainActor () -> AccountDeletion) -> ProfileStore {
        ProfileStore(calls: ProfileCalls(
            settings: { .failed(ProfileCopy.loadFailed) },
            saveProfile: { _, _ in .failed },
            changePassword: { _, _ in .failed },
            uploadPhoto: { _ in .failed },
            saveEmailPrefs: { _ in .failed },
            savePushPrefs: { _ in .failed },
            saveTheme: { _ in .failed },
            rotateFeed: { .failed },
            calendarICS: { nil },
            revokeDevice: { _ in .failed },
            landed: { _, _ in },
            deleteAccount: { answer() }
        ), defaults: defaults)
    }

    func testOnlyTheAlertsEliminarSendsAndAReentrySendsNothingByItself() async {
        var sent = 0
        var answers: [AccountDeletion] = [.reauthRequired, .deleted]
        let profile = store {
            sent += 1
            return answers.removeFirst()
        }

        // The explanation's button: the alert, nothing sent.
        profile.askToDelete()
        XCTAssertTrue(profile.deletion.confirming)
        XCTAssertEqual(sent, 0)
        // «Cancelar»: nothing sent.
        profile.cancelDelete()
        XCTAssertFalse(profile.deletion.confirming)
        XCTAssertEqual(sent, 0)

        // «Eliminar»: exactly one POST.
        profile.askToDelete()
        await profile.confirmDelete()
        XCTAssertEqual(sent, 1)
        XCTAssertFalse(profile.deletion.confirming)
        XCTAssertTrue(profile.deletion.needsReauth, "reauth_required offers «Volver a entrar»")

        // While a re-entry is needed the button does nothing.
        profile.askToDelete()
        XCTAssertFalse(profile.deletion.confirming)

        // «Volver a entrar» worked: the alert again, nothing re-sent.
        profile.deleteReauthRenewed()
        XCTAssertFalse(profile.deletion.needsReauth)
        XCTAssertTrue(profile.deletion.confirming)
        XCTAssertEqual(sent, 1, "nothing is sent on its own after a re-entry")
        profile.cancelDelete()
        XCTAssertEqual(sent, 1)

        // Only «Eliminar» again sends the second POST.
        profile.askToDelete()
        await profile.confirmDelete()
        XCTAssertEqual(sent, 2)
    }

    func testRefusalsShowTheServersLineAnd503OffersRetry() async {
        let refused = store { .refused("Una cuenta de super-admin no se borra desde la app.") }
        await refused.confirmDelete()
        XCTAssertEqual(refused.deletion.line, "Una cuenta de super-admin no se borra desde la app.")
        XCTAssertFalse(refused.deletion.offersRetry)
        XCTAssertFalse(refused.deletion.sending)

        var sent = 0
        let unavailable = store {
            sent += 1
            return .unavailable("No se pudo eliminar ahora.")
        }
        await unavailable.confirmDelete()
        XCTAssertEqual(unavailable.deletion.line, "No se pudo eliminar ahora.")
        XCTAssertTrue(unavailable.deletion.offersRetry)
        // «Reintentar» goes through the alert again; it sends nothing by itself.
        unavailable.askToDelete()
        XCTAssertTrue(unavailable.deletion.confirming)
        XCTAssertEqual(sent, 1)

        let lost = store { .failed }
        await lost.confirmDelete()
        XCTAssertEqual(lost.deletion.line, AccountDeletionCopy.noAnswer)
        XCTAssertTrue(lost.deletion.offersRetry)

        lost.reset()
        XCTAssertEqual(lost.deletion, AccountDeletionState())
    }

    func testClosingTheScreenStartsItOver() async {
        let profile = store { .refused("No.") }
        await profile.confirmDelete()
        XCTAssertNotNil(profile.deletion.line)
        profile.deletionClosed()
        XCTAssertEqual(profile.deletion, AccountDeletionState())
    }
}

/// Sees whether the «delete sent» mark is set at the moment the delete's POST leaves.
private final class MarkWitness: HTTPTransport, @unchecked Sendable {
    let scripted = ScriptedTransport()
    let mark: MemoryDeleteMark
    private let lock = NSLock()
    private var seen: [Bool] = []

    init(mark: MemoryDeleteMark) { self.mark = mark }

    var markWhenSent: [Bool] { lock.withLock { seen } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        if request.url?.path == APIClient.deleteAccountPath {
            let marked = mark.isSet()
            lock.withLock { seen.append(marked) }
        }
        return try await scripted.send(request)
    }
}

/// A clock the test moves by hand (the mark's quiet window after a lost delete).
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current = Date()
    func now() -> Date { lock.withLock { current } }
    func advance(_ seconds: TimeInterval) { lock.withLock { current = current.addingTimeInterval(seconds) } }
}

/// The app model: the mark, the sign-out and its line (D5 step 4, D7 iOS).
@MainActor
final class AccountDeletionModelTests: XCTestCase {
    private let clock = TestClock()

    private func signedIn(
        store: MemoryTokenStore = freshTokens(),
        mark: MemoryDeleteMark = MemoryDeleteMark()
    ) async throws -> (AppModel, MarkWitness, MemoryDeleteMark) {
        let transport = MarkWitness(mark: mark)
        transport.scripted.enqueue(mePath, .init(status: 200, json: meJSON))
        let clock = self.clock
        let model = AppModel(config: config, store: store, transport: transport, deleteMark: mark, now: { clock.now() })
        await model.start()
        guard case .signedIn = model.phase else {
            XCTFail("expected signed in, got \(model.phase)")
            throw CancellationError()
        }
        return (model, transport, mark)
    }

    /// Signed in with the mark set by a delete whose answer was lost (no reply scripted: no signal).
    private func signedInWithALostDelete() async throws -> (AppModel, MarkWitness, MemoryDeleteMark) {
        let (model, transport, mark) = try await signedIn()
        let outcome = await model.deleteAccount()
        XCTAssertEqual(outcome, .failed)
        XCTAssertTrue(mark.isSet(), "a lost answer keeps the mark: the delete may have landed")
        guard case .signedIn = model.phase else {
            XCTFail("a lost answer is no sign-out")
            throw CancellationError()
        }
        return (model, transport, mark)
    }

    /// A push token this phone registered, so «Cerrar sesión» sends its forget (N-P1 D7 step 1).
    private func registerPushToken(_ model: AppModel) async {
        UserDefaults.standard.removeObject(forKey: PushRegistrar.pendingDeleteKey)
        model.push.calls = PushCalls(
            authorization: { .denied },
            requestAuthorization: { false },
            registerWithAPNs: {},
            unregisterFromAPNs: {},
            fcmToken: { throw PushUnavailable() },
            deleteFCMToken: {},
            post: { _ in false },
            delete: { [weak model] token in await model?.unregisterPushDevice(token: token) },
            test: { .failed },
            now: { Date() }
        )
        await model.push.sessionStarted(memberId: "m1", freshSignIn: false)
        await model.push.tokenRefreshed("tok-1")
    }

    func testTheMarkIsStoredBeforeThePostAndA200SignsOutWithTheLine() async throws {
        let (model, transport, mark) = try await signedIn()
        await registerPushToken(model)
        transport.scripted.enqueue(APIClient.deleteAccountPath, .init(status: 200, json: #"{"ok":true}"#))
        // The sign-out's own forget meets the deleted account's 401: it must not replace the line.
        transport.scripted.enqueue(pushDevicePath, .init(status: 401, json: #"{"error":"account_deleted"}"#))
        transport.scripted.enqueue(revokePath, .init(status: 200, json: "{}"))

        let outcome = await model.deleteAccount()
        XCTAssertEqual(outcome, .deleted)
        XCTAssertEqual(transport.markWhenSent, [true], "the mark is stored before the POST leaves")
        XCTAssertEqual(transport.scripted.requests(to: APIClient.deleteAccountPath).count, 1)
        XCTAssertEqual(transport.scripted.requests(to: pushDevicePath).count, 1, "the forget ran and met its 401")
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine))
        XCTAssertFalse(mark.isSet(), "cleared once the line is shown")

        // A call that lands after the line keeps it.
        await model.refreshMe()
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine))
    }

    func testWithTheMarkSetAnyEndOfTheSessionReadsAsTheDeletion() async throws {
        let ends: [(name: String, script: (ScriptedTransport) -> Void)] = [
            ("account_deleted", { $0.enqueue(mePath, .init(status: 401, json: #"{"error":"account_deleted"}"#)) }),
            ("account_disabled", { $0.enqueue(mePath, .init(status: 401, json: #"{"error":"account_disabled"}"#)) }),
            ("invalid_token", { transport in
                transport.enqueue(mePath, .init(status: 401, json: #"{"error":"invalid_token"}"#))
                transport.enqueue(tokenPath, .init(status: 200, json: #"{"access_token":"a2","token_type":"Bearer","expires_in":3600,"refresh_token":"r2"}"#))
                transport.enqueue(mePath, .init(status: 401, json: #"{"error":"invalid_token"}"#))
            }),
            ("invalid_grant", { transport in
                transport.enqueue(mePath, .init(status: 401, json: #"{"error":"invalid_token"}"#))
                transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"the grant is invalid"}"#))
            }),
        ]
        for end in ends {
            let (model, transport, mark) = try await signedInWithALostDelete()
            end.script(transport.scripted)
            await model.refreshMe()
            XCTAssertEqual(model.phase, .signedOut(notice: deletedLine), end.name)
            XCTAssertFalse(mark.isSet(), "\(end.name): cleared once shown")
        }
    }

    func testCerrarSesionWhoseForgetMeetsTheEndReadsAsTheDeletion() async throws {
        let (model, transport, _) = try await signedInWithALostDelete()
        await registerPushToken(model)
        transport.scripted.enqueue(pushDevicePath, .init(status: 401, json: #"{"error":"account_disabled"}"#))
        await model.signOut()
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine), "the forget's 401 is the deletion's end, not a plain sign-out")
    }

    func testCerrarSesionWithAliveSessionShowsNoLine() async throws {
        let (model, transport, mark) = try await signedInWithALostDelete()
        transport.scripted.enqueue(revokePath, .init(status: 200, json: "{}"))
        await model.signOut()
        XCTAssertEqual(model.phase, .signedOut(notice: nil))
        XCTAssertFalse(mark.isSet())
    }

    func testADefiniteRefusalClearsTheMark() async throws {
        let refusals: [(Int, String)] = [
            (400, #"{"error":"Solicitud inválida."}"#),
            (403, #"{"error":"Una cuenta de super-admin no se borra desde la app.","code":"super_admin"}"#),
            (403, #"{"error":"Por seguridad, vuelve a entrar para hacer este cambio.","code":"reauth_required"}"#),
            (409, #"{"error":"Algo cambió.","code":"changed"}"#),
            (503, #"{"error":"No se pudo eliminar ahora.","code":"unavailable"}"#),
        ]
        for (status, json) in refusals {
            let (model, transport, mark) = try await signedIn()
            transport.scripted.enqueue(APIClient.deleteAccountPath, .init(status: status, json: json))
            let outcome = await model.deleteAccount()
            XCTAssertTrue(outcome.refusedForSure, "\(status)")
            XCTAssertEqual(transport.markWhenSent, [true], "\(status): set before the POST")
            XCTAssertFalse(mark.isSet(), "\(status): nothing was deleted")
            guard case .signedIn = model.phase else { return XCTFail("\(status): a refusal is no sign-out") }
            // So a later disable is told as a disable.
            transport.scripted.enqueue(mePath, .init(status: 401, json: #"{"error":"account_disabled"}"#))
            await model.refreshMe()
            XCTAssertEqual(model.phase, .signedOut(notice: disabledLine), "\(status)")
        }
    }

    func testALaterSuccessfulCallClearsTheMark() async throws {
        let (model, transport, mark) = try await signedInWithALostDelete()
        // Within the server's 30 s access cache a success may come from an instance that has not heard yet.
        transport.scripted.enqueue(mePath, .init(status: 200, json: meJSON))
        await model.refreshMe()
        XCTAssertTrue(mark.isSet(), "a success right after a lost delete says nothing about it")
        clock.advance(SessionAuthority.markQuietSeconds + 1)
        transport.scripted.enqueue(mePath, .init(status: 200, json: meJSON))
        await model.refreshMe()
        XCTAssertFalse(mark.isSet(), "the account answered: the delete did not commit")
        transport.scripted.enqueue(mePath, .init(status: 401, json: #"{"error":"account_disabled"}"#))
        await model.refreshMe()
        XCTAssertEqual(model.phase, .signedOut(notice: disabledLine), "an admin's later disable is never misread")
    }

    func testWithoutTheMarkDisabledKeepsItsLineAndDeletedSaysSo() async throws {
        let (disabled, disabledTransport, _) = try await signedIn()
        disabledTransport.scripted.enqueue(mePath, .init(status: 401, json: #"{"error":"account_disabled"}"#))
        await disabled.refreshMe()
        XCTAssertEqual(disabled.phase, .signedOut(notice: disabledLine))

        let (deleted, deletedTransport, deletedMark) = try await signedIn()
        deletedTransport.scripted.enqueue(mePath, .init(status: 401, json: #"{"error":"account_deleted"}"#))
        await deleted.refreshMe()
        XCTAssertEqual(deleted.phase, .signedOut(notice: deletedLine), "the server's own word, from any device")
        XCTAssertFalse(deletedMark.isSet())

        // A refresh that says so.
        let stale = MemoryTokenStore(TokenSet(accessToken: "a0", refreshToken: "r0", accessExpiresAt: Date().addingTimeInterval(-10)))
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"account_deleted"}"#))
        let model = AppModel(config: config, store: stale, transport: transport)
        await model.start()
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine))

        // A plain refused refresh with no mark is a plain sign-in again.
        let plain = ScriptedTransport()
        plain.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"the grant is invalid"}"#))
        let other = AppModel(
            config: config,
            store: MemoryTokenStore(TokenSet(accessToken: "a0", refreshToken: "r0", accessExpiresAt: Date().addingTimeInterval(-10))),
            transport: plain
        )
        await other.start()
        XCTAssertEqual(other.phase, .signedOut(notice: nil))
    }

    func testARelaunchWithTheMarkReadsTheEndAsTheDeletion() async throws {
        // The session already ended before its line could be shown.
        let gone = AppModel(config: config, store: MemoryTokenStore(), transport: ScriptedTransport(), deleteMark: MemoryDeleteMark(true))
        await gone.start()
        XCTAssertEqual(gone.phase, .signedOut(notice: deletedLine))

        // A hard-deleted account: its grant only says invalid_grant.
        let mark = MemoryDeleteMark(true)
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"the grant is invalid"}"#))
        let stale = MemoryTokenStore(TokenSet(accessToken: "a0", refreshToken: "r0", accessExpiresAt: Date().addingTimeInterval(-10)))
        let model = AppModel(config: config, store: stale, transport: transport, deleteMark: mark)
        await model.start()
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine))
        XCTAssertFalse(mark.isSet())
    }

    func testAfterAReentryNothingIsSentUntilEliminarAgain() async throws {
        let (model, transport, mark) = try await signedIn()
        transport.scripted.enqueue(
            APIClient.deleteAccountPath,
            .init(status: 403, json: #"{"error":"Por seguridad, vuelve a entrar para hacer este cambio.","code":"reauth_required"}"#)
        )
        model.profile.askToDelete()
        await model.profile.confirmDelete()
        XCTAssertTrue(model.profile.deletion.needsReauth)
        XCTAssertFalse(mark.isSet(), "a 403 is a definite refusal")

        // «Volver a entrar»: the same person signs in again.
        transport.scripted.enqueue(tokenPath, .init(status: 200, json: #"{"access_token":"a2","token_type":"Bearer","expires_in":3600,"refresh_token":"r2"}"#))
        transport.scripted.enqueue(mePath, .init(status: 200, json: meJSON))
        transport.scripted.enqueue(revokePath, .init(status: 200, json: "{}"))
        let renewed = await model.reauthenticate { url in
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value ?? ""
            var callback = URLComponents(string: "https://owt-backstage.vercel.app/app/callback/ios")!
            callback.queryItems = [
                URLQueryItem(name: "code", value: "c2"),
                URLQueryItem(name: "state", value: state),
                URLQueryItem(name: "iss", value: "https://owt-backstage.vercel.app"),
            ]
            return callback.url!
        }
        XCTAssertEqual(renewed, .renewed)
        model.profile.deleteReauthRenewed()
        XCTAssertTrue(model.profile.deletion.confirming, "the alert again")
        XCTAssertEqual(transport.scripted.requests(to: APIClient.deleteAccountPath).count, 1, "nothing re-sent on its own")

        transport.scripted.enqueue(APIClient.deleteAccountPath, .init(status: 200, json: #"{"ok":true}"#))
        transport.scripted.enqueue(revokePath, .init(status: 200, json: "{}"))
        await model.profile.confirmDelete()
        XCTAssertEqual(transport.scripted.requests(to: APIClient.deleteAccountPath).count, 2)
        XCTAssertEqual(transport.scripted.requests(to: APIClient.deleteAccountPath).last?.value(forHTTPHeaderField: "Authorization"), "Bearer a2")
        XCTAssertEqual(model.phase, .signedOut(notice: deletedLine))
    }
}
