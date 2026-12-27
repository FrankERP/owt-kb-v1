import XCTest
@testable import Backstage

/// «Roles del mes» (2026-12-26): what each card says, what a tap opens and which read stays on screen.
@MainActor
final class MonthRolesTests: XCTestCase {
    nonisolated static let monthJSON = """
    {"today":"2026-12-26","month":"2027-01","services":[
      {"id":"r-03","kind":"sunday","date":"2027-01-03","time":null,"title":"Domingo","published":true,
       "leads":["Anel", "Bruno"],"bgvs":["Carla", "Diego", "Elisa"],"chorus":["Fabián", "Gina", "Héctor"],
       "voices":{"lead":[{"name":"Anel","mine":true,"away":false},{"name":"Bruno","mine":false,"away":false}],
         "bgv":[{"name":"Carla","mine":false,"away":true},{"name":"Diego","mine":false,"away":false},{"name":"Elisa","mine":false,"away":false}],
         "coro":[{"name":"Fabián","mine":false,"away":false},{"name":"Gina","mine":false,"away":false},{"name":"Héctor","mine":false,"away":false}]},
       "band":[{"seat": "Drums", "name": "Óscar"}, {"seat": "Bass", "name": "Mateo", "away": true}, {"seat": "EG", "name": "Julio"}, {"seat": "EG", "name": "Anel", "mine": true}, {"seat": "Keys", "name": "Nora"}, {"seat": "Sax", "name": "Leo"}],"booth":[{"seat": "Console", "name": "Paula"}]},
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

    private func names(_ places: [MonthRolesPlace]) -> [String: [String]] {
        Dictionary(uniqueKeysWithValues: places.map { ($0.label, $0.people.map(\.name)) })
    }

    func testACardHasEveryVoiceAndTheBandInItsOrder() throws {
        let month = try Self.january()
        XCTAssertEqual(month.services.count, 8)
        let sunday = month.services[0]
        XCTAssertEqual(sunday.singers.map(\.label), ["Líderes", "BGVs", "Coro"])
        XCTAssertEqual(names(sunday.singers), ["Líderes": ["Anel", "Bruno"], "BGVs": ["Carla", "Diego", "Elisa"], "Coro": ["Fabián", "Gina", "Héctor"]])
        XCTAssertEqual(sunday.players.map(\.label), ["Batería", "Bajo", "Eléctrica", "Acústica", "Teclas", "Sax", "Console"])
        XCTAssertEqual(names(sunday.players)["Eléctrica"], ["Julio", "Anel"])
        XCTAssertEqual(names(sunday.players)["Acústica"], [], "nobody is «Falta», not hidden")
        XCTAssertTrue(sunday.someoneAway)
    }

    /// A server before the marks (the 1.2.0 answer): the names alone, nobody marked.
    func testWithoutMarksTheNamesAreStillThere() throws {
        let sunday = try Self.january().services[1]
        XCTAssertNil(sunday.voices)
        XCTAssertEqual(names(sunday.singers)["Líderes"], ["Irene", "Julio"])
        XCTAssertFalse(sunday.someoneAway)
    }

    /// A Saturday has no Coro, so nobody is missing there; an empty band is one thing missing.
    func testASaturdayHasNoCoroAndAnEmptyBandIsSaidOnce() throws {
        let services = try Self.january().services
        XCTAssertEqual(services[2].singers.map(\.label), ["Líderes", "BGVs"])
        XCTAssertNil(services[2].heading)
        XCTAssertEqual(services[4].heading, "Noche de oración · 19:00")
        XCTAssertEqual(names(services[4].singers)["Coro"], [])
        XCTAssertEqual(names(services[4].players), ["Banda": []])
    }

    func testTheWordsOfACard() throws {
        let services = try Self.january().services
        XCTAssertEqual(
            services[0].spoken,
            "Domingo 3 de enero. Líderes: Anel (tú) y Bruno. BGVs: Carla (marcó que no puede), Diego y Elisa. Coro: Fabián, Gina y Héctor. "
                + "Batería: Óscar. Bajo: Mateo (marcó que no puede). Eléctrica: Julio y Anel (tú). Acústica: falta. Teclas: Nora. Sax: Leo. Console: Paula"
        )
        XCTAssertEqual(
            services[4].spoken,
            "Viernes 22 de enero, Noche de oración · 19:00, sin publicar. Líderes: Kenia. BGVs: falta. Coro: falta. Banda: falta"
        )
    }

    /// All unpublished is said once, over the cards; only a mixed month marks each one.
    func testTheCountSaysWhatIsNotPublished() throws {
        let month = try Self.january()
        let line = { (services: [MonthRolesService]) in MonthRolesResponse(today: month.today, month: month.month, services: services) }
        XCTAssertEqual(month.countLine, "2027 · 8 servicios · 6 sin publicar")
        XCTAssertTrue(month.mixed)
        XCTAssertEqual(line(Array(month.services.dropFirst(2))).countLine, "2027 · 6 servicios · todos sin publicar")
        XCTAssertFalse(line(Array(month.services.dropFirst(2))).mixed)
        XCTAssertEqual(line([month.services[2]]).countLine, "2027 · 1 servicio · sin publicar")
        XCTAssertEqual(line(Array(month.services.prefix(2))).countLine, "2027 · 2 servicios")
        XCTAssertEqual(line([]).countLine, "2027 · Sin servicios")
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
