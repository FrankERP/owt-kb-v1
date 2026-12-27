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

/// J1 («Jóvenes» for the pastors): the golden the server suite builds from the real doors
/// (`native/contract/jovenes-bodies.json`), the web's own Calendario rules over the same inputs
/// (`native/contract/jovenes-calendar-cases.json`), the tabs (D5), the form (D4, D7) and the outcomes.
final class JovenesTests: XCTestCase {
    private var bodies: [String: Any] = [:]
    private var cases: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-bodies.json")) as? [String: Any])
        cases = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-calendar-cases.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func entry(_ value: Any?) throws -> (status: Int, data: Data) {
        let e = try XCTUnwrap(value as? [String: Any])
        return (try XCTUnwrap(e["status"] as? Int), try json(e["body"]))
    }

    /// The golden list, for the snapshots too.
    static func goldenBody() throws -> JovenesBody {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-bodies.json")) as? [String: Any])
        let list = try XCTUnwrap(all["list"] as? [String: Any])
        return try JSONDecoder().decode(JovenesBody.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(list["body"])))
    }

    private func listBody() throws -> JovenesBody {
        let list = try entry(bodies["list"])
        guard case .loaded(let body) = JovenesLoad.from(status: list.status, data: list.data) else {
            XCTFail("the golden list did not decode")
            throw XCTSkip("no body")
        }
        return body
    }

    // MARK: The read door

    func testTheGoldenListDecodes() throws {
        let body = try listBody()
        XCTAssertEqual(body.today, "2026-12-10")
        XCTAssertFalse(body.plans)
        XCTAssertEqual(body.groups.count, 5)
        XCTAssertEqual(body.parts.map(\.id), ["oracion", "dinamica1", "dinamica2", "platica"])
        let oracion = try XCTUnwrap(body.words("oracion"))
        XCTAssertEqual(oracion.music?.map(\.value), ["track", "alabanza"])
        XCTAssertEqual(oracion.music?.first?.chip, "Track")
        XCTAssertFalse(oracion.helpers)
        XCTAssertNil(body.words("dinamica1")?.music)
        XCTAssertTrue(body.words("dinamica1")?.helpers == true)

        let next = try XCTUnwrap(body.home.next.flatMap { body.meeting($0) })
        XCTAssertEqual(next.date, "2026-12-12")
        XCTAssertEqual(next.rev, "rev-sat")
        XCTAssertEqual(next.mine, ["Encargado", "Oración"])
        XCTAssertEqual(next.myForms.map(\.part), ["oracion"])
        XCTAssertEqual(next.othersForms.map(\.part), ["dinamica1", "dinamica2", "platica"])
        // Plática carries `mine: false` on purpose (its seat says «Comparte»); Oración is the reader's.
        XCTAssertEqual(next.program.filter(\.isMyPart).map(\.part), ["oracion"])
        XCTAssertTrue(next.program.first { $0.part == "oracion" }?.pending == true)
        XCTAssertEqual(next.program.first { $0.part == "alabanza" }?.songs?.map(\.title), ["Way Maker", "Rey de reyes"])

        // A4: a meeting with no form for the reader crosses no revision.
        let previous = try XCTUnwrap(body.home.previous.flatMap { body.meeting($0) })
        XCTAssertNil(previous.rev)
        XCTAssertTrue(previous.forms.isEmpty)
        // The Calendario lists only what is still to come (D8).
        XCTAssertFalse(body.coming.contains { $0.token == previous.token })
    }

    /// A program mixes parts and free lines in any order (ADR-0104), so both list their people the same way.
    func testEveryoneOnAStep() {
        func step(_ part: String?, name: String?, people: [JovenesPerson]) -> JovenesStep {
            JovenesStep(key: "k", label: "L", name: name, photo: nil, mine: false, part: part, people: people, songs: nil, pending: false)
        }
        let anel = JovenesPerson(name: "Anel", photo: nil, mine: false)
        let caro = JovenesPerson(name: "Caro", photo: nil, mine: true)
        XCTAssertEqual(step(nil, name: "Anel", people: []).everyone, [anel])
        XCTAssertEqual(step(nil, name: "Anel", people: [anel, caro]).everyone, [anel, caro])
        XCTAssertEqual(step(nil, name: nil, people: []).everyone, [])
        XCTAssertEqual(step("oracion", name: "Anel", people: [anel]).everyone, [anel])
        XCTAssertEqual(step("oracion", name: nil, people: []).everyone, [])
    }

    func testTheReadOutcomes() {
        XCTAssertEqual(JovenesLoad.from(status: 403, data: Data()), .unavailable)
        XCTAssertEqual(JovenesLoad.from(status: 404, data: Data("{\"error\":\"not_found\"}".utf8)), .unavailable)
        XCTAssertEqual(JovenesLoad.from(status: 503, data: Data()), .failed)
        XCTAssertEqual(JovenesLoad.from(status: 200, data: Data("{}".utf8)), .failed)
    }

    // MARK: The part door

    func testTheSaveOutcomes() throws {
        let save = try entry(bodies["save"])
        XCTAssertEqual(JovenesPartSave.from(status: save.status, data: save.data), .saved(rev: "rev-2"))
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        func outcome(_ key: String) throws -> JovenesPartSave {
            let e = try entry(errors[key])
            return JovenesPartSave.from(status: e.status, data: e.data)
        }
        XCTAssertEqual(try outcome("gone"), .gone)
        XCTAssertEqual(try outcome("stale"), .stale)
        XCTAssertEqual(try outcome("forbidden"), .partForbidden("No puedes editar esta parte."))
        XCTAssertEqual(try outcome("invalid"), .refused("Revisa lo que escribiste."))
        XCTAssertEqual(try outcome("unknown"), .unknown)
        // The guard's 403 (no message) and the rollout's 404 take D5's «refresh me» path.
        XCTAssertEqual(JovenesPartSave.from(status: 403, data: Data("{\"error\":\"forbidden\"}".utf8)), .noAccess)
        XCTAssertEqual(JovenesPartSave.from(status: 404, data: Data("{\"error\":\"not_found\"}".utf8)), .noAccess)
        // A 200 the app cannot read may have landed.
        XCTAssertEqual(JovenesPartSave.from(status: 200, data: Data("nope".utf8)), .unknown)
        XCTAssertEqual(JovenesPartSave.from(status: 200, data: Data("{\"ok\":true,\"rev\":null}".utf8)), .saved(rev: nil))
    }

    func testTheBodyCarriesOnlyTheWritersKeys() throws {
        let body = try listBody()
        let oracion = try XCTUnwrap(body.words("oracion"))
        let dinamica = try XCTUnwrap(body.words("dinamica1"))

        let a = JovenesPartValues(note: "  Hola  ", music: "track", helpers: "Toño").body(rev: "r1", words: oracion)
        let sentA = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(a)) as? [String: Any])
        XCTAssertEqual(Set(sentA.keys), ["_rev", "note", "music"])
        XCTAssertEqual(sentA["note"] as? String, "Hola")
        XCTAssertEqual(sentA["music"] as? String, "track")

        // An emptied field is sent as null, so the writer clears it (E5).
        let b = JovenesPartValues(note: " \n ", music: nil, helpers: "  ").body(rev: "r1", words: dinamica)
        let sentB = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(b)) as? [String: Any])
        XCTAssertEqual(Set(sentB.keys), ["_rev", "note", "helpers"])
        XCTAssertTrue(sentB["note"] is NSNull)
        XCTAssertTrue(sentB["helpers"] is NSNull)
        XCTAssertEqual(sentB["_rev"] as? String, "r1")
    }

    // MARK: The form (D4, A7, A11)

    func testChangedComparesTrimmedValues() {
        let base = JovenesPartValues(note: "Hola", music: "track", helpers: "")
        XCTAssertEqual(JovenesPartValues(note: " Hola\n", music: "track", helpers: "  ").trimmed, base)
        XCTAssertNotEqual(JovenesPartValues(note: "Hola", music: "alabanza", helpers: "").trimmed, base)
    }

    func testTheThreeWayCompare() {
        let base = JovenesPartValues(note: "", music: nil, helpers: "")
        let typed = JovenesPartValues(note: "Carrera ", music: nil, helpers: "")
        XCTAssertEqual(JovenesReconcile.compare(reloaded: JovenesPartValues(note: "Carrera", music: nil, helpers: ""), base: base, typed: typed), .landed)
        XCTAssertEqual(JovenesReconcile.compare(reloaded: base, base: base, typed: typed), .untouched)
        XCTAssertEqual(JovenesReconcile.compare(reloaded: JovenesPartValues(note: "Otra", music: nil, helpers: ""), base: base, typed: typed), .other)
    }

    func testASavedPartIsAppliedInMemory() throws {
        var body = try listBody()
        let token = try XCTUnwrap(body.home.next)
        body.applySaved(token: token, part: "oracion", values: JovenesPartValues(note: "Por la semana", music: "alabanza", helpers: ""), rev: "rev-9")
        let m = try XCTUnwrap(body.meeting(token))
        XCTAssertEqual(m.rev, "rev-9")
        let form = try XCTUnwrap(m.forms.first { $0.part == "oracion" })
        XCTAssertEqual(form.note, "Por la semana")
        XCTAssertEqual(form.music, "alabanza")
        let step = try XCTUnwrap(m.program.first { $0.part == "oracion" })
        XCTAssertEqual(step.note, "Por la semana")
        XCTAssertEqual(step.music, "Pide alabanza")
        // `owes`/`pending` are the reload's to correct (the server's one rule).
        XCTAssertTrue(form.owes)
        // An unknown answered revision keeps the old one: the reload decides.
        body.applySaved(token: token, part: "oracion", values: JovenesPartValues(note: "", music: nil, helpers: ""), rev: nil)
        XCTAssertEqual(body.meeting(token)?.rev, "rev-9")
        XCTAssertNil(body.meeting(token)?.forms.first { $0.part == "oracion" }?.note)
    }

    func testTheForegroundReloadRule() {
        let loaded = Date(timeIntervalSince1970: 1_797_000_000)
        let today = JovenesController.cdmxDay(loaded)
        XCTAssertFalse(JovenesController.isStale(loadedAt: loaded, today: today, now: loaded.addingTimeInterval(120)))
        XCTAssertTrue(JovenesController.isStale(loadedAt: loaded, today: today, now: loaded.addingTimeInterval(300)))
        XCTAssertTrue(JovenesController.isStale(loadedAt: loaded, today: "2000-01-01", now: loaded.addingTimeInterval(10)))
    }

    // MARK: Lengths (D7, A5)

    func testTrimAndLengthAreJavaScripts() throws {
        let trims = try XCTUnwrap(cases["trims"] as? [[String: Any]])
        XCTAssertEqual(trims.count, 6)
        for t in trims {
            let text = try XCTUnwrap(t["text"] as? String)
            XCTAssertEqual(JovenesText.trim(text), t["trimmed"] as? String, "trim of \(text.debugDescription)")
            XCTAssertEqual(JovenesText.length(text), t["utf16"] as? Int, "length of \(text.debugDescription)")
        }
    }

    func testInputStopsAtTheLimitOnWholeCharacters() {
        let text = String(repeating: "a", count: 299) + "🎸"
        XCTAssertEqual(JovenesText.length(text), 301)
        XCTAssertEqual(JovenesText.clip(text, limit: 300), String(repeating: "a", count: 299))
        XCTAssertEqual(JovenesText.oneLine("Toño\nLu"), "Toño Lu")
        // A huge paste is cut, not walked one character at a time from the end.
        let paste = String(repeating: "b", count: 200_000)
        XCTAssertEqual(JovenesText.clip(paste, limit: 120).utf16.count, 120)
        XCTAssertEqual(JovenesText.clip("   " + String(repeating: "c", count: 500), limit: 300), "   " + String(repeating: "c", count: 300))
    }

    // MARK: The Calendario (the web's rules over the same inputs)

    private func caseMeetings() throws -> [JovenesMeeting] {
        let raw = try XCTUnwrap(cases["meetings"] as? [[String: Any]])
        return try raw.map { m in
            let keys = try XCTUnwrap(m["keys"] as? [String])
            let labels = try XCTUnwrap(m["labels"] as? [String])
            let mine = m["mine"] as? Bool == true
            let shaped: [String: Any] = [
                "token": try XCTUnwrap(m["id"] as? String),
                "rev": NSNull(),
                "date": try XCTUnwrap(m["date"] as? String),
                "time": NSNull(), "arrival": NSNull(), "place": NSNull(),
                "heading": "Reunión",
                "published": true,
                "audience": zip(keys, labels).map { ["key": $0, "label": $1, "monogram": NSNull()] as [String: Any] },
                "seats": [Any](), "program": [Any](), "notes": NSNull(),
                "mine": mine ? ["Encargado"] : [String](),
                "editsProgram": false,
                "programEditable": false,
                "forms": [Any](),
            ]
            return try JSONDecoder().decode(JovenesMeeting.self, from: json(shaped))
        }
    }

    func testFiltersKeepWhatTheWebKeeps() throws {
        let meetings = try caseMeetings()
        let kept = try XCTUnwrap(cases["kept"] as? [String: [String]])
        for (filter, ids) in kept {
            XCTAssertEqual(JovenesCalendar.applyFilter(meetings, filter).map(\.token), ids, filter)
        }
        let offered = try JSONDecoder().decode([JovenesFilter].self, from: json(cases["filters"]))
        XCTAssertEqual(JovenesCalendar.validFilter("guerreras", in: offered), "guerreras")
        XCTAssertEqual(JovenesCalendar.validFilter("adrenalin", in: offered), "all")
    }

    func testTheListRows() throws {
        let meetings = try caseMeetings()
        let expected = try XCTUnwrap(cases["rows"] as? [[String: Any]])
        let rows = JovenesCalendar.listRows(meetings)
        XCTAssertEqual(rows.count, expected.count)
        for (row, want) in zip(rows, expected) {
            switch row {
            case .label(_, let title, let count):
                XCTAssertEqual(title, want["label"] as? String)
                XCTAssertEqual(count, want["count"] as? Int)
            case .meeting(let m):
                XCTAssertEqual(m.token, want["meeting"] as? String)
            }
        }
    }

    func testTheMonthGrid() throws {
        let meetings = try caseMeetings()
        let today = try XCTUnwrap(cases["today"] as? String)
        XCTAssertEqual(JovenesCalendar.months(meetings, today: today), cases["months"] as? [String])
        try assertCells()

        let marks = JovenesCalendar.dayMarks(meetings)
        let expected = try XCTUnwrap(cases["marks"] as? [[String: Any]])
        XCTAssertEqual(marks.count, expected.count)
        for want in expected {
            let mark = try XCTUnwrap(marks[XCTUnwrap(want["date"] as? String)])
            XCTAssertEqual(mark.count, want["count"] as? Int)
            XCTAssertEqual(mark.dots.map { $0.id }, want["dots"] as? [String])
            XCTAssertEqual(mark.labels, want["labels"] as? [String])
            XCTAssertEqual(mark.mine, want["mine"] as? Bool)
        }
        for want in try XCTUnwrap(cases["legend"] as? [[String: Any]]) {
            let month = try XCTUnwrap(want["month"] as? String)
            XCTAssertEqual(JovenesCalendar.legend(meetings, month: month).map(\.key), want["keys"] as? [String], month)
        }
    }

    private func assertCells(file: StaticString = #filePath, line: UInt = #line) throws {
        for want in try XCTUnwrap(cases["cells"] as? [[String: Any]]) {
            let month = try XCTUnwrap(want["month"] as? String)
            let cells = JovenesCalendar.cells(month)
            XCTAssertEqual(cells.firstIndex { $0 != nil }, want["offset"] as? Int, month, file: file, line: line)
            XCTAssertEqual(cells.compactMap { $0 }.count, want["days"] as? Int, month, file: file, line: line)
            XCTAssertEqual(JovenesCalendar.monthTitle(month), want["title"] as? String, file: file, line: line)
        }
    }

    private func assertCountdowns(file: StaticString = #filePath, line: UInt = #line) throws {
        for want in try XCTUnwrap(cases["countdown"] as? [[String: Any]]) {
            let today = try XCTUnwrap(want["today"] as? String)
            let date = try XCTUnwrap(want["date"] as? String)
            XCTAssertEqual(JovenesCalendar.countdown(today: today, date: date), want["words"] as? String, date, file: file, line: line)
        }
    }

    func testTheCountdownWords() throws {
        try assertCountdowns()
    }

    /// A15: every date comes from its `YYYY-MM-DD` string, never the device's zone.
    func testDatesIgnoreTheDevicesZone() throws {
        let saved = NSTimeZone.default
        defer { NSTimeZone.default = saved }
        for zone in ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"] {
            NSTimeZone.default = try XCTUnwrap(TimeZone(identifier: zone))
            try assertCells()
            try assertCountdowns()
            XCTAssertEqual(ServiceDay.leaf("2026-12-12").weekday, "Sáb", zone)
        }
    }

    // MARK: Tabs (D5, A8)

    private func me(role: String = "member", _ ministries: [String]) -> Me {
        Me(id: "m1", name: "Pau", alias: nil, photoUrl: nil, role: role, ministries: ministries)
    }

    func testTheDestinationTable() {
        XCTAssertEqual(MainDestinations.of(me(["worship"])), [.home, .calendar, .library])
        XCTAssertEqual(MainDestinations.of(me(role: "admin", ["worship"])), [.home, .calendar, .library, .admin])
        XCTAssertEqual(MainDestinations.of(me(["jovenes"])), [.jovenes])
        XCTAssertEqual(MainDestinations.of(me(role: "admin", ["jovenes"])), [.jovenes, .admin])
        XCTAssertEqual(MainDestinations.of(me(["worship", "jovenes"])), [.home, .calendar, .library, .jovenes])
        XCTAssertEqual(MainDestinations.of(me(["kids"])), [.kids])
        XCTAssertEqual(MainDestinations.of(me(["jovenes", "kids"])), [.jovenes, .kids])
        XCTAssertEqual(MainDestinations.of(me(role: "super-admin", [])), [.home, .calendar, .library, .admin, .jovenes, .kids])
    }

    func testATabOutsideTheSetFallsBack() {
        let jovenesOnly: [MainTab] = [.jovenes, .admin]
        XCTAssertEqual(MainDestinations.resolve(.home, in: jovenesOnly), .jovenes)
        XCTAssertEqual(MainDestinations.resolve(.admin, in: jovenesOnly), .admin)
        XCTAssertEqual(MainDestinations.availabilityTab(in: jovenesOnly), .jovenes)
        XCTAssertEqual(MainDestinations.availabilityTab(in: [.home, .jovenes, .library]), .home)
        // With the Calendario, «Mi disponibilidad» lives there and Inicio opens on the services (Frank 2026-12-10).
        XCTAssertEqual(MainDestinations.availabilityTab(in: [.home, .calendar, .library, .jovenes]), .calendar)
        XCTAssertEqual(MainDestinations.resolve(.jovenes, in: [.home, .library]), .home)
    }

    /// The top bar's switch (Frank 2026-12-11): one ministry at a time for someone in several; nobody else changes.
    func testOneMinistryAtATime() {
        let frank = me(role: "super-admin", [])
        XCTAssertEqual(MainDestinations.ministries(frank), [.worship, .kids, .jovenes])
        XCTAssertEqual(MainDestinations.of(frank, showing: .worship), [.home, .calendar, .library, .admin])
        XCTAssertEqual(MainDestinations.of(frank, showing: .jovenes), [.jovenes])
        XCTAssertEqual(MainDestinations.of(frank, showing: .kids), [.kids])

        let both = me(["worship", "jovenes"])
        XCTAssertEqual(MainDestinations.ministries(both), [.worship, .jovenes])
        XCTAssertEqual(MainDestinations.of(both, showing: .worship), [.home, .calendar, .library])
        XCTAssertEqual(MainDestinations.of(both, showing: .jovenes), [.jovenes])
        // A ministry the person does not have shows their first.
        XCTAssertEqual(MainDestinations.of(both, showing: .kids), [.home, .calendar, .library])

        // An admin outside Alabanza keeps Admin in each ministry, as today.
        let outside = me(role: "admin", ["jovenes", "kids"])
        XCTAssertEqual(MainDestinations.of(outside, showing: .jovenes), [.jovenes, .admin])
        XCTAssertEqual(MainDestinations.of(outside, showing: .kids), [.kids, .admin])

        // A worship member who manages Kids without being in it gets the switch, and Kids is the planner's one screen.
        let manager = Me(id: "m1", name: "Pau", alias: nil, photoUrl: nil, role: "member", ministries: ["worship"], managesMinistries: ["kids"])
        XCTAssertEqual(MainDestinations.ministries(manager), [.worship, .kids])
        XCTAssertEqual(MainDestinations.of(manager, showing: .worship), [.home, .calendar, .library])
        XCTAssertEqual(MainDestinations.of(manager, showing: .kids), [.kids])

        // One ministry or none: no switch, and exactly today's tabs whatever is stored.
        for single in [me(["worship"]), me(role: "admin", ["worship"]), me(["jovenes"]), me(role: "admin", ["jovenes"]), me(["kids"]), me([])] {
            XCTAssertLessThanOrEqual(MainDestinations.ministries(single).count, 1)
            for ministry in AppMinistry.allCases {
                XCTAssertEqual(MainDestinations.of(single, showing: ministry), MainDestinations.of(single))
            }
        }

        // The stored choice: kept while the person has it, else their first.
        XCTAssertEqual(MainDestinations.showing("jovenes", in: [.worship, .jovenes]), .jovenes)
        XCTAssertEqual(MainDestinations.showing("kids", in: [.worship, .jovenes]), .worship)
        XCTAssertEqual(MainDestinations.showing("", in: [.kids, .jovenes]), .kids)
    }

    func testTheSwitchShowsWhatWaitsElsewhere() {
        let options: [AppMinistry] = [.worship, .jovenes]
        XCTAssertFalse(MinistrySwitch(current: .worship, options: options, proposals: [.worship: 2]) { _ in }.othersPending)
        XCTAssertTrue(MinistrySwitch(current: .jovenes, options: options, proposals: [.worship: 2]) { _ in }.othersPending)
        XCTAssertFalse(MinistrySwitch(current: .jovenes, options: options) { _ in }.othersPending)
        // N-N1 D8: each count with its own word, a part at zero left out.
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 0, proposals: 0), "Alabanza")
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 2, proposals: 3), "Alabanza · 2 avisos · 3 propuestas")
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 0, proposals: 3), "Alabanza · 3 propuestas")
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 1, proposals: 0), "Alabanza · 1 aviso")
        XCTAssertEqual(MinistryMenu.row(.worship, avisos: 0, proposals: 1), "Alabanza · 1 propuesta")
        XCTAssertEqual(MinistryMenu.row(.jovenes, avisos: 3, proposals: 0), "Jóvenes · 3 avisos")
    }

    func testTheWords() {
        XCTAssertEqual(JovenesCopy.calendarButton(later: 0), "Ver el calendario")
        XCTAssertEqual(JovenesCopy.calendarButton(later: 1), "Ver el calendario · 1 reunión más")
        XCTAssertEqual(JovenesCopy.calendarButton(later: 6), "Ver el calendario · 6 reuniones más")
        XCTAssertEqual(JovenesCopy.savedToast(mine: true, label: "Oración"), "Tu parte quedó guardada")
        XCTAssertEqual(JovenesCopy.savedToast(mine: false, label: "Oración"), "Oración guardada")
    }
}
