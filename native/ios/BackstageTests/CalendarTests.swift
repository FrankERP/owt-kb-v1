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

/// The Calendario tab (N-C1): the entries the window shows and their order, the «Ministerio» filter, the web's count
/// line and agenda fold, the month grid's marks and the legend, and the controller (a cached window, a failed month,
/// a ministry the door closes). Kids Sundays and Jóvenes meetings come from their goldens, so the shapes are the doors'.
@MainActor
final class CalendarTests: XCTestCase {
    private func service(_ id: String, _ kind: AppService.Kind, _ date: String, time: String? = nil, mine: Bool = false) -> AppService {
        AppService(
            id: id, kind: kind, date: date, time: time, title: id, worshipNight: false,
            seated: mine, mySeats: mine ? ["Keys"] : [], sections: [], songs: [], teamNotes: nil, pastorMessage: nil
        )
    }

    private func kidsSunday(_ date: String, mine: Bool) throws -> KidsMemberSunday {
        let golden = try XCTUnwrap(KidsTests.golden(KidsMemberBody.self, "member").sundays.first)
        let data = try JSONSerialization.data(withJSONObject: [
            "date": date, "mine": mine ? ["RG Grandes"] : [],
            "seats": golden.seats.map { ["seat": $0.seat, "label": $0.label, "pair": $0.pair as Any, "mine": false] },
        ])
        return try JSONDecoder().decode(KidsMemberSunday.self, from: data)
    }

    private func meeting(_ token: String, _ date: String, time: String?, published: Bool = true) throws -> JovenesMeeting {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-bodies.json")) as? [String: Any])
        let list = try XCTUnwrap((all["list"] as? [String: Any])?["body"] as? [String: Any])
        var raw = try XCTUnwrap((list["meetings"] as? [[String: Any]])?.first)
        raw["token"] = token
        raw["date"] = date
        raw["time"] = time ?? NSNull()
        raw["published"] = published
        return try JSONDecoder().decode(JovenesMeeting.self, from: JSONSerialization.data(withJSONObject: raw))
    }

    private func window() throws -> CalendarWindow {
        CalendarWindow(
            month: "2026-12", today: "2026-12-10",
            services: [
                service("sun13", .sunday, "2026-12-13", time: "11:00", mine: true),
                service("sat5", .saturday, "2026-12-05"),
                service("esp24b", .special, "2026-12-24", time: "20:00"),
                service("esp24a", .special, "2026-12-24", time: "18:00", mine: true),
            ],
            kids: [try kidsSunday("2026-12-13", mine: true)],
            jovenes: [try meeting("t1", "2026-12-12", time: "18:00"), try meeting("t2", "2026-12-19", time: nil, published: false)]
        )
    }

    func testEntriesRunByDateThenTimeAndADraftMeetingNeverShows() throws {
        let all = try window().entries(.all)
        XCTAssertEqual(all.map(\.id), ["s-sat5", "j-t1", "s-sun13", "k-2026-12-13", "s-esp24a", "s-esp24b"])
        XCTAssertEqual(try window().entries(.kids).map(\.id), ["k-2026-12-13"])
        XCTAssertEqual(try window().entries(.worship).count, 4)
        XCTAssertEqual(try window().entries(.jovenes).map(\.id), ["j-t1"])
    }

    func testTheCountLineIsTheWebs() throws {
        let all = try window().entries(.all)
        let mineInMeetings = all.filter { $0.date >= "2026-12-10" && $0.isMine }.count
        let current = CalendarMath.countLine(all, anchor: "2026-12", today: "2026-12-10")
        XCTAssertEqual(current.services, "5 servicios por venir")
        XCTAssertEqual(current.mine, "te toca en \(mineInMeetings)")
        let browsed = CalendarMath.countLine(all, anchor: "2027-01", today: "2026-12-10")
        XCTAssertEqual(browsed.services, "Sin servicios")
        XCTAssertNil(browsed.mine)
        XCTAssertEqual(CalendarMath.countLine([], anchor: "2026-12", today: "2026-12-10").services, "Sin servicios por venir")
    }

    func testTodaysMonthFoldsItsPastDaysAndABrowsedMonthShowsThemAll() throws {
        let all = try window().entries(.all)
        let folded = CalendarMath.agenda(all, today: "2026-12-10", showPast: false)
        XCTAssertEqual(folded.past, 1)
        XCTAssertEqual(folded.months.first?.entries.count, 5)
        XCTAssertEqual(CalendarMath.agenda(all, today: "2026-12-10", showPast: true).months.first?.entries.count, 6)
    }

    func testMarksLegendAndMonths() throws {
        let all = try window().entries(.all)
        let marks = CalendarMath.dayMarks(all)
        XCTAssertEqual(marks["2026-12-13"]?.tones, [.sunday, .kids])
        XCTAssertEqual(marks["2026-12-13"]?.mine, true)
        XCTAssertEqual(CalendarMath.legend(all).tones, [.saturday, .sunday, .special, .kids, .jovenes])
        XCTAssertTrue(CalendarMath.legend(all).mine)
        XCTAssertEqual(CalendarMath.months(from: "2026-11"), ["2026-11", "2026-12", "2027-01"])
        XCTAssertTrue(CalendarMath.isValid("2026-12"))
        XCTAssertFalse(CalendarMath.isValid("2026-13"))
        XCTAssertFalse(CalendarMath.isValid("1999-12"))
        XCTAssertFalse(CalendarMath.isValid("2101-01"))
    }

    func testTheMinistryFilterIsOfferedOnlyWithAnotherMinistry() {
        XCTAssertEqual(CalendarMinistry.options(kids: false, jovenes: false), [])
        XCTAssertEqual(CalendarMinistry.options(kids: true, jovenes: false), [.all, .worship, .kids])
        XCTAssertEqual(CalendarMinistry.options(kids: true, jovenes: true), [.all, .worship, .kids, .jovenes])
        XCTAssertEqual(CalendarMinistry.valid("jovenes", in: [.all, .worship, .kids]), .all)
        XCTAssertEqual(CalendarMinistry.valid("kids", in: [.all, .worship, .kids]), .kids)
    }

    func testTheControllerCachesWindowsAndKeepsAFailedMinistryApart() async {
        var asked: [String] = []
        var kidsAsked: [String] = []
        var jovenesAnswer: JovenesLoad = .unavailable
        let noon = ISO8601DateFormatter().date(from: "2026-12-10T18:00:00Z")!
        let c = CalendarController(clock: { noon })
        let calls = CalendarController.Calls(
            services: { m in
                asked.append(m)
                return m == "2027-03" ? .failed : .loaded(ServicesResponse(today: "2026-12-10", services: [self.service("s-\(m)", .sunday, "\(m)-06")]))
            },
            kids: { m in kidsAsked.append(m); return .failed },
            jovenes: { _ in jovenesAnswer },
            refreshMe: {}
        )
        c.attach(calls, reads: CalendarController.Reads(kids: true, jovenes: true))
        await c.loadIfNeeded()
        XCTAssertEqual(asked, ["2026-12"])
        XCTAssertEqual(kidsAsked, ["2026-12"])
        XCTAssertEqual(c.window?.kidsFailed, true)
        // The Jóvenes door's 404 (its rollout): no Jóvenes in the filter, and it is not asked again.
        XCTAssertTrue(c.jovenesClosed)
        XCTAssertEqual(c.ministries, [.all, .worship, .kids])

        await c.show(month: "2027-01")
        XCTAssertEqual(c.anchor, "2027-01")
        XCTAssertEqual(c.window?.month, "2027-01")
        XCTAssertNil(c.switching)
        await c.show(month: "2026-12")
        XCTAssertEqual(asked, ["2026-12", "2027-01"], "a window already read comes from memory")

        await c.show(month: "2027-03")
        XCTAssertEqual(c.phase, .failed)
        jovenesAnswer = .failed
        await c.show(month: "2027-02")
        XCTAssertEqual(c.window?.jovenesFailed, false)
    }

    func testACachedMonthShownWhileAnotherIsOnItsWayStaysShown() async {
        let noon = ISO8601DateFormatter().date(from: "2026-12-10T18:00:00Z")!
        let c = CalendarController(clock: { noon })
        var pending: CheckedContinuation<Void, Never>?
        let calls = CalendarController.Calls(
            services: { m in
                if m == "2027-01" { await withCheckedContinuation { pending = $0 } }
                return .loaded(ServicesResponse(today: "2026-12-10", services: [self.service("s-\(m)", .sunday, "\(m)-06")]))
            },
            kids: { _ in .noAccess },
            jovenes: { _ in .unavailable },
            refreshMe: {}
        )
        c.attach(calls, reads: CalendarController.Reads())
        await c.loadIfNeeded()
        let slow = Task { await c.show(month: "2027-01") }
        while pending == nil { await Task.yield() }
        XCTAssertEqual(c.switching, "2027-01")
        // Back to a month already read, while January is still on its way: January must not land over it.
        await c.show(month: "2026-12")
        pending?.resume()
        await slow.value
        XCTAssertEqual(c.anchor, "2026-12")
        XCTAssertEqual(c.window?.month, "2026-12")
        XCTAssertNil(c.switching)
    }

    func testTheReadsFollowTheMinistries() {
        let me = { (role: String, ministries: [String]) in
            Me(id: "m1", name: "Anel", alias: nil, photoUrl: nil, role: role, ministries: ministries)
        }
        XCTAssertEqual(CalendarController.Reads.of(me("member", ["worship"])), CalendarController.Reads(kids: false, jovenes: false))
        XCTAssertEqual(CalendarController.Reads.of(me("member", ["worship", "kids"])), CalendarController.Reads(kids: true, jovenes: false))
        XCTAssertEqual(CalendarController.Reads.of(me("super-admin", [])), CalendarController.Reads(kids: true, jovenes: true))
    }

    func testCDMXToday() {
        XCTAssertEqual(CalendarController.cdmxToday(ISO8601DateFormatter().date(from: "2026-12-11T03:00:00Z")!), "2026-12-10")
    }
}
