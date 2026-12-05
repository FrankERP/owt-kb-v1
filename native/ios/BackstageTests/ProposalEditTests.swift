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

/// A-M2 («Editar la propuesta»): the sheet on a proposal's service (the bodies, the save's
/// outcome by code AND detail, the version that ends), and the plan's side (the edited version,
/// «Sin cubrir» from the solve's baseline, the unsettled save, the waivers on every create call).
final class ProposalEditTests: XCTestCase {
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

        struct Refusal: Decodable {
            let phone: String
        }

        let proposal: String
        let service: String
        let checkBodies: [Case]
        let saveRefusals: [Refusal]
        let checkRefusals: [Refusal]
    }

    private func raw() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("proposal-edit-bodies.json")) as? [String: Any])
    }

    private func fixture() throws -> Fixture {
        try JSONDecoder().decode(Fixture.self, from: try contractFixture("proposal-edit-bodies.json"))
    }

    private func data(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: try XCTUnwrap(value))
    }

    private func assertSameJSON(_ a: Any?, _ b: Any?, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        guard let a, let b else { return XCTFail("missing JSON \(message)", file: file, line: line) }
        XCTAssertEqual(a as? NSObject, b as? NSObject, message, file: file, line: line)
    }

    private var target: TeamEditTarget { .proposal(handle: "0123456789abcdefghjkmnpqrs", service: "d8nov03") }

    /// The sheet with the fixture's forced check landed on it.
    private func landedSheet() throws -> TeamEditState {
        var state = TeamEditState(target: target)
        let ticket = try XCTUnwrap(state.begin([.place(row: "lead", member: "tokA", force: true)]))
        XCTAssertNil(state.land(ticket, TeamCheckOutcome.from(status: 200, data: try data(try raw()["checkAnswer"]))))
        return state
    }

    // MARK: The sheet's wire

    func testEveryCheckBodyIsTheContractsKeyForKey() throws {
        let f = try fixture()
        let bodies = try XCTUnwrap(try raw()["checkBodies"] as? [[String: Any]])
        XCTAssertEqual(bodies.count, f.checkBodies.count)
        let target = TeamEditTarget.proposal(handle: f.proposal, service: f.service)
        for (item, expected) in zip(f.checkBodies, bodies) {
            let body = try XCTUnwrap(TeamEditBodies.check(target: target, edits: item.edits.map(\.edit), seatRow: item.seatRow))
            assertSameJSON(try JSONSerialization.jsonObject(with: body), expected["body"], item.name)
        }
        // A saved service's bodies are A-W4's, unchanged.
        let service = try XCTUnwrap(TeamEditBodies.check(target: .service(month: "2099-01", roleId: "sun-8"), edits: []))
        assertSameJSON(try JSONSerialization.jsonObject(with: service), ["month": "2099-01", "edits": [Any]()] as [String: Any])
    }

    func testTheCheckAnswerLandsAndItsChangesBecomeTheSaveBody() throws {
        var state = try landedSheet()
        let service = try XCTUnwrap(state.board)
        XCTAssertEqual(service.service, "d8nov03")
        XCTAssertEqual(service.seats.map(\.row), ["lead", "bgv", "coro", "instrumento:Keys", "foh:Console"])
        XCTAssertEqual(state.confirmationLines, ["domingo 8 nov · Lead: entra Anel"])
        XCTAssertTrue(state.canSave)
        // A2: a save that confirms findings lists them, then says nobody is told.
        XCTAssertEqual(state.confirmationTitle, ProposalEditCopy.confirmTitle)
        XCTAssertEqual(state.confirmedSentences, ["domingo 8 nov · Lead: Regla: excluido de Sun.Lead"], "only what the save confirms (A11)")
        XCTAssertTrue(state.confirmationMessage.contains(ProposalEditCopy.forcedHeader))
        XCTAssertTrue(state.confirmationMessage.contains("Regla: excluido de Sun.Lead"))
        XCTAssertTrue(state.confirmationMessage.hasSuffix(ProposalEditCopy.nobodyNotified))
        let body = try XCTUnwrap(state.beginSave())
        assertSameJSON(try JSONSerialization.jsonObject(with: body), try raw()["saveBody"])
    }

    func testAFreshSheetHasNothingToSave() throws {
        let answer = try raw()["checkAnswer"] as? [String: Any]
        var opening = try XCTUnwrap(answer)
        opening["changes"] = [Any]()
        var state = TeamEditState(target: target)
        let ticket = try XCTUnwrap(state.begin([]))
        _ = state.land(ticket, TeamCheckOutcome.from(status: 200, data: try data(opening)))
        XCTAssertNotNil(state.board)
        XCTAssertFalse(state.canSave, "no change spends no revision (D4)")
    }

    func testTheSaveAnswerAndEveryRefusalHaveTheirOutcome() throws {
        guard case .saved(let saved) = MonthProposalSaveOutcome.from(status: 200, data: try data(try raw()["saveAnswer"])) else {
            return XCTFail("the fixture's save did not decode")
        }
        XCTAssertEqual(saved.proposal, "1123456789abcdefghjkmnpqrs")
        XCTAssertEqual(saved.revision, 2)
        XCTAssertEqual(saved.services.map(\.draftId), ["s7nov02", "d8nov03"])
        XCTAssertEqual(saved.services[1].instruments, [SeatPerson(seat: "Keys", person: "Carla")])
        XCTAssertEqual(saved.waivers, [MonthWaiver(service: "domingo 8 nov · Lead", members: ["Anel"], rule: "Regla: excluido de Sun.Lead")])

        let f = try fixture()
        let doors = try XCTUnwrap(try raw()["saveRefusals"] as? [[String: Any]])
        for (row, door) in zip(f.saveRefusals, doors) {
            let outcome = MonthProposalSaveOutcome.from(status: 200, data: try data(door["door"]))
            let tag: String = switch outcome {
            case .saved: "saved"
            case .unknown: "unknown"
            case .retry: "retry"
            case .gone: "gone"
            case .recheck: "recheck"
            case .refused: "refused"
            case .forbidden: "forbidden"
            }
            XCTAssertEqual(tag, row.phone, "\(door["door"] ?? "")")
        }
        XCTAssertEqual(MonthProposalSaveOutcome.from(status: 200, data: Data("{".utf8)), .unknown)
        XCTAssertEqual(MonthProposalSaveOutcome.from(status: 502, data: Data()), .unknown)
        XCTAssertEqual(MonthProposalSaveOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(MonthProposalSaveOutcome.from(status: 400, data: Data()), .refused(ProposalEditCopy.failed))
    }

    func testTheWordsForEveryCode() {
        XCTAssertEqual(ProposalEditCopy.gone(code: "stale_revision", detail: "superseded"), ProposalEditCopy.superseded)
        XCTAssertEqual(ProposalEditCopy.gone(code: "stale_revision", detail: "started_applying"), ProposalEditCopy.startedApplying)
        XCTAssertEqual(ProposalEditCopy.gone(code: "stale_revision", detail: "target_lost"), ProposalEditCopy.changedSince)
        XCTAssertEqual(ProposalEditCopy.gone(code: "stale_revision", detail: "rules_changed"), ProposalEditCopy.changedSince)
        XCTAssertEqual(ProposalEditCopy.gone(code: "not_found", detail: "proposal"), ProposalEditCopy.expired)
        XCTAssertEqual(ProposalEditCopy.gone(code: "invalid_request", detail: "revision_limit"), ProposalEditCopy.revisionLimit)
        // A1: the detail decides, never the code alone.
        XCTAssertNil(ProposalEditCopy.gone(code: "invalid_request", detail: "needs_confirmation"))
        XCTAssertNil(ProposalEditCopy.gone(code: "integrity_conflict", detail: "sources"))
        XCTAssertEqual(MonthProposalSaveOutcome.fromRefusal(code: "integrity_conflict", detail: "engine_not_v3"), .refused(ProposalEditCopy.failed))
        XCTAssertEqual(MonthProposalSaveOutcome.fromRefusal(code: "integrity_conflict", detail: "sources"), .retry)

        XCTAssertNil(ProposalEditCopy.remaining(revision: 26))
        XCTAssertEqual(ProposalEditCopy.remaining(revision: 27), "Te quedan 3 cambios en esta propuesta.")
        XCTAssertEqual(ProposalEditCopy.remaining(revision: 29), "Te queda 1 cambio en esta propuesta.")
        XCTAssertEqual(ProposalEditCopy.remaining(revision: 30), "Ya no quedan cambios en esta propuesta.")
    }

    // MARK: The sheet's rules (D6)

    func testACheckThatEndsTheVersionClosesTheSheet() throws {
        let f = try fixture()
        let doors = try XCTUnwrap(try raw()["checkRefusals"] as? [[String: Any]])
        for (row, door) in zip(f.checkRefusals, doors) {
            var state = try landedSheet()
            let ticket = try XCTUnwrap(state.begin([]))
            _ = state.land(ticket, TeamCheckOutcome.from(status: 200, data: try data(door["door"])))
            XCTAssertEqual(state.ended != nil, row.phone == "ended", "\(door["door"] ?? "")")
            if row.phone == "ended" { XCTAssertFalse(state.canEdit) }
        }
        // The same answer on a saved service keeps A-W4's line in the sheet.
        var service = TeamEditState(roleId: "sun-8", month: "2099-01")
        let ticket = try XCTUnwrap(service.begin([]))
        _ = service.land(ticket, TeamCheckOutcome.from(status: 200, data: Data(#"{"refused":true,"code":"stale_revision","detail":"superseded"}"#.utf8)))
        XCTAssertNil(service.ended)
    }

    func testAnUnknownSaveKeepsItsBodyAndCannotBeDiscarded() throws {
        var state = try landedSheet()
        let body = try XCTUnwrap(state.beginSave())
        state.settleProposal(.unknown)
        XCTAssertEqual(state.pending, body)
        XCTAssertEqual(state.saveResult, .unknown)
        state.discardPending()
        XCTAssertEqual(state.pending, body, "only «Generar de nuevo» / «Cambiar fechas» drop it")
        XCTAssertEqual(state.resendSave(), body, "«Guardar de nuevo» sends the SAME body")
        state.settleProposal(.retry)
        XCTAssertEqual(state.pending, body)
        XCTAssertEqual(state.resendSave(), body)
        state.settleProposal(.gone(ProposalEditCopy.superseded))
        XCTAssertNil(state.pending)
        XCTAssertEqual(state.ended, ProposalEditCopy.superseded)
    }

    func testASavedOrRefusedSaveSettles() throws {
        var saved = try landedSheet()
        _ = try XCTUnwrap(saved.beginSave())
        guard case .saved(let answer) = MonthProposalSaveOutcome.from(status: 200, data: try data(try raw()["saveAnswer"])) else { return XCTFail() }
        saved.settleProposal(.saved(answer))
        XCTAssertNil(saved.pending)
        XCTAssertEqual(saved.saveResult, .done(noticesUnconfirmed: false))

        var recheck = try landedSheet()
        _ = try XCTUnwrap(recheck.beginSave())
        recheck.settleProposal(.recheck)
        XCTAssertNil(recheck.pending)
        XCTAssertEqual(recheck.saveResult, .refused(ProposalEditCopy.recheck), "«Revisar de nuevo» checks the same edits again")
        XCTAssertEqual(recheck.edits, [.place(row: "lead", member: "tokA", force: true)])
    }

    // MARK: The plan (D6)

    private func planned() throws -> MonthPlanState {
        var state = MonthPlanState(current: "2098-12")
        let started = try XCTUnwrap(state.beginSolve())
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("month-plan-bodies.json")) as? [String: Any])
        let door = try XCTUnwrap((raw["door"] as? [String: Any])?["solveStored"])
        state.solveLanded(MonthSolveOutcome.from(status: 200, data: try data(door)), ticket: started.ticket)
        return state
    }

    /// The solve's «Domingo 4 de enero» (d4ene01) with another team.
    private func sunday(lead: [String] = ["Anel"], bgv: [String] = ["Beto"], coro: [String] = [], bass: [String] = ["Carla"]) -> PlannedService {
        PlannedService(
            service: "Domingo 4 de enero", date: "2099-01-04", type: "sunday_role", planned: true,
            lead: lead, bgv: bgv, coro: coro, instruments: bass.map { SeatPerson(seat: "Bajo", person: $0) },
            foh: [SeatPerson(seat: "Consola", person: "Dani")], draftId: "d4ene01"
        )
    }

    private let saturday = PlannedService(
        service: "Sábado 10 de enero", date: "2099-01-10", type: "saturday_role", planned: false,
        lead: ["Anel"], bgv: ["Beto"], coro: [], instruments: [SeatPerson(seat: "Bajo", person: "Carla")],
        foh: [SeatPerson(seat: "Consola", person: "Dani")], draftId: "s10ene2"
    )

    private let waiver = MonthWaiver(service: "domingo 4 ene · Lead", members: ["Anel"], rule: "Regla: excluido de Sun.Lead")

    private func edited(_ handle: String, _ sunday: PlannedService, revision: Int = 2, checked: Bool = true, waivers: [MonthWaiver]? = nil) -> ProposalEdited {
        // The save's order is the board's; the phone puts it back in the solve's (A10).
        ProposalEdited(proposal: handle, revision: revision, expiresAt: nil, checked: checked, services: [saturday, sunday], waivers: waivers ?? [waiver])
    }

    func testTheSolveNamesEachServiceForTheEditor() throws {
        let state = try planned()
        XCTAssertEqual(state.plan?.services.map(\.draftId), ["d4ene01", "s10ene2"])
        XCTAssertTrue(state.canEdit(state.services[0]))
        XCTAssertFalse(state.canEdit(state.services[1]), "a service that will not be created is not edited")
        var older = state.services[0]
        older.draftId = nil
        XCTAssertFalse(state.canEdit(older), "an older server's answer offers no «Editar»")
    }

    func testASavedVersionReplacesTheCardsAndTheHandle() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        XCTAssertNil(state.pending)
        XCTAssertTrue(state.proposalEdited(edited("child-1", sunday(lead: ["Eva"])), sentFor: handle))
        XCTAssertEqual(state.currentHandle, "child-1")
        XCTAssertEqual(state.services.map(\.draftId), ["d4ene01", "s10ene2"], "the solve's order (A10)")
        XCTAssertEqual(state.services[0].lead, ["Eva"])
        XCTAssertEqual(state.waivers, [waiver])
        XCTAssertNil(state.pending, "a save never starts a create")
        XCTAssertTrue(state.createConfirmation.contains(ProposalEditCopy.createForced))
        XCTAssertTrue(state.createConfirmation.contains(waiver.line))
        // The solve's panels stay; the cards are the new version's.
        XCTAssertEqual(state.plan?.services[0].lead, ["Anel"])

        // A late answer for the version before is dropped.
        XCTAssertFalse(state.proposalEdited(edited("child-0", sunday(lead: ["Toño"])), sentFor: handle))
        XCTAssertEqual(state.currentHandle, "child-1")
        // A new solve drops the edited version.
        let again = try XCTUnwrap(state.regenerate())
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("month-plan-bodies.json")) as? [String: Any])
        state.solveLanded(MonthSolveOutcome.from(status: 200, data: try data((raw["door"] as? [String: Any])?["solveStored"])), ticket: again.ticket)
        XCTAssertNil(state.edited)
        XCTAssertEqual(state.currentHandle, handle)
    }

    func testOpenSeatsComeFromTheSolvesBaseline() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        XCTAssertEqual(state.unfilled(in: state.services[0]), ["Coro"])

        // Filling the open seat closes it.
        state.proposalEdited(edited("c1", sunday(coro: ["Eva"])), sentFor: handle)
        XCTAssertEqual(state.unfilled(in: state.services[0]), [])
        // Emptying a seat opens it; the solver's own stays.
        state.proposalEdited(edited("c2", sunday(bass: [])), sentFor: "c1")
        XCTAssertEqual(state.unfilled(in: state.services[0]), ["Coro", "Bajo"])
        // A second Bajo, then back: the solve's list again, never a phantom seat.
        state.proposalEdited(edited("c3", sunday(bass: ["Carla", "Fito"])), sentFor: "c2")
        XCTAssertEqual(state.unfilled(in: state.services[0]), ["Coro"])
        state.proposalEdited(edited("c4", sunday()), sentFor: "c3")
        XCTAssertEqual(state.unfilled(in: state.services[0]), ["Coro"], "no net change: the solve's")
        // A swap between rows moves nothing open.
        state.proposalEdited(edited("c5", sunday(lead: ["Beto"], bgv: ["Anel"])), sentFor: "c4")
        XCTAssertEqual(state.unfilled(in: state.services[0]), ["Coro"])
    }

    func testAnUnsettledSaveBlocksCreateAndHidesEdit() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        let body = Data("{\"proposal\":\"x\"}".utf8)
        state.keepUnsettled(handle: handle, service: "d4ene01", body: body)
        XCTAssertFalse(state.canEditProposal)
        XCTAssertFalse(state.canEdit(state.services[0]))
        XCTAssertNil(state.beginCreate(), "never «Crear» over a save that may have landed")

        // «Confirmar cambio» sends the same body; an unknown answer keeps it.
        let sent = try XCTUnwrap(state.beginConfirmEdit())
        XCTAssertEqual(sent.body, body)
        XCTAssertNil(state.beginConfirmEdit(), "one at a time")
        XCTAssertNil(state.regenerate(), "nothing new while it is on its way")
        state.confirmEditLanded(.unknown, for: sent)
        XCTAssertEqual(state.unsettledEdit, sent)

        // It landed: the version replaces the cards and «Crear» is back.
        let again = try XCTUnwrap(state.beginConfirmEdit())
        state.confirmEditLanded(.saved(edited("child-1", sunday(lead: ["Eva"]))), for: again)
        XCTAssertNil(state.unsettledEdit)
        XCTAssertEqual(state.currentHandle, "child-1")
        XCTAssertTrue(state.canEditProposal)
        XCTAssertEqual(state.beginCreate(), "child-1")
        XCTAssertFalse(state.canEditProposal, "no «Editar» once a create started")
    }

    func testAVersionThatEndedOffersOnlyANewSolve() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        state.keepUnsettled(handle: handle, service: "d4ene01", body: Data("{}".utf8))
        let sent = try XCTUnwrap(state.beginConfirmEdit())
        state.confirmEditLanded(.gone(ProposalEditCopy.superseded), for: sent)
        XCTAssertNil(state.unsettledEdit)
        XCTAssertEqual(state.ended, ProposalEditCopy.superseded)
        XCTAssertNil(state.beginCreate())
        XCTAssertFalse(state.canEditProposal)

        // A refused «Confirmar cambio» ends it too: the first attempt may have landed (A11).
        var refused = try planned()
        refused.keepUnsettled(handle: handle, service: "d4ene01", body: Data("{}".utf8))
        let tried = try XCTUnwrap(refused.beginConfirmEdit())
        refused.confirmEditLanded(.refused(ProposalEditCopy.failed), for: tried)
        XCTAssertEqual(refused.ended, ProposalEditCopy.unsettledRefused)
        XCTAssertNil(refused.beginCreate())

        // The sheet's own end (a check refused as superseded) does the same.
        var other = try planned()
        other.editEnded(ProposalEditCopy.startedApplying, handle: handle)
        XCTAssertEqual(other.ended, ProposalEditCopy.startedApplying)
        XCTAssertNil(other.beginCreate())
        // «Cambiar fechas» is a way out.
        other.backToForm()
        XCTAssertNil(other.ended)
    }

    func testANewSolveIsTheWayOutOfAnUnsettledSave() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        state.keepUnsettled(handle: handle, service: "d4ene01", body: Data("{}".utf8))
        let again = try XCTUnwrap(state.regenerate())
        XCTAssertNotNil(state.unsettledEdit, "A7: kept until a new plan lands")
        state.solveLanded(.failed, ticket: again.ticket)
        XCTAssertNil(state.plan, "A8: a failed solve with no create leaves no plan")
        XCTAssertNil(state.unsettledEdit)
    }

    func testTheWaiversGoOnEveryApplyCall() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        state.proposalEdited(edited("child-1", sunday()), sentFor: handle)
        XCTAssertEqual(state.beginCreate(), "child-1")
        XCTAssertEqual(state.create?.waivers, [waiver])
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("month-plan-bodies.json")) as? [String: Any])
        let progress = MonthApplyOutcome.from(status: 200, data: try data((raw["door"] as? [String: Any])?["applyInProgress"]))
        XCTAssertEqual(state.createLanded(progress), "child-1", "the automatic continue")
        XCTAssertEqual(state.create?.waivers, [waiver])
        _ = state.createLanded(progress)
        _ = state.createLanded(progress)
        XCTAssertEqual(state.continueCreate(), "child-1", "«Continuar»")
        XCTAssertEqual(state.create?.waivers, [waiver])

        // The body carries them; a version with none sends A-M1's body (A5).
        let with = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(MonthApplyBody(proposal: "child-1", waivers: [waiver]))) as? [String: Any]
        XCTAssertEqual((with?["waivers"] as? [[String: Any]])?.first?["rule"] as? String, waiver.rule)
        let without = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(MonthApplyBody(proposal: "p", waivers: []))) as? [String: Any]
        XCTAssertEqual(without?.keys.sorted(), ["proposal"])
        var plain = try planned()
        _ = plain.beginCreate()
        XCTAssertEqual(plain.create?.waivers, [])
    }

    func testExpectedWaiversAreConfirmedThenResent() throws {
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: try contractFixture("month-plan-bodies.json")) as? [String: Any])
        let doors = try XCTUnwrap(raw["door"] as? [String: Any])
        let refusal = MonthApplyOutcome.from(status: 200, data: try data(doors["applyWaivers"]))
        guard case .refused(let r) = refusal else { return XCTFail("a refusal") }
        let renamed = try XCTUnwrap(r.expectedWaivers)
        XCTAssertEqual(renamed, [waiver])

        // On the first call.
        var state = try planned()
        let handle = try XCTUnwrap(state.currentHandle)
        state.proposalEdited(edited("child-1", sunday(), waivers: [MonthWaiver(service: "domingo 4 ene · Lead", members: ["Anita"], rule: waiver.rule)]), sentFor: handle)
        _ = try XCTUnwrap(state.beginCreate())
        XCTAssertNil(state.createLanded(refusal))
        XCTAssertEqual(state.create?.end, .waiversChanged(renamed))
        XCTAssertEqual(state.pending, "child-1", "the create is kept, never `.regenerate`")
        XCTAssertEqual(state.acceptWaivers(), "child-1")
        XCTAssertEqual(state.create?.waivers, renamed)
        XCTAssertNil(state.acceptWaivers(), "once")

        // Mid-create: the rows so far stay.
        let progress = MonthApplyOutcome.from(status: 200, data: try data(doors["applyInProgress"]))
        XCTAssertEqual(state.createLanded(progress), "child-1")
        XCTAssertNil(state.createLanded(refusal))
        XCTAssertEqual(state.create?.end, .waiversChanged(renamed))
        XCTAssertFalse(state.create?.rows.isEmpty ?? true)
        XCTAssertEqual(state.acceptWaivers(), "child-1")

        // An apply refused as superseded: the version changed elsewhere.
        var other = try planned()
        _ = try XCTUnwrap(other.beginCreate())
        _ = other.createLanded(.refused(MonthRefusal(code: "stale_revision", detail: "superseded", retry: nil, reasons: nil, next: "solve_month")))
        XCTAssertEqual(other.create?.end, .regenerate(MonthPlanCopy.superseded))
    }
}
