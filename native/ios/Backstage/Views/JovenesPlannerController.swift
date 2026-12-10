import Foundation
import Observation

/// «Planear Jóvenes»'s month on the phone (J2a D8): read when the screen opens, on pull to refresh, on the ‹ ›
/// arrows, after every landed write, and on coming back to the app after five minutes or on another CDMX day. Held
/// in memory only, by the screen: an admin's copy of everyone's marked days goes when the screen goes.
@MainActor
@Observable
final class JovenesPlannerController {
    enum Phase: Equatable {
        case loading
        case loaded(PlannerBody)
        /// The guard's 403 or the rollout's 404: this account no longer plans Jóvenes (A12).
        case unavailable
        case failed
    }

    /// The model's calls, apart so a test can stand in for them.
    struct Calls {
        let load: @MainActor (_ month: String?) async -> PlannerRead<PlannerBody>
        let program: @MainActor (_ token: String, _ date: String) async -> PlannerRead<PlannerProgram>
        let write: @MainActor (_ request: PlannerWriteRequest) async -> PlannerWrite
        let refreshMe: @MainActor () async -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(
                load: { await model.jovenesPlanner(month: $0) },
                program: { await model.jovenesProgram(token: $0, date: $1) },
                write: { await model.jovenesPlannerWrite($0) },
                refreshMe: { await model.refreshMe() }
            )
        }
    }

    private(set) var phase: Phase = .loading
    /// A read failed while a month was on screen: the month stays, and a line says so.
    private(set) var reloadFailed = false
    /// The ‹ › arrows asked for another month and its read is on the way.
    private(set) var moving = false
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var started = false
    /// The month asked for; nil until the first answer names the server's current month.
    @ObservationIgnored private var wanted: String?
    /// The newest read: an older one that lands late never replaces it.
    @ObservationIgnored private var reads = 0

    var body: PlannerBody? {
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

    /// Reads the month on screen again. True when this read's answer is the one on screen now.
    @discardableResult
    func reload() async -> Bool {
        await read(wanted)
    }

    /// The ‹ › arrows, or the month a saved meeting moved to (the web's push).
    func show(month: String) async {
        guard month != body?.month else { return }
        moving = true
        let landed = await read(month)
        if landed { wanted = month }
        moving = false
    }

    private func read(_ month: String?) async -> Bool {
        guard let calls else { return false }
        reads += 1
        let read = reads
        let answer = await calls.load(month)
        guard read == reads else { return false }
        switch answer {
        case .loaded(let body):
            phase = .loaded(body)
            wanted = body.month
            loadedAt = Date()
            reloadFailed = false
            return true
        case .unavailable, .notAllowed:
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

    func program(token: String, date: String) async -> PlannerRead<PlannerProgram> {
        guard let calls else { return .failed }
        return await calls.program(token, date)
    }

    func write(_ request: PlannerWriteRequest) async -> PlannerWrite {
        guard let calls else { return .unknown }
        return await calls.write(request)
    }

    /// A write door said Jóvenes is no longer this account's (the guard's 403 or the rollout's 404).
    func lostAccess() async {
        phase = .unavailable
        await calls?.refreshMe()
    }
}
