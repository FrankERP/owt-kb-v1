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

/// A-W4 («Editar equipo»): the wire (D8, the contract fixture), the phone's words (D10) and every
/// rule of `TeamEditState` (D6, D8).
final class TeamEditTests: XCTestCase {
    static let board = """
    [{"service":"sun-8","label":"domingo 11 ene","date":"2099-01-11","type":"sunday_role","editable":true,"seats":[
      {"row":"lead","label":"Lead","target":1,"members":[{"token":"tokC","name":"Carlos","unavailable":false}]},
      {"row":"bgv","label":"BGV","target":2,"members":[{"token":"tokA","name":"Anel","unavailable":true}]}
    ]}]
    """

    static let change = """
    {"service":"sun-8","baseRev":"r1","target":{"_type":"sunday_role","date":"2099-01-11","countsForFairness":true,"leads":["tokC"],"bgvs":["tokA"],"chorus":[],"instruments":[],"foh":[]},"diff":{"removed":[],"added":[{"row":"bgv","member":"tokA"}]},"mac":"m","unit":["sun-8"],"lines":["domingo 11 ene · BGV: entra Anel"]}
    """

    /// A board check's answer, through its JSON: `extra` is spliced in as more top-level fields.
    static func answer(changes: Int = 1, extra: String = "", board: String = board) -> TeamCheckOutcome {
        let list = Array(repeating: change, count: changes).joined(separator: ",")
        let json = "{\"ok\":true,\"month\":\"2099-01\",\"board\":\(board),\"changes\":[\(list)]\(extra.isEmpty ? "" : "," + extra)}"
        return TeamCheckOutcome.from(status: 200, data: Data(json.utf8))
    }

    /// The snapshot's board (SnapshotTests): every part of a team, an empty instrument, someone
    /// unavailable, and Anel coming into BGV (the change's diff).
    static let snapshotBoard = """
    [{"service":"sun-8","label":"domingo 11 ene","date":"2099-01-11","type":"sunday_role","editable":true,"seats":[
      {"row":"lead","label":"Lead","target":2,"members":[{"token":"tokC","name":"Carlos","unavailable":false},{"token":"tokR","name":"Romina","unavailable":false}]},
      {"row":"bgv","label":"BGV","target":3,"members":[{"token":"tokL","name":"Lilí","unavailable":false},{"token":"tokA","name":"Anel","unavailable":false}]},
      {"row":"coro","label":"Coro","target":3,"members":[{"token":"tokM","name":"Marisela","unavailable":true},{"token":"tokT","name":"Tito","unavailable":false},{"token":"tokI","name":"Luli","unavailable":false}]},
      {"row":"instrumento:Bass","label":"Bass","target":1,"members":[{"token":"tokK","name":"Mau","unavailable":false}]},
      {"row":"instrumento:Drums","label":"Drums","target":1,"members":[]},
      {"row":"instrumento:Keys","label":"Keys","target":1,"members":[{"token":"tokS","name":"Mely","unavailable":false}]},
      {"row":"foh:Console","label":"Console","target":1,"members":[{"token":"tokV","name":"Velasco","unavailable":false}]}
    ]}]
    """

    /// The snapshot's warnings and month check (SnapshotTests).
    static let snapshotExtra = """
    "warnings":[{"service":"sun-8","sentence":"domingo 11 ene · Lead: Carlos ya rompía «Carlos máximo 2 veces» antes de este cambio."}],"monthCheck":{"checked":true,"rules":["Anel y Dani no juntos (domingo 11 ene)"]}
    """

    static let snapshotCandidates = """
    [{"token":"tokB","name":"Bruno","available":true,"alreadyAssigned":false,"undeclared":false,"blocked":null,"rule":null,"load":1},
     {"token":"tokD","name":"Dani","available":false,"alreadyAssigned":false,"undeclared":false,"blocked":null,"rule":"Anel y Dani no juntos","load":0},
     {"token":"tokC","name":"Carlos","available":true,"alreadyAssigned":true,"undeclared":false,"blocked":"Ya está en Lead","rule":null,"load":3}]
    """

    static func save(_ json: String, status: Int = 200) -> TeamSaveOutcome {
        TeamSaveOutcome.from(status: status, data: Data(json.utf8))
    }

    private let place = TeamEdit.place(row: "bgv", member: "tokA", force: false)
    private let clear = TeamEdit.clear(row: "lead", member: "tokC")
    private let swap = TeamEdit.exchange(a: TeamSeatRef(row: "lead", member: "tokC"), b: TeamSeatRef(row: "bgv", member: "tokA"), force: false)

    /// A state whose last landed check was for `edits`, answering `outcome`.
    private func landed(_ edits: [TeamEdit], _ outcome: TeamCheckOutcome = answer()) -> TeamEditState {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = state.begin(edits)!
        XCTAssertNil(state.land(ticket, outcome))
        return state
    }

    // MARK: The wire

    private struct Fixture: Decodable {
        struct Edit: Decodable {
            struct Seat: Decodable { let row: String; let member: String }
            let op: String
            let row: String?
            let member: String?
            let a: Seat?
            let b: Seat?
            let force: Bool?

            var edit: TeamEdit {
                switch op {
                case "place": .place(row: row!, member: member!, force: force == true)
                case "clear": .clear(row: row!, member: member!)
                default: .exchange(a: TeamSeatRef(row: a!.row, member: a!.member), b: TeamSeatRef(row: b!.row, member: b!.member), force: force == true)
                }
            }
        }

        struct Case: Decodable {
            let name: String
            let edits: [Edit]
            let seatRow: String?
        }

        let service: String
        let month: String
        let checkBodies: [Case]
        let replayCodes: [String]
        let judgeCodes: [String]
    }

    private func fixtureObject() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("team-edit-bodies.json")) as? [String: Any])
    }

    /// Compares two JSON values as values (key order aside).
    private func assertSameJSON(_ a: Any?, _ b: Any?, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        guard let a, let b else { return XCTFail("missing JSON \(message)", file: file, line: line) }
        XCTAssertEqual(a as? NSObject, b as? NSObject, message, file: file, line: line)
    }

    func testEveryCheckBodyIsTheContractsKeyForKey() throws {
        let data = try contractFixture("team-edit-bodies.json")
        let fixture = try JSONDecoder().decode(Fixture.self, from: data)
        let raw = try fixtureObject()
        let bodies = try XCTUnwrap(raw["checkBodies"] as? [[String: Any]])
        XCTAssertEqual(bodies.count, fixture.checkBodies.count)
        for (item, expected) in zip(fixture.checkBodies, bodies) {
            let body = try XCTUnwrap(TeamEditBodies.check(month: fixture.month, service: fixture.service, edits: item.edits.map(\.edit), seatRow: item.seatRow))
            assertSameJSON(try JSONSerialization.jsonObject(with: body), expected["body"], item.name)
        }
    }

    func testTheCheckAnswerDecodesAndItsRawChangesBecomeTheSaveBody() throws {
        let raw = try fixtureObject()
        let answerData = try JSONSerialization.data(withJSONObject: try XCTUnwrap(raw["checkAnswer"]))
        guard case .answer(let answer, let changes) = TeamCheckOutcome.from(status: 200, data: answerData) else {
            return XCTFail("the fixture's answer did not decode")
        }
        let service = try XCTUnwrap(answer.service)
        XCTAssertEqual(service.service, "sun-8")
        XCTAssertEqual(service.seats.map(\.row), ["lead", "bgv", "coro"])
        XCTAssertEqual(service.seats[1].members, [TeamCheckAnswer.Member(token: "tokA", name: "Anel", unavailable: true)])
        XCTAssertNil(service.seats[2].target)
        XCTAssertEqual(answer.changes?.first?.lines, ["domingo 11 ene · BGV: entra Anel (asignado de todos modos: Anel y Dani no juntos)"])
        XCTAssertEqual(answer.warnings?.count, 1)
        XCTAssertEqual(answer.monthCheck, TeamCheckAnswer.MonthCheck(checked: true, rules: ["Anel y Dani no juntos (domingo 11 ene)"]))

        // The save body is built from the RAW bytes: the MAC'd target and the waivers as they came.
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = try XCTUnwrap(state.begin([.place(row: "bgv", member: "tokA", force: true)]))
        _ = state.land(ticket, .answer(answer, changes: changes))
        XCTAssertTrue(state.canSave)
        let body = try XCTUnwrap(state.beginSave())
        assertSameJSON(try JSONSerialization.jsonObject(with: body), raw["saveBody"])

        let saveData = try JSONSerialization.data(withJSONObject: try XCTUnwrap(raw["saveAnswer"]))
        XCTAssertEqual(TeamSaveOutcome.from(status: 200, data: saveData), .done(noticesUnconfirmed: false))
    }

    /// D10's third guard: every code the editor answers has the phone's own words.
    func testEveryRefusalCodeHasThePhonesWords() throws {
        let fixture = try JSONDecoder().decode(Fixture.self, from: try contractFixture("team-edit-bodies.json"))
        XCTAssertFalse(fixture.replayCodes.isEmpty)
        for code in fixture.replayCodes + fixture.judgeCodes {
            XCTAssertNotNil(TeamEditCopy.byCode[code], code)
        }
        for line in Array(TeamEditCopy.byCode.values) + Array(TeamEditCopy.saveDetail.values) {
            for word in ["check_service_edits", "save_service_edits", "llamada", "conector", "tarjeta", "chat", "/admin"] {
                XCTAssertFalse(line.lowercased().contains(word), line)
            }
        }
    }

    func testAHumanRefusalKeepsItsSentenceAndAnyOtherUsesThePhonesWords() {
        let human = TeamCheckAnswer.Refusal(index: 0, code: "hard_rule", sentence: "Anel y Dani no juntos", prompt: nil)
        XCTAssertEqual(TeamEditCopy.refusal(human), "Anel y Dani no juntos")
        let model = TeamCheckAnswer.Refusal(index: 0, code: "unknown_row", sentence: "desde el chat…", prompt: nil)
        XCTAssertEqual(TeamEditCopy.refusal(model), "Ese lugar no existe en este servicio.")
        let unknown = TeamCheckAnswer.Refusal(index: nil, code: "something_new", sentence: nil, prompt: nil)
        XCTAssertEqual(TeamEditCopy.refusal(unknown), TeamEditCopy.fallback)
    }

    func testOnlyTodayOrLaterIsOffered() {
        XCTAssertTrue(TeamEditState.offered(date: "2099-01-11", today: "2099-01-11"))
        XCTAssertTrue(TeamEditState.offered(date: "2099-01-12", today: "2099-01-11"))
        XCTAssertFalse(TeamEditState.offered(date: "2099-01-10", today: "2099-01-11"))
        XCTAssertFalse(TeamEditState.offered(date: "", today: "2099-01-11"))
    }

    // MARK: Board checks (D8)

    func testOnlyTheNewestBoardCheckLands() throws {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let first = try XCTUnwrap(state.begin([place]))
        let second = try XCTUnwrap(state.begin([place, clear]))
        XCTAssertNil(state.land(first, Self.answer()))
        XCTAssertNil(state.landed, "an older answer is dropped")
        XCTAssertTrue(state.checking)
        _ = state.land(second, Self.answer())
        XCTAssertEqual(state.landed?.edits, [place, clear])
        XCTAssertFalse(state.checking)
    }

    func testACandidateAnswerNeverLandsOnTheBoard() throws {
        var state = landed([place])
        let number = state.beginSeat()
        let candidates = """
        {"ok":true,"month":"2099-01","board":\(Self.board),"changes":[],"candidates":[{"token":"tokZ","name":"Zoe","available":false,"alreadyAssigned":true,"undeclared":false,"blocked":null,"rule":"Zoe no los domingos","load":2,"recent":[]}]}
        """
        let outcome = TeamCheckOutcome.from(status: 200, data: Data(candidates.utf8))
        let before = state.landed
        guard case .candidates(let list) = state.landSeat(number, outcome) else { return XCTFail("no candidates") }
        XCTAssertEqual(list.map(\.name), ["Zoe"])
        XCTAssertEqual(list.first?.rule, "Zoe no los domingos")
        XCTAssertNil(list.first?.blocked)
        XCTAssertEqual(state.landed, before)
        XCTAssertTrue(state.canSave, "the board's own answer still stands")
    }

    func testALateCandidateAnswerIsDroppedAndAFailedOneClosesWithItsLine() {
        var state = landed([place])
        let number = state.beginSeat()
        state.closeSeat()
        XCTAssertNil(state.landSeat(number, Self.answer()))
        let again = state.beginSeat()
        XCTAssertEqual(state.landSeat(again, .failed), .closed)
        XCTAssertEqual(state.notice, TeamEditCopy.checkFailed)
        XCTAssertNil(state.landSeat(again, .failed), "one answer per sheet")
    }

    func testARefusalWithAnIndexDropsThatEditAndChecksTheRest() throws {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = try XCTUnwrap(state.begin([place, clear]))
        let refused = Self.answer(changes: 0, extra: "\"refusal\":{\"index\":0,\"code\":\"already_in_cell\"}")
        XCTAssertEqual(state.land(ticket, refused), [clear])
        XCTAssertEqual(state.notice, "Esa persona ya está en ese lugar.")
        XCTAssertNil(state.ask)
    }

    func testAHardRuleOnTheLastEditAsksAndAssignarForcesExactlyThatEdit() throws {
        for last in [place, swap] {
            var state = TeamEditState(roleId: "sun-8", month: "2099-01")
            let ticket = try XCTUnwrap(state.begin([clear, last]))
            let refused = Self.answer(changes: 0, extra: "\"refusal\":{\"index\":1,\"code\":\"hard_rule\",\"sentence\":\"Anel y Dani no juntos\",\"prompt\":{\"rules\":[{\"sentence\":\"Anel y Dani no juntos\"},{\"sentence\":\"Anel máximo 2\"}]}}")
            XCTAssertNil(state.land(ticket, refused))
            XCTAssertEqual(state.ask, TeamEditState.ForceAsk(sentence: "Anel y Dani no juntos", rules: ["Anel y Dani no juntos", "Anel máximo 2"]))
            XCTAssertFalse(state.canEdit)
            XCTAssertFalse(state.canSave)
            var forcing = state
            XCTAssertEqual(forcing.answerAsk(force: true), [clear, last.forced])
            XCTAssertNil(forcing.ask)
            XCTAssertEqual(state.answerAsk(force: false), [clear], "«Cancelar» drops it")
        }
    }

    func testAHardRuleOnAnEarlierEditIsDroppedNotAsked() throws {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = try XCTUnwrap(state.begin([place, clear]))
        let refused = Self.answer(changes: 0, extra: "\"refusal\":{\"index\":0,\"code\":\"hard_rule\",\"sentence\":\"Anel y Dani no juntos\"}")
        XCTAssertEqual(state.land(ticket, refused), [clear])
        XCTAssertNil(state.ask)
        XCTAssertEqual(state.notice, "Anel y Dani no juntos")
    }

    func testAnIndexlessRefusalLandsItsBoardAndKeepsDeshacer() {
        let state = landed([place, clear], Self.answer(changes: 0, extra: "\"refusal\":{\"code\":\"not_editable\"}"))
        XCTAssertNotNil(state.board)
        XCTAssertFalse(state.canSave)
        XCTAssertEqual(state.notice, TeamEditCopy.readOnly)
        XCTAssertEqual(state.undoing, [place])
    }

    func testABoardlessRefusedCheckKeepsTheLastAnswerAndDropsTheEdit() throws {
        var state = landed([place])
        let ticket = try XCTUnwrap(state.begin([place, clear]))
        let refused = TeamCheckOutcome.from(status: 200, data: Data("{\"refused\":true,\"code\":\"integrity_conflict\",\"detail\":\"sources\",\"retry\":true}".utf8))
        XCTAssertNil(state.land(ticket, refused))
        XCTAssertEqual(state.edits, [place])
        XCTAssertEqual(state.landed?.edits, [place])
        XCTAssertEqual(state.notice, "No se pudo leer el mes. Intenta de nuevo.")
        XCTAssertTrue(state.canSave)
    }

    func testAFailedCheckRevertsToTheLandedListAndAFailedOpeningOffersARetry() throws {
        var state = landed([place])
        let ticket = try XCTUnwrap(state.begin([place, clear]))
        _ = state.land(ticket, .failed)
        XCTAssertEqual(state.edits, [place])
        XCTAssertEqual(state.notice, TeamEditCopy.checkFailed)
        XCTAssertFalse(state.openFailed)

        var opening = TeamEditState(roleId: "sun-8", month: "2099-01")
        let first = try XCTUnwrap(opening.begin([]))
        _ = opening.land(first, .invalid)
        XCTAssertTrue(opening.openFailed)
        XCTAssertEqual(opening.notice, TeamEditCopy.checkInvalid)
    }

    func testA404MeansGoneAndA403Forbidden() throws {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        _ = state.land(try XCTUnwrap(state.begin([])), .notFound)
        XCTAssertTrue(state.gone)
        XCTAssertFalse(state.canEdit)
        var other = TeamEditState(roleId: "sun-8", month: "2099-01")
        _ = other.land(try XCTUnwrap(other.begin([])), .forbidden)
        XCTAssertTrue(other.forbidden)
    }

    func testGuardarGating() throws {
        XCTAssertTrue(landed([place]).canSave)
        XCTAssertFalse(landed([place], Self.answer(changes: 0)).canSave, "no change")
        XCTAssertFalse(landed([place], Self.answer(changes: 2)).canSave, "two changes")
        XCTAssertFalse(landed([place], Self.answer(extra: "\"needsCard\":true")).canSave, "needsCard")
        var moving = landed([place])
        _ = try XCTUnwrap(moving.begin([place, clear]))
        XCTAssertFalse(moving.canSave, "a check on its way, for another list")
        // An answer for another list than the one on screen never saves: the newest check landed
        // for [place, clear], then «Deshacer» began a check of [place] that has not answered.
        var undone = landed([place, clear])
        _ = try XCTUnwrap(undone.begin([place]))
        XCTAssertNotEqual(undone.landed?.edits, undone.edits)
        XCTAssertFalse(undone.canSave)
    }

    func testTheFortyEditCap() {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        XCTAssertNotNil(state.begin(Array(repeating: clear, count: TeamEditState.maxEdits)))
        XCTAssertNil(state.begin(Array(repeating: clear, count: TeamEditState.maxEdits + 1)))
    }

    // MARK: Save (D8's table)

    func testEveryRowOfTheSaveTable() {
        XCTAssertEqual(Self.save("{\"ok\":true,\"services\":[{\"service\":\"sun-8\",\"status\":\"saved\"}]}"), .done(noticesUnconfirmed: false))
        XCTAssertEqual(Self.save("{\"ok\":true,\"services\":[{\"service\":\"sun-8\",\"status\":\"already\"}],\"noticesUnconfirmed\":true}"), .done(noticesUnconfirmed: true))
        XCTAssertEqual(Self.save("{\"refused\":true,\"code\":\"stale_revision\",\"detail\":\"changed\",\"services\":[\"sun-8\"]}"), .changed)
        XCTAssertEqual(Self.save("{\"refused\":true,\"code\":\"integrity_conflict\",\"detail\":\"sources\",\"retry\":true}"), .retry)
        for (code, detail) in [
            ("invalid_request", "not_the_checked"), ("invalid_request", "needs_card"), ("invalid_request", "not_editable"),
            ("invalid_request", "target"), ("invalid_request", "service"), ("invalid_request", "unit_incomplete"),
            ("invalid_request", "group_too_big"), ("integrity_conflict", "engine_not_v3"), ("integrity_conflict", "no_secret"),
        ] {
            XCTAssertEqual(Self.save("{\"refused\":true,\"code\":\"\(code)\",\"detail\":\"\(detail)\"}"), .refused(code: code, detail: detail), detail)
        }
        XCTAssertEqual(Self.save("{\"refused\":true,\"code\":\"forbidden\"}"), .refused(code: "forbidden", detail: nil))
        XCTAssertEqual(Self.save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedRecheck\"}],\"next\":\"check_again\"}"), .recheck)
        XCTAssertEqual(Self.save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedGroup\"}]}"), .recheck)
        XCTAssertEqual(Self.save("{}", status: 400), .invalid)
        XCTAssertEqual(Self.save("{}", status: 404), .notFound)
        XCTAssertEqual(Self.save("{}", status: 403), .forbidden)
        // Unknown: a lost or unreadable answer, the door's «outcome_unknown», or a save left open.
        XCTAssertEqual(Self.save("{\"refused\":true,\"code\":\"outcome_unknown\"}"), .unknown)
        XCTAssertEqual(Self.save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"unknown\"}],\"next\":\"repeat_same_call\"}"), .unknown)
        XCTAssertEqual(Self.save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"pending\"}]}"), .unknown)
        XCTAssertEqual(Self.save("{\"ok\":false,\"services\":[{\"service\":\"sun-8\",\"status\":\"notSavedRepeat\"}]}"), .unknown)
        XCTAssertEqual(Self.save("{}", status: 503), .unknown)
        XCTAssertEqual(Self.save("not json"), .unknown)
    }

    func testEachSaveOutcomeSettlesToItsScreen() throws {
        let cases: [(TeamSaveOutcome, TeamEditState.SaveResult, Bool)] = [
            (.done(noticesUnconfirmed: true), .done(noticesUnconfirmed: true), false),
            (.changed, .changed, false),
            (.retry, .retry, true),
            (.refused(code: "invalid_request", detail: "not_the_checked"), .refused(TeamEditCopy.saveDetail["not_the_checked"]!), false),
            (.recheck, .recheck, false),
            (.unknown, .unknown, true),
            (.invalid, .failed(TeamEditCopy.invalid), false),
            (.notFound, .failed(TeamEditCopy.gone), false),
            (.forbidden, .forbidden, false),
        ]
        for (outcome, screen, keepsBody) in cases {
            var state = landed([place])
            let body = try XCTUnwrap(state.beginSave())
            XCTAssertFalse(state.canEdit, "no edit while a save is on its way")
            XCTAssertNil(state.begin([place, clear]), "no check while a save is on its way")
            state.settle(outcome)
            XCTAssertEqual(state.saveResult, screen, "\(outcome)")
            XCTAssertEqual(state.pending, keepsBody ? body : nil, "\(outcome)")
            XCTAssertFalse(state.saving)
        }
    }

    func testAnUnknownSaveResendsTheSameBodyAndNeverAnother() throws {
        var state = landed([place])
        let body = try XCTUnwrap(state.beginSave())
        state.settle(.unknown)
        XCTAssertFalse(state.canSave, "only «Guardar de nuevo»")
        XCTAssertNil(state.beginSave())
        XCTAssertEqual(state.resendSave(), body)
        XCTAssertNil(state.resendSave(), "one at a time")
        state.settle(.done(noticesUnconfirmed: false))
        XCTAssertNil(state.pending)
    }

    func testAfterARecheckTheListIsDroppedNeverReplayed() throws {
        var state = landed([place])
        _ = try XCTUnwrap(state.beginSave())
        state.settle(.recheck)
        state.dropEdits()
        XCTAssertEqual(state.edits, [])
        XCTAssertNil(state.saveResult)

        var refused = landed([place])
        _ = try XCTUnwrap(refused.beginSave())
        refused.settle(.refused(code: "invalid_request", detail: "not_the_checked"))
        refused.clearSaveResult()
        XCTAssertEqual(refused.edits, [place], "a refusal checks the same list again")
        XCTAssertNotNil(refused.begin(refused.edits))
    }

    // MARK: Review fixes

    func testAFailedReopenNeverShowsTheOldBoardOrItsChangeAgain() throws {
        var state = landed([place])
        _ = try XCTUnwrap(state.beginSave())
        state.settle(.changed)
        XCTAssertFalse(state.canSave, "a settled «changed» never saves the stale body")
        state.dropEdits()
        XCTAssertNil(state.landed)
        _ = state.land(try XCTUnwrap(state.begin([])), .failed)
        XCTAssertNil(state.board)
        XCTAssertTrue(state.openFailed)
        XCTAssertEqual(state.edits, [])
        XCTAssertFalse(state.canSave)
    }

    func testARefusedEditIsNotPutBackWhenTheNextCheckFails() throws {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = try XCTUnwrap(state.begin([place, clear]))
        let rest = try XCTUnwrap(state.land(ticket, Self.answer(changes: 0, extra: "\"refusal\":{\"index\":0,\"code\":\"already_in_cell\"}")))
        _ = state.land(try XCTUnwrap(state.begin(rest)), .failed)
        XCTAssertEqual(state.edits, [clear])
    }

    func testTheFortyFirstEditSaysWhy() {
        var state = TeamEditState(roleId: "sun-8", month: "2099-01")
        XCTAssertNil(state.begin(Array(repeating: clear, count: TeamEditState.maxEdits + 1)))
        XCTAssertEqual(state.notice, TeamEditCopy.byCode["too_many_edits"])
    }

    func testASettledRefusalHoldsGuardarUntilTheListIsCheckedAgain() throws {
        var state = landed([place])
        _ = try XCTUnwrap(state.beginSave())
        state.settle(.refused(code: "invalid_request", detail: "not_the_checked"))
        XCTAssertFalse(state.canSave)
        state.clearSaveResult()
        XCTAssertTrue(state.canSave)
    }

    func testDiscardingAnUnknownSaveReopensFromTheStoredState() throws {
        var state = landed([place])
        _ = try XCTUnwrap(state.beginSave())
        state.settle(.unknown)
        state.discardPending()
        XCTAssertNil(state.pending)
        XCTAssertNil(state.saveResult)
        XCTAssertNil(state.landed)
        XCTAssertEqual(state.edits, [])
        XCTAssertNotNil(state.begin([]), "a fresh opening check may start")
    }

    // MARK: A7: the change shows at once, the server still decides

    /// The fixture board with Lead emptied: what a landed `clear` of Carlos answers.
    static let boardWithoutCarlos = """
    [{"service":"sun-8","label":"domingo 11 ene","date":"2099-01-11","type":"sunday_role","editable":true,"seats":[
      {"row":"lead","label":"Lead","target":1,"members":[]},
      {"row":"bgv","label":"BGV","target":2,"members":[{"token":"tokA","name":"Anel","unavailable":true}]}
    ]}]
    """

    private func members(_ shown: TeamEditState.Shown?, _ row: String) -> [String] {
        shown?.service.seats.first { $0.row == row }?.members.map(\.name) ?? ["<no row>"]
    }

    func testWithNothingOnItsWayTheLandedBoardShows() {
        let state = landed([])
        XCTAssertEqual(state.shown?.service, state.board)
        XCTAssertEqual(state.shown?.revising, [])
    }

    func testARemovalAndASwapShowAtOnceMarkedRevising() {
        var state = landed([])
        _ = state.begin([clear])
        XCTAssertEqual(members(state.shown, "lead"), [])
        XCTAssertEqual(state.shown?.revising, ["lead"])
        XCTAssertEqual(members(state.shown, "bgv"), ["Anel"], "the other row is untouched")

        var swapping = landed([])
        _ = swapping.begin([swap])
        XCTAssertEqual(members(swapping.shown, "lead"), ["Anel"])
        XCTAssertEqual(members(swapping.shown, "bgv"), ["Carlos"])
        XCTAssertEqual(swapping.shown?.revising, ["lead", "bgv"])
        XCTAssertFalse(swapping.canSave, "a preview is never saved: «Guardar» waits for the answer")
    }

    func testAPlacedPersonShowsOnlyOnceTheirNameIsKnown() throws {
        var state = landed([])
        _ = state.begin([.place(row: "bgv", member: "tokB", force: false)])
        XCTAssertEqual(members(state.shown, "bgv"), ["Anel"], "an unknown token is never guessed")
        XCTAssertEqual(state.shown?.revising, [])

        var named = landed([])
        let number = named.beginSeat(row: "bgv")
        let json = "{\"ok\":true,\"month\":\"2099-01\",\"board\":\(Self.board),\"changes\":[],\"candidates\":\(Self.snapshotCandidates)}"
        _ = named.landSeat(number, TeamCheckOutcome.from(status: 200, data: Data(json.utf8)))
        _ = named.begin([.place(row: "bgv", member: "tokB", force: false)])
        XCTAssertEqual(members(named.shown, "bgv"), ["Anel", "Bruno"])
        XCTAssertEqual(named.shown?.revising, ["bgv"])
    }

    func testAnEditThatDoesNotFitShowsTheLandedBoard() {
        var state = landed([])
        _ = state.begin([.clear(row: "bgv", member: "tokC")])
        XCTAssertEqual(state.shown?.service, state.board)
        XCTAssertEqual(state.shown?.revising, [])
    }

    func testDeshacerShowsTheBoardThatListLandedBefore() {
        var state = landed([])
        let ticket = state.begin([clear])!
        XCTAssertNil(state.land(ticket, Self.answer(board: Self.boardWithoutCarlos)))
        XCTAssertEqual(members(state.shown, "lead"), [])
        _ = state.begin(state.undoing)
        XCTAssertEqual(members(state.shown, "lead"), ["Carlos"])
        XCTAssertEqual(state.shown?.revising, ["lead"])
    }

    func testAForcedResendPreviewsTheEditItForces() throws {
        var state = landed([])
        let ticket = state.begin([swap])!
        let refusal = #""refusal":{"index":0,"code":"hard_rule","sentence":"Anel y Carlos no juntos","prompt":{"rules":[]}}"#
        XCTAssertNil(state.land(ticket, Self.answer(changes: 0, extra: refusal)))
        XCTAssertNotNil(state.ask)
        let next = try XCTUnwrap(state.answerAsk(force: true))
        _ = state.begin(next)
        XCTAssertEqual(members(state.shown, "lead"), ["Anel"])
    }

    func testARowsCandidatesAreKeptForTheSameListOnly() throws {
        var state = landed([])
        let number = state.beginSeat(row: "bgv")
        XCTAssertNil(state.cachedCandidates(row: "bgv"))
        let json = "{\"ok\":true,\"month\":\"2099-01\",\"board\":\(Self.board),\"changes\":[],\"candidates\":\(Self.snapshotCandidates)}"
        _ = state.landSeat(number, TeamCheckOutcome.from(status: 200, data: Data(json.utf8)))
        XCTAssertEqual(state.cachedCandidates(row: "bgv")?.map(\.token), ["tokB", "tokD", "tokC"])
        XCTAssertNil(state.cachedCandidates(row: "lead"))

        let ticket = state.begin([clear])!
        XCTAssertNil(state.cachedCandidates(row: "bgv"), "another list may answer other candidates")
        XCTAssertNil(state.land(ticket, Self.answer(board: Self.boardWithoutCarlos)))
        let back = state.begin([])!
        XCTAssertNil(state.cachedCandidates(row: "bgv"), "not while a check is on its way")
        XCTAssertNil(state.land(back, Self.answer()))
        XCTAssertNotNil(state.cachedCandidates(row: "bgv"), "back to the list and the board they were asked over")

        let moved = state.begin([])!
        XCTAssertNil(state.land(moved, Self.answer(board: Self.boardWithoutCarlos)))
        XCTAssertNil(state.cachedCandidates(row: "bgv"), "the same list over another read asks again")
    }

    func testANewSittingOrARefusedSaveAsksTheCandidatesAgain() throws {
        var state = landed([])
        let number = state.beginSeat(row: "bgv")
        let json = "{\"ok\":true,\"month\":\"2099-01\",\"board\":\(Self.board),\"changes\":[],\"candidates\":\(Self.snapshotCandidates)}"
        _ = state.landSeat(number, TeamCheckOutcome.from(status: 200, data: Data(json.utf8)))
        XCTAssertNotNil(state.cachedCandidates(row: "bgv"))
        state.forgetCandidates()
        XCTAssertNil(state.cachedCandidates(row: "bgv"))
    }

    func testARefusedEditsLineStaysThroughTheCheckOfTheRest() throws {
        var state = landed([])
        let ticket = try XCTUnwrap(state.begin([clear, place]))
        let refused = Self.answer(changes: 0, extra: "\"refusal\":{\"index\":1,\"code\":\"already_in_cell\"}")
        XCTAssertEqual(state.land(ticket, refused), [clear])
        XCTAssertEqual(state.sentBack, 1)
        let rest = try XCTUnwrap(state.begin([clear]))
        XCTAssertNil(state.land(rest, Self.answer(board: Self.boardWithoutCarlos)))
        XCTAssertEqual(state.notice, "Esa persona ya está en ese lugar.", "the admin reads why the person went")
        XCTAssertEqual(state.sentBack, 1)
        let next = try XCTUnwrap(state.begin(state.undoing))
        XCTAssertNil(state.land(next, Self.answer()))
        XCTAssertNil(state.notice, "the next clean answer clears it")
    }

    func testApplyRefusesWhatTheBoardCannotShow() throws {
        guard case .answer(let answer, _) = Self.answer(), let board = answer.service else { return XCTFail("no board") }
        let known = ["tokA": TeamCheckAnswer.Member(token: "tokA", name: "Anel", unavailable: true)]
        XCTAssertNil(TeamEditState.apply(.place(row: "bgv", member: "tokA", force: false), to: board, known: known), "already there")
        XCTAssertNil(TeamEditState.apply(.place(row: "coro", member: "tokA", force: false), to: board, known: known), "no such row")
        XCTAssertNil(TeamEditState.apply(.exchange(a: TeamSeatRef(row: "lead", member: "tokC"), b: TeamSeatRef(row: "lead", member: "tokC"), force: false), to: board, known: known), "same row")
        XCTAssertNil(TeamEditState.apply(.exchange(a: TeamSeatRef(row: "lead", member: "tokZ"), b: TeamSeatRef(row: "bgv", member: "tokA"), force: false), to: board, known: known), "not seated")
        XCTAssertNil(TeamEditState.apply(.clear(row: "lead", member: "tokA"), to: board, known: known), "not in that row")
    }

    func testACleanForcedListPreviewsForItsUnforcedTwin() throws {
        var state = landed([])
        let forced = try XCTUnwrap(state.begin([swap.forced]))
        // A board the local swap would never draw: only the lookup, `force` aside, can show it.
        XCTAssertNil(state.land(forced, Self.answer(board: Self.boardWithoutCarlos)))
        let undo = try XCTUnwrap(state.begin([]))
        XCTAssertNil(state.land(undo, Self.answer()))
        _ = state.begin([swap])
        XCTAssertEqual(members(state.shown, "lead"), [], "the landed board of the forced list")
    }

    func testAReopenFromTheStoredStateForgetsThePreviewsAndTheCandidates() throws {
        var state = landed([clear])
        let number = state.beginSeat(row: "bgv")
        let json = "{\"ok\":true,\"month\":\"2099-01\",\"board\":\(Self.board),\"changes\":[],\"candidates\":\(Self.snapshotCandidates)}"
        _ = state.landSeat(number, TeamCheckOutcome.from(status: 200, data: Data(json.utf8)))
        let body = try XCTUnwrap(state.beginSave())
        XCTAssertFalse(body.isEmpty)
        state.settle(.recheck)
        state.dropEdits()
        XCTAssertNil(state.shown)
        _ = state.begin([clear])
        XCTAssertNil(state.cachedCandidates(row: "bgv"))
        XCTAssertNil(state.shown, "nothing is drawn before the re-open lands")
    }


    // MARK: The redesigned editor's pure pieces (2026-12)

    @MainActor
    func testTheChangesDiffMarksWhoComesIn() {
        let state = landed([place])
        XCTAssertEqual(TeamEditBoardView.entering(state), [TeamSeatRef(row: "bgv", member: "tokA")])
        XCTAssertEqual(TeamEditBoardView.entering(landed([], Self.answer(changes: 0))), [])
    }

    func testAnUnreadableDiffDrawsNoMarksAndNeverFailsTheAnswer() throws {
        let change = #"{"service":"sun-8","lines":["x"],"diff":{"added":"nope"}}"#
        let decoded = try JSONDecoder().decode(TeamCheckAnswer.Change.self, from: Data(change.utf8))
        XCTAssertEqual(decoded.lines, ["x"])
        XCTAssertNil(decoded.diff)
        let bare = try JSONDecoder().decode(TeamCheckAnswer.Change.self, from: Data(#"{"service":"sun-8","lines":[]}"#.utf8))
        XCTAssertNil(bare.diff)
    }

    func testRowsFallIntoTheCardsThreeParts() {
        XCTAssertEqual(TeamSection.of(row: "lead"), .voces)
        XCTAssertEqual(TeamSection.of(row: "coro"), .voces)
        XCTAssertEqual(TeamSection.of(row: "instrumento:Bass"), .banda)
        XCTAssertEqual(TeamSection.of(row: "foh:Console"), .cabina)
        XCTAssertNil(TeamSection.voces.badge("Lead"))
        XCTAssertEqual(TeamSection.banda.badge("Drums"), "SeatDrum")
    }

    @MainActor
    func testCandidatesGroupByWhatStopsThem() throws {
        let list = try JSONDecoder().decode([TeamCheckAnswer.Candidate].self, from: Data(Self.snapshotCandidates.utf8))
        XCTAssertEqual(list.map { TeamCandidateSheet.Kind.of($0) }, [.can, .warned, .blocked])
        let undeclared = #"{"token":"t","name":"Eli","available":true,"alreadyAssigned":true,"undeclared":true,"blocked":null,"rule":null,"load":0}"#
        XCTAssertEqual(TeamCandidateSheet.Kind.of(try JSONDecoder().decode(TeamCheckAnswer.Candidate.self, from: Data(undeclared.utf8))), .warned)
    }

    @MainActor
    func testTheSearchFoldsCaseAndAccents() throws {
        let list = try JSONDecoder().decode([TeamCheckAnswer.Candidate].self, from: Data(Self.snapshotCandidates.utf8))
        XCTAssertEqual(TeamCandidateSheet.matching(list, "  ").map(\.name), ["Bruno", "Dani", "Carlos"])
        XCTAssertEqual(TeamCandidateSheet.matching(list, "DÁN").map(\.name), ["Dani"])
        XCTAssertEqual(TeamCandidateSheet.matching(list, "zz"), [])
    }

    @MainActor
    func testTheBarDropsTheServiceItIsAlreadyIn() {
        XCTAssertEqual(TeamEditBar.trim("domingo 11 ene · BGV: entra Anel", label: "domingo 11 ene"), "BGV: entra Anel")
        XCTAssertEqual(TeamEditBar.trim("Anel y Dani no juntos (domingo 11 ene)", label: "domingo 11 ene"), "Anel y Dani no juntos (domingo 11 ene)")
        XCTAssertEqual(TeamEditBar.trim("x", label: ""), "x")
    }

    func testAPhotoGoesOnlyWhereTheNameHasOne() {
        let people = [
            AppPerson(name: "Anel", seat: "BGV", photo: "https://a", mine: false),
            AppPerson(name: "Anel", seat: "Keys", photo: "https://a", mine: false),
            AppPerson(name: "Leo", seat: "Lead", photo: "https://l", mine: false),
            AppPerson(name: "Leo", seat: "Coro", photo: nil, mine: false),
            AppPerson(name: "Sol", seat: "Bass", photo: nil, mine: false),
        ]
        let service = AppService(
            id: "x", kind: .saturday, date: "2099-01-10", time: "18:00", title: "Sábado", worshipNight: false,
            seated: false, mySeats: [], sections: [AppSection(id: "voces", label: "Voces", people: people)],
            songs: [], teamNotes: nil, pastorMessage: nil
        )
        let context = TeamEditContext(date: "2099-01-10", service: service)
        XCTAssertEqual(context.photos, ["Anel": "https://a"])
        XCTAssertEqual(context.tone, .saturday)
        XCTAssertEqual(context.dayLine, "Sábado 10 ene, 18:00")
        let bare = TeamEditContext(date: "2099-01-11")
        XCTAssertEqual(bare.title, "Domingo")
        XCTAssertEqual(bare.tone, .sunday)
        XCTAssertEqual(bare.dayLine, "Domingo 11 ene")
    }
}
