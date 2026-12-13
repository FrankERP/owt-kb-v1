import XCTest
@testable import Backstage

/// Opening with no signal (Frank 2026-12-13): the phone keeps the last `me` and services, a launch shows them at
/// once and says «Sin conexión» when the reads cannot land, and the app reads again when a connection comes back.
/// `ScriptedTransport` answers an unscripted path as a lost connection, so «no replies» is «no signal».
@MainActor
final class OfflineLaunchTests: XCTestCase {
    private let config = AppConfig(origin: "https://owt-backstage.vercel.app")

    private static let meJSON = #"{"id":"m1","name":"Francisco","alias":"Frank","photoUrl":null,"role":"member","ministries":["worship"]}"#
    private static let otherJSON = #"{"id":"m2","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#

    private static func servicesJSON(today: String, dates: [String]) -> String {
        let services = dates.map { date in
            #"{"id":"sun-\#(date)","kind":"sunday","date":"\#(date)","time":"11:00","title":"Domingo","worshipNight":false,"seated":true,"mySeats":["Keys"],"sections":[],"songs":[],"teamNotes":null,"pastorMessage":null}"#
        }
        return #"{"today":"\#(today)","services":[\#(services.joined(separator: ","))]}"#
    }

    private func freshTokens() -> MemoryTokenStore {
        MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600)))
    }

    /// A copy kept by an earlier launch: `me`, and services read `savedAt`, starting on the phone's today.
    private func kept(savedAt: Date = Date().addingTimeInterval(-7200)) -> MemoryLaunchCache {
        let cache = MemoryLaunchCache()
        let today = JovenesController.cdmxDay(Date())
        cache.saveMe(Data(Self.meJSON.utf8), memberId: "m1")
        cache.saveServices(Data(Self.servicesJSON(today: today, dates: [today, "2099-01-04"]).utf8), memberId: "m1", at: savedAt)
        return cache
    }

    // MARK: The launch

    func testAKeptCopyOpensWithNoSignalAndSaysSo() async throws {
        let savedAt = Date().addingTimeInterval(-7200)
        let model = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport(), launchCache: kept(savedAt: savedAt))
        await model.start()
        guard case .signedIn(let me) = model.phase else { return XCTFail("the app must open with the kept copy, got \(model.phase)") }
        XCTAssertEqual(me.id, "m1")
        guard case .loaded(_, let services) = model.services else { return XCTFail("the kept services must show") }
        XCTAssertEqual(services.map(\.date).last, "2099-01-04")
        XCTAssertEqual(model.connection, .offline(shownSince: savedAt))
        XCTAssertNil(model.banner, "no connection is the strip, never the banner")
    }

    func testWithNothingKeptTheLaunchStillOffersARetry() async {
        let model = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport())
        await model.start()
        XCTAssertEqual(model.phase, .offline)
    }

    func testAReadIsKeptAndTheNextLaunchWithNoSignalShowsIt() async throws {
        let cache = MemoryLaunchCache()
        let online = ScriptedTransport()
        let today = JovenesController.cdmxDay(Date())
        online.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        online.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(today: today, dates: ["2099-02-01"])))
        let first = AppModel(config: config, store: freshTokens(), transport: online, launchCache: cache)
        await first.start()
        XCTAssertEqual(first.connection, .online)

        let second = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport(), launchCache: cache)
        await second.start()
        guard case .loaded(_, let services) = second.services else { return XCTFail("the copy from the first launch must show") }
        XCTAssertEqual(services.map(\.id), ["sun-2099-02-01"])
        guard case .offline(let since) = second.connection else { return XCTFail("expected offline") }
        XCTAssertNotNil(since)
    }

    func testTheLaunchReadsUseAShortTimeout() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(today: "2026-12-13", dates: [])))
        let model = AppModel(config: config, store: freshTokens(), transport: transport)
        await model.start()
        XCTAssertEqual(transport.requests(to: "/api/app/v1/me").first?.timeoutInterval, APIClient.launchTimeout)
        XCTAssertEqual(transport.requests(to: "/api/app/v1/services").first?.timeoutInterval, APIClient.launchTimeout)
    }

    func testANotInWorshipAnswerIsKeptAsSuch() async {
        let cache = MemoryLaunchCache()
        let online = ScriptedTransport()
        online.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        online.enqueue("/api/app/v1/services", .init(status: 403, json: #"{"error":"forbidden"}"#))
        await AppModel(config: config, store: freshTokens(), transport: online, launchCache: cache).start()

        let offline = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport(), launchCache: cache)
        await offline.start()
        XCTAssertEqual(offline.services, .notInWorship)
    }

    func testAKeptPersonWithoutServicesGetsARetryNotASpinner() async {
        let cache = MemoryLaunchCache()
        cache.saveMe(Data(Self.meJSON.utf8), memberId: "m1")
        let model = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport(), launchCache: cache)
        await model.start()
        guard case .signedIn = model.phase else { return XCTFail("the kept person must open, got \(model.phase)") }
        guard case .failed = model.services else { return XCTFail("Inicio must offer a retry, got \(model.services)") }
        XCTAssertEqual(model.connection, .offline(shownSince: nil))
    }

    // MARK: Coming back

    func testAConnectionComingBackReadsAgainAndTakesTheStripAway() async throws {
        let transport = ScriptedTransport()
        let model = AppModel(config: config, store: freshTokens(), transport: transport, launchCache: kept())
        await model.start()
        guard case .offline = model.connection else { return XCTFail("expected offline") }

        transport.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(today: "2026-12-13", dates: ["2099-03-01"])))
        await model.connectivityChanged(true)
        XCTAssertEqual(model.connection, .online)
        guard case .loaded(_, let services) = model.services else { return XCTFail("the fresh list must show") }
        XCTAssertEqual(services.map(\.id), ["sun-2099-03-01"])
    }

    func testTheNoPathSignShowsTheStripAtOnce() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(today: "2026-12-13", dates: ["2099-03-01"])))
        let model = AppModel(config: config, store: freshTokens(), transport: transport)
        await model.start()
        XCTAssertEqual(model.connection, .online)
        await model.connectivityChanged(false)
        guard case .offline(let since) = model.connection else { return XCTFail("expected offline") }
        XCTAssertNotNil(since, "the list on screen was read this run")
    }

    func testComingBackToTheAppWhileOfflineReadsAgain() async {
        let transport = ScriptedTransport()
        let model = AppModel(config: config, store: freshTokens(), transport: transport, launchCache: kept())
        await model.start()
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(today: "2026-12-13", dates: [])))
        await model.refreshIfStale()
        XCTAssertEqual(model.connection, .online)
        XCTAssertEqual(transport.requests(to: "/api/app/v1/me").count, 2)
    }

    // MARK: What is kept

    func testSigningOutForgetsTheCopy() async {
        let cache = kept()
        let model = AppModel(config: config, store: freshTokens(), transport: ScriptedTransport(), launchCache: cache)
        await model.start()
        await model.signOut()
        XCTAssertNil(cache.load())
        XCTAssertEqual(model.connection, .online)
    }

    func testAnEndedSessionForgetsTheCopy() async {
        let cache = kept()
        let transport = ScriptedTransport()
        // The access token is refused, and so is the refresh: the server ended the session.
        transport.enqueue("/api/app/v1/me", .init(status: 401, json: #"{"error":"invalid_token"}"#))
        transport.enqueue("/api/app/v1/auth/token", .init(status: 400, json: #"{"error":"invalid_grant"}"#))
        let model = AppModel(config: config, store: freshTokens(), transport: transport, launchCache: cache)
        await model.start()
        guard case .signedOut = model.phase else { return XCTFail("expected the sign-in screen, got \(model.phase)") }
        XCTAssertNil(cache.load())
    }

    func testAnotherPersonsMeDropsTheServicesKept() {
        let cache = kept()
        cache.saveMe(Data(Self.otherJSON.utf8), memberId: "m2")
        let snapshot = cache.load()
        XCTAssertEqual(snapshot?.me.id, "m2")
        XCTAssertNil(snapshot?.services)
        // Services never land on a copy kept for someone else.
        cache.saveServices(Data(Self.servicesJSON(today: "2026-12-13", dates: []).utf8), memberId: "m1", at: Date())
        XCTAssertNil(cache.load()?.services)
    }

    func testTheFileCopyRoundTripsAndClears() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let cache = FileLaunchCache(directory: folder)
        XCTAssertNil(cache.load())
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        cache.saveMe(Data(Self.meJSON.utf8), memberId: "m1")
        cache.saveServices(Data(Self.servicesJSON(today: "2026-12-13", dates: ["2026-12-13"]).utf8), memberId: "m1", at: at)
        let again = FileLaunchCache(directory: folder).load()
        XCTAssertEqual(again?.me.id, "m1")
        XCTAssertEqual(again?.services?.services.count, 1)
        XCTAssertEqual(again?.servicesSavedAt, at)
        cache.clear()
        XCTAssertNil(FileLaunchCache(directory: folder).load())
    }

    func testAKeptListStartsFromThePhonesToday() throws {
        let services = try JSONDecoder().decode(
            ServicesResponse.self,
            from: Data(Self.servicesJSON(today: "2026-12-10", dates: ["2026-12-10", "2026-12-13", "2026-12-20"]).utf8)
        )
        let me = try JSONDecoder().decode(Me.self, from: Data(Self.meJSON.utf8))
        let snapshot = LaunchSnapshot(me: me, services: services, notInWorship: false, servicesSavedAt: nil)
        let later = try XCTUnwrap(snapshot.shownServices(today: "2026-12-13"))
        XCTAssertEqual(later.today, "2026-12-13", "a list kept days ago counts down from today")
        XCTAssertEqual(later.services.map(\.date), ["2026-12-13", "2026-12-20"], "services that passed are gone")
        // A phone whose clock is behind the server never moves «today» back.
        XCTAssertEqual(snapshot.shownServices(today: "2026-12-09")?.today, "2026-12-10")
    }

    // MARK: The words

    func testTheStripSaysHowOldWhatShowsIs() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(OfflineCopy.ago(now.addingTimeInterval(-20), now: now), "hace un momento")
        XCTAssertEqual(OfflineCopy.ago(now.addingTimeInterval(-5 * 60), now: now), "hace 5 min")
        XCTAssertEqual(OfflineCopy.ago(now.addingTimeInterval(-2 * 3600), now: now), "hace 2 h")
        XCTAssertEqual(OfflineCopy.ago(now.addingTimeInterval(-30 * 3600), now: now), "hace 1 día")
        XCTAssertEqual(OfflineCopy.ago(now.addingTimeInterval(-80 * 3600), now: now), "hace 3 días")
        XCTAssertEqual(OfflineCopy.detail(shownSince: now.addingTimeInterval(-2 * 3600), now: now), "Mostrando lo guardado hace 2 h")
        XCTAssertEqual(OfflineCopy.detail(shownSince: nil, now: now), OfflineCopy.nothingShown)
    }
}
