import Foundation
import Observation

/// The Calendario tab's answers (N-C1): one window of three months per anchor month, read when the tab first
/// appears, on a month change, on pull to refresh and on coming back after five minutes or on another CDMX day.
/// The services, the Kids Sundays (a Kids member only) and the Jóvenes meetings (a Jóvenes member only) are read
/// side by side. Windows already read stay in memory while the person moves between months; held by the tabs view,
/// so they go with the person.
@MainActor
@Observable
final class CalendarController {
    enum Phase: Equatable {
        case loading
        case loaded(CalendarWindow)
        /// The services door said this account is not in Alabanza any more: `me` is read again and the tabs follow.
        case unavailable
        case failed
    }

    struct Calls {
        let services: @MainActor (String) async -> CalendarRead<ServicesResponse>
        let kids: @MainActor (String) async -> KidsRead<KidsMemberBody>
        let jovenes: @MainActor (String) async -> JovenesLoad
        let refreshMe: @MainActor () async -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(
                services: { await model.calendarServices(month: $0) },
                kids: { await model.calendarKids(month: $0) },
                jovenes: { await model.calendarJovenes(month: $0) },
                refreshMe: { await model.refreshMe() }
            )
        }
    }

    /// Which other ministries' days this person reads (the web's `withKids` / `withJovenes`; cosmetic, the doors decide).
    struct Reads: Equatable {
        var kids = false
        var jovenes = false

        static func of(_ me: Me) -> Reads {
            let superAdmin = me.role == "super-admin"
            return Reads(kids: superAdmin || me.ministries.contains("kids"), jovenes: superAdmin || me.ministries.contains("jovenes"))
        }
    }

    /// The window's first month; nil until the first read (today's month, from the first answer's `today`).
    private(set) var anchor: String?
    private(set) var phase: Phase = .loading
    /// A pull to refresh that failed over a window already shown: the window stays, with a line.
    private(set) var reloadFailed = false
    /// The month whose window is on its way while another is still on screen (the header's spinner).
    private(set) var switching: String?
    /// The Jóvenes door answered 404 (its rollout): the filter offers no Jóvenes, as on the web.
    private(set) var jovenesClosed = false
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private(set) var reads = Reads()
    @ObservationIgnored private var cache: [String: CalendarWindow] = [:]
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var tick = 0
    @ObservationIgnored private let clock: () -> Date

    init(clock: @escaping () -> Date = Date.init) {
        self.clock = clock
    }

    var window: CalendarWindow? {
        if case .loaded(let w) = phase { return w }
        return nil
    }

    /// The «Ministerio» options for what this person reads (empty = no filter).
    var ministries: [CalendarMinistry] {
        CalendarMinistry.options(kids: reads.kids, jovenes: reads.jovenes && !jovenesClosed)
    }

    /// True when the reads changed after a window was shown (gaining or losing Kids or Jóvenes): the caller reloads.
    @discardableResult
    func attach(_ calls: Calls, reads: Reads) -> Bool {
        if self.calls == nil { self.calls = calls }
        guard self.reads != reads else { return false }
        self.reads = reads
        cache = [:]
        jovenesClosed = false
        return started
    }

    /// A window as if it had just been read: the snapshots draw the screen with it.
    func present(_ window: CalendarWindow, reads: Reads) {
        self.reads = reads
        anchor = window.month
        phase = .loaded(window)
        started = true
    }

    func loadIfNeeded() async {
        guard !started else { return }
        started = true
        await show(month: anchor)
    }

    /// Another window: from the cache when it was read, else a read (the window on screen stays until it lands).
    func show(month: String?) async {
        if let month, let kept = cache[month] {
            // A read still on its way for another month must not land over this one.
            tick += 1
            switching = nil
            anchor = month
            phase = .loaded(kept)
            return
        }
        await read(month: month, refreshing: false)
    }

    /// Pull to refresh: the window on screen, read again; every other cached window is dropped.
    func reload() async {
        cache = [:]
        await read(month: anchor, refreshing: true)
    }

    func retry() async { await read(month: anchor, refreshing: false) }

    /// Back after five minutes, or on another day: the window again.
    func refreshIfStale() async {
        guard let loadedAt, case .loaded(let w) = phase else { return }
        let stale = clock().timeIntervalSince(loadedAt) > 300
        let now = Self.cdmxToday(clock())
        let otherDay = now != w.today
        // Today's month that became last month follows today, as it would on a fresh launch.
        if otherDay, anchor == String(w.today.prefix(7)), now.prefix(7) != w.today.prefix(7) {
            cache = [:]
            await read(month: nil, refreshing: true)
        } else if stale || otherDay {
            await reload()
        }
    }

    static func cdmxToday(_ now: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/Mexico_City")!
        let c = cal.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year ?? 2000, c.month ?? 1, c.day ?? 1)
    }

    private func read(month asked: String?, refreshing: Bool) async {
        guard let calls else { return }
        let month = asked ?? String(Self.cdmxToday(clock()).prefix(7))
        tick += 1
        let mine = tick
        if window == nil { phase = .loading }
        if anchor != month { switching = month }
        anchor = month
        let reads = self.reads
        let closed = jovenesClosed
        // Side by side: each call suspends on the network, so the three reads overlap.
        let kidsTask: Task<KidsRead<KidsMemberBody>, Never>? = reads.kids ? Task { await calls.kids(month) } : nil
        let jovenesTask: Task<JovenesLoad, Never>? = reads.jovenes && !closed ? Task { await calls.jovenes(month) } : nil
        let services = await calls.services(month)
        let kids = await kidsTask?.value
        let jovenes = await jovenesTask?.value
        guard mine == tick else { return }
        switching = nil

        switch services {
        case .noAccess:
            phase = .unavailable
            await calls.refreshMe()
            return
        case .failed:
            if refreshing, window != nil {
                reloadFailed = true
            } else {
                phase = .failed
            }
            return
        case .loaded(let answer):
            var built = CalendarWindow(month: month, today: answer.today, services: answer.services)
            switch kids {
            case .loaded(let body)?: built.kids = body.sundays
            case .failed?: built.kidsFailed = true
            case .noAccess?, nil: break
            }
            switch jovenes {
            case .loaded(let body)?: built.jovenes = body.meetings
            case .unavailable?: jovenesClosed = true
            case .failed?, .gone?: built.jovenesFailed = true
            case nil: break
            }
            cache[month] = built
            phase = .loaded(built)
            loadedAt = clock()
            reloadFailed = false
        }
    }
}
