import XCTest
@testable import Backstage

/// Inicio's «Setlist propuesto» (2026-12-30): which block the card draws for whom, what it lists, and that its
/// «Aprobar» sends the revision that was on screen through the review's own rules.
final class HomeProposalTests: XCTestCase {
    private func waiting(
        _ id: String, service: String, rev: String = "r1", status: String = "pending",
        songs: [AdminProposal.Song] = [AdminProposalTests.song("s1", key: "D")], teamNotes: String? = nil
    ) -> AdminProposal {
        var proposal = AdminProposalTests.proposal(id: id, rev: rev, status: status, songs: songs, teamNotes: teamNotes)
        proposal.serviceId = service
        return proposal
    }

    // MARK: Which block

    func testWithoutASetlistTheBlockTakesThePlaceOfTheEmptyBox() throws {
        let block = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun")]))
        XCTAssertEqual(block.place, .insteadOfEmpty)
        XCTAssertTrue(block.titlesSection, "no other «Setlist» title is there")
        XCTAssertEqual(block.detail, "De Luis · 1 canción")
    }

    func testWithASetlistTheBlockGoesUnderItAndBringsNoTitle() throws {
        let block = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: true, reviews: true, proposals: [waiting("p", service: "sun")]))
        XCTAssertEqual(block.place, .underSetlist)
        XCTAssertFalse(block.titlesSection)
    }

    func testWhoeverDoesNotReviewSeesNothing() {
        XCTAssertNil(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: false, proposals: [waiting("p", service: "sun")]))
    }

    func testEachDayOfTheWeekendGetsItsOwnProposal() {
        let list = [waiting("p.sat", service: "sat"), waiting("p.sun", service: "sun")]
        XCTAssertEqual(HomeProposalBlock.make(serviceId: "sat", hasSetlist: true, reviews: true, proposals: list)?.proposal.id, "p.sat")
        XCTAssertEqual(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: list)?.proposal.id, "p.sun")
        XCTAssertNil(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [list[0]]), "the Saturday's never shows on the Sunday")
    }

    func testOnlyAProposalThatWaitsShows() {
        for status in ["draft", "changes_requested", "approved"] {
            XCTAssertNil(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun", status: status)]), status)
        }
    }

    // MARK: What it lists

    func testWithoutSongsThereIsNoApproval() throws {
        let block = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun", songs: [])]))
        XCTAssertFalse(block.canApprove)
        XCTAssertTrue(block.runs.isEmpty)
        XCTAssertFalse(ProposalReviewState(proposal: block.proposal).canDecide(.approve), "the review's own rule")
    }

    func testTheSongsKeepTheirOrderTheirKeyAndTheirMedley() throws {
        let songs = [
            AdminProposalTests.song("uno", key: "D"),
            AdminProposalTests.song("dos", key: "E", medley: "m"),
            AdminProposalTests.song("tres", key: "", medley: "m"),
            AdminProposalTests.song("cuatro", key: "G"),
        ]
        let block = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun", songs: songs)]))
        XCTAssertTrue(block.canApprove)
        XCTAssertEqual(block.runs.map { $0.rows.map(\.number) }, [[1], [2, 3], [4]])
        XCTAssertEqual(block.runs.map(\.medley), [false, true, false])
        XCTAssertEqual(block.runs[0].rows[0].key, Transpose.shown("D"))
        XCTAssertEqual(block.runs[1].rows[1].key, HomeProposalBlock.noKey)
        XCTAssertEqual(block.runs[0].rows[0].spoken, "1. uno, tono \(Transpose.shown("D"))")
        XCTAssertEqual(block.runs[1].rows[1].spoken, "3. tres")
    }

    func testItSaysWhatElseAnApprovalTakesAlong() throws {
        let plain = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun")]))
        XCTAssertEqual(plain.carries, [])
        let notes = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [waiting("p", service: "sun", teamNotes: "Llegar temprano")]))
        XCTAssertEqual(notes.carries, ["Incluye un mensaje para el equipo."])
        let both = AdminProposal(
            id: "p", rev: "r1", status: "pending", service: .init(kind: .sunday, date: "2099-01-04", title: "Domingo"),
            leadName: "Luis", coLeads: [], songs: [], pastorMessage: "Santa Cena", teamNotes: "Llegar temprano",
            messages: [], earlierMessages: [], threadOpen: true, serviceId: "sun"
        )
        let block = try XCTUnwrap(HomeProposalBlock.make(serviceId: "sun", hasSetlist: false, reviews: true, proposals: [both]))
        XCTAssertEqual(block.carries, ["Incluye un mensaje del pastor.", "Incluye un mensaje para el equipo."])
    }

    // MARK: The revision «Aprobar» sends

    func testTheDecisionCarriesTheRevisionTheBlockShowed() {
        let shown = waiting("p", service: "sun", rev: "r7")
        var state = ProposalReviewState.opening(shown, held: nil, read: 3)
        XCTAssertEqual(state.beginDecision(.approve, openedRev: shown.rev), .send(rev: "r7"))
    }

    func testAProposalThatChangedUnderTheOpenSheetIsNotSent() {
        let shown = waiting("p", service: "sun", rev: "r1")
        var state = ProposalReviewState.opening(shown, held: nil, read: 3)
        // The lead saved while the confirmation was open: the next list read lands.
        let saved = waiting("p", service: "sun", rev: "r2", songs: [AdminProposalTests.song("otra", key: "A")])
        XCTAssertTrue(state.land([saved], read: 4))
        XCTAssertEqual(state.beginDecision(.approve, openedRev: shown.rev), .moved, "nothing goes out on a revision nobody confirmed")
        XCTAssertEqual(state.proposal.rev, "r2", "and what is new is already there")
        // The next «Aprobar» opens on the new one, and that one is sent.
        var again = ProposalReviewState.opening(saved, held: state, read: 4)
        XCTAssertEqual(again.beginDecision(.approve, openedRev: saved.rev), .send(rev: "r2"))
    }

    func testAReadFromBeforeTheSheetOpenedNeverLands() {
        let shown = waiting("p", service: "sun", rev: "r2")
        var state = ProposalReviewState.opening(shown, held: nil, read: 5)
        XCTAssertFalse(state.land([waiting("p", service: "sun", rev: "r1")], read: 5))
        XCTAssertEqual(state.heldRev, "r2")
    }

    func testALockStaysUntilAReadAndAnotherProposalStartsClean() {
        let shown = waiting("p", service: "sun", rev: "r1")
        var state = ProposalReviewState.opening(shown, held: nil, read: 1)
        XCTAssertEqual(state.beginDecision(.approve, openedRev: "r1"), .send(rev: "r1"))
        state.finishDecision(.conflict)
        let kept = ProposalReviewState.opening(shown, held: state, read: 1)
        XCTAssertTrue(kept.locked, "opening the sheet again does not unlock it")
        XCTAssertFalse(kept.canDecide(.approve))
        let other = ProposalReviewState.opening(waiting("q", service: "sat"), held: state, read: 1)
        XCTAssertFalse(other.locked, "the other day's proposal carries nothing of this one's")
        XCTAssertEqual(other.proposal.id, "q")
    }

    func testTheBlockShowingANewerRevisionThanTheOneHeldStartsFromWhatItShows() {
        let old = waiting("p", service: "sun", rev: "r1")
        let held = ProposalReviewState.opening(old, held: nil, read: 1)
        let newer = waiting("p", service: "sun", rev: "r2")
        var state = ProposalReviewState.opening(newer, held: held, read: 2)
        XCTAssertEqual(state.beginDecision(.approve, openedRev: newer.rev), .send(rev: "r2"))
    }
}

/// The whole decision from Inicio, through the model: what goes to the server and what is left on screen.
@MainActor
final class HomeProposalDecisionTests: XCTestCase {
    private let listPath = "/api/app/v1/admin/proposals"

    private func row(rev: String, status: String) -> String {
        #"{"id":"p.sun","rev":"\#(rev)","status":"\#(status)","serviceId":"sun","service":{"kind":"sunday","date":"2099-01-04","title":"Domingo"},"leadName":"Luis","coLeads":[],"songs":[{"songId":"s1","title":"Uno","author":null,"key":"D","playKey":"D","medleyTag":null}],"pastorMessage":null,"teamNotes":null,"messages":[],"earlierMessages":[],"threadOpen":true}"#
    }

    private func admin(_ transport: ScriptedTransport) async -> AppModel {
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: #"{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"admin","ministries":["worship"]}"#))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: #"{"today":"2099-01-01","services":[]}"#))
        transport.enqueue(listPath, .init(status: 200, json: #"{"proposals":[\#(row(rev: "r1", status: "pending"))]}"#))
        let model = AppModel(
            config: AppConfig(origin: "https://owt-backstage.vercel.app"),
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport
        )
        await model.start()
        return model
    }

    func testApprovingSendsTheRevisionOnScreenAndSaysTheResult() async throws {
        let transport = ScriptedTransport()
        let model = await admin(transport)
        let shown = try XCTUnwrap(model.pendingProposal(forService: "sun"))
        let review = ProposalReview()
        review.state = ProposalReviewState.opening(shown, held: nil, read: model.adminProposalsLanded)
        transport.enqueue("\(listPath)/p.sun", .init(status: 200, json: #"{"status":"approved","idempotent":false}"#))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: #"{"today":"2099-01-01","services":[]}"#))
        transport.enqueue(listPath, .init(status: 200, json: #"{"proposals":[\#(row(rev: "r2", status: "approved"))]}"#))

        let next = await review.decide(.init(action: .approve, openedRev: shown.rev), notes: "", model: model)

        XCTAssertEqual(next, .close)
        let sent = try XCTUnwrap(transport.requests(to: "\(listPath)/p.sun").last?.httpBody)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(body["rev"] as? String, "r1")
        XCTAssertEqual(body["action"] as? String, "approve")
        XCTAssertNotNil(review.note, "the result is said")
        XCTAssertEqual(review.noteTone, .good)
        XCTAssertEqual(review.decisions, 1)
        XCTAssertNil(model.pendingProposal(forService: "sun"), "the block leaves and the tab's count drops")
        XCTAssertEqual(model.pendingProposalCount, 0)
    }

    func testAProposalThatMovedIsNotSentAndSaysSo() async throws {
        let transport = ScriptedTransport()
        let model = await admin(transport)
        let shown = try XCTUnwrap(model.pendingProposal(forService: "sun"))
        let review = ProposalReview()
        review.state = ProposalReviewState.opening(shown, held: nil, read: model.adminProposalsLanded)
        // The lead saved with the confirmation open; the read lands on the review.
        transport.enqueue(listPath, .init(status: 200, json: #"{"proposals":[\#(row(rev: "r2", status: "pending"))]}"#))
        await review.reload(model: model)

        let next = await review.decide(.init(action: .approve, openedRev: shown.rev), notes: "", model: model)

        XCTAssertEqual(next, .close)
        XCTAssertTrue(transport.requests(to: "\(listPath)/p.sun").isEmpty, "nothing was sent")
        XCTAssertEqual(review.note, "La propuesta cambió. Revísala de nuevo.")
        XCTAssertEqual(model.pendingProposal(forService: "sun")?.rev, "r2", "the new one is already loaded")
    }
}
