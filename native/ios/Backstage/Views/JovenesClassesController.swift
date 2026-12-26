import Foundation
import Observation

/// «Clases del grupo» on the phone (J2b D1, D6): one group's rosters, read when the section first shows, on pull to
/// refresh, on another group, after every landed write, and on coming back after five minutes or on another CDMX day.
/// Held in memory only, by the planner screen: the marked days a reader may see go when the screen goes.
@MainActor
@Observable
final class JovenesClassesController {
    enum Phase: Equatable {
        case loading
        case loaded(ClassesBody)
        /// 403 `not_allowed`: no group of this account's is one it plans the classes of, in the server's words.
        case notAllowed(String)
        /// The guard's 403 or the rollout's 404: this account no longer plans Jóvenes.
        case unavailable
        case failed
    }

    /// The model's calls, apart so a test can stand in for them.
    struct Calls {
        let load: @MainActor (_ group: String?) async -> PlannerRead<ClassesBody>
        let preview: @MainActor (_ token: String) async -> PlannerRead<ShiftPreview>
        let write: @MainActor (_ request: ClassWriteRequest) async -> PlannerWrite
        let book: @MainActor (_ body: BookChunkBody) async -> BookAnswer
        let refreshMe: @MainActor () async -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(
                load: { await model.jovenesClasses(group: $0) },
                preview: { await model.jovenesShiftPreview(token: $0) },
                write: { await model.jovenesClassWrite($0) },
                book: { await model.jovenesBookChunk($0) },
                refreshMe: { await model.refreshMe() }
            )
        }
    }

    private(set) var phase: Phase = .loading
    /// A read failed while a group was on screen: it stays, and a line says so.
    private(set) var reloadFailed = false
    /// Another group was asked for and its read is on the way.
    private(set) var moving = false
    /// The roster on screen (its series); nil = the first, as the web's `picked`.
    var picked: String?
    /// «Anteriores» unfolded.
    var showPast = false
    /// The class whose «Hecho» is on the way: every box waits for it (A9), and its card greys.
    private(set) var ticking: String?
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var started = false
    /// The group asked for; nil until the first answer names the first plannable one.
    @ObservationIgnored private var wanted: String?
    /// The newest read: an older one that lands late never replaces it.
    @ObservationIgnored private var reads = 0

    var body: ClassesBody? {
        if case .loaded(let body) = phase { return body }
        return nil
    }

    func attach(_ calls: Calls) {
        if self.calls == nil { self.calls = calls }
    }

    func loadIfNeeded() async {
        guard !started else { return }
        started = true
        await reload()
    }

    /// Reads the group on screen again. True when this read's answer is the one on screen now.
    @discardableResult
    func reload() async -> Bool {
        await read(wanted)
    }

    /// The group chips.
    func show(group: String) async {
        // A «Hecho» on the way rereads the group on screen when it lands; a switch now would be superseded by it.
        guard group != body?.group, ticking == nil else { return }
        moving = true
        let landed = await read(group)
        if landed {
            picked = nil
            showPast = false
        }
        moving = false
    }

    private func read(_ group: String?) async -> Bool {
        guard let calls else { return false }
        reads += 1
        let read = reads
        let answer = await calls.load(group)
        guard read == reads else { return false }
        switch answer {
        case .loaded(let body):
            phase = .loaded(body)
            wanted = body.group
            loadedAt = Date()
            reloadFailed = false
            return true
        case .notAllowed(let words):
            // The group asked for is no longer one this person plans (a leader who stopped leading it): the first
            // one they still plan, once.
            if group != nil {
                wanted = nil
                return await self.read(nil)
            }
            phase = .notAllowed(words)
            return false
        case .unavailable:
            phase = .unavailable
            await calls.refreshMe()
            return false
        case .failed, .gone:
            if case .loaded = phase { reloadFailed = true } else { phase = .failed }
            return false
        }
    }

    /// «Intentar de nuevo»: the skeleton while it tries.
    func retry() async {
        phase = .loading
        await reload()
    }

    /// Back in the foreground: five minutes, or another CDMX day than the answer's `today` (J1's rule).
    func refreshIfStale(now: Date = Date()) async {
        guard let body, let loadedAt else { return }
        if JovenesController.isStale(loadedAt: loadedAt, today: body.today, now: now) { await reload() }
    }

    func preview(token: String) async -> PlannerRead<ShiftPreview> {
        guard let calls else { return .failed }
        return await calls.preview(token)
    }

    func write(_ request: ClassWriteRequest) async -> PlannerWrite {
        guard let calls else { return .unknown }
        return await calls.write(request)
    }

    func book(_ body: BookChunkBody) async -> BookAnswer {
        guard let calls else { return .unknown }
        return await calls.book(body)
    }

    /// The card's «Hecho» (D4c): one door, no optimistic flip; the card greys until the roster is read again. A lost
    /// answer is never repeated (a repeat could undo it): the roster is read instead.
    func toggleDone(_ card: ClassCard, toast: (AppToast) -> Void) async {
        guard ticking == nil, !moving, !card.isGap, let rev = card.rev else { return }
        ticking = card.token
        defer { ticking = nil }
        let answer = await write(.done(token: card.token, body: ClassDoneBody(rev: rev, seenDate: card.date, done: !card.done)))
        switch answer {
        case .saved, .alreadyCreated:
            await reload()
        case .stale:
            toast(.bad(ClassesCopy.stale))
            await reload()
        case .gone:
            toast(.bad(ClassesCopy.gone))
            await reload()
        case .notAllowed(let words), .refused(let words):
            toast(.bad(words))
        case .notRun:
            toast(.bad(PlannerCopy.notRun))
        case .unknown:
            toast(.bad(ClassesCopy.unknownWrite))
            await reload()
        case .noAccess:
            await lostAccess()
        }
    }

    /// A write door said Jóvenes is no longer this account's (the guard's 403 or the rollout's 404).
    func lostAccess() async {
        phase = .unavailable
        await calls?.refreshMe()
    }
}
