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

/// N-PE1 («Personas»): the golden the server suite builds from the real doors
/// (`native/contract/people-bodies.json`), the list's rules (D13), the form's diff (D5) and the outcomes (D14).
final class PeopleTests: XCTestCase {
    private var bodies: [String: Any] = [:]

    override func setUpWithError() throws {
        bodies = try XCTUnwrap(JSONSerialization.jsonObject(with: contractFixture("people-bodies.json")) as? [String: Any])
    }

    private func json(_ value: Any?) throws -> Data {
        try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
    }

    private func entry(_ key: String) throws -> (status: Int, data: Data) {
        let e = try XCTUnwrap(bodies[key] as? [String: Any])
        return (try XCTUnwrap(e["status"] as? Int), try json(e["body"]))
    }

    private func error(_ key: String) throws -> (status: Int, data: Data) {
        let errors = try XCTUnwrap(bodies["errors"] as? [String: Any])
        let e = try XCTUnwrap(errors[key] as? [String: Any])
        return (try XCTUnwrap(e["status"] as? Int), try json(e["body"]))
    }

    private func golden() throws -> PeopleRead {
        let (status, data) = try entry("list")
        guard case .loaded(let read) = PeopleLoad.from(status: status, data: data) else {
            XCTFail("the golden list did not decode")
            throw XCTSkip()
        }
        return read
    }

    private func person(
        _ name: String, alias: String? = nil, email: String = "x@example.com", role: String = "member",
        types: [String] = [], ministries: [String] = ["worship"], levels: [PersonLevel] = [], token: String? = nil
    ) -> TeamPerson {
        let levelsJSON = levels.map {
            "{\"ministry\":\"\($0.ministry)\",\"level\":\"\($0.level)\",\"groups\":\(jsonList($0.groups)),\"leaderOf\":\(jsonList($0.leaderOf))}"
        }.joined(separator: ",")
        let aliasJSON = alias.map { "\"\($0)\"" } ?? "null"
        let text = """
        {"token":"\(token ?? name)","name":"\(name)","alias":\(aliasJSON),"email":"\(email)","role":"\(role)",
         "memberType":\(jsonList(types)),"instruments":[],"singsAndPlays":false,"hasPassword":false,"photoUrl":null,
         "disabled":false,"ministries":\(jsonList(ministries)),"managesMinistries":[],"ministryRoles":[\(levelsJSON)],
         "emailPrefs":{"emailAssigned":true,"emailRemoved":true,"emailRoleChanged":true,"emailSetlist":true,"emailProposals":true},
         "self":false}
        """
        return try! JSONDecoder().decode(TeamPerson.self, from: Data(text.utf8))
    }

    private func jsonList(_ list: [String]) -> String {
        "[" + list.map { "\"\($0)\"" }.joined(separator: ",") + "]"
    }

    // MARK: The wire

    func testGoldenListDecodes() throws {
        let read = try golden()
        XCTAssertEqual(read.people.map(\.name), ["Anel Ruiz", "Frank"])
        let anel = read.people[0]
        XCTAssertEqual(anel.shownName, "Anita")
        XCTAssertEqual(anel.ministryRoles, [PersonLevel(ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: ["invencibles"])])
        XCTAssertEqual(anel.emailPrefs["emailAssigned"], false)
        XCTAssertFalse(anel.isSelf)
        XCTAssertTrue(read.people[1].isSelf)
        XCTAssertNil(read.people[1].alias)
        XCTAssertEqual(read.options.roleWord("content-editor"), "Editor")
        XCTAssertEqual(read.options.typeWord("sunday_lead"), "Líder Dom")
        XCTAssertEqual(read.options.leveled.first?.groups.count, 5)
        XCTAssertEqual(read.options.prefRows(role: "member").map(\.field).contains("emailProposals"), false)
        XCTAssertEqual(read.options.prefRows(role: "admin").count, 5)
    }

    func testGoldenAnswersDecode() throws {
        let created = try entry("create")
        guard case .saved(let answer) = PeopleWrite<PersonAnswer>.from(status: created.status, data: created.data, decode: {
            try? JSONDecoder().decode(PersonAnswer.self, from: $0)
        }) else { return XCTFail("create") }
        XCTAssertNotNil(answer.person)
        let edited = try entry("edit")
        guard case .saved(let edit) = PeopleWrite<PersonEditAnswer>.from(status: edited.status, data: edited.data, decode: {
            try? JSONDecoder().decode(PersonEditAnswer.self, from: $0)
        }) else { return XCTFail("edit") }
        XCTAssertEqual(edit.ruleLines, [])
        let revoked = try entry("revoke")
        guard case .saved(let revoke) = PeopleWrite<RevokeAnswer>.from(status: revoked.status, data: revoked.data, decode: {
            try? JSONDecoder().decode(RevokeAnswer.self, from: $0)
        }) else { return XCTFail("revoke") }
        XCTAssertEqual(revoke.revoked, 2)
    }

    func testGoldenErrorsMapToTheirOutcomes() throws {
        func outcome(_ key: String) throws -> PeopleWrite<Done> {
            let e = try error(key)
            return PeopleWrite<Done>.from(status: e.status, data: e.data) { _ in Done() }
        }
        XCTAssertEqual(try outcome("reauth"), .reauthRequired)
        XCTAssertEqual(try outcome("gone"), .gone)
        XCTAssertEqual(try outcome("unknown"), .unknown)
        guard case .refused(let refs) = try outcome("hasReferences") else { return XCTFail("hasReferences") }
        XCTAssertTrue(refs.offerRetire)
        XCTAssertFalse(refs.deleted)
        guard case .refused(let cleanup) = try outcome("cleanupFailed") else { return XCTFail("cleanupFailed") }
        XCTAssertTrue(cleanup.deleted)
        guard case .refused(let leaked) = try outcome("passwordLeaked") else { return XCTFail("passwordLeaked") }
        XCTAssertTrue(leaked.text.hasPrefix("Esa contraseña ya apareció en filtraciones"))
        guard case .refused(let self_) = try outcome("selfDelete") else { return XCTFail("selfDelete") }
        XCTAssertEqual(self_.text, "No puedes eliminarte a ti mismo.")
        guard case .refused(let taken) = try outcome("writerRefusal") else { return XCTFail("writerRefusal") }
        XCTAssertEqual(taken.code, "email_taken")
        XCTAssertEqual(PeopleWrite<Done>.from(status: 503, data: Data("{\"error\":\"temporarily_unavailable\"}".utf8)) { _ in Done() }, .failed)
        XCTAssertEqual(PeopleWrite<Done>.from(status: 200, data: Data()) { _ in nil }, .unknown)
        // Only the door's own «gone» is «gone»: a bare 404 is never read as a delete that landed.
        guard case .refused(let notFound) = PeopleWrite<Done>.from(status: 404, data: Data("{\"error\":\"Miembro no encontrado.\"}".utf8), decode: { _ in Done() }) else {
            return XCTFail("bare 404")
        }
        XCTAssertEqual(notFound.text, "Miembro no encontrado.")
        guard case .refused(let routeless) = PeopleWrite<Done>.from(status: 404, data: Data("<html>".utf8), decode: { _ in Done() }) else {
            return XCTFail("routeless 404")
        }
        XCTAssertEqual(routeless.text, PeopleCopy.notSaved)
        XCTAssertEqual(PeopleLoad.from(status: 403, data: Data()), .forbidden)
        XCTAssertEqual(PeopleLoad.from(status: 200, data: Data("{}".utf8)), .failed)
    }

    // MARK: The list (D13)

    func testScopesSearchFiltersAndLetters() throws {
        let options = try golden().options
        let people = [
            person("José Peralta", types: ["voz"]),
            person("Ñandú", alias: "Ñ", email: "n@x.mx", types: ["instrumento"], ministries: ["worship", "jovenes"]),
            person("anel", role: "admin", ministries: ["kids"]),
            person("1 Uno"),
        ]
        let scopes = PeopleList.scopes(people, options: options)
        XCTAssertEqual(scopes.map(\.label), ["Alabanza", "Todos", "Oasis Kids", "Jóvenes"])
        XCTAssertEqual(scopes.map(\.count), [3, 4, 1, 1])

        let worship = PeopleList.shown(people, scope: .ministry("worship"), filters: PeopleFilters(), query: "")
        XCTAssertEqual(worship.map(\.name), ["1 Uno", "José Peralta", "Ñandú"])
        XCTAssertEqual(PeopleList.shown(people, scope: .all, filters: PeopleFilters(), query: "jose").map(\.name), ["José Peralta"])
        XCTAssertEqual(PeopleList.shown(people, scope: .all, filters: PeopleFilters(), query: "N@X").map(\.name), ["Ñandú"])
        var filters = PeopleFilters(type: "voz")
        XCTAssertEqual(PeopleList.shown(people, scope: .all, filters: filters, query: "").map(\.name), ["José Peralta"])
        filters = PeopleFilters(role: "admin", sort: .desc)
        XCTAssertEqual(filters.count, 2)
        XCTAssertEqual(PeopleList.shown(people, scope: .all, filters: filters, query: "").map(\.name), ["anel"])

        let letters = PeopleList.byLetter(PeopleList.shown(people, scope: .all, filters: PeopleFilters(), query: ""))
        XCTAssertEqual(letters.map(\.letter), ["#", "A", "J", "N"])
        XCTAssertEqual(PeopleList.facts(people[0], options: options), "Voz")
        XCTAssertEqual(PeopleList.status(people[2], options: options), "Admin")
        XCTAssertNil(PeopleList.status(people[0], options: options))
    }

    // MARK: The form (D5)

    private let leveled = ["jovenes"]

    func testAnUntouchedFormSendsNothing() throws {
        for p in try golden().people {
            XCTAssertEqual(PersonDraft(person: p).editBody(from: p, leveled: leveled), [:], p.name)
        }
        // A ticked leveled ministry with no stored level reads as «Miembro» on both sides.
        let plain = person("Beto", ministries: ["worship", "jovenes"])
        XCTAssertEqual(PersonDraft(person: plain).editBody(from: plain, leveled: leveled), [:])
    }

    func testOnlyChangedFieldsTravelAndMinistriesGoWithTheirLevels() throws {
        let anel = try golden().people[0]
        var draft = PersonDraft(person: anel)
        draft.alias = "  An "
        draft.memberType = ["voz"]
        XCTAssertEqual(draft.editBody(from: anel, leveled: leveled), ["alias": .string("An")])
        XCTAssertFalse(PeopleAccessKeys.carried(by: draft.editBody(from: anel, leveled: leveled)))

        draft.toggleLed("jovenes", "invencibles") // a leader with no group left
        let body = draft.editBody(from: anel, leveled: leveled)
        XCTAssertEqual(body["ministries"], .strings(["worship", "jovenes"]))
        XCTAssertEqual(body["ministryRoles"], .levels([PersonLevel(ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: [])]))
        XCTAssertTrue(PeopleAccessKeys.carried(by: body))
        XCTAssertEqual(draft.problem(body: body, leveled: leveled), PeopleCopy.leaderWithoutGroup)

        var prefs = PersonDraft(person: anel)
        prefs.emailPrefs["emailSetlist"] = false
        XCTAssertEqual(prefs.editBody(from: anel, leveled: leveled), ["emailPrefs": .prefs(["emailSetlist": false])])
        let data = try APIClient.encoded(prefs.editBody(from: anel, leveled: leveled))
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "{\"emailPrefs\":{\"emailSetlist\":false}}")
    }

    func testLevelEditsFollowTheWebsRules() {
        var draft = PersonDraft()
        draft.ministries = ["worship", "jovenes"]
        draft.setLevel("jovenes", "leader")
        draft.toggleGroup("jovenes", "otro-nivel")
        draft.toggleLed("jovenes", "otro-nivel")
        draft.toggleLed("jovenes", "guerreras") // not one of its groups: ignored
        XCTAssertEqual(draft.level("jovenes").leaderOf, ["otro-nivel"])
        draft.toggleGroup("jovenes", "otro-nivel")
        XCTAssertEqual(draft.level("jovenes").leaderOf, [])
        draft.toggleGroup("jovenes", "adrenalin")
        draft.toggleLed("jovenes", "adrenalin")
        draft.setLevel("jovenes", "admin")
        XCTAssertEqual(draft.level("jovenes"), PersonDraft.Level(level: "admin", groups: ["adrenalin"], leaderOf: []))
        // Unticked, the level is kept but not sent.
        draft.ministries = ["worship"]
        XCTAssertEqual(draft.ministryRoles(leveled: leveled), [])
    }

    func testCreateBodyAndClientChecks() {
        var draft = PersonDraft()
        draft.name = " Nueva Persona "
        draft.email = "nueva@example.com"
        let body = draft.createBody(leveled: leveled)
        XCTAssertEqual(body["member_name"], .string("Nueva Persona"))
        XCTAssertEqual(body["ministries"], .strings(["worship"]))
        XCTAssertNil(body["alias"])
        XCTAssertNil(body["emailPrefs"])
        XCTAssertNil(draft.problem(body: body, leveled: leveled))

        draft.email = "sin-arroba"
        XCTAssertEqual(draft.problem(body: draft.createBody(leveled: leveled), leveled: leveled), PeopleCopy.badEmail)
        draft.email = "a@b.co"
        draft.ministries = []
        XCTAssertEqual(draft.problem(body: draft.createBody(leveled: leveled), leveled: leveled), PeopleCopy.noMinistry)
        draft.name = "A"
        XCTAssertEqual(draft.problem(body: draft.createBody(leveled: leveled), leveled: leveled), PeopleCopy.nameShort)
        XCTAssertFalse(PersonDraft.looksLikeEmail("a@b"))
        XCTAssertFalse(PersonDraft.looksLikeEmail("a b@c.mx"))
        XCTAssertTrue(PersonDraft.looksLikeEmail("a.b@c.com.mx"))
    }

    // MARK: Words

    func testWords() {
        XCTAssertEqual(PeopleCopy.updated(ruleLines: [], notes: []), "Miembro actualizado.")
        XCTAssertEqual(PeopleCopy.updated(ruleLines: ["a", "b"], notes: ["Ojo."]), "Miembro actualizado; 2 reglas cambiaron de nombre. Ojo.")
        XCTAssertEqual(PeopleCopy.revoked(0), "No tenía sesiones abiertas.")
        XCTAssertEqual(PeopleCopy.revoked(1), "Se cerró 1 sesión.")
        XCTAssertEqual(PeopleCopy.revoked(3), "Se cerraron 3 sesiones.")
    }
}
