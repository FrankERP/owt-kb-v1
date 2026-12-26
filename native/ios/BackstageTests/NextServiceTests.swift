import XCTest
@testable import Backstage

/// What the app leaves for its widget (native/ios/WIDGET.md): whose services, which words from when, and that it goes with
/// the person. The widget itself decides nothing.
@MainActor
final class NextServiceTests: XCTestCase {
    private func at(_ iso: String) throws -> Date { try XCTUnwrap(ISO8601DateFormatter().date(from: iso)) }

    private func service(_ id: String, _ date: String, _ time: String?, mine: Bool = true) -> AppService {
        AppService(
            id: id, kind: .sunday, date: date, time: time, title: "Domingo", worshipNight: false, seated: mine,
            mySeats: mine ? ["Keys"] : [], sections: [AppSection(id: "banda", label: "Banda", people: [])], songs: [],
            teamNotes: "Prueba de sonido a las 9", pastorMessage: "Oremos"
        )
    }

    private func words(_ plan: NextServicePlan, at now: Date) -> String {
        guard let moment = plan.ahead(of: now).first else { return "-" }
        guard let index = moment.service else { return moment.words }
        return "\(plan.services[index].id): \(moment.words)"
    }

    /// 11:00 in Mexico City is 17:00 UTC.
    func testTheWordsFollowTheTeamsClockAndTheNextOneTakesOver() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let plan = NextServicePlan.make(
            [service("other", "2027-01-08", "11:00", mine: false), service("a", "2027-01-10", "11:00"), service("b", "2027-01-17", nil)], now: now
        )
        XCTAssertEqual(plan.services.map(\.id), ["a", "b"], "only the person's own")
        let said: [(String, String)] = [
            ("2027-01-07T18:00:00Z", "a: En 3 días"),
            ("2027-01-08T05:59:00Z", "a: En 3 días"),
            ("2027-01-08T06:00:00Z", "a: En 2 días"),
            ("2027-01-09T12:00:00Z", "a: Mañana"),
            ("2027-01-10T06:00:00Z", "a: Empieza en 11 h"),
            ("2027-01-10T14:30:00Z", "a: Empieza en 2 h"),
            ("2027-01-10T15:05:00Z", "a: Empieza en 1 h 55 min"),
            ("2027-01-10T16:35:00Z", "a: Empieza en 25 min"),
            ("2027-01-10T17:00:00Z", "a: En curso"),
            ("2027-01-10T18:59:00Z", "a: En curso"),
            ("2027-01-10T19:00:00Z", "b: En 7 días"),
            // No hour of its own: the whole day.
            ("2027-01-17T23:00:00Z", "b: Hoy"),
            ("2027-01-18T06:00:00Z", "No tienes servicios próximos"),
        ]
        for (when, expected) in said {
            XCTAssertEqual(words(plan, at: try at(when)), expected, when)
        }
        XCTAssertEqual(plan.moments.map(\.from), plan.moments.map(\.from).sorted())
    }

    func testItStopsSayingWhatMayNoLongerBeTrue() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let plan = NextServicePlan.make([service("far", "2027-03-07", "11:00")], now: now)
        XCTAssertEqual(words(plan, at: now.addingTimeInterval(NextServicePlan.trusted - 60)), "far: En 45 días")
        XCTAssertEqual(words(plan, at: now.addingTimeInterval(NextServicePlan.trusted)), "", "«Abre Backstage»")
        let weekly = (0..<6).map { service("s\($0)", "2027-01-1\($0)", "11:00") }
        let some = NextServicePlan.make(weekly, now: now)
        XCTAssertEqual(some.services.count, NextServicePlan.kept)
        XCTAssertEqual(words(some, at: try at("2027-01-12T19:00:00Z")), "", "there are more, which it does not have")
    }

    /// Read, and none is theirs: that is said, not «Abre Backstage», until it is too old to say.
    func testNoServiceAheadIsSaid() throws {
        let now = try at("2027-01-07T18:00:00Z")
        for list in [[], [service("other", "2027-01-10", "11:00", mine: false)], [service("over", "2027-01-07", "09:00")]] {
            let plan = NextServicePlan.make(list, now: now)
            XCTAssertEqual(plan.services, [])
            XCTAssertEqual(words(plan, at: now), "No tienes servicios próximos")
            XCTAssertEqual(words(plan, at: now.addingTimeInterval(NextServicePlan.trusted)), "")
        }
    }

    func testTheWordsOfTheLineAndTheTitle() throws {
        let said = [
            ("En 3 días", "Te toca en 3 días"), ("Mañana", "Te toca mañana"), ("Hoy", "Te toca hoy"),
            ("Empieza en 1 h 55 min", "Te toca en 1 h 55 min"), ("En curso", "En curso"),
        ]
        for (words, line) in said { XCTAssertEqual(NextServicePlan.inline(words), line) }
        func title(_ title: String, _ day: String) -> String? {
            NextServicePlan.Service(id: "a", weekday: "", day: "", month: "", spokenDay: day, title: title, time: nil, seat: "").ownTitle
        }
        XCTAssertNil(title("Domingo", "domingo 10 de enero"), "the weekday is already there")
        XCTAssertEqual(title("Noche de alabanza", "viernes 15 de enero"), "Noche de alabanza")
    }

    /// Nothing the widget does not draw: no message, no team, no song.
    func testOnlyWhatIsDrawnIsShared() throws {
        let plan = NextServicePlan.make([service("a", "2027-01-10", "11:00")], now: try at("2027-01-07T18:00:00Z"))
        let text = String(decoding: try JSONEncoder().encode(plan), as: UTF8.self)
        for kept in ["Oremos", "Prueba", "Banda", "sections", "songs"] { XCTAssertFalse(text.contains(kept), kept) }
    }

    func testTheFileIsWrittenReadAndTakenAway() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("next-service-\(UUID().uuidString).json")
        let plan = NextServicePlan.make([service("a", "2027-01-10", "11:00")], now: try at("2027-01-07T18:00:00Z"))
        NextServiceStore.write(plan, to: file)
        XCTAssertEqual(NextServiceStore.read(file), plan)
        NextServiceStore.write(nil, to: file)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertNil(NextServiceStore.read(file))
        XCTAssertNil(NextServiceStore.read(nil), "no App Group yet")
    }

    func testATapOpensThatServiceAndNoOtherAddressDoes() throws {
        let url = try XCTUnwrap(NextServiceLink.url("sundayRole.2027-01-10"))
        XCTAssertEqual(NextServiceLink.path(url).map { PushRoute.from($0) }, .service(roleId: "sundayRole.2027-01-10"))
        for other in ["https://owt-backstage.vercel.app/?service=a", "app.vercel.owt-backstage:/oauth/callback/ios?code=x"] {
            XCTAssertNil(NextServiceLink.path(try XCTUnwrap(URL(string: other))))
        }
    }

    func testARefusalAndASignOutTakeItBack() async throws {
        var shown: [Int?] = []
        let transport = ScriptedTransport()
        let me = #"{"id":"m1","name":"Francisco","alias":"Frank","photoUrl":null,"role":"member","ministries":["worship"]}"#
        let services = #"{"today":"2099-01-01","services":[{"id":"a","kind":"sunday","date":"2099-01-04","time":"11:00","title":"Domingo","worshipNight":false,"seated":true,"mySeats":["Keys"],"sections":[],"songs":[],"teamNotes":null,"pastorMessage":null}]}"#
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: me))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: services))
        transport.enqueue("/api/app/v1/services", .init(status: 403, json: "{}"))
        let model = AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport,
            nextService: NextServiceShare { shown.append($0?.services.count) }
        )
        await model.start()
        await model.loadServices()
        XCTAssertEqual(shown, [1, 0], "no longer in Alabanza: none is theirs")
        await model.signOut()
        XCTAssertEqual(shown, [1, 0, nil])
    }
}
