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
        XCTAssertEqual(PushRoute.from("/?service=role-2&song=rio-adentro&place=2"), .song(roleId: "role-2", slug: "rio-adentro", place: 2))
        XCTAssertEqual(PushRoute.from("/?service=role-2&song=rio-adentro&place=x"), .song(roleId: "role-2", slug: "rio-adentro", place: nil))
        XCTAssertEqual(PushRoute.from("/?service=role-2&song="), .service(roleId: "role-2"))
        XCTAssertEqual(PushRoute.from("/jovenes/reunion/abc123"), .jovenesMeeting(token: "abc123"))
        for other in [
            nil, "", "/", "/me", "/me/propose", "/me/propose/", "/?service=", "/otra", "https://x.y/z",
            "/jovenes", "/jovenes/reunion", "/jovenes/reunion/", "/jovenes/calendario",
        ] as [String?] {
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

    /// A song touched on the Setlist widget, which may have been drawn before the set changed: the row it was on, the same
    /// song wherever it is now, its service, and Inicio when the service is no longer listed.
    func testASongOpensInsideItsService() {
        func song(_ slug: String?, _ key: String) -> AppSong {
            AppSong(
                id: slug, slug: slug, title: slug ?? "Sin canción", author: nil, key: key, songKey: key, bpm: nil, timeSig: nil, cover: nil,
                coverLarge: nil, medley: nil, leads: []
            )
        }
        let sung = AppService(
            id: "a", kind: .sunday, date: "2026-12-13", time: "11:00", title: "Domingo", worshipNight: false, seated: true, mySeats: ["Keys"],
            sections: [], songs: [song("uno", "A"), song(nil, "B"), song("dos", "C"), song("uno", "D")], teamNotes: nil, pastorMessage: nil
        )
        func opens(_ role: String, _ slug: String, _ place: Int?) -> PushTarget {
            PushRoute.song(roleId: role, slug: slug, place: place).target(managesAdmin: false, services: [sung])
        }
        XCTAssertEqual(opens("a", "uno", 0), .song(sung, row: 0))
        XCTAssertEqual(opens("a", "uno", 3), .song(sung, row: 3), "sung twice, the one that was touched")
        XCTAssertEqual(opens("a", "dos", 0), .song(sung, row: 2), "it moved")
        XCTAssertEqual(opens("a", "uno", 9), .song(sung, row: 0))
        XCTAssertEqual(opens("a", "quitada", 2), .service(sung))
        XCTAssertEqual(opens("gone", "uno", 0), .home)
        let target = opens("a", "uno", 0)
        XCTAssertEqual(target.serviceId, "a")
        XCTAssertFalse(target.isAdmin || target.isJovenes)
        XCTAssertTrue(PushRoute.song(roleId: "a", slug: "uno", place: 0).needsServicesRead(loaded: nil))
    }

    /// Fable review 2026-12-23: a Jóvenes meeting opens in Jóvenes for someone who has it, Inicio otherwise.
    func testAJovenesMeetingOpensOnlyForSomeoneInJovenes() {
        let route = PushRoute.jovenesMeeting(token: "t1")
        XCTAssertEqual(route.target(managesAdmin: false, services: [], hasJovenes: true), .jovenesMeeting(token: "t1"))
        XCTAssertEqual(route.target(managesAdmin: true, services: [], hasJovenes: false), .home)
        XCTAssertTrue(PushTarget.jovenesMeeting(token: "t1").isJovenes)
        XCTAssertFalse(PushTarget.jovenesMeeting(token: "t1").isAdmin)
        XCTAssertFalse(PushTarget.home.isJovenes)
    }

    /// Only a category or a title that names one part for certain marks it, and only on the screen that has it.
    func testTheNoticeNamesThePartThatChanged() {
        let one = service("a", canPropose: true)
        func part(_ kind: String?, _ title: String?, _ target: PushTarget) -> ArrivalPart? {
            ArrivalPart.of(kind: kind, title: title, target: target)
        }
        XCTAssertEqual(part("setlist", "Cambió el setlist", .service(one)), .setlist)
        XCTAssertEqual(part("setlist", nil, .service(one)), .setlist)
        XCTAssertEqual(part("assignments", "Mensaje del pastor", .service(one)), .notes)
        XCTAssertEqual(part("assignments", "Mensaje para el equipo", .service(one)), .notes)
        XCTAssertEqual(part("assignments", "Cambió tu servicio", .service(one)), .head)
        XCTAssertNil(part("assignments", "Te toca", .service(one)))
        XCTAssertEqual(part("proposals", "Cambios solicitados", .proposal(one)), .review)
        XCTAssertNil(part("proposals", "Propuesta reabierta", .proposal(one)), "it may have come with no note")
        // No longer a lead: the proposal's notice opened the service's page, which has no review.
        XCTAssertNil(part("proposals", "Cambios solicitados", .service(one)))
        XCTAssertNil(part("setlist", "Cambió el setlist", .home))
        XCTAssertNil(part(nil, nil, .service(one)))
    }

    /// Fable review 2026-12-23: only a service the list does not hold makes a tap read the services again.
    func testOnlyAnUnlistedServiceNeedsAServicesRead() {
        let listed = [service("a"), service("b")]
        XCTAssertFalse(PushRoute.home.needsServicesRead(loaded: nil))
        XCTAssertFalse(PushRoute.admin.needsServicesRead(loaded: nil))
        XCTAssertFalse(PushRoute.adminAvailability.needsServicesRead(loaded: listed))
        XCTAssertFalse(PushRoute.jovenesMeeting(token: "t").needsServicesRead(loaded: nil))
        XCTAssertFalse(PushRoute.service(roleId: "a").needsServicesRead(loaded: listed))
        XCTAssertFalse(PushRoute.proposal(roleId: "b").needsServicesRead(loaded: listed))
        XCTAssertTrue(PushRoute.service(roleId: "new").needsServicesRead(loaded: listed))
        XCTAssertTrue(PushRoute.proposal(roleId: "a").needsServicesRead(loaded: nil), "no list yet")
    }

    /// Fable review 2026-12-23: the Jóvenes screen opens a listed meeting, else its first page, and waits for the list.
    @MainActor
    func testTheJovenesScreenOpensAListedMeetingElseItsFirstPage() throws {
        let body = try JovenesTests.goldenBody()
        let token = try XCTUnwrap(body.meetings.first?.token)
        XCTAssertEqual(JovenesPushOpen.decide(token: token, phase: .loading, current: []), .wait)
        XCTAssertEqual(
            JovenesPushOpen.decide(token: token, phase: .loaded(body), current: [.calendar]),
            .open([.meeting(JovenesMeetingRoute(token: token))])
        )
        XCTAssertEqual(JovenesPushOpen.decide(token: "not-listed", phase: .loaded(body), current: [.calendar]), .open([]))
        XCTAssertEqual(JovenesPushOpen.decide(token: token, phase: .failed, current: [.calendar]), .open([]))
        XCTAssertEqual(
            JovenesPushOpen.decide(token: token, phase: .loaded(body), current: [.meeting(JovenesMeetingRoute(token: token, part: "x"))]),
            .leave,
            "the meeting already showing keeps its open form"
        )
        XCTAssertEqual(JovenesPushOpen.decide(token: token, phase: .loaded(body), current: [.planner]), .leave, "the planner keeps its work")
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

    /// Fable review 2026-12-23: a signed-out phone keeps no one's notices in Notification Center.
    @MainActor
    func testSigningOutClearsTheDeliveredNotices() async {
        let fake = Fake()
        var calls = fake.calls()
        var cleared = 0
        calls.removeDelivered = { cleared += 1 }
        let push = PushRegistrar(calls: calls, defaults: defaults)
        await push.sessionStarted(memberId: "m1", freshSignIn: true)
        await push.sessionEnded(deleteWithSession: true)
        XCTAssertEqual(cleared, 1)
        await push.signedOut()
        XCTAssertEqual(cleared, 1, "the steps run once per session end")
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

    /// Fable review 2026-12-23: a tap the loaded list already answers opens at once, with no new services read.
    func testATapTheListAnswersOpensWithoutReadingTheServicesAgain() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: #"{"today":"2026-12-20","services":[{"id":"s1","kind":"sunday","date":"2026-12-27","time":"11:00","title":"Domingo","worshipNight":false,"seated":true,"mySeats":[],"sections":[],"songs":[],"teamNotes":null,"pastorMessage":null}]}"#))
        let model = AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport
        )
        await model.start()
        guard case .signedIn = model.phase else { return XCTFail("expected a session, got \(model.phase)") }
        let reads = transport.requests(to: "/api/app/v1/services").count

        model.pushTapped(path: "/?service=s1")
        guard case .service(let opened)? = model.pushTarget else { return XCTFail("the listed service opens at once") }
        XCTAssertEqual(opened.id, "s1")
        _ = model.consumePushTarget()

        model.pushTapped(path: "/admin")
        XCTAssertEqual(model.pushTarget, .home, "not an admin: Inicio, at once")
        XCTAssertEqual(transport.requests(to: "/api/app/v1/services").count, reads, "no new services read")
    }

    /// What changed is marked once, on its own service, and the list behind it is read again.
    func testAnArrivalIsTakenOnceByItsOwnService() async {
        let transport = ScriptedTransport()
        let list = #"{"today":"2026-12-20","services":[{"id":"s1","kind":"sunday","date":"2026-12-27","time":"11:00","title":"Domingo","worshipNight":false,"seated":true,"mySeats":[],"sections":[],"songs":[],"teamNotes":null,"pastorMessage":null}]}"#
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: list))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: list))
        let model = AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport
        )
        await model.start()
        guard case .signedIn = model.phase else { return XCTFail("expected a session, got \(model.phase)") }

        model.pushTapped(path: "/?service=s1", kind: "setlist")
        XCTAssertNil(model.takeArrival(among: [.setlist], serviceId: "s2"), "another service's page")
        XCTAssertNil(model.takeArrival(among: [.head, .notes], serviceId: "s1"), "a part not on screen yet")
        XCTAssertEqual(model.takeArrival(among: [.head, .setlist], serviceId: "s1"), .setlist)
        XCTAssertNil(model.takeArrival(among: [.setlist], serviceId: "s1"), "once")

        model.pushTapped(path: "/?service=s1", kind: "setlist")
        model.forgetArrival()
        XCTAssertNil(model.takeArrival(among: [.setlist], serviceId: "s1"))
        model.pushTapped(path: "/?service=s1", kind: "setlist")
        model.pushTapped(path: "/?service=s1", kind: "assignments")
        XCTAssertNil(model.takeArrival(among: [.setlist], serviceId: "s1"), "the latest tap wins")
    }
}
