import Foundation

// An admin reviews the leads' setlist proposals from the app (ADR-0091 A-W1; spec
// `docs/superpowers/specs/2026-11-27-native-admin-proposal-review-design.md`). The server's writers
// are the web's (`reviewProposal` in `app/utils/proposalReviewCommit.ts`, `postAdminProposalMessage`
// in `app/utils/proposalMessageCommit.ts`); this file holds the app's side of the contract:
//
//  - the list (`GET /api/app/v1/admin/proposals`, app/utils/appAdminProposals.ts);
//  - the decision body and what its answer means;
//  - `ProposalReviewState`, the one place that decides which revision a decision carries. Its rule:
//    a decision only ever carries the revision whose content was on screen when the admin chose.
//    That revision comes from a list read and from nothing else — never from a message's read-back,
//    which can fold in a lead's save the screen does not show.

// MARK: The wire

struct AdminProposal: Decodable, Equatable, Identifiable, Sendable {
    struct Service: Decodable, Equatable, Sendable {
        let kind: AppService.Kind
        let date: String
        let title: String
    }

    struct Song: Decodable, Equatable, Sendable {
        let songId: String
        let title: String
        let author: String?
        let key: String?
        /// The key the lead proposes (the web's `play_key || key`).
        let playKey: String
        let medleyTag: String?
    }

    let id: String
    let rev: String
    /// A string on the wire, so a status this build does not know never fails the whole list.
    let status: String
    let service: Service
    let leadName: String?
    let coLeads: [String]
    let songs: [Song]
    let pastorMessage: String?
    let teamNotes: String?
    var messages: [ThreadMessage]
    let earlierMessages: [ThreadMessage]
    /// The writers' `isThreadOpen`: the service is today or later in Mexico City.
    let threadOpen: Bool
    /// The service's id (its role document), the same as `AppService.id`: Inicio matches it to the
    /// next service's card (2026-12-16). Absent from an older server's answer, so optional.
    var serviceId: String? = nil

    var proposalStatus: ProposalStatus? { ProposalStatus(rawValue: status) }

    /// What the admin decides on. A change to any of it under an open detail must be seen again
    /// before a decision (spec D4). The thread is not part of it: a message is not a decision. The
    /// service is: a `reconcile_target` from the web or the MCP can move the proposal to another date.
    struct Content: Equatable, Sendable {
        let songs: [Song]
        let teamNotes: String?
        let pastorMessage: String?
        let service: Service
        let status: String

        /// Everything but the status.
        func sameAsideFromStatus(_ other: Content) -> Bool {
            songs == other.songs && teamNotes == other.teamNotes && pastorMessage == other.pastorMessage && service == other.service
        }
    }

    var content: Content {
        Content(songs: songs, teamNotes: teamNotes, pastorMessage: pastorMessage, service: service, status: status)
    }

    /// The service's earlier messages, then the proposal's thread, deduplicated by key and ordered
    /// as the web's `orderedMessages`: the dated ones by time among their own places, an undated one
    /// where it stands.
    var conversation: [ThreadMessage] {
        var seen = Set<String>()
        let all = (earlierMessages + messages).filter { seen.insert($0.key).inserted }
        return Self.ordered(all)
    }

    static func ordered(_ messages: [ThreadMessage]) -> [ThreadMessage] {
        let parse = ISO8601DateFormatter()
        parse.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        func instant(_ at: String?) -> Date? {
            guard let at else { return nil }
            return parse.date(from: at) ?? plain.date(from: at)
        }
        let datable = messages.enumerated().compactMap { index, message in
            instant(message.at).map { (index: index, at: $0, message: message) }
        }
        let slots = datable.map(\.index)
        let sorted = datable.sorted { $0.at != $1.at ? $0.at < $1.at : $0.index < $1.index }
        var out = messages
        for (slot, entry) in zip(slots, sorted) { out[slot] = entry.message }
        return out
    }
}

extension AdminProposal {
    /// The proposal of one service that waits on an admin (a lead sent it: `pending`), for Inicio's
    /// «Setlist propuesto» (Frank, 2026-12-16; inside the card since 2026-12-30). Matched by the service's id, never by
    /// its date: two specials can share a day, and a moved proposal keeps its service. Pure.
    static func pendingReview(forService id: String, in list: [AdminProposal]) -> AdminProposal? {
        list.first { $0.serviceId == id && $0.proposalStatus == .pending }
    }

    /// The row's second line: «De Anel · 5 canciones», each part only when it is known.
    var pendingReviewDetail: String {
        var parts: [String] = []
        if let leadName, !leadName.isEmpty { parts.append("De \(leadName)") }
        if !songs.isEmpty { parts.append(songs.count == 1 ? "1 canción" : "\(songs.count) canciones") }
        return parts.joined(separator: " · ")
    }
}

// MARK: Inicio's «Setlist propuesto» (Frank, 2026-12-30)

/// What Inicio's card draws about a proposal that waits on whoever is looking: nothing, the block in the place of
/// «Setlist pendiente», or the block under the setlist it would replace. Pure, so each case has its own test.
struct HomeProposalBlock: Equatable, Sendable {
    enum Place: Equatable, Sendable {
        /// The service has no setlist: the block stands where «Setlist pendiente» stood.
        case insteadOfEmpty
        /// The service has one: it stays as it is and the block goes under it, saying it would replace it.
        case underSetlist
    }

    /// One song as the block lists it: its place, its title and the key it would be sung in.
    struct Row: Equatable, Identifiable, Sendable {
        let number: Int
        let title: String
        /// «A», «F♯m»; a dash when the lead chose none.
        let key: String
        var id: Int { number }
        var spoken: String { key == HomeProposalBlock.noKey ? "\(number). \(title)" : "\(number). \(title), tono \(key)" }
    }

    /// Consecutive songs that share a medley tag (`MedleyTags.linked`), or one song alone.
    struct Run: Equatable, Identifiable, Sendable {
        let id: Int
        let rows: [Row]
        var medley: Bool { rows.count > 1 }
    }

    static let noKey = "—"
    static let title = "Setlist propuesto"
    static let waiting = "Por revisar"
    static let replaces = "Si la apruebas, reemplaza al setlist de arriba."
    static let carriesPastor = "Incluye un mensaje del pastor."
    static let carriesTeam = "Incluye un mensaje para el equipo."
    static let noSongs = "Esta propuesta no tiene canciones."
    static let approve = "Aprobar"
    static let see = "Ver propuesta"
    static let moved = "La propuesta cambió. Revísala de nuevo."
    static let gone = "Esta propuesta ya no está en la lista."

    let proposal: AdminProposal
    let place: Place

    /// `reviews`: whoever looks reviews proposals (an admin). Anyone else gets nothing, whatever the list holds.
    /// Matched by the service's id, so each day of a weekend gets its own and never the other's.
    static func make(serviceId: String, hasSetlist: Bool, reviews: Bool, proposals: [AdminProposal]) -> HomeProposalBlock? {
        guard reviews, let proposal = AdminProposal.pendingReview(forService: serviceId, in: proposals) else { return nil }
        return HomeProposalBlock(proposal: proposal, place: hasSetlist ? .underSetlist : .insteadOfEmpty)
    }

    /// «Setlist» over the block only where the section has no other title: the service's own setlist brings its own.
    var titlesSection: Bool { place == .insteadOfEmpty }

    /// «De Anel · 4 canciones».
    var detail: String { proposal.pendingReviewDetail }

    /// An approval needs songs (`ProposalReviewState.canDecide`): without them the block only leads to the proposal.
    var canApprove: Bool { !proposal.songs.isEmpty }

    var runs: [Run] {
        let tags = proposal.songs.map(\.medleyTag)
        var runs: [Run] = []
        for (index, song) in proposal.songs.enumerated() {
            let row = Row(number: index + 1, title: song.title, key: song.playKey.isEmpty ? Self.noKey : Transpose.shown(song.playKey))
            if index > 0, MedleyTags.linked(tags, at: index - 1), let last = runs.last {
                runs[runs.count - 1] = Run(id: last.id, rows: last.rows + [row])
            } else {
                runs.append(Run(id: index, rows: [row]))
            }
        }
        return runs
    }

    /// What an approval takes along besides the songs, in words: nothing is approved unseen.
    var carries: [String] {
        var lines: [String] = []
        if proposal.pastorMessage != nil { lines.append(Self.carriesPastor) }
        if proposal.teamNotes != nil { lines.append(Self.carriesTeam) }
        return lines
    }
}

extension ProposalReviewState {
    /// Inicio's «Aprobar»: the review the confirmation opens on. The block always draws the list's newest row, and
    /// the confirmation lists its songs again, so opening it is having looked: a state already held for this
    /// proposal is kept (with its lock, which only a read clears) and its pending notice is answered; any other
    /// starts from `shown`, with the reads so far passed over. The decision then carries `shown.rev` and nothing else.
    static func opening(_ shown: AdminProposal, held: ProposalReviewState?, read: Int) -> ProposalReviewState {
        if var kept = held, kept.proposal.id == shown.id, !kept.gone, kept.heldRev == shown.rev {
            kept.acknowledgeChange()
            return kept
        }
        var fresh = ProposalReviewState(proposal: shown)
        fresh.passOver(read: read)
        return fresh
    }

    /// The banner of a locked review, the same words wherever it shows.
    static func lockedTitle(blocked: Bool) -> String { blocked ? "No se pudo decidir" : "Propuesta actualizada" }
    static func lockedText(blocked: Bool) -> String {
        blocked
            ? "Esta propuesta tiene un problema que hay que arreglar desde la web."
            : "Cambió mientras la revisabas. Recarga y vuelve a revisar."
    }
}

struct AdminProposalsResponse: Decodable, Equatable, Sendable {
    let proposals: [AdminProposal]
}

/// The three decisions `/admin`'s «Propuestas» offers; the door refuses any other.
enum ProposalAction: String, Encodable, Sendable {
    case approve
    case requestChanges = "request_changes"
    case reopen
}

/// `PATCH /api/app/v1/admin/proposals/{id}`: the web's body. `rev` is the revision the admin
/// reviewed (`ProposalReviewState.beginDecision`), never one fetched for the purpose.
struct ProposalDecisionBody: Encodable, Equatable, Sendable {
    let action: ProposalAction
    let rev: String
    let adminNotes: String
}

/// The door's 200: the status after the call, whether it was a no-write replay, and what an
/// approval did with the leads' pastor's message (ADR-0087).
struct ProposalDecisionResponse: Decodable, Equatable, Sendable {
    var status: String? = nil
    var idempotent: Bool = false
    var pastorMessage: String? = nil
}

/// What became of one decision.
enum ProposalDecisionOutcome: Equatable, Sendable {
    case done(ProposalDecisionResponse)
    /// `409 stale_revision` / `bootstrap_completed_reload`: something moved; reload and look again.
    case conflict
    /// Any other `409`: the proposal has a problem a reload alone will not fix.
    case blocked
    /// `403`: no longer an admin.
    case forbidden
    /// `404`: the proposal is gone.
    case refused
    /// Any other `400`.
    case invalid
    /// `503`, any other status, a timeout or a lost answer: it may or may not have landed. A
    /// repeated identical decision is a no-write replay on the server, so retrying is safe.
    case failed
    /// Nothing was sent: a second tap, something else in flight, or the proposal moved while the
    /// sheet was open.
    case notSent

    /// What an approval left behind. The songs are on the service either way, but nobody sees a draft's.
    static func approvedText(published: Bool?) -> String {
        switch published {
        case true?: "Setlist publicado"
        case false?: "Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie."
        case nil: "Setlist aprobado"
        }
    }

    static let reloadCodes: Set<String> = ["stale_revision", "bootstrap_completed_reload"]

    private struct Refusal: Decodable { let error: String? }

    static func from(status: Int, data: Data) -> ProposalDecisionOutcome {
        switch status {
        case 200..<300:
            guard let answer = try? JSONDecoder().decode(ProposalDecisionResponse.self, from: data) else { return .failed }
            return .done(answer)
        case 400: return .invalid
        case 403: return .forbidden
        case 404: return .refused
        case 409:
            let code = (try? JSONDecoder().decode(Refusal.self, from: data))?.error ?? ""
            return reloadCodes.contains(code) ? .conflict : .blocked
        default: return .failed
        }
    }

    /// What the detail says after a decision that landed (the web's toasts).
    /// `published`: whether the team already sees the service; nil when the app cannot tell.
    static func doneText(_ answer: ProposalDecisionResponse, action: ProposalAction, published: Bool? = nil) -> String {
        if answer.idempotent { return "Ya estaba aplicado." }
        switch action {
        case .approve:
            switch answer.pastorMessage {
            case "copied": return "Aprobada. El mensaje del pastor quedó en el servicio."
            case "kept_existing": return "Aprobada. El servicio ya tenía otro mensaje del pastor; no se cambió (revísalo en la web)."
            case "failed": return "Aprobada, pero no se pudo pasar el mensaje del pastor. Pásalo desde la web."
            default: return approvedText(published: published) + (published == false ? "" : ".")
            }
        case .requestChanges: return "Cambios solicitados."
        case .reopen: return "Propuesta reabierta."
        }
    }
}

// MARK: The review state

/// One proposal open in the detail, and every rule about when a decision may be sent and with
/// which revision (spec D4). Pure: no network, no clock, so each rule has its own XCTest.
struct ProposalReviewState: Equatable, Sendable {
    /// What is on screen. Its `rev` is `heldRev`.
    private(set) var proposal: AdminProposal
    /// The fail-closed lock: a decision's 409, or a message whose server saw another revision.
    private(set) var locked = false
    /// Why it is locked, for the banner.
    private(set) var lockReason: ProposalDecisionOutcome?
    /// False after a reload changed what the admin decides on, until they say they looked again.
    private(set) var changeSeen = true
    /// The proposal left the list (decided into a past-dated status, or deleted).
    private(set) var gone = false
    private(set) var deciding = false
    private(set) var posting = false
    /// A past service's proposal from the «Aprobadas» history: shown for reference, never decided
    /// on and never written to (its thread is closed too).
    private(set) var archived = false
    /// The status a landed decision reported (spec D4, «the admin's own decision»). The next list
    /// read that lands compares the status with it instead of with the one on screen, so the
    /// admin's own decision raises no notice while another admin's decision in between still
    /// does. One landed read disarms it; a read that fails or waits never lands, so it stays.
    private(set) var expectedStatus: String?

    init(proposal: AdminProposal, archived: Bool = false) {
        self.proposal = proposal
        self.archived = archived
    }

    /// The revision a decision carries. Written only by a list read (`apply`).
    var heldRev: String { proposal.rev }

    var status: ProposalStatus? { proposal.proposalStatus }
    var reviewable: Bool { status == .pending || status == .changesRequested }

    func canDecide(_ action: ProposalAction) -> Bool {
        guard !archived, !deciding, !posting, !locked, changeSeen, !gone else { return false }
        switch action {
        case .approve: return reviewable && !proposal.songs.isEmpty
        case .requestChanges: return reviewable
        case .reopen: return status == .approved
        }
    }

    /// A locked proposal may still take a message, as on the web.
    var canPost: Bool { !archived && !deciding && !posting && !gone && proposal.threadOpen }

    /// A list read may land on the detail only when nothing is in flight.
    var canApply: Bool { !deciding && !posting }

    enum Begin: Equatable {
        case send(rev: String)
        /// Something is in flight or the action is not allowed now: send nothing, say nothing.
        case busy
        /// The proposal moved since the sheet was opened on `openedRev`: send nothing.
        case moved
    }

    /// A decision's confirming tap. `openedRev` is the revision on screen when the sheet or the
    /// confirmation opened.
    mutating func beginDecision(_ action: ProposalAction, openedRev: String) -> Begin {
        guard !deciding, !posting else { return .busy }
        // Before `canDecide`: a read that changed the content under an open sheet also moved the
        // revision, and the sheet must close saying so rather than go silent.
        guard openedRev == heldRev else { return .moved }
        guard canDecide(action) else { return .busy }
        deciding = true
        return .send(rev: heldRev)
    }

    mutating func finishDecision(_ outcome: ProposalDecisionOutcome) {
        deciding = false
        switch outcome {
        case .conflict, .blocked:
            locked = true
            lockReason = outcome
        case let .done(answer):
            // A `done` with no status in its answer arms nothing: the next read compares everything.
            expectedStatus = answer.status
        case .forbidden, .refused, .invalid, .failed, .notSent:
            break
        }
    }

    /// The proposal id to post to, or nil when a message cannot be sent now.
    mutating func beginMessage() -> String? {
        guard canPost else { return nil }
        posting = true
        return proposal.id
    }

    /// A message's answer. It NEVER adopts the answer's `rev`: that revision is read after the
    /// append, which asserts none, so a lead's save can be folded into it while the screen still
    /// shows the old songs. When the server saw another revision than the one held, it locks (the
    /// web's `postAndLock`); the reload that follows every message brings content and revision
    /// together.
    mutating func finishMessage(proposalId: String, observedRev: String?, messages: [ThreadMessage]?) {
        posting = false
        guard proposalId == proposal.id else { return }
        if let observedRev, observedRev != heldRev {
            locked = true
            lockReason = .conflict
        }
        if let messages { proposal.messages = messages }
    }

    /// A message that was not answered (or refused): only the flight ends.
    mutating func endMessage() { posting = false }

    /// A list read. Returns false (and changes nothing) while something is in flight; the detail
    /// reloads again when it ends. A read always clears the lock: the content and the revision on
    /// screen are then one document's. A change to what the admin decides on raises the notice
    /// and holds every decision until `acknowledgeChange`.
    @discardableResult
    mutating func apply(_ list: [AdminProposal]) -> Bool {
        guard canApply else { return false }
        let expected = expectedStatus
        expectedStatus = nil
        guard let row = list.first(where: { $0.id == proposal.id }) else {
            gone = true
            return true
        }
        let before = proposal.content
        let after = row.content
        let statusMoved = after.status != (expected ?? before.status)
        if statusMoved || !before.sameAsideFromStatus(after) { changeSeen = false }
        proposal = row
        gone = false
        locked = false
        lockReason = nil
        return true
    }

    mutating func acknowledgeChange() { changeSeen = true }

    // MARK: Which list read may land

    /// The number of the model's list read (`AppModel.adminProposalsLanded`) last applied here.
    private(set) var appliedRead = 0

    /// The detail's way in: applies `list` only when it comes from a read newer than the last one
    /// applied. A reload that failed or was superseded leaves the model's older list in place; it
    /// must not land again, or it would clear the lock, spend `expectedStatus` or erase a message
    /// just shown, with no fresh read behind it.
    @discardableResult
    mutating func land(_ list: [AdminProposal], read: Int) -> Bool {
        guard read > appliedRead, apply(list) else { return false }
        appliedRead = read
        return true
    }

    /// Reads that arrived during a flight predate what its answer showed (a decision's status, a
    /// lock, a message in the thread): they are passed over, and the next read brings the truth.
    mutating func passOver(read: Int) { appliedRead = max(appliedRead, read) }
}

// MARK: «Aprobadas» history (Frank, 2026-12-01)

/// The approved proposals of past services, loaded a month at a time, newest month first
/// (`GET /api/app/v1/admin/proposals?month=YYYY-MM`). Read-only: nothing here is ever decided on.
struct ApprovedHistory: Equatable, Sendable {
    struct Month: Equatable, Identifiable, Sendable {
        /// `YYYY-MM`.
        let id: String
        let proposals: [AdminProposal]

        /// «Noviembre 2026».
        var title: String { ServiceDay.monthHeader(id + "-01") }
    }

    /// One month's read: its month and the number `begin` gave it. Only the read that began
    /// last lands, so an answer from before a `restart` (same month, older number) never does.
    struct Read: Equatable, Sendable {
        let month: String
        let number: Int
    }

    /// The CDMX day this history was read for. The server cuts it at that day's `today`, and the
    /// live list starts on the current day, so a history from an earlier day would lose the
    /// services in between: the screen restarts it when the day differs.
    private(set) var day: String
    /// The months loaded so far, newest first.
    private(set) var months: [Month] = []
    /// The month the next «Ver …» loads: older than every loaded one.
    private(set) var next: String
    /// The read on its way (one at a time: each one decides the next).
    private(set) var inFlight: Read?
    /// The last read's failure, for a line and «Intentar de nuevo».
    private(set) var failed: String?
    /// Counts every `begin`, across restarts.
    private var reads = 0

    /// Proposals exist only since the app has had them: nothing to page back to before this.
    static let floor = "2025-01"

    /// The arrival shows this many months (the current one and the one before) before any tap.
    static let arrivalMonths = 2

    init(day: String) {
        self.day = day
        next = String(day.prefix(7))
    }

    /// The month on its way, for the spinner.
    var loading: String? { inFlight?.month }

    var canLoadOlder: Bool { inFlight == nil && next >= Self.floor }

    /// The arrival is incomplete and nothing stops it: no failure shown, and older months remain.
    var wantsArrival: Bool { months.count < Self.arrivalMonths && failed == nil && next >= Self.floor }

    /// Back to nothing, for `day`. A read still on its way can no longer land.
    mutating func restart(day: String) {
        self.day = day
        months = []
        next = String(day.prefix(7))
        inFlight = nil
        failed = nil
    }

    /// Starts the next month's read; nil while one is on its way or nothing older is left.
    mutating func begin() -> Read? {
        guard canLoadOlder else { return nil }
        reads += 1
        let read = Read(month: next, number: reads)
        inFlight = read
        failed = nil
        return read
    }

    /// A month's answer. Only the read that began last lands; its rows go newest first.
    mutating func landed(_ read: Read, _ proposals: [AdminProposal]) {
        guard inFlight == read else { return }
        let sorted = proposals.sorted { $0.service.date > $1.service.date }
        months.append(Month(id: read.month, proposals: sorted))
        next = Self.monthBefore(read.month)
        inFlight = nil
    }

    mutating func failedRead(_ read: Read, _ message: String) {
        guard inFlight == read else { return }
        inFlight = nil
        failed = message
    }

    /// A read the screen stopped waiting for (it left the filter): no failure to show, and the
    /// same month is read again the next time.
    mutating func abandoned(_ read: Read) {
        guard inFlight == read else { return }
        inFlight = nil
    }

    /// «Ver octubre 2026».
    var olderLabel: String { "Ver " + ServiceDay.monthHeader(next + "-01").lowercased(with: Locale(identifier: "es_MX")) }

    static func monthBefore(_ month: String) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return month }
        let (y, m) = (parts[0], parts[1])
        return m == 1 ? String(format: "%04d-12", y - 1) : String(format: "%04d-%02d", y, m - 1)
    }

    /// Today in Mexico City, `YYYY-MM-DD`: the server's `today`.
    static func currentDay(now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City") ?? .current
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1)
    }
}

