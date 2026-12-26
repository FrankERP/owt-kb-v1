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

/// A-M5 («Disponibilidad»): every body the phone sends against the golden the server suite rebuilds
/// (`native/contract/availability-bodies.json`), every answer it decodes, and the controller's rules
/// over fake calls (spec D8, D9; amendments A3, A9).
final class AvailabilityTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        let data = try contractFixture("availability-bodies.json")
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: Helpers

    private func object(_ key: String, in parent: [String: Any]? = nil) throws -> [String: Any] {
        try XCTUnwrap((parent ?? contract)[key] as? [String: Any], key)
    }

    private func data(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }

    private func assertSameJSON(_ body: Data, _ expected: Any, file: StaticString = #filePath, line: UInt = #line) throws {
        let got = try JSONSerialization.jsonObject(with: body) as? NSObject
        let want = try JSONSerialization.jsonObject(with: try data(expected)) as? NSObject
        XCTAssertEqual(got, want, file: file, line: line)
    }

    private func answer(_ key: String = "readAnswer", _ patch: (inout [String: Any]) -> Void = { _ in }) throws -> AvailabilityAnswer {
        var raw = try object(key)
        patch(&raw)
        guard case .loaded(let answer) = AvailabilityReadOutcome.from(status: 200, data: try data(raw)) else {
            XCTFail("the read does not decode")
            throw XCTSkip("no answer")
        }
        return answer
    }

    private func reply(_ name: String) throws -> (status: Int, data: Data) {
        let entry = try object(name, in: try object("answers"))
        return (try XCTUnwrap(entry["status"] as? Int), try data(try XCTUnwrap(entry["body"])))
    }

    private func bodies() throws -> [String: Any] { try object("bodies") }

    // MARK: The wire

    func testTheReadDecodes() throws {
        let a = try answer()
        XCTAssertNil(a.blocked)
        XCTAssertEqual(a.open.count, 2)
        XCTAssertEqual(a.kept.count, 1)
        XCTAssertFalse(a.open[0].options.isEmpty)
        XCTAssertNotNil(a.open[1].none)
        XCTAssertEqual(a.open[1].fallbacks?.count, 1)
        XCTAssertFalse(a.overview.services.isEmpty)
        // Every token the answer names has a name in `people`.
        for conflict in a.open {
            XCTAssertNotNil(a.person(conflict.key.person), conflict.key.person)
        }
    }

    func testTheBlockedReadDecodes() throws {
        let a = try answer("blockedAnswer")
        XCTAssertEqual(a.blocked, "incoherent")
        XCTAssertNotNil(a.blockedMessage)
    }

    func testTheApplyBodyIsTheGoldens() throws {
        let a = try answer()
        let body = AvailabilityApplyBody.of(a.open[0], option: a.open[0].options[0])
        try assertSameJSON(AvailabilityBody.encode(body), try object("apply", in: try bodies()))
    }

    func testTheFallbackBodyCarriesTheReadsSeal() throws {
        let a = try answer()
        let conflict = a.open[1]
        let fallback = try XCTUnwrap(conflict.fallbacks?.first)
        let body = AvailabilityApplyBody.of(conflict, fallback: fallback)
        XCTAssertEqual(body.waive, fallback.waive)
        try assertSameJSON(AvailabilityBody.encode(body), try object("applyFallback", in: try bodies()))
    }

    func testTheKeepBodiesAreTheGoldens() throws {
        let a = try answer()
        try assertSameJSON(AvailabilityBody.encode(AvailabilityKeepBody.keep(a.open[0])), try object("keep", in: try bodies()))
        // No record yet: no `rev` at all, never `null`.
        try assertSameJSON(AvailabilityBody.encode(AvailabilityKeepBody.keep(a.open[1])), try object("keepNoRecord", in: try bodies()))
        try assertSameJSON(AvailabilityBody.encode(AvailabilityKeepBody.undo(a.kept[0])), try object("undo", in: try bodies()))
    }

    func testAReplacementAlwaysWritesTo() throws {
        let cleared = AvailabilityReplacement(rowId: "coro", to: nil)
        let json = try XCTUnwrap(String(data: AvailabilityBody.encode(cleared), encoding: .utf8))
        XCTAssertTrue(json.contains("\"to\":null"), json)
    }

    func testEveryAnswerMapsToItsOutcome() throws {
        func write(_ name: String) throws -> AvailabilityWriteOutcome {
            let r = try reply(name)
            return AvailabilityWriteOutcome.from(status: r.status, data: r.data)
        }
        XCTAssertEqual(try write("applied"), .done)
        XCTAssertEqual(try write("kept"), .done)
        XCTAssertEqual(try write("changed"), .changed("El servicio cambió; vuelve a revisar."))
        guard case .refused(let unjudgeable) = try write("unjudgeable") else { return XCTFail("unjudgeable") }
        XCTAssertTrue(unjudgeable.hasPrefix("No se pudo revisar"))
        XCTAssertEqual(try write("clash"), .refused("Caro ya está en Bass ese día."))
        XCTAssertEqual(try write("refused"), .refused("No se pudo guardar. Intenta de nuevo."))
        XCTAssertEqual(try write("unavailable"), .notSaved)
        XCTAssertEqual(try write("unknown"), .unknown)
        // Not the door's body, or a gateway: only a reread can tell.
        XCTAssertEqual(AvailabilityWriteOutcome.from(status: 200, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(AvailabilityWriteOutcome.from(status: 413, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(AvailabilityWriteOutcome.from(status: 504, data: Data()), .unknown)
        XCTAssertEqual(AvailabilityWriteOutcome.from(status: 403, data: Data()), .forbidden)

        func sweep(_ name: String) throws -> AvailabilitySweepOutcome {
            let r = try reply(name)
            return AvailabilitySweepOutcome.from(status: r.status, data: r.data)
        }
        guard case .done = try sweep("sweepDry") else { return XCTFail("dry") }
        XCTAssertEqual(try sweep("sweepDone"), .done("Revisado."))
        guard case .failed(let blocked) = try sweep("sweepBlocked") else { return XCTFail("blocked") }
        XCTAssertTrue(blocked.hasPrefix("No se pudo revisar"))

        let unavailable = try reply("unavailable")
        XCTAssertEqual(
            AvailabilityReadOutcome.from(status: unavailable.status, data: unavailable.data),
            .unavailable("No se pudieron leer los servicios o las reglas.")
        )
        XCTAssertEqual(AvailabilityReadOutcome.from(status: 403, data: Data()), .forbidden)
    }

    func testTheGridStateOfAPerson() throws {
        let a = try answer()
        for service in a.overview.services {
            for marked in service.marked {
                XCTAssertEqual(a.state(marked.person, on: service), marked.assigned ? .conflict : .away)
            }
            for assigned in service.assigned where !service.marked.contains(where: { $0.person == assigned.person }) {
                XCTAssertEqual(a.state(assigned.person, on: service), .assigned)
            }
        }
        XCTAssertEqual(AvailabilityCopy.applied("Sábado 12 dic"), "Aplicado en el sábado 12 dic.")
    }

    /// Nothing read is never «sin conflictos»: the reason, and that nobody can tell.
    func testAFailedReadSaysThatConflictsAreUnknown() {
        XCTAssertEqual(AvailabilityCopy.failed(nil), AvailabilityCopy.loadFailed)
        XCTAssertEqual(AvailabilityCopy.failed(""), AvailabilityCopy.loadFailed)
        XCTAssertEqual(
            AvailabilityCopy.failed("No se pudieron leer los servicios o las reglas."),
            "No se pudieron leer los servicios o las reglas. No podemos confirmar si hay conflictos."
        )
        XCTAssertEqual(AvailabilityCopy.failed(AvailabilityCopy.loadFailed), AvailabilityCopy.loadFailed)
        XCTAssertEqual(AvailabilityCopy.failed(AvailabilityCopy.forbidden), AvailabilityCopy.forbidden)
    }

    // MARK: The controller

    @MainActor
    private final class Fake {
        var reads: [AvailabilityReadOutcome] = []
        var applies: [AvailabilityWriteOutcome] = []
        var keeps: [AvailabilityWriteOutcome] = []
        var sweeps: [AvailabilitySweepOutcome] = []
        var applied: [AvailabilityApplyBody] = []
        var kept: [AvailabilityKeepBody] = []
        var readCount = 0
        /// Runs during the next write, before it answers (what the screen could do meanwhile).
        var during: (@MainActor () async -> Void)?

        var calls: AvailabilityCalls {
            AvailabilityCalls(
                read: { [self] in
                    readCount += 1
                    return reads.isEmpty ? .failed : reads.removeFirst()
                },
                apply: { [self] body in
                    applied.append(body)
                    if let d = during { during = nil; await d() }
                    return applies.isEmpty ? .unknown : applies.removeFirst()
                },
                keep: { [self] body in
                    kept.append(body)
                    if let d = during { during = nil; await d() }
                    return keeps.isEmpty ? .unknown : keeps.removeFirst()
                },
                sweep: { [self] in
                    sweeps.isEmpty ? .failed("x") : sweeps.removeFirst()
                }
            )
        }
    }

    @MainActor
    private func loaded(_ fake: Fake) async throws -> (AvailabilityController, AvailabilityAnswer) {
        let a = try answer()
        fake.reads = [.loaded(a)]
        let controller = AvailabilityController(calls: fake.calls)
        await controller.load()
        XCTAssertEqual(controller.phase, .ready)
        XCTAssertTrue(controller.canWrite)
        return (controller, a)
    }

    @MainActor
    func testAFailedFirstReadShowsNoData() async throws {
        let fake = Fake()
        fake.reads = [.unavailable("No se pudieron leer los servicios o las reglas.")]
        let controller = AvailabilityController(calls: fake.calls)
        await controller.load()
        XCTAssertEqual(controller.phase, .failed("No se pudieron leer los servicios o las reglas."))
        XCTAssertFalse(controller.canWrite)
    }

    @MainActor
    func testAFailedRefreshKeepsTheContentAndStopsWrites() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.reads = [.failed]
        await controller.load()
        XCTAssertEqual(controller.phase, .ready)
        XCTAssertTrue(controller.stale)
        XCTAssertNotNil(controller.answer)
        XCTAssertFalse(controller.canWrite)
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        XCTAssertTrue(fake.applied.isEmpty)
    }

    @MainActor
    func testABlockedReadHidesEveryWrite() async throws {
        let fake = Fake()
        fake.reads = [.loaded(try answer("blockedAnswer"))]
        let controller = AvailabilityController(calls: fake.calls)
        await controller.load()
        XCTAssertEqual(controller.phase, .ready)
        XCTAssertFalse(controller.canWrite)
        XCTAssertTrue(controller.canSweep)
        XCTAssertFalse(controller.bareConflicts.isEmpty)
    }

    @MainActor
    func testAWriteSendsTheCapturedOptionAndRereads() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        let body = AvailabilityApplyBody.of(a.open[0], option: a.open[0].options[1])
        fake.applies = [.done]
        fake.reads = [.loaded(try answer { $0["open"] = [] })]
        await controller.apply(body, service: a.open[0].service)
        XCTAssertEqual(fake.applied, [body])
        XCTAssertEqual(fake.readCount, 2)
        XCTAssertEqual(controller.toast, .good(AvailabilityCopy.applied(a.open[0].service)))
        XCTAssertTrue(controller.answer?.open.isEmpty ?? false)
        XCTAssertEqual(controller.successes, 1)
    }

    @MainActor
    func testOneWriteAtATime() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.applies = [.done]
        fake.reads = [.loaded(a)]
        fake.during = {
            XCTAssertFalse(controller.canWrite)
            // A second tap meanwhile sends nothing.
            await controller.keep(a.open[1])
        }
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        XCTAssertEqual(fake.applied.count, 1)
        XCTAssertTrue(fake.kept.isEmpty)
        XCTAssertNil(controller.busy)
    }

    @MainActor
    func testARefusalShowsOnTheCardAndRereads() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.keeps = [.changed("El servicio cambió; vuelve a revisar.")]
        fake.reads = [.loaded(a)]
        await controller.keep(a.open[0])
        XCTAssertEqual(controller.strips[a.open[0].id], .refused("El servicio cambió; vuelve a revisar."))
        XCTAssertEqual(fake.readCount, 2)
        XCTAssertEqual(controller.refusals, 1)
    }

    @MainActor
    func testARefusalWhoseCardIsGoneMovesToTheTop() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.applies = [.refused("Caro ya está en Bass ese día.")]
        fake.reads = [.loaded(try answer { $0["open"] = [] })]
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        XCTAssertNil(controller.strips[a.open[0].id])
        XCTAssertEqual(controller.strips[AvailabilityController.top], .refused("Caro ya está en Bass ese día."))
    }

    @MainActor
    func testAnUnknownWriteDoesNotRereadOrRetry() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.applies = [.unknown]
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        XCTAssertEqual(fake.applied.count, 1)
        XCTAssertEqual(fake.readCount, 1)
        XCTAssertEqual(controller.strips[a.open[0].id], .unknown)
        XCTAssertEqual(controller.pending[a.open[0].id], .apply(a.open[0].key))
    }

    @MainActor
    func testAnUnknownCardStaysShutUntilComprobar() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        let conflict = a.open[0]
        fake.applies = [.unknown]
        await controller.apply(.of(conflict, option: conflict.options[0]), service: conflict.service)
        XCTAssertFalse(controller.canWrite(conflict.id))
        XCTAssertTrue(controller.canWrite(a.open[1].id))
        // A second tap on that card sends nothing until «Comprobar».
        await controller.keep(conflict)
        XCTAssertTrue(fake.kept.isEmpty)
        // «Comprobar»: still open, so the card is ready to try again.
        fake.reads = [.loaded(a)]
        await controller.check(conflict.id)
        XCTAssertNil(controller.pending[conflict.id])
        XCTAssertTrue(controller.canWrite(conflict.id))
        fake.applies = [.done]
        fake.reads = [.loaded(try answer { $0["open"] = [] })]
        await controller.apply(.of(conflict, option: conflict.options[0]), service: conflict.service)
        XCTAssertEqual(fake.applied.count, 2)
        XCTAssertTrue(controller.pending.isEmpty)
        XCTAssertNil(controller.strips[AvailabilityController.top])
    }

    @MainActor
    func testAFailedComprobarMarksTheAnswerStale() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.applies = [.unknown]
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        fake.reads = [.failed]
        await controller.check(a.open[0].id)
        XCTAssertTrue(controller.stale)
        XCTAssertFalse(controller.canWrite)
        XCTAssertFalse(controller.refreshing)
    }

    @MainActor
    func testARefusedUndoStaysOnItsRow() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.keeps = [.changed("El servicio cambió; vuelve a revisar.")]
        fake.reads = [.loaded(a)]
        await controller.undo(a.kept[0])
        XCTAssertEqual(controller.strips[a.kept[0].id], .refused("El servicio cambió; vuelve a revisar."))
        XCTAssertNil(controller.strips[AvailabilityController.top])
    }

    @MainActor
    func testCheckSettlesAnApplyWhenTheConflictIsGone() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.applies = [.unknown]
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)
        fake.reads = [.loaded(try answer { $0["open"] = [] })]
        await controller.check(a.open[0].id)
        XCTAssertNil(controller.pending[a.open[0].id])
        XCTAssertNil(controller.strips[a.open[0].id])
        XCTAssertEqual(controller.strips[AvailabilityController.top], .settled(AvailabilityCopy.settled))
        // «Comprobar» never writes.
        XCTAssertEqual(fake.applied.count, 1)
    }

    @MainActor
    func testCheckOnABlockedOrFailedRereadKeepsTheUnknown() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        let id = a.open[0].id
        fake.applies = [.unknown]
        await controller.apply(.of(a.open[0], option: a.open[0].options[0]), service: a.open[0].service)

        fake.reads = [.loaded(try answer("blockedAnswer"))]
        await controller.check(id)
        XCTAssertEqual(controller.pending[id], .apply(a.open[0].key))
        XCTAssertEqual(controller.strips[id], .unknown)

        fake.reads = [.failed]
        await controller.check(id)
        XCTAssertEqual(controller.pending[id], .apply(a.open[0].key))
        XCTAssertEqual(controller.strips[id], .unknown)
    }

    @MainActor
    func testCheckSettlesAKeepThatLanded() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        let conflict = a.open[0]
        fake.keeps = [.unknown]
        await controller.keep(conflict)
        // The reread shows it in «Se queda así»: the keep landed.
        let keptJSON: [String: Any] = [
            "key": ["roleId": conflict.key.roleId, "date": conflict.key.date, "person": conflict.key.person],
            "recordRev": "rec-rev-9", "serviceKind": conflict.serviceKind, "published": conflict.published,
            "service": conflict.service, "note": NSNull(),
        ]
        fake.reads = [.loaded(try answer { raw in
            raw["open"] = (raw["open"] as? [[String: Any]])?.filter {
                (($0["key"] as? [String: Any])?["person"] as? String) != conflict.key.person
            }
            raw["kept"] = ((raw["kept"] as? [[String: Any]]) ?? []) + [keptJSON]
        })]
        await controller.check(conflict.id)
        XCTAssertNil(controller.pending[conflict.id])
        XCTAssertEqual(controller.toast, .good(AvailabilityCopy.keptToast))
    }

    @MainActor
    func testALateReadIsDropped() async throws {
        let fake = Fake()
        let stale = try answer()
        let fresh = try answer { $0["open"] = [] }
        var racing: AvailabilityController?
        var first = true
        // The first read's answer arrives only after a newer read (a pull to refresh) has landed.
        let slow = AvailabilityCalls(
            read: {
                if first {
                    first = false
                    await racing?.load()
                    return .loaded(stale)
                }
                return .loaded(fresh)
            },
            apply: fake.calls.apply, keep: fake.calls.keep, sweep: fake.calls.sweep
        )
        let controller = AvailabilityController(calls: slow)
        racing = controller
        await controller.load()
        XCTAssertEqual(controller.answer?.open.count, 0)
    }

    @MainActor
    func testTheForegroundRereadIsThrottled() async throws {
        let fake = Fake()
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let a = try answer()
        fake.reads = [.loaded(a), .loaded(a), .loaded(a)]
        let controller = AvailabilityController(calls: fake.calls, now: { clock })
        await controller.load()
        await controller.foreground()
        XCTAssertEqual(fake.readCount, 2)
        clock.addTimeInterval(30)
        await controller.foreground()
        XCTAssertEqual(fake.readCount, 2)
        clock.addTimeInterval(31)
        await controller.foreground()
        XCTAssertEqual(fake.readCount, 3)
    }

    @MainActor
    func testTheConfirmKeepsItsSealAfterARereadWithOtherBreaks() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        let conflict = a.open[1]
        let fallback = try XCTUnwrap(conflict.fallbacks?.first)
        let confirm = AvailabilityConfirm(conflict, fallback: fallback, person: a.name(conflict.key.person))
        controller.sheet = .confirm(confirm)
        // A reread lands with a different fallback (another seal, other breaks).
        fake.reads = [.loaded(try answer { raw in
            var open = raw["open"] as? [[String: Any]] ?? []
            var second = open[1]
            var fallbacks = second["fallbacks"] as? [[String: Any]] ?? []
            fallbacks[0]["waive"] = "another-seal"
            fallbacks[0]["breaks"] = [["line": "Otra regla"]]
            second["fallbacks"] = fallbacks
            open[1] = second
            raw["open"] = open
        })]
        await controller.load()
        XCTAssertEqual(controller.answer?.open[1].fallbacks?.first?.waive, "another-seal")
        guard case .confirm(let shown)? = controller.sheet else { return XCTFail("the confirm closed") }
        XCTAssertEqual(shown.body.waive, fallback.waive)
        fake.applies = [.done]
        fake.reads = [.loaded(a)]
        await controller.apply(shown.body, service: shown.service)
        XCTAssertEqual(fake.applied.last?.waive, fallback.waive)
    }

    @MainActor
    func testTheSweepRereadsAndShowsItsLine() async throws {
        let fake = Fake()
        let (controller, a) = try await loaded(fake)
        fake.sweeps = [.failed("No se pudo revisar: X")]
        fake.reads = [.loaded(a)]
        await controller.sweep()
        XCTAssertEqual(controller.sweepLine, "No se pudo revisar: X")
        XCTAssertEqual(fake.readCount, 2)
        fake.sweeps = [.done("Revisado.")]
        fake.reads = [.loaded(a)]
        await controller.sweep()
        XCTAssertNil(controller.sweepLine)
        XCTAssertEqual(controller.toast, .good("Revisado."))
    }
}
