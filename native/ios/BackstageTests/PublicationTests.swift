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

/// A-W3 («Publicar / despublicar»): the wire (D2, A8), the card's action rule (D6), the lost-answer
/// rule (D5), the confirmation closing on a changed read (D6) and the read tickets.
final class PublicationTests: XCTestCase {
    static let draftReadyJSON = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]},{"seat":"Voces","names":["Anel","Sara"]},{"seat":"Bajo","names":["Beto"]}],
      "setlist": "ready",
      "state": "draft",
      "rev": "r1",
      "ready": true,
      "canPublish": true,
      "canOverride": false,
      "canUnpublish": false,
      "workflow": [],
      "hard": [],
      "refusals": [],
      "assignees": 4
    }
    """

    static let draftOverrideJSON = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]}],
      "setlist": "incomplete",
      "state": "draft",
      "rev": "r1",
      "ready": false,
      "canPublish": false,
      "canOverride": true,
      "canUnpublish": false,
      "workflow": [{"code":"incomplete_setlist","label":"el setlist está incompleto"},{"code":"missing_seats","label":"faltan lugares por llenar"}],
      "hard": [],
      "refusals": [{"code":"not_ready","label":"no está listo"}],
      "assignees": 1
    }
    """

    static let draftHardJSON = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":[]},
      "team": [],
      "setlist": "other",
      "state": "draft",
      "rev": "r1",
      "ready": false,
      "canPublish": false,
      "canOverride": false,
      "canUnpublish": false,
      "workflow": [],
      "hard": [{"code":"duplicate_setlist","label":"tiene un setlist duplicado"}],
      "refusals": [{"code":"hard_integrity_blocker","label":"hay un problema de datos"}],
      "assignees": 0
    }
    """

    static let publishedJSON = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]}],
      "setlist": "ready",
      "state": "published",
      "rev": "r2",
      "ready": false,
      "canPublish": false,
      "canOverride": false,
      "canUnpublish": true,
      "workflow": [],
      "hard": [],
      "refusals": [{"code":"already_published","label":"ya está publicado"}],
      "assignees": 1
    }
    """

    private func decode(_ json: String) throws -> Publication {
        try JSONDecoder().decode(Publication.self, from: Data(json.utf8))
    }

    /// A read with one thing changed, through its JSON (the type has no memberwise init).
    private func variant(_ json: String, _ from: String, _ to: String) throws -> Publication {
        XCTAssertTrue(json.contains(from), from)
        return try decode(json.replacingOccurrences(of: from, with: to))
    }

    private func adopted(_ read: Publication) -> PublicationState {
        var state = PublicationState()
        let ticket = state.startRead()
        XCTAssertTrue(state.adopt(read, ticket: ticket))
        return state
    }

    // MARK: The wire

    func testTheReadDecodes() throws {
        let read = try decode(Self.draftOverrideJSON)
        XCTAssertEqual(read.service.title, "Domingo")
        XCTAssertNil(read.service.time)
        XCTAssertEqual(read.state, .draft)
        XCTAssertEqual(read.rev, "r1")
        XCTAssertEqual(read.workflow.map(\.code), ["incomplete_setlist", "missing_seats"])
        XCTAssertEqual(read.team, [Publication.Seat(seat: "Líder", names: ["Luis"])])
        XCTAssertEqual(read.assignees, 1)
        XCTAssertNil(try variant(Self.publishedJSON, "\"rev\": \"r2\"", "\"rev\": null").rev)
    }

    /// A8: each body the iPhone sends is the contract's, key for key (no `acknowledgedBlockers: null`).
    func testTheWriteBodiesAreExactlyTheContractsBodies() throws {
        let data = try contractFixture("publication-bodies.json")
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(raw["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 3)
        for c in cases {
            let name = try XCTUnwrap(c["name"] as? String)
            let theirs = try XCTUnwrap(c["body"] as? NSDictionary, name)
            let rev = try XCTUnwrap(theirs["rev"] as? String, name)
            let encoded: Data
            switch try XCTUnwrap(c["door"] as? String, name) {
            case "publish":
                encoded = try JSONEncoder().encode(PublishBody(rev: rev, acknowledgedBlockers: theirs["acknowledgedBlockers"] as? [String]))
            case "unpublish":
                encoded = try JSONEncoder().encode(UnpublishBody(rev: rev))
            default:
                XCTFail("unknown door in \(name)")
                continue
            }
            let ours = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? NSDictionary, name)
            XCTAssertEqual(ours, theirs, name)
        }
    }

    func testAnAnswerIsReadFromItsStatusAndCodeOnly() {
        let body = { (s: String) in Data(s.utf8) }
        XCTAssertEqual(PublicationWriteOutcome.from(status: 200, data: body("{\"published\":true}")), .done)
        XCTAssertEqual(PublicationWriteOutcome.from(status: 200, data: body("{\"unpublished\":true}")), .done)
        // A success the phone cannot read is «maybe», for the check read to settle.
        XCTAssertEqual(PublicationWriteOutcome.from(status: 200, data: body("<html>")), .unknown)
        XCTAssertEqual(PublicationWriteOutcome.from(status: 409, data: body("{\"error\":\"stale_revision\",\"conflict\":true}")), .refused("stale_revision"))
        XCTAssertEqual(PublicationWriteOutcome.from(status: 409, data: body("{\"error\":\"bootstrap_completed_reload\"}")), .refused("bootstrap_completed_reload"))
        XCTAssertEqual(PublicationWriteOutcome.from(status: 400, data: body("{\"error\":\"invalid_request\"}")), .refused("invalid_request"))
        XCTAssertEqual(PublicationWriteOutcome.from(status: 404, data: body("{\"error\":\"not_found\"}")), .refused("not_found"))
        XCTAssertEqual(PublicationWriteOutcome.from(status: 403, data: body("{}")), .forbidden)
        // D5: a 503 and every unlisted status are «maybe», never «not written».
        for status in [500, 502, 503, 504] {
            XCTAssertEqual(PublicationWriteOutcome.from(status: status, data: body("{}")), .unknown, "\(status)")
        }
    }

    // MARK: The card (D6)

    func testTheCardOffersOneActionFromTheRead() throws {
        XCTAssertEqual(PublicationRules.action(for: try decode(Self.draftReadyJSON)), .publish)
        XCTAssertEqual(
            PublicationRules.action(for: try decode(Self.draftOverrideJSON)),
            .override(pending: ["el setlist está incompleto", "faltan lugares por llenar"])
        )
        XCTAssertEqual(PublicationRules.action(for: try decode(Self.draftHardJSON)), .blocked(["tiene un setlist duplicado"]))
        // No hard blocker (an unusable observation alone): the refusals, so the list is never empty.
        let refusalsOnly = try variant(Self.draftHardJSON, "\"hard\": [{\"code\":\"duplicate_setlist\",\"label\":\"tiene un setlist duplicado\"}]", "\"hard\": []")
        XCTAssertEqual(PublicationRules.action(for: refusalsOnly), .blocked(["hay un problema de datos"]))
        XCTAssertEqual(PublicationRules.action(for: try decode(Self.publishedJSON)), .alreadyPublished)
    }

    func testTheNotifyLineCountsPeople() {
        XCTAssertEqual(PublicationRules.notifyLine(assignees: 0), "Nadie está asignado todavía.")
        XCTAssertTrue(PublicationRules.notifyLine(assignees: 1).hasPrefix("Se avisa a la persona asignada"))
        XCTAssertTrue(PublicationRules.notifyLine(assignees: 4).hasPrefix("Se avisa a las 4 personas asignadas"))
    }

    /// What the sheet says at the end: a number only when the server itself answered the publish.
    func testTheEndCountsPeopleOnlyWhenItKnows() throws {
        let read = try decode(Self.draftReadyJSON)
        let day = read.service.date
        XCTAssertEqual(PublishedEnd.service(read, answered: true, today: day).told, read.assignees)
        XCTAssertNil(PublishedEnd.service(read, answered: false, today: day).told, "found published by a later read")
        XCTAssertNil(PublishedEnd.service(read, answered: true, today: "2999-01-01").told, "a day already past")
        XCTAssertTrue(PublishedEnd.service(read, answered: true, today: day).what.hasPrefix(ServiceDay.longLabel(day).capitalizedFirst))

        func line(_ told: Int?) -> String? { PublishedEnd(title: "", what: "", told: told).toldLine }
        XCTAssertEqual(line(12), "Se avisa a 12 personas")
        XCTAssertEqual(line(1), "Se avisa a 1 persona")
        XCTAssertEqual(line(0), "No se avisa a nadie")
        XCTAssertNil(line(nil))
        XCTAssertNil(PublishedEnd(title: "", what: "", told: nil).toldNote)
        XCTAssertNil(PublishedEnd(title: "", what: "", told: 0).toldNote, "nobody is told, so nobody's switches matter")
        XCTAssertNotNil(PublishedEnd(title: "", what: "", told: 1).toldNote)
    }

    /// Only the save that makes a meeting visible ends in «publicada».
    func testAMeetingIsPublishedOnce() {
        func end(_ publishes: Bool, _ was: Bool) -> PublishedEnd? {
            PublishedEnd.meeting(date: "2026-12-19", time: "18:10", title: " Posada ", publishes: publishes, wasPublished: was)
        }
        XCTAssertEqual(end(true, false)?.what, "Posada · Sábado 19 de diciembre · 18:10")
        XCTAssertNil(end(true, false)?.told)
        XCTAssertNil(end(true, true), "an edit of a published meeting is only saved")
        XCTAssertNil(end(false, false), "a draft")
    }

    func testAClassIsPublishedOnceAndADayWithNoClassNever() {
        func end(_ published: Bool, was: Bool = false, track: ClassTrack = .libro) -> PublishedEnd? {
            PublishedEnd.lesson(ClassForm(
                group: "g", series: "Libro", date: "2026-12-20", time: "11:40", place: "", title: "Cap 5", track: track, done: false,
                responsable: ClassResponsable(member: nil, name: nil, storedName: nil), notes: "", published: published
            ), wasPublished: was)
        }
        XCTAssertEqual(end(true), PublishedEnd(title: "Clase publicada", what: "Cap 5 · Domingo 20 de diciembre · 11:40", told: nil))
        XCTAssertNil(end(true, was: true))
        XCTAssertNil(end(false))
        XCTAssertNil(end(true, track: .sinClase))
    }

    func testRefusalLinesByCode() {
        XCTAssertTrue(PublicationRules.refusalCopy("stale_revision").hasPrefix("El servicio cambió"))
        XCTAssertTrue(PublicationRules.refusalCopy("ambiguous_target").contains("Revísalo en la web"))
        XCTAssertEqual(PublicationRules.refusalCopy("not_found"), PublicationRules.missingCopy)
        XCTAssertTrue(PublicationRules.refusalCopy("bootstrap_completed_reload").contains("Vuelve a intentar"))
        XCTAssertTrue(PublicationRules.refusalCopy("bootstrap_outcome_unknown").contains("Revísalo en la web"))
        XCTAssertEqual(PublicationRules.refusalCopy("whatever"), "No se pudo. Intenta de nuevo.")
    }

    // MARK: The write and its body

    func testTheWriteSendsTheConfirmationsOwnRevisionAndCodes() throws {
        var state = adopted(try decode(Self.draftOverrideJSON))
        XCTAssertFalse(state.openConfirmation(.publish), "canPublish is false")
        XCTAssertTrue(state.openConfirmation(.override))
        XCTAssertEqual(
            state.beginWrite(),
            .publish(PublishBody(rev: "r1", acknowledgedBlockers: ["incomplete_setlist", "missing_seats"]))
        )
        XCTAssertTrue(state.busy)
        XCTAssertNil(state.beginWrite(), "one write at a time")
        state.cancelConfirmation()
        XCTAssertNotNil(state.confirming, "no cancel while the write is on its way")
    }

    func testAPublishWithoutAcknowledgementsSendsNone() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        XCTAssertTrue(state.openConfirmation(.publish))
        XCTAssertEqual(state.beginWrite(), .publish(PublishBody(rev: "r1")))
        XCTAssertEqual(state.answered(.done), .landed(.publish))
        XCTAssertFalse(state.busy)
        XCTAssertNil(state.confirming)
    }

    func testNothingIsOfferedWithoutARevision() throws {
        var state = adopted(try variant(Self.publishedJSON, "\"rev\": \"r2\"", "\"rev\": null"))
        XCTAssertFalse(state.openConfirmation(.unpublish))
        XCTAssertNil(state.beginWrite())
    }

    func testARefusalEndsTheWriteWithItsLine() throws {
        var state = adopted(try decode(Self.publishedJSON))
        XCTAssertTrue(state.openConfirmation(.unpublish))
        XCTAssertEqual(state.beginWrite(), .unpublish(UnpublishBody(rev: "r2")))
        XCTAssertEqual(state.answered(.refused("stale_revision")), .stays)
        XCTAssertEqual(state.phase, .idle)
        XCTAssertNil(state.confirming)
        XCTAssertEqual(state.notice, PublicationRules.refusalCopy("stale_revision"))
    }

    // MARK: The lost answer (D5)

    func testALostAnswerIsSettledByOneReadThatShowsItLanded() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        state.openConfirmation(.publish)
        _ = state.beginWrite()
        XCTAssertEqual(state.answered(.unknown), .check)
        XCTAssertEqual(state.phase, .checking(.publish))
        XCTAssertTrue(state.busy, "no dismiss, no other write while checking")
        XCTAssertEqual(state.settleCheck(try decode(Self.publishedJSON)), .landed(.publish))
        XCTAssertEqual(state.phase, .idle)
    }

    func testAFailedCheckIsUnknownAndOnlyAnotherReadEndsIt() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        state.openConfirmation(.publish)
        _ = state.beginWrite()
        _ = state.answered(.unknown)
        XCTAssertEqual(state.settleCheck(nil), .stays)
        XCTAssertEqual(state.phase, .unknown(.publish))
        XCTAssertEqual(state.notice, PublicationRules.unknownCopy)
        XCTAssertFalse(state.busy, "the admin may leave; nothing resends by itself")
        // No write, no fresh confirmation, and no ordinary read while it is unknown.
        XCTAssertNil(state.beginWrite())
        XCTAssertFalse(state.openConfirmation(.publish))
        let ticket = state.startRead()
        XCTAssertFalse(state.adopt(try decode(Self.draftReadyJSON), ticket: ticket))
        // «Comprobar de nuevo» is a read.
        XCTAssertTrue(state.recheck())
        XCTAssertEqual(state.phase, .checking(.publish))
    }

    func testTheActionComesBackOnlyFromACheckThatShowsTheOldState() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        state.openConfirmation(.publish)
        _ = state.beginWrite()
        _ = state.answered(.unknown)
        let stillDraft = try variant(Self.draftReadyJSON, "\"rev\": \"r1\"", "\"rev\": \"r3\"")
        XCTAssertEqual(state.settleCheck(stillDraft), .stays)
        XCTAssertEqual(state.notice, PublicationRules.notConfirmedCopy)
        XCTAssertNil(state.confirming)
        // A NEW request, with the revision that read returned.
        XCTAssertTrue(state.openConfirmation(.publish))
        XCTAssertEqual(state.beginWrite(), .publish(PublishBody(rev: "r3")))
    }

    func testAnUnpublishLandsWhenTheCheckShowsADraft() throws {
        var state = adopted(try decode(Self.publishedJSON))
        state.openConfirmation(.unpublish)
        _ = state.beginWrite()
        XCTAssertEqual(state.answered(.unknown), .check)
        XCTAssertEqual(state.settleCheck(try decode(Self.draftReadyJSON)), .landed(.unpublish))
    }

    // MARK: The confirmation closes on a changed read (D6)

    func testANewerReadThatDiffersClosesTheConfirmation() throws {
        let base = try decode(Self.draftOverrideJSON)
        let changes: [(String, String, String)] = [
            ("rev", "\"rev\": \"r1\"", "\"rev\": \"r9\""),
            ("service", "\"date\":\"2026-12-06\"", "\"date\":\"2026-12-13\""),
            ("team", "{\"seat\":\"Líder\",\"names\":[\"Luis\"]}]", "{\"seat\":\"Líder\",\"names\":[\"Lucas\"]}]"),
            ("workflow", "{\"code\":\"missing_seats\",\"label\":\"faltan lugares por llenar\"}", "{\"code\":\"team_empty\",\"label\":\"faltan lugares por llenar\"}"),
        ]
        for (name, from, to) in changes {
            var state = adopted(base)
            XCTAssertTrue(state.openConfirmation(.override), name)
            let ticket = state.startRead()
            XCTAssertTrue(state.adopt(try variant(Self.draftOverrideJSON, from, to), ticket: ticket), name)
            XCTAssertNil(state.confirming, name)
            XCTAssertEqual(state.notice, PublicationRules.changedCopy, name)
        }
        // The same read again keeps it open.
        var state = adopted(base)
        state.openConfirmation(.override)
        let ticket = state.startRead()
        XCTAssertTrue(state.adopt(base, ticket: ticket))
        XCTAssertNotNil(state.confirming)
    }

    func testACheckThatFindsTheServiceGoneEndsTheWrite() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        state.openConfirmation(.publish)
        _ = state.beginWrite()
        _ = state.answered(.unknown)
        state.abandonCheck()
        XCTAssertEqual(state.phase, .idle)
        XCTAssertFalse(state.busy)
        XCTAssertNil(state.confirming)
        XCTAssertEqual(state.notice, PublicationRules.missingCopy)
    }

    /// Review LOW-4: a setlist that gains songs widens the mail without moving the role's rev.
    func testASetlistOrAudienceChangeAlsoClosesTheConfirmation() throws {
        let base = try decode(Self.draftReadyJSON)
        for (from, to) in [("\"setlist\": \"ready\"", "\"setlist\": \"incomplete\""), ("\"assignees\": 4", "\"assignees\": 5")] {
            var state = adopted(base)
            XCTAssertTrue(state.openConfirmation(.publish))
            let ticket = state.startRead()
            XCTAssertTrue(state.adopt(try variant(Self.draftReadyJSON, from, to), ticket: ticket))
            XCTAssertNil(state.confirming, to)
        }
    }

    // MARK: The tickets

    func testAReadStartedBeforeAWriteEndedNeverLands() throws {
        var state = adopted(try decode(Self.draftReadyJSON))
        let early = state.startRead()
        state.openConfirmation(.publish)
        _ = state.beginWrite()
        XCTAssertFalse(state.adopt(try decode(Self.draftReadyJSON), ticket: early), "refused while writing")
        _ = state.answered(.refused("stale_revision"))
        XCTAssertFalse(state.adopt(try decode(Self.draftReadyJSON), ticket: early), "the write ended after it started")
        let fresh = state.startRead()
        XCTAssertTrue(state.adopt(try decode(Self.draftOverrideJSON), ticket: fresh))
    }

    func testAnOlderReadNeverLandsOverANewerOne() throws {
        var state = PublicationState()
        let first = state.startRead()
        let second = state.startRead()
        XCTAssertTrue(state.adopt(try decode(Self.draftOverrideJSON), ticket: second))
        XCTAssertFalse(state.adopt(try decode(Self.draftReadyJSON), ticket: first))
        XCTAssertEqual(state.shown?.canOverride, true)
    }
}
