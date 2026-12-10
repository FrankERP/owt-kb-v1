import XCTest
@testable import Backstage

/// N-P1 («Notificaciones push»): the tap table, where a tap leads for each person, the registrar's
/// gate and session end over fake calls (spec D7), and the «Probar notificación» answers (D4, D8).
final class PushRouteTests: XCTestCase {
    private func service(_ id: String, canPropose: Bool? = nil) -> AppService {
        AppService(
            id: id, kind: .sunday, date: "2026-12-13", time: "11:00", title: "Domingo", worshipNight: false,
            seated: true, mySeats: ["Keys"], sections: [], songs: [], teamNotes: nil, pastorMessage: nil,
            canPropose: canPropose
        )
    }

    func testTheTableReadsTheWebsPaths() {
        XCTAssertEqual(PushRoute.from("/admin"), .admin)
        XCTAssertEqual(PushRoute.from("/admin?panel=disponibilidad"), .adminAvailability)
        XCTAssertEqual(PushRoute.from("/admin?panel=otra"), .admin)
        XCTAssertEqual(PushRoute.from("/me/propose/role-1"), .proposal(roleId: "role-1"))
        XCTAssertEqual(PushRoute.from("/?service=role-2"), .service(roleId: "role-2"))
        for other in [nil, "", "/", "/me", "/me/propose", "/me/propose/", "/?service=", "/otra", "https://x.y/z"] as [String?] {
            XCTAssertEqual(PushRoute.from(other), .home, other ?? "nil")
        }
    }

    func testATapOpensOnlyWhatThePersonCanOpen() {
        let listed = [service("a", canPropose: true), service("b")]
        XCTAssertEqual(PushRoute.admin.target(managesAdmin: true, services: listed), .admin)
        XCTAssertEqual(PushRoute.admin.target(managesAdmin: false, services: listed), .home)
        XCTAssertEqual(PushRoute.adminAvailability.target(managesAdmin: true, services: listed), .adminAvailability)
        XCTAssertEqual(PushRoute.adminAvailability.target(managesAdmin: false, services: listed), .home)
        XCTAssertEqual(PushRoute.service(roleId: "b").target(managesAdmin: false, services: listed), .service(listed[1]))
        XCTAssertEqual(PushRoute.service(roleId: "gone").target(managesAdmin: false, services: listed), .home)
        XCTAssertEqual(PushRoute.proposal(roleId: "a").target(managesAdmin: false, services: listed), .proposal(listed[0]))
        // Listed but no longer led: the service's page; not listed: Inicio.
        XCTAssertEqual(PushRoute.proposal(roleId: "b").target(managesAdmin: false, services: listed), .service(listed[1]))
        XCTAssertEqual(PushRoute.proposal(roleId: "gone").target(managesAdmin: true, services: listed), .home)
        XCTAssertEqual(PushRoute.home.target(managesAdmin: true, services: listed), .home)
        XCTAssertTrue(PushTarget.admin.isAdmin)
        XCTAssertTrue(PushTarget.adminAvailability.isAdmin)
        XCTAssertFalse(PushTarget.service(listed[1]).isAdmin)
    }
}

final class PushRegistrarTests: XCTestCase {
    /// What the registrar asked of the system, Firebase and the server, in order.
    @MainActor
    private final class Fake {
        var status: PushAuthorization = .authorized
        var grant = true
        var token = "tok-1"
        var deleteFails = false
        var postOK = true
        var postDelay: UInt64 = 0
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        var log: [String] = []

        func calls() -> PushCalls {
            PushCalls(
                authorization: { self.status },
                requestAuthorization: {
                    self.log.append("prompt")
                    if self.grant { self.status = .authorized } else { self.status = .denied }
                    return self.grant
                },
                registerWithAPNs: { self.log.append("register") },
                unregisterFromAPNs: { self.log.append("unregister") },
                fcmToken: { self.log.append("fetch"); return self.token },
                deleteFCMToken: {
                    self.log.append("deleteToken")
                    if self.deleteFails { throw PushUnavailable() }
                },
                post: { token in
                    self.log.append("post \(token)")
                    if self.postDelay > 0 { try? await Task.sleep(nanoseconds: self.postDelay) }
                    return self.postOK
                },
                delete: { token in self.log.append("delete \(token)") },
                test: { .sent(1) },
                now: { self.now }
            )
        }
    }

    private var defaults: UserDefaults!
    private var suite = ""

    override func setUp() {
        suite = "push-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    @MainActor
    private func make(_ fake: Fake) -> PushRegistrar {
        PushRegistrar(calls: fake.calls(), defaults: defaults)
    }

    @MainActor
    func testNothingRegistersBeforeSignInOrWithoutPermission() async {
        let fake = Fake()
        let push = make(fake)
        await push.becameActive()
        push.registerIfAllowed()
        XCTAssertFalse(fake.log.contains("register"), "signed out")

        fake.status = .denied
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        XCTAssertFalse(fake.log.contains("register"), "not allowed")
        XCTAssertEqual(push.authorization, .denied)
    }

    @MainActor
    func testASignInRegistersFetchesAndPostsWithoutWaitingForTheDelegate() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        XCTAssertEqual(fake.log, ["register"])
        await push.apnsRegistered()
        XCTAssertEqual(fake.log, ["register", "fetch", "post tok-1"])
    }

    @MainActor
    func testAFreshSignInAlwaysPostsAndActiveRepostsOnlyAfterADay() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.log = []

        await push.becameActive()
        XCTAssertFalse(fake.log.contains("post tok-1"), "posted moments ago")

        fake.now = fake.now.addingTimeInterval(PushRegistrar.repost + 1)
        await push.becameActive()
        XCTAssertTrue(fake.log.contains("post tok-1"), "older than 24 h")

        fake.log = []
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        XCTAssertTrue(fake.log.contains("post tok-1"), "a sign-in posts whatever was posted before")
    }

    /// N-PF1 D3: the profile's re-entry forces a post and revokes the old grant right after, so a forced
    /// post waits for one in flight instead of being skipped.
    @MainActor
    func testAForcedPostWaitsForOneInFlight() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.log = []
        fake.now = fake.now.addingTimeInterval(PushRegistrar.repost + 1)
        fake.postDelay = 200_000_000
        let active = Task { await push.becameActive() }
        try? await Task.sleep(nanoseconds: 60_000_000)
        fake.postDelay = 0
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await active.value
        XCTAssertEqual(fake.log.filter { $0 == "post tok-1" }.count, 2, "the forced post is not skipped")
    }

    @MainActor
    func testAFailedPostIsTriedAgainAtTheNextMoment() async {
        let fake = Fake()
        fake.postOK = false
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: false)
        await push.apnsRegistered()
        fake.postOK = true
        fake.log = []
        await push.becameActive()
        XCTAssertTrue(fake.log.contains("post tok-1"))
    }

    @MainActor
    func testADelegateTokenIsPostedOnlyWhileSignedInAndOnlyWhenNew() async {
        let fake = Fake()
        let push = make(fake)
        await push.tokenRefreshed("tok-0")
        XCTAssertTrue(fake.log.isEmpty, "signed out")

        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.log = []
        await push.tokenRefreshed("tok-1")
        XCTAssertTrue(fake.log.isEmpty, "the token it already holds")
        await push.tokenRefreshed("tok-2")
        XCTAssertEqual(fake.log, ["post tok-2"])
    }

    @MainActor
    func testCerrarSesionDeletesWithTheSessionThenUnregistersAndForgets() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.log = []

        await push.sessionEnded(deleteWithSession: true)
        XCTAssertEqual(fake.log, ["delete tok-1", "unregister", "deleteToken"])
        XCTAssertFalse(push.pendingTokenDelete)
        XCTAssertNil(defaults.string(forKey: PushRegistrar.lastPostTokenKey))

        // The phase then becomes signed out: the steps do not run twice.
        await push.signedOut()
        XCTAssertEqual(fake.log, ["delete tok-1", "unregister", "deleteToken"])
    }

    @MainActor
    func testASessionTheServerEndedSkipsTheDeleteButStillUnregisters() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.log = []
        await push.signedOut()
        XCTAssertEqual(fake.log, ["unregister", "deleteToken"])
    }

    @MainActor
    func testAnOfflineTokenDeleteBlocksRegisteringUntilItSucceeds() async {
        let fake = Fake()
        let push = make(fake)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.apnsRegistered()
        fake.deleteFails = true
        await push.sessionEnded(deleteWithSession: true)
        XCTAssertTrue(push.pendingTokenDelete)

        // Someone else signs in while still offline: never registered with APNs.
        fake.log = []
        await push.sessionStarted(memberId: "m2", freshSignIn: true)
        await push.apnsRegistered()
        XCTAssertEqual(fake.log, ["deleteToken"])

        // Online again: the delete runs first, then the phone registers and posts under m2.
        fake.deleteFails = false
        fake.token = "tok-2"
        fake.log = []
        await push.becameActive()
        XCTAssertEqual(fake.log, ["deleteToken", "register", "fetch", "post tok-2"])
        XCTAssertFalse(push.pendingTokenDelete)
        XCTAssertEqual(defaults.string(forKey: PushRegistrar.lastPostMemberKey), "m2")
    }

    @MainActor
    func testTheInviteShowsBeforeAskingAndAhoraNoHidesItForThirtyDays() async {
        let fake = Fake()
        fake.status = .notDetermined
        let push = make(fake)
        XCTAssertFalse(push.showsInvite, "nothing until the status is read")
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        XCTAssertTrue(push.showsInvite)

        push.snoozeInvite()
        XCTAssertFalse(push.showsInvite)
        fake.now = fake.now.addingTimeInterval(PushRegistrar.snooze + 1)
        XCTAssertTrue(push.showsInvite)

        await push.requestPermission()
        XCTAssertEqual(push.authorization, .authorized)
        XCTAssertFalse(push.showsInvite)
        XCTAssertEqual(fake.log.suffix(2), ["prompt", "register"])
    }

    @MainActor
    func testProbarNotificacionKeepsTheAnswer() async {
        let fake = Fake()
        let push = make(fake)
        await push.test()
        XCTAssertEqual(push.testOutcome, .sent(1))
        XCTAssertFalse(push.testing)
    }
}

final class PushTestOutcomeTests: XCTestCase {
    private func outcome(_ status: Int, _ json: String) -> PushTestOutcome {
        PushTestOutcome.from(status: status, data: Data(json.utf8))
    }

    func testTheServersAnswersInWords() {
        XCTAssertEqual(outcome(200, #"{"ok":true,"sent":1,"failures":{}}"#), .sent(1))
        XCTAssertEqual(outcome(200, #"{"ok":true,"sent":1,"failures":{}}"#).copy.line, PushCopy.sent)

        let failed = outcome(200, #"{"ok":true,"sent":0,"failures":{"messaging/third-party-auth-error":1}}"#)
        XCTAssertEqual(failed, .notSent(problem: nil, codes: ["messaging/third-party-auth-error"]))
        XCTAssertEqual(failed.copy.line, PushCopy.notSent)
        XCTAssertEqual(failed.copy.detail, "messaging/third-party-auth-error")

        XCTAssertEqual(outcome(200, #"{"ok":false,"problem":"no_device"}"#).copy.line, PushCopy.noDevice)
        XCTAssertEqual(outcome(200, #"{"ok":false,"problem":"not_configured"}"#).copy.line, PushCopy.notConfigured)
        let other = outcome(200, #"{"ok":false,"problem":"not_production"}"#)
        XCTAssertEqual(other.copy.line, PushCopy.notSent)
        XCTAssertEqual(other.copy.detail, "not_production")

        XCTAssertEqual(outcome(503, "{}"), .failed)
        XCTAssertEqual(outcome(200, "no es json"), .failed)
    }
}

/// The app model holds a tap until it can open, and drops it when the phone is signed out (D7 «Tap»).
@MainActor
final class PushTapTests: XCTestCase {
    private func model() -> AppModel {
        AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(),
            transport: ScriptedTransport()
        )
    }

    func testATapWhileStartingIsHeldThenDroppedWhenNoOneIsSignedIn() async {
        let model = model()
        model.pushTapped(path: "/admin?panel=disponibilidad")
        XCTAssertEqual(model.pendingPushRoute, .adminAvailability)
        model.resolvePendingPushRoute()
        XCTAssertNil(model.pushTarget, "not signed in yet: nothing opens")

        await model.start()
        XCTAssertEqual(model.phase, .signedOut(notice: nil))
        XCTAssertNil(model.pendingPushRoute, "a session that never started drops the tap")

        model.pushTapped(path: "/?service=x")
        XCTAssertNil(model.pendingPushRoute, "signed out: a tap is stale")
        XCTAssertEqual(model.pushTargetTick, 0)
    }
}
