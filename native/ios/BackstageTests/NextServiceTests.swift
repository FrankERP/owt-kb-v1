import XCTest
@testable import Backstage

/// What the app leaves for its widgets (native/ios/WIDGET.md): whose services, which words from when, which songs, and that it
/// goes with the person.
@MainActor
final class NextServiceTests: XCTestCase {
    private func at(_ iso: String) throws -> Date { try XCTUnwrap(ISO8601DateFormatter().date(from: iso)) }

    private func service(
        _ id: String, _ date: String, _ time: String?, mine: Bool = true, kind: AppService.Kind = .sunday, songs: [AppSong] = []
    ) -> AppService {
        let person = AppPerson(name: "Persona Inventada", seat: "Lead", photo: "https://example.com/foto", mine: false)
        return AppService(
            id: id, kind: kind, date: date, time: time, title: kind == .special ? "Noche de alabanza" : "Domingo", worshipNight: false,
            seated: mine, mySeats: mine ? ["Keys"] : [], sections: [AppSection(id: "voces", label: "Voces", people: [person])],
            songs: songs, teamNotes: "Prueba de sonido a las 9", pastorMessage: "Oremos"
        )
    }

    private func song(_ title: String, key: String? = "G", medley: String? = nil) -> AppSong {
        AppSong(
            id: "id-\(title)", slug: "slug-\(title)", title: title, author: "Coro Ladera", key: key, songKey: "C", bpm: 72, timeSig: "4/4",
            cover: "https://example.com/portada", coverLarge: nil, medley: medley, leads: ["Otra Persona"]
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
        let daily = (0..<8).map { service("s\($0)", "2027-01-1\($0)", "11:00") }
        let some = NextServicePlan.make(daily, now: now)
        XCTAssertEqual(some.services.count, NextServicePlan.kept)
        XCTAssertTrue(some.more)
        XCTAssertEqual(words(some, at: try at("2027-01-15T19:00:00Z")), "", "there are more, which it does not have")
        XCTAssertFalse(NextServicePlan.make(Array(daily.prefix(6)), now: now).more)
    }

    /// «Tus fechas» shows dates far past the time its words are trusted for; only the moments stop.
    func testFarDatesAreKept() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let plan = NextServicePlan.make(["2027-01-10", "2027-02-21", "2027-03-07"].map { service($0, $0, "11:00") }, now: now)
        let face = try XCTUnwrap(plan.faces(from: now).first)
        XCTAssertEqual(face.services.map { face.days(to: $0) }, [3, 45, 59])
        XCTAssertEqual(plan.moments.last?.from, now.addingTimeInterval(NextServicePlan.trusted))
        // A day passes at midnight in Mexico City, and the one that is over leaves.
        let after = try XCTUnwrap(plan.faces(from: try at("2027-01-11T06:00:00Z")).first)
        XCTAssertEqual(after.services.map { after.days(to: $0) }, [41, 55])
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

    func testOnlyASpecialServiceCarriesItsTitle() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let plan = NextServicePlan.make([service("a", "2027-01-10", "11:00"), service("b", "2027-01-15", "19:30", kind: .special)], now: now)
        XCTAssertEqual(plan.services.map(\.title), [nil, "Noche de alabanza"])
        XCTAssertEqual(plan.services.map(\.kind), [.sunday, .special])
        XCTAssertEqual(plan.services.map(\.weekdayName), ["domingo", "viernes"])
    }

    /// The songs go with each service while it is the next, and with the Sunday beside its Saturday; a service the Setlist
    /// will not reach before the app reads again carries none, and says so instead of «Aún no hay setlist».
    func testTheSongsGoOnlyWhereTheSetlistCanShowThem() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let songs = [song("Uno", key: "Bb"), song("Dos", key: nil, medley: "m"), song("Tres", medley: "m"), song("Cuatro", medley: "x")]
        let plan = NextServicePlan.make([
            service("sat", "2027-01-09", "18:00", kind: .saturday, songs: songs), service("sun", "2027-01-10", "11:00"),
            service("next", "2027-01-17", "11:00", songs: songs), service("after", "2027-02-07", "11:00", songs: songs),
            service("far", "2027-02-14", "11:00", songs: songs),
        ], now: now)
        XCTAssertEqual(plan.services.map { $0.setlist?.count }, [4, 0, 4, 4, nil])
        let set = try XCTUnwrap(plan.services[0].setlist)
        XCTAssertEqual(set.map(\.key), ["B♭", "C", "G", "G"], "the song's own where the service names none")
        XCTAssertEqual(set[0].spokenKey, "B bemol")
        XCTAssertEqual(set.map(\.medley), [nil, .first, .next, nil], "one song alone is no medley")
    }

    /// The list brings a special with no hour first in its day. It must not hide the service that has one.
    func testOneWithNoHourDoesNotHideTheOthersOfItsDay() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let plan = NextServicePlan.make([
            service("todo el día", "2027-01-09", nil, kind: .special), service("sat", "2027-01-09", "18:00", kind: .saturday),
            service("sun", "2027-01-10", "11:00"),
        ], now: now)
        XCTAssertEqual(plan.services.map(\.id), ["sat", "todo el día", "sun"])
        XCTAssertEqual(words(plan, at: try at("2027-01-09T22:00:00Z")), "sat: Empieza en 2 h")
        XCTAssertEqual(words(plan, at: try at("2027-01-10T02:00:00Z")), "todo el día: Hoy")
        XCTAssertEqual(words(plan, at: try at("2027-01-10T06:00:00Z")), "sun: Empieza en 11 h")
        XCTAssertEqual(try XCTUnwrap(plan.faces(from: now).first).weekend.map(\.id), ["sat", "sun"])
    }

    /// The same two days Inicio shares on its card (`HomeHead`), and the choice only while they are this weekend's.
    func testTheWeekendIsIniciosOwn() throws {
        let now = try at("2027-01-05T18:00:00Z")
        let sat = service("sat", "2027-01-09", "18:00", kind: .saturday)
        let sun = service("sun", "2027-01-10", "11:00")
        let lists: [[AppService]] = [
            [sat, sun], [sat], [sun], [service("vie", "2027-01-08", "19:30", kind: .special), sat, sun],
            [sat, service("noche", "2027-01-09", "20:00", kind: .special), sun], [sat, service("lejos", "2027-01-17", "11:00")],
        ]
        for list in lists {
            let face = try XCTUnwrap(NextServicePlan.make(list, now: now).faces(from: now).first)
            XCTAssertEqual(face.weekend.map(\.id), HomeHead.make(list).days.map(\.id), list.map(\.id).joined(separator: " "))
        }
        let plan = NextServicePlan.make([sat, sun], now: now)
        let face = try XCTUnwrap(plan.faces(from: now).first)
        let sunday = try XCTUnwrap(face.weekend.last).dayNumber
        XCTAssertEqual(face.setlist(chosen: nil)?.id, "sat", "the nearest day still ahead")
        XCTAssertEqual(face.setlist(chosen: sunday)?.id, "sun")
        XCTAssertEqual(face.setlist(chosen: sunday - 7)?.id, "sat", "another weekend's choice is nobody's")
        let later = try XCTUnwrap(plan.faces(from: try at("2027-01-10T02:00:00Z")).first)
        XCTAssertEqual(later.weekend, [], "the Saturday is over")
        XCTAssertEqual(later.setlist(chosen: sunday - 1)?.id, "sun")
    }

    /// Each widget is drawn again only when something it says changes.
    func testAWidgetIsDrawnOnlyWhenItChanges() throws {
        let now = try at("2027-01-07T18:00:00Z")
        let faces = NextServicePlan.make([service("a", "2027-01-10", "11:00"), service("b", "2027-01-17", "11:00")], now: now).faces(from: now)
        XCTAssertGreaterThan(faces.count, 60)
        XCTAssertEqual(faces.changing { $0.next?.id ?? $0.words }.map { $0.next?.id ?? $0.words }, ["a", "b", "No tienes servicios próximos", ""])
        let days = faces.changing { [$0.next?.id ?? $0.words, String($0.today)] }
        XCTAssertLessThan(days.count, 20, "one a day")
    }

    /// Nothing the widgets do not draw: no name, no note, no message, no picture. The whole file is these fields and no other.
    func testOnlyWhatIsDrawnIsShared() throws {
        let plan = NextServicePlan.make(
            [service("a", "2027-01-10", "11:00", songs: [song("Uno", medley: "m"), song("Dos", medley: "m")]),
             service("b", "2027-01-15", "19:30", kind: .special), service("otro", "2027-01-16", "18:00", mine: false)],
            now: try at("2027-01-07T18:00:00Z")
        )
        let data = try JSONEncoder().encode(plan)
        let text = String(decoding: data, as: UTF8.self)
        for kept in ["Oremos", "Prueba", "Voces", "Persona", "example.com", "id-Uno", "otro"] { XCTAssertFalse(text.contains(kept), kept) }
        var fields: Set<String> = []
        func read(_ value: Any) {
            if let object = value as? [String: Any] {
                fields.formUnion(object.keys)
                object.values.forEach(read)
            } else if let list = value as? [Any] {
                list.forEach(read)
            }
        }
        read(try JSONSerialization.jsonObject(with: data))
        XCTAssertEqual(fields, [
            "version", "services", "more", "moments", "from", "today", "service", "words", "id", "kind", "dayNumber", "weekday", "day",
            "month", "spokenDay", "title", "time", "seats", "setlist", "slug", "artist", "key", "spokenKey", "bpm", "medley",
        ])
    }

    /// The file of an app before this one (version 1) is not half read: the widgets ask for the app to be opened.
    func testAnOlderFileReadsAsNothing() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("next-service-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: file) }
        try Data(#"{"version":1,"services":[],"moments":[]}"#.utf8).write(to: file)
        XCTAssertNil(NextServiceStore.read(file))
        try Data(#"{"version":1,"services":[],"more":false,"moments":[]}"#.utf8).write(to: file)
        XCTAssertNil(NextServiceStore.read(file))
    }

    func testTheFileIsWrittenReadAndTakenAway() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("next-service-\(UUID().uuidString).json")
        let plan = NextServicePlan.make([service("a", "2027-01-10", "11:00")], now: try at("2027-01-07T18:00:00Z"))
        NextServiceStore.write(plan, to: file)
        XCTAssertEqual(NextServiceStore.read(file), plan)
        XCTAssertFalse(NextServiceStore.isLocked(file))
        NextServiceStore.write(nil, to: file)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertFalse(NextServiceStore.isLocked(file), "gone is signed out, not locked")
        // Something there that cannot be read, as the file is until the first unlock.
        XCTAssertTrue(NextServiceStore.isLocked(FileManager.default.temporaryDirectory))
        XCTAssertNil(NextServiceStore.read(file))
        XCTAssertNil(NextServiceStore.read(nil), "no App Group yet")
    }

    func testATapOpensThatServiceAndNoOtherAddressDoes() throws {
        let url = try XCTUnwrap(NextServiceLink.url("sundayRole.2027-01-10"))
        XCTAssertEqual(NextServiceLink.path(url).map { PushRoute.from($0) }, .service(roleId: "sundayRole.2027-01-10"))
        let song = try XCTUnwrap(NextServiceLink.url("role-1", song: (slug: "alto-y-claro", place: 3)))
        XCTAssertEqual(NextServiceLink.path(song).map { PushRoute.from($0) }, .song(roleId: "role-1", slug: "alto-y-claro", place: 3))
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
