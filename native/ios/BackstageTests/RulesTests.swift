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

/// A-M4 («Reglas del planeador»): the draft's op derivation against the golden the server suite
/// rebuilds (`native/contract/rules-bodies.json`), every answer the phone decodes, the rebase cases of
/// the spec's Tests list, and the controller's state machine over fake calls.
final class RulesTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        let data = try contractFixture("rules-bodies.json")
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: Helpers

    private func object(_ key: String) throws -> [String: Any] {
        try XCTUnwrap(contract[key] as? [String: Any], key)
    }

    private func data(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }

    private func assertSameJSON(_ body: Data, _ expected: Any, file: StaticString = #filePath, line: UInt = #line) throws {
        let got = try JSONSerialization.jsonObject(with: body) as? NSObject
        let want = try JSONSerialization.jsonObject(with: try data(expected)) as? NSObject
        XCTAssertEqual(got, want, file: file, line: line)
    }

    /// The golden's view, with `patch` run over its JSON first.
    private func view(_ patch: (inout [String: Any]) -> Void = { _ in }) throws -> RulesView {
        var read = try object("readAnswer")
        var v = try XCTUnwrap(read["view"] as? [String: Any])
        patch(&v)
        read["view"] = v
        guard case .present(_, _, _, let view)? = RulesRead.decode(try data(read)) else {
            XCTFail("the read does not decode")
            throw XCTSkip("no view")
        }
        return view
    }

    private func pattern(_ raw: Any?) throws -> RulePattern {
        let p = try XCTUnwrap(raw as? [String: String])
        return RulePattern(day: try XCTUnwrap(p["day"]), seat: try XCTUnwrap(p["seat"]))
    }

    /// The golden's draft entries as keys and values.
    private func goldenChanges() throws -> [RuleKey: RuleValue] {
        let entries = try XCTUnwrap(contract["draft"] as? [[String: Any]])
        var out: [RuleKey: RuleValue] = [:]
        for entry in entries {
            let k = try XCTUnwrap(entry["key"] as? [String: Any])
            let v = try XCTUnwrap(entry["value"] as? [String: Any])
            let kind = try XCTUnwrap(k["kind"] as? String)
            let pkey = k["pkey"] as? String ?? ""
            let key: RuleKey
            switch kind {
            case "pool": key = .pool(list: try XCTUnwrap(k["list"] as? String), pkey: pkey)
            case "never": key = .never(pkey: pkey, pattern: try pattern(k["pattern"]))
            case "week": key = .week(pkey: pkey, week: try XCTUnwrap(k["week"] as? Int), pattern: try pattern(k["pattern"]))
            case "count": key = .count(pkey: pkey, pattern: try pattern(k["pattern"]), limit: try XCTUnwrap(k["limit"] as? String))
            case "cadence": key = .cadence(pkey: pkey)
            case "balance": key = .balance(pkey: pkey)
            case "pair":
                let keys = try XCTUnwrap(k["pkeys"] as? [String])
                key = .pair(keys[0], keys[1], try pattern(k["pattern"]))
            default:
                key = .group(try XCTUnwrap(k["pkeys"] as? [String]), try pattern(k["pattern"]))
            }
            let value: RuleValue
            if let on = v["on"] as? Bool {
                value = .flag(on)
            } else if let n = v["value"] as? Int {
                value = .amount(.value(n))
            } else if let n = v["minus"] as? Int {
                value = .amount(.minus(n))
            } else if v["none"] != nil {
                value = .amount(nil)
            } else {
                value = .balance(v["balance"] as? String == "exempt" ? .exempt : .plain)
            }
            out[key] = value
        }
        return out
    }

    private func goldenDraft(_ base: RulesView) throws -> RulesDraft {
        var draft = RulesDraft()
        draft.apply(try goldenChanges(), base: base)
        return draft
    }

    private func pkey(_ name: String, in v: RulesView) throws -> String {
        try XCTUnwrap(v.voices.first { $0.name == name }?.pkey, name)
    }

    // MARK: The golden (D6c)

    func testDerivesTheGoldensOpsInOrder() throws {
        let base = try view()
        let derived = try goldenDraft(base).ops(base: base)
        try assertSameJSON(RulesBody.check(derived.ops), try object("checkBody"))
        let blocked = try XCTUnwrap(contract["blocked"] as? [String])
        XCTAssertEqual(derived.blocked.map(\.key.people), blocked.map { [$0] })
        XCTAssertEqual(derived.removedCards, [try pkey("Lia Chen", in: base)])
    }

    func testTheSaveSendsTheSameOpsWithTheToken() throws {
        let base = try view()
        let derived = try goldenDraft(base).ops(base: base)
        try assertSameJSON(RulesBody.save(derived.ops, token: "1765000000.sample-token"), try object("saveBody"))
    }

    func testAKeyEqualToItsBaseNeverEntersTheMap() throws {
        let base = try view()
        let draft = try goldenDraft(base)
        let mau = try pkey("Mau", in: base)
        XCTAssertNil(draft.values[.pool(list: "líder domingo", pkey: mau)])
    }

    // MARK: Answers

    func testDecodesTheReadAndAnAbsentDocument() throws {
        let base = try view()
        XCTAssertEqual(base.lists.map(\.list), ["líder domingo", "líder sábado", "soporte"])
        XCTAssertEqual(base.vocabulary.patterns.count, 11)
        XCTAssertEqual(RulesRead.decode(try data(try object("readAbsent"))), .absent)
        let soporte = try XCTUnwrap(base.list("soporte"))
        XCTAssertTrue(soporte.candidates.contains { $0.isIn })
        XCTAssertEqual(soporte.members.first?.toggle, .ok)
    }

    func testDecodesTheCheckAnswerWithEveryLine() throws {
        let outcome = RulesCheckOutcome.from(status: 200, data: try data(try object("checkAnswer")))
        guard case .changed(let result) = outcome else { return XCTFail("\(outcome)") }
        let lines = try XCTUnwrap(contract["lines"] as? [String])
        XCTAssertEqual(result.items.map(\.line), lines)
        XCTAssertEqual(result.rev, "rev-2")
        XCTAssertFalse(result.notes.isEmpty)
        XCTAssertEqual(result.existing.count, 1)
        XCTAssertNil(result.after.card(try pkey("Lia Chen", in: try view())))
    }

    func testDecodesUnchangedRefusalsAndSaves() throws {
        XCTAssertEqual(
            RulesCheckOutcome.from(status: 200, data: try data(try object("unchangedAnswer"))),
            .unchanged(rev: "rev-1", noops: ["Iker Ruiz ya estaba en la lista líder sábado."], notes: [], existing: [])
        )
        XCTAssertEqual(
            RulesCheckOutcome.from(status: 422, data: try data(try object("refusalAnswer"))),
            .refused(code: "edit", message: "Diego Bat no canta en Alabanza.")
        )
        XCTAssertEqual(RulesCheckOutcome.from(status: 400, data: Data()), .invalid)
        XCTAssertEqual(RulesCheckOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(RulesCheckOutcome.from(status: 503, data: Data()), .failed)
        guard case .saved(let items) = RulesSaveOutcome.from(status: 200, data: try data(try object("saveAnswer"))) else {
            return XCTFail("not saved")
        }
        XCTAssertEqual(items.count, (contract["lines"] as? [String])?.count)
        XCTAssertEqual(RulesSaveOutcome.from(status: 200, data: try data(try object("saveUnchanged"))), .unchanged)
        XCTAssertEqual(
            RulesSaveOutcome.from(status: 409, data: try data(try object("expiredAnswer"))),
            .refused(code: "expired", message: "La revisión venció: revísalos otra vez.")
        )
        XCTAssertEqual(RulesSaveOutcome.from(status: 500, data: try data(["error": "unknown"])), .unknown)
        XCTAssertEqual(RulesSaveOutcome.from(status: 503, data: Data()), .failed)
    }

    // MARK: The draft (D6b)

    func testEditingBackCancelsAndUndoRestores() throws {
        let base = try view()
        let gali = try pkey("Gali", in: base)
        let sunLead = RulePattern(day: "domingo", seat: "líder")
        var draft = RulesDraft()
        XCTAssertTrue(draft.apply([.never(pkey: gali, pattern: sunLead): .flag(true)], base: base))
        XCTAssertEqual(draft.ops(base: base).ops.map(\.op), ["never"])
        XCTAssertTrue(draft.apply([.never(pkey: gali, pattern: sunLead): .flag(false)], base: base))
        XCTAssertTrue(draft.isEmpty)
        XCTAssertFalse(draft.apply([.never(pkey: gali, pattern: sunLead): .flag(false)], base: base))
        draft.undo()
        XCTAssertEqual(draft.values.count, 1)
        draft.undo()
        XCTAssertTrue(draft.isEmpty)
    }

    func testTicksInOneListBecomeOnePoolOp() throws {
        let base = try view()
        var draft = RulesDraft()
        draft.apply([
            .pool(list: "soporte", pkey: try pkey("Anel Paz", in: base)): .flag(true),
            .pool(list: "soporte", pkey: try pkey("Gali", in: base)): .flag(false),
        ], base: base)
        let ops = draft.ops(base: base).ops
        XCTAssertEqual(ops, [RuleOp(op: "pool", pool: "soporte", add: ["Anel Paz"], remove: ["Gali"])])
    }

    func testTheSheetTurnsTheCardBackIntoKeys() throws {
        let base = try view()
        let gali = try pkey("Gali", in: base)
        let shown = RulesPersonDraft.shown(gali, base: base, draft: RulesDraft())
        XCTAssertEqual(shown.never, [RulePattern(day: "sábado", seat: "todo")])
        var edit = shown
        edit.cadence = true
        var draft = RulesDraft()
        draft.apply(edit.changes(gali, from: shown), base: base)
        XCTAssertEqual(draft.values, [.cadence(pkey: gali): .flag(true)])
        // «Quitar todas»: one removePerson, never clause ops.
        var cleared = RulesDraft()
        cleared.apply(shown.cleared().changes(gali, from: shown), base: base)
        XCTAssertEqual(cleared.ops(base: base).ops, [.named("removePerson", "Gali")])
    }

    func testAnAddForSomeoneWhoDoesNotSingIsListedNotSent() throws {
        let base = try view()
        let lia = try pkey("Lia Chen", in: base)
        // Lia loses «Voz» between the «Listo» and the derivation.
        let after = try view { v in
            var voices = v["voices"] as? [[String: Any]] ?? []
            for i in voices.indices where voices[i]["name"] as? String == "Lia Chen" {
                voices[i]["addable"] = false
                voices[i]["why"] = "Lia Chen ya no canta en Alabanza."
            }
            v["voices"] = voices
        }
        var draft = RulesDraft()
        draft.apply([.cadence(pkey: lia): .flag(true)], base: base)
        let derived = draft.ops(base: after)
        XCTAssertTrue(derived.ops.isEmpty)
        XCTAssertEqual(derived.blocked.map(\.why), ["Lia Chen ya no canta en Alabanza."])
    }

    // MARK: Rebase (D6g)

    func testAClauseRemovalForACardAnotherAdminDeletedDrops() throws {
        let base = try view()
        let lia = try pkey("Lia Chen", in: base)
        var draft = RulesDraft()
        draft.apply([.never(pkey: lia, pattern: RulePattern(day: "domingo", seat: "coro")): .flag(false)], base: base)
        let gone = try view { v in
            v["cards"] = (v["cards"] as? [[String: Any]] ?? []).filter { $0["person"] as? String != "Lia Chen" }
        }
        XCTAssertTrue(draft.ops(base: gone).ops.isEmpty)
    }

    func testAClauseAnotherAdminAddedKeepsTheCard() throws {
        let base = try view()
        let lia = try pkey("Lia Chen", in: base)
        var draft = RulesDraft()
        draft.apply([.never(pkey: lia, pattern: RulePattern(day: "domingo", seat: "coro")): .flag(false)], base: base)
        XCTAssertEqual(draft.ops(base: base).ops, [.named("removePerson", "Lia Chen")])
        let more = try view { v in
            var cards = v["cards"] as? [[String: Any]] ?? []
            for i in cards.indices where cards[i]["person"] as? String == "Lia Chen" {
                var clauses = cards[i]["clauses"] as? [String: Any] ?? [:]
                clauses["cadence"] = true
                cards[i]["clauses"] = clauses
            }
            v["cards"] = cards
        }
        XCTAssertEqual(draft.ops(base: more).ops, [.named("allowAgain", "Lia Chen", pattern: RulePattern(day: "domingo", seat: "coro"))])
    }

    func testARenameKeepsTheKeyAndSendsTheNewName() throws {
        let base = try view()
        let gali = try pkey("Gali", in: base)
        var draft = RulesDraft()
        draft.apply([.never(pkey: gali, pattern: RulePattern(day: "sábado", seat: "todo")): .flag(false)], base: base)
        let renamed = try view { v in
            var cards = v["cards"] as? [[String: Any]] ?? []
            for i in cards.indices where cards[i]["person"] as? String == "Gali" { cards[i]["person"] = "Galatea Soto" }
            v["cards"] = cards
        }
        XCTAssertEqual(draft.ops(base: renamed).ops, [.named("allowAgain", "Galatea Soto", pattern: RulePattern(day: "sábado", seat: "todo"))])
    }

    func testAKeylessCardIsNeverRemovedWhole() throws {
        let base = try view { v in
            var cards = v["cards"] as? [[String: Any]] ?? []
            for i in cards.indices where cards[i]["person"] as? String == "Lia Chen" { cards[i]["keyless"] = true }
            v["cards"] = cards
        }
        let lia = try pkey("Lia Chen", in: base)
        var draft = RulesDraft()
        draft.apply([.never(pkey: lia, pattern: RulePattern(day: "domingo", seat: "coro")): .flag(false)], base: base)
        XCTAssertEqual(draft.ops(base: base).ops.map(\.op), ["allowAgain"])
    }

    // MARK: The controller

    private final class Fake {
        var reads: [RulesReadOutcome] = []
        var checks: [RulesCheckOutcome] = []
        var saves: [RulesSaveOutcome] = []
        var checked: [[RuleOp]] = []
        var saved: [([RuleOp], String)] = []
        var readCount = 0

        @MainActor
        var calls: RulesCalls {
            RulesCalls(
                read: { [self] in
                    readCount += 1
                    return reads.isEmpty ? .failed : reads.removeFirst()
                },
                check: { [self] ops in
                    checked.append(ops)
                    return checks.isEmpty ? .failed : checks.removeFirst()
                },
                save: { [self] ops, token in
                    saved.append((ops, token))
                    return saves.isEmpty ? .unknown : saves.removeFirst()
                }
            )
        }
    }

    private func read(_ v: RulesView, rev: String = "rev-1") -> RulesReadOutcome {
        .loaded(.present(editable: true, message: nil, rev: rev, view: v))
    }

    private func changed(rev: String = "rev-1", token: String = "t1") throws -> RulesCheckOutcome {
        guard case .changed(let r) = RulesCheckOutcome.from(status: 200, data: try data(try object("checkAnswer"))) else {
            throw XCTSkip("no answer")
        }
        return .changed(RulesCheckResult(rev: rev, items: r.items, noops: r.noops, notes: r.notes, existing: r.existing, token: token, after: r.after))
    }

    @MainActor
    private func loaded(_ fake: Fake) async throws -> (RulesController, RulesView) {
        let base = try view()
        fake.reads = [read(base)]
        let controller = RulesController(calls: fake.calls)
        await controller.load()
        XCTAssertEqual(controller.phase, .ready)
        return (controller, base)
    }

    @MainActor
    func testAListoChecksTheWholeDraft() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed()]
        await controller.commit(try goldenChanges(), touched: nil)
        XCTAssertEqual(fake.checked.count, 1)
        XCTAssertEqual(fake.checked.first, try goldenDraft(base).ops(base: base).ops)
        // The golden carries one blocked key (Drum), so the answer shows but «Guardar» stays shut (M1).
        XCTAssertEqual(controller.derivation.blocked.count, 1)
        XCTAssertFalse(controller.canSave)
        XCTAssertEqual(controller.changeCount, (contract["lines"] as? [String])?.count)
    }

    @MainActor
    func testNothingIsSentForAMapWithNoOps() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        await controller.commit([.cadence(pkey: try pkey("Diego Bat", in: base, orKey: "_yTw6-8L-EglP8Ur")): .flag(true)], touched: nil)
        XCTAssertTrue(fake.checked.isEmpty)
        XCTAssertFalse(controller.canSave)
        XCTAssertEqual(controller.derivation.blocked.count, 1)
    }

    /// M1: a blocked key keeps «Guardar» shut even when the rest checked fine, so a save can never
    /// keep one half of an edit the person made as a whole.
    @MainActor
    func testABlockedKeyKeepsTheSaveShut() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed()]
        await controller.commit([
            .cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true),
            .cadence(pkey: try pkey("Diego Bat", in: base, orKey: "_yTw6-8L-EglP8Ur")): .flag(true),
        ], touched: nil)
        XCTAssertEqual(fake.checked.count, 1)
        XCTAssertEqual(controller.derivation.blocked.count, 1)
        XCTAssertFalse(controller.canSave)
        let closed = await controller.save()
        XCTAssertFalse(closed)
        XCTAssertTrue(fake.saved.isEmpty)
    }

    @MainActor
    func testASaveWhoseRereadFailsSaysSo() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed()]
        await controller.commit([.cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true)], touched: nil)
        fake.saves = [.saved(items: [])]
        let closed = await controller.save()
        XCTAssertTrue(closed)
        XCTAssertTrue(controller.draft.isEmpty)
        XCTAssertEqual(controller.toast, .info(RulesCopy.savedStale))
    }

    private func pkey(_ name: String, in v: RulesView, orKey: String) throws -> String {
        v.voices.first { $0.name == name }?.pkey ?? orKey
    }

    @MainActor
    func testARefusalAfterAListoRereadsOnceThenShowsTheStrip() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [.refused(code: "edit", message: "No se puede.")]
        fake.reads = [read(base)]
        await controller.commit([.cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true)], touched: .person("x"))
        XCTAssertEqual(fake.readCount, 2)
        XCTAssertEqual(controller.strip, .refused("No se puede.", afterListo: true))
        XCTAssertFalse(controller.canSave)
    }

    @MainActor
    func testAnAnswerOnOtherRulesRereadsAtMostOnce() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed(rev: "rev-9"), try changed(rev: "rev-10")]
        fake.reads = [read(base, rev: "rev-2")]
        await controller.commit([.cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true)], touched: nil)
        XCTAssertEqual(fake.checked.count, 2)
        XCTAssertEqual(controller.strip, .churning)
        XCTAssertTrue(controller.rebased)
        XCTAssertFalse(controller.draft.isEmpty)
    }

    @MainActor
    func testOverThirtyOpsSendsNothing() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        let anel = try pkey("Anel Paz", in: base)
        var changes: [RuleKey: RuleValue] = [:]
        for week in 1...5 {
            for p in base.vocabulary.patterns.prefix(7) { changes[.week(pkey: anel, week: week, pattern: p.wire)] = .flag(true) }
        }
        await controller.commit(changes, touched: nil)
        XCTAssertTrue(fake.checked.isEmpty)
        XCTAssertEqual(controller.strip, .overCap(35))
    }

    @MainActor
    func testAnExpiredTokenWithTheSameLinesKeepsTheReview() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed(token: "t1"), try changed(token: "t2")]
        await controller.commit([.cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true)], touched: nil)
        fake.saves = [.refused(code: "expired", message: "venció")]
        let closed = await controller.save()
        XCTAssertFalse(closed)
        XCTAssertNil(controller.saveLine)
        guard case .changed(let result, _, _) = controller.answer else { return XCTFail("no answer") }
        XCTAssertEqual(result.token, "t2")
        XCTAssertEqual(fake.saved.first?.1, "t1")
    }

    @MainActor
    func testAnUnknownSaveIsSettledByAReread() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        let anel = try pkey("Anel Paz", in: base)
        fake.checks = [try changed()]
        await controller.commit([.cadence(pkey: anel): .flag(true)], touched: nil)
        fake.saves = [.unknown]
        await controller.save()
        XCTAssertTrue(controller.unknownSave)
        XCTAssertFalse(controller.draft.isEmpty)
        // The save landed: Anel's card has «Mes por medio» now.
        let landed = try view { v in
            var cards = v["cards"] as? [[String: Any]] ?? []
            var gali = cards[0]
            gali["id"] = "r-anel"
            gali["pkey"] = anel
            gali["person"] = "Anel Paz"
            gali["clauses"] = ["never": [Any](), "weeks": [Any](), "counts": [Any](), "cadence": true, "exempt": false] as [String: Any]
            cards.append(gali)
            v["cards"] = cards
        }
        fake.reads = [read(landed, rev: "rev-3")]
        await controller.verifyUnknown()
        XCTAssertTrue(controller.draft.isEmpty)
        XCTAssertFalse(controller.unknownSave)
        XCTAssertEqual(controller.toast, .good(RulesCopy.verified))
    }

    @MainActor
    func testASavedDraftClearsAndRereads() async throws {
        let fake = Fake()
        let (controller, base) = try await loaded(fake)
        fake.checks = [try changed()]
        await controller.commit([.cadence(pkey: try pkey("Anel Paz", in: base)): .flag(true)], touched: nil)
        fake.saves = [.saved(items: [])]
        fake.reads = [read(base, rev: "rev-2")]
        let closed = await controller.save()
        XCTAssertTrue(closed)
        XCTAssertTrue(controller.draft.isEmpty)
        XCTAssertEqual(controller.toast, .good(RulesCopy.saved))
        XCTAssertEqual(controller.rev, "rev-2")
    }
}
