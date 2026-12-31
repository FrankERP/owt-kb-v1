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

    // MARK: Beside the list (a wide screen)

    func testWhatShowsBesideTheListIsTheChoiceElseTheNextDay() throws {
        let entries = try window().entries(.all)
        func beside(_ pick: CalendarPick?, _ list: [CalendarEntry], today: String = "2026-12-10") -> [String] {
            CalendarMath.beside(pick, in: list, today: today).map(\.id)
        }
        XCTAssertEqual(beside(nil, entries), ["j-t1"], "the next day with something, never a past one")
        XCTAssertEqual(beside(.day("2026-12-24"), entries), ["s-esp24a", "s-esp24b"])
        XCTAssertEqual(beside(.entry("s-sat5"), entries), ["s-sat5"], "a past one, when it was chosen")
        // Filtered out, or in another window: the list does not hold it, so neither does the other side.
        XCTAssertEqual(beside(.entry("j-t1"), try window().entries(.worship)), ["s-sun13"])
        XCTAssertEqual(beside(.day("2026-12-11"), entries), ["j-t1"], "an empty day")
        XCTAssertEqual(beside(nil, entries, today: "2027-01-01"), ["s-esp24a", "s-esp24b"], "past the last day, that day")
        XCTAssertEqual(beside(.entry("s-sat5"), []), [])
    }

    /// «Quién ya lo vio»: what the list shows by itself was opened by nobody, but for what comes next from today.
    func testOnlyWhatWasChosenOrComesNextCountsAsOpened() throws {
        let december = try window()
        func opened(_ pick: CalendarPick?, _ window: CalendarWindow) -> Bool {
            CalendarMath.opened(pick, shown: CalendarMath.beside(pick, in: window.entries(.all), today: window.today), window: window)
        }
        func seen(month: String, today: String) -> CalendarWindow {
            CalendarWindow(month: month, today: today, services: december.services, kids: december.kids, jovenes: december.jovenes)
        }
        XCTAssertTrue(opened(nil, december), "what comes next")
        let other = seen(month: "2026-11", today: "2026-12-10")
        XCTAssertFalse(opened(nil, other), "another month, only looked at")
        XCTAssertTrue(opened(.entry("s-sun13"), other), "chosen there")
        XCTAssertTrue(opened(.day("2026-12-24"), other))
        XCTAssertFalse(opened(.entry("s-gone"), other), "chosen in the month before, and not here")
        XCTAssertFalse(opened(nil, seen(month: "2026-12", today: "2026-12-30")), "the last day, already past")
        XCTAssertFalse(CalendarMath.opened(nil, shown: [], window: december))
    }

    func testAChoiceMovesWithTheWidthAndBack() throws {
        let entries = try window().entries(.all)
        let sunday = service("sun13", .sunday, "2026-12-13", time: "11:00", mine: true)
        let song = Route.song(SongSeed(slug: "santo", title: "Santo"))

        // A service with a song over it: the song stays on top, both ways.
        let beside = CalendarNavigation(path: [song], pick: .entry("s-sun13"))
        let stacked = beside.narrow(entries: entries)
        XCTAssertEqual(stacked, CalendarNavigation(path: [.service(sunday), song]))
        XCTAssertEqual(stacked.wide, beside)

        let target = CalendarMeetingTarget(try meeting("t1", "2026-12-12", time: "18:00"))
        let meetingBeside = CalendarNavigation(pick: .entry("j-t1"))
        XCTAssertEqual(meetingBeside.narrow(entries: entries), CalendarNavigation(meeting: target))
        XCTAssertEqual(CalendarNavigation(meeting: target).wide, meetingBeside)

        // A day is a sheet on a narrow screen, unless something it opened covers it.
        let day = CalendarNavigation(pick: .day("2026-12-24"))
        XCTAssertEqual(day.narrow(entries: entries), CalendarNavigation(day: CalendarDay(date: "2026-12-24")))
        XCTAssertEqual(CalendarNavigation(path: [song], pick: .day("2026-12-24")).narrow(entries: entries), CalendarNavigation(path: [song]))

        // Nothing chosen opens nothing; a page of another kind stays where it was.
        XCTAssertEqual(CalendarNavigation().narrow(entries: entries), CalendarNavigation())
        XCTAssertEqual(CalendarNavigation(path: [.myAvailability]).wide, CalendarNavigation(path: [.myAvailability]))
        XCTAssertEqual(CalendarNavigation(pick: .entry("s-gone")).narrow(entries: entries), CalendarNavigation())
    }

    /// Side by side only when each side gets a phone's width.
    func testTheTwoSidesOfAPage() throws {
        XCTAssertNil(PageColumns.widths(353), "a phone")
        XCTAssertNil(PageColumns.widths(704), "an iPad mini standing up")
        for room: CGFloat in [760, 794, 992, 1_080] {
            let widths = try XCTUnwrap(PageColumns.widths(room))
            XCTAssertEqual(widths.first + widths.second + PageColumns.gutter, room, accuracy: 0.01)
            XCTAssertGreaterThanOrEqual(widths.second, AdaptiveLayout.gridCardMinimum)
            XCTAssertGreaterThanOrEqual(widths.first, widths.second)
            XCTAssertLessThanOrEqual(widths.first, AdaptiveLayout.column)
        }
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

    /// The page is built a few cards at a time (`Gradually`): a month cut short still says how many it has.
    func testTheFirstRowsOfTheAgendaKeepTheirMonthsWholeCount() throws {
        let months = CalendarMath.agenda(try window().entries(.all), today: "2026-12-10", showPast: true).months
        let total = months.reduce(0) { $0 + $1.entries.count }
        let first = CalendarMath.first(4, of: months)
        XCTAssertEqual(first.map(\.id), ["2026-12"])
        XCTAssertEqual(first.first?.entries, Array(months[0].entries.prefix(4)))
        XCTAssertEqual(first.first?.count, 6)
        XCTAssertEqual(CalendarMath.first(total, of: months), months)
        XCTAssertEqual(CalendarMath.first(.max, of: months), months)
        XCTAssertEqual(CalendarMath.first(total - 1, of: months).reduce(0) { $0 + $1.entries.count }, total - 1)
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
