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

private func notice(
    _ id: String, _ ministry: AppMinistry? = .worship, at createdAt: String, unread: Bool = true, path: String? = "/me"
) -> MemberNotice {
    MemberNotice(id: id, ministry: ministry, kind: "assignments", title: "T \(id)", body: "B", path: path, createdAt: createdAt, unread: unread)
}

/// N-N1 («Avisos»): the three doors' golden the server suite builds (`native/contract/notices-bodies.json`), decoded
/// defensively; the row's time; the bell's badge.
final class NoticesContractTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("notices-bodies.json")) as? [String: Any])
    }

    /// An answer as `{status, body}` (the profile golden's shape), or the bare body of a 200.
    private func answer(_ key: String) throws -> (status: Int, body: Any) {
        let answers = try XCTUnwrap(contract["answers"] as? [String: Any])
        let entry = try XCTUnwrap(answers[key], key)
        if let wrapped = entry as? [String: Any], let body = wrapped["body"] {
            return ((wrapped["status"] as? Int) ?? 200, body)
        }
        return (200, entry)
    }

    /// The refusal as `{status, body}`, a bare error body, or the error's text alone.
    private func refusal(_ key: String) throws -> (status: Int, body: Data) {
        let refusals = try XCTUnwrap(contract["refusals"] as? [String: Any])
        let entry = try XCTUnwrap(refusals[key], key)
        if let wrapped = entry as? [String: Any], let body = wrapped["body"] {
            return ((wrapped["status"] as? Int) ?? 400, try JSONSerialization.data(withJSONObject: body))
        }
        if let text = entry as? String {
            return (400, try JSONSerialization.data(withJSONObject: ["error": text]))
        }
        return (400, try JSONSerialization.data(withJSONObject: entry))
    }

    private func unread(_ raw: Any?) throws -> [AppMinistry: Int] {
        let object = try XCTUnwrap(raw as? [String: Any])
        var out: [AppMinistry: Int] = [:]
        for ministry in AppMinistry.allCases {
            let value = (object[ministry.rawValue] as? Int) ?? 0
            if value > 0 { out[ministry] = value }
        }
        return out
    }

    func testTheListDecodesFromTheGolden() throws {
        let (status, raw) = try answer("list")
        XCTAssertEqual(status, 200)
        let list = try JSONDecoder().decode(NoticesList.self, from: JSONSerialization.data(withJSONObject: raw))
        let object = try XCTUnwrap(raw as? [String: Any])
        let items = try XCTUnwrap(object["items"] as? [[String: Any]])
        XCTAssertFalse(items.isEmpty, "the golden shows at least one aviso")
        XCTAssertEqual(list.items.count, items.count, "every aviso of the golden is read")
        for (decoded, golden) in zip(list.items, items) {
            XCTAssertEqual(decoded.id, golden["id"] as? String)
            XCTAssertEqual(decoded.title, golden["title"] as? String)
            XCTAssertEqual(decoded.body, golden["body"] as? String)
            XCTAssertEqual(decoded.path, golden["path"] as? String)
            XCTAssertEqual(decoded.kind, golden["kind"] as? String)
            XCTAssertEqual(decoded.createdAt, golden["createdAt"] as? String)
            XCTAssertEqual(decoded.unread, golden["unread"] as? Bool)
            XCTAssertEqual(decoded.ministry?.rawValue, golden["ministry"] as? String)
            XCTAssertNotNil(ActivityClock.parse(decoded.createdAt), "an ISO instant")
        }
        let dates = list.items.compactMap { ActivityClock.parse($0.createdAt) }
        XCTAssertEqual(dates, dates.sorted(by: >), "newest first")
        XCTAssertEqual(list.unread.counts, try unread(object["unread"]))
    }

    func testTheEmptyListIsEmpty() throws {
        let (status, raw) = try answer("listEmpty")
        XCTAssertEqual(status, 200)
        let list = try JSONDecoder().decode(NoticesList.self, from: JSONSerialization.data(withJSONObject: raw))
        XCTAssertTrue(list.items.isEmpty)
        XCTAssertEqual(list.unread.total, 0)
    }

    func testTheCountAndReadAnswersDecode() throws {
        for key in ["count", "read"] {
            let (status, raw) = try answer(key)
            XCTAssertEqual(status, 200, key)
            let decoded = try JSONDecoder().decode(NoticeUnreadAnswer.self, from: JSONSerialization.data(withJSONObject: raw))
            let object = try XCTUnwrap(raw as? [String: Any])
            XCTAssertEqual(decoded.unread.counts, try unread(object["unread"]), key)
        }
    }

    /// Through the real client: the body the door expects, the counts it answers, and a refusal read as «not
    /// marked» so the phone rolls back.
    func testTheMarkDoorSendsTheBodyAndReadsTheAnswerOrTheRefusal() async throws {
        let config = AppConfig(origin: "https://owt-backstage.vercel.app")
        let transport = ScriptedTransport()
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600)))
        let authority = SessionAuthority(config: config, store: store, transport: transport)
        _ = try await authority.restore()
        let api = APIClient(config: config, authority: authority, transport: transport)
        let path = "/api/app/v1/me/notices/read"

        let (_, readRaw) = try answer("read")
        let readJSON = String(decoding: try JSONSerialization.data(withJSONObject: readRaw), as: UTF8.self)
        transport.enqueue(path, .init(status: 200, json: readJSON))
        let counts = try await api.markNoticesRead(.ids(["memberNotice.a"]))
        let expected = try JSONDecoder().decode(NoticeUnreadAnswer.self, from: Data(readJSON.utf8)).unread
        XCTAssertEqual(counts, expected)
        let sent = try XCTUnwrap(transport.requests(to: path).last?.httpBody)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(body["ids"] as? [String], ["memberNotice.a"])
        XCTAssertNil(body["all"])

        let refused = try refusal("read")
        transport.enqueue(path, .init(status: refused.status, json: String(decoding: refused.body, as: UTF8.self)))
        let none = try await api.markNoticesRead(.all(through: "2026-12-11T18:00:00.000Z"))
        XCTAssertNil(none, "a refusal marks nothing")
        let all = try XCTUnwrap(transport.requests(to: path).last?.httpBody)
        let allBody = try XCTUnwrap(JSONSerialization.jsonObject(with: all) as? [String: Any])
        XCTAssertEqual(allBody["all"] as? Bool, true)
        XCTAssertEqual(allBody["through"] as? String, "2026-12-11T18:00:00.000Z")
        XCTAssertNil(allBody["ids"])

        let lost = try await api.markNoticesRead(.ids(["memberNotice.b"]))
        XCTAssertNil(lost, "no answer: not marked")
    }

    func testAnUnknownMinistryOrKindOrABrokenRowNeverEmptiesTheList() throws {
        let json = #"""
        {"items":[
          {"id":"memberNotice.1","ministry":"media","kind":"newThing","title":"Uno","body":"b","path":"/","createdAt":"2026-12-11T18:00:00.000Z","unread":true},
          {"id":"memberNotice.2","title":"Sin fecha"},
          {"id":"memberNotice.3","ministry":"jovenes","kind":"jovenesAssigned","title":"Tres","createdAt":"2026-12-10T18:00:00Z"}
        ],"unread":{"worship":2,"jovenes":"x","media":4}}
        """#
        let list = try JSONDecoder().decode(NoticesList.self, from: Data(json.utf8))
        XCTAssertEqual(list.items.map(\.id), ["memberNotice.1", "memberNotice.3"], "only the row that cannot be read is dropped")
        XCTAssertNil(list.items[0].ministry, "an unknown ministry is no tag, not a failure")
        XCTAssertEqual(list.items[0].kind, "newThing")
        XCTAssertEqual(list.items[1].ministry, .jovenes)
        XCTAssertEqual(list.items[1].body, "")
        XCTAssertNil(list.items[1].path)
        XCTAssertFalse(list.items[1].unread)
        XCTAssertEqual(list.unread.counts, [.worship: 2], "a count that is not a number reads as 0")
        XCTAssertThrowsError(try JSONDecoder().decode(NoticesList.self, from: Data("{}".utf8)), "no items is not «No tienes avisos»")
    }

    func testTheBadge() {
        XCTAssertNil(NoticesCopy.badge(0))
        XCTAssertEqual(NoticesCopy.badge(5), "5")
        XCTAssertEqual(NoticesCopy.badge(9), "9")
        XCTAssertEqual(NoticesCopy.badge(10), "9+")
        XCTAssertEqual(NoticesCopy.badge(57), "9+")
        XCTAssertEqual(NoticesCopy.bellValue(0), "Ninguno sin leer")
        XCTAssertEqual(NoticesCopy.bellValue(1), "1 sin leer")
        XCTAssertEqual(NoticesCopy.bellValue(12), "12 sin leer")
    }

    /// What an iPad's button beside the list says, by where the aviso leads.
    func testTheButtonNamesWhatAnAvisoOpens() {
        XCTAssertEqual(NoticesCopy.open("/?service=r1"), "Abrir el servicio")
        XCTAssertEqual(NoticesCopy.open("/me/propose/r1"), "Abrir la propuesta")
        XCTAssertEqual(NoticesCopy.open("/jovenes/reunion/t1"), "Abrir la reunión")
        XCTAssertEqual(NoticesCopy.open("/admin?panel=disponibilidad"), "Abrir en Admin")
        for path in [nil, "/", "/algo-nuevo"] as [String?] { XCTAssertEqual(NoticesCopy.open(path), "Abrir") }
    }

    /// D8: the switch's dot shows for another ministry with unread avisos OR (Alabanza, admin) proposals to review.
    func testTheSwitchsDotFromBothSources() {
        let options: [AppMinistry] = [.worship, .jovenes, .kids]
        let onlyAvisos = MinistrySwitch(current: .jovenes, options: options, avisos: [.worship: 1]) { _ in }
        XCTAssertTrue(onlyAvisos.othersPending)
        XCTAssertTrue(onlyAvisos.waits(.worship))
        let onlyProposals = MinistrySwitch(current: .jovenes, options: options, proposals: [.worship: 3]) { _ in }
        XCTAssertTrue(onlyProposals.othersPending)
        let both = MinistrySwitch(current: .kids, options: options, avisos: [.worship: 2], proposals: [.worship: 3]) { _ in }
        XCTAssertTrue(both.othersPending)
        XCTAssertFalse(both.waits(.jovenes))
        // What waits in the ministry showing is no dot.
        XCTAssertFalse(MinistrySwitch(current: .worship, options: options, avisos: [.worship: 2], proposals: [.worship: 3]) { _ in }.othersPending)
        XCTAssertTrue(MinistrySwitch(current: .worship, options: options, avisos: [.jovenes: 1]) { _ in }.othersPending, "a Jóvenes aviso (N-N2)")
        XCTAssertFalse(MinistrySwitch(current: .jovenes, options: options, avisos: [.worship: 0], proposals: [.worship: 0]) { _ in }.othersPending)
        XCTAssertFalse(MinistrySwitch(current: .jovenes, options: [.jovenes, .kids], avisos: [.worship: 4]) { _ in }.othersPending, "only the ministries in the switch")
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 2, proposals: 3), "Alabanza · 2 avisos · 3 propuestas")
    }

    func testTheSpokenRow() {
        let read = MemberNotice(id: "a", ministry: nil, kind: "x", title: "Título", body: "", path: nil, createdAt: "", unread: false)
        XCTAssertEqual(NoticeRow.spoken(read, time: ""), "Título")
        let unread = MemberNotice(id: "b", ministry: .worship, kind: "setlist", title: "Setlist", body: "Listo", path: "/", createdAt: "", unread: true)
        XCTAssertEqual(NoticeRow.spoken(unread, time: "Hace 2 h"), "Sin leer. Alabanza. Setlist. Listo. Hace 2 h")
    }

    func testTheRowTime() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City")!
        // 12:00 in Mexico City on 2026-12-11.
        let clock = NoticesClock(now: instant("2026-12-11T18:00:00Z"), calendar: calendar)
        XCTAssertEqual(clock.label("2026-12-11T17:59:30.000Z"), "Ahora")
        XCTAssertEqual(clock.label("2026-12-11T18:00:20Z"), "Ahora", "a server clock a little ahead")
        XCTAssertEqual(clock.label("2026-12-11T17:55:00Z"), "Hace 5 min")
        XCTAssertEqual(clock.label("2026-12-11T16:00:00Z"), "Hace 2 h")
        XCTAssertEqual(clock.label("2026-12-11T13:30:00Z"), "Hace 4 h")
        // Past the relative hours: by calendar day, as «Actividad».
        XCTAssertTrue(clock.label("2026-12-11T09:14:00Z").hasPrefix("Hoy 3:14"))
        XCTAssertTrue(clock.label("2026-12-11T07:00:00Z").hasPrefix("Hoy 1:00"))
        XCTAssertEqual(clock.label("2026-12-10T23:00:00Z"), "Ayer", "17:00 yesterday, 19 hours ago")
        XCTAssertEqual(clock.label("2026-12-10T17:00:00Z"), "Ayer")
        XCTAssertEqual(clock.label("2026-12-08T17:00:00Z"), "Hace 3 días")
        XCTAssertTrue(clock.label("2026-11-12T17:00:00Z").hasPrefix("12 nov"))
        XCTAssertEqual(clock.label("not a date"), "")
        // Under its day, the hour says it: the day is the title above.
        XCTAssertEqual(clock.timeInDay("2026-12-11T16:00:00Z"), "Hace 2 h")
        XCTAssertEqual(clock.timeInDay("2026-12-11T09:14:00Z"), "3:14")
        XCTAssertEqual(clock.timeInDay("2026-12-08T17:05:00Z"), "11:05")
        XCTAssertEqual(clock.timeInDay("not a date"), "")
    }

    func testTheAvisosGoUnderTheirDay() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City")!
        // 12:00 in Mexico City on Friday 2026-12-11.
        let clock = NoticesClock(now: instant("2026-12-11T18:00:00Z"), calendar: calendar)
        let days = clock.days([
            notice("ahead", at: "2026-12-11T18:00:20Z"),
            notice("today", at: "2026-12-11T06:30:00Z"),
            // 23:30 on the 10th there, though already the 11th in UTC.
            notice("late", at: "2026-12-11T05:30:00Z"),
            notice("broken", at: "not a date"),
            notice("older", at: "2026-12-08T17:00:00Z"),
            notice("lastYear", at: "2025-12-30T17:00:00Z"),
        ])
        XCTAssertEqual(days.map(\.title), ["Hoy", "Ayer", "Martes 8 de diciembre", "Martes 30 de diciembre de 2025"])
        XCTAssertEqual(days.map { $0.items.map(\.id) }, [["ahead", "today"], ["late", "broken"], ["older"], ["lastYear"]])
        XCTAssertEqual(clock.days([notice("broken", at: "")]).map(\.title), [NoticesCopy.undated])
        XCTAssertTrue(clock.days([]).isEmpty)
    }

    /// Every category the server sends (`PUSH_PREF_FIELDS`, app/utils/pushPrefs.ts) has its icon, and none is a check:
    /// one category holds «Te toca» and «Ya no te toca».
    func testEveryCategoryHasAnIconAndNoneIsACheck() {
        let categories = [
            "assignments", "proposals", "reminders", "setlist",
            "jovenesAssigned", "jovenesDates", "jovenesClasses", "jovenesReminders", "jovenesMusic", "kidsAssigned",
        ]
        for category in categories {
            XCTAssertNotEqual(NoticeKind(category), .other, category)
        }
        XCTAssertEqual(NoticeKind("newThing"), .other)
        for kind in categories.map(NoticeKind.init) + [.other] {
            XCTAssertFalse(kind.symbol.contains("checkmark"), kind.symbol)
        }
    }

    func testAnAvisosColourFollowsWhatItSays() {
        func tone(_ title: String, _ body: String = "") -> NoticeTone { NoticeTone.of(title: title, body: body) }
        XCTAssertEqual(tone("Propuesta aprobada"), .good)
        for title in [
            "Cambios solicitados", "Propuesta reabierta", "Conflicto de disponibilidad", "Un lugar quedó libre",
            "Cambió tu servicio", "Cambió el setlist", "Ya no te toca en Kids",
        ] {
            XCTAssertEqual(tone(title), .attention, title)
        }
        XCTAssertEqual(tone("Tu participación", "Ya no estás en el servicio del domingo 13 dic."), .attention)
        for title in ["Te toca en Kids", "Mensaje del pastor", "Recordatorio de servicio", "Nueva propuesta"] {
            XCTAssertEqual(tone(title), .plain, title)
        }
    }

    // MARK: A line's tone

    func testOnlyGoodNewsWearsTheCheck() {
        XCTAssertTrue(AppToast.good("Publicado").symbol.contains("checkmark"))
        for toast in [AppToast.bad("Ya no puedes planear Jóvenes."), .info("Ya estaba así")] {
            XCTAssertFalse(toast.symbol.contains("checkmark"), toast.text)
        }
    }

    /// A class or a meeting someone else changed or deleted is not saved: its line never reads as done.
    func testAWriteThatDidNotLandNeverEndsInGoodNews() {
        for write in [PlannerWrite.stale, .gone] {
            guard case .close(let sheet, _) = ClassesEnd.sheet(write, created: false, deleting: false),
                  case .close(let action, _) = ClassesEnd.action(write, success: "Listo"),
                  case .close(let meeting, _) = PlannerSheetEnd.of(write, created: false, deleting: false, date: "2026-12-19", month: "2026-12")
            else { return XCTFail("a changed or deleted row closes its sheet") }
            XCTAssertEqual([sheet.tone, action.tone, meeting.tone], [.bad, .bad, .bad])
        }
    }
}

/// D8's store over fake calls: unread per ministry, optimistic marks and their rollback, «Marcar todo» up to the newest
/// aviso shown, the re-ask after a push, sign-out.
@MainActor
final class NoticesStoreTests: XCTestCase {
    private final class Fake {
        var lists: [NoticesListOutcome] = []
        var counts: [NoticeUnread?] = []
        var reads: [NoticeUnread?] = []
        var bodies: [NoticesReadBody] = []
        var countCalls = 0
        var scheduled: [(TimeInterval, @MainActor () -> Void)] = []
        /// Runs inside the next mark, before it answers.
        var duringRead: (@MainActor () -> Void)?
        /// Runs inside the next count read, before it answers.
        var duringCount: (@MainActor () -> Void)?
        /// Parks the next mark (or count) until the test resumes it, so a read can land while it is on its way.
        var holdRead = false
        var readGate: CheckedContinuation<Void, Never>?
        var holdCount = false
        var countGate: CheckedContinuation<Void, Never>?

        @MainActor
        var calls: NoticesCalls {
            NoticesCalls(
                list: { [self] in lists.isEmpty ? .failed : lists.removeFirst() },
                count: { [self] in
                    countCalls += 1
                    let hook = duringCount
                    duringCount = nil
                    hook?()
                    if holdCount {
                        holdCount = false
                        await withCheckedContinuation { self.countGate = $0 }
                    }
                    return counts.isEmpty ? nil : counts.removeFirst()
                },
                read: { [self] body in
                    bodies.append(body)
                    let hook = duringRead
                    duringRead = nil
                    hook?()
                    if holdRead {
                        holdRead = false
                        await withCheckedContinuation { self.readGate = $0 }
                    }
                    return reads.isEmpty ? nil : reads.removeFirst()
                },
                after: { [self] delay, work in scheduled.append((delay, work)) }
            )
        }
    }

    private let three: [MemberNotice] = [
        notice("memberNotice.c", .worship, at: "2026-12-11T18:00:00.000Z"),
        notice("memberNotice.b", .jovenes, at: "2026-12-11T17:00:00.000Z"),
        notice("memberNotice.a", .worship, at: "2026-12-10T17:00:00.000Z", unread: false),
    ]

    private func loaded(_ fake: Fake, items: [MemberNotice]? = nil, unread: [AppMinistry: Int] = [.worship: 1, .jovenes: 1]) async -> NoticesStore {
        fake.lists = [.loaded(NoticesList(items: items ?? three, unread: NoticeUnread(unread)))]
        let store = NoticesStore(calls: fake.calls)
        await store.load()
        return store
    }

    func testTheListAndTheUnreadPerMinistry() async {
        let fake = Fake()
        let store = await loaded(fake, unread: [.worship: 3, .jovenes: 1])
        XCTAssertTrue(store.loaded)
        XCTAssertEqual(store.items.map(\.id), ["memberNotice.c", "memberNotice.b", "memberNotice.a"])
        XCTAssertEqual(store.unread[.worship], 3, "the door's counts, which reach past the 50 shown")
        XCTAssertEqual(store.unread[.jovenes], 1)
        XCTAssertEqual(store.unread[.kids], 0)
        XCTAssertEqual(store.totalUnread, 4)
    }

    func testAFailedReadKeepsTheLastListAndSaysSo() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.lists = [.failed]
        await store.load()
        XCTAssertEqual(store.items.count, 3, "the last list stays")
        XCTAssertEqual(store.line, NoticesCopy.loadFailed)
        XCTAssertEqual(store.totalUnread, 2)

        let first = NoticesStore(calls: Fake().calls)
        await first.load()
        XCTAssertFalse(first.loaded, "a first failure is never «No tienes avisos»")
        XCTAssertEqual(first.line, NoticesCopy.loadFailed)
    }

    func testAMarkIsOptimisticAndTakesTheDoorsCounts() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.reads = [NoticeUnread([.jovenes: 1])]
        var duringRow: Bool?
        var duringCount: Int?
        fake.duringRead = { [weak store] in
            duringRow = store?.items.first { $0.id == "memberNotice.c" }?.unread
            duringCount = store?.unread[.worship]
        }
        await store.markRead("memberNotice.c")
        XCTAssertEqual(duringRow, false, "the dot goes at once")
        XCTAssertEqual(duringCount, 0, "the count drops at once")
        XCTAssertEqual(fake.bodies, [.ids(["memberNotice.c"])])
        XCTAssertEqual(store.unread.counts, [.jovenes: 1])
        XCTAssertNil(store.markLine)
    }

    func testAMarkThatDoesNotLandComesBack() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.reads = [nil]
        await store.markRead("memberNotice.b")
        XCTAssertEqual(store.items.first { $0.id == "memberNotice.b" }?.unread, true, "the dot comes back")
        XCTAssertEqual(store.unread.counts, [.worship: 1, .jovenes: 1], "so does the count")
        XCTAssertEqual(store.markLine, NoticesCopy.markFailed)
    }

    func testARowAlreadyReadSendsNothing() async {
        let fake = Fake()
        let store = await loaded(fake)
        await store.markRead("memberNotice.a")
        await store.markRead("memberNotice.nope")
        XCTAssertTrue(fake.bodies.isEmpty)
    }

    func testACountThatLandsDuringAMarkCannotPutTheOldNumberBack() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.holdRead = true
        fake.reads = [NoticeUnread([.jovenes: 1])]
        let mark = Task { await store.markRead("memberNotice.c") }
        while fake.readGate == nil { await Task.yield() }
        // The mark is on its way; a count answers the old numbers.
        fake.counts = [NoticeUnread([.worship: 1, .jovenes: 1])]
        await store.refreshCount()
        XCTAssertEqual(store.unread[.worship], 0, "the dot does not come back")
        fake.readGate?.resume()
        await mark.value
        XCTAssertEqual(store.unread.counts, [.jovenes: 1], "the mark's own answer")
    }

    func testACountThatStartedBeforeAMarkCarriesNoCounts() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.holdCount = true
        fake.counts = [NoticeUnread([.worship: 1, .jovenes: 1])]
        let count = Task { await store.refreshCount() }
        while fake.countGate == nil { await Task.yield() }
        fake.reads = [NoticeUnread([.worship: 1])]
        await store.markRead("memberNotice.b")
        fake.countGate?.resume()
        await count.value
        XCTAssertEqual(store.unread.counts, [.worship: 1], "read before the mark: its numbers are older")
    }

    func testMarkAllGoesUpToTheNewestShown() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.reads = [NoticeUnread([.worship: 1])]
        var during: Int?
        fake.duringRead = { [weak store] in during = store?.totalUnread }
        await store.markAllRead()
        XCTAssertEqual(fake.bodies, [.all(through: "2026-12-11T18:00:00.000Z")], "the newest createdAt shown")
        XCTAssertEqual(during, 0, "optimistic")
        XCTAssertFalse(store.hasUnreadShown)
        XCTAssertEqual(store.unread.counts, [.worship: 1], "an aviso recorded since stays unread, as the door says")
        XCTAssertFalse(store.markingAll)
    }

    func testMarkAllThatDoesNotLandComesBack() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.reads = [nil]
        await store.markAllRead()
        XCTAssertEqual(store.items.filter(\.unread).map(\.id), ["memberNotice.c", "memberNotice.b"])
        XCTAssertEqual(store.items.first { $0.id == "memberNotice.a" }?.unread, false, "a row read before stays read")
        XCTAssertEqual(store.unread.counts, [.worship: 1, .jovenes: 1])
        XCTAssertEqual(store.markLine, NoticesCopy.markFailed)
    }

    func testMarkAllWithNothingShownSendsNothing() async {
        let fake = Fake()
        let store = await loaded(fake, items: [], unread: [:])
        await store.markAllRead()
        XCTAssertTrue(fake.bodies.isEmpty)
    }

    func testAListThatLandsDuringAMarkKeepsTheRowRead() async {
        let fake = Fake()
        let store = await loaded(fake)
        fake.holdRead = true
        fake.reads = [NoticeUnread([.jovenes: 1])]
        let mark = Task { await store.markRead("memberNotice.c") }
        while fake.readGate == nil { await Task.yield() }
        fake.lists = [.loaded(NoticesList(items: three, unread: NoticeUnread([.worship: 1, .jovenes: 1])))]
        await store.load()
        XCTAssertEqual(store.items.first { $0.id == "memberNotice.c" }?.unread, false, "the row stays read")
        XCTAssertEqual(store.unread[.worship], 0, "and its count")
        fake.readGate?.resume()
        await mark.value
        XCTAssertEqual(store.unread.counts, [.jovenes: 1])
    }

    func testAPushAsksNowAndAgainAfterThreeSeconds() async {
        let fake = Fake()
        fake.counts = [NoticeUnread([.worship: 1]), NoticeUnread([.worship: 2])]
        let store = NoticesStore(calls: fake.calls)
        store.pushArrived()
        for _ in 0..<50 where fake.countCalls < 1 { await Task.yield() }
        XCTAssertEqual(fake.countCalls, 1)
        XCTAssertEqual(store.unread[.worship], 1)
        XCTAssertEqual(fake.scheduled.count, 1)
        XCTAssertEqual(fake.scheduled.first?.0, 3)
        fake.scheduled.first?.1()
        for _ in 0..<50 where fake.countCalls < 2 { await Task.yield() }
        XCTAssertEqual(fake.countCalls, 2)
        XCTAssertEqual(store.unread[.worship], 2, "the record that committed after the push")
    }

    func testSignOutClearsEverythingAndALateAnswerLandsForNobody() async {
        let fake = Fake()
        let store = await loaded(fake)
        store.pushArrived()
        for _ in 0..<50 where fake.countCalls < 1 { await Task.yield() }
        store.reset()
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertFalse(store.loaded)
        XCTAssertEqual(store.totalUnread, 0)
        let before = fake.countCalls
        fake.scheduled.last?.1()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(fake.countCalls, before, "the re-ask after a push is not the next person's")

        // A count on its way at sign-out lands for nobody.
        let late = Fake()
        late.counts = [NoticeUnread([.worship: 4])]
        let next = NoticesStore(calls: late.calls)
        late.duringCount = { [weak next] in next?.reset() }
        await next.refreshCount()
        XCTAssertEqual(next.totalUnread, 0)
    }

    func testTheReadBodies() throws {
        let ids = try XCTUnwrap(NoticesReadBody.ids(["memberNotice.a"]).encoded())
        XCTAssertEqual(try XCTUnwrap(JSONSerialization.jsonObject(with: ids) as? [String: Any]) as NSDictionary, ["ids": ["memberNotice.a"]] as NSDictionary)
        let all = try XCTUnwrap(NoticesReadBody.all(through: "2026-12-11T18:00:00.000Z").encoded())
        XCTAssertEqual(
            try XCTUnwrap(JSONSerialization.jsonObject(with: all) as? [String: Any]) as NSDictionary,
            ["all": true, "through": "2026-12-11T18:00:00.000Z"] as NSDictionary
        )
        let many = try XCTUnwrap(NoticesReadBody.ids((0..<80).map { "memberNotice.\($0)" }).encoded())
        let manyIds = try XCTUnwrap((JSONSerialization.jsonObject(with: many) as? [String: Any])?["ids"] as? [String])
        XCTAssertEqual(manyIds.count, 50, "the door takes 1 to 50")
    }
}
