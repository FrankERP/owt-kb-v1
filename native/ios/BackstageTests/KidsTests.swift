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

/// Oasis Kids (K1, K2): the golden the server suite builds from the real doors (`native/contract/kids-bodies.json`),
/// the web's own planner view over fixed cases (`native/contract/kids-planner-cases.json`), the tabs (D0, A1), the
/// board's save rules (D4a, A9) and the controller's save loop (a re-read never discards on-screen seats).
@MainActor
final class KidsTests: XCTestCase {
    static func golden<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("kids-bodies.json")) as? [String: Any])
        return try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(all[name], "no \(name)")))
    }

    private func raw(_ name: String) throws -> Data {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("kids-bodies.json")) as? [String: Any])
        return try JSONSerialization.data(withJSONObject: XCTUnwrap(all[name]))
    }

    // MARK: The golden (D1–D4)

    func testTheGoldenDecodes() throws {
        let member = try Self.golden(KidsMemberBody.self, "member")
        XCTAssertTrue(member.canPlan)
        XCTAssertEqual(member.sundays.first?.mine, ["RG Chiquitos"])
        XCTAssertEqual(member.sundays.first?.seats.count, 4)
        XCTAssertNil(member.sundays.first?.seats.first { $0.seat == "medianos" }?.pair)

        let planner = try Self.golden(KidsPlannerBody.self, "planner")
        XCTAssertEqual(planner.sundays.count, 4)
        XCTAssertEqual(planner.pairs.first { $0.id == "Ab1" }?.members.last, .some(nil))
        XCTAssertEqual(planner.pairs.first { $0.id == "Ab1" }?.memberKeys.last, "null:Ab1")

        let proposal = try Self.golden(KidsProposal.self, "proposal")
        XCTAssertEqual(proposal.warnings.last?.memberKey, "null:Ab1")
        XCTAssertTrue(try Self.golden(KidsProposal.self, "exhausted").exhausted)
    }

    func testTheAnswers() throws {
        XCTAssertEqual(KidsAnswers.sunday(status: 200, data: try raw("saved")), .done(KidsSavedState(seats: ["chiquitos": "aB2"], published: true)))
        XCTAssertEqual(KidsAnswers.sunday(status: 409, data: try raw("changed")), .changed(KidsSavedState(seats: ["grandes": "c5"], published: true)))
        XCTAssertEqual(
            KidsAnswers.sunday(status: 400, data: try raw("refused")),
            .refused("Una de esas parejas está retirada. Reactívala en Parejas o elige otra.")
        )
        XCTAssertEqual(KidsAnswers.sunday(status: 400, data: try raw("notSunday")), .refused("Kids solo se planea en domingo."))
        XCTAssertEqual(KidsAnswers.created(status: 201, data: try raw("created")), .done("p-new"))
        XCTAssertEqual(KidsAnswers.created(status: 400, data: try raw("badMember")), .refused("Elige dos personas distintas de Oasis Kids."))
        XCTAssertEqual(KidsAnswers.edited(status: 200, data: try raw("edited")), .done(true))
        XCTAssertEqual(KidsAnswers.away(status: 200, data: try raw("absences")), .done(["2026-12-13", "2026-12-20"]))
        XCTAssertEqual(KidsAnswers.away(status: 409, data: try raw("busy")), .busy("Alguien más está guardando estos días. Intenta de nuevo."))
        XCTAssertEqual(KidsAnswers.sunday(status: 503, data: try raw("unknown")), .unknown)
        XCTAssertEqual(KidsAnswers.sunday(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .notRun)
        XCTAssertEqual(KidsAnswers.sunday(status: 403, data: Data()), .noAccess)
        XCTAssertEqual(KidsAnswers.sunday(status: 200, data: Data("{}".utf8)), .unknown)
        XCTAssertEqual(KidsRead<KidsMemberBody>.from(status: 403, data: Data()), .noAccess)
        XCTAssertEqual(KidsRead<KidsMemberBody>.from(status: 503, data: Data()), .failed)
    }

    func testTheSundayBodySaysWhatItSaw() throws {
        let fresh = KidsSundayBody(seats: ["chiquitos": "aB2"], published: nil, seen: nil)
        let text = String(decoding: try JSONEncoder().encode(fresh), as: UTF8.self)
        XCTAssertTrue(text.contains(#""seen":null"#), text)
        XCTAssertFalse(text.contains("published"), text)
        let publish = KidsSundayBody(seats: [:], published: true, seen: KidsSavedState(seats: [:], published: false))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(publish)) as? [String: Any])
        XCTAssertEqual(object["published"] as? Bool, true)
        XCTAssertNotNil(object["seen"] as? [String: Any])
        let patch = KidsPairPatchBody(active: false)
        XCTAssertEqual(String(decoding: try JSONEncoder().encode(patch), as: UTF8.self), #"{"active":false}"#)
    }

    // MARK: The planner's view (D6, D7, A8)

    func testTheViewMatchesTheWeb() throws {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("kids-planner-cases.json")) as? [String: Any])
        let cases = try XCTUnwrap(all["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 4)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let input = try JSONDecoder().decode(KidsViewInput.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(c["input"])))
            let expected = try JSONDecoder().decode(KidsPlannerView.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(c["view"])))
            let view = KidsPlannerViewBuilder.build(input)
            XCTAssertEqual(view.seats, expected.seats, name)
            XCTAssertEqual(view.bench, expected.bench, name)
            XCTAssertEqual(view.monthLoad, expected.monthLoad, name)
            for p in try XCTUnwrap(c["placements"] as? [[String: Any]]) {
                let seat = try XCTUnwrap(KidsSeat(rawValue: XCTUnwrap(p["seat"] as? String)))
                let pairId = try XCTUnwrap(p["pairId"] as? String)
                let from = (p["from"] as? [String: Any]).flatMap { f in
                    (f["seat"] as? String).flatMap(KidsSeat.init(rawValue:)).map { KidsBenchSeat(date: f["date"] as? String ?? "", seat: $0) }
                }
                let verdict = try XCTUnwrap(p["verdict"] as? [String: Any])
                let seatView = try XCTUnwrap(view.seat(input.sundays[0], seat))
                let got = KidsLabels.canPlace(seatView, pairId: pairId, from: from)
                XCTAssertEqual(got.ok, verdict["ok"] as? Bool, "\(name) \(seat) \(pairId)")
                XCTAssertEqual(got.reason, verdict["reason"] as? String, "\(name) \(seat) \(pairId)")
            }
        }
    }

    func testTheLabelsMatchTheWeb() throws {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("kids-planner-cases.json")) as? [String: Any])
        let labels = try XCTUnwrap(all["labels"] as? [String: Any])
        for b in try XCTUnwrap(labels["blocks"] as? [[String: Any]]) {
            let block = try JSONDecoder().decode(KidsBlock.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(b["block"])))
            XCTAssertEqual(KidsLabels.block(block), b["label"] as? String)
        }
        for o in try XCTUnwrap(labels["overlap"] as? [[String: Any]]) {
            XCTAssertEqual(KidsLabels.overlap(o["names"] as? [String] ?? []), o["label"] as? String)
        }
        for o in try XCTUnwrap(labels["load"] as? [[String: Any]]) {
            XCTAssertEqual(KidsLabels.load(o["count"] as? Int ?? -1), o["label"] as? String)
        }
        for o in try XCTUnwrap(labels["absence"] as? [[String: Any]]) {
            XCTAssertEqual(KidsLabels.absence(o["count"] as? Int ?? -1), o["label"] as? String)
        }
        for o in try XCTUnwrap(labels["monthSeats"] as? [[String: Any]]) {
            let seats = try JSONDecoder().decode([KidsBenchSeat].self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(o["seats"])))
            XCTAssertEqual(KidsLabels.monthSeats(seats), o["label"] as? String)
        }
    }

    // MARK: Tabs (D0, D6, A1, A2)

    private func me(role: String = "member", _ ministries: [String], manages: [String] = []) -> Me {
        Me(id: "m1", name: "Pau", alias: nil, photoUrl: nil, role: role, ministries: ministries, managesMinistries: manages)
    }

    func testTheKidsTab() {
        XCTAssertEqual(MainDestinations.of(me(["kids"])), [.kids])
        XCTAssertEqual(MainDestinations.of(me([], manages: ["kids"])), [.kids])
        XCTAssertEqual(MainDestinations.of(me(["worship"], manages: ["kids"])), [.home, .calendar, .library, .kids])
        XCTAssertEqual(MainDestinations.of(me(["kids"], manages: ["kids"])), [.kids])
        XCTAssertEqual(MainDestinations.of(me([])), [.home])
        XCTAssertEqual(MainDestinations.of(me(["worship", "kids"])), [.home, .calendar, .library, .kids])
        XCTAssertEqual(MainDestinations.of(me(role: "super-admin", [])), [.home, .calendar, .library, .admin, .jovenes, .kids])

        XCTAssertTrue(MainDestinations.kidsOpensPlanner(me(["worship"], manages: ["kids"])))
        XCTAssertFalse(MainDestinations.kidsOpensPlanner(me(["kids"], manages: ["kids"])))
        XCTAssertFalse(MainDestinations.kidsOpensPlanner(me(role: "super-admin", [])))

        XCTAssertEqual(MainDestinations.availabilityTab(in: [.kids]), .kids)
        XCTAssertEqual(MainDestinations.availabilityTab(in: [.jovenes, .kids]), .jovenes)
        XCTAssertEqual(MainDestinations.availabilityTab(in: [.home, .kids, .library]), .home)
    }

    func testMeDecodesManagementAndDefaultsIt() throws {
        let with = #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"],"managesMinistries":["kids"]}"#
        XCTAssertEqual(try JSONDecoder().decode(Me.self, from: Data(with.utf8)).managesMinistries, ["kids"])
        let without = #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"#
        XCTAssertEqual(try JSONDecoder().decode(Me.self, from: Data(without.utf8)).managesMinistries, [])
    }

    /// A2: a profile edit rebuilds `Me` field by field; the Kids tab must not go with it.
    func testAProfileEditKeepsManagement() async throws {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me", .init(
            status: 200,
            json: #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"],"managesMinistries":["kids"]}"#
        ))
        let store = MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600)))
        let model = AppModel(config: AppConfig(origin: "https://owt-backstage.vercel.app"), store: store, transport: transport)
        await model.start()
        model.profileLanded(alias: .some("Anita"), photoUrl: nil)
        guard case .signedIn(let me) = model.phase else { return XCTFail("expected signed in") }
        XCTAssertEqual(me.alias, "Anita")
        XCTAssertEqual(me.managesMinistries, ["kids"])
    }

    // MARK: The board (D4a, A9, A17)

    private func board() throws -> KidsBoard { KidsBoard(try Self.golden(KidsPlannerBody.self, "planner")) }

    func testAnEmptyNeverSavedSundayIsNotDirty() throws {
        var b = try board()
        XCTAssertEqual(b.dirtyDates, [])
        b.choose(date: "2026-12-20", seat: .chiquitos, pairId: "aB2")
        XCTAssertEqual(b.dirtyDates, ["2026-12-20"])
        XCTAssertNil(b.request("2026-12-20").seen)
        b.choose(date: "2026-12-20", seat: .chiquitos, pairId: nil)
        XCTAssertEqual(b.dirtyDates, [], "an emptied never-saved Sunday is skipped, never minted")
        b.choose(date: "2026-12-13", seat: .ensenanza, pairId: nil)
        XCTAssertEqual(b.dirtyDates, ["2026-12-13"], "emptying a SAVED Sunday is a change")
        XCTAssertEqual(b.request("2026-12-13").seen, KidsSavedState(seats: ["ensenanza": "Ab1", "chiquitos": "aB2"], published: true))
        XCTAssertEqual(b.dirtyPublished, ["2026-12-13"])
    }

    func testChangedKeepsTheScreenAndARereadNeverDiscardsIt() throws {
        var b = try board()
        b.choose(date: "2026-12-13", seat: .grandes, pairId: "aB2")
        let shown = b.seats("2026-12-13")
        b.changed("2026-12-13", KidsSavedState(seats: ["grandes": "c5"], published: true))
        XCTAssertEqual(b.seats("2026-12-13"), shown)
        XCTAssertEqual(b.request("2026-12-13").seen, KidsSavedState(seats: ["grandes": "c5"], published: true))
        b.reread(try Self.golden(KidsPlannerBody.self, "planner"), keepScreen: true)
        XCTAssertEqual(b.seats("2026-12-13"), shown)
        XCTAssertTrue(b.isDirty("2026-12-13"))
    }

    func testTheGeneratorsState() throws {
        var b = try board()
        XCTAssertEqual(b.generateRequest(fresh: true), KidsGenerateBody(month: "2026-12", seed: 0, exclude: []))
        let proposal = try Self.golden(KidsProposal.self, "proposal")
        XCTAssertTrue(b.adopt(proposal, fresh: true))
        XCTAssertEqual(b.option, 1)
        XCTAssertEqual(b.seats("2026-12-06"), ["ensenanza": "aB2", "chiquitos": "Ab1"])
        XCTAssertEqual(b.generateRequest(fresh: false), KidsGenerateBody(month: "2026-12", seed: 4, exclude: [proposal.fingerprint!]))
        XCTAssertTrue(b.unfillable.contains(KidsSlot(date: "2026-12-06", seat: .grandes)))
        // No Grandes pair at all: the view's own reason wins over the generator's miss, as on the web's `noteFor`.
        XCTAssertEqual(b.note(b.view, date: "2026-12-06", seat: .grandes), "Sin parejas disponibles para RG Grandes")
        XCTAssertEqual(b.viewInput.worshipAssignments?["2026-12-06"], [proposal.warnings[0].member!, "null:Ab1"])
        XCTAssertFalse(b.adopt(try Self.golden(KidsProposal.self, "exhausted"), fresh: false))
        XCTAssertEqual(b.option, 1)
        XCTAssertEqual(b.generateRequest(fresh: false).seed, 25)
    }

    func testTheExcludeListIsTheLastFifty() throws {
        var b = try board()
        for i in 0..<60 {
            let p = KidsProposal(proposal: [], warnings: [], unfillable: [], seed: i, fingerprint: "f\(i)", exhausted: false)
            b.adopt(p, fresh: i == 0)
        }
        let exclude = b.generateRequest(fresh: false).exclude
        XCTAssertEqual(exclude.count, 50)
        XCTAssertEqual(exclude.first, "f10")
        XCTAssertEqual(exclude.last, "f59")
    }

    // MARK: The save loop (D4a, D5)

    func testTheSaveLoopContinuesAndKeepsTheScreen() async throws {
        let planner = try Self.golden(KidsPlannerBody.self, "planner")
        var sent: [String] = []
        var toasts: [AppToast] = []
        let controller = KidsPlannerController(month: "2026-12")
        controller.attach(.init(
            planner: { _ in .loaded(planner) },
            generate: { _ in .failed },
            saveSunday: { date, body in
                sent.append(date)
                return date == "2026-12-20" ? .unknown : .done(KidsSavedState(seats: body.seats, published: false))
            },
            createPair: { _ in .unknown },
            editPair: { _, _ in .unknown },
            saveAway: { _, _ in .unknown },
            refreshMe: {},
            toast: { toasts.append($0) }
        ))
        await controller.loadIfNeeded()
        controller.choose(date: "2026-12-20", seat: .chiquitos, pairId: "aB2")
        controller.choose(date: "2026-12-27", seat: .chiquitos, pairId: "aB2")
        await controller.save()
        XCTAssertEqual(sent, ["2026-12-20", "2026-12-27"], "a failed Sunday does not stop the rest")
        XCTAssertEqual(controller.board?.dirtyDates, ["2026-12-20"])
        XCTAssertEqual(controller.board?.seats("2026-12-20"), ["chiquitos": "aB2"], "the re-read kept the seats on screen")
        XCTAssertTrue(controller.message?.hasPrefix("No se guardaron 1 domingo(s)") ?? false)
        XCTAssertTrue(toasts.isEmpty)
    }

    // MARK: Publishing

    /// The answer says who was told only for a publish the server confirmed itself.
    func testAPublishSaysWhatItCameTo() async throws {
        let planner = try Self.golden(KidsPlannerBody.self, "planner")
        var answers: [KidsWrite<KidsSavedState>] = []
        var toasts: [AppToast] = []
        let controller = KidsPlannerController(month: "2026-12")
        controller.attach(.init(
            planner: { _ in .loaded(planner) },
            generate: { _ in .failed },
            saveSunday: { _, _ in answers.removeFirst() },
            createPair: { _ in .unknown },
            editPair: { _, _ in .unknown },
            saveAway: { _, _ in .unknown },
            refreshMe: {},
            toast: { toasts.append($0) }
        ))
        await controller.loadIfNeeded()
        let day = "2026-12-20"
        controller.choose(date: day, seat: .chiquitos, pairId: "aB2")
        let told = try XCTUnwrap(controller.board).told(day, today: "2026-12-10")

        answers = [.busy("Espera")]
        var answer = await controller.publish(date: day, next: true, today: "2026-12-10")
        XCTAssertEqual(answer, .stays("Espera"))
        XCTAssertNil(controller.publishing)
        // Lost, and the read that follows does not show it published.
        answers = [.unknown]
        answer = await controller.publish(date: day, next: true, today: "2026-12-10")
        XCTAssertEqual(answer, .stays(KidsCopy.unknown))
        answers = [.done(KidsSavedState(seats: ["chiquitos": "aB2"], published: true))]
        answer = await controller.publish(date: day, next: true, today: "2026-12-10")
        XCTAssertEqual(answer, .landed(told: told))
        answers = [.done(KidsSavedState(seats: ["chiquitos": "aB2"], published: false))]
        answer = await controller.publish(date: day, next: false, today: "2026-12-10")
        XCTAssertEqual(answer, .landed(told: nil))
        XCTAssertTrue(toasts.isEmpty, "the screen that asked says it")
    }

    func testWhoAPublishTells() throws {
        func board(_ members: String, published: Bool = false, seats: String = #"{"chiquitos":"p1","grandes":"p2"}"#) throws -> KidsBoard {
            let json = #"{"month":"2026-12","today":"2026-12-10","sundays":["2026-12-20"],"saved":[{"date":"2026-12-20","published":\#(published),"seats":\#(seats)}],"history":[],"people":[],"pairs":[{"id":"p1","name":"Anel y Beto","room":"chiquitos","active":true,"order":0,"members":["a","b"]},{"id":"p2","name":"Ceci y Anel","room":"grandes","active":true,"order":1,"members":\#(members)}]}"#
            return KidsBoard(try JSONDecoder().decode(KidsPlannerBody.self, from: Data(json.utf8)))
        }
        let day = "2026-12-20"
        XCTAssertEqual(try board(#"["c","a"]"#).told(day, today: "2026-12-10"), 3, "someone in two pairs counts once")
        XCTAssertEqual(try board(#"["c","a"]"#).told(day, today: "2026-12-21"), 0, "a day already past tells nobody")
        XCTAssertNil(try board(#"["c",null]"#).told(day, today: "2026-12-10"), "someone who left: not known here")
        XCTAssertNil(try board(#"["c","a"]"#, published: true).told(day, today: "2026-12-10"))
        XCTAssertNil(try board(#"["c","a"]"#, seats: #"{"chiquitos":"p9"}"#).told(day, today: "2026-12-10"), "a pair the list lacks")
    }

    func testANoAccessAnswerClosesThePlanner() async throws {
        let controller = KidsPlannerController(month: "2026-12")
        var refreshed = false
        controller.attach(.init(
            planner: { _ in .noAccess },
            generate: { _ in .failed },
            saveSunday: { _, _ in .unknown },
            createPair: { _ in .unknown },
            editPair: { _, _ in .unknown },
            saveAway: { _, _ in .unknown },
            refreshMe: { refreshed = true },
            toast: { _ in }
        ))
        await controller.loadIfNeeded()
        XCTAssertEqual(controller.phase, .noAccess)
        XCTAssertTrue(refreshed)
    }

    // MARK: Disponibilidad (D4d)

    func testAVolunteersChangesAreEndStates() {
        var edit = KidsAwayEdit(token: "t", away: ["2026-12-20"])
        XCTAssertFalse(edit.isDirty)
        edit.toggle("2026-12-13")
        edit.toggle("2026-12-20")
        XCTAssertEqual(edit.changes, [KidsAwayChange(date: "2026-12-13", away: true), KidsAwayChange(date: "2026-12-20", away: false)])
        edit.landed(["2026-12-13"])
        XCTAssertFalse(edit.isDirty)
        XCTAssertEqual(edit.upcoming(today: "2026-12-10"), 1)
    }

    func testTheMonthGridIsMondayFirst() {
        let december = KidsMonthGrid.cells("2026-12")
        XCTAssertEqual(december.prefix(2), [nil, "2026-12-01"], "1 December 2026 is a Tuesday")
        XCTAssertEqual(december.last, "2026-12-31")
        XCTAssertEqual(KidsMonthGrid.cells("2027-02").first, "2027-02-01", "1 February 2027 is a Monday")
        XCTAssertEqual(KidsMonthGrid.shift("2026-01", -1), "2025-12")
        XCTAssertEqual(KidsMonthGrid.shift("2026-12", 1), "2027-01")
    }

    /// Since 2026-12-21 a published Kids Sunday tells its people: no words may say «sin aviso».
    func testTheWordsSayWhoHearsAboutASunday() {
        let day = "2026-12-27"
        XCTAssertEqual(KidsCopy.askPublish(day, next: true), "¿Publicar el domingo 27 de diciembre?")
        XCTAssertTrue(KidsCopy.publishNotice(day, next: true, today: "2026-12-23").contains("les llega una notificación"))
        XCTAssertTrue(KidsCopy.publishNotice(day, next: true, today: "2026-12-28").contains("no se avisa a nadie"))
        XCTAssertTrue(KidsCopy.publishNotice(day, next: false, today: "2026-12-23").contains("no se avisa a nadie"))
        for text in [KidsCopy.publishedWarning(1), KidsCopy.publishedWarning(3), KidsCopy.membersChange] {
            XCTAssertFalse(text.contains("sin aviso"), text)
        }
        XCTAssertEqual(KidsCopy.saved(2), "Borradores guardados (2 domingo(s)).")
        XCTAssertEqual(KidsCopy.saved(2, published: true), "Cambios guardados (2 domingo(s)).")
    }
}
