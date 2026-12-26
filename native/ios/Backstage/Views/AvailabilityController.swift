import SwiftUI

// «Disponibilidad»'s calls and state (ADR-0091 A-M5, spec D8, D9). One read feeds the whole screen; one
// write at a time; every write sends exactly the option the admin saw (captured by value when drawn) and
// nothing looked up again; after every write but an unknown one, a quiet reread. An unknown outcome is
// settled only by «Comprobar» on a reread that could judge — the phone never retries a write by itself.

/// The four calls, injected so the tests drive the state machine without a network.
struct AvailabilityCalls {
    let read: @MainActor () async -> AvailabilityReadOutcome
    let apply: @MainActor (AvailabilityApplyBody) async -> AvailabilityWriteOutcome
    let keep: @MainActor (AvailabilityKeepBody) async -> AvailabilityWriteOutcome
    let sweep: @MainActor () async -> AvailabilitySweepOutcome

    @MainActor
    static func live(_ model: AppModel) -> AvailabilityCalls {
        AvailabilityCalls(
            read: { await model.availabilityRead() },
            apply: { await model.availabilityApply($0) },
            keep: { await model.availabilityKeep($0) },
            sweep: { await model.availabilitySweep() }
        )
    }
}

enum AvailabilityLens: Hashable {
    case conflicts, dates, people
}

/// The sheets of the screen. One at a time; moving from one to another replaces it.
enum AvailabilitySheet: Identifiable, Equatable {
    /// S1, with the conflict as it was drawn.
    case options(AvailabilityOpen)
    /// S2, with the option captured when it opened.
    case confirm(AvailabilityConfirm)
    /// S3.
    case service(String)
    /// S4.
    case person(String)
    /// «Abrir el servicio»: the team editor (A-W4).
    case team(roleId: String, date: String)
    case more
    case legend

    var id: String {
        switch self {
        case .options(let c): "options|\(c.id)"
        case .confirm(let c): "confirm|\(c.conflictId)"
        case .service(let id): "service|\(id)"
        case .person(let token): "person|\(token)"
        case .team(let roleId, _): "team|\(roleId)"
        case .more: "more"
        case .legend: "legend"
        }
    }
}

/// S2's captured value: what it shows and the exact body it sends, frozen when it opened (D9).
struct AvailabilityConfirm: Equatable {
    let conflictId: String
    let person: String
    let service: String
    let published: Bool
    let seats: [AvailabilitySeat]
    let lines: [String]
    let body: AvailabilityApplyBody

    init(_ conflict: AvailabilityOpen, fallback: AvailabilityFallback, person: String) {
        conflictId = conflict.id
        self.person = person
        service = conflict.service
        published = conflict.published
        seats = fallback.seats
        lines = fallback.breaks.map(\.line)
        body = .of(conflict, fallback: fallback)
    }
}

/// A person assigned on a day they marked, read from the overview (the bare list when blocked).
struct AvailabilityBare: Identifiable, Equatable {
    let service: AvailabilityOverview.Service
    let marked: AvailabilityOverview.Marked
    var id: String { "\(service.roleId)|\(marked.person)" }
}

@MainActor
@Observable
final class AvailabilityController {
    enum Phase: Equatable {
        case loading
        /// The read failed and there is nothing to show (level 1). The server's sentence, when it gave one.
        case failed(String?)
        case ready
    }

    /// A line on a card (or at the top of the lens when its card is gone).
    enum Strip: Equatable {
        case refused(String)
        /// «No sabemos si se guardó.» · «Comprobar».
        case unknown
        case settled(String)
    }

    /// What an unknown write was, so «Comprobar» knows what «saved» looks like (D8, A3).
    enum Pending: Equatable {
        case apply(AvailabilityKey)
        case keep(AvailabilityKey)
        case undo(AvailabilityKey)

        var key: AvailabilityKey {
            switch self {
            case .apply(let k), .keep(let k), .undo(let k): k
            }
        }
    }

    let calls: AvailabilityCalls
    private let now: () -> Date

    private(set) var phase: Phase = .loading
    private(set) var answer: AvailabilityAnswer?
    /// A refresh after a good read failed: the content stays, every write is off (level 3).
    private(set) var stale = false
    private(set) var refreshing = false
    /// The conflict id, or «sweep», whose request is in flight.
    private(set) var busy: String?
    /// The conflict whose «Comprobar» is reading.
    private(set) var checking: String?
    /// Lines by conflict id.
    private(set) var strips: [String: Strip] = [:]
    private(set) var pending: [String: Pending] = [:]
    /// «Revisar ahora»'s last refusal.
    private(set) var sweepLine: String?
    /// When the shown answer was read.
    private(set) var readAt: Date?
    var lens: AvailabilityLens = .conflicts
    var sheet: AvailabilitySheet?
    /// A toast the screen hands to the app once.
    var toast: AppToast?

    // Haptics
    private(set) var successes = 0
    private(set) var refusals = 0
    private(set) var failures = 0

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var lastForeground: Date?

    init(calls: AvailabilityCalls, now: @escaping () -> Date = Date.init) {
        self.calls = calls
        self.now = now
    }

    // MARK: Reads

    /// Writes are off while a request is in flight, the answer is stale, or the read cannot judge.
    var canWrite: Bool {
        busy == nil && checking == nil && !stale && phase == .ready && answer?.blocked == nil
    }

    /// One conflict's writes: also off while its last write is unknown, until «Comprobar» settles it (D8).
    func canWrite(_ id: String) -> Bool { canWrite && pending[id] == nil }

    /// «Revisar ahora» stays available when the read is blocked or stale (it re-judges everything).
    var canSweep: Bool { busy == nil && checking == nil && phase == .ready }

    /// The first read, pull to refresh, «Reintentar», «Volver a cargar».
    func load() async {
        generation += 1
        let mine = generation
        if answer == nil { phase = .loading }
        refreshing = true
        let outcome = await calls.read()
        refreshing = false
        guard mine == generation else { return }
        land(outcome)
    }

    /// Back from the background: at most once a minute (A9).
    func foreground() async {
        if let last = lastForeground, now().timeIntervalSince(last) < 60 { return }
        lastForeground = now()
        await load()
    }

    private func land(_ outcome: AvailabilityReadOutcome) {
        switch outcome {
        case .loaded(let fresh):
            answer = fresh
            readAt = now()
            stale = false
            phase = .ready
            // A refusal whose card is gone moves to the top of the lens (UX §8); a settled line stays.
            for (id, strip) in strips where pending[id] == nil {
                if case .refused = strip, id != Self.top,
                   !fresh.open.contains(where: { $0.id == id }), !fresh.kept.contains(where: { $0.id == id }) {
                    strips[id] = nil
                    strips[Self.top] = strip
                }
            }
        case .forbidden:
            if answer == nil { phase = .failed(AvailabilityCopy.forbidden) } else { stale = true }
        case .unavailable(let line):
            if answer == nil { phase = .failed(line) } else { stale = true }
        case .failed:
            if answer == nil { phase = .failed(nil) } else { stale = true }
        }
    }

    /// The strip key for a line whose card is gone.
    static let top = "top"

    // MARK: Writes

    /// «Aplicar», «Aplicar esta», «Aplicar de todos modos»: the captured body, nothing looked up again.
    func apply(_ body: AvailabilityApplyBody, service: String) async {
        let id = body.key.id
        guard canWrite(id) else { return }
        await write(id: id, pending: .apply(body.key), call: { await self.calls.apply(body) }, success: AvailabilityCopy.applied(service))
    }

    func keep(_ conflict: AvailabilityOpen) async {
        guard canWrite(conflict.id) else { return }
        let body = AvailabilityKeepBody.keep(conflict)
        await write(id: conflict.id, pending: .keep(conflict.key), call: { await self.calls.keep(body) }, success: AvailabilityCopy.keptToast)
    }

    func undo(_ kept: AvailabilityKept) async {
        guard canWrite(kept.id) else { return }
        let body = AvailabilityKeepBody.undo(kept)
        await write(id: kept.id, pending: .undo(kept.key), call: { await self.calls.keep(body) }, success: AvailabilityCopy.undoneToast)
    }

    private func write(id: String, pending what: Pending, call: () async -> AvailabilityWriteOutcome, success: String) async {
        busy = id
        strips[id] = nil
        strips[Self.top] = nil
        let outcome = await call()
        busy = nil
        switch outcome {
        case .done:
            successes += 1
            toast = .good(success)
        case .changed(let line), .refused(let line):
            refusals += 1
            strips[id] = .refused(line)
        case .forbidden:
            failures += 1
            strips[id] = .refused(AvailabilityCopy.forbidden)
        case .notSaved:
            failures += 1
            strips[id] = .refused(AvailabilityCopy.notSaved)
        case .unknown:
            failures += 1
            pending[id] = what
            strips[id] = .unknown
            return
        }
        await load()
    }

    /// «Comprobar» (D8, A3): settles ONLY on a read that could judge.
    func check(_ id: String) async {
        guard let what = pending[id], busy == nil, checking == nil else { return }
        checking = id
        generation += 1
        let mine = generation
        let outcome = await calls.read()
        checking = nil
        guard mine == generation else { return }
        guard case .loaded(let fresh) = outcome, fresh.blocked == nil else {
            // A blocked or failed reread proves nothing: the unknown stays (and a failed one marks the
            // shown answer stale, as any failed refresh does).
            land(outcome)
            return
        }
        let key = what.key
        let inOpen = fresh.open.contains { $0.key == key }
        let inKept = fresh.kept.contains { $0.key == key }
        pending[id] = nil
        strips[id] = nil
        switch what {
        case .apply:
            if !inOpen { strips[Self.top] = .settled(AvailabilityCopy.settled) }
        case .keep:
            if inKept {
                toast = .good(AvailabilityCopy.keptToast)
            } else if !inOpen {
                strips[Self.top] = .settled(AvailabilityCopy.settled)
            }
        case .undo:
            if inOpen && !inKept {
                toast = .good(AvailabilityCopy.undoneToast)
            } else if !inOpen && !inKept {
                strips[Self.top] = .settled(AvailabilityCopy.settled)
            }
        }
        land(outcome)
    }

    /// «Revisar ahora» (D8).
    func sweep() async {
        guard canSweep else { return }
        busy = "sweep"
        sweepLine = nil
        let outcome = await calls.sweep()
        busy = nil
        switch outcome {
        case .done(let line):
            successes += 1
            toast = .good(line)
        case .failed(let line):
            failures += 1
            sweepLine = line
        case .forbidden:
            failures += 1
            sweepLine = AvailabilityCopy.forbidden
        }
        await load()
    }

    func dismissTop() { strips[Self.top] = nil }

    // MARK: What the lenses draw

    /// «HH:mm» of the shown read, for the stale strip.
    var readTime: String {
        guard let readAt else { return "" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.dateFormat = "HH:mm"
        return f.string(from: readAt)
    }

    /// The services with someone assigned and away (the bare list when the read is blocked, UX §9).
    var bareConflicts: [AvailabilityBare] {
        guard let answer else { return [] }
        return answer.overview.services.flatMap { s in s.conflicts.map { AvailabilityBare(service: s, marked: $0) } }
    }

    /// Whether any open conflict came back unreviewed (`unchecked`).
    var anyUnchecked: Bool { answer?.open.contains { $0.none?.reason == "unchecked" } ?? false }
}
