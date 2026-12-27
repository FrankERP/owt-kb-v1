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

/// J2a («Planear Jóvenes»): the golden the server suite builds from the real doors
/// (`native/contract/jovenes-planner-bodies.json`), the web's own checks over fixed cases
/// (`native/contract/jovenes-planner-cases.json`), the wire the phone sends (D4) and D5's answer table.
final class JovenesPlannerTests: XCTestCase {
    private var bodies: [String: Any] = [:]
    private var cases: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-planner-bodies.json")) as? [String: Any])
        cases = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-planner-cases.json")) as? [String: Any])
    }

    private func entry(_ value: Any?) throws -> (status: Int, data: Data) {
        let e = try XCTUnwrap(value as? [String: Any])
        return (try XCTUnwrap(e["status"] as? Int), try JSONSerialization.data(withJSONObject: XCTUnwrap(e["body"])))
    }

    /// A planner of the golden, for the snapshots too.
    static func goldenPlanner(_ name: String = "adminPlanner") throws -> PlannerBody {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-planner-bodies.json")) as? [String: Any])
        let e = try XCTUnwrap(all[name] as? [String: Any])
        return try JSONDecoder().decode(PlannerBody.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(e["body"])))
    }

    private func planner(_ name: String) throws -> PlannerBody {
        let e = try entry(bodies[name])
        guard case .loaded(let body) = PlannerRead<PlannerBody>.from(status: e.status, data: e.data) else {
            XCTFail("the golden \(name) did not decode")
            throw XCTSkip("no body")
        }
        return body
    }

    // MARK: The reads

    func testTheAdminPlannerDecodes() throws {
        let body = try planner("adminPlanner")
        XCTAssertEqual(body.month, "2026-12")
        XCTAssertEqual(body.title.name, "Diciembre")
        XCTAssertTrue(body.viewer.isManager)
        XCTAssertEqual(body.viewer.groups.count, 5)
        XCTAssertEqual(body.viewer.groups.first?.monogram, "ON")
        XCTAssertEqual(body.saturdays.map(\.date), ["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"])
        let first = try XCTUnwrap(body.saturdays.first?.meetings.first)
        XCTAssertTrue(first.isWide)
        XCTAssertEqual(first.columns.map(\.label), ["Encargado", "Apoyo", "Comparte"])
        guard case .saturday(let form) = first.form else { return XCTFail("a whole-ministry card carries the Saturday form") }
        XCTAssertEqual(form.picks.encargado.storedName, "Anel")
        XCTAssertNotNil(form.picks.encargado.member)
        XCTAssertNil(form.picks.apoyo.key)
        // An admin receives the marked days; the person picker says so on that date.
        let anel = try XCTUnwrap(body.people.first { $0.name == "Anel" })
        XCTAssertTrue(anel.isAway(on: "2026-12-12"))
        XCTAssertFalse(anel.isAway(on: "2026-12-19"))
        XCTAssertFalse(anel.isAway(on: nil))
        // The shared junta of the golden, in its group form.
        let junta = try XCTUnwrap(body.groupMeetings.first)
        XCTAssertTrue(junta.isJoint)
        XCTAssertEqual(junta.createdByName, "Frank")
        guard case .group(let group) = junta.form else { return XCTFail("a group card carries the group form") }
        XCTAssertEqual(group.groups, ["otro-nivel", "invencibles"])
        XCTAssertEqual(body.badges(junta.audience).map(\.monogram), ["ON", "IN"])
        XCTAssertEqual(body.badges(first.audience).map(\.label), ["Todo Jóvenes"])
        XCTAssertEqual(body.classesHref, "/jovenes/admin?mes=2026-12")
        XCTAssertTrue(body.whatsapp.hasPrefix("*Rol de Jóvenes"))
        XCTAssertTrue(body.hasWideMeeting(on: "2026-12-12"))
        XCTAssertFalse(body.hasWideMeeting(on: "2026-12-19"))
    }

    func testTheLeaderPlannerCarriesNoMarkedDays() throws {
        let body = try planner("leaderPlanner")
        XCTAssertFalse(body.viewer.isManager)
        XCTAssertEqual(body.viewer.led, ["otro-nivel"])
        XCTAssertTrue(body.people.allSatisfy { $0.away == nil }, "away crosses only to an admin (ADR-0090)")
        XCTAssertTrue(body.saturdays.flatMap(\.meetings).allSatisfy { $0.awayNames.isEmpty })
        XCTAssertTrue(body.saturdays.flatMap(\.meetings).allSatisfy { !$0.canEdit })
        XCTAssertEqual(body.newGroup.groups, ["otro-nivel"])
        let junta = try XCTUnwrap(body.groupMeetings.first)
        XCTAssertTrue(junta.createdByMe)
        XCTAssertTrue(junta.canEdit)
    }

    func testTheProgramDecodes() throws {
        let e = try entry(bodies["program"])
        guard case .loaded(let program) = PlannerRead<PlannerProgram>.from(status: e.status, data: e.data) else {
            return XCTFail("the golden program did not decode")
        }
        XCTAssertEqual(program.lines.map(\.part), ["oracion", "dinamica1", "dinamica2", nil])
        XCTAssertEqual(program.spec("dinamica1")?.people, 2)
        XCTAssertEqual(program.spec("oracion")?.people, 1)
        XCTAssertEqual(program.spec("dinamica1")?.filled, "Carrera de relevos · Apoyan: Toño")
        XCTAssertNil(program.spec(nil))
        XCTAssertEqual(program.lines[1].storedName2, "Mau")
        XCTAssertEqual(program.max, 20)
        XCTAssertEqual(program.speakers, ["Pau"])
    }

    func testTheMeetingByTokenIsJ1sBody() throws {
        let e = try entry(bodies["meeting"])
        let load = JovenesLoad.from(PlannerRead<JovenesBody>.from(status: e.status, data: e.data))
        guard case .loaded(let body) = load else { return XCTFail("the by-token meeting did not decode as J1's body") }
        let meeting = try XCTUnwrap(body.meetings.first)
        XCTAssertTrue(meeting.programEditable)
        XCTAssertEqual(JovenesLoad.from(PlannerRead<JovenesBody>.from(status: 404, data: Data(#"{"ok":false,"error":"gone"}"#.utf8))), .gone)
        XCTAssertEqual(JovenesLoad.from(PlannerRead<JovenesBody>.from(status: 404, data: Data(#"{"error":"not_found"}"#.utf8))), .unavailable)
        XCTAssertEqual(JovenesLoad.from(PlannerRead<JovenesBody>.from(status: 503, data: Data())), .failed)
    }

    func testReadRefusals() {
        XCTAssertEqual(PlannerRead<PlannerProgram>.from(status: 403, data: Data(#"{"ok":false,"error":"not_allowed","message":"No."}"#.utf8)), .notAllowed("No."))
        XCTAssertEqual(PlannerRead<PlannerBody>.from(status: 403, data: Data(#"{"error":"forbidden"}"#.utf8)), .unavailable)
        XCTAssertEqual(PlannerRead<PlannerBody>.from(status: 200, data: Data("{}".utf8)), .failed)
    }

    // MARK: D5's table

    func testWriteAnswers() throws {
        let created = try entry(bodies["created"])
        XCTAssertEqual(PlannerWrite.from(status: created.status, data: created.data), .saved(rev: "rev-2"))
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        func answer(_ name: String) throws -> PlannerWrite {
            let e = try entry(errors[name])
            return PlannerWrite.from(status: e.status, data: e.data)
        }
        XCTAssertEqual(try answer("already_created"), .alreadyCreated)
        XCTAssertEqual(try answer("stale"), .stale)
        XCTAssertEqual(try answer("gone"), .gone)
        XCTAssertEqual(try answer("not_allowed"), .notAllowed("No puedes crear este evento."))
        XCTAssertEqual(try answer("invalid_member"), .refused("Alguna persona elegida ya no está en Jóvenes (o en ese grupo)."))
        XCTAssertEqual(try answer("invalid_form"), .refused("La hora debe ser HH:mm (por ejemplo 18:10)."))
        XCTAssertEqual(try answer("unknown"), .unknown)
        // The guard's answers (J1's codes).
        XCTAssertEqual(PlannerWrite.from(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .notRun)
        XCTAssertEqual(PlannerWrite.from(status: 403, data: Data(#"{"error":"forbidden"}"#.utf8)), .noAccess)
        XCTAssertEqual(PlannerWrite.from(status: 404, data: Data(#"{"error":"not_found"}"#.utf8)), .noAccess)
        XCTAssertEqual(PlannerWrite.from(status: 200, data: Data("{}".utf8)), .unknown)
        XCTAssertEqual(PlannerWrite.from(status: 502, data: Data()), .unknown)
        // A3: only a 400 is a refusal; any other unlisted status may have run.
        XCTAssertEqual(PlannerWrite.from(status: 405, data: Data()), .unknown)
        XCTAssertEqual(PlannerWrite.from(status: 429, data: Data(#"{"message":"Espera."}"#.utf8)), .unknown)
    }

    /// «Intentar de nuevo» on a failed first load has no month read to lean on (review MEDIUM).
    func testRetryAndMonthNeedNoBody() {
        XCTAssertFalse(JovenesPlannerContent.Action.retry.needsBody)
        XCTAssertFalse(JovenesPlannerContent.Action.month("2027-01").needsBody)
        XCTAssertTrue(JovenesPlannerContent.Action.copy.needsBody)
        XCTAssertTrue(JovenesPlannerContent.Action.newGroup.needsBody)
    }

    func testSheetEnds() {
        XCTAssertEqual(
            PlannerSheetEnd.of(.saved(rev: "r"), created: true, deleting: false, date: "2026-12-19", month: "2026-12"),
            .close(toast: .good("Reunión creada"), month: nil)
        )
        XCTAssertEqual(
            PlannerSheetEnd.of(.saved(rev: "r"), created: false, deleting: false, date: "2027-01-02", month: "2026-12"),
            .close(toast: .good("Reunión guardada para el sábado 2 de enero"), month: "2027-01")
        )
        // A draft says nobody sees it yet.
        XCTAssertEqual(
            PlannerSheetEnd.of(.saved(rev: "r"), created: true, deleting: false, published: false, date: "2026-12-19", month: "2026-12"),
            .close(toast: .good("Reunión guardada como borrador: todavía no la ve nadie"), month: nil)
        )
        XCTAssertEqual(
            PlannerSheetEnd.of(.saved(rev: "r"), created: false, deleting: false, published: false, date: "2027-01-02", month: "2026-12"),
            .close(toast: .good("Reunión guardada como borrador para el sábado 2 de enero: todavía no la ve nadie"), month: "2027-01")
        )
        XCTAssertEqual(PlannerSheetEnd.of(.saved(rev: nil), created: false, deleting: true, date: "2026-12-19", month: "2026-12"), .close(toast: .good("Reunión borrada"), month: nil))
        XCTAssertEqual(PlannerSheetEnd.of(.alreadyCreated, created: true, deleting: false, date: "2026-12-19", month: "2026-12"), .close(toast: .info(PlannerCopy.alreadyCreated), month: nil))
        XCTAssertEqual(PlannerSheetEnd.of(.alreadyCreated, created: true, deleting: false, date: "2027-01-09", month: "2026-12"), .close(toast: .info(PlannerCopy.alreadyCreated), month: "2027-01"))
        XCTAssertEqual(PlannerSheetEnd.of(.unknown, created: true, deleting: false, date: "2026-12-19", month: "2026-12"), .frozen(PlannerCopy.unknownCreate))
        XCTAssertEqual(PlannerSheetEnd.of(.unknown, created: false, deleting: false, date: "2026-12-19", month: "2026-12"), .settled(PlannerCopy.unknownEdit))
        XCTAssertEqual(PlannerSheetEnd.of(.unknown, created: false, deleting: true, date: "2026-12-19", month: "2026-12"), .settled(PlannerCopy.unknownEdit))
        XCTAssertEqual(PlannerSheetEnd.of(.notAllowed("No."), created: false, deleting: false, date: "2026-12-19", month: "2026-12"), .stay("No."))
        XCTAssertEqual(PlannerSheetEnd.of(.notRun, created: true, deleting: false, date: "2026-12-19", month: "2026-12"), .stay(PlannerCopy.notRun))
        XCTAssertEqual(PlannerSheetEnd.of(.noAccess, created: true, deleting: false, date: "2026-12-19", month: "2026-12"), .lost)
    }

    // MARK: The wire the phone sends (D4)

    private func object(_ value: some Encodable) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    func testTheCreateBodyIsTheWebsFormWithTokens() throws {
        let body = try planner("adminPlanner")
        let sent = try object(PlannerCreateBody(token: "4FC06D82-5E6F-4071-8283-9E0F1A2B3C45", form: .saturday(body.newSaturday)))
        XCTAssertEqual(Set(sent.keys), ["token", "kind", "form"])
        XCTAssertEqual(sent["token"] as? String, "4fc06d82-5e6f-4071-8283-9e0f1a2b3c45", "lower-case (the door's schema)")
        XCTAssertEqual(sent["kind"] as? String, "saturday")
        let form = try XCTUnwrap(sent["form"] as? [String: Any])
        XCTAssertEqual(Set(form.keys), ["kind", "date", "time", "arrival", "title", "place", "notes", "published", "picks", "extra"])
        let picks = try XCTUnwrap(form["picks"] as? [String: Any])
        XCTAssertEqual(Set(picks.keys), ["encargado", "apoyo", "comparte", "comparte2"])
        let encargado = try XCTUnwrap(picks["encargado"] as? [String: Any])
        XCTAssertEqual(Set(encargado.keys), ["key", "member", "name", "storedName"], "nulls are sent, not dropped")
        XCTAssertTrue(encargado["member"] is NSNull)
    }

    func testTheUpdateAndProgramBodies() throws {
        let body = try planner("leaderPlanner")
        let junta = try XCTUnwrap(body.groupMeetings.first)
        let update = try object(PlannerUpdateBody(rev: "rev-junta", seenDate: junta.date, form: junta.form))
        XCTAssertEqual(Set(update.keys), ["rev", "seenDate", "kind", "form"])
        XCTAssertEqual(update["kind"] as? String, "group")
        let form = try XCTUnwrap(update["form"] as? [String: Any])
        XCTAssertEqual(Set(form.keys), ["date", "time", "title", "place", "notes", "groups", "published"])
        let e = try entry(bodies["program"])
        guard case .loaded(let program) = PlannerRead<PlannerProgram>.from(status: e.status, data: e.data) else { return XCTFail() }
        let sent = try object(PlannerProgramBody(rev: "rev-sat", seenDate: program.date, lines: program.lines))
        XCTAssertEqual(Set(sent.keys), ["rev", "seenDate", "lines"])
        let lines = try XCTUnwrap(sent["lines"] as? [[String: Any]])
        XCTAssertEqual(lines.count, 4)
        XCTAssertEqual(Set(lines[2].keys), ["key", "label", "part", "member", "member2", "note", "music", "helpers", "storedName", "storedName2"])
        XCTAssertTrue(lines[2]["key"] is NSNull)
        XCTAssertEqual(lines[1]["note"] as? String, "Carrera de relevos", "a part's filled text rides along untouched")
        XCTAssertEqual(try object(PlannerDeleteBody(rev: "r")).keys.sorted(), ["rev"])
    }

    // MARK: The web's checks (jovenes-planner-cases.json)

    func testSaturdayProblemMatchesTheWeb() throws {
        for c in try XCTUnwrap(cases["saturdayProblem"] as? [[String: Any]]) {
            let date = try XCTUnwrap(c["date"] as? String)
            let time = try XCTUnwrap(c["time"] as? String)
            let arrival = try XCTUnwrap(c["arrival"] as? String)
            XCTAssertEqual(PlannerChecks.saturdayProblem(date: date, time: time, arrival: arrival), c["problem"] as? String, "\(c)")
        }
    }

    private func viewer(_ name: Any?) -> (isManager: Bool, led: [String]) {
        (name as? String) == "admin" ? (true, []) : (false, ["otro-nivel"])
    }

    func testGroupEventProblemMatchesTheWeb() throws {
        for c in try XCTUnwrap(cases["groupEventProblem"] as? [[String: Any]]) {
            let form = try JSONDecoder().decode(PlannerGroupForm.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(c["form"])))
            let v = viewer(c["viewer"])
            XCTAssertEqual(PlannerChecks.groupEventProblem(form, isManager: v.isManager, led: v.led), c["problem"] as? String, "\(c)")
        }
    }

    func testEditLosesAccessMatchesTheWeb() throws {
        for c in try XCTUnwrap(cases["editLosesAccess"] as? [[String: Any]]) {
            let v = viewer(c["viewer"])
            let loses = PlannerChecks.editLosesAccess(
                stored: c["stored"] as? [String],
                createdByMe: c["createdByMe"] as? Bool == true,
                groups: try XCTUnwrap(c["groups"] as? [String]),
                isManager: v.isManager,
                led: v.led
            )
            XCTAssertEqual(loses, c["loses"] as? Bool, "\(c)")
        }
        XCTAssertFalse(PlannerChecks.editLosesAccess(stored: nil, createdByMe: true, groups: ["invencibles"], isManager: false, led: ["otro-nivel"]), "a new meeting loses nothing")
    }

    func testIsSaturdayMatchesTheWeb() throws {
        for c in try XCTUnwrap(cases["isSaturday"] as? [[String: Any]]) {
            let date = try XCTUnwrap(c["date"] as? String)
            XCTAssertEqual(PlannerChecks.isSaturday(date), c["saturday"] as? Bool, date)
        }
    }

    func testClocksAndDays() {
        XCTAssertTrue(PlannerChecks.isClock("00:00"))
        XCTAssertTrue(PlannerChecks.isClock("23:59"))
        XCTAssertFalse(PlannerChecks.isClock("24:00"))
        XCTAssertFalse(PlannerChecks.isClock("7:30"))
        XCTAssertFalse(PlannerChecks.isClock("٠٧:٣٠"), "only ASCII digits, as JavaScript's \\d")
        XCTAssertTrue(PlannerChecks.isIsoDay("2028-02-29"))
        XCTAssertFalse(PlannerChecks.isIsoDay("2027-02-29"))
        XCTAssertFalse(PlannerChecks.isIsoDay("2026-1-05"))
    }

    // MARK: The program editor

    private func line(_ label: String, part: String? = nil, member: String? = nil, member2: String? = nil) -> PlannerLine {
        var l = PlannerLine.blank()
        l.label = label
        l.part = part
        l.member = member
        l.member2 = member2
        return l
    }

    func testTheSamePersonTwiceOnAPart() {
        XCTAssertEqual(
            PlannerChecks.twice([line("Dinámica 1", part: "dinamica1", member: "a", member2: "a")]),
            "Dinámica 1: elige a dos personas distintas, o deja la segunda sin asignar."
        )
        XCTAssertNil(PlannerChecks.twice([line("Dinámica 1", part: "dinamica1", member: "a", member2: "b")]))
        XCTAssertNil(PlannerChecks.twice([line("Anuncios", member: "a", member2: "a")]), "only a part")
        XCTAssertNil(PlannerChecks.twice([line("Oración", part: "oracion")]))
    }

    func testTheOrderMovesAsOnTheWeb() throws {
        for c in try XCTUnwrap(cases["moveStep"] as? [[String: Any]]) {
            let order = try XCTUnwrap(c["order"] as? [String])
            let from = try XCTUnwrap(c["from"] as? Int)
            let to = try XCTUnwrap(c["to"] as? Int)
            XCTAssertEqual(ProgramOrder.move(order, from: from, to: to), c["moved"] as? [String], "\(from) to \(to)")
        }
        for c in try XCTUnwrap(cases["addLineStep"] as? [[String: Any]]) {
            let line = try XCTUnwrap(c["line"] as? Int)
            XCTAssertEqual(ProgramOrder.adding(line: line, to: try XCTUnwrap(c["order"] as? [String])), c["added"] as? [String])
        }
        for c in try XCTUnwrap(cases["removeLineStep"] as? [[String: Any]]) {
            let line = try XCTUnwrap(c["line"] as? Int)
            XCTAssertEqual(ProgramOrder.removing(line: line, from: try XCTUnwrap(c["order"] as? [String])), c["left"] as? [String], "\(line)")
        }
    }

    func testTheOrderIsSentOnlyWhenTheServerKnowsIt() throws {
        let e = try entry(bodies["program"])
        guard case .loaded(let program) = PlannerRead<PlannerProgram>.from(status: e.status, data: e.data) else { return XCTFail() }
        XCTAssertEqual(ProgramOrder.opened(program), ["part-alabanza", "part-oracion", "part-dinamica1", "part-dinamica2", "part-platica", "line-3"])
        XCTAssertEqual(program.steps?.map(\.label), ["Alabanza", "Oración", "Dinámica 1", "Dinámica 2", "Plática", "Anuncios"])
        let sent = try object(PlannerProgramBody(rev: "rev-sat", seenDate: program.date, lines: program.lines, order: ProgramOrder.opened(program)))
        XCTAssertEqual(Set(sent.keys), ["rev", "seenDate", "lines", "order"])

        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: e.data) as? [String: Any])
        body["steps"] = nil
        let older = try JSONSerialization.data(withJSONObject: body)
        guard case .loaded(let plain) = PlannerRead<PlannerProgram>.from(status: 200, data: older) else { return XCTFail() }
        XCTAssertNil(plain.steps)
        XCTAssertEqual(ProgramOrder.opened(plain), ["line-3"], "the free lines still have their forms")
    }

    func testWords() {
        XCTAssertNil(PlannerCopy.awayLine([]))
        XCTAssertEqual(PlannerCopy.awayLine(["Anel"]), "Anel: no disponible ese día")
        XCTAssertEqual(PlannerCopy.awayLine(["Anel", "Pau", "Lu"]), "Anel, Pau y Lu: no disponibles ese día")
    }
}
