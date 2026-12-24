import AVFoundation
import UIKit
import XCTest
@testable import Backstage

/// The fixes of the Fable review 2026-12-23 that have logic of their own: the build header, the 426 «Actualiza
/// Backstage» state, the background time around token POSTs, one cleanup for every session end, and the small
/// pure rules (CDMX day labels, the year's empty line, audio interruptions, the screen kept on).

/// Records a handler's calls from any thread.
private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var entries: [String] = []

    func add(_ entry: String) { lock.withLock { entries.append(entry) } }
    var all: [String] { lock.withLock { entries } }
}

final class AppBuildTests: XCTestCase {
    func testEveryRequestCarriesTheBuildUnlessItAlreadyHasOne() {
        let request = URLRequest(url: URL(string: "https://owt-backstage.vercel.app/api/app/v1/me")!)
        XCTAssertEqual(AppBuild.stamp(request, build: "69").value(forHTTPHeaderField: "X-App-Build"), "69")
        XCTAssertNil(AppBuild.stamp(request, build: nil).value(forHTTPHeaderField: "X-App-Build"))
        XCTAssertNil(AppBuild.stamp(request, build: "").value(forHTTPHeaderField: "X-App-Build"))
        var already = request
        already.setValue("68.1", forHTTPHeaderField: "X-App-Build")
        XCTAssertEqual(AppBuild.stamp(already, build: "69").value(forHTTPHeaderField: "X-App-Build"), "68.1")
    }
}

final class UpgradeRequiredTests: XCTestCase {
    private let config = AppConfig(origin: "https://owt-backstage.vercel.app")
    private static let words = "Hay una versión nueva de Backstage. Actualízala para seguir usándola."
    private static let refusal = #"{"error":"Hay una versión nueva de Backstage. Actualízala para seguir usándola.","code":"upgrade_required"}"#

    private func fresh() -> TokenSet {
        TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))
    }

    func testOnlyTheServersOwnRefusalCounts() {
        XCTAssertEqual(UpgradeRequired.message(status: 426, data: Data(Self.refusal.utf8)), Self.words)
        XCTAssertEqual(
            UpgradeRequired.message(status: 426, data: Data(#"{"code":"upgrade_required"}"#.utf8)),
            UpgradeRequired.fallbackMessage
        )
        XCTAssertNil(UpgradeRequired.message(status: 426, data: Data("<html>".utf8)), "a 426 without the code")
        XCTAssertNil(UpgradeRequired.message(status: 400, data: Data(Self.refusal.utf8)))
    }

    func testAReadAndAWriteThrowItTellTheGateAndKeepTheSession() async throws {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 426, json: Self.refusal))
        transport.enqueue("/api/app/v1/me/push-test", .init(status: 426, json: Self.refusal))
        let store = MemoryTokenStore(fresh())
        let authority = SessionAuthority(config: config, store: store, transport: transport)
        let gate = UpgradeGate()
        let told = Recorder()
        gate.onRequired { told.add($0) }
        let api = APIClient(config: config, authority: authority, transport: transport, upgradeGate: gate)

        do {
            _ = try await api.me()
            XCTFail("expected the upgrade refusal")
        } catch {
            XCTAssertEqual(error as? APIError, .upgradeRequired(Self.words))
        }
        do {
            _ = try await api.send("/api/app/v1/me/push-test", method: "POST", body: nil)
            XCTFail("expected the upgrade refusal")
        } catch {
            XCTAssertEqual(error as? APIError, .upgradeRequired(Self.words))
        }
        XCTAssertEqual(told.all, [Self.words, Self.words])
        XCTAssertEqual(try store.load()?.refreshToken, "r1", "a 426 never ends the session")
    }

    @MainActor
    func testTheAppShowsTheUpdateScreenAndKeepsEverything() async throws {
        let cache = MemoryLaunchCache()
        let meJSON = #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#
        cache.saveMe(Data(meJSON.utf8), memberId: "m1")
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 426, json: Self.refusal))
        let store = MemoryTokenStore(fresh())
        let model = AppModel(config: config, store: store, transport: transport, launchCache: cache)

        await model.start()

        XCTAssertEqual(model.upgradeRequired, Self.words)
        guard case .signedIn(let me) = model.phase else { return XCTFail("still signed in, got \(model.phase)") }
        XCTAssertEqual(me.id, "m1")
        XCTAssertNotNil(try store.load(), "the tokens stay")
        XCTAssertEqual(cache.load()?.me.id, "m1", "the phone's copy stays")
    }
}

final class BackgroundGraceTests: XCTestCase {
    private let config = AppConfig(origin: "https://owt-backstage.vercel.app")
    private let tokenPath = "/api/app/v1/auth/token"

    private func stale() -> TokenSet {
        TokenSet(accessToken: "a0", refreshToken: "r0", accessExpiresAt: Date().addingTimeInterval(-10))
    }

    private func recording(_ log: Recorder) -> BackgroundGrace {
        BackgroundGrace {
            log.add("begin")
            return BackgroundGrace.Held { log.add("end") }
        }
    }

    func testARefreshHoldsBackgroundTimeUntilItsAnswerIsStored() async throws {
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 200, json: #"{"access_token":"a1","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"#))
        let store = MemoryTokenStore(stale())
        let log = Recorder()
        let authority = SessionAuthority(config: config, store: store, transport: transport, backgroundGrace: recording(log))

        let token = try await authority.accessToken()

        XCTAssertEqual(token, "a1")
        XCTAssertEqual(log.all, ["begin", "end"])
        XCTAssertEqual(try store.load()?.refreshToken, "r1")
    }

    func testAFailedRefreshStillGivesTheTimeBack() async {
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant"}"#))
        let log = Recorder()
        let authority = SessionAuthority(config: config, store: MemoryTokenStore(stale()), transport: transport, backgroundGrace: recording(log))
        do {
            _ = try await authority.accessToken()
            XCTFail("expected the session to end")
        } catch {
            XCTAssertEqual(error as? SessionError, .signedOut)
        }
        XCTAssertEqual(log.all, ["begin", "end"])
    }

    func testALostConnectionStillGivesTheTimeBack() async {
        // Unscripted: the transport answers as a lost connection.
        let log = Recorder()
        let authority = SessionAuthority(
            config: config, store: MemoryTokenStore(stale()), transport: ScriptedTransport(), backgroundGrace: recording(log)
        )
        do {
            _ = try await authority.accessToken()
            XCTFail("expected no connection")
        } catch {
            XCTAssertEqual(error as? SessionError, .network)
        }
        XCTAssertEqual(log.all, ["begin", "end"])
    }
}

/// Every session end forgets the same things (`AppModel.forgetPerson`).
@MainActor
final class SessionEndCleanupTests: XCTestCase {
    func testASessionTheServerEndedForgetsWhatSigningOutForgets() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"admin","ministries":["worship"]}"#))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: #"{"today":"2026-12-20","services":[]}"#))
        transport.enqueue("/api/app/v1/admin/proposals", .init(status: 200, json: #"{"proposals":[]}"#))
        let model = AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport
        )
        await model.start()
        XCTAssertEqual(model.adminProposals, .loaded([]))

        // The access token is refused, and so is the refresh: the server ended the session.
        transport.enqueue("/api/app/v1/services", .init(status: 401, json: #"{"error":"invalid_token"}"#))
        transport.enqueue("/api/app/v1/auth/token", .init(status: 400, json: #"{"error":"invalid_grant"}"#))
        await model.loadServices()

        XCTAssertEqual(model.phase, .signedOut(notice: nil))
        XCTAssertEqual(model.adminProposals, .idle, "the admin's proposals go with the session, as on «Cerrar sesión»")
        XCTAssertEqual(model.catalogue, .idle)
        XCTAssertEqual(model.services, .loading)
        XCTAssertNil(model.banner)
    }
}

@MainActor
final class FableReviewRulesTests: XCTestCase {
    func testTheEmptySongsLineNamesTheSummarysYear() {
        XCTAssertEqual(YearSummaryCopy.noSongs(2026), "Aún no hay setlists en 2026.")
    }

    func testAMessagesDayIsMexicoCitysNotUTCs() {
        // 03:30 UTC on the 14th is 21:30 on the 13th in Mexico City.
        XCTAssertEqual(ActivityClock.noticeDay("2026-12-14T03:30:00Z"), "13 dic")
        XCTAssertEqual(ActivityClock.noticeDay("2026-12-14T18:00:00.000Z"), "14 dic")
        XCTAssertNil(ActivityClock.noticeDay("2026-12-14"), "a bare date is not an instant")
        XCTAssertNil(ActivityClock.noticeDay(nil))
    }

    func testAnInterruptionPausesAndResumesOnlyWhenTheMixWasWanted() {
        let began = AVAudioSession.InterruptionType.began.rawValue
        let ended = AVAudioSession.InterruptionType.ended.rawValue
        let resume = AVAudioSession.InterruptionOptions.shouldResume.rawValue
        XCTAssertEqual(MixPlayer.interruptionAction(typeRaw: began, optionsRaw: nil, wantedPlaying: true), .pause)
        XCTAssertEqual(MixPlayer.interruptionAction(typeRaw: ended, optionsRaw: resume, wantedPlaying: true), .resume)
        XCTAssertEqual(MixPlayer.interruptionAction(typeRaw: ended, optionsRaw: resume, wantedPlaying: false), .stayPaused)
        XCTAssertEqual(MixPlayer.interruptionAction(typeRaw: ended, optionsRaw: 0, wantedPlaying: true), .stayPaused)
        XCTAssertEqual(MixPlayer.interruptionAction(typeRaw: nil, optionsRaw: nil, wantedPlaying: true), .ignore)
    }

    func testUnpluggingHeadphonesPausesButOtherRouteChangesDoNot() {
        let gone = AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
        let added = AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue
        XCTAssertTrue(MixPlayer.routeChangePauses(reasonRaw: gone, previousOutputs: [.headphones]))
        XCTAssertTrue(MixPlayer.routeChangePauses(reasonRaw: gone, previousOutputs: [.bluetoothA2DP]))
        XCTAssertFalse(MixPlayer.routeChangePauses(reasonRaw: gone, previousOutputs: [.builtInSpeaker]))
        XCTAssertFalse(MixPlayer.routeChangePauses(reasonRaw: added, previousOutputs: [.headphones]))
        XCTAssertFalse(MixPlayer.routeChangePauses(reasonRaw: nil, previousOutputs: [.headphones]))
    }

    func testTheScreenStaysOnUntilTheLastSongPageGoes() {
        let before = ScreenAwake.holders
        ScreenAwake.hold()
        ScreenAwake.hold()
        ScreenAwake.release()
        XCTAssertTrue(UIApplication.shared.isIdleTimerDisabled)
        ScreenAwake.release()
        XCTAssertEqual(ScreenAwake.holders, before)
        if before == 0 { XCTAssertFalse(UIApplication.shared.isIdleTimerDisabled) }
    }
}
