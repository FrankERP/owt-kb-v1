import XCTest
@testable import Backstage

/// The shared fixtures in `native/contract`, read from the source tree (see `ProposalTests.swift`).
private func contractFixture(_ name: String) throws -> Data {
    let native = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // BackstageTests
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // native
    return try Data(contentsOf: native.appendingPathComponent("contract").appendingPathComponent(name))
}

private func instant(_ iso: String) -> Date {
    ISO8601DateFormatter().date(from: iso)!
}

private func person(_ lastActive: String?, loginCount: Int = 0, lastSeen: String? = nil, lastAppUse: String? = nil) -> ActivityPerson {
    ActivityPerson(
        key: UUID().uuidString, name: "P", fullName: nil, photoUrl: nil, lastSeen: lastSeen, lastLogin: nil,
        lastAppUse: lastAppUse, lastActive: lastActive, loginCount: loginCount, events: []
    )
}

/// N-A1 («Actividad»): the golden the server suite builds (`native/contract/activity-bodies.json`), D5's
/// status, counts and filters by CALENDAR day on the device's clock, and the words.
final class ActivityTests: XCTestCase {
    private var bodies: [String: Any] = [:]
    /// Noon in Mexico City on 2026-12-10.
    private var clock: ActivityClock {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City")!
        return ActivityClock(now: instant("2026-12-10T18:00:00Z"), calendar: calendar)
    }

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("activity-bodies.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func golden() throws -> ActivityRead {
        guard case .loaded(let read) = ActivityLoad.from(status: 200, data: try json(bodies["answer"])) else {
            XCTFail("the golden answer did not decode")
            throw XCTSkip()
        }
        return read
    }

    // MARK: The wire

    func testGoldenDecodes() throws {
        let read = try golden()
        XCTAssertEqual(read.people.map(\.name), ["Beto Soto", "Anita", "Carla", "Dani"])
        let anita = read.people[1]
        XCTAssertEqual(anita.fullName, "Anel Ruiz")
        XCTAssertEqual(anita.loginCount, 2)
        XCTAssertEqual(anita.events.map(\.via), ["google", "credentials"])
        XCTAssertNotNil(anita.photoUrl)
        XCTAssertEqual(read.people[0].lastAppUse, read.people[0].lastActive)
    }

    // MARK: «Actividad detallada» (MA1 D5)

    func testGoldenDecodesTheDetailedFields() throws {
        let people = try golden().people
        let anita = people[1]
        XCTAssertEqual(anita.webDays30, 2)
        XCTAssertEqual(anita.appDays30, 1)
        XCTAssertEqual(anita.activeDays30, 2)
        XCTAssertEqual(anita.countingSince, "2026-12-13T08:00:00.000Z")
        XCTAssertEqual(anita.availabilityChangedAt, "2026-12-13T08:30:00.000Z")
        let history = try XCTUnwrap(anita.history)
        XCTAssertEqual(history.map(\.kind), ["availability", "service", "notice", "message", "proposal", "notice", "login", "login"])
        XCTAssertEqual(history[1].text, "Abrió el servicio: Domingo 20 dic")
        XCTAssertEqual(history[1].id, "76feb0fbe9e4b4b4")
        XCTAssertEqual(Set(history.map(\.id)).count, history.count)
        XCTAssertTrue(anita.hasDays)
        // No record: the counts are zero, the dates null, the history empty (never absent).
        let beto = people[0]
        XCTAssertEqual(beto.activeDays30, 0)
        XCTAssertNil(beto.countingSince)
        XCTAssertNil(beto.availabilityChangedAt)
        XCTAssertEqual(beto.history, [])
        XCTAssertEqual(people[2].history?.first?.text, "Entró con Google (app anterior)")
    }

    // MARK: «Avisos» (MA2 D3, D6)

    func testGoldenDecodesTheAvisos() throws {
        let people = try golden().people
        let anita = people[1]
        guard case .shown(let n) = anita.noticesState else { return XCTFail("Anita's avisos did not decode") }
        XCTAssertEqual(n.total, 3)
        XCTAssertEqual(n.read, 2)
        XCTAssertEqual(ActivityCopy.noticeCount(read: 2, total: 3), "2 de 3 leídos (últimos 60 días)")
        XCTAssertEqual(ActivityCopy.noticeKinds(n.byKind ?? []), "Asignaciones 1 de 1 · Setlist 1 de 1 · Recordatorios 0 de 1")
        let items = try XCTUnwrap(n.items)
        XCTAssertEqual(items.map(\.readBy), ["tap", nil, "mark"])
        XCTAssertEqual(ActivityCopy.noticeArrived(items[0]), "Llegó el 13 dic, 01:00")
        XCTAssertEqual(ActivityCopy.noticeRead(items[0]), "Leído el 13 dic, 01:10")
        XCTAssertEqual(ActivityCopy.noticeRead(items[1]), "Sin leer")
        XCTAssertEqual(ActivityCopy.noticeRead(items[2]), "Marcado como leído el 11 dic, 06:00")
        XCTAssertFalse(items.contains { $0.id.hasPrefix("memberNotice") })
        XCTAssertEqual(anita.history?.first { $0.kind == "notice" }?.symbol, "bell")
        // Beto has no app on this origin, Carla's avisos could not be read, Dani is not in Alabanza.
        XCTAssertEqual(people[0].noticesState, .noApp)
        XCTAssertEqual(people[2].noticesState, .failed)
        XCTAssertEqual(people[2].historyMissesNotices, true)
        XCTAssertEqual(people[3].noticesState, .hidden)
    }

    func testAvisoReadWithoutATime() {
        let item = ActivityNoticeItem(id: "h", kind: "proposals", title: "T", body: "", createdAt: "2026-12-14T15:30:00.000Z", read: true)
        XCTAssertEqual(ActivityCopy.noticeRead(item), "Leído (sin hora)")
        XCTAssertEqual(ActivityCopy.noticeKind(item.kind), "Propuestas")
        XCTAssertEqual(ActivityCopy.noticeCount(read: 0, total: 1), "0 de 1 leído (últimos 60 días)")
    }

    func testAnOlderServerBodyStillDecodes() throws {
        let body = Data(#"{"people":[{"key":"k","name":"N","fullName":null,"photoUrl":null,"lastSeen":null,"lastLogin":null,"lastAppUse":null,"lastActive":null,"loginCount":0,"events":[]}]}"#.utf8)
        guard case .loaded(let read) = ActivityLoad.from(status: 200, data: body) else { return XCTFail("did not decode") }
        let only = try XCTUnwrap(read.people.first)
        XCTAssertNil(only.activeDays30)
        XCTAssertNil(only.history)
        XCTAssertEqual(only.noticesState, .hidden)
        XCTAssertFalse(only.hasDays)
        XCTAssertNil(ActivityCopy.availability(only, clock: clock))
    }

    func testDetailedWords() throws {
        let people = try golden().people
        XCTAssertEqual(ActivityCopy.days(active: 12, web: 9, app: 5), "Días activos (últimos 30): 12 · Web 9 · iPhone 5")
        XCTAssertEqual(ActivityCopy.daysNotYet, "Días activos: sin registro todavía")
        // Counting started on Dec 13 (CDMX), inside the window of a clock on Dec 15: «desde el 13 dic».
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City")!
        let later = ActivityClock(now: instant("2026-12-15T18:00:00Z"), calendar: calendar)
        let anita = people[1]
        XCTAssertTrue(later.countingIsRecent(anita))
        let since = try XCTUnwrap(later.day(anita.countingSince))
        XCTAssertTrue(since.hasPrefix("13 "), since)
        XCTAssertFalse(since.contains("."), since)
        XCTAssertEqual(ActivityCopy.countingSince("13 dic"), "desde el 13 dic")
        XCTAssertTrue(ActivityCopy.availability(anita, clock: later)?.hasPrefix("Disponibilidad actualizada: ") == true)
        // A record and no change: «Sin cambios desde el 13 dic».
        var unchanged = anita
        unchanged.availabilityChangedAt = nil
        XCTAssertEqual(ActivityCopy.availability(unchanged, clock: later), "Sin cambios desde el \(since)")
        // Neither: nothing.
        XCTAssertNil(ActivityCopy.availability(people[0], clock: later))
        XCTAssertFalse(later.countingIsRecent(people[0]))
        // Forty days later the counts are a whole window's: no «desde».
        let much = ActivityClock(now: instant("2027-01-25T18:00:00Z"), calendar: calendar)
        XCTAssertFalse(much.countingIsRecent(anita))
    }

    func testErrorsAndUnreadableAnswersAreTheirOwnStates() throws {
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        XCTAssertEqual(ActivityLoad.from(status: 403, data: try json(errors["forbidden"])), .forbidden)
        XCTAssertEqual(ActivityLoad.from(status: 503, data: try json(errors["unavailable"])), .failed)
        XCTAssertEqual(ActivityLoad.from(status: 200, data: Data("{\"nope\":1}".utf8)), .failed)
        XCTAssertEqual(ActivityLoad.from(status: 500, data: Data()), .failed)
    }

    // MARK: The rules (D5)

    func testGoldenStatusesCountsAndFilters() throws {
        let people = try golden().people
        XCTAssertEqual(people.map { clock.status($0) }, [.active, .active, .inactive, .never])
        let summary = ActivitySummary(people, clock: clock)
        XCTAssertEqual(summary.total, 4)
        XCTAssertEqual(summary.week, 2)
        XCTAssertEqual(summary.month, 2)
        XCTAssertEqual(summary.never, 1)
        XCTAssertEqual(summary.inactive, 2)
        XCTAssertEqual(ActivitySummary.filter(people, scope: .active, clock: clock).map(\.name), ["Beto Soto", "Anita"])
        // «Inactivos» counts the never-seen too, as the web.
        XCTAssertEqual(ActivitySummary.filter(people, scope: .inactive, clock: clock).map(\.name), ["Carla", "Dani"])
        XCTAssertEqual(ActivitySummary.filter(people, scope: .all, clock: clock).count, 4)
        XCTAssertEqual([summary.count(.all), summary.count(.active), summary.count(.inactive)], [4, 2, 2])
    }

    func testElevenPmYesterdayIsAyerNotHoy() {
        // 15:00 today in Mexico City; 23:00 yesterday is 16 hours ago, but another calendar day.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City")!
        let afternoon = ActivityClock(now: instant("2026-12-10T21:00:00Z"), calendar: calendar)
        XCTAssertEqual(afternoon.daysAgo("2026-12-10T05:00:00.000Z"), 1)
        XCTAssertEqual(afternoon.short("2026-12-10T05:00:00.000Z"), "Ayer")
        XCTAssertTrue(afternoon.short("2026-12-10T15:05:00.000Z").hasPrefix("Hoy 9:05"))
    }

    func testSevenDaysIsActiveEightIsRecentThirtyOneIsInactive() {
        // Dec 3, 23:59 in Mexico City is seven calendar days before Dec 10.
        XCTAssertEqual(clock.status(person("2026-12-04T05:59:00.000Z")), .active)
        XCTAssertEqual(clock.status(person("2026-12-03T05:59:00.000Z")), .recent)
        XCTAssertEqual(clock.status(person("2026-11-10T18:00:00.000Z")), .recent)
        XCTAssertEqual(clock.status(person("2026-11-09T18:00:00.000Z")), .inactive)
        XCTAssertEqual(clock.status(person(nil)), .never)
        // An unreadable instant reads as no activity, never as a crash.
        XCTAssertEqual(clock.status(person("ayer")), .never)
    }

    func testShortLabels() {
        XCTAssertEqual(clock.short("2026-12-07T18:00:00.000Z"), "Hace 3 días")
        let old = clock.short("2026-11-12T18:00:00.000Z")
        XCTAssertTrue(old.hasPrefix("12 "), old)
        XCTAssertTrue(old.hasSuffix(" 2026"), old)
        XCTAssertFalse(old.contains("."), old)
        XCTAssertEqual(clock.long(nil), "—")
        XCTAssertTrue(clock.long("2026-12-09T15:20:00.000Z").hasSuffix("2026, 09:20"))
    }

    func testDetailOpensOnlyWithSomethingToShow() throws {
        let people = try golden().people
        // App use alone still opens the row (D5b).
        XCTAssertEqual(people.map(\.hasDetail), [true, true, true, false])
        XCTAssertTrue(person(nil, lastSeen: "2026-12-01T00:00:00Z").hasDetail)
    }

    // MARK: The words

    func testWords() throws {
        let summary = ActivitySummary(try golden().people, clock: clock)
        XCTAssertEqual(ActivityCopy.lede(summary), "2 activos esta semana · 2 este mes · 1 sin entrar")
        XCTAssertTrue(ActivityCopy.of(4).hasPrefix("De 4 personas con acceso."))
        XCTAssertTrue(ActivityCopy.of(1).hasPrefix("De 1 persona con acceso."))
        XCTAssertEqual(ActivityCopy.accesses(1), "1 acceso")
        XCTAssertEqual(ActivityCopy.accesses(42), "42 accesos")
        XCTAssertEqual(ActivityCopy.via("google"), "Google")
        XCTAssertEqual(ActivityCopy.via("credentials"), "Email")
        XCTAssertEqual(ActivityCopy.via("azure"), "Microsoft")
        XCTAssertEqual(ActivityCopy.via("google-native"), "Google (app anterior)")
        XCTAssertEqual(ActivityCopy.via("otro"), "otro")
        XCTAssertEqual(ActivityCopy.showAll(shown: 12, total: 12), "Ver los 12")
        XCTAssertEqual(ActivityCopy.showAll(shown: 20, total: 85), "Ver los últimos 20")
        XCTAssertEqual(ActivityCopy.history(85), "Historial de accesos · 85")
        XCTAssertEqual(ActivityScope.allCases.map(ActivityCopy.scope), ["Todos", "Activos", "Inactivos"])
        XCTAssertEqual(ActivityCopy.status(.never), "Sin actividad")
    }
}
