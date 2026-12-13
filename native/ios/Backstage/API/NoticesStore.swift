import Foundation
import Observation

// «Avisos»' state (N-N1 D8): ONE store, owned by `AppModel`, so the bell's badge, the ministry switch's dot and the
// sheet read one truth. Cleared on sign-out.
//
// A mark is optimistic: the row loses its dot and the count drops at once, and both come back if the door does not
// answer. While a mark is on its way, a count or list read that started before it cannot put the old numbers back:
// its counts are dropped (the mark's own answer brings the new ones) and the rows it marks are kept read.

/// The store's calls, injected so the tests drive it without a network or a clock.
struct NoticesCalls {
    let list: @MainActor () async -> NoticesListOutcome
    /// nil: the count could not be read (the badge keeps what it shows).
    let count: @MainActor () async -> NoticeUnread?
    /// The new counts, or nil when the mark did not land.
    let read: @MainActor (NoticesReadBody) async -> NoticeUnread?
    /// Runs `work` after `delay` seconds (the re-ask after a push, D6).
    let after: @MainActor (TimeInterval, @escaping @MainActor () -> Void) -> Void

    @MainActor
    static func live(_ model: AppModel) -> NoticesCalls {
        NoticesCalls(
            list: { [weak model] in await model?.noticesList() ?? .failed },
            count: { [weak model] in await model?.noticesCount() },
            read: { [weak model] body in await model?.markNoticesRead(body) },
            after: { delay, work in
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: UInt64(max(0, delay) * 1_000_000_000))
                    work()
                }
            }
        )
    }

    /// Before `AppModel` hands the store its live calls: does nothing.
    static let inert = NoticesCalls(
        list: { .failed },
        count: { nil },
        read: { _ in nil },
        after: { _, _ in }
    )
}

@MainActor
@Observable
final class NoticesStore {
    /// A push can arrive before its aviso commits (they run in parallel, D1): the count is asked again this long after.
    static let pushRecheckSeconds: TimeInterval = 3

    @ObservationIgnored var calls: NoticesCalls

    /// The last list read, newest first.
    private(set) var items: [MemberNotice] = []
    /// A list has been read since sign-in: an empty `items` then means «No tienes avisos».
    private(set) var loaded = false
    private(set) var loading = false
    /// «No se pudieron cargar los avisos», over the last list (or alone, before any).
    private(set) var line: String?
    /// A mark that did not land, said in the sheet.
    private(set) var markLine: String?
    private(set) var markingAll = false
    /// Unread per ministry, as the doors last said, with marks in flight already applied.
    private(set) var unread = NoticeUnread()

    /// Ids marked one by one whose answer has not come.
    private var pendingIds: Set<String> = []
    /// «Marcar todo» on its way: everything up to this `createdAt` reads as read.
    private var pendingThrough: Date?
    /// Bumped when a mark starts and when it lands: a read that saw another value carries no counts.
    private var markEpoch = 0
    private var countTicket = 0
    private var listTicket = 0
    /// Bumped by `reset()`: an answer that lands after «Cerrar sesión» belongs to nobody here.
    private var session = 0

    init(calls: NoticesCalls = .inert) {
        self.calls = calls
    }

    // MARK: Derived

    /// The bell's number: every unread aviso the doors return, whatever ministry shows (D8).
    var totalUnread: Int { unread.total }

    var hasUnreadShown: Bool { items.contains(where: \.unread) }

    private var marking: Bool { !pendingIds.isEmpty || pendingThrough != nil }

    /// The marks still on their way, laid over a fresh read.
    private func overlay(_ notice: MemberNotice) -> MemberNotice {
        var notice = notice
        if pendingIds.contains(notice.id) { notice.unread = false }
        if let through = pendingThrough, let at = ActivityClock.parse(notice.createdAt), at <= through { notice.unread = false }
        return notice
    }

    // MARK: Reads

    /// The sheet's list (on opening it and on pull to refresh). A failure keeps the last list and says so.
    func load() async {
        listTicket += 1
        let ticket = listTicket
        let started = session
        let epoch = markEpoch
        loading = true
        let outcome = await calls.list()
        guard ticket == listTicket, started == session else { return }
        loading = false
        switch outcome {
        case .loaded(let list):
            items = list.items.map { overlay($0) }
            loaded = true
            line = nil
            if epoch == markEpoch, !marking { unread = list.unread }
        case .failed:
            line = NoticesCopy.loadFailed
        }
    }

    /// The badge and the switch's dot: on launch, on coming back to the app, after a push and on pull to refresh.
    func refreshCount() async {
        countTicket += 1
        let ticket = countTicket
        let started = session
        let epoch = markEpoch
        guard let counts = await calls.count() else { return }
        guard ticket == countTicket, started == session, epoch == markEpoch, !marking else { return }
        unread = counts
    }

    /// A push arrived: ask now, and once more a little later for a record that commits after the push (D6).
    func pushArrived() {
        let started = session
        Task { await refreshCount() }
        calls.after(Self.pushRecheckSeconds) { [weak self] in
            guard let self, started == self.session else { return }
            Task { await self.refreshCount() }
        }
    }

    // MARK: Marks

    /// A tap on a row: read at once, back if the door does not answer. A row already read sends nothing.
    func markRead(_ id: String) async {
        guard let index = items.firstIndex(where: { $0.id == id }), items[index].unread, !pendingIds.contains(id) else { return }
        let ministry = items[index].ministry
        items[index].unread = false
        if let ministry { unread.set(ministry, unread[ministry] - 1) }
        pendingIds.insert(id)
        markEpoch += 1
        markLine = nil
        let started = session
        let answer = await calls.read(.ids([id]))
        guard started == session else { return }
        pendingIds.remove(id)
        markEpoch += 1
        if let answer {
            unread = answer
        } else {
            if let back = items.firstIndex(where: { $0.id == id }) { items[back].unread = true }
            if let ministry { unread.set(ministry, unread[ministry] + 1) }
            markLine = NoticesCopy.markFailed
        }
    }

    /// «Marcar todo como leído» up to the newest aviso shown: one recorded since stays unread (D6).
    func markAllRead() async {
        var newest: (iso: String, at: Date)?
        for notice in items {
            guard let at = ActivityClock.parse(notice.createdAt) else { continue }
            if let shown = newest, shown.at >= at { continue }
            newest = (notice.createdAt, at)
        }
        guard !markingAll, let newest else { return }
        let changed = Set(items.filter(\.unread).map(\.id))
        let countsBefore = unread
        markingAll = true
        pendingThrough = newest.at
        markEpoch += 1
        markLine = nil
        for index in items.indices { items[index].unread = false }
        unread = NoticeUnread()
        let started = session
        let answer = await calls.read(.all(through: newest.iso))
        guard started == session else { return }
        markingAll = false
        pendingThrough = nil
        markEpoch += 1
        if let answer {
            unread = answer
        } else {
            // Only the rows this mark turned read come back; a row opened one by one meanwhile stays read.
            for index in items.indices where changed.contains(items[index].id) && !pendingIds.contains(items[index].id) {
                items[index].unread = true
            }
            unread = countsBefore
            markLine = NoticesCopy.markFailed
        }
    }

    // MARK: Sign-out

    /// Nothing of this person stays for the next one.
    func reset() {
        session += 1
        listTicket += 1
        countTicket += 1
        markEpoch += 1
        items = []
        loaded = false
        loading = false
        line = nil
        markLine = nil
        markingAll = false
        unread = NoticeUnread()
        pendingIds = []
        pendingThrough = nil
    }
}
