import XCTest
@testable import Backstage

/// «Roles del mes» (2026-12-26): what each column shows, what a tap opens and which read stays on screen.
@MainActor
final class MonthRolesTests: XCTestCase {
    nonisolated static let monthJSON = """
    {"today":"2026-12-26","month":"2027-01","services":[
      {"id":"r-03","kind":"sunday","date":"2027-01-03","time":null,"title":"Domingo","published":true,
       "leads":["Anel", "Bruno"],"bgvs":["Carla", "Diego", "Elisa"],"chorus":["Fabián", "Gina", "Héctor"],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-10","kind":"sunday","date":"2027-01-10","time":null,"title":"Domingo","published":true,
       "leads":["Irene", "Julio"],"bgvs":["Kenia", "Leo", "Anel"],"chorus":["Bruno", "Carla", "Gina"],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-16","kind":"saturday","date":"2027-01-16","time":null,"title":"Sábado","published":false,
       "leads":["Diego", "Elisa"],"bgvs":["Héctor", "Irene", "Julio"],"chorus":[],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-17","kind":"sunday","date":"2027-01-17","time":null,"title":"Domingo","published":false,
       "leads":["Gina", "Leo"],"bgvs":["Anel", "Fabián", "Kenia"],"chorus":["Diego", "Elisa", "Julio"],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-22","kind":"special","date":"2027-01-22","time":"19:00","title":"Noche de oración","published":false,
       "leads":["Kenia"],"bgvs":[],"chorus":[],
       "band":[],"booth":[]},
      {"id":"r-23","kind":"saturday","date":"2027-01-23","time":null,"title":"Sábado","published":false,
       "leads":["Carla", "Bruno"],"bgvs":["Leo", "Gina", "Fabián"],"chorus":[],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-24","kind":"sunday","date":"2027-01-24","time":null,"title":"Domingo","published":false,
       "leads":["Kenia", "Héctor"],"bgvs":["Irene", "Diego", "Bruno"],"chorus":["Anel", "Leo", "Fabián"],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]},
      {"id":"r-31","kind":"sunday","date":"2027-01-31","time":null,"title":"Domingo","published":false,
       "leads":["Julio", "Anel"],"bgvs":["Elisa", "Carla", "Héctor"],"chorus":["Irene", "Kenia", "Diego"],
       "band":[{"seat": "Bass", "name": "Mateo"}, {"seat": "Keys", "name": "Nora"}, {"seat": "Drums", "name": "Óscar"}],"booth":[{"seat": "Console", "name": "Paula"}]}
        ]}
    """

    static func january() throws -> MonthRolesResponse {
        try JSONDecoder().decode(MonthRolesResponse.self, from: Data(monthJSON.utf8))
    }

    func testEveryVoiceOfEveryServiceIsThere() throws {
        let month = try Self.january()
        XCTAssertEqual(month.services.count, 8)
        XCTAssertEqual(month.countLine, "2027 · 8 servicios · 6 sin publicar")
        let sunday = month.services[0]
        XCTAssertEqual(MonthRolesColumn.voices.map { $0.lines(of: sunday)?.map(\.name) }, [["Anel", "Bruno"], ["Carla", "Diego", "Elisa"], ["Fabián", "Gina", "Héctor"]])
        XCTAssertEqual(MonthRolesColumn.band.lines(of: sunday)?.first, MonthRolesLine(seat: "Bass", name: "Mateo"))
        XCTAssertEqual(MonthRolesColumn.bgv.spoken(of: sunday), "BGV: Carla, Diego y Elisa")
    }

    /// A Saturday has no Coro, so nobody is missing there; a special's empty seat is «sin asignar».
    func testASaturdayHasNoCoroAndASpecialIsNamed() throws {
        let services = try Self.january().services
        XCTAssertNil(MonthRolesColumn.coro.lines(of: services[2]))
        XCTAssertNil(MonthRolesColumn.coro.spoken(of: services[2]))
        XCTAssertNil(services[2].heading)
        XCTAssertEqual(services[4].heading, "Noche de oración · 19:00")
        XCTAssertEqual(MonthRolesColumn.coro.spoken(of: services[4]), "Coro: sin asignar")
    }

    func testAnUnpublishedServiceOpensItsDraftPageWithItsVoices() throws {
        let draft = try Self.january().services[2].draft
        XCTAssertEqual(draft.id, "r-16")
        XCTAssertEqual(draft.voices.map(\.seat), ["Lead", "BGV"])
        XCTAssertEqual(draft.voices.map(\.names), ["Diego y Elisa", "Héctor, Irene y Julio"])
    }

    /// One service this build cannot read never empties the month.
    func testAServiceItCannotReadIsLeftOut() throws {
        let json = Self.monthJSON.replacingOccurrences(of: "\"id\":\"r-10\"", with: "\"id\":7")
        let month = try JSONDecoder().decode(MonthRolesResponse.self, from: Data(json.utf8))
        XCTAssertEqual(month.services.count, 7)
    }

    func testItOpensOnTheMonthBeingPrepared() {
        let draft = { (date: String) in DraftService(id: date, kind: .sunday, date: date, time: nil, title: "Domingo", leads: []) }
        XCTAssertEqual(MonthRolesController.start(drafts: [draft("2027-02-07"), draft("2027-01-03")], today: "2026-12-26"), "2027-01")
        XCTAssertEqual(MonthRolesController.start(drafts: [], today: "2026-12-26"), "2026-12")
        XCTAssertEqual(MonthRolesController.start(drafts: nil, today: "2026-12-26"), "2026-12")
    }

    private func empty(_ month: String) -> MonthRolesResponse { MonthRolesResponse(today: "2026-12-26", month: month, services: []) }

    func testAFailedReadKeepsTheMonthOnScreen() async {
        let c = MonthRolesController(month: "2027-01")
        await c.reload(read: { _ in .failed("Sin conexión") })
        XCTAssertEqual(c.phase, .failed("Sin conexión"), "nothing was on screen")
        await c.reload(read: { .loaded(self.empty($0)) })
        var said: [String] = []
        await c.reload(read: { _ in .failed("Sin conexión") }, failed: { said.append($0) })
        XCTAssertEqual(c.phase, .loaded(empty("2027-01")))
        XCTAssertEqual(said, ["Sin conexión"])
        await c.reload(read: { _ in .forbidden })
        XCTAssertEqual(c.phase, .forbidden, "an admin no more: the drafts leave the screen")
    }

    /// Two quick taps on ›: the slower answer never lands under the other month's name.
    func testOnlyTheNewestMonthLands() async {
        let c = MonthRolesController(month: "2027-01")
        var pending: CheckedContinuation<Void, Never>?
        let slow = Task {
            await c.show("2027-02") { month in
                await withCheckedContinuation { pending = $0 }
                return .loaded(self.empty(month))
            }
        }
        while pending == nil { await Task.yield() }
        await c.show("2027-03") { .loaded(self.empty($0)) }
        pending?.resume()
        await slow.value
        XCTAssertEqual(c.month, "2027-03")
        XCTAssertEqual(c.phase, .loaded(empty("2027-03")))
    }
}
