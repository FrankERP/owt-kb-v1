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

private func side(
    _ id: String, date: String = "2026-12-20", kind: AppService.Kind = .sunday, rev: String = "r1",
    people: Int = 1, missing: Int = 0, past: Bool = false, published: Bool = true, lineup: String = "L"
) -> BandSide {
    BandSide(
        id: id, rev: rev, kind: kind, date: date, time: nil, title: "domingo \(date.suffix(2)) dic",
        published: published, past: past,
        band: people > 0 ? [BandSeat(instrument: "Bajo", state: .person, name: "Luis")] : [],
        people: people, missing: missing, lineup: lineup
    )
}

/// N-SV1 («Copiar la banda», «Datos de servicios»): both goldens the server suite builds
/// (`native/contract/band-copy-bodies.json`, `service-integrity-bodies.json`), D5's choosability in both
/// directions, D7's outcomes (unknown → one read → landed / not landed / offline) and D11's subtitles.
final class ServicesExtrasTests: XCTestCase {
    private var band: [String: Any] = [:]
    private var integrity: [String: Any] = [:]

    override func setUpWithError() throws {
        band = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("band-copy-bodies.json")) as? [String: Any])
        integrity = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("service-integrity-bodies.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func answer(_ key: String) throws -> Data {
        try json((band["answers"] as? [String: Any])?[key])
    }

    private func golden() throws -> BandCopyRead {
        guard case .loaded(let read) = BandCopyReadOutcome.from(status: 200, data: try json(band["listAnswer"])) else {
            XCTFail("the golden list did not decode")
            throw XCTSkip()
        }
        return read
    }

    // MARK: The wire

    func testGoldenListDecodes() throws {
        let read = try golden()
        XCTAssertEqual(read.here.id, "sun-1213")
        XCTAssertEqual(read.here.band.map(\.state), [.person, .empty, .missing])
        XCTAssertEqual(read.here.band.first?.name, "Luis")
        XCTAssertNil(read.here.band[2].name)
        XCTAssertEqual(read.others.map(\.id), ["sun-1206", "sat-1219", "special-1224"])
        XCTAssertEqual(read.others[2].kind, .special)
        XCTAssertEqual(read.others[2].time, "19:00")
        XCTAssertFalse(read.others[1].published)
        XCTAssertTrue(read.others[0].past)
        XCTAssertEqual(read.here.bandLine, "Bajo: Luis · Guitarra: persona que ya no existe")
        XCTAssertEqual(read.others[1].bandLine, "Sin banda")
    }

    func testCopyBodyIsTheGolden() throws {
        let body = BandCopyBody(source: .init(id: "sun-1206", rev: "r2"), target: .init(id: "sun-1213", rev: "r1"))
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? NSDictionary)
        XCTAssertEqual(sent, try XCTUnwrap(band["copyBody"] as? NSDictionary))
    }

    func testEveryCopyAnswer() throws {
        XCTAssertEqual(BandCopyOutcome.from(status: 200, data: try answer("copied")), .copied(3))
        XCTAssertEqual(BandCopyOutcome.from(status: 409, data: try answer("changed")), .changed)
        XCTAssertEqual(BandCopyOutcome.from(status: 409, data: try answer("stuck")), .stuck)
        XCTAssertEqual(BandCopyOutcome.from(status: 409, data: try answer("clash")), .clash(["Anel quedaría en Bajo y en BGV."]))
        XCTAssertEqual(BandCopyOutcome.from(status: 409, data: try answer("dangling")), .dangling(1))
        XCTAssertEqual(BandCopyOutcome.from(status: 409, data: try answer("blocked")), .blocked)
        XCTAssertEqual(BandCopyOutcome.from(status: 400, data: try answer("invalid")), .invalid)
        XCTAssertEqual(BandCopyOutcome.from(status: 404, data: try answer("notFound")), .notFound)
        XCTAssertEqual(BandCopyOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(BandCopyOutcome.from(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .unavailable)
        // D7: anything the app cannot read for sure may have landed.
        XCTAssertEqual(BandCopyOutcome.from(status: 500, data: try answer("failed")), .unknown)
        XCTAssertEqual(BandCopyOutcome.from(status: 503, data: Data("<html>".utf8)), .unknown)
        XCTAssertEqual(BandCopyOutcome.from(status: 502, data: Data()), .unknown)
        XCTAssertEqual(BandCopyOutcome.from(status: 429, data: Data()), .unknown)
        XCTAssertEqual(BandCopyOutcome.from(status: 200, data: Data("{}".utf8)), .unknown)
    }

    func testReadAnswers() throws {
        XCTAssertEqual(BandCopyReadOutcome.from(status: 404, data: try answer("notFound")), .notFound)
        XCTAssertEqual(BandCopyReadOutcome.from(status: 409, data: try answer("ambiguous")), .ambiguous)
        XCTAssertEqual(BandCopyReadOutcome.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(BandCopyReadOutcome.from(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .failed)
        XCTAssertEqual(BandCopyReadOutcome.from(status: 200, data: Data("[]".utf8)), .failed)
    }

    // MARK: D5: what can be chosen

    func testGoldenTakeSaysHereOnceAndListsOnlyFutureRows() throws {
        let read = try golden()
        var state = BandCopyState(roleId: "sun-1213")
        state.readLanded(.loaded(read))
        XCTAssertEqual(state.direction, .take)
        XCTAssertEqual(state.rows(read).map(\.id), ["sat-1219", "special-1224"])
        // Here has someone who no longer exists: said once, at the top; no row is choosable.
        XCTAssertEqual(state.hereProblem(read), BandCopyCopy.hereMissing)
        for row in state.rows(read) {
            XCTAssertNil(state.reason(for: row, in: read))
            XCTAssertFalse(state.choosable(row, in: read))
        }
    }

    func testGoldenBringJudgesEachRow() throws {
        let read = try golden()
        var state = BandCopyState(roleId: "sun-1213")
        state.readLanded(.loaded(read))
        state.direction = .bring
        XCTAssertNil(state.hereProblem(read))
        XCTAssertEqual(state.rows(read).map(\.id), ["sun-1206", "sat-1219", "special-1224"])
        // Last Sunday's band onto this one: a past SOURCE is fine.
        XCTAssertNil(state.reason(for: read.others[0], in: read))
        XCTAssertTrue(state.choosable(read.others[0], in: read))
        let pair = state.pair(for: read.others[0], in: read)
        XCTAssertEqual(pair.source.id, "sun-1206")
        XCTAssertEqual(pair.target.id, "sun-1213")
        XCTAssertEqual(state.reason(for: read.others[1], in: read), BandCopyCopy.nothingToCopy)
        XCTAssertEqual(state.reason(for: read.others[2], in: read), BandCopyCopy.missingHere)
    }

    func testTakeRules() {
        let here = side("here", lineup: "A")
        let read = BandCopyRead(here: here, others: [
            side("past", date: "2026-12-06", past: true, lineup: "B"),
            side("same", lineup: "A"),
            side("empty", people: 0, lineup: "C"),
            side("ok", lineup: "D"),
        ])
        var state = BandCopyState(roleId: "here")
        state.readLanded(.loaded(read))
        XCTAssertEqual(state.rows(read).map(\.id), ["same", "empty", "ok"])
        XCTAssertEqual(state.reason(for: read.others[1], in: read), BandCopyCopy.sameBand)
        // An empty TARGET is fine: it receives the band.
        XCTAssertNil(state.reason(for: read.others[2], in: read))
        XCTAssertTrue(state.choosable(read.others[3], in: read))
        // Here with no band: the whole list is unchoosable, said once.
        let bare = BandCopyRead(here: side("here", people: 0, lineup: "Z"), others: read.others)
        XCTAssertEqual(state.hereProblem(bare), BandCopyCopy.hereEmpty)
        XCTAssertFalse(state.choosable(bare.others[3], in: bare))
    }

    func testBringRefusesAPastTargetAndAPastSourceWithAMissingPerson() {
        let read = BandCopyRead(here: side("here", past: true, lineup: "A"), others: [
            side("old", date: "2026-12-06", missing: 1, past: true, lineup: "B"),
            side("new", lineup: "C"),
        ])
        var state = BandCopyState(roleId: "here")
        state.direction = .bring
        XCTAssertEqual(state.reason(for: read.others[0], in: read), BandCopyCopy.missingPast)
        XCTAssertEqual(state.reason(for: read.others[1], in: read), BandCopyCopy.pastDay)
    }

    // MARK: D7: the write

    private func clean() -> (BandCopyState, BandCopyRead) {
        let read = BandCopyRead(here: side("here", rev: "h1", lineup: "A"), others: [side("there", rev: "t1", lineup: "B")])
        var state = BandCopyState(roleId: "here")
        state.readLanded(.loaded(read))
        return (state, read)
    }

    func testTheSheetLocksWhileSending() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertTrue(state.busy)
        XCTAssertFalse(state.choosable(read.others[0], in: read))
        XCTAssertEqual(state.answer(.copied(2), for: pair), .close(copied: 2))
        // Landed: still locked until the sheet closes (the lists read first).
        XCTAssertTrue(state.busy)
        XCTAssertFalse(state.choosable(read.others[0], in: read))
    }

    func testChangedReadsAgain() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertEqual(state.answer(.changed, for: pair), .reread)
        XCTAssertEqual(state.message?.text, BandCopyCopy.changed)
    }

    func testBlockedPairIsNotOfferedUntilNewRevisions() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertEqual(state.answer(.blocked, for: pair), .reread)
        XCTAssertEqual(state.message?.text, BandCopyCopy.blocked)
        // The re-read brings the same revisions: still refused.
        state.beginRead()
        state.readLanded(.loaded(read))
        XCTAssertEqual(state.reason(for: read.others[0], in: read), BandCopyCopy.blockedRow)
        // New revisions: offered again.
        let fresh = BandCopyRead(here: side("here", rev: "h2", lineup: "A"), others: [side("there", rev: "t2", lineup: "B")])
        state.readLanded(.loaded(fresh))
        XCTAssertTrue(state.choosable(fresh.others[0], in: fresh))
    }

    func testStuckIsRefusedToo() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertEqual(state.answer(.stuck, for: pair), .reread)
        XCTAssertEqual(state.message?.tone, .danger)
        XCTAssertFalse(state.choosable(read.others[0], in: read))
    }

    func testClashStaysWithTheServerSentences() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertEqual(state.answer(.clash(["Anel quedaría en Bajo y en BGV."]), for: pair), .stay)
        XCTAssertEqual(state.message?.text, "Anel quedaría en Bajo y en BGV. " + BandCopyCopy.clashFix)
    }

    func testUnknownLandedWhenTheLineupsMatchInOneRead() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        XCTAssertEqual(state.answer(.unknown, for: pair), .settle)
        state.beginRead()
        XCTAssertTrue(state.busy)
        let after = BandCopyRead(here: side("here", rev: "h1", lineup: "A"), others: [side("there", rev: "t9", lineup: "A")])
        XCTAssertTrue(state.settle(.loaded(after), for: pair))
        XCTAssertTrue(state.busy)
    }

    func testUnknownNotLandedOffersNewRevisions() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        _ = state.answer(.unknown, for: pair)
        let after = BandCopyRead(here: side("here", rev: "h3", lineup: "A"), others: [side("there", rev: "t3", lineup: "B")])
        XCTAssertFalse(state.settle(.loaded(after), for: pair))
        XCTAssertEqual(state.message?.text, BandCopyCopy.unconfirmed)
        // A new tap is a NEW request, with the fresh revisions.
        XCTAssertTrue(state.choosable(after.others[0], in: after))
        XCTAssertEqual(state.pair(for: after.others[0], in: after).target.rev, "t3")
    }

    func testUnknownOfflineLocksUntilARead() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        _ = state.answer(.unknown, for: pair)
        XCTAssertFalse(state.settle(.failed, for: pair))
        XCTAssertTrue(state.unsettled)
        XCTAssertEqual(state.message?.text, BandCopyCopy.offline)
        XCTAssertFalse(state.choosable(read.others[0], in: read))
        state.readLanded(.loaded(read))
        XCTAssertTrue(state.choosable(read.others[0], in: read))
    }

    func testFirstReadFailuresHaveTheirOwnState() {
        var state = BandCopyState(roleId: "x")
        state.readLanded(.notFound)
        XCTAssertEqual(state.problem, .notFound)
        state = BandCopyState(roleId: "x")
        state.readLanded(.ambiguous)
        XCTAssertEqual(state.problem, .ambiguous)
        state = BandCopyState(roleId: "x")
        state.readLanded(.failed)
        XCTAssertEqual(state.problem, .failed)
    }

    func testAskedForReadClearsTheMessageAnAnswerReadKeepsIt() {
        var state = clean().0
        let read = clean().1
        let pair = state.pair(for: read.others[0], in: read)
        state.begin(pair)
        _ = state.answer(.changed, for: pair)
        state.beginRead()
        state.readLanded(.loaded(read))
        XCTAssertEqual(state.message?.text, BandCopyCopy.changed)
        state.beginRead(clearing: true)
        state.readLanded(.loaded(read))
        XCTAssertNil(state.message)
    }

    func testLaterFailedReadKeepsTheList() {
        var state = clean().0
        state.readLanded(.failed)
        XCTAssertNotNil(state.read)
        XCTAssertNil(state.problem)
        XCTAssertEqual(state.message?.text, BandCopyCopy.loadFailed)
    }

    func testWords() {
        let source = side("a", date: "2026-12-12", kind: .saturday)
        let target = BandSide(
            id: "b", rev: "r", kind: .sunday, date: "2026-12-13", time: nil, title: "domingo 13 dic",
            published: true, past: false, band: [BandSeat(instrument: "Batería", state: .person, name: "Anel")],
            people: 1, missing: 0, lineup: "x"
        )
        XCTAssertEqual(BandCopyCopy.loses(target), "Domingo 13 dic pierde su banda: Batería: Anel.")
        XCTAssertEqual(BandCopyCopy.confirmTitle(from: source, to: target), "Copiar la banda del domingo 12 dic al domingo 13 dic")
    }

    func testWeeksRunMondayToSunday() {
        let rows = [
            side("sat", date: "2026-12-12", kind: .saturday),
            side("sun", date: "2026-12-13"),
            side("eve", date: "2026-12-24", kind: .special),
            side("sun2", date: "2026-12-27"),
        ]
        XCTAssertEqual(BandCopyWeeks.monday("2026-12-13"), "2026-12-07")
        XCTAssertEqual(BandCopyWeeks.monday("2026-12-07"), "2026-12-07")
        let weeks = BandCopyWeeks.group(rows)
        XCTAssertEqual(weeks.map(\.id), ["2026-12-07", "2026-12-21"])
        XCTAssertEqual(weeks.map { $0.rows.map(\.id) }, [["sat", "sun"], ["eve", "sun2"]])
        XCTAssertEqual(weeks[0].label, "Semana del 7 dic")
    }

    // MARK: «Datos de servicios»

    private func integrityLoad(_ key: String) throws -> IntegrityLoad {
        IntegrityLoad.from(status: 200, data: try json(integrity[key]))
    }

    func testIntegrityGoldens() throws {
        guard case .loaded(let issues) = try integrityLoad("issues") else { return XCTFail("issues did not decode") }
        XCTAssertFalse(issues.clean)
        XCTAssertEqual(issues.total, 2)
        XCTAssertEqual(issues.summary, "2 problemas")
        XCTAssertEqual(issues.general.first?.ids, ["sun-a", "sun-b"])
        XCTAssertNil(issues.general.first?.brokenRefs)
        XCTAssertEqual(issues.inServices.first?.service.id, "sun-1213")
        XCTAssertEqual(issues.inServices.first?.service.kind, .sunday)
        XCTAssertEqual(issues.inServices.first?.entries.first?.brokenRefs, 1)

        guard case .loaded(let clean) = try integrityLoad("clean") else { return XCTFail("clean did not decode") }
        XCTAssertTrue(clean.clean)
        XCTAssertEqual(IntegrityCopy.subtitle(.loaded(clean)), "Todo en orden")

        guard case .loaded(let incomplete) = try integrityLoad("incomplete") else { return XCTFail("incomplete did not decode") }
        XCTAssertTrue(incomplete.incomplete)
        XCTAssertEqual(IntegrityCopy.subtitle(.loaded(incomplete)), "1 problema · puede haber más")
    }

    func testIntegrityFailureIsNeverClean() {
        XCTAssertEqual(IntegrityLoad.from(status: 503, data: Data(#"{"error":"temporarily_unavailable"}"#.utf8)), .failed)
        XCTAssertEqual(IntegrityLoad.from(status: 200, data: Data("{}".utf8)), .failed)
        XCTAssertEqual(IntegrityLoad.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(IntegrityCopy.subtitle(.failed), "No se pudo revisar")
        XCTAssertEqual(IntegrityCopy.subtitle(nil), "Revisando…")
        XCTAssertEqual(IntegrityCopy.brokenRefs(2), "2 referencias a personas que ya no existen")
    }

    // MARK: Admin's «Opciones de servicios» fold

    /// The closed row warns only for what its rows flag: an unfinished «Generar mes» and integrity
    /// problems; a clean, failed, forbidden or unfinished read leaves the plain subtitle.
    func testOptionsFoldWarnsOnlyForWhatNeedsALook() throws {
        let issues = try integrityLoad("issues")
        let clean = try integrityLoad("clean")
        XCTAssertNil(AdminOptionsCopy.attention(generatePending: false, integrity: clean))
        XCTAssertNil(AdminOptionsCopy.attention(generatePending: false, integrity: nil))
        XCTAssertNil(AdminOptionsCopy.attention(generatePending: false, integrity: .failed))
        XCTAssertNil(AdminOptionsCopy.attention(generatePending: false, integrity: .forbidden))
        XCTAssertEqual(AdminOptionsCopy.attention(generatePending: false, integrity: issues), "Datos de servicios con avisos")
        XCTAssertEqual(AdminOptionsCopy.attention(generatePending: true, integrity: clean), "Creación sin terminar")
        XCTAssertEqual(
            AdminOptionsCopy.attention(generatePending: true, integrity: issues),
            "Creación sin terminar · Datos de servicios con avisos"
        )
    }
}
