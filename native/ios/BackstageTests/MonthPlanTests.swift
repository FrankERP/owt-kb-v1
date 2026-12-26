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

/// A-M1 («Generar mes»): the weekend rule against the planner's, the form, the wire, and every row
/// of the spec's two D5 tables.
final class MonthPlanTests: XCTestCase {
    private struct Contract: Decodable {
        struct Weekends: Decodable { let sundays: [String]; let saturdays: [String] }
        let weekends: [String: Weekends]
    }

    private func door(_ key: String) throws -> Data {
        let raw = try JSONSerialization.jsonObject(with: try contractFixture("month-plan-bodies.json")) as? [String: Any]
        let doors = try XCTUnwrap(raw?["door"] as? [String: Any])
        return try JSONSerialization.data(withJSONObject: try XCTUnwrap(doors[key]))
    }

    private func solved(_ key: String) throws -> MonthSolveOutcome { MonthSolveOutcome.from(status: 200, data: try door(key)) }
    private func applied(_ key: String) throws -> MonthApplyOutcome { MonthApplyOutcome.from(status: 200, data: try door(key)) }

    // MARK: The card's rows

    func testPlannedRolesPutEachSeatOnItsOwnRow() {
        let service = PlannedService(
            service: "Domingo 10 de enero", date: "2027-01-10", type: "sunday_role", planned: true,
            lead: ["Anel"], bgv: ["Sara", "Luli"], coro: [],
            instruments: [SeatPerson(seat: "Keys", person: "Mau"), SeatPerson(seat: "EG", person: "Luis"), SeatPerson(seat: "EG", person: "Beto")],
            foh: [SeatPerson(seat: "Console", person: "Dani")]
        )
        let sections = PlannedRoles.sections(service, unfilled: ["Coro", "Bass", "Video"], fohLabels: ["Video"])
        XCTAssertEqual(sections.map(\.id), ["voces", "banda", "cabina"])
        XCTAssertEqual(sections[0].rows, [
            .init(label: "Lead", people: ["Anel"], open: 0),
            .init(label: "BGV", people: ["Sara", "Luli"], open: 0),
            .init(label: "Coro", people: [], open: 1),
        ])
        XCTAssertEqual(sections[1].rows, [
            .init(label: "Keys", people: ["Mau"], open: 0),
            .init(label: "EG", people: ["Luis", "Beto"], open: 0),
            .init(label: "Bass", people: [], open: 1),
        ])
        XCTAssertEqual(sections[2].rows, [
            .init(label: "Console", people: ["Dani"], open: 0),
            .init(label: "Video", people: [], open: 1),
        ])
    }

    func testPlannedRolesCountRepeatedEmptySeatsBesidePeople() {
        let service = PlannedService(service: "Sábado", date: "2027-01-09", type: "saturday_role", planned: true,
                                     lead: [], bgv: ["Sara"], coro: [], instruments: [], foh: [])
        let sections = PlannedRoles.sections(service, unfilled: ["BGV", "BGV", "Lead"])
        XCTAssertEqual(sections[0].rows, [
            .init(label: "Lead", people: [], open: 1),
            .init(label: "BGV", people: ["Sara"], open: 2),
        ])
    }

    func testPlannedRolesLeaveOutEmptySections() {
        let service = PlannedService(service: "Noche", date: "2027-01-06", type: "special_role", planned: true,
                                     lead: ["Frank"], bgv: [], coro: [], instruments: [], foh: [])
        let sections = PlannedRoles.sections(service, unfilled: ["bgv"])
        XCTAssertEqual(sections.map(\.id), ["voces"])
        XCTAssertEqual(sections[0].rows.map(\.label), ["Lead", "BGV"])
        XCTAssertEqual(sections[0].rows[1].open, 1)
    }

    // MARK: The calendar and the form

    func testWeekendsAreThePlannersOwn() throws {
        let contract = try JSONDecoder().decode(Contract.self, from: try contractFixture("month-plan-bodies.json"))
        XCTAssertEqual(contract.weekends.count, 24)
        for (month, dates) in contract.weekends {
            let mine = MonthCalendar.weekends(month)
            XCTAssertEqual(mine.sundays, dates.sundays, month)
            XCTAssertEqual(mine.saturdays, dates.saturdays, month)
        }
        XCTAssertEqual(MonthCalendar.add("2026-12", 1), "2027-01")
        XCTAssertEqual(MonthCalendar.label("2027-01", current: "2026-12"), "Enero 2027")
        XCTAssertEqual(MonthCalendar.label("2026-12", current: "2026-12"), "Diciembre")
    }

    func testTheFormStartsWithEveryWeekendAndResetsOnAChange() {
        var form = MonthPlanForm(current: "2026-12")
        XCTAssertEqual(form.choices, ["2026-12", "2027-01", "2027-02", "2027-03"])
        XCTAssertEqual(form.horizon, ["2027-01"])
        XCTAssertEqual(form.serviceCount, 10)
        form.toggle("2027-01-03")
        form.add(MonthPlanSpecial(date: "2027-01-06", name: "  Reyes  "))
        XCTAssertEqual(form.serviceCount, 10)
        XCTAssertEqual(form.specials.first?.name, "Reyes")
        form.toggle("2027-01-05") // a Tuesday: not a weekend date, ignored
        XCTAssertTrue(form.isIncluded("2027-01-05"))

        form.choose(length: 2)
        XCTAssertEqual(form.horizon, ["2027-01", "2027-02"])
        XCTAssertTrue(form.excluded.isEmpty)
        XCTAssertTrue(form.specials.isEmpty)
        form.toggle("2027-02-27")
        form.choose(first: "2027-03")
        XCTAssertTrue(form.excluded.isEmpty)
        form.choose(first: "2027-09") // not offered
        XCTAssertEqual(form.first, "2027-03")
    }

    func testSpecialsAreBounded() {
        var form = MonthPlanForm(current: "2026-12")
        form.add(MonthPlanSpecial(date: "2027-02-01", name: "Fuera"))
        form.add(MonthPlanSpecial(date: "2027-01-07", name: "   "))
        form.add(MonthPlanSpecial(date: "2027-01-07", name: String(repeating: "x", count: 81)))
        XCTAssertTrue(form.specials.isEmpty)
        for day in 1...12 { form.add(MonthPlanSpecial(date: String(format: "2027-01-%02d", day), name: "E\(day)")) }
        XCTAssertEqual(form.specials.count, MonthPlanForm.maxSpecials)
        XCTAssertFalse(form.canAddSpecial)
    }

    func testTheBodySendsOnlyWhatChanged() throws {
        var form = MonthPlanForm(current: "2026-12")
        var json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(form.request)) as? [String: Any]
        XCTAssertEqual(json?.keys.sorted(), ["month"])
        form.choose(length: 2)
        form.toggle("2027-01-03")
        form.toggle("2027-02-27")
        form.add(MonthPlanSpecial(date: "2027-01-07", name: "Bautizos", countsForFairness: true))
        form.add(MonthPlanSpecial(date: "2027-01-08", name: "Ayuno"))
        json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(form.request)) as? [String: Any]
        XCTAssertEqual(json?["months"] as? Int, 2)
        XCTAssertEqual(json?["excludeSundays"] as? [String], ["2027-01-03"])
        XCTAssertEqual(json?["excludeSaturdays"] as? [String], ["2027-02-27"])
        let specials = try XCTUnwrap(json?["specials"] as? [[String: Any]])
        XCTAssertEqual(specials.count, 2)
        XCTAssertEqual(specials[0]["countsForFairness"] as? Bool, true)
        XCTAssertNil(specials[1]["countsForFairness"])
    }

    // MARK: The wire

    func testTheDoorsAnswersDecode() throws {
        guard case .plan(let plan) = try solved("solveStored") else { return XCTFail("a stored plan") }
        XCTAssertEqual(plan.handle, "0123456789abcdefghjkmnpqrs")
        XCTAssertEqual(plan.creatable.count, 1)
        XCTAssertEqual(plan.services[0].instruments, [SeatPerson(seat: "Bajo", person: "Carla")])
        XCTAssertEqual(plan.unfilled(in: plan.services[0]), ["Coro"])
        guard case .refused(let r) = try solved("solveRefused") else { return XCTFail("a refusal") }
        XCTAssertEqual(r.code, "solve_refused")
        guard case .answer(let a) = try applied("applyNothingPending") else { return XCTFail("an answer") }
        XCTAssertNil(a.recordsSaved)
        XCTAssertNil(a.retry)
        guard case .answer(let partial) = try applied("applyPartial") else { return XCTFail("an answer") }
        XCTAssertEqual(partial.services.compactMap(\.clash), ["Beto no puede tener BGV y Bajo a la vez."])
        XCTAssertEqual(partial.services[1].code, "stale_revision")
        guard case .refused = try applied("applyRefused") else { return XCTFail("a refusal") }
    }

    func testStatusesOutsideTheAnswerSettle() {
        XCTAssertEqual(MonthSolveOutcome.from(status: 200, data: Data("{".utf8)), .failed)
        XCTAssertEqual(MonthSolveOutcome.from(status: 503, data: Data()), .failed)
        XCTAssertEqual(MonthSolveOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(MonthSolveOutcome.from(status: 400, data: Data()), .invalid)
        XCTAssertEqual(MonthApplyOutcome.from(status: 200, data: Data("{\"ok\":true}".utf8)), .unknown)
        XCTAssertEqual(MonthApplyOutcome.from(status: 504, data: Data()), .unknown)
        XCTAssertEqual(MonthApplyOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(MonthApplyOutcome.from(status: 404, data: Data()), .invalid)
    }

    // MARK: The solve (D5's first table)

    private func planned() throws -> MonthPlanState {
        var state = MonthPlanState(current: "2026-12")
        let started = try XCTUnwrap(state.beginSolve())
        state.solveLanded(try solved("solveStored"), ticket: started.ticket)
        return state
    }

    func testOnlyTheNewestSolveLands() throws {
        var state = MonthPlanState(current: "2026-12")
        let first = try XCTUnwrap(state.beginSolve())
        XCTAssertNil(state.beginSolve(), "one solve at a time")
        state.solveLanded(.failed, ticket: first.ticket + 1)
        XCTAssertTrue(state.solving)
        state.solveLanded(try solved("solveStored"), ticket: first.ticket)
        XCTAssertFalse(state.solving)
        XCTAssertNotNil(state.plan)
    }

    func testTheWaitCountsFromTheSolvesOwnStart() throws {
        var state = MonthPlanState(current: "2026-12")
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let first = try XCTUnwrap(state.beginSolve(now: start))
        XCTAssertEqual(state.solveStarted, start)
        func words(_ after: TimeInterval) -> String {
            MonthPlanCopy.solving(MonthPlanCopy.elapsed(since: state.solveStarted, now: start.addingTimeInterval(after)))
        }
        XCTAssertEqual(words(-0.4), "Generando… 0 s", "a tick drawn just before the start")
        XCTAssertEqual(words(12.9), "Generando… 12 s")
        XCTAssertEqual(words(65), "Generando… 1 min 5 s")
        XCTAssertNotEqual(MonthPlanCopy.solvingHint(59), MonthPlanCopy.solvingHint(60))
        state.solveLanded(.failed, ticket: first.ticket)
        XCTAssertNil(state.solveStarted)
    }

    func testTheSeatsFillInOrderAndInUnderSixTenths() {
        for rows in [1, 2, 9, 40] {
            let delays = (0..<rows).map { SeatFill.delay(row: $0, of: rows) }
            XCTAssertEqual(delays, delays.sorted())
            XCTAssertEqual(delays.first, 0)
            XCTAssertLessThanOrEqual((delays.last ?? 0) + SeatFill.fade, 0.6)
        }
        XCTAssertEqual(SeatFill.delay(row: 0, of: 0), 0)
    }

    func testEverySolveAnswerHasItsScreen() {
        func settle(_ outcome: MonthSolveOutcome) -> MonthPlanState.SolveProblem? {
            var state = MonthPlanState(current: "2026-12")
            guard let started = state.beginSolve() else { return nil }
            state.solveLanded(outcome, ticket: started.ticket)
            return state.problem
        }
        func refusal(_ code: String, _ detail: String? = nil, retry: Bool? = nil, reasons: [String]? = nil) -> MonthSolveOutcome {
            .refused(MonthRefusal(code: code, detail: detail, retry: retry, reasons: reasons, next: nil))
        }
        XCTAssertEqual(settle(refusal("solve_refused", retry: false, reasons: ["Una regla nombra a nadie."])),
                       .init(line: MonthPlanCopy.solveRefused, reasons: ["Una regla nombra a nadie."], retry: true))
        XCTAssertEqual(settle(refusal("solve_failed", retry: false, reasons: ["No encontró un plan dentro de su límite."])),
                       .init(line: MonthPlanCopy.solveFailed, reasons: ["No encontró un plan dentro de su límite."], retry: false))
        XCTAssertEqual(settle(refusal("solve_failed", retry: true))?.retry, true)
        XCTAssertEqual(settle(refusal("integrity_conflict", "sources", retry: true)), .init(line: MonthPlanCopy.solveRetryable, retry: true))
        XCTAssertEqual(settle(refusal("time_budget", retry: true)), .init(line: MonthPlanCopy.solveRetryable, retry: true))
        XCTAssertEqual(settle(refusal("invalid_request", "no_columns"))?.line, MonthPlanCopy.noColumns)
        XCTAssertEqual(settle(refusal("invalid_request", "month"))?.line, MonthPlanCopy.solveInvalid)
        XCTAssertEqual(settle(refusal("integrity_conflict", "engine_not_v3"))?.line, MonthPlanCopy.engine)
        XCTAssertEqual(settle(.failed), .init(line: MonthPlanCopy.solveNetwork, retry: true))
        XCTAssertEqual(settle(.forbidden)?.line, MonthPlanCopy.forbidden)
        XCTAssertEqual(settle(.invalid)?.line, MonthPlanCopy.solveInvalid)
    }

    func testThePlansOutcomes() throws {
        XCTAssertNotNil(try planned().plan?.handle)
        var state = MonthPlanState(current: "2026-12")
        let started = try XCTUnwrap(state.beginSolve())
        guard case .plan(let stored) = try solved("solveStored") else { return XCTFail() }
        let failed = MonthPlanAnswer(outcome: "store_failed", proposal: nil, expiresAt: nil, months: stored.months, runLine: "", stages: [], notices: [],
                                     services: stored.services, unfilled: [], refusedSpecials: [], leftOut: [], unavailability: [], fairness: [])
        state.solveLanded(.plan(failed), ticket: started.ticket)
        XCTAssertNil(state.plan?.handle)
        XCTAssertNil(state.beginCreate(), "nothing to create without a stored proposal")
    }

    // MARK: The create (D5's second table)

    func testACompleteCreateEndsAndClearsPending() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.beginCreate())
        XCTAssertEqual(state.pending, handle)
        XCTAssertFalse(state.canEdit)
        XCTAssertNil(state.createLanded(try applied("applyComplete")))
        XCTAssertEqual(state.create?.end, .done)
        XCTAssertNil(state.pending)
        XCTAssertEqual(state.create?.createdCount, 2)
    }

    func testTheAutomaticContinueStopsAfterThreeCalls() throws {
        var state = try planned()
        let handle = try XCTUnwrap(state.beginCreate())
        let progress = try applied("applyInProgress")
        XCTAssertEqual(state.createLanded(progress), handle)
        XCTAssertEqual(state.createLanded(progress), handle)
        XCTAssertNil(state.createLanded(progress), "the third call in a row asks the admin")
        XCTAssertEqual(state.create?.end, .again(MonthPlanCopy.continueNeeded))
        XCTAssertEqual(state.pending, handle)
        XCTAssertEqual(state.continueCreate(), handle)
        XCTAssertEqual(state.createLanded(progress), handle, "a tap starts a new run of three")
        XCTAssertNil(state.createLanded(try applied("applyComplete")))
        XCTAssertEqual(state.create?.end, .done)
    }

    func testEveryCreateAnswerHasItsScreen() throws {
        func settle(_ outcome: MonthApplyOutcome) throws -> MonthPlanState {
            var state = try planned()
            _ = try XCTUnwrap(state.beginCreate())
            _ = state.createLanded(outcome)
            return state
        }
        func refusal(_ code: String, _ detail: String? = nil, retry: Bool? = nil, next: String? = nil) -> MonthApplyOutcome {
            .refused(MonthRefusal(code: code, detail: detail, retry: retry, reasons: nil, next: next))
        }
        let again: [(MonthApplyOutcome, String)] = [
            (refusal("record_unknown", retry: true, next: "apply_schedule"), MonthPlanCopy.retrySafe),
            (refusal("read_failed", retry: true), MonthPlanCopy.retrySafe),
            (refusal("integrity_conflict", "sources", retry: true), MonthPlanCopy.retrySafe),
            (refusal("outcome_unknown"), MonthPlanCopy.unknown),
            (.unknown, MonthPlanCopy.unknown),
        ]
        for (outcome, line) in again {
            let state = try settle(outcome)
            XCTAssertEqual(state.create?.end, .again(line), "\(outcome)")
            XCTAssertNotNil(state.pending, "\(outcome) keeps the proposal")
        }
        let regenerate: [(MonthApplyOutcome, String)] = [
            (try applied("applyPartial"), MonthPlanCopy.partial),
            (try applied("applyNothingPending"), MonthPlanCopy.partial),
            (refusal("stale_revision", "rules_changed", next: "solve_month"), MonthPlanCopy.rulesChanged),
            (refusal("integrity_conflict", "target_lost", next: "solve_month"), MonthPlanCopy.targetLost),
            (refusal("integrity_conflict", "past", next: "solve_month"), MonthPlanCopy.horizonGone),
            (refusal("integrity_conflict", "ceiling", next: "solve_month"), MonthPlanCopy.horizonGone),
            (refusal("integrity_conflict", "outside_horizon", next: "solve_month"), MonthPlanCopy.horizonGone),
            (refusal("invalid_request", "seat_clash"), MonthPlanCopy.seatClash),
            (refusal("record_refused", "month_has_services", next: "solve_month"), MonthPlanCopy.monthHasServices),
            (refusal("record_refused", "tipo_mismatch", next: "solve_month"), MonthPlanCopy.teamChanged),
            (refusal("record_refused", "invalid", next: "solve_month"), MonthPlanCopy.recordRefused),
            (refusal("not_found", "proposal"), MonthPlanCopy.expired),
            (refusal("invalid_request", "waivers"), MonthPlanCopy.createFailed),
            (refusal("stale_revision", "superseded"), MonthPlanCopy.superseded),
            (refusal("server_error"), MonthPlanCopy.createFailed),
            (refusal("forbidden", "no_principal"), MonthPlanCopy.createFailed),
            (refusal("integrity_conflict", "engine_not_v3"), MonthPlanCopy.createFailed),
            (.invalid, MonthPlanCopy.createFailed),
            (.forbidden, MonthPlanCopy.forbidden),
        ]
        for (outcome, line) in regenerate {
            let state = try settle(outcome)
            XCTAssertEqual(state.create?.end, .regenerate(line), "\(outcome)")
            XCTAssertNil(state.pending, "\(outcome) clears the proposal")
        }
    }

    func testRegenerateStartsANewSolveFromTheSameForm() throws {
        var state = try planned()
        state.form.toggle("2027-01-03")
        _ = try XCTUnwrap(state.beginCreate())
        XCTAssertNil(state.regenerate(), "not while a call is on its way")
        _ = state.createLanded(.unknown)
        let handle = try XCTUnwrap(state.pending)
        let again = try XCTUnwrap(state.regenerate(), "the way out of a create that keeps failing")
        XCTAssertEqual(again.request.excludeSundays, ["2027-01-03"])
        XCTAssertTrue(state.solving)
        XCTAssertEqual(state.pending, handle, "the create stays until a new plan lands")
        XCTAssertNil(state.continueCreate(), "no «Continuar» while the new solve is on its way")

        // A failed new solve keeps the earlier create, its rows and «Continuar».
        state.solveLanded(.failed, ticket: again.ticket)
        XCTAssertNotNil(state.plan)
        XCTAssertEqual(state.pending, handle)
        XCTAssertEqual(state.problem?.line, MonthPlanCopy.solveNetwork)
        XCTAssertNotNil(state.continueCreate())
        _ = state.createLanded(.unknown)

        // A new plan replaces it.
        let third = try XCTUnwrap(state.regenerate())
        state.solveLanded(try solved("solveStored"), ticket: third.ticket)
        XCTAssertNil(state.create)
        XCTAssertNil(state.pending)
        XCTAssertNil(state.problem)
    }

    func testAFailedFirstSolveShowsTheForm() throws {
        var state = MonthPlanState(current: "2026-12")
        let started = try XCTUnwrap(state.beginSolve())
        state.solveLanded(.refused(MonthRefusal(code: "solve_failed", detail: nil, retry: true, reasons: nil, next: nil)), ticket: started.ticket)
        XCTAssertNil(state.plan)
        XCTAssertNotNil(state.problem)
    }

    func testEveryCodeOfTheFixtureHasItsWords() throws {
        guard case .answer(let partial) = try applied("applyPartial") else { return XCTFail() }
        for row in partial.services { XCTAssertFalse(MonthPlanCopy.status(row.status).isEmpty) }
        XCTAssertEqual(MonthPlanCopy.status("nuevo"), "Sin confirmar")
        guard case .refused(let r) = try applied("applyRefused") else { return XCTFail() }
        XCTAssertEqual(MonthPlanCopy.apply(r), MonthPlanCopy.rulesChanged)
    }
}
