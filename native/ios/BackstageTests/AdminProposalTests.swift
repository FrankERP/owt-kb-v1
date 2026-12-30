import XCTest
@testable import Backstage

/// A-W1: the admin's review of a setlist proposal. The rule under test everywhere: a decision only
/// ever carries the revision whose content was on screen when the admin chose.
final class AdminProposalTests: XCTestCase {
    static func proposal(
        id: String = "setlistProposal.a", rev: String = "r1", status: String = "pending",
        songs: [AdminProposal.Song] = [song("s1", key: "D")], teamNotes: String? = nil,
        threadOpen: Bool = true, messages: [ThreadMessage] = [], date: String = "2099-01-04"
    ) -> AdminProposal {
        AdminProposal(
            id: id, rev: rev, status: status,
            service: .init(kind: .sunday, date: date, title: "Domingo"),
            leadName: "Luis", coLeads: [], songs: songs, pastorMessage: nil, teamNotes: teamNotes,
            messages: messages, earlierMessages: [], threadOpen: threadOpen
        )
    }

    static func song(_ id: String, key: String, medley: String? = nil) -> AdminProposal.Song {
        AdminProposal.Song(songId: id, title: id, author: nil, key: key, playKey: key, medleyTag: medley)
    }

    static func message(_ key: String, at: String?) -> ThreadMessage {
        ThreadMessage(key: key, authorName: "A", authorRole: "admin", kind: nil, body: key, at: at, editedAt: nil, mine: false)
    }

    // MARK: The proposal that waits on a service (2026-12-16; inside Inicio's card since 2026-12-30)

    func testInicioFindsTheProposalWaitingOnTheNextService() {
        var waiting = Self.proposal(id: "p.sun", status: "pending")
        waiting.serviceId = "sun-6"
        var other = Self.proposal(id: "p.sat", status: "pending")
        other.serviceId = "sat-5"
        XCTAssertEqual(AdminProposal.pendingReview(forService: "sun-6", in: [other, waiting])?.id, "p.sun")
        XCTAssertNil(AdminProposal.pendingReview(forService: "sp-12", in: [other, waiting]))
    }

    func testOnlyAProposalWaitingOnTheAdminCounts() {
        var proposals: [AdminProposal] = []
        for status in ["draft", "changes_requested", "approved"] {
            var p = Self.proposal(id: "p.\(status)", status: status)
            p.serviceId = "sun-6"
            proposals.append(p)
        }
        var legacy = Self.proposal(id: "p.legacy", status: "pending")
        legacy.serviceId = nil
        proposals.append(legacy)
        XCTAssertNil(AdminProposal.pendingReview(forService: "sun-6", in: proposals),
                     "a draft, a return to the lead, an approval or a row with no service never shows")
    }

    func testTheRowSaysWhoSentItAndHowManySongs() {
        XCTAssertEqual(Self.proposal(songs: [Self.song("a", key: "D"), Self.song("b", key: "E")]).pendingReviewDetail, "De Luis · 2 canciones")
        XCTAssertEqual(Self.proposal(songs: [Self.song("a", key: "D")]).pendingReviewDetail, "De Luis · 1 canción")
        XCTAssertEqual(Self.proposal(songs: []).pendingReviewDetail, "De Luis")
    }

    func testAServiceIdDecodesAndAnOlderAnswerWithoutOneStillDoes() throws {
        func row(_ extra: String) -> String {
            """
            {"id":"p","rev":"r1","status":"pending","service":{"kind":"sunday","date":"2099-01-04","title":"Domingo"},
             "leadName":"Luis","coLeads":[],"songs":[],"pastorMessage":null,"teamNotes":null,
             "messages":[],"earlierMessages":[],"threadOpen":true\(extra)}
            """
        }
        let withId = row(#","serviceId":"sun-6""#)
        let withoutId = row("")
        let json = "{\"proposals\":[\(withId),\(withoutId)]}"
        let rows = try JSONDecoder().decode(AdminProposalsResponse.self, from: Data(json.utf8)).proposals
        XCTAssertEqual(rows.map(\.serviceId), ["sun-6", nil], "an older server's answer has no serviceId and still decodes")
    }

    // MARK: Which revision a decision carries

    func testADecisionCarriesTheRevisionOnScreen() {
        var state = ProposalReviewState(proposal: Self.proposal())
        XCTAssertEqual(state.beginDecision(.approve, openedRev: "r1"), .send(rev: "r1"))
        XCTAssertTrue(state.deciding)
        XCTAssertEqual(state.beginDecision(.approve, openedRev: "r1"), .busy, "a second tap sends nothing")
    }

    func testAMessageNeverMovesTheHeldRevision() {
        var state = ProposalReviewState(proposal: Self.proposal())
        XCTAssertEqual(state.beginMessage(), "setlistProposal.a")
        state.finishMessage(proposalId: "setlistProposal.a", observedRev: "r1", messages: [Self.message("m1", at: nil)])
        XCTAssertEqual(state.heldRev, "r1", "the read-back revision may fold in a lead's save")
        XCTAssertFalse(state.locked)
        XCTAssertEqual(state.proposal.messages.map(\.key), ["m1"], "the admin sees their message at once")
    }

    func testAMessageWhoseServerSawAnotherRevisionLocks() {
        var state = ProposalReviewState(proposal: Self.proposal())
        _ = state.beginMessage()
        state.finishMessage(proposalId: "setlistProposal.a", observedRev: "r0", messages: nil)
        XCTAssertTrue(state.locked)
        XCTAssertFalse(state.canDecide(.approve))
        XCTAssertTrue(state.canPost, "a locked card still takes a message, as on the web")
        XCTAssertEqual(state.heldRev, "r1")
    }

    func testNoObservedRevisionOrAnotherProposalDoesNotLock() {
        var state = ProposalReviewState(proposal: Self.proposal())
        _ = state.beginMessage()
        state.finishMessage(proposalId: "setlistProposal.a", observedRev: nil, messages: nil)
        XCTAssertFalse(state.locked)
        _ = state.beginMessage()
        state.finishMessage(proposalId: "setlistProposal.other", observedRev: "r0", messages: nil)
        XCTAssertFalse(state.locked)
        XCTAssertFalse(state.posting)
    }

    func testAReloadSetsTheRevisionAndTheContentFromOneRow() {
        var state = ProposalReviewState(proposal: Self.proposal())
        XCTAssertTrue(state.apply([Self.proposal(rev: "r2")]))
        XCTAssertEqual(state.heldRev, "r2")
        XCTAssertTrue(state.changeSeen, "only the revision moved: nothing to look at again")
    }

    func testAReloadThatChangesTheSongsHoldsEveryDecision() {
        var state = ProposalReviewState(proposal: Self.proposal())
        state.apply([Self.proposal(rev: "r2", songs: [Self.song("s1", key: "E")])])
        XCTAssertFalse(state.changeSeen)
        XCTAssertFalse(state.canDecide(.approve))
        XCTAssertFalse(state.canDecide(.requestChanges))
        state.acknowledgeChange()
        XCTAssertTrue(state.canDecide(.approve))
        XCTAssertEqual(state.beginDecision(.approve, openedRev: "r2"), .send(rev: "r2"))
    }

    func testNotesStatusAndMedleysCountAsAChangeButTheThreadDoesNot() {
        for changed in [
            Self.proposal(rev: "r2", teamNotes: "nuevo"),
            Self.proposal(rev: "r2", status: "approved"),
            Self.proposal(rev: "r2", songs: [Self.song("s1", key: "D", medley: "A")]),
            Self.proposal(rev: "r2", date: "2099-01-11"),
        ] {
            var state = ProposalReviewState(proposal: Self.proposal())
            state.apply([changed])
            XCTAssertFalse(state.changeSeen)
        }
        var state = ProposalReviewState(proposal: Self.proposal())
        state.apply([Self.proposal(rev: "r2", messages: [Self.message("x", at: nil)])])
        XCTAssertTrue(state.changeSeen)
    }

    // MARK: The admin's own decision (spec D4)

    private static func decided(_ status: String?) -> ProposalReviewState {
        var state = ProposalReviewState(proposal: proposal())
        _ = state.beginDecision(.approve, openedRev: "r1")
        state.finishDecision(.done(ProposalDecisionResponse(status: status)))
        return state
    }

    func testTheAdminsOwnDecisionChangesTheStatusWithoutANotice() {
        var state = Self.decided("approved")
        state.apply([Self.proposal(rev: "r2", status: "approved")])
        XCTAssertTrue(state.changeSeen)
        XCTAssertTrue(state.canDecide(.reopen))
    }

    func testAnotherStatusThanTheDecisionReportedStillRaisesTheNotice() {
        var state = Self.decided("approved")
        // Another admin reopened it between my approval and this read.
        state.apply([Self.proposal(rev: "r3", status: "changes_requested")])
        XCTAssertFalse(state.changeSeen)
    }

    func testTheSongsAreComparedEvenAfterTheAdminsOwnDecision() {
        var state = Self.decided("approved")
        state.apply([Self.proposal(rev: "r2", status: "approved", songs: [Self.song("s1", key: "E")])])
        XCTAssertFalse(state.changeSeen)
    }

    func testTheExceptionCoversExactlyOneLandedRead() {
        var state = Self.decided("approved")
        state.apply([Self.proposal(rev: "r2", status: "approved")])
        XCTAssertNil(state.expectedStatus)
        state.apply([Self.proposal(rev: "r3", status: "changes_requested")])
        XCTAssertFalse(state.changeSeen, "the second read compares the status normally")
    }

    func testAReadThatDoesNotLandKeepsTheExceptionArmed() {
        var state = Self.decided("approved")
        XCTAssertEqual(state.beginMessage(), "setlistProposal.a")
        XCTAssertFalse(state.apply([Self.proposal(rev: "r2", status: "approved")]), "refused while posting")
        XCTAssertEqual(state.expectedStatus, "approved")
        state.endMessage()
        state.apply([Self.proposal(rev: "r2", status: "approved")])
        XCTAssertTrue(state.changeSeen)
    }

    func testADoneWithNoStatusArmsNothing() {
        var state = Self.decided(nil)
        XCTAssertNil(state.expectedStatus)
        state.apply([Self.proposal(rev: "r2", status: "approved")])
        XCTAssertFalse(state.changeSeen)
    }

    func testAnIdempotentDoneArmsTheStatusAlreadyStored() {
        var state = ProposalReviewState(proposal: Self.proposal(status: "changes_requested"))
        _ = state.beginDecision(.requestChanges, openedRev: "r1")
        state.finishDecision(.done(ProposalDecisionResponse(status: "changes_requested", idempotent: true)))
        XCTAssertEqual(state.expectedStatus, "changes_requested")
        state.apply([Self.proposal(rev: "r1", status: "changes_requested")])
        XCTAssertTrue(state.changeSeen)
    }

    func testASheetOpenedOnARevisionThatMovedSendsNothing() {
        var state = ProposalReviewState(proposal: Self.proposal())
        let opened = state.heldRev
        state.apply([Self.proposal(rev: "r2")])
        XCTAssertEqual(state.beginDecision(.requestChanges, openedRev: opened), .moved)
        XCTAssertFalse(state.deciding)
    }

    func testASheetOverAChangedProposalClosesAsMovedNotSilently() {
        var state = ProposalReviewState(proposal: Self.proposal())
        let opened = state.heldRev
        state.apply([Self.proposal(rev: "r2", songs: [Self.song("s1", key: "E")])])
        XCTAssertFalse(state.changeSeen)
        XCTAssertEqual(state.beginDecision(.approve, openedRev: opened), .moved)
    }

    // MARK: Which list read may land

    func testOnlyANewerReadLands() {
        var state = ProposalReviewState(proposal: Self.proposal())
        XCTAssertTrue(state.land([Self.proposal(rev: "r2")], read: 1))
        XCTAssertEqual(state.appliedRead, 1)
        // A reload that failed leaves the model's list (read 1) in place: it does not land again.
        XCTAssertFalse(state.land([Self.proposal(rev: "r2")], read: 1))
    }

    func testAFailedReloadKeepsTheLockTheThreadAndTheArmedStatus() {
        var state = ProposalReviewState(proposal: Self.proposal())
        state.passOver(read: 3)
        // A posted message shows its thread; the reload after it fails.
        _ = state.beginMessage()
        state.finishMessage(proposalId: "setlistProposal.a", observedRev: "r9", messages: [Self.message("m1", at: nil)])
        XCTAssertFalse(state.land([Self.proposal(rev: "r1")], read: 3))
        XCTAssertTrue(state.locked)
        XCTAssertEqual(state.proposal.messages.map(\.key), ["m1"])
        // Only a read started afterwards clears the lock.
        XCTAssertTrue(state.land([Self.proposal(rev: "r9", messages: [Self.message("m1", at: nil)])], read: 4))
        XCTAssertFalse(state.locked)
    }

    func testAFailedReloadAfterTheAdminsDecisionKeepsTheStatusArmed() {
        var state = Self.decided("approved")
        state.passOver(read: 2)
        XCTAssertFalse(state.land([Self.proposal(rev: "r1")], read: 2), "the old list, pending: not a fresh read")
        XCTAssertEqual(state.expectedStatus, "approved")
        XCTAssertTrue(state.changeSeen)
    }

    func testAReadRefusedInFlightLandsWhenTheFlightEnds() {
        var state = ProposalReviewState(proposal: Self.proposal())
        _ = state.beginMessage()
        XCTAssertFalse(state.land([Self.proposal(rev: "r2")], read: 1))
        state.endMessage()
        XCTAssertTrue(state.land([Self.proposal(rev: "r2")], read: 1))
        XCTAssertEqual(state.heldRev, "r2")
    }

    func testAListReadWaitsWhileSomethingIsInFlight() {
        var state = ProposalReviewState(proposal: Self.proposal())
        _ = state.beginDecision(.approve, openedRev: "r1")
        XCTAssertFalse(state.apply([Self.proposal(rev: "r9", songs: [])]))
        XCTAssertEqual(state.heldRev, "r1")
        state.finishDecision(.failed)
        _ = state.beginMessage()
        XCTAssertFalse(state.apply([Self.proposal(rev: "r9")]))
        state.endMessage()
        XCTAssertTrue(state.apply([Self.proposal(rev: "r9")]))
    }

    func testAConflictLocksUntilAReload() {
        var state = ProposalReviewState(proposal: Self.proposal())
        _ = state.beginDecision(.approve, openedRev: "r1")
        state.finishDecision(.conflict)
        XCTAssertTrue(state.locked)
        XCTAssertEqual(state.lockReason, .conflict)
        XCTAssertFalse(state.canDecide(.approve))
        state.apply([Self.proposal(rev: "r2")])
        XCTAssertFalse(state.locked)
        _ = state.beginDecision(.approve, openedRev: "r2")
        state.finishDecision(.blocked)
        XCTAssertEqual(state.lockReason, .blocked)
    }

    func testAProposalThatLeftTheListTakesNoDecision() {
        var state = ProposalReviewState(proposal: Self.proposal())
        state.apply([])
        XCTAssertTrue(state.gone)
        XCTAssertFalse(state.canDecide(.approve))
        XCTAssertFalse(state.canPost)
    }

    // MARK: What each action needs

    func testEachActionNeedsItsStatus() {
        let pending = ProposalReviewState(proposal: Self.proposal())
        XCTAssertTrue(pending.canDecide(.approve))
        XCTAssertTrue(pending.canDecide(.requestChanges))
        XCTAssertFalse(pending.canDecide(.reopen))
        XCTAssertFalse(ProposalReviewState(proposal: Self.proposal(songs: [])).canDecide(.approve), "no songs, no approval")
        let approved = ProposalReviewState(proposal: Self.proposal(status: "approved"))
        XCTAssertTrue(approved.canDecide(.reopen))
        XCTAssertFalse(approved.canDecide(.approve))
        let draft = ProposalReviewState(proposal: Self.proposal(status: "draft"))
        XCTAssertFalse(draft.canDecide(.approve) || draft.canDecide(.requestChanges) || draft.canDecide(.reopen))
        XCTAssertFalse(ProposalReviewState(proposal: Self.proposal(threadOpen: false)).canPost)
    }

    // MARK: The wire

    func testTheDecisionDoorsAnswersReadAsOutcomes() {
        func data(_ s: String) -> Data { Data(s.utf8) }
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 200, data: data(#"{"status":"approved","idempotent":false,"pastorMessage":"copied"}"#)),
                       .done(ProposalDecisionResponse(status: "approved", idempotent: false, pastorMessage: "copied")))
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 200, data: data("nope")), .failed)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 409, data: data(#"{"error":"stale_revision","conflict":true}"#)), .conflict)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 409, data: data(#"{"error":"bootstrap_completed_reload","conflict":true}"#)), .conflict)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 409, data: data(#"{"error":"integrity_conflict","conflict":true}"#)), .blocked)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 403, data: data("{}")), .forbidden)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 404, data: data("{}")), .refused)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 400, data: data("{}")), .invalid)
        XCTAssertEqual(ProposalDecisionOutcome.from(status: 503, data: data("{}")), .failed)
        XCTAssertEqual(ProposalDecisionOutcome.doneText(ProposalDecisionResponse(idempotent: true), action: .approve), "Ya estaba aplicado.")
        // «Publicado» only when the team sees the service.
        let approved = ProposalDecisionResponse(status: "approved")
        XCTAssertEqual(ProposalDecisionOutcome.doneText(approved, action: .approve, published: true), "Setlist publicado.")
        XCTAssertEqual(
            ProposalDecisionOutcome.doneText(approved, action: .approve, published: false),
            "Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie."
        )
        XCTAssertEqual(ProposalDecisionOutcome.doneText(approved, action: .approve), "Setlist aprobado.")
    }

    func testTheDecisionBodyIsTheWebsSpelling() throws {
        let body = ProposalDecisionBody(action: .requestChanges, rev: "r1", adminNotes: "Otro tono")
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: String]
        XCTAssertEqual(json, ["action": "request_changes", "rev": "r1", "adminNotes": "Otro tono"])
    }

    func testTheListDecodes() throws {
        let json = #"{"proposals":[{"id":"setlistProposal.a","rev":"r1","status":"pending","service":{"kind":"special","date":"2099-01-04","title":"Noche de alabanza"},"leadName":"Luis","coLeads":["Sara"],"songs":[{"songId":"s1","title":"Gracia","author":null,"key":"G","playKey":"A","medleyTag":null}],"pastorMessage":null,"teamNotes":"Llegar 9:00","messages":[],"earlierMessages":[],"threadOpen":true}]}"#
        let answer = try JSONDecoder().decode(AdminProposalsResponse.self, from: Data(json.utf8))
        XCTAssertEqual(answer.proposals.first?.service.kind, .special)
        XCTAssertEqual(answer.proposals.first?.songs.first?.playKey, "A")
        XCTAssertEqual(answer.proposals.first?.proposalStatus, .pending)
    }

    func testTheConversationIsOrderedAsTheWebOrdersIt() {
        let p = AdminProposal(
            id: "a", rev: "r", status: "pending", service: .init(kind: .sunday, date: "2099-01-04", title: "Domingo"),
            leadName: nil, coLeads: [], songs: [], pastorMessage: nil, teamNotes: nil,
            messages: [Self.message("late", at: "2026-11-27T12:00:00Z"), Self.message("undated", at: nil), Self.message("early", at: "2026-11-27T09:00:00.000Z")],
            earlierMessages: [Self.message("before", at: "2026-11-26T08:00:00Z")], threadOpen: true
        )
        XCTAssertEqual(p.conversation.map(\.key), ["before", "early", "undated", "late"])
    }

    // MARK: The next step

    func testTheNextStepIsTheFirstThatApplies() {
        func draft(_ date: String) -> DraftService {
            DraftService(id: date, kind: .sunday, date: date, time: nil, title: "Domingo", leads: [])
        }
        func service(_ date: String) -> AppService {
            AppService(
                id: date, kind: .sunday, date: date, time: nil, title: "Domingo", worshipNight: false, seated: false,
                mySeats: [], sections: [], songs: [], teamNotes: nil, pastorMessage: nil
            )
        }
        func step(
            _ today: String, drafts: [String] = [], proposals: [AdminProposal] = [], services: [String]? = [], allClear: Bool = true
        ) -> AdminNextStep? {
            AdminNextStep.of(
                today: today, drafts: drafts.map(draft), proposals: proposals, services: services?.map(service), allClear: allClear
            )
        }
        let waiting = [Self.proposal(id: "b", date: "2099-01-18"), Self.proposal(id: "a", date: "2099-01-11"),
                       Self.proposal(id: "c", status: "approved", date: "2099-01-04")]

        // One within fourteen days says it is time, before the proposals; the number is its whole month's.
        XCTAssertEqual(step("2099-01-01", drafts: ["2099-01-15", "2099-01-16", "2099-01-25", "2099-02-01"], proposals: waiting),
                       .publish(count: 3, months: ["enero"]))
        XCTAssertEqual(step("2099-01-25", drafts: ["2099-02-22", "2099-02-01", "2099-01-25", "2099-03-01"])?.sentence,
                       "Faltan por publicar 3 servicios de enero y febrero")
        XCTAssertEqual(step("2099-12-25", drafts: ["2100-01-03", "2099-12-27"])?.sentence,
                       "Faltan por publicar 2 servicios de diciembre y enero")
        XCTAssertEqual(step("2099-01-25", drafts: ["2099-02-01"])?.sentence, "Falta por publicar 1 servicio de febrero")
        XCTAssertEqual(step("2099-01-01", drafts: ["2099-01-16"], proposals: waiting), .review(count: 2, first: "a"))
        // An empty next month from the 15th on; one draft or one service there is a month already begun.
        XCTAssertEqual(step("2099-12-15"), .plan(month: "Enero"))
        XCTAssertEqual(step("2099-12-14"), .done)
        XCTAssertEqual(step("2099-12-15", services: ["2100-01-03"]), .done)
        XCTAssertEqual(step("2099-12-15")?.sentence, "Enero todavía no tiene servicios")
        XCTAssertEqual(step("2099-12-15")?.action, "Planear enero")
        // A later draft, or anything else waiting on the screen: neither «todo al día» nor something to do now.
        XCTAssertNil(step("2099-12-15", drafts: ["2100-01-31"]))
        XCTAssertNil(step("2099-12-14", allClear: false))
        XCTAssertNil(step("2099-12-15", services: nil), "services nobody read are not «todo al día»")
        XCTAssertNil(AdminNextStep.done.action)
        XCTAssertTrue(AdminNextStep.publish(count: 1, months: ["enero"]).publishes)
        XCTAssertFalse(AdminNextStep.done.publishes)
        XCTAssertEqual(AdminNextStep.review(count: 1, first: "a").sentence, "1 propuesta espera tu revisión")
    }

    func testWhatWasReadTenMinutesAgoSaysNothing() {
        let now = Date(timeIntervalSince1970: 4_000_000_000)
        XCTAssertTrue(AdminNextStep.isFresh(now.addingTimeInterval(-599), now: now))
        XCTAssertFalse(AdminNextStep.isFresh(now.addingTimeInterval(-600), now: now))
        XCTAssertFalse(AdminNextStep.isFresh(nil, now: now), "never read")
    }

    // MARK: «Anteriores» (the approved history)

    func testAnArchivedProposalNeitherDecidesNorPosts() {
        let state = ProposalReviewState(proposal: Self.proposal(status: "approved", threadOpen: true), archived: true)
        XCTAssertFalse(state.canDecide(.reopen), "a past approval is never reopened from the history")
        XCTAssertFalse(state.canPost)
        let live = ProposalReviewState(proposal: Self.proposal(status: "approved", threadOpen: true))
        XCTAssertTrue(live.canDecide(.reopen))
        XCTAssertTrue(live.canPost)
    }

    func testTheMonthBeforeRollsOverTheYear() {
        XCTAssertEqual(ApprovedHistory.monthBefore("2026-12"), "2026-11")
        XCTAssertEqual(ApprovedHistory.monthBefore("2026-01"), "2025-12")
        XCTAssertEqual(ApprovedHistory.monthBefore("2026-10"), "2026-09")
    }

    func testTheCurrentDayIsMexicoCitys() {
        // 2026-12-01 03:00Z is still 2026-11-30 in Mexico City.
        let date = ISO8601DateFormatter().date(from: "2026-12-01T03:00:00Z")!
        XCTAssertEqual(ApprovedHistory.currentDay(now: date), "2026-11-30")
        XCTAssertEqual(ApprovedHistory(day: "2026-11-30").next, "2026-11")
    }

    func testOneMonthAtATimeNewestFirst() {
        var history = ApprovedHistory(day: "2026-12-01")
        let first = history.begin()
        XCTAssertEqual(first?.month, "2026-12")
        XCTAssertNil(history.begin(), "a second read waits for the first")
        let older = Self.proposal(id: "a", status: "approved", date: "2026-12-01")
        let newer = Self.proposal(id: "b", status: "approved", date: "2026-12-06")
        history.landed(first!, [older, newer])
        XCTAssertEqual(history.months.map(\.id), ["2026-12"])
        XCTAssertEqual(history.months.first?.proposals.map(\.id), ["b", "a"])
        XCTAssertEqual(history.next, "2026-11")
        XCTAssertTrue(history.wantsArrival, "the arrival shows two months")
        let second = history.begin()
        XCTAssertEqual(second?.month, "2026-11")
        history.landed(second!, [])
        XCTAssertFalse(history.wantsArrival)
        XCTAssertTrue(history.canLoadOlder)
    }

    func testAReadFromBeforeARestartNeverLands() {
        var history = ApprovedHistory(day: "2026-12-01")
        let stale = history.begin()!
        history.restart(day: "2026-12-01")
        let fresh = history.begin()!
        XCTAssertEqual(stale.month, fresh.month)
        history.failedRead(stale, "x")
        XCTAssertNil(history.failed, "the old failure does not touch the new read")
        XCTAssertEqual(history.loading, "2026-12")
        history.landed(stale, [Self.proposal(status: "approved")])
        XCTAssertTrue(history.months.isEmpty)
        history.landed(fresh, [])
        XCTAssertEqual(history.months.map(\.id), ["2026-12"])
    }

    func testARestartOnAnotherDayStartsFromItsMonth() {
        var history = ApprovedHistory(day: "2026-11-30")
        let read = history.begin()!
        history.landed(read, [])
        history.restart(day: "2026-12-02")
        XCTAssertTrue(history.months.isEmpty)
        XCTAssertEqual(history.day, "2026-12-02")
        XCTAssertEqual(history.next, "2026-12")
    }

    func testAFailureKeepsTheMonthToRetry() {
        var history = ApprovedHistory(day: "2026-12-01")
        let read = history.begin()!
        history.failedRead(read, "Sin conexión")
        XCTAssertEqual(history.failed, "Sin conexión")
        XCTAssertNil(history.loading)
        XCTAssertFalse(history.wantsArrival, "a failure stops the arrival until «Intentar de nuevo»")
        XCTAssertEqual(history.begin()?.month, "2026-12")
        XCTAssertNil(history.failed)
    }

    func testAnAbandonedReadShowsNothingAndIsReadAgain() {
        var history = ApprovedHistory(day: "2026-12-01")
        let read = history.begin()!
        history.abandoned(read)
        XCTAssertNil(history.failed)
        XCTAssertNil(history.loading)
        XCTAssertTrue(history.wantsArrival)
        XCTAssertEqual(history.begin()?.month, "2026-12")
    }

    func testNothingOlderThanTheFloor() {
        var history = ApprovedHistory(day: ApprovedHistory.floor + "-15")
        let read = history.begin()!
        history.landed(read, [])
        XCTAssertFalse(history.canLoadOlder)
        XCTAssertFalse(history.wantsArrival)
        XCTAssertNil(history.begin())
    }
}
