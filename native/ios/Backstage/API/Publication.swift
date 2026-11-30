import Foundation

// An admin publishes a draft service, or unpublishes a published one, from the app (ADR-0091 A-W3;
// spec `docs/superpowers/specs/2026-11-30-native-publish-design.md`). The server's writers are the
// web's (`publishReady`, `unpublishRoles`); this file holds the app's side:
//
//  - the read (`GET /api/app/v1/admin/publication/{roleId}`, app/utils/appPublication.ts): the
//    header, the team, the verdict and the revision, all from ONE server snapshot (D2);
//  - the write bodies, key for key as `native/contract/publication-bodies.json` says (A8);
//  - what a write's answer means (`PublicationWriteOutcome`);
//  - `PublicationRules` (which action, which copy) and `PublicationState`, the one place that
//    decides what a read or an answer does to the screen. Its rules: one write at a time; nothing
//    is ever resent by itself; a lost answer is settled by ONE read, never by a write (D5); a
//    confirmation shows only what its own read returned, and closes when a newer read differs (D6).

// MARK: The wire

struct Publication: Decodable, Equatable, Sendable {
    struct Service: Decodable, Equatable, Sendable {
        let id: String
        let kind: AppService.Kind
        /// `YYYY-MM-DD`, or `""` for an invalid role (A6): then the title stands alone.
        let date: String
        let time: String?
        let title: String
        /// Names only, the Lead seat's order.
        let leads: [String]
    }

    struct Seat: Decodable, Equatable, Sendable {
        let seat: String
        let names: [String]
    }

    /// A blocker or refusal: the code the phone may branch on, the label it shows.
    struct Line: Decodable, Equatable, Sendable {
        let code: String
        let label: String
    }

    enum State: String, Decodable, Sendable {
        case draft, published
    }

    let service: Service
    let team: [Seat]
    /// `none`, `incomplete`, `ready` or `other`; a string so a new value never fails the read.
    let setlist: String
    let state: State
    /// The role's revision the write asserts; nil when the server could not read it safely.
    let rev: String?
    let ready: Bool
    let canPublish: Bool
    let canOverride: Bool
    let canUnpublish: Bool
    let workflow: [Line]
    let hard: [Line]
    let refusals: [Line]
    /// How many people the publish notifies (the role's assigned members, de-duplicated).
    let assignees: Int
}

/// `POST …/publish`. `acknowledgedBlockers` is sent only for «Publicar de todos modos»: the
/// workflow codes the confirmation showed, in the read's order. The door builds the writer body.
struct PublishBody: Encodable, Equatable, Sendable {
    let rev: String
    var acknowledgedBlockers: [String]? = nil

    private enum CodingKeys: String, CodingKey { case rev, acknowledgedBlockers }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(rev, forKey: .rev)
        // Absent, never `null`: the door reads «absent» as the ready mode.
        try c.encodeIfPresent(acknowledgedBlockers, forKey: .acknowledgedBlockers)
    }
}

/// `POST …/unpublish`.
struct UnpublishBody: Encodable, Equatable, Sendable {
    let rev: String
}

/// What became of one publish or unpublish, read from the status and `error` only.
enum PublicationWriteOutcome: Equatable, Sendable {
    /// `200 {published: true}` / `200 {unpublished: true}`.
    case done
    /// `400`, `404` or `409`: refused, nothing written. The code picks the line (D5).
    case refused(String)
    /// `403`: not an admin any more.
    case forbidden
    /// A lost answer, `503` or any other status: it may have landed. Only a read decides (D5).
    case unknown

    private struct Refusal: Decodable { let error: String? }
    private struct Answer: Decodable {
        let published: Bool?
        let unpublished: Bool?
    }

    static func from(status: Int, data: Data) -> PublicationWriteOutcome {
        switch status {
        case 200..<300:
            // A success the phone cannot read is still «maybe»: the check read settles it.
            guard let answer = try? JSONDecoder().decode(Answer.self, from: data),
                  answer.published == true || answer.unpublished == true else { return .unknown }
            return .done
        case 400, 404, 409:
            return .refused((try? JSONDecoder().decode(Refusal.self, from: data))?.error ?? "error")
        case 403:
            return .forbidden
        default:
            return .unknown
        }
    }
}

// MARK: The rules

enum PublicationWrite: Equatable, Sendable {
    case publish
    /// «Publicar de todos modos»: the read's workflow codes go as `acknowledgedBlockers`.
    case override
    case unpublish

    /// The state a landed write leaves.
    var target: Publication.State { self == .unpublish ? .draft : .published }
}

enum PublicationRules {
    /// What the draft detail's card offers (D6).
    enum Action: Equatable, Sendable {
        case publish
        case override(pending: [String])
        /// Neither: the reasons, never empty.
        case blocked([String])
        case alreadyPublished
    }

    static func action(for read: Publication) -> Action {
        if read.state == .published { return .alreadyPublished }
        if read.canPublish { return .publish }
        if read.canOverride { return .override(pending: read.workflow.map(\.label)) }
        let reasons = read.hard.isEmpty ? read.refusals.map(\.label) : read.hard.map(\.label)
        return .blocked(reasons.isEmpty ? ["No está listo para publicarse."] : reasons)
    }

    /// The publish confirmation's notice line (D6, A4).
    static func notifyLine(assignees: Int) -> String {
        switch assignees {
        case 0: return "Nadie está asignado todavía."
        case 1: return "Se avisa a la persona asignada (correo y notificación, según sus preferencias)."
        default: return "Se avisa a las \(assignees) personas asignadas (correo y notificación, según sus preferencias)."
        }
    }

    static let setlistLine = "Si ya tiene canciones, el «Setlist listo» se envía por correo a todo el equipo de alabanza."
    static let unpublishLine = "El equipo deja de verlo. No se avisa a nadie."
    static let fixOnWebLine = "Arréglalo en la web (Admin → Servicios)."
    static let changedCopy = "El servicio cambió; revísalo de nuevo."
    /// A3: after a check that shows the old state. Never «no se publicó»: a late landing is possible.
    static let notConfirmedCopy = "No se confirmó el cambio. Revisa y vuelve a intentar."
    static let unknownCopy = "No sabemos si se guardó."
    static let forbiddenCopy = "Publicar y despublicar es solo para los admins."
    static let unsafeRevCopy = "No se pudo leer el servicio con seguridad. Revísalo en la web."
    static let cannotUnpublishCopy = "No se puede despublicar desde el teléfono. Revísalo en la web."
    static let alreadyDraftCopy = "Ya no está publicado."
    static let missingCopy = "Este servicio ya no existe."
    static let readFailedCopy = "No se pudo revisar el servicio. Intenta de nuevo."

    /// The line shown with the fresh read after a refusal (D5, A2).
    static func refusalCopy(_ code: String) -> String {
        switch code {
        case "stale_revision": return "El servicio cambió mientras lo veías. Revisa y vuelve a intentar."
        case "integrity_conflict", "ambiguous_target": return "Hay un problema con los datos de este servicio. Revísalo en la web."
        case "not_found": return missingCopy
        case "bootstrap_completed_reload": return "Se preparó el servicio para guardarse. Vuelve a intentar."
        // The lock's preparation could not be confirmed: reconcile on the web before retrying.
        case "bootstrap_outcome_unknown": return "No se pudo confirmar la preparación del servicio. Revísalo en la web."
        default: return "No se pudo. Intenta de nuevo."
        }
    }

    /// Whether a newer read still shows what an open confirmation showed (D6): the revision it
    /// sends, the header, the team, which button it offers, and the pending codes it acknowledges.
    static func sameAsShown(_ shown: Publication, _ read: Publication) -> Bool {
        shown.rev == read.rev
            && shown.service == read.service
            && shown.team == read.team
            && shown.canPublish == read.canPublish
            && shown.canOverride == read.canOverride
            && shown.canUnpublish == read.canUnpublish
            && shown.workflow.map(\.code) == read.workflow.map(\.code)
            // Not in D6's list, but both are drawn: a setlist that gains songs widens who is
            // mailed («Setlist listo») without moving the role's revision.
            && shown.setlist == read.setlist
            && shown.assignees == read.assignees
    }

    /// Whether a read shows the write as landed (D5): published after a publish, draft after an
    /// unpublish.
    static func landed(_ write: PublicationWrite, in read: Publication) -> Bool {
        read.state == write.target
    }
}

// MARK: The screen's state

/// One service's publication, as a screen shows it. Pure, so each rule has its own XCTest.
struct PublicationState: Equatable, Sendable {
    enum Phase: Equatable, Sendable {
        case idle
        /// The write is on its way.
        case writing(PublicationWrite)
        /// Its answer was lost (or a 503): ONE read is deciding.
        case checking(PublicationWrite)
        /// That read failed too: «No sabemos si se guardó», with «Comprobar de nuevo» (a read).
        case unknown(PublicationWrite)
    }

    /// What a write's answer, or a check read, came to.
    enum Settled: Equatable, Sendable {
        /// The state the admin asked for is the state now: reload the lists, leave the screen.
        case landed(PublicationWrite)
        /// Refused or not confirmed: the screen re-reads (if it has no fresh read) and stays.
        case stays
        /// The answer was lost: make the check read now.
        case check
    }

    /// The newest read that landed.
    private(set) var shown: Publication?
    /// An open confirmation: the read it was opened from (and still shows), and its write.
    struct Confirmation: Equatable, Sendable {
        let read: Publication
        let write: PublicationWrite
    }

    /// nil = no confirmation open.
    private(set) var confirming: Confirmation?
    private(set) var phase: Phase = .idle
    /// One line under the card (a refusal, a change, «no se confirmó»).
    var notice: String?
    /// Bumped whenever a write ends: a read started before that must not land over its result.
    private(set) var epoch = 0
    private var readsStarted = 0
    private var lastLanded = 0

    struct ReadTicket: Equatable, Sendable {
        let epoch: Int
        let number: Int
    }

    init(shown: Publication? = nil) { self.shown = shown }

    /// A write is on its way or its fate is being checked: no other write, no dismiss, no pop.
    var busy: Bool {
        switch phase {
        case .writing, .checking: return true
        case .idle, .unknown: return false
        }
    }

    mutating func startRead() -> ReadTicket {
        readsStarted += 1
        return ReadTicket(epoch: epoch, number: readsStarted)
    }

    /// A read of the door. Refused while a write is in flight or being checked, while its fate is
    /// unknown (only a check read, `settleCheck`, ends that), when a write ended after it started,
    /// and when a later read already landed. An open confirmation closes when the read differs
    /// from what it shows (D6).
    @discardableResult
    mutating func adopt(_ read: Publication, ticket: ReadTicket) -> Bool {
        guard phase == .idle, ticket.epoch == epoch, ticket.number > lastLanded else { return false }
        shown = read
        lastLanded = ticket.number
        if let open = confirming, !PublicationRules.sameAsShown(open.read, read) {
            confirming = nil
            notice = PublicationRules.changedCopy
        }
        return true
    }

    /// Opens the confirmation on the read shown now, if it offers `write`.
    @discardableResult
    mutating func openConfirmation(_ write: PublicationWrite) -> Bool {
        guard phase == .idle, let read = shown, offers(write, read) else { return false }
        confirming = Confirmation(read: read, write: write)
        notice = nil
        return true
    }

    mutating func cancelConfirmation() {
        guard !busy else { return }
        confirming = nil
    }

    private func offers(_ write: PublicationWrite, _ read: Publication) -> Bool {
        guard read.rev != nil else { return false }
        switch write {
        case .publish: return read.canPublish
        case .override: return read.canOverride && !read.workflow.isEmpty
        case .unpublish: return read.canUnpublish
        }
    }

    /// Starts the open confirmation's write: the body is built from THAT read only.
    mutating func beginWrite() -> WriteRequest? {
        guard phase == .idle, let open = confirming, offers(open.write, open.read), let rev = open.read.rev else { return nil }
        let read = open.read
        let write = open.write
        phase = .writing(write)
        switch write {
        case .publish: return .publish(PublishBody(rev: rev))
        case .override: return .publish(PublishBody(rev: rev, acknowledgedBlockers: read.workflow.map(\.code)))
        case .unpublish: return .unpublish(UnpublishBody(rev: rev))
        }
    }

    enum WriteRequest: Equatable, Sendable {
        case publish(PublishBody)
        case unpublish(UnpublishBody)
    }

    /// The write's answer.
    mutating func answered(_ outcome: PublicationWriteOutcome) -> Settled {
        guard case .writing(let write) = phase else { return .stays }
        switch outcome {
        case .done:
            end()
            confirming = nil
            return .landed(write)
        case .refused(let code):
            end()
            confirming = nil
            notice = PublicationRules.refusalCopy(code)
            return .stays
        case .forbidden:
            end()
            confirming = nil
            notice = PublicationRules.forbiddenCopy
            return .stays
        case .unknown:
            phase = .checking(write)
            return .check
        }
    }

    /// «Comprobar de nuevo» after an unknown: another READ, never a write.
    mutating func recheck() -> Bool {
        guard case .unknown(let write) = phase else { return false }
        phase = .checking(write)
        return true
    }

    /// The check read (nil = it failed). The action comes back only after a read that shows the
    /// old state, with that read's revision (D5).
    mutating func settleCheck(_ read: Publication?) -> Settled {
        guard case .checking(let write) = phase else { return .stays }
        guard let read else {
            phase = .unknown(write)
            notice = PublicationRules.unknownCopy
            return .stays
        }
        end()
        shown = read
        lastLanded = readsStarted
        confirming = nil
        if PublicationRules.landed(write, in: read) {
            notice = nil
            return .landed(write)
        }
        notice = PublicationRules.notConfirmedCopy
        return .stays
    }

    /// The check read found the service gone (404): nothing is left to decide, and the write ends.
    mutating func abandonCheck() {
        guard case .checking = phase else { return }
        end()
        confirming = nil
        notice = PublicationRules.missingCopy
    }

    private mutating func end() {
        phase = .idle
        epoch += 1
    }
}
