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

/// MA1 D6 («Quién ya lo vio»): the golden the server suite builds (`native/contract/service-views-bodies.json`),
/// every refusal hidden, and the words.
final class ServiceSeenTests: XCTestCase {
    private var bodies: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("service-views-bodies.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func golden() throws -> ServiceSeenRead {
        guard case .loaded(let read) = ServiceSeenLoad.from(status: 200, data: try json(bodies["answer"])) else {
            XCTFail("the golden answer did not decode")
            throw XCTSkip()
        }
        return read
    }

    func testGoldenDecodes() throws {
        let read = try golden()
        XCTAssertEqual(read.people.map(\.name), ["Anel", "Dan", "Cid"])
        XCTAssertEqual(read.people.map(\.seat), ["Lead · FOH: Console", "Bajo", "BGV"])
        XCTAssertEqual(read.people.map(\.key), ["3d1723c5a3a59267", "6a10d627ca32740f", "06a0d0c876fed311"])
        XCTAssertEqual(read.people[0].seenAt, "2026-12-12T10:00:00.000Z")
        XCTAssertNil(read.people[1].seenAt)
        XCTAssertEqual(read.people.map(\.seen), [true, false, false])
        XCTAssertEqual(read.seenCount, 1)
    }

    func testEmptyDecodes() throws {
        guard case .loaded(let read) = ServiceSeenLoad.from(status: 200, data: try json(bodies["empty"])) else {
            return XCTFail("the empty answer did not decode")
        }
        XCTAssertTrue(read.people.isEmpty)
        XCTAssertEqual(read.seenCount, 0)
    }

    func testEveryRefusalHidesTheSection() throws {
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        XCTAssertEqual(ServiceSeenLoad.from(status: 403, data: try json(errors["forbidden"])), .hidden)
        XCTAssertEqual(ServiceSeenLoad.from(status: 404, data: try json(errors["notFound"])), .hidden)
        XCTAssertEqual(ServiceSeenLoad.from(status: 503, data: try json(errors["unavailable"])), .hidden)
        XCTAssertEqual(ServiceSeenLoad.from(status: 200, data: Data("{\"nope\":1}".utf8)), .hidden)
        XCTAssertEqual(ServiceSeenLoad.from(status: 500, data: Data()), .hidden)
    }

    func testWords() throws {
        let read = try golden()
        XCTAssertEqual(ServiceSeenCopy.count(read), "Lo vieron 1 de 3")
        // 10:00 UTC is 4:00 in Mexico City.
        let mark = ServiceSeenCopy.mark(read.people[0])
        XCTAssertTrue(mark.hasPrefix("Lo abrió el 12 "), mark)
        XCTAssertTrue(mark.hasSuffix(" a las 4:00"), mark)
        XCTAssertFalse(mark.contains("."), mark)
        XCTAssertEqual(ServiceSeenCopy.mark(read.people[1]), "Aún no lo abre")
        // An unreadable instant is «not yet», never a crash or a false «seen».
        let odd = ServiceSeenPerson(key: "k", name: "N", seat: "Bajo", seenAt: "ayer")
        XCTAssertFalse(odd.seen)
        XCTAssertEqual(ServiceSeenCopy.mark(odd), "Aún no lo abre")
    }
}
