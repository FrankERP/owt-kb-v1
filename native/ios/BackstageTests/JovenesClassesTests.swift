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

/// J2b («Clases del grupo»): the golden the server suite builds from the real doors
/// (`native/contract/jovenes-classes-bodies.json`), the web's own checks and «Nuevo libro» rows over fixed cases
/// (`native/contract/jovenes-classes-cases.json`), the wire the phone sends, D5's answers and the book's run (A2).
final class JovenesClassesTests: XCTestCase {
    private var bodies: [String: Any] = [:]
    private var cases: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-classes-bodies.json")) as? [String: Any])
        cases = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-classes-cases.json")) as? [String: Any])
    }

    private func entry(_ name: String) throws -> (status: Int, data: Data) {
        let e = try XCTUnwrap(bodies[name] as? [String: Any], "no \(name) in the golden")
        return (try XCTUnwrap(e["status"] as? Int), try JSONSerialization.data(withJSONObject: XCTUnwrap(e["body"])))
    }

    /// The golden's classes body, for the snapshots too.
    static func goldenClasses() throws -> ClassesBody {
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("jovenes-classes-bodies.json")) as? [String: Any])
        let e = try XCTUnwrap(all["classes"] as? [String: Any])
        return try JSONDecoder().decode(ClassesBody.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(e["body"])))
    }

    private func classes() throws -> ClassesBody {
        let e = try entry("classes")
        guard case .loaded(let body) = PlannerRead<ClassesBody>.from(status: e.status, data: e.data) else {
            XCTFail("the golden classes body did not decode")
            throw XCTSkip("no body")
        }
        return body
    }

    // MARK: The reads (D1, D3)

    func testTheClassesBodyDecodes() throws {
        let body = try classes()
        XCTAssertEqual(body.today, "2026-12-10")
        XCTAssertEqual(body.group, "otro-nivel")
        XCTAssertEqual(body.groupName, "Otro Nivel")
        XCTAssertEqual(body.groups.map(\.monogram), ["ON", "IN", "EM", "AD", "GU"])
        let roster = try XCTUnwrap(body.rosters.first)
        XCTAssertEqual(roster.series, "Romanos")
        XCTAssertEqual(ClassesCopy.held(roster.held, of: roster.total), "1 de 4 clases hechas")
        XCTAssertEqual(roster.past.map(\.title), ["Cap 1"])
        XCTAssertEqual(roster.months.map(\.month), ["2026-12", "2027-01"])
        XCTAssertEqual(roster.months.first?.label, "diciembre de 2026")
        XCTAssertEqual(roster.all.count, 5)
        let held = try XCTUnwrap(roster.past.first)
        XCTAssertTrue(held.done)
        XCTAssertFalse(held.open)
        XCTAssertEqual(held.responsable?.mine, true)
        let first = try XCTUnwrap(roster.months.first?.classes.first)
        XCTAssertTrue(first.open)
        XCTAssertEqual(first.track, .libro)
        XCTAssertEqual(first.awayNames, ["Anel"])
        XCTAssertEqual(first.form.responsable.storedName, "Anel")
        XCTAssertNotNil(first.form.responsable.member)
        XCTAssertNil(first.form.responsable.name)
        let gap = try XCTUnwrap(roster.months.first?.classes.dropFirst().first)
        XCTAssertTrue(gap.isGap)
        XCTAssertEqual(gap.heading, "No hubo clase")
        XCTAssertNil(gap.responsable)
        XCTAssertFalse(gap.published)
        // The group's people; their marked days reach this admin (D2).
        let anel = try XCTUnwrap(body.pickerPeople.first { $0.name == "Anel" })
        XCTAssertTrue(anel.isAway(on: "2026-12-15"))
        XCTAssertEqual(anel.groups, ["otro-nivel"])
        XCTAssertEqual(body.personName(anel.token), "Anel")
        XCTAssertEqual(body.newClass.series, "")
        XCTAssertEqual(body.newClass.time, "11:40")
        XCTAssertEqual(body.newBook.rotation, [ClassPick.nobody])
        XCTAssertEqual(body.newBook.count, 10)
    }

    func testTheRosterOnScreen() throws {
        let body = try classes()
        XCTAssertEqual(body.roster(nil)?.series, "Romanos")
        XCTAssertEqual(body.roster("Romanos")?.series, "Romanos")
        XCTAssertEqual(body.roster("Ya no existe")?.series, "Romanos", "a picked roster that went falls back to the first")
    }

    func testSwapCandidatesAreTheRostersOtherOpenClasses() throws {
        let roster = try XCTUnwrap(try classes().rosters.first)
        let first = try XCTUnwrap(roster.months.first?.classes.first)
        XCTAssertEqual(ClassesChecks.swapCandidates(roster, first).map(\.title), ["Cap 3", "Cap 4"])
        let held = try XCTUnwrap(roster.past.first)
        XCTAssertFalse(ClassesChecks.swapCandidates(roster, held).contains { $0.token == held.token })
    }

    func testTheShiftPreviewDecodes() throws {
        let e = try entry("shiftPreview")
        guard case .loaded(let p) = ClassesAnswer.preview(status: e.status, data: e.data) else { return XCTFail("no preview") }
        XCTAssertEqual(p.rev, "rev-1")
        XCTAssertEqual(p.moves.map(\.title), ["Cap 2", "Cap 3", "Cap 4"])
        XCTAssertEqual(p.moves.first?.to, "2026-12-29", "the «No hubo clase» date is skipped")
        XCTAssertEqual(p.collisions, ["2026-12-29"])
        XCTAssertFalse(p.marker.isEmpty)
        XCTAssertEqual(
            ClassesCopy.shiftLead(anchor: "2026-12-15", moves: 3),
            "El martes 15 de diciembre queda como «No hubo clase» (solo lo ven los líderes), y estas 3 clases se mueven una semana, cada una con su responsable:"
        )
        XCTAssertEqual(ClassesCopy.collisions(p.collisions), "Ojo: martes 29 de diciembre ya tiene otra reunión del grupo.")
        XCTAssertNil(ClassesCopy.collisions([]))
    }

    func testReadRefusals() throws {
        let e = try entry("notPlannable")
        XCTAssertEqual(PlannerRead<ClassesBody>.from(status: e.status, data: e.data), .notAllowed("No planeas las clases de este grupo."))
        let invalid = Data(#"{"ok":false,"error":"invalid_shift","message":"Esta clase ya no se puede recorrer."}"#.utf8)
        XCTAssertEqual(ClassesAnswer.preview(status: 400, data: invalid), .notAllowed("Esta clase ya no se puede recorrer."))
        XCTAssertEqual(ClassesAnswer.preview(status: 404, data: Data(#"{"error":"gone"}"#.utf8)), .gone)
        XCTAssertEqual(ClassesAnswer.preview(status: 503, data: Data()), .failed)
    }

    // MARK: The answers (D5)

    func testWriteAnswers() throws {
        var e = try entry("saved")
        XCTAssertEqual(ClassesAnswer.write(status: e.status, data: e.data), .saved(rev: "rev-new"))
        e = try entry("shiftDone")
        XCTAssertEqual(ClassesAnswer.write(status: e.status, data: e.data), .refused(ClassesCopy.shiftDone), "a held later class stays on the preview")
        e = try entry("shiftChanged")
        XCTAssertEqual(ClassesAnswer.write(status: e.status, data: e.data), .stale)
        e = try entry("notPlannable")
        XCTAssertEqual(ClassesAnswer.write(status: e.status, data: e.data), .notAllowed("No planeas las clases de este grupo."))
        XCTAssertEqual(ClassesAnswer.write(status: 409, data: Data(#"{"error":"stale"}"#.utf8)), .stale)
    }

    func testBookAnswers() throws {
        var e = try entry("bookFull")
        XCTAssertEqual(BookAnswer.from(status: e.status, data: e.data), .progress(created: 12))
        e = try entry("bookPartial")
        XCTAssertEqual(BookAnswer.from(status: e.status, data: e.data), .stopped(created: 1, message: "El lugar es demasiado largo o tiene saltos de línea."))
        e = try entry("bookInvalid")
        XCTAssertEqual(BookAnswer.from(status: e.status, data: e.data), .refused("Escribe el nombre del libro."))
        XCTAssertEqual(BookAnswer.from(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .notRun)
        XCTAssertEqual(BookAnswer.from(status: 503, data: Data(#"{"error":"unknown"}"#.utf8)), .unknown)
        XCTAssertEqual(BookAnswer.from(status: 403, data: Data(#"{"error":"forbidden"}"#.utf8)), .noAccess)
        XCTAssertEqual(BookAnswer.from(status: 404, data: Data()), .noAccess)
        XCTAssertEqual(BookAnswer.from(status: 200, data: Data(#"{"ok":true}"#.utf8)), .unknown, "an ok with no count is not progress")
        XCTAssertEqual(BookAnswer.from(status: 500, data: Data()), .unknown)
    }

    func testSheetEnds() {
        XCTAssertEqual(ClassesEnd.sheet(.saved(rev: "r"), created: true, deleting: false), .close(toast: .good("Clase creada"), month: nil))
        XCTAssertEqual(ClassesEnd.sheet(.saved(rev: "r"), created: false, deleting: false), .close(toast: .good("Clase guardada"), month: nil))
        XCTAssertEqual(ClassesEnd.sheet(.saved(rev: nil), created: false, deleting: true), .close(toast: .good("Clase borrada"), month: nil))
        XCTAssertEqual(
            ClassesEnd.sheet(.saved(rev: "r"), created: true, deleting: false, published: false),
            .close(toast: .good("Clase guardada como borrador: todavía no la ve nadie"), month: nil)
        )
        XCTAssertEqual(ClassesEnd.sheet(.stale, created: false, deleting: false), .close(toast: .bad(ClassesCopy.stale), month: nil))
        XCTAssertEqual(ClassesEnd.sheet(.refused("x"), created: true, deleting: false), .stay("x"))
        XCTAssertEqual(ClassesEnd.sheet(.unknown, created: true, deleting: false), .frozen(PlannerCopy.unknownCreate))
        XCTAssertEqual(ClassesEnd.sheet(.unknown, created: false, deleting: false), .settled(PlannerCopy.unknownEdit))
        XCTAssertEqual(ClassesEnd.sheet(.unknown, created: false, deleting: true), .settled(PlannerCopy.unknownEdit))
        XCTAssertEqual(ClassesEnd.sheet(.noAccess, created: true, deleting: false), .lost)
        // «Recorrer» / «Cambiar con…»: words stay; a changed roster or a lost answer closes and reads, never repeats.
        XCTAssertEqual(ClassesEnd.action(.saved(rev: nil), success: ClassesCopy.shifted), .close(toast: .good("Rol recorrido una semana"), month: nil))
        XCTAssertEqual(ClassesEnd.action(.refused(ClassesCopy.shiftDone), success: ""), .stay(ClassesCopy.shiftDone))
        XCTAssertEqual(ClassesEnd.action(.stale, success: ""), .close(toast: .bad(ClassesCopy.shiftChanged), month: nil))
        XCTAssertEqual(ClassesEnd.action(.unknown, success: ""), .close(toast: .bad(ClassesCopy.unknownWrite), month: nil))
        XCTAssertEqual(ClassesEnd.action(.notRun, success: ""), .stay(PlannerCopy.notRun))
        XCTAssertEqual(ClassesEnd.action(.noAccess, success: ""), .lost)
    }

    // MARK: «Nuevo libro»'s run (A2–A4): only an untouched run may unfreeze

    private func run(_ n: Int) -> BookRun { BookRun(tokens: (0..<n).map { _ in UUID().uuidString.lowercased() }) }

    func testABookRunsChunkByChunkToTheEnd() {
        var r = run(25)
        XCTAssertEqual(r.land(.progress(created: 10)), .next(from: 10))
        XCTAssertEqual(r.land(.progress(created: 20)), .next(from: 20))
        XCTAssertEqual(r.land(.progress(created: 25)), .finished(25))
        XCTAssertEqual(r.created, 25)
    }

    func testARefusalBeforeAnyRowUnfreezes() {
        var r = run(5)
        XCTAssertEqual(r.land(.refused("Escribe el nombre del libro.")), .unfrozen("Escribe el nombre del libro."))
        r = run(5)
        XCTAssertEqual(r.land(.stopped(created: 0, message: "No.")), .unfrozen("No."), "A4: row 0 of the first chunk wrote nothing")
        r = run(5)
        XCTAssertEqual(r.land(.notRun), .unfrozen(ClassesCopy.bookNotRun))
    }

    func testAfterARowLandedTheFormStaysFrozen() {
        var r = run(12)
        XCTAssertEqual(r.land(.progress(created: 10)), .next(from: 10))
        XCTAssertEqual(r.land(.stopped(created: 11, message: "No.")), .stopped("Se crearon 11 de 12. No."))
        XCTAssertEqual(r.created, 11)
        XCTAssertEqual(r.land(.refused("Otra cosa.")), .stopped("Se crearon 11 de 12. Otra cosa."))
        XCTAssertEqual(r.land(.notRun), .stopped(ClassesCopy.bookNotRun))
        XCTAssertEqual(r.land(.progress(created: 12)), .finished(12))
    }

    func testAfterALostAnswerNothingUnfreezes() {
        var r = run(5)
        XCTAssertEqual(r.land(.unknown), .stopped(ClassesCopy.bookUnknown))
        XCTAssertTrue(r.sawUnknown)
        XCTAssertEqual(r.created, 0, "the repeat sends the SAME chunk (from 0) with the same tokens")
        XCTAssertEqual(r.land(.refused("x")), .stopped("x"))
        XCTAssertEqual(r.land(.stopped(created: 0, message: "y")), .stopped("Se crearon 0 de 5. y"))
        XCTAssertEqual(r.land(.notRun), .stopped(ClassesCopy.bookNotRun))
        XCTAssertEqual(r.land(.progress(created: 5)), .finished(5), "rows that landed answer already_created and count")
    }

    func testAnAnswerThatDoesNotMoveForwardStopsTheLoop() {
        var r = run(25)
        XCTAssertEqual(r.land(.progress(created: 10)), .next(from: 10))
        XCTAssertEqual(r.land(.progress(created: 10)), .stopped(ClassesCopy.bookUnknown), "A3 broken: never send the same chunk forever")
        XCTAssertTrue(r.sawUnknown)
        XCTAssertEqual(r.land(.refused("x")), .stopped("Se crearon 10 de 25. x"), "and it never unfreezes")
    }

    func testABookThatLostAccessStops() {
        var r = run(3)
        XCTAssertEqual(r.land(.noAccess), .lost)
    }

    // MARK: The wire (D4)

    private func json(_ value: some Encodable) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    func testTheClassBodiesCarryExactKeys() throws {
        let body = try classes()
        let create = try json(ClassCreateBody(token: "A1000000-0000-4000-8000-0000000000AA", form: body.newClass))
        XCTAssertEqual(Set(create.keys), ["token", "form"])
        XCTAssertEqual(create["token"] as? String, "a1000000-0000-4000-8000-0000000000aa")
        let form = try XCTUnwrap(create["form"] as? [String: Any])
        XCTAssertEqual(Set(form.keys), ["group", "series", "date", "time", "place", "title", "track", "done", "responsable", "notes", "published"])
        let r = try XCTUnwrap(form["responsable"] as? [String: Any])
        XCTAssertEqual(Set(r.keys), ["member", "name", "storedName"], "null keys are sent, not dropped")
        XCTAssertTrue(r["member"] is NSNull)

        let card = try XCTUnwrap(body.rosters.first?.months.first?.classes.first)
        let update = try json(ClassUpdateBody(rev: "rev-1", seenDate: card.date, form: card.form))
        XCTAssertEqual(Set(update.keys), ["rev", "seenDate", "form"])
        let done = try json(ClassDoneBody(rev: "rev-1", seenDate: card.date, done: true))
        XCTAssertEqual(Set(done.keys), ["rev", "seenDate", "done"])
        let shift = try json(ClassShiftBody(rev: "rev-1", seenDate: card.date, marker: "m", moves: ["a"]))
        XCTAssertEqual(Set(shift.keys), ["rev", "seenDate", "marker", "moves"])
        let swap = try json(ClassSwapBody(rev: "rev-1", seenDate: card.date, with: .init(token: "t", rev: "r", seenDate: "2026-12-29")))
        XCTAssertEqual(Set(swap.keys), ["rev", "seenDate", "with"])
        XCTAssertEqual(Set(try XCTUnwrap(swap["with"] as? [String: Any]).keys), ["token", "rev", "seenDate"])

        var book = body.newBook
        book.series = "Romanos"
        book.rotation = [ClassPick(member: nil, name: "Todos"), .nobody]
        let chunk = try json(BookChunkBody(form: book, tokens: ["a", "b"], from: 0))
        XCTAssertEqual(Set(chunk.keys), ["form", "tokens", "from"])
        let sent = try XCTUnwrap(chunk["form"] as? [String: Any])
        let picks = try XCTUnwrap(sent["rotation"] as? [[String: Any]])
        XCTAssertEqual(picks.map { Set($0.keys) }, [["member", "name"], ["member", "name"]])
        XCTAssertEqual(sent["firstChapter"] as? Int, 1)
    }

    // MARK: The web's checks (jovenes-classes-cases.json)

    private func forms<T: Decodable>(_ key: String, type _: T.Type) throws -> [(form: [String: Any], decoded: T?, entry: [String: Any])] {
        let list = try XCTUnwrap(cases[key] as? [[String: Any]])
        return try list.map { e in
            let form = try XCTUnwrap(e["form"] as? [String: Any])
            let decoded = try? JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: form))
            return (form, decoded, e)
        }
    }

    func testClassProblemMatchesTheWeb() throws {
        let all = try forms("classProblem", type: ClassForm.self)
        XCTAssertFalse(all.isEmpty)
        for c in all {
            let form = try XCTUnwrap(c.decoded, "a class case did not decode: \(c.form)")
            XCTAssertEqual(ClassesChecks.classProblem(form), c.entry["problem"] as? String, "\(c.form)")
        }
    }

    func testBookProblemMatchesTheWeb() throws {
        let all = try forms("bookProblem", type: BookForm.self)
        XCTAssertFalse(all.isEmpty)
        for c in all {
            guard let form = c.decoded else {
                // 1.5 chapters: a whole-number field on the phone cannot hold it; the web refuses it as a chapter.
                XCTAssertEqual(c.entry["problem"] as? String, "El primer capítulo debe ser un número.", "\(c.form)")
                continue
            }
            XCTAssertEqual(ClassesChecks.bookProblem(form), c.entry["problem"] as? String, "\(c.form)")
        }
    }

    func testBookRowsMatchTheWeb() throws {
        let all = try forms("bookRows", type: BookForm.self)
        XCTAssertEqual(all.count, 4)
        for c in all {
            let form = try XCTUnwrap(c.decoded)
            let expected = try XCTUnwrap(c.entry["rows"] as? [[String: Any]])
            let rows = ClassesChecks.bookRows(form)
            XCTAssertEqual(rows.count, expected.count)
            for (row, want) in zip(rows, expected) {
                XCTAssertEqual(row.date, want["date"] as? String)
                XCTAssertEqual(row.title, want["title"] as? String)
                XCTAssertEqual(row.published, want["published"] as? Bool)
                XCTAssertEqual(row.time, want["time"] as? String)
                XCTAssertEqual(row.place, want["place"] as? String)
                let r = try XCTUnwrap(want["responsable"] as? [String: Any])
                XCTAssertEqual(row.responsable.member, r["member"] as? String)
                XCTAssertEqual(row.responsable.name, r["name"] as? String)
                XCTAssertEqual(row.track, .libro)
                XCTAssertEqual(row.series, JovenesText.trim(form.series))
            }
        }
    }

    // MARK: Words

    func testWords() {
        XCTAssertEqual(ClassesCopy.held(1, of: 1), "1 de 1 clase hecha")
        XCTAssertEqual(ClassesCopy.booked(1), "1 clase creada")
        XCTAssertEqual(ClassesCopy.booked(10), "10 clases creadas")
        XCTAssertEqual(ClassesCopy.willCreate(1), "Se crearán 1 clase (máximo 60)")
        XCTAssertEqual(ClassesCopy.willCreate(10), "Se crearán 10 clases (máximo 60)")
        XCTAssertEqual(ClassesCopy.empty("Otro Nivel"), "Otro Nivel todavía no tiene clases. Empieza con «Nuevo libro».")
        XCTAssertEqual(ClassTrack.allCases.map(\.label), ["Libro", "Corazón", "No hubo clase"])
        XCTAssertEqual(ClassTrack.sinClase.rawValue, "sin_clase")
    }
}
