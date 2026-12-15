import XCTest
@testable import Backstage

/// The contract body lives beside the server test that builds it (`native/contract/year-summary-bodies.json`).
private func contractFixture(_ name: String) throws -> Data {
    let native = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // BackstageTests
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // native
    return try Data(contentsOf: native.appendingPathComponent("contract").appendingPathComponent(name))
}

final class YearSummaryTests: XCTestCase {
    private var bodies: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("year-summary-bodies.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func loaded(_ key: String) throws -> YearSummary {
        guard case .loaded(let year) = YearSummaryLoad.from(status: 200, data: try json(bodies[key])) else {
            XCTFail("\(key) did not decode")
            throw XCTSkip()
        }
        return year
    }

    func testTheAnswerDecodes() throws {
        let year = try loaded("answer")
        XCTAssertEqual(year.year, 2026)
        XCTAssertEqual(year.services, 3)
        XCTAssertEqual(year.songs.first?.title, "Gracia sublime")
        XCTAssertEqual(year.seats.map(\.label), ["Lead", "Voces", "Instrumentos", "Cabina"])
        XCTAssertEqual(year.servicesByMonth.count, 12)
        XCTAssertNotNil(year.countingNote)
        let app = try XCTUnwrap(year.app)
        XCTAssertEqual(YearSummaryCopy.entered(app), "12 de 20 entraron este mes")
        XCTAssertEqual(YearSummaryCopy.avisosRead(app.avisos), "75% de los avisos se leyeron")
        XCTAssertEqual(YearSummaryCopy.medianWait(app.medianReadWords), "2 h tardan en abrir un aviso, a la mitad")
    }

    func testAFailedActivityReadStillShowsTheYear() throws {
        let year = try loaded("answerWithoutApp")
        XCTAssertNil(year.app)
        XCTAssertNil(year.countingNote)
        XCTAssertTrue(year.songs.isEmpty)
    }

    func testErrorsMapToTheirStates() throws {
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        XCTAssertEqual(YearSummaryLoad.from(status: 403, data: try json(errors["forbidden"])), .forbidden)
        XCTAssertEqual(YearSummaryLoad.from(status: 404, data: try json(errors["notFound"])), .notOpen)
        XCTAssertEqual(YearSummaryLoad.from(status: 503, data: try json(errors["unavailable"])), .failed)
        XCTAssertEqual(YearSummaryLoad.from(status: 200, data: Data("{}".utf8)), .failed)
    }

    func testNoAvisosSaysNothing() {
        XCTAssertNil(YearSummaryCopy.avisosRead(nil))
        XCTAssertNil(YearSummaryCopy.avisosRead(YearAvisos(total: 0, read: 0)))
        XCTAssertNil(YearSummaryCopy.medianWait(nil))
        XCTAssertEqual(YearSummaryCopy.times(1), "1 vez")
        XCTAssertEqual(YearSummaryCopy.serviceCount(1), "1 servicio")
    }
}
