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

/// A-M3 («Editar mes»): every body the phone sends against the golden the server suite rebuilds
/// (`native/contract/month-edit-bodies.json`), every answer it decodes, and the rows of the spec's
/// D6 table that the draft's state machine owns.
final class MonthEditTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        let data = try contractFixture("month-edit-bodies.json")
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: Helpers

    private func object(_ key: String) throws -> [String: Any] {
        try XCTUnwrap(contract[key] as? [String: Any], key)
    }

    private func data(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }

    /// Two JSON documents are the same value (key order and spacing aside).
    private func assertSameJSON(_ body: Data?, _ expected: Any, file: StaticString = #filePath, line: UInt = #line) throws {
        let body = try XCTUnwrap(body, "no body", file: file, line: line)
        let got = try JSONSerialization.jsonObject(with: body) as? NSObject
        let want = try JSONSerialization.jsonObject(with: try data(expected)) as? NSObject
        XCTAssertEqual(got, want, file: file, line: line)
    }

    private func lookup(_ name: String) throws -> [String: Any] {
        let list = try XCTUnwrap(contract["lookups"] as? [[String: Any]])
        return try XCTUnwrap(list.first { $0["name"] as? String == name }, name)
    }

    /// A check answer built from the golden's, with `patch` laid over it.
    private func answer(_ patch: [String: Any] = [:], removing: [String] = []) throws -> MonthCheckOutcome {
        var base = try object("checkAnswer")
        for key in removing { base.removeValue(forKey: key) }
        for (key, value) in patch { base[key] = value }
        return MonthCheckOutcome.from(status: 200, data: try data(base))
    }

    private func save(_ object: [String: Any], status: Int = 200) throws -> MonthSaveOutcome {
        MonthSaveOutcome.from(status: status, data: try data(object))
    }

    private let violin = "Viol\u{ED}n"

    private func place(_ service: String, _ row: String, _ member: String) -> MonthStep {
        MonthStep(kind: .seat, edits: [.place(service: service, row: row, member: member, force: false)])
    }

    /// A state with `steps` checked and landed on `outcome`.
    private func landed(_ steps: [MonthStep], _ outcome: MonthCheckOutcome) throws -> (MonthEditState, [MonthStep]?) {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        let ticket = try XCTUnwrap(state.begin(steps))
        let again = state.land(ticket, outcome)
        return (state, again)
    }

    // MARK: Bodies

    func testCheckBodyCarriesEveryOpAsTheGolden() throws {
        let checkBody = try object("checkBody")
        let wireEdits = try XCTUnwrap(checkBody["edits"] as? [[String: Any]])
        let confirms = try JSONDecoder().decode([JSONValue].self, from: try data(try XCTUnwrap(wireEdits.last?["confirms"])))
        let edits: [MonthEdit] = [
            .place(service: "sun15", row: "bgv", member: "FLCKAlwCjVHYzoHlL8NnTQ", force: false),
            .place(service: "sun15", row: "lead", member: "DDCZ5OAK_vjf-Ocljj9Ltw", force: true),
            .move(from: MonthSeatRef(service: "sun1", row: "coro", member: "yiZfg8-I44X36Xlpok3ryQ"), toService: "esp18", toRow: "coro", force: false),
            .exchange(a: MonthSeatRef(service: "sun1", row: "lead", member: "I9w7JmLeRc6Q7R89AjMb7A"),
                      b: MonthSeatRef(service: "sun1", row: "bgv", member: "FLCKAlwCjVHYzoHlL8NnTQ"), force: false),
            .clear(service: "sun1", row: "instrumento:Bass", member: "IB4FK894DrdLNhtBNkX48Q"),
            .row(kind: "instrument", label: violin),
            .place(service: "sun15", row: "instrumento:" + violin, member: "IB4FK894DrdLNhtBNkX48Q", force: false),
            .header(MonthHeader(service: "sat7", date: "2026-11-28", confirms: confirms)),
        ]
        XCTAssertEqual(edits.count, wireEdits.count)
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: edits), checkBody)
    }

    func testLookupBodiesMatchTheGolden() throws {
        let seat = try lookup("seat")
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: [], lookup: .seat(service: "sun15", row: "bgv")), seat["body"]!)

        let targets = try lookup("targets")
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: [], lookup: .targets(member: "yiZfg8-I44X36Xlpok3ryQ", row: "coro")), targets["body"]!)

        let fill = try lookup("fill")
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: [], lookup: .fill(services: ["esp18"])), fill["body"]!)

        let copy = try lookup("copy")
        let rowId = "instrumento:" + violin
        let edits: [MonthEdit] = [
            .row(kind: "instrument", label: violin),
            .place(service: "sun15", row: rowId, member: "IB4FK894DrdLNhtBNkX48Q", force: false),
        ]
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: edits, lookup: .copy(service: "sun15", row: rowId)), copy["body"]!)

        let move = try lookup("unconfirmed move")
        try assertSameJSON(MonthEditBodies.check(month: "2026-11", edits: [.header(MonthHeader(service: "sat7", date: "2026-11-28"))]), move["body"]!)
    }

    func testIncomingGoesAsAOneItemList() throws {
        let body = try XCTUnwrap(MonthEditBodies.check(month: "2026-12", edits: [.header(MonthHeader(service: "sun29", date: "2026-12-06"))], incoming: "sun29"))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(object["incoming"] as? [String], ["sun29"])
    }

    func testSaveBodyIsTheCheckChangesByteForByte() throws {
        guard case .answer(_, let changes) = try answer() else { return XCTFail("no answer") }
        let raw = try XCTUnwrap(changes)
        let value = try JSONSerialization.jsonObject(with: raw)
        try assertSameJSON(MonthEditBodies.save(month: "2026-11", changes: value), try object("saveBody"))
    }

    func testCreateSwapDeleteAndRegisterBodies() throws {
        var form = MonthCreateForm()
        form.type = .special
        form.date = "2026-11-21"
        form.name = "  Bautizos "
        form.time = "17:00"
        form.worshipNight = false
        form.countsForFairness = false
        try assertSameJSON(MonthEditBodies.create(form), try object("createBody"))

        // A Sunday sends only date and type; a counted special sends its choice.
        var sunday = MonthCreateForm()
        sunday.date = "2026-11-22"
        try assertSameJSON(MonthEditBodies.create(sunday), ["date": "2026-11-22", "type": "sunday"])
        form.countsForFairness = true
        let counted = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(MonthEditBodies.create(form))) as? [String: Any])
        XCTAssertEqual(counted["countsForFairness"] as? Bool, true)

        try assertSameJSON(MonthEditBodies.swap(month: "2026-11", kind: .bgv, a: ("sun8", "sun8-r1"), b: ("sun15", "sun15-r2")), try object("swapBody"))
        let team = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(MonthEditBodies.swap(month: "2026-11", kind: .team, a: ("a", "1"), b: ("b", "2")))) as? [String: Any])
        XCTAssertEqual(team["kind"] as? String, "team")
        XCTAssertNil(team["path"])

        try assertSameJSON(MonthEditBodies.deletesCheck(month: "2026-11", includePublished: false), try object("deletesCheckBody"))
        try assertSameJSON(MonthEditBodies.delete(month: "2026-11", checkAnswer: try data(try object("deletesCheckAnswer"))), try object("deleteBody"))

        try assertSameJSON(MonthEditBodies.register(month: "2026-11", expectedRev: "rev-2026-11"), try object("registerBody"))
        let first = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(MonthEditBodies.register(month: "2026-11", expectedRev: nil))) as? [String: Any])
        XCTAssertTrue(first["expectedRev"] is NSNull)
    }

    // MARK: Answers

    func testCheckAnswerDecodesTheMonthBoard() throws {
        guard case .answer(let answer, let changes) = try answer() else { return XCTFail("no answer") }
        XCTAssertNotNil(changes)
        let board = try XCTUnwrap(answer.month)
        XCTAssertEqual(board.services.map(\.service), ["sun1", "sat7", "sun8", "sun15", "esp18"])
        XCTAssertEqual(answer.changes?.count, 4)
        XCTAssertEqual(answer.groups ?? [], [["sun1", "sun15", "esp18"], ["sat7"]])
        XCTAssertNil(answer.refusal)
        XCTAssertNotNil(answer.participation)
        let special = try XCTUnwrap(board.service("esp18"))
        XCTAssertEqual(special.name, "Noche de alabanza")
        XCTAssertEqual(special.time, "19:00")
        XCTAssertFalse(special.countsForFairness)
        let moved = try XCTUnwrap(board.service("sat7"))
        XCTAssertEqual(moved.storedDate, "2026-11-07")
        XCTAssertEqual(moved.date, "2026-11-28")
        XCTAssertTrue(moved.moved)
    }

    func testLookupAnswersDecode() throws {
        func decode(_ name: String) throws -> MonthCheckAnswer {
            try JSONDecoder().decode(MonthCheckAnswer.self, from: try data(try XCTUnwrap(try lookup(name)["answer"])))
        }
        XCTAssertFalse(try decode("seat").candidates?.isEmpty ?? true)
        XCTAssertFalse(try decode("targets").targets?.isEmpty ?? true)
        XCTAssertNotNil(try decode("fill").fill?.monthEdits)
        XCTAssertNotNil(try decode("copy").copy?.monthEdits)
        let move = try decode("unconfirmed move")
        XCTAssertEqual(move.needsCard, true)
        XCTAssertEqual(move.unconfirmed?.first?.service, "sat7")
        XCTAssertNotNil(try decode("date refused").refusal)
    }

    func testWriteAnswersDecode() throws {
        guard case .done(let statuses, false) = try save(try object("saveAnswer")) else { return XCTFail("save") }
        XCTAssertEqual(statuses.count, 4)

        XCTAssertEqual(MonthDeleteOutcome.from(status: 200, data: try data(try object("deleteAnswer"))), .done(count: 1))
        XCTAssertEqual(MonthCreateOutcome.from(status: 200, data: try data(try object("createAnswer"))), .created(service: "new-1", already: false))
        XCTAssertEqual(MonthSwapOutcome.from(status: 200, data: try data(try object("swapAnswer"))), .done)
        XCTAssertEqual(MonthRegisterOutcome.from(status: 200, data: try data(try object("registerAnswer"))), .done)

        guard case .list(let check, _) = MonthDeletesCheckOutcome.from(status: 200, data: try data(try object("deletesCheckAnswer"))) else { return XCTFail("deletes") }
        XCTAssertEqual(check.deletes.map(\.service), ["esp18"])
        XCTAssertEqual(check.publishedSkipped, 4)

        let fairness = try JSONDecoder().decode(MonthFairness.self, from: try data(try object("fairnessAnswer")))
        XCTAssertEqual(fairness.month, "2026-11")
    }

    func testSaveAnswersByTheTable() throws {
        XCTAssertEqual(try save(["refused": true, "code": "outcome_unknown"]), .unknown(statuses: []))
        XCTAssertEqual(try save(["refused": true, "code": "stale_revision", "services": ["sun1"]]), .stale(services: ["sun1"]))
        XCTAssertEqual(try save(["refused": true, "code": "sanity_read_failed", "retry": true]), .retry)
        let half: [[String: Any]] = [["service": "sun1", "status": "saved"], ["service": "sun15", "status": "notSaved"]]
        XCTAssertEqual(try save(["ok": true, "services": half, "next": "check_again"]),
                       .checkAgain(statuses: [MonthSaveStatus(service: "sun1", status: "saved"), MonthSaveStatus(service: "sun15", status: "notSaved")]))
        let pendingOne: [[String: Any]] = [["service": "sun1", "status": "saved"], ["service": "sun15", "status": "pending"]]
        guard case .repeatSame = try save(["ok": true, "services": pendingOne, "next": "repeat_same_call"]) else { return XCTFail("repeat") }
        let unknownOne: [[String: Any]] = [["service": "sun1", "status": "saved"], ["service": "sun15", "status": "unknown"]]
        guard case .unknown = try save(["ok": true, "services": unknownOne, "next": "repeat_same_call"]) else { return XCTFail("unknown") }
        XCTAssertEqual(try save([:], status: 502), .unknown(statuses: []))
    }

    func testDeleteAnswersByTheTable() throws {
        func delete(_ object: [String: Any]) throws -> MonthDeleteOutcome { MonthDeleteOutcome.from(status: 200, data: try data(object)) }
        XCTAssertEqual(try delete(["refused": true, "code": "invalid_input", "detail": "not_the_checked"]), .recheck(MonthEditCopy.deleteChanged))
        XCTAssertEqual(try delete(["refused": true, "code": "outcome_unknown"]), .repeatSame)
        XCTAssertEqual(try delete(["ok": true, "services": [["service": "a", "status": "pending"]]]), .repeatSame)
    }

    // MARK: The draft (D6)

    func testALandedCheckCanSaveAndTheBodyIsTheChanges() throws {
        let steps = [place("sun15", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ")]
        var (state, again) = try landed(steps, try answer())
        XCTAssertNil(again)
        XCTAssertTrue(state.canSave)
        XCTAssertNil(state.saveBlocker)
        try assertSameJSON(state.beginSave(), try object("saveBody"))
        XCTAssertTrue(state.saving)
        XCTAssertFalse(state.canEdit)
    }

    func testARuleOnTheLastStepAsksToForce() throws {
        let steps = [place("sun15", "lead", "DDCZ5OAK_vjf-Ocljj9Ltw")]
        let refusal: [String: Any] = ["index": 0, "code": "hard_rule", "sentence": "Anel ya dirige dos domingos."]
        var (state, again) = try landed(steps, try answer(["refusal": refusal]))
        XCTAssertNil(again)
        guard case .force(let sentence, _, .assign) = state.ask else { return XCTFail("no force ask") }
        XCTAssertFalse(sentence.isEmpty)
        XCTAssertFalse(state.canSave)
        let next = try XCTUnwrap(state.answerAsk(true))
        XCTAssertEqual(next.last?.edits, [.place(service: "sun15", row: "lead", member: "DDCZ5OAK_vjf-Ocljj9Ltw", force: true)])

        // «No»: the step goes.
        var (other, _) = try landed(steps, try answer(["refusal": refusal]))
        XCTAssertEqual(other.answerAsk(false), [])
    }

    func testARefusedEarlierStepIsDroppedAndTheRestCheckedAgain() throws {
        let steps = [place("sun15", "bgv", "FLCKAlwCjVHYzoHlL8NnTQ"), place("sun8", "bgv", "yiZfg8-I44X36Xlpok3ryQ")]
        let refusal: [String: Any] = ["index": 0, "code": "same_category_double"]
        let (state, again) = try landed(steps, try answer(["refusal": refusal]))
        XCTAssertNil(state.ask)
        XCTAssertNotNil(state.notice)
        XCTAssertEqual(again, [steps[1]])
    }

    func testAnUnconfirmedDateMoveAsksAndConfirmsTheKeys() throws {
        let move = try XCTUnwrap(try lookup("unconfirmed move")["answer"] as? [String: Any])
        let steps = [MonthStep(kind: .date, edits: [.header(MonthHeader(service: "sat7", date: "2026-11-28"))])]
        var (state, _) = try landed(steps, try answer(["needsCard": true, "unconfirmed": move["unconfirmed"]!]))
        guard case .confirm(let service, _, let findings) = state.ask else { return XCTFail("no confirm ask") }
        XCTAssertEqual(service, "sat7")
        XCTAssertFalse(state.canSave)
        let next = try XCTUnwrap(state.answerAsk(true))
        guard case .header(let header) = next[0].edits[0] else { return XCTFail("no header") }
        XCTAssertEqual(header.confirms, findings.map(\.key))
    }

    func testOnlyTheNewestCheckLands() throws {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        let old = try XCTUnwrap(state.begin([place("sun15", "bgv", "a")]))
        let new = try XCTUnwrap(state.begin([]))
        XCTAssertNil(state.land(old, try answer()))
        XCTAssertTrue(state.checking)
        _ = state.land(new, try answer())
        XCTAssertFalse(state.checking)
        XCTAssertTrue(state.steps.isEmpty)
    }

    func testAFailedCheckPutsTheLandedStepsBack() throws {
        var (state, _) = try landed([], try answer())
        let ticket = try XCTUnwrap(state.begin([place("sun15", "bgv", "a")]))
        _ = state.land(ticket, .failed)
        XCTAssertTrue(state.steps.isEmpty)
        XCTAssertEqual(state.notice, MonthEditCopy.checkFailed)
    }

    func testSaveLimits() throws {
        var (grouped, _) = try landed([place("sun15", "bgv", "a")], try answer(["maxGroup": 32]))
        XCTAssertFalse(grouped.canSave)
        XCTAssertEqual(grouped.saveBlocker, MonthEditCopy.maxGroup)
        XCTAssertNil(grouped.beginSave())

        let one = try XCTUnwrap((try object("checkAnswer")["changes"] as? [[String: Any]])?.first)
        let many: [[String: Any]] = (0..<32).map { i in
            var change = one
            change["service"] = "s\(i)"
            return change
        }
        let (crowded, _) = try landed([place("sun15", "bgv", "a")], try answer(["changes": many]))
        XCTAssertFalse(crowded.canSave)
        XCTAssertEqual(crowded.saveBlocker, MonthEditCopy.overChanges)
        let (thirtyOne, _) = try landed([place("sun15", "bgv", "a")], try answer(["changes": Array(many.prefix(31))]))
        XCTAssertTrue(thirtyOne.canSave)
    }

    func testADateStepMayNotFollowASeatStepOfTheSameService() throws {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        _ = state.begin([place("sun15", "bgv", "a")])
        XCTAssertNotNil(state.dateBlocker(service: "sun15", label: "domingo 15 nov"))
        XCTAssertNil(state.dateBlocker(service: "sat7", label: "sábado 7 nov"))
    }

    func testAHeaderStepIsOnePerService() throws {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        _ = state.begin(state.withHeader(MonthHeader(service: "esp18", name: "Bautizos")))
        let next = state.withHeader(MonthHeader(service: "esp18", name: "Bautizos", time: "18:00"))
        XCTAssertEqual(next.count, 1)
        XCTAssertEqual(state.withHeader(MonthHeader(service: "esp18")), [])
    }

    func testAnUnknownSaveResendsTheSameBodyAndALaterRefusalDropsTheDraft() throws {
        var (state, _) = try landed([place("sun15", "bgv", "a")], try answer())
        let body = try XCTUnwrap(state.beginSave())
        state.settle(.unknown(statuses: []))
        XCTAssertEqual(state.saveResult, .unknown)
        XCTAssertTrue(state.mayHaveWritten)
        XCTAssertFalse(state.canEdit)
        XCTAssertEqual(state.resendSave(), body)
        XCTAssertEqual(state.attempts, 2)
        state.settle(.refused(code: "invalid_input", detail: nil))
        XCTAssertEqual(state.saveResult, .dropped)
        XCTAssertTrue(state.steps.isEmpty)
        XCTAssertNil(state.pending)
    }

    func testAFirstAttemptRefusalKeepsTheSteps() throws {
        var (state, _) = try landed([place("sun15", "bgv", "a")], try answer())
        _ = state.beginSave()
        state.settle(.stale(services: ["sun15"]))
        guard case .stale = state.saveResult else { return XCTFail("stale") }
        XCTAssertEqual(state.steps.count, 1)
        state.clearSaveResult()
        XCTAssertNil(state.saveResult)
    }

    func testARetryKeepsTheBodyEvenAfterAPossibleWrite() throws {
        var (state, _) = try landed([place("sun15", "bgv", "a")], try answer())
        let body = try XCTUnwrap(state.beginSave())
        state.settle(.unknown(statuses: []))
        _ = state.resendSave()
        state.settle(.retry)
        XCTAssertEqual(state.saveResult, .retry)
        XCTAssertEqual(state.pending, body)
    }

    func testAPartialSaveDropsTheStepsAndRepeatSameKeepsTheBody() throws {
        var (partial, _) = try landed([place("sun15", "bgv", "a")], try answer())
        _ = partial.beginSave()
        partial.settle(.checkAgain(statuses: [MonthSaveStatus(service: "sun1", status: "saved"), MonthSaveStatus(service: "sun15", status: "notSaved")]))
        guard case .partial(_, let lines, false) = partial.saveResult else { return XCTFail("partial") }
        XCTAssertEqual(lines.count, 2)
        XCTAssertTrue(partial.steps.isEmpty)
        XCTAssertNil(partial.pending)

        var (unfinished, _) = try landed([place("sun15", "bgv", "a")], try answer())
        let body = try XCTUnwrap(unfinished.beginSave())
        unfinished.settle(.repeatSame(statuses: [MonthSaveStatus(service: "sun1", status: "saved"), MonthSaveStatus(service: "sun15", status: "pending")]))
        guard case .unfinished = unfinished.saveResult else { return XCTFail("unfinished") }
        XCTAssertEqual(unfinished.resendSave(), body)
    }

    func testAFailedRereadAfterASaveNeverBringsTheDraftBack() throws {
        var (state, _) = try landed([place("sun15", "bgv", "a")], try answer())
        _ = try XCTUnwrap(state.beginSave())
        state.settle(.checkAgain(statuses: [MonthSaveStatus(service: "sun1", status: "saved"), MonthSaveStatus(service: "sun15", status: "notSaved")]))
        // The month re-opens from stored, and that read fails.
        state.forgetBoards()
        let ticket = try XCTUnwrap(state.begin([]))
        _ = state.land(ticket, .failed)
        XCTAssertTrue(state.steps.isEmpty)
        XCTAssertNil(state.board)
        XCTAssertTrue(state.openFailed)
        XCTAssertFalse(state.canSave)
        // «Intentar de nuevo» reads it again from stored.
        let retry = try XCTUnwrap(state.begin(state.steps))
        _ = state.land(retry, try answer())
        XCTAssertFalse(state.openFailed)
        XCTAssertTrue(state.steps.isEmpty)
    }

    func testAFailedUndoStillPutsTheDraftBack() throws {
        let steps = [place("sun15", "bgv", "a")]
        var (state, _) = try landed(steps, try answer())
        let ticket = try XCTUnwrap(state.begin(state.undoing))
        _ = state.land(ticket, .failed)
        XCTAssertEqual(state.steps, steps)
        XCTAssertNotNil(state.board)
    }

    func testAHeaderStepKeepsItsOtherFieldsWhenMerged() throws {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        _ = state.begin(state.withHeader(MonthHeader(service: "esp18", name: "Vigilia")))
        var next = try XCTUnwrap(state.header(of: "esp18"))
        next.countsForFairness = true
        let steps = state.withHeader(next)
        XCTAssertEqual(steps.count, 1)
        guard case .header(let merged) = steps[0].edits[0] else { return XCTFail("no header") }
        XCTAssertEqual(merged.name, "Vigilia")
        XCTAssertEqual(merged.countsForFairness, true)
    }

    func testTheImmediateWritesWaitForAnEmptyDraft() throws {
        let (empty, _) = try landed([], try answer())
        XCTAssertTrue(empty.canWriteNow)
        let (drafted, _) = try landed([place("sun15", "bgv", "a")], try answer())
        XCTAssertFalse(drafted.canWriteNow)
    }

    func testALateLookupIsDropped() throws {
        var state = MonthEditState(month: "2026-11", today: "2026-11-01")
        let first = state.beginLookup()
        state.closeLookup()
        XCTAssertNil(state.landLookup(first, try answer()))
        let second = state.beginLookup()
        XCTAssertNotNil(state.landLookup(second, try answer()))
    }

    func testFillAndCopyEditsReadOnlyPlainOps() {
        let edits: [JSONValue] = [
            .object(["op": .string("place"), "service": .string("esp18"), "row": .string("coro"), "member": .string("x")]),
        ]
        XCTAssertEqual(MonthCheckAnswer.plainEdits(edits), [.place(service: "esp18", row: "coro", member: "x", force: false)])
        XCTAssertNil(MonthCheckAnswer.plainEdits([.object(["op": .string("header"), "service": .string("a")])]))
    }
}
