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

/// M-D1 («Mi disponibilidad»): the body the phone sends against the golden the server suite rebuilds
/// (`native/contract/my-availability-bodies.json`), every answer it decodes, the pure rules, and the store's
/// rules over fake calls and a fake clock (spec D5, amendments A3, A4, A9).
final class MyAvailabilityTests: XCTestCase {
    private var contract: [String: Any] = [:]

    override func setUpWithError() throws {
        let data = try contractFixture("my-availability-bodies.json")
        contract = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: Helpers

    private func object(_ key: String, in parent: [String: Any]? = nil) throws -> [String: Any] {
        try XCTUnwrap((parent ?? contract)[key] as? [String: Any], key)
    }

    private func data(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    }

    private func readAnswer() throws -> MyAvailabilityRead {
        try JSONDecoder().decode(MyAvailabilityRead.self, from: try data(try object("readAnswer")))
    }

    private func outcome(_ key: String, in group: String = "answers") throws -> MyAvailabilitySaveOutcome {
        let answer = try object(key, in: try object(group))
        let status = try XCTUnwrap(answer["status"] as? Int)
        return MyAvailabilitySaveOutcome.from(status: status, data: try data(try XCTUnwrap(answer["body"])))
    }

    // MARK: The wire

    func testTheReadDecodes() throws {
        let read = try readAnswer()
        XCTAssertEqual(read.today, "2026-12-08")
        XCTAssertEqual(read.until, "2027-12-08")
        XCTAssertEqual(read.days.first, MyAvailabilityDay(date: "2026-12-13", note: "Viaje"))
        XCTAssertEqual(read.services.first?.tones, ["sat"])
        XCTAssertTrue(read.rehearsal)
    }

    @MainActor
    func testTheFixedEditListBuildsTheGoldensBody() async throws {
        let fake = Fake()
        let store = try await loaded(fake)
        store.mark(["2026-12-10"])                  // a hold: reason untouched → note absent
        store.setReason(["2026-12-20"], "")         // a cleared reason → note ""
        store.mark(["2026-12-24"])
        store.setReason(["2026-12-24"], "Boda")     // a reason typed
        store.unmark(["2026-12-27"])                // a removal
        let body = MyAvailabilityBody.of(store.pending).encoded()
        let got = try JSONSerialization.jsonObject(with: body) as? NSObject
        let want = try JSONSerialization.jsonObject(with: try data(try XCTUnwrap(try object("bodies")["changes"]))) as? NSObject
        XCTAssertEqual(got, want)
    }

    func testEveryAnswerMapsToItsOutcome() throws {
        for key in ["saved", "savedMerged", "nothingToDo", "droppedPast", "droppedOutside"] {
            guard case .saved = try outcome(key) else { return XCTFail(key) }
        }
        XCTAssertEqual(try outcome("busy"), .busy)
        XCTAssertEqual(try outcome("invalid"), .invalid)
        XCTAssertEqual(try outcome("unavailable"), .unavailable)
        XCTAssertEqual(try outcome("unknown"), .unknown)
        XCTAssertEqual(try outcome("forbidden", in: "guard"), .refused)
        XCTAssertEqual(try outcome("notFound", in: "guard"), .refused)
        // Only the door's JSON is known (D5 «Outcomes»).
        XCTAssertEqual(MyAvailabilitySaveOutcome.from(status: 504, data: Data()), .unknown)
        XCTAssertEqual(MyAvailabilitySaveOutcome.from(status: 502, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(MyAvailabilitySaveOutcome.from(status: 200, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(MyAvailabilitySaveOutcome.from(status: 404, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(MyAvailabilitySaveOutcome.from(status: 503, data: Data("{}".utf8)), .unknown)
    }

    // MARK: Pure rules

    func testTheTrimIsJavaScripts() {
        XCTAssertEqual(JSTrim.trim(" \u{FEFF}\u{3000}hola\u{2028}\t"), "hola")
        XCTAssertEqual(JSTrim.trim("\u{85}hola"), "\u{85}hola")
        XCTAssertEqual(JSTrim.length("  😀 "), 2)
    }

    func testDayMath() {
        XCTAssertEqual(DayMath.add("2026-12-08", 366), "2027-12-09")
        XCTAssertEqual(DayMath.add("2027-02-28", 366), "2028-02-29")
        XCTAssertTrue(DayMath.isRealDay("2028-02-29"))
        XCTAssertFalse(DayMath.isRealDay("2026-02-30"))
        XCTAssertEqual(DayMath.weekday("2026-12-13"), 6)
        XCTAssertEqual(DayMath.weekday("2026-12-14"), 0)
        XCTAssertEqual(DayMath.firstDates(weekday: 6, count: 2, from: "2026-12-08"), ["2026-12-13", "2026-12-20"])
        XCTAssertEqual(DayMath.series(start: "2026-12-13", every: 1, until: "2027-01-03").count, 4)
        XCTAssertEqual(DayMath.series(start: "2026-12-20", every: 2, until: "2027-01-31"), ["2026-12-20", "2027-01-03", "2027-01-17", "2027-01-31"])
        XCTAssertEqual(DayMath.series(start: "2026-12-13", every: 4, until: "2027-03-01"), ["2026-12-13", "2027-01-10", "2027-02-07"])
        XCTAssertEqual(DayMath.listLabel(["2026-12-21", "2026-12-14"]), "14 y 21 de diciembre")
        XCTAssertEqual(DayMath.rangeLabel("2026-10-30", "2026-11-01"), "Del 30 de octubre al 1 de noviembre")
        XCTAssertEqual(DayMath.months(from: "2026-12-08").prefix(2), ["2026-12", "2027-01"])
    }

    // MARK: The store

    private final class Fake {
        var reads: [MyAvailabilityReadOutcome] = []
        var saves: [MyAvailabilitySaveOutcome] = []
        var bodies: [MyAvailabilityBody] = []
        var readCount = 0
        var member: String? = "m1"
        var now = Date(timeIntervalSince1970: 1_796_752_800) // 2026-12-08 12:00 CDMX
        var scheduled: [(TimeInterval, @MainActor () -> Void)] = []
        var said: [AppToast] = []
        /// Runs inside the next save, before it answers: an edit made during the flight.
        var during: (@MainActor () -> Void)?
        var duringRead: (@MainActor () -> Void)?

        @MainActor
        var calls: MyAvailabilityCalls {
            MyAvailabilityCalls(
                read: { [self] in
                    readCount += 1
                    let hook = duringRead
                    duringRead = nil
                    hook?()
                    return reads.isEmpty ? .failed : reads.removeFirst()
                },
                save: { [self] body in
                    bodies.append(body)
                    let hook = during
                    during = nil
                    hook?()
                    return saves.isEmpty ? .unknown : saves.removeFirst()
                },
                memberId: { [self] in member },
                now: { [self] in now },
                after: { [self] delay, work in scheduled.append((delay, work)) },
                say: { [self] in said.append($0) }
            )
        }
    }

    private func day(_ date: String, _ note: String? = nil) -> MyAvailabilityDay {
        MyAvailabilityDay(date: date, note: note)
    }

    private func read(_ days: [MyAvailabilityDay]) -> MyAvailabilityReadOutcome {
        .loaded(MyAvailabilityRead(readAt: "2026-12-08T18:00:00.000Z", today: "2026-12-08", until: "2027-12-08", days: days, services: [], rehearsal: true, jovenesNotice: false, upcoming: days.count))
    }

    private func saved(_ days: [MyAvailabilityDay], droppedPast: [String] = []) -> MyAvailabilitySaveOutcome {
        .saved(MyAvailabilitySaved(ok: true, days: days, upcoming: days.count, droppedPast: droppedPast, droppedOutside: []))
    }

    @MainActor
    private func loaded(_ fake: Fake, _ days: [MyAvailabilityDay]? = nil) async throws -> MyAvailabilityStore {
        if let days {
            fake.reads = [read(days)]
        } else {
            fake.reads = [.loaded(try readAnswer())]
        }
        let store = MyAvailabilityStore(calls: fake.calls)
        await store.read()
        XCTAssertEqual(store.phase, .ready)
        return store
    }

    @MainActor
    func testAMarkUndoneCountsZeroAndAMarkedDayMakesNoEntry() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        store.mark(["2026-12-10"])
        XCTAssertEqual(store.pendingCount, 1)
        store.unmark(["2026-12-10"])
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertTrue(store.pending.isEmpty)
        // A hold or a run over an already-marked day creates no entry (the web's `mark`).
        store.mark(["2026-12-13"])
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertEqual(store.summary, .days(1))
    }

    @MainActor
    func testAnEditDuringTheFlightSurvivesTheAnswerInBothDirections() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        store.unmark(["2026-12-13"])
        store.mark(["2026-12-10"])
        fake.during = {
            store.mark(["2026-12-13"])    // cleared → re-marked
            store.unmark(["2026-12-10"])  // marked → cleared
        }
        fake.saves = [saved([day("2026-12-10")])]
        await store.save()
        XCTAssertEqual(store.pending["2026-12-13"], .marked(.set("")))
        XCTAssertEqual(store.pending["2026-12-10"], .cleared)
        XCTAssertEqual(store.pendingCount, 2)
        XCTAssertFalse(store.locked)
    }

    @MainActor
    func testAnUnknownAnswerRepeatsOnceThenLocksToTheSameBody() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-14"])
        fake.saves = [.unknown, .unknown]
        await store.save()
        XCTAssertEqual(fake.bodies.count, 2)
        XCTAssertEqual(fake.bodies[0], fake.bodies[1])
        XCTAssertEqual(store.saveLine, .unconfirmed)
        XCTAssertTrue(store.locked)
        XCTAssertEqual(fake.scheduled.last?.0, MyAvailabilityStore.lockSeconds)
        // A different body is refused locally until the lock lifts.
        store.mark(["2026-12-15"])
        XCTAssertFalse(store.canSave)
        await store.save()
        XCTAssertEqual(fake.bodies.count, 2)
        // «Reintentar» sends the same body; a 200 to it does NOT lift the lock.
        fake.saves = [saved([day("2026-12-14")])]
        await store.retry()
        XCTAssertEqual(fake.bodies.count, 3)
        XCTAssertEqual(fake.bodies[2], fake.bodies[0])
        XCTAssertTrue(store.locked)
        XCTAssertFalse(store.canSave)
        // An edit back to the old base during the lock is not pruned.
        XCTAssertNotNil(store.pending["2026-12-14"])
    }

    @MainActor
    func testAReadDuringTheLockPrunesNothingAndTheConfirmingReadLiftsIt() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-14")])
        store.unmark(["2026-12-14"])           // X = {14: cleared}
        fake.saves = [.unknown, .unknown]
        await store.save()
        XCTAssertTrue(store.locked)
        store.mark(["2026-12-14"])             // re-mark during the lock: `.set("")`, never `.keep`
        XCTAssertEqual(store.pending["2026-12-14"], .marked(.set("")))
        // A pull before `expiry` returns 14 marked: the re-mark stays pending.
        fake.reads = [read([day("2026-12-14")])]
        await store.read()
        XCTAssertTrue(store.locked)
        XCTAssertEqual(store.pending["2026-12-14"], .marked(.set("")))
        // At `expiry` the confirming read lifts the lock and prunes.
        fake.now = fake.now.addingTimeInterval(MyAvailabilityStore.lockSeconds + 1)
        fake.reads = [read([day("2026-12-14")])]
        await store.confirmIfDue()
        XCTAssertFalse(store.locked)
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertNil(store.saveLine)
    }

    @MainActor
    func testAFailedRepeatOfALandedSaveClearsItsLineOnTheConfirmingRead() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-14"])
        // The first attempt landed but its answer was lost; the automatic repeat is refused.
        fake.saves = [.unknown, .busy]
        await store.save()
        XCTAssertTrue(store.locked)
        XCTAssertEqual(store.saveLine, .notSaved)
        // The confirming read shows the day saved: nothing is unsaved, so no failure line is left.
        fake.now = fake.now.addingTimeInterval(MyAvailabilityStore.lockSeconds + 1)
        fake.reads = [read([day("2026-12-14")])]
        await store.confirmIfDue()
        XCTAssertFalse(store.locked)
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertNil(store.saveLine)
    }

    @MainActor
    func testAReadThatStartedBeforeExpiryKeepsTheLock() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-14"])
        fake.saves = [.unknown, .unknown]
        await store.save()
        let expiry = try XCTUnwrap(store.expiry)
        fake.reads = [read([day("2026-12-14")])]
        // The clock passes `expiry` while the read is in flight: it started before, so it proves nothing.
        fake.duringRead = { fake.now = expiry.addingTimeInterval(5) }
        await store.read()
        XCTAssertTrue(store.locked)
    }

    @MainActor
    func testDiscardDuringTheLockKeepsTheLock() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-14"])
        fake.saves = [.unknown, .unknown]
        await store.save()
        store.mark(["2026-12-15"])
        store.discard()
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertTrue(store.locked)
        XCTAssertFalse(store.sent.isEmpty)
        store.mark(["2026-12-16"])
        XCTAssertFalse(store.canSave)
    }

    @MainActor
    func testUndoRestoresThePreviousPendingValue() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        store.setReason(["2026-12-13"], "Boda")
        let undo = store.unmark(["2026-12-13"])
        XCTAssertEqual(store.pending["2026-12-13"], .cleared)
        store.restore(undo)
        XCTAssertEqual(store.pending["2026-12-13"], .marked(.set("Boda")))
    }

    @MainActor
    func testAnEmptyReasonTypedOverASentKeepStaysPending() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        XCTAssertEqual(store.pending["2026-12-10"], .marked(.keep))
        fake.during = { store.setReason(["2026-12-10"], "") }
        // Another writer's reason was kept by the `.keep`.
        fake.saves = [saved([day("2026-12-10", "Otro")])]
        await store.save()
        XCTAssertEqual(store.pending["2026-12-10"], .marked(.set("")))
        XCTAssertEqual(store.pendingCount, 1)
    }

    @MainActor
    func testTheMergeNoticeNamesOnlyDaysChangedElsewhere() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        store.mark(["2026-12-10"])
        fake.saves = [saved([day("2026-12-10"), day("2026-12-13", "Viaje"), day("2026-12-21")])]
        await store.save()
        XCTAssertEqual(store.mergeNotice, "Guardado. Además cambió 1 día desde otro lugar: 21 de diciembre.")
        XCTAssertTrue(store.pending.isEmpty)
    }

    @MainActor
    func testACleanSaveIsSaidByTheButtonAndPrunes() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-20", "Cita")])
        store.setReason(["2026-12-20"], "")
        XCTAssertEqual(MyAvailabilityBody.of(store.pending).changes, [MyAvailabilityChange(date: "2026-12-20", end: .marked(.set("")))])
        XCTAssertEqual(MyAvailabilityBody.of(store.pending).changes.first?.note, "")
        fake.saves = [saved([day("2026-12-20")])]
        await store.save()
        XCTAssertEqual(store.savedDrafts, 1)
        XCTAssertTrue(fake.said.isEmpty, "the button says it, not the line over the tabs")
        XCTAssertNil(store.mergeNotice)
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertEqual(store.savedCount, 1)
    }

    // MARK: Taps, saved by themselves

    @MainActor
    func testATapSavesOnlyItsDayAndUndoingUnmarksItOnTheServer() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-20", "Cita")])
        store.setReason(["2026-12-20"], "Doctor")
        fake.saves = [saved([day("2026-12-13"), day("2026-12-20", "Cita")])]
        XCTAssertTrue(store.tapMark("2026-12-13"))
        XCTAssertTrue(store.isMarked("2026-12-13"))
        XCTAssertFalse(store.isUnsaved("2026-12-13"), "on its way, not waiting for «Guardar»")
        XCTAssertEqual(store.pendingCount, 1, "only the reason waits for «Guardar»")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies, [MyAvailabilityBody.of(["2026-12-13": .marked(.keep)])])
        XCTAssertEqual(store.savedCount, 1)
        XCTAssertEqual(store.savedDrafts, 0)
        XCTAssertTrue(store.taps.isEmpty)
        XCTAssertEqual(store.pending, ["2026-12-20": .marked(.set("Doctor"))])

        fake.saves = [saved([day("2026-12-20", "Cita")])]
        XCTAssertTrue(store.undoTap("2026-12-13"))
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-13": .cleared]))
        XCTAssertFalse(store.isMarked("2026-12-13"))
        // A marked day's tap opens its sheet: it never marks again.
        XCTAssertFalse(store.tapMark("2026-12-20"))
        XCTAssertFalse(store.tapMark("2026-12-07"), "a day that passed")
    }

    @MainActor
    func testFastTapsWaitTheirTurnAndNoneIsLost() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.during = {
            store.tapMark("2026-12-14")
            store.tapMark("2026-12-15")
            store.undoTap("2026-12-13")
        }
        fake.saves = [
            saved([day("2026-12-13")]),
            saved([day("2026-12-14"), day("2026-12-15")]),
        ]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies, [
            MyAvailabilityBody.of(["2026-12-13": .marked(.keep)]),
            MyAvailabilityBody.of(["2026-12-13": .cleared, "2026-12-14": .marked(.keep), "2026-12-15": .marked(.keep)]),
        ])
        XCTAssertEqual(store.markedDays, ["2026-12-14", "2026-12-15"])
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertTrue(store.taps.isEmpty)
        XCTAssertNil(store.tapFlight)
    }

    @MainActor
    func testATapUndoneBeforeItLeavesSendsNothing() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.tapMark("2026-12-13")
        XCTAssertFalse(store.undoTap("2026-12-13"))
        await store.tapFlight?.value
        XCTAssertTrue(fake.bodies.isEmpty)
        XCTAssertTrue(store.pending.isEmpty)
    }

    @MainActor
    func testATapRefusedGoesBackAndSaysSo() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-20", "Cita")])
        store.setReason(["2026-12-20"], "Doctor")
        fake.saves = [.busy]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertFalse(store.isMarked("2026-12-13"))
        XCTAssertTrue(store.taps.isEmpty)
        XCTAssertNil(store.saveLine)
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(fake.said, [.bad(MyAvailabilityCopy.tapFailed(1))])
        XCTAssertEqual(store.pending, ["2026-12-20": .marked(.set("Doctor"))], "the other edits are kept")
        // Refused while being taken off: still marked, as the server has it.
        fake.saves = [saved([day("2026-12-13"), day("2026-12-20", "Cita")]), .unavailable]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        store.undoTap("2026-12-13")
        await store.tapFlight?.value
        XCTAssertTrue(store.isMarked("2026-12-13"))
    }

    @MainActor
    func testAnUnconfirmedTapHoldsTheNextOnesUntilTheConfirmingRead() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.saves = [.unknown, .unknown]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.count, 2, "one repeat of the same body")
        XCTAssertEqual(store.saveLine, .unconfirmed)
        XCTAssertTrue(store.isMarked("2026-12-13"), "it may have landed: it does not go back")
        store.tapMark("2026-12-14")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.count, 2, "a different body waits")
        // The first one had landed; the second goes on its own.
        fake.now = fake.now.addingTimeInterval(MyAvailabilityStore.lockSeconds + 1)
        fake.reads = [read([day("2026-12-13")])]
        fake.saves = [saved([day("2026-12-13"), day("2026-12-14")])]
        await store.confirmIfDue()
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-14": .marked(.keep)]))
        XCTAssertEqual(store.markedDays, ["2026-12-13", "2026-12-14"])
        XCTAssertNil(store.saveLine)
        XCTAssertTrue(store.pending.isEmpty)
    }

    @MainActor
    func testAReasonTypedOnATappedDayWaitsForSave() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.during = { store.setReason(["2026-12-13"], "Viaje") }
        fake.saves = [saved([day("2026-12-13")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.count, 1)
        XCTAssertEqual(store.pending, ["2026-12-13": .marked(.set("Viaje"))])
        XCTAssertEqual(store.pendingCount, 1)
    }

    @MainActor
    func testSaveWaitsForATapOnItsWayAndDiscardKeepsIt() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-20"])
        store.tapMark("2026-12-13")
        fake.saves = [saved([day("2026-12-13")]), saved([day("2026-12-13"), day("2026-12-20")])]
        await store.save()
        XCTAssertEqual(fake.bodies, [
            MyAvailabilityBody.of(["2026-12-13": .marked(.keep)]),
            MyAvailabilityBody.of(["2026-12-20": .marked(.keep)]),
        ])
        XCTAssertEqual(store.savedDrafts, 1)

        store.mark(["2026-12-27"])
        store.tapMark("2026-12-14")
        store.discard()
        XCTAssertFalse(store.isMarked("2026-12-27"))
        XCTAssertTrue(store.isMarked("2026-12-14"))
    }

    /// «Guardar» waits for the tap on its way; it never does nothing.
    @MainActor
    func testGuardarIsOpenWhileATapSaves() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-20"])
        var open: Bool?
        fake.during = { open = store.canSave }
        fake.saves = [saved([day("2026-12-13")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(open, true)
        // Its own save still closes it.
        fake.during = { open = store.canSave }
        fake.saves = [saved([day("2026-12-13"), day("2026-12-20")])]
        await store.save()
        XCTAssertEqual(open, false)
    }

    /// Unknown, refused, not there at the confirming read, sent again: once it is saved nothing says it is not.
    @MainActor
    func testATapSavedAtLastLeavesNoFailureLine() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.saves = [.unknown, .busy]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.saveLine, .notSaved)
        XCTAssertTrue(store.tapUndo.isEmpty, "the bar speaks for it now")
        fake.now = fake.now.addingTimeInterval(MyAvailabilityStore.lockSeconds + 1)
        fake.reads = [read([])]
        fake.saves = [saved([day("2026-12-13")])]
        await store.confirmIfDue()
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.count, 3)
        XCTAssertTrue(store.isMarked("2026-12-13"))
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertNil(store.saveLine)
    }

    @MainActor
    func testTapsCollapseIntoOneUndoThatTakesThemAllBack() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.during = {
            store.tapMark("2026-12-14")
            store.tapMark("2026-12-15")
            XCTAssertTrue(store.tapUndoWaits)
            XCTAssertEqual(MyAvailabilityCopy.taps(store.tapUndo, saving: true), "Guardando 3 días…")
        }
        fake.saves = [saved([day("2026-12-13")]), saved([day("2026-12-13"), day("2026-12-14"), day("2026-12-15")])]
        store.tapMark("2026-12-13")
        XCTAssertEqual(MyAvailabilityCopy.taps(store.tapUndo, saving: true), "Guardando el 13 de diciembre…")
        await store.tapFlight?.value
        XCTAssertFalse(store.tapUndoWaits, "the six seconds start here")
        XCTAssertEqual(MyAvailabilityCopy.taps(store.tapUndo, saving: false), "3 días marcados")
        fake.saves = [saved([])]
        store.undoTaps()
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-13": .cleared, "2026-12-14": .cleared, "2026-12-15": .cleared]))
        XCTAssertTrue(store.markedDays.isEmpty)
        XCTAssertTrue(store.tapUndo.isEmpty)
    }

    @MainActor
    func testQuitarOnASavedDaySavesAndUndoingBringsItsReasonBack() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        store.mark(["2026-12-20"])
        XCTAssertFalse(store.tapRemove("2026-12-20"), "never saved: nothing to take off the server")
        fake.saves = [saved([])]
        XCTAssertTrue(store.tapRemove("2026-12-13"))
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies, [MyAvailabilityBody.of(["2026-12-13": .cleared])])
        XCTAssertEqual(MyAvailabilityCopy.taps(store.tapUndo, saving: false), "Quitaste el 13 de diciembre")
        fake.saves = [saved([day("2026-12-13", "Viaje")])]
        store.undoTaps()
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-13": .marked(.set("Viaje"))]))
        XCTAssertEqual(store.shown("2026-12-13"), "Viaje")
    }

    /// «Quitar», a tap on the same day and «Deshacer»: the day as it was before the first of them.
    @MainActor
    func testADayTappedTwiceGoesBackToBeforeTheFirst() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        fake.saves = [saved([])]
        store.tapRemove("2026-12-13")
        await store.tapFlight?.value
        fake.saves = [saved([day("2026-12-13")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.shown("2026-12-13"), "")
        XCTAssertEqual(store.tapUndo, [MyAvailabilityTap(date: "2026-12-13", was: "Viaje", marked: true)])
        XCTAssertEqual(MyAvailabilityCopy.taps(store.tapUndo, saving: false), "Marcaste el 13 de diciembre")
        fake.saves = [saved([day("2026-12-13", "Viaje")])]
        store.undoTaps()
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-13": .marked(.set("Viaje"))]))
        XCTAssertEqual(store.shown("2026-12-13"), "Viaje")
        XCTAssertTrue(store.pending.isEmpty)
    }

    /// The second tap made before the first one's answer.
    @MainActor
    func testADayTappedTwiceInOneFlightKeepsItsReasonToo() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        fake.during = { store.tapMark("2026-12-13") }
        fake.saves = [saved([]), saved([day("2026-12-13")])]
        store.tapRemove("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.tapUndo.map(\.was), ["Viaje"])
        fake.saves = [saved([day("2026-12-13", "Viaje")])]
        store.undoTaps()
        await store.tapFlight?.value
        XCTAssertEqual(store.shown("2026-12-13"), "Viaje")
    }

    @MainActor
    func testADayPutBackByHandHasNothingToUndo() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.saves = [saved([day("2026-12-13")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.tapUndo.count, 1)
        fake.saves = [saved([])]
        store.tapRemove("2026-12-13")
        await store.tapFlight?.value
        XCTAssertFalse(store.isMarked("2026-12-13"))
        XCTAssertTrue(store.tapUndo.isEmpty)
    }

    /// A day the person serves: taking the mark off saves, and putting it back would tell the admins again.
    @MainActor
    func testQuitarOnADayThatAsksSavesAndOffersNoUndo() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje"), day("2026-12-20")])
        fake.saves = [saved([day("2026-12-13", "Viaje")]), saved([])]
        store.tapRemove("2026-12-20")
        await store.tapFlight?.value
        XCTAssertTrue(store.tapRemove("2026-12-13", offersUndo: false))
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.last, MyAvailabilityBody.of(["2026-12-13": .cleared]))
        XCTAssertEqual(store.tapUndo.map(\.date), ["2026-12-20"], "only the day that does not ask")
        store.undoTaps()
        XCTAssertFalse(store.isMarked("2026-12-13"))
        await store.tapFlight?.value
    }

    /// The day was already marked elsewhere, with a reason: taking the mark back would erase it.
    @MainActor
    func testAnUndoNeverErasesAReasonWrittenElsewhere() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.saves = [saved([day("2026-12-13", "Boda")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertTrue(store.tapUndo.isEmpty)
        // Undone before the answer that brings the reason: the day stays, and nothing else is sent.
        fake.during = { store.undoTaps() }
        fake.saves = [saved([day("2026-12-13", "Boda"), day("2026-12-14", "Cita")])]
        store.tapMark("2026-12-14")
        await store.tapFlight?.value
        XCTAssertEqual(fake.bodies.count, 2)
        XCTAssertEqual(store.shown("2026-12-14"), "Cita")
        XCTAssertTrue(store.pending.isEmpty)
    }

    @MainActor
    func testAFailedTapLeavesTheNextOnesUndo() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.during = { store.tapMark("2026-12-14") }
        fake.saves = [.busy, saved([day("2026-12-14")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(store.tapUndo, [MyAvailabilityTap(date: "2026-12-14", was: nil)])
        XCTAssertEqual(store.markedDays, ["2026-12-14"])
    }

    @MainActor
    func testATapLeavesAnEarlierNoticeUntilItHasSomethingNew() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        fake.reads = [read([day("2026-12-21")])]
        await store.read()
        let notice = try XCTUnwrap(store.mergeNotice)
        fake.saves = [saved([day("2026-12-13"), day("2026-12-21")])]
        store.tapMark("2026-12-13")
        await store.tapFlight?.value
        XCTAssertEqual(store.mergeNotice, notice)
        fake.saves = [saved([day("2026-12-13"), day("2026-12-14"), day("2026-12-21"), day("2026-12-22")])]
        store.tapMark("2026-12-14")
        await store.tapFlight?.value
        XCTAssertEqual(store.mergeNotice, MyAvailabilityCopy.merged(["2026-12-22"], afterSave: true))
    }

    /// Marking a day one serves on writes to the admins at once, so that day asks first.
    func testOnlyADayWithoutTheirServiceIsMarkedByATap() {
        func service(_ date: String, seated: Bool) -> AppService {
            AppService(
                id: "\(date)-\(seated)", kind: .sunday, date: date, time: nil, title: "Domingo", worshipNight: false,
                seated: seated, mySeats: [], sections: [], songs: [], teamNotes: nil, pastorMessage: nil
            )
        }
        func asks(_ tones: [String], _ services: [AppService] = []) -> Bool {
            MyAvailabilityTapRule.asks("2026-12-13", tones: tones, services: services)
        }
        XCTAssertFalse(asks([]))
        XCTAssertFalse(asks(["jovenes"]))
        XCTAssertTrue(asks(["sun"]), "a service this phone knows nothing about")
        XCTAssertTrue(asks(["sun"], [service("2026-12-20", seated: false)]))
        XCTAssertFalse(asks(["sun"], [service("2026-12-13", seated: false)]), "they do not serve that day")
        XCTAssertTrue(asks(["sun", "jovenes"], [service("2026-12-13", seated: false), service("2026-12-13", seated: true)]))
    }

    @MainActor
    func testAKeepIsPrunedByAReadThatMarksTheDay() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        fake.reads = [read([day("2026-12-10", "Lo puso un admin de Kids")])]
        await store.read()
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertEqual(store.mergeNotice, nil)
    }

    @MainActor
    func testARefusalKeepsEveryEditAndIsNotALock() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        fake.saves = [.busy]
        await store.save()
        XCTAssertEqual(store.saveLine, .notSaved)
        XCTAssertFalse(store.locked)
        XCTAssertTrue(store.sent.isEmpty)
        XCTAssertEqual(store.pendingCount, 1)
        XCTAssertTrue(store.canSave)
        XCTAssertEqual(fake.bodies.count, 1)
    }

    @MainActor
    func testSignOutDuringTheFlightResetsAndSendsNoRepeat() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        fake.during = { store.reset() }
        fake.saves = [.unknown]
        await store.save()
        XCTAssertEqual(fake.bodies.count, 1)
        XCTAssertFalse(store.locked)
        XCTAssertTrue(store.pending.isEmpty)
        XCTAssertEqual(store.phase, .idle)
        XCTAssertNil(store.owner)
    }

    @MainActor
    func testASaveUnderAnotherMemberIsRefused() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        fake.member = "m2"
        await store.save()
        XCTAssertTrue(fake.bodies.isEmpty)
    }

    @MainActor
    func testAllPastPendingSendsNothing() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [])
        store.mark(["2026-12-10"])
        fake.now = fake.now.addingTimeInterval(3 * 86_400) // 2026-12-11
        await store.save()
        XCTAssertTrue(fake.bodies.isEmpty)
        XCTAssertEqual(store.notes, [MyAvailabilityCopy.pastDropped(1)])
        XCTAssertTrue(store.pending.isEmpty)
    }

    @MainActor
    func testAFailedRefreshKeepsTheContentAndAllowsSaving() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13")])
        fake.reads = [.failed]
        await store.read()
        XCTAssertEqual(store.phase, .ready)
        XCTAssertTrue(store.stale)
        store.mark(["2026-12-10"])
        XCTAssertTrue(store.canSave)
    }

    @MainActor
    func testAFailedFirstReadIsNoData() async throws {
        let fake = Fake()
        fake.reads = [.failed]
        let store = MyAvailabilityStore(calls: fake.calls)
        await store.read()
        XCTAssertEqual(store.phase, .failed)
        XCTAssertEqual(store.summary, .unknown)
    }

    @MainActor
    func testASeriesWritesItsReasonOnlyOnNewDays() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-13", "Viaje")])
        let undo = store.markSeries(["2026-12-13", "2026-12-20"], reason: "Turno")
        XCTAssertEqual(undo.count, 1)
        XCTAssertNil(store.pending["2026-12-13"])
        XCTAssertEqual(store.pending["2026-12-20"], .marked(.set("Turno")))
    }

    @MainActor
    func testThePastIsNotEditable() async throws {
        let fake = Fake()
        let store = try await loaded(fake, [day("2026-12-01")])
        XCTAssertFalse(store.canEdit("2026-12-07"))
        XCTAssertTrue(store.canEdit("2026-12-08"))
        XCTAssertFalse(store.canEdit("2027-12-09"))
        store.unmark(["2026-12-01"])
        XCTAssertTrue(store.pending.isEmpty)
    }
}
