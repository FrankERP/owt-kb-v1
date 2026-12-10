import Foundation
import Observation

/// Jóvenes' answer on the phone (J1 D8): loaded when the tab first appears, on pull to refresh, after a save, and on
/// coming back to the app after five minutes or on another CDMX day than the answer's. Held in memory only, by the
/// tabs view (`MainTabs`), so it goes with the person: nothing of it reaches the next one (A3).
@MainActor
@Observable
final class JovenesController {
    enum Phase: Equatable {
        case loading
        case loaded(JovenesBody)
        /// The door said this account is not in Jóvenes (403) or the rollout is closed (404).
        case unavailable
        case failed
        /// A meeting read by token (J2a D3b) is not there for this reader any more.
        case gone
    }

    /// The model's calls, apart so a test can stand in for them.
    struct Calls {
        let load: @MainActor () async -> JovenesLoad
        let save: @MainActor (_ token: String, _ part: String, _ body: JovenesPartBody) async -> JovenesPartSave
        let refreshMe: @MainActor () async -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(
                load: { await model.jovenes() },
                save: { token, part, body in await model.saveJovenesPart(token: token, part: part, body: body) },
                refreshMe: { await model.refreshMe() }
            )
        }

        /// One meeting by token (J2a D3b): the planner opens a meeting (a draft too) through its own door, in J1's
        /// body shape, so J1's page and «Mi parte» work unchanged.
        @MainActor
        static func meeting(_ model: AppModel, token: String, date: String) -> Calls {
            Calls(
                load: { await model.jovenesMeeting(token: token, date: date) },
                save: { token, part, body in await model.saveJovenesPart(token: token, part: part, body: body) },
                refreshMe: { await model.refreshMe() }
            )
        }
    }

    private(set) var phase: Phase = .loading
    /// A reload failed while a list was on screen: the list stays, and a line says so.
    private(set) var reloadFailed = false
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var started = false
    /// The newest read: an older one that lands late never replaces it.
    @ObservationIgnored private var reads = 0

    var body: JovenesBody? {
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

    /// Reads again. True when this read's answer is the one on screen now.
    @discardableResult
    func reload() async -> Bool {
        guard let calls else { return false }
        reads += 1
        let read = reads
        let answer = await calls.load()
        guard read == reads else { return false }
        switch answer {
        case .loaded(let body):
            phase = .loaded(body)
            loadedAt = Date()
            reloadFailed = false
            return true
        case .unavailable:
            phase = .unavailable
            await calls.refreshMe()
            return false
        case .failed:
            if case .loaded = phase { reloadFailed = true } else { phase = .failed }
            return false
        case .gone:
            phase = .gone
            return false
        }
    }

    /// «Intentar de nuevo»: the skeleton while it tries.
    func retry() async {
        phase = .loading
        await reload()
    }

    /// Back in the foreground (D8): five minutes, or another CDMX day than the answer's `today`.
    func refreshIfStale(now: Date = Date()) async {
        guard let body, let loadedAt else { return }
        if Self.isStale(loadedAt: loadedAt, today: body.today, now: now) { await reload() }
    }

    nonisolated static func isStale(loadedAt: Date, today: String, now: Date) -> Bool {
        now.timeIntervalSince(loadedAt) >= 300 || cdmxDay(now) != today
    }

    nonisolated static func cdmxDay(_ now: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: now)
    }

    func save(token: String, part: String, body: JovenesPartBody) async -> JovenesPartSave {
        guard let calls else { return .unknown }
        return await calls.save(token, part, body)
    }

    /// A11: what was sent, in memory, with the answered revision, before the reload.
    func applySaved(token: String, part: String, values: JovenesPartValues, rev: String?) {
        guard case .loaded(var body) = phase else { return }
        body.applySaved(token: token, part: part, values: values, rev: rev)
        phase = .loaded(body)
    }

    /// The part door said Jóvenes is no longer this account's (D5): `me` again, and the screen says so.
    func lostAccess() async {
        phase = .unavailable
        await calls?.refreshMe()
    }
}
