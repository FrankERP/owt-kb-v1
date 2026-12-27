import XCTest
import SwiftUI
import UIKit
@testable import Backstage

private func contractFixture(_ name: String) throws -> Data {
    let native = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // BackstageTests
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // native
    return try Data(contentsOf: native.appendingPathComponent("contract").appendingPathComponent(name))
}

/// N-PF1 («Tu perfil»): every answer the phone decodes against the golden the server suite rebuilds
/// (`native/contract/profile-bodies.json`, D10), the email rows' mirror (A12), the theme and text size
/// mapping (D7), the store's optimistic rules, and the photo's shape (D5).
final class ProfileContractTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("profile-bodies.json")) as? [String: Any])
    }

    private func answer(_ key: String) throws -> (status: Int, body: Data) {
        let answers = try XCTUnwrap(contract["answers"] as? [String: Any])
        let entry = try XCTUnwrap(answers[key] as? [String: Any], key)
        let status = try XCTUnwrap(entry["status"] as? Int)
        let body = try JSONSerialization.data(withJSONObject: try XCTUnwrap(entry["body"]))
        return (status, body)
    }

    func testSettingsDecodeFromTheGolden() throws {
        let (status, body) = try answer("settings")
        XCTAssertEqual(status, 200)
        let settings = try JSONDecoder().decode(ProfileSettings.self, from: body)
        XCTAssertEqual(settings.name, "Anel Luján")
        XCTAssertEqual(settings.alias, "Anel")
        XCTAssertEqual(settings.email, "anel@example.com")
        XCTAssertEqual(settings.photoUrl, "https://cdn.example.test/anel.jpg")
        XCTAssertTrue(settings.hasPassword)
        XCTAssertEqual(settings.themePref, .dark)
        XCTAssertEqual(settings.emailPrefs["emailAssigned"], false)
        XCTAssertEqual(settings.emailPrefs["emailSetlist"], true)
        guard case .ready(let urls, let preview, let intro)? = settings.calendar else { return XCTFail("calendar") }
        XCTAssertFalse(preview)
        XCTAssertTrue(urls.webcalMine.hasPrefix("webcal://"))
        XCTAssertTrue(urls.googleAll.hasPrefix("https://calendar.google.com/"))
        XCTAssertEqual(intro?.hasPrefix("Suscríbete"), true)
        XCTAssertEqual(settings.devices?.count, 2)
        XCTAssertEqual(settings.currentDeviceId, "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962")
        XCTAssertNil(settings.devices?[0].lastUsedAt)
        XCTAssertTrue(settings.recentSignIn)
        XCTAssertNotNil(settings.recentUntilDate)
    }

    func testAMissingDeviceListAndAnUnknownThemeReadSafely() throws {
        let json = #"{"hasPassword":false,"themePref":"sepia","emailPrefs":{},"calendar":{"kind":"unavailable","message":"Solo alabanza."},"devices":null,"recentSignIn":false,"recentUntil":null}"#
        let settings = try JSONDecoder().decode(ProfileSettings.self, from: Data(json.utf8))
        XCTAssertEqual(settings.themePref, .system)
        XCTAssertNil(settings.devices, "a failed list is «no se pudo cargar», never «no devices»")
        XCTAssertEqual(settings.calendar, .unavailable(message: "Solo alabanza."))
        XCTAssertNil(settings.recentUntilDate)
    }

    func testWriteAnswersDecode() throws {
        let profile = try answer("profile")
        XCTAssertEqual(
            ProfileWrite<ProfileAnswer>.from(status: profile.status, data: profile.body) { try? JSONDecoder().decode(ProfileAnswer.self, from: $0) },
            .saved(ProfileAnswer(alias: "Anel", email: "anel@example.com"))
        )
        let prefs = try answer("emailPrefs")
        guard case .saved(let stored) = ProfileWrite<[String: Bool]>.from(status: prefs.status, data: prefs.body, decode: {
            try? JSONDecoder().decode([String: Bool].self, from: $0)
        }) else { return XCTFail("prefs") }
        XCTAssertEqual(stored.count, 5)
        let theme = try answer("theme")
        XCTAssertEqual(
            ProfileWrite<ThemePref>.from(status: theme.status, data: theme.body) { data in
                (try? JSONDecoder().decode(ThemeAnswer.self, from: data)).map { ThemePref(raw: $0.themePref) }
            },
            .saved(.light)
        )
        let feed = try answer("feed")
        let rotated = ProfileWrite<CalendarFeed>.from(status: feed.status, data: feed.body) {
            try? JSONDecoder().decode(CalendarFeed.self, from: $0)
        }
        guard case .saved(let answer) = rotated, case .ready(_, let preview, let intro) = answer else { return XCTFail("feed") }
        XCTAssertFalse(preview)
        XCTAssertEqual(intro?.hasPrefix("Suscríbete"), true, "the new links keep their sentence")
    }

    func testReauthAndRefusalsAreTold() throws {
        let reauth = try answer("reauth")
        XCTAssertEqual(ProfileWrite<Done>.from(status: reauth.status, data: reauth.body) { _ in Done() }, .reauthRequired)
        let own = try answer("ownRevoke")
        XCTAssertEqual(
            ProfileWrite<Done>.from(status: own.status, data: own.body) { _ in Done() },
            .refused("Para salir de este iPhone usa «Cerrar sesión».")
        )
        let refusals = try XCTUnwrap(contract["refusals"] as? [String: Any])
        let password = try XCTUnwrap(refusals["password"] as? [String: String])
        let tooMany = try XCTUnwrap(password["tooMany"])
        let body = try JSONSerialization.data(withJSONObject: ["error": tooMany])
        XCTAssertEqual(ProfileWrite<Done>.from(status: 429, data: body) { _ in Done() }, .refused(tooMany))
        // ADR-0109: the server says why a new password is refused, and every installed build shows it.
        let leaked = try XCTUnwrap(password["leaked"])
        let leakedBody = try JSONSerialization.data(withJSONObject: ["error": leaked])
        XCTAssertEqual(ProfileWrite<Done>.from(status: 400, data: leakedBody) { _ in Done() }, .refused(leaked))
        XCTAssertEqual(ProfileWrite<Done>.from(status: 500, data: Data("{}".utf8)) { _ in Done() }, .failed)
        XCTAssertEqual(ProfileWrite<Done>.from(status: 403, data: Data("{}".utf8)) { _ in Done() }, .failed, "a 403 that is not reauth is no reauth")
    }

    func testEmailRowsMirrorTheGolden() throws {
        let rows = try XCTUnwrap(contract["emailRows"] as? [[String: Any]])
        XCTAssertEqual(rows.count, EmailPrefRow.all.count)
        for (golden, mirror) in zip(rows, EmailPrefRow.all) {
            XCTAssertEqual(golden["field"] as? String, mirror.field)
            XCTAssertEqual(golden["label"] as? String, mirror.label)
            XCTAssertEqual(golden["hint"] as? String, mirror.hint)
            XCTAssertEqual(golden["adminOnly"] as? Bool, mirror.adminOnly)
        }
        XCTAssertEqual(EmailPrefRow.visible(role: "member").map(\.field).contains("emailProposals"), false)
        XCTAssertEqual(EmailPrefRow.visible(role: "admin").count, 5)
        XCTAssertEqual(EmailPrefRow.visible(role: "super-admin").count, 5)
    }

    /// N-N1 D9 (N-N2): the settings read carries every push switch resolved as `optedIn` reads them.
    func testPushPrefsDecodeFromTheGolden() throws {
        let (status, body) = try answer("settings")
        XCTAssertEqual(status, 200)
        let settings = try JSONDecoder().decode(ProfileSettings.self, from: body)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        let golden = try XCTUnwrap(object["pushPrefs"] as? [String: Bool], "the golden carries pushPrefs")
        // Alabanza's four, Jóvenes' five and Kids' one (N-N2).
        XCTAssertEqual(Set(golden.keys), ["assignments", "proposals", "reminders", "setlist", "jovenesAssigned", "jovenesDates", "jovenesClasses", "jovenesReminders", "jovenesMusic", "kidsAssigned"])
        XCTAssertEqual(settings.pushPrefs, golden)
    }

    func testPushPrefsAnswerDecodes() throws {
        let (status, body) = try answer("pushPrefs")
        guard case .saved(let stored) = ProfileWrite<[String: Bool]>.from(status: status, data: body, decode: {
            try? JSONDecoder().decode([String: Bool].self, from: $0)
        }) else { return XCTFail("pushPrefs") }
        XCTAssertEqual(Set(stored.keys), ["assignments", "proposals", "reminders", "setlist", "jovenesAssigned", "jovenesDates", "jovenesClasses", "jovenesReminders", "jovenesMusic", "kidsAssigned"], "the push switches, never an email field")
    }

    func testMissingPushPrefsReadAsOn() throws {
        let json = #"{"hasPassword":false,"themePref":"dark","emailPrefs":{}}"#
        let settings = try JSONDecoder().decode(ProfileSettings.self, from: Data(json.utf8))
        XCTAssertTrue(settings.pushPrefs.isEmpty)
        let garbled = #"{"hasPassword":false,"themePref":"dark","emailPrefs":{},"pushPrefs":{"setlist":"off"}}"#
        XCTAssertTrue(try JSONDecoder().decode(ProfileSettings.self, from: Data(garbled.utf8)).pushPrefs.isEmpty, "never a failed profile")
    }

    func testPushRowsSayWhatEachCategoryCarries() {
        let member = PushPrefRow.visible(role: "member")
        XCTAssertEqual(member.map(\.field), ["assignments", "setlist", "proposals", "reminders"])
        XCTAssertEqual(member.map(\.label), ["Asignaciones y mensajes", "Setlist", "Propuestas y conversaciones", "Recordatorios"])
        // A Lead gets «Mensaje del pastor» under proposals: the assignments hint never promises it to everyone.
        XCTAssertTrue(PushPrefRow.assignments.hint.contains("si no diriges"))
        XCTAssertTrue(PushPrefRow.proposals.hint.contains("si diriges"))
        XCTAssertFalse(PushPrefRow.proposals.hint.contains("disponibilidad"), "a member never gets the admins' pushes")
        for role in ["admin", "super-admin"] {
            let rows = PushPrefRow.visible(role: role)
            XCTAssertEqual(rows.map(\.field), ["assignments", "setlist", "proposals", "reminders"])
            XCTAssertTrue(rows[2].hint.contains("disponibilidad"))
            XCTAssertTrue(rows[2].hint.contains("equipo"))
        }
        XCTAssertEqual(Set(PushPrefRow.visible(role: "member").map(\.field)).intersection(EmailPrefRow.all.map(\.field)), [], "the keys never collide")
        XCTAssertEqual(PushCopy.prefsFootnote, "Si apagas uno, tu celular no suena, pero el aviso queda en Avisos.")
    }

    func testThemeAndTextSizeMapping() {
        XCTAssertNil(ThemePref.system.colorScheme)
        XCTAssertEqual(ThemePref.dark.colorScheme, .dark)
        XCTAssertEqual(ThemePref.light.interfaceStyle, .light)
        XCTAssertEqual(ThemePref.system.interfaceStyle, .unspecified)
        XCTAssertEqual(ThemePref.allCases.map(\.label), ["Dispositivo", "Oscuro", "Claro"])
        XCTAssertEqual(TextSize.allCases.map(\.label), ["Automático", "Normal", "Grande", "Más grande", "Máximo"])
        XCTAssertEqual(TextSize.allCases.map(\.rawValue), ["auto", "1.0", "1.2", "1.4", "1.6"], "the web's stored values")
        XCTAssertEqual(TextSize.normal.dynamicTypeSize, .large)
        XCTAssertEqual(TextSize.largest.dynamicTypeSize, .xxxLarge)
        XCTAssertEqual(TextSize.large.range, DynamicTypeSize.xLarge...DynamicTypeSize.xLarge)
        XCTAssertEqual(TextSize.auto.range, DynamicTypeSize.xSmall...DynamicTypeSize.accessibility2)
        // A phone already set bigger keeps its letter: neither choice makes it smaller.
        XCTAssertEqual(TextSize.larger.range, DynamicTypeSize.xxLarge...DynamicTypeSize.accessibility2)
        XCTAssertEqual(TextSize.largest.range, DynamicTypeSize.xxxLarge...DynamicTypeSize.accessibility2)
    }

    func testDeviceDatesReadAsTheWeb() {
        XCTAssertEqual(ProfileDates.day("2026-11-02T18:00:00.000Z"), "2 de noviembre de 2026")
        XCTAssertEqual(ProfileDates.day("2026-12-10T03:00:00Z"), "9 de diciembre de 2026", "CDMX, not UTC")
        XCTAssertNil(ProfileDates.day(nil))
    }

    func testPhotoIsASquareJPEGAtMost1024() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let wide = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 2000), format: format).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 3000, height: 2000))
        }
        let data = try XCTUnwrap(PhotoPrep.squareJPEG(wide))
        let decoded = try XCTUnwrap(UIImage(data: data))
        XCTAssertEqual(decoded.size.width * decoded.scale, 1024)
        XCTAssertEqual(decoded.size.height * decoded.scale, 1024)
        XCTAssertEqual(Array(data.prefix(2)), [0xFF, 0xD8], "JPEG, never HEIC")
        XCTAssertLessThan(data.count, 5 * 1024 * 1024)

        let small = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 500), format: format).image { _ in }
        let smallData = try XCTUnwrap(PhotoPrep.squareJPEG(small))
        let smallDecoded = try XCTUnwrap(UIImage(data: smallData))
        XCTAssertEqual(smallDecoded.size.width * smallDecoded.scale, 300, "never scaled up")
    }
}

/// The store's rules over fake calls (D6, D7, D8, A10).
@MainActor
final class ProfileStoreTests: XCTestCase {
    private var suite = ""
    private var defaults: UserDefaults!

    override func setUp() {
        suite = "profile-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    private func settings() throws -> ProfileSettings {
        let data = try contractFixture("profile-bodies.json")
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let answers = try XCTUnwrap(object["answers"] as? [String: Any])
        let entry = try XCTUnwrap(answers["settings"] as? [String: Any])
        return try JSONDecoder().decode(ProfileSettings.self, from: JSONSerialization.data(withJSONObject: entry["body"]!))
    }

    private func calls(
        settings: ProfileSettings,
        ics: Data? = nil,
        prefs: @escaping ([String: Bool]) -> ProfileWrite<[String: Bool]> = { _ in .failed },
        push: @escaping ([String: Bool]) -> ProfileWrite<[String: Bool]> = { _ in .failed },
        theme: @escaping (ThemePref) -> ProfileWrite<ThemePref> = { _ in .failed },
        revoke: @escaping (String) -> ProfileWrite<Done> = { _ in .failed },
        revoked: @escaping (String) -> Void = { _ in }
    ) -> ProfileCalls {
        ProfileCalls(
            settings: { .loaded(settings) },
            saveProfile: { _, _ in .failed },
            changePassword: { _, _ in .failed },
            uploadPhoto: { _ in .failed },
            saveEmailPrefs: { prefs($0) },
            savePushPrefs: { push($0) },
            saveTheme: { theme($0) },
            rotateFeed: { .failed },
            calendarICS: { ics },
            revokeDevice: { id in revoked(id); return revoke(id) },
            landed: { _, _ in }
        )
    }

    func testAToggleMovesAtOnceAndGoesBackWhenTheSaveFails() async throws {
        let store = ProfileStore(calls: calls(settings: try settings()), defaults: defaults)
        await store.load()
        XCTAssertFalse(store.emailPref("emailAssigned"))
        await store.setEmailPref("emailAssigned", true)
        XCTAssertFalse(store.emailPref("emailAssigned"), "reverted")
        XCTAssertEqual(store.prefsLine, ProfileCopy.notSaved)
    }

    func testAToggleKeepsWhatTheServerStored() async throws {
        let store = ProfileStore(calls: calls(settings: try settings(), prefs: { changes in
            .saved(["emailAssigned": changes["emailAssigned"] ?? false, "emailRemoved": true])
        }), defaults: defaults)
        await store.load()
        await store.setEmailPref("emailAssigned", true)
        XCTAssertTrue(store.emailPref("emailAssigned"))
        XCTAssertNil(store.prefsLine)
    }

    func testAPushSwitchMovesAtOnceAndGoesBackWithItsOwnLine() async throws {
        var sent: [[String: Bool]] = []
        let store = ProfileStore(calls: calls(settings: try settings(), push: { sent.append($0); return .failed }), defaults: defaults)
        await store.load()
        let field = "setlist"
        let before = store.pushPref(field)
        await store.setPushPref(field, !before)
        XCTAssertEqual(sent, [[field: !before]], "only the changed key")
        XCTAssertEqual(store.pushPref(field), before, "reverted")
        XCTAssertEqual(store.pushPrefsLine, ProfileCopy.notSaved)
        XCTAssertNil(store.prefsLine, "«Correos» keeps its own line")
        XCTAssertFalse(store.savingPrefs.contains(field))
    }

    func testAPushSwitchKeepsWhatTheServerStored() async throws {
        var store: ProfileStore?
        var seenWhileSaving: Bool?
        var savingWhileSaving = false
        let fixture = try settings()
        store = ProfileStore(calls: ProfileCalls(
            settings: { .loaded(fixture) },
            saveProfile: { _, _ in .failed },
            changePassword: { _, _ in .failed },
            uploadPhoto: { _ in .failed },
            saveEmailPrefs: { _ in .failed },
            savePushPrefs: { changes in
                seenWhileSaving = store?.pushPref("reminders")
                savingWhileSaving = store?.savingPrefs.contains("reminders") == true
                return .saved(["assignments": true, "proposals": true, "reminders": changes["reminders"] ?? true, "setlist": true])
            },
            saveTheme: { _ in .failed },
            rotateFeed: { .failed },
            calendarICS: { nil },
            revokeDevice: { _ in .failed },
            landed: { _, _ in }
        ), defaults: defaults)
        await store?.load()
        await store?.setPushPref("reminders", false)
        XCTAssertEqual(seenWhileSaving, false, "optimistic")
        XCTAssertTrue(savingWhileSaving, "one save at a time per switch")
        XCTAssertEqual(store?.pushPref("reminders"), false)
        XCTAssertEqual(store?.savingPrefs.contains("reminders"), false)
        XCTAssertNil(store?.pushPrefsLine)
        store?.reset()
        XCTAssertNil(store?.pushPrefsLine)
    }

    func testAPushSwitchTheServerDidNotSendReadsAsOn() async throws {
        let json = #"{"hasPassword":false,"themePref":"dark","emailPrefs":{}}"#
        let bare = try JSONDecoder().decode(ProfileSettings.self, from: Data(json.utf8))
        let store = ProfileStore(calls: calls(settings: bare), defaults: defaults)
        await store.load()
        for row in PushPrefRow.visible(role: "member") {
            XCTAssertTrue(store.pushPref(row.field))
        }
    }

    func testThemeLoadsFromTheServerAndAFailedChoiceGoesBack() async throws {
        let store = ProfileStore(calls: calls(settings: try settings()), defaults: defaults)
        XCTAssertEqual(store.theme, .system)
        await store.load()
        XCTAssertEqual(store.theme, .dark, "the web's choice reaches the phone")
        XCTAssertEqual(defaults.string(forKey: ProfileStore.themeKey), "dark", "cached for the next launch")
        await store.chooseTheme(.light)
        XCTAssertEqual(store.theme, .dark)
        XCTAssertEqual(store.themeLine, ProfileCopy.notSaved)
        let next = ProfileStore(calls: .inert, defaults: defaults)
        XCTAssertEqual(next.theme, .dark, "a launch starts from the cached copy")
    }

    func testTheCalendarFileIsSharedOnlyWithSomethingInIt() async throws {
        let fixture = try settings()
        func outcome(_ body: String?) async -> ICSDownload {
            await ProfileStore(calls: calls(settings: fixture, ics: body.map { Data($0.utf8) }), defaults: defaults).downloadICS()
        }
        let full = await outcome("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR")
        XCTAssertEqual(full, .file(ProfileStore.icsFile))
        let nothing = await outcome("BEGIN:VCALENDAR\r\nEND:VCALENDAR")
        XCTAssertEqual(nothing, .empty)
        let failed = await outcome(nil)
        XCTAssertEqual(failed, .failed)
        try? FileManager.default.removeItem(at: ProfileStore.icsFile)
    }

    func testSignOutClearsThemeAndTextSize() async throws {
        let store = ProfileStore(calls: calls(settings: try settings(), theme: { .saved($0) }), defaults: defaults)
        await store.load()
        store.chooseTextSize(.larger)
        XCTAssertEqual(defaults.string(forKey: ProfileStore.textSizeKey), "1.4")
        store.reset()
        XCTAssertEqual(store.theme, .system)
        XCTAssertEqual(store.textSize, .auto)
        XCTAssertNil(store.settings, "the calendar addresses go with it")
        XCTAssertNil(defaults.string(forKey: ProfileStore.themeKey))
        XCTAssertNil(defaults.string(forKey: ProfileStore.textSizeKey))
    }

    func testAnAnswerThatLandsAfterSignOutChangesNothing() async throws {
        var landed = 0
        var store: ProfileStore?
        let fixture = try settings()
        store = ProfileStore(calls: ProfileCalls(
            settings: { .loaded(fixture) },
            saveProfile: { _, _ in
                store?.reset()
                return .saved(ProfileAnswer(alias: "Otro", email: "otro@example.com"))
            },
            changePassword: { _, _ in .failed },
            uploadPhoto: { _ in .failed },
            saveEmailPrefs: { _ in .failed },
            savePushPrefs: { _ in .failed },
            saveTheme: { _ in .failed },
            rotateFeed: { .failed },
            calendarICS: { nil },
            revokeDevice: { _ in .failed },
            landed: { _, _ in landed += 1 }
        ), defaults: defaults)
        await store?.load()
        let outcome = await store?.saveAlias("Otro")
        XCTAssertEqual(outcome, ProfileWrite<ProfileAnswer>.failed)
        XCTAssertEqual(landed, 0, "the next person never gets the last one's alias")
        XCTAssertNil(store?.settings)
    }

    func testThisPhonesOwnDeviceHasNoClose() async throws {
        var asked: [String] = []
        let store = ProfileStore(calls: calls(settings: try settings(), revoke: { _ in .saved(Done()) }, revoked: { asked.append($0) }), defaults: defaults)
        await store.load()
        let current = try XCTUnwrap(store.settings?.currentDeviceId)
        let closedOwn = await store.closeDevice(current)
        XCTAssertFalse(closedOwn)
        XCTAssertTrue(asked.isEmpty, "this phone signs out only through «Cerrar sesión»")
        let other = try XCTUnwrap(store.settings?.devices?.first { !$0.current }?.id)
        let closedOther = await store.closeDevice(other)
        XCTAssertTrue(closedOther)
        XCTAssertEqual(asked, [other])
        XCTAssertEqual(store.settings?.devices?.count, 1, "removed on success only")
    }

    func testAFailedCloseKeepsTheRow() async throws {
        let store = ProfileStore(calls: calls(settings: try settings(), revoke: { _ in .failed }), defaults: defaults)
        await store.load()
        let other = try XCTUnwrap(store.settings?.devices?.first { !$0.current }?.id)
        let closed = await store.closeDevice(other)
        XCTAssertFalse(closed)
        XCTAssertEqual(store.settings?.devices?.count, 2)
        XCTAssertEqual(store.deviceLine, ProfileCopy.deviceFailed)
    }
}

/// D3's re-entry at the token layer: a candidate is never stored until adopted, and a refresh of the
/// old pair that lands after the adoption never ends the session (A8).
final class ReentryAuthorityTests: XCTestCase {
    private let config = AppConfig(origin: "https://owt-backstage.vercel.app")
    private let tokenPath = "/api/app/v1/auth/token"
    private let revokePath = "/api/app/v1/auth/revoke"
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func tokensJSON(_ access: String, _ refresh: String) -> String {
        #"{"access_token":"\#(access)","token_type":"Bearer","expires_in":3600,"refresh_token":"\#(refresh)"}"#
    }

    func testACandidateIsNotStoredUntilAdopted() async throws {
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        let now = self.now
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: now.addingTimeInterval(3600)))
        let authority = SessionAuthority(config: config, store: store, transport: transport, now: { now })
        _ = try await authority.restore()

        let candidate = try await authority.exchangeCandidate(code: "c", verifier: "v")
        XCTAssertEqual(candidate.tokens.refreshToken, "r2")
        XCTAssertEqual(try store.load()?.refreshToken, "r1", "the session in use is untouched")
        let current = try await authority.accessToken()
        XCTAssertEqual(current, "a1")

        let replaced = try await authority.adoptCandidate(candidate)
        XCTAssertEqual(replaced, "r1")
        XCTAssertEqual(try store.load()?.refreshToken, "r2")
        let adopted = try await authority.accessToken()
        XCTAssertEqual(adopted, "a2")
    }

    func testACandidateFromAnEndedSessionIsRefused() async throws {
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        let now = self.now
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: now.addingTimeInterval(3600)))
        let authority = SessionAuthority(config: config, store: store, transport: transport, now: { now })
        _ = try await authority.restore()
        let candidate = try await authority.exchangeCandidate(code: "c", verifier: "v")
        await authority.end()
        do {
            _ = try await authority.adoptCandidate(candidate)
            XCTFail("expected signedOut")
        } catch {
            XCTAssertEqual(error as? SessionError, .signedOut)
        }
        XCTAssertNil(try store.load(), "nothing stored after a sign-out")
    }

    func testAnOldRefreshLandingAfterTheAdoptionReturnsTheNewPair() async throws {
        let transport = ScriptedTransport()
        // The old pair's refresh: slow, and refused (its grant is being revoked).
        transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"the grant is invalid"}"#, delay: 150_000_000))
        // The re-entry's exchange.
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        let now = self.now
        let store = MemoryTokenStore(TokenSet(accessToken: "a0", refreshToken: "r0", accessExpiresAt: now.addingTimeInterval(-10)))
        let authority = SessionAuthority(config: config, store: store, transport: transport, now: { now })

        async let refreshed = authority.accessToken()
        try await Task.sleep(nanoseconds: 30_000_000)
        let candidate = try await authority.exchangeCandidate(code: "c", verifier: "v")
        _ = try await authority.adoptCandidate(candidate)
        let token = try await refreshed
        XCTAssertEqual(token, "a2", "the superseded flight answers with the adopted pair")
        XCTAssertEqual(try store.load()?.refreshToken, "r2", "the old grant's refusal never ends the session")
    }

    func testACandidateThatArrivesAfterASignOutIsRevoked() async throws {
        let transport = ScriptedTransport()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2"), delay: 120_000_000))
        transport.enqueue(revokePath, .init(status: 200, json: "{}"))
        let now = self.now
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: now.addingTimeInterval(3600)))
        let authority = SessionAuthority(config: config, store: store, transport: transport, now: { now })
        _ = try await authority.restore()
        async let exchanged = authority.exchangeCandidate(code: "c", verifier: "v")
        try await Task.sleep(nanoseconds: 30_000_000)
        await authority.end()
        do {
            _ = try await exchanged
            XCTFail("expected signedOut")
        } catch {
            XCTAssertEqual(error as? SessionError, .signedOut)
        }
        let revoked = transport.requests(to: revokePath).map { String(decoding: $0.httpBody ?? Data(), as: UTF8.self) }
        XCTAssertEqual(revoked.count, 1)
        XCTAssertTrue(revoked.first?.contains("token=r2") == true, "no phantom session")
        XCTAssertNil(try store.load())
    }

    func testRevokeIsTrueOnlyOnTheServers200() async {
        let transport = ScriptedTransport()
        transport.enqueue(revokePath, .init(status: 200, json: "{}"))
        transport.enqueue(revokePath, .init(status: 503, json: #"{"error":"temporarily_unavailable"}"#))
        let authority = SessionAuthority(config: config, store: MemoryTokenStore(), transport: transport)
        let first = await authority.revoke(refreshToken: "r1")
        let second = await authority.revoke(refreshToken: "r1")
        let third = await authority.revoke(refreshToken: "r1")
        XCTAssertEqual([first, second, third], [true, false, false])
    }
}

/// D3's re-entry in the app model: never a phase change; a mismatch or a cancel keeps everything; a
/// match adopts, then revokes the old grant.
@MainActor
final class ReentryModelTests: XCTestCase {
    private let tokenPath = "/api/app/v1/auth/token"
    private let revokePath = "/api/app/v1/auth/revoke"
    private let mePath = "/api/app/v1/me"

    private func meJSON(_ id: String) -> String {
        #"{"id":"\#(id)","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#
    }

    private func tokensJSON(_ access: String, _ refresh: String) -> String {
        #"{"access_token":"\#(access)","token_type":"Bearer","expires_in":3600,"refresh_token":"\#(refresh)"}"#
    }

    private func signedIn() async throws -> (AppModel, ScriptedTransport, MemoryTokenStore) {
        let transport = ScriptedTransport()
        transport.enqueue(mePath, .init(status: 200, json: meJSON("m1")))
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600)))
        let model = AppModel(config: AppConfig(origin: "https://owt-backstage.vercel.app"), store: store, transport: transport)
        await model.start()
        guard case .signedIn = model.phase else {
            XCTFail("expected signed in")
            throw CancellationError()
        }
        return (model, transport, store)
    }

    /// Plays the sign-in page: answers with a code for the state the app sent.
    private func page(code: String) -> (URL) async throws -> URL {
        { url in
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value ?? ""
            var callback = URLComponents(string: "https://owt-backstage.vercel.app/app/callback/ios")!
            callback.queryItems = [
                URLQueryItem(name: "code", value: code),
                URLQueryItem(name: "state", value: state),
                URLQueryItem(name: "iss", value: "https://owt-backstage.vercel.app"),
            ]
            return callback.url!
        }
    }

    private func revoked(_ transport: ScriptedTransport) -> [String] {
        transport.requests(to: revokePath).compactMap { request in
            let text = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            return text.split(separator: "&").first { $0.hasPrefix("token=") }.map { String($0.dropFirst(6)) }
        }
    }

    func testCancelChangesNothing() async throws {
        let (model, transport, store) = try await signedIn()
        let before = model.phase
        let outcome = await model.reauthenticate { _ in throw CancellationError() }
        XCTAssertEqual(outcome, .notCompleted)
        XCTAssertEqual(model.phase, before, "never a phase change")
        XCTAssertEqual(try store.load()?.refreshToken, "r1")
        XCTAssertTrue(transport.requests(to: tokenPath).isEmpty)
    }

    func testAnotherPersonIsNeverStored() async throws {
        let (model, transport, store) = try await signedIn()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        transport.enqueue(mePath, .init(status: 200, json: meJSON("someone-else")))
        transport.enqueue(revokePath, .init(status: 200, json: "{}"))
        let before = model.phase
        let outcome = await model.reauthenticate(authenticate: page(code: "c2"))
        XCTAssertEqual(outcome, .otherAccount)
        XCTAssertEqual(model.phase, before)
        XCTAssertEqual(try store.load()?.refreshToken, "r1", "the old session stays")
        XCTAssertEqual(revoked(transport), ["r2"], "the candidate is revoked at once")
    }

    func testAFailedWhoReadRevokesTheCandidate() async throws {
        let (model, transport, store) = try await signedIn()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        transport.enqueue(mePath, .init(status: 503, json: "{}"))
        transport.enqueue(revokePath, .init(status: 200, json: "{}"))
        let outcome = await model.reauthenticate(authenticate: page(code: "c2"))
        XCTAssertEqual(outcome, .notCompleted)
        XCTAssertEqual(try store.load()?.refreshToken, "r1")
        XCTAssertEqual(revoked(transport), ["r2"], "no phantom device")
    }

    func testTheSamePersonAdoptsThenRevokesTheOldGrant() async throws {
        let (model, transport, store) = try await signedIn()
        transport.enqueue(tokenPath, .init(status: 200, json: tokensJSON("a2", "r2")))
        transport.enqueue(mePath, .init(status: 200, json: meJSON("m1")))
        transport.enqueue(revokePath, .init(status: 200, json: "{}"))
        let before = model.phase
        let outcome = await model.reauthenticate(authenticate: page(code: "c2"))
        XCTAssertEqual(outcome, .renewed)
        XCTAssertEqual(model.phase, before, "the sheet and its form stay mounted")
        XCTAssertEqual(try store.load()?.refreshToken, "r2")
        XCTAssertEqual(revoked(transport), ["r1"], "the old grant ends")
        let me = try XCTUnwrap(transport.requests(to: mePath).last)
        XCTAssertEqual(me.value(forHTTPHeaderField: "Authorization"), "Bearer a2", "who signed in is asked with the candidate")
    }

    func testARefusedCodeChangesNothing() async throws {
        let (model, transport, store) = try await signedIn()
        transport.enqueue(tokenPath, .init(status: 400, json: #"{"error":"invalid_grant","error_description":"the grant is invalid"}"#))
        let before = model.phase
        let outcome = await model.reauthenticate(authenticate: page(code: "c2"))
        XCTAssertEqual(outcome, .notCompleted)
        XCTAssertEqual(model.phase, before, "a refused code is not a sign-out")
        XCTAssertEqual(try store.load()?.refreshToken, "r1")
    }
}
