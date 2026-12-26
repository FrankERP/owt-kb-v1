import Foundation
import Observation

// «Mi disponibilidad»'s state (ADR-0091 M-D1, spec D5): ONE store, owned by `AppModel`, so the Calendario's (or Inicio's) row,
// the profile row and the screen read one truth. Edits are local `pending` end states over the last read's
// `base`; a save sends them as changes; the server applies them to a fresh read (D4), so nothing here ever
// discards the person's edits.
//
// A tap on a day is the exception, and so is «Quitar» on one saved day: they save by themselves (`tapMark`, `tapRemove`,
// and `undoTaps` for their one «Deshacer», `tapUndo`). A tap is a pending end like any other, named in `taps` so the save bar does not count it, and sent through the same `send`,
// one body at a time: a tap made during a flight waits for it and goes in the next one. So taps never overtake one
// another, and every rule below holds for them too. One that fails goes back to how the day was, and says so.
//
// The rules that keep a lost answer safe (D5 «The lock»): an answer that never came (or is not the door's
// JSON) may still commit, up to 60 s after the phone gave up (the door's `maxDuration` counts from arrival).
// So from the first unknown outcome until a read that STARTED at or after `expiry` lands, the store is
// LOCKED: only the same body may be sent again (it is idempotent, whatever order the copies land in),
// nothing is pruned, and the reference the edits are compared with is `base ⊕ sent`.

/// The store's calls, injected so the tests drive it without a network or a clock.
struct MyAvailabilityCalls {
    let read: @MainActor () async -> MyAvailabilityReadOutcome
    let save: @MainActor (MyAvailabilityBody) async -> MyAvailabilitySaveOutcome
    /// The signed-in member's id (nil when signed out).
    let memberId: @MainActor () -> String?
    let now: @MainActor () -> Date
    /// Runs `work` after `delay` seconds (the confirming read).
    let after: @MainActor (TimeInterval, @escaping @MainActor () -> Void) -> Void
    /// The app's toast: a tap that could not be saved, wherever the person is by then.
    let say: @MainActor (AppToast) -> Void

    @MainActor
    static func live(_ model: AppModel) -> MyAvailabilityCalls {
        MyAvailabilityCalls(
            read: { [weak model] in await model?.myAvailabilityRead() ?? .failed },
            save: { [weak model] body in await model?.myAvailabilitySave(body) ?? .notSent },
            memberId: { [weak model] in model?.signedInId },
            now: { Date() },
            after: { delay, work in
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: UInt64(max(0, delay) * 1_000_000_000))
                    work()
                }
            },
            say: { [weak model] in model?.toast = $0 }
        )
    }

    /// Before `AppModel` hands the store its live calls: does nothing.
    static let inert = MyAvailabilityCalls(
        read: { .failed },
        save: { _ in .notSent },
        memberId: { nil },
        now: { Date() },
        after: { _, _ in },
        say: { _ in }
    )
}

/// The pending values an edit replaced, so «Deshacer» puts each back (A4): `nil` = the day had none.
struct MyAvailabilityUndo: Equatable {
    let before: [String: DayEnd?]
    let count: Int
}

/// How a day was before the taps still on offer, for the one «Deshacer» of them all: a day tapped twice goes back to how
/// it was before the first.
struct MyAvailabilityTap: Equatable {
    let date: String
    /// The reason it had (`""` = none); nil = it was not marked.
    let was: String?
    /// What its last tap did: marked it, or took it off.
    let marked: Bool

    init(date: String, was: String?, marked: Bool? = nil) {
        self.date = date
        self.was = was
        self.marked = marked ?? (was == nil)
    }
}

@MainActor
@Observable
final class MyAvailabilityStore {
    enum Phase: Equatable {
        case idle
        case loading
        /// The first read failed: «SIN DATOS», never an empty calendar.
        case failed
        case ready
    }

    /// The save bar's line after a save that did not land.
    enum Line: Equatable {
        /// 409 busy, 503, the guard's 403/404, or never sent: «No se pudo guardar.» · «Reintentar».
        case notSaved
        /// Two unknown outcomes in a row: «No pudimos confirmar el guardado.» · «Reintentar» (the same body).
        case unconfirmed
        /// 400: a bug, not the person's input.
        case invalid
    }

    /// What the Calendario's (or Inicio's) and the profile's rows say under «Mi disponibilidad» (UX §2).
    enum Summary: Equatable {
        case unknown
        case days(Int)
        case unsaved(Int)
    }

    /// The seconds an unknown attempt keeps the store locked (the door's 60 s plus 30 s of margin).
    static let lockSeconds: TimeInterval = 90
    /// A failed confirming read is retried after this long.
    static let confirmRetrySeconds: TimeInterval = 30

    @ObservationIgnored var calls: MyAvailabilityCalls

    private(set) var phase: Phase = .idle
    /// The member this store was loaded for: a save under anyone else is refused.
    private(set) var owner: String?
    /// The last answer's days: date → reason (`""` = marked with no reason). Past days included.
    private(set) var base: [String: String] = [:]
    private(set) var pending: [String: DayEnd] = [:]
    /// The changes of the save in flight, or of an unconfirmed one (captured by value).
    private(set) var sent: [String: DayEnd] = [:]
    private(set) var lastBody: MyAvailabilityBody?
    /// Set by an unknown outcome; cleared only by a read that started at or after it.
    private(set) var expiry: Date?
    private(set) var saving = false
    /// The days a tap changed and is saving: their ends are in `pending`, waiting their turn or on their way.
    private(set) var taps: Set<String> = []
    /// The save in flight is a tap's, not «Guardar»'s.
    private(set) var savingTaps = false
    /// The taps «Deshacer» would take back, in the order made. The screen drops it six seconds after the answer.
    private(set) var tapUndo: [MyAvailabilityTap] = []
    /// Days whose mark was undone: a reason found there is somebody else's, so the day stays (`nextTaps`).
    @ObservationIgnored private var undone: Set<String> = []
    /// Sends the taps one body after another; nil while there is nothing to send.
    @ObservationIgnored private(set) var tapFlight: Task<Void, Never>?
    private(set) var saveLine: Line?
    /// «Guardado. Además cambiaron…» or, after a read, «Cambiaron…».
    private(set) var mergeNotice: String?
    /// The days the notice names (and pending days whose stored state moved), drawn with a pulse once.
    private(set) var mergePulse: Set<String> = []
    /// One-off lines under the bar: dropped changes.
    private(set) var notes: [String] = []
    /// A refresh after a good read failed: the content stays.
    private(set) var stale = false
    private(set) var readToday = ""
    private(set) var until = ""
    private(set) var readAt: Date?
    /// date → tones (`sun`, `sat`, `special`, `jovenes`).
    private(set) var services: [String: [String]] = [:]
    private(set) var rehearsal = false
    private(set) var jovenesNotice = false
    /// Bumped by each save that landed, each failure: the screen's haptics.
    private(set) var savedCount = 0
    private(set) var failedCount = 0
    /// Bumped only by «Guardar»'s own saves: what its button turns into «Guardado».
    private(set) var savedDrafts = 0

    private var generation = 0
    private var confirmTicket = 0
    private var wantsRead = false
    private var lastReadStart: Date?

    init(calls: MyAvailabilityCalls = .inert) {
        self.calls = calls
    }

    // MARK: Derived

    var locked: Bool { expiry != nil }

    /// CDMX today: the read's, advanced by the phone's clock at midnight (the server drops past changes anyway).
    var today: String {
        let phone = DayMath.cdmxToday(calls.now())
        return max(readToday, phone)
    }

    /// The drawn value of an end state: nil = not marked; `""` = marked with no reason.
    static func drawn(_ end: DayEnd) -> String? {
        switch end {
        case .cleared: nil
        case .marked(.keep): ""
        case .marked(.set(let text)): JSTrim.trim(text)
        }
    }

    /// What the edits are compared with: `base`, or `base ⊕ sent` while a save is in flight or unconfirmed.
    func reference(_ date: String) -> String? {
        if saving || locked, let end = sent[date] { return Self.drawn(end) }
        return base[date]
    }

    /// The day as shown: `base ⊕ pending`.
    func shown(_ date: String) -> String? {
        if let end = pending[date] { return Self.drawn(end) }
        return base[date]
    }

    func isMarked(_ date: String) -> Bool { shown(date) != nil }

    /// A pending change that differs from the reference: drawn dashed, counted. A tap is on its way, not unsaved,
    /// unless an unconfirmed save holds it back.
    func isUnsaved(_ date: String) -> Bool {
        guard let end = pending[date], locked || !taps.contains(date) else { return false }
        return Self.drawn(end) != reference(date)
    }

    /// The web's rule: a day marked and unmarked again counts zero. What waits for «Guardar», so never a tap.
    var pendingCount: Int { pending.keys.filter { !taps.contains($0) && isUnsaved($0) }.count }

    /// Every day shown marked, sorted.
    var markedDays: [String] {
        Set(base.keys).union(pending.keys).filter { isMarked($0) }.sorted()
    }

    var upcomingMarked: [String] {
        let t = today
        return markedDays.filter { $0 >= t }
    }

    var summary: Summary {
        let unsaved = pendingCount
        if unsaved > 0 { return .unsaved(unsaved) }
        guard phase == .ready else { return .unknown }
        return .days(upcomingMarked.count)
    }

    /// From today through the read's last day, and a real calendar day.
    func canEdit(_ date: String) -> Bool {
        phase == .ready && date >= today && (until.isEmpty || date <= until) && DayMath.isRealDay(date)
    }

    /// A different body may be sent only when nothing is unconfirmed.
    var canSave: Bool {
        // A tap on its way does not stop «Guardar»: `save()` waits for it.
        guard !saving || savingTaps, pendingCount > 0 || (!pending.isEmpty && locked) else { return false }
        if locked { return MyAvailabilityBody.of(pending) == lastBody }
        return true
    }

    // MARK: Edits

    /// One pending entry. An entry equal to the reference is dropped, but only when nothing is in flight or
    /// unconfirmed (otherwise it stays and costs one harmless change).
    private func put(_ date: String, _ end: DayEnd) {
        if !saving, !locked, Self.drawn(end) == reference(date) {
            pending[date] = nil
        } else {
            pending[date] = end
        }
    }

    private func clearLineAfterEdit() {
        // An edit clears a refusal's line, as on the web; an unconfirmed save keeps its «Reintentar».
        if saveLine == .notSaved || saveLine == .invalid { saveLine = nil }
    }

    /// The value a new mark gets (D5 «Values»): `.keep` only for a day unmarked in the reference and not
    /// cleared in pending; otherwise the reference's reason (a re-mark), or `""` after an unmark.
    func markValue(_ date: String) -> DayEnd {
        if let reason = reference(date) { return .marked(.set(reason)) }
        if pending[date] == .cleared { return .marked(.set("")) }
        return .marked(.keep)
    }

    private func edit(_ dates: [String], _ change: (String) -> DayEnd?) -> MyAvailabilityUndo {
        var before: [String: DayEnd?] = [:]
        for date in dates {
            guard canEdit(date), before[date] == nil, let end = change(date) else { continue }
            before[date] = .some(pending[date])
            put(date, end)
            // Edited since the tap (its reason typed, or removed in its sheet): it waits for «Guardar» like any edit.
            taps.remove(date)
        }
        if !before.isEmpty { clearLineAfterEdit() }
        return MyAvailabilityUndo(before: before, count: before.count)
    }

    /// Marks every editable day not already marked (a hold, a run, a series); a marked day creates no entry.
    @discardableResult
    func mark(_ dates: [String]) -> MyAvailabilityUndo {
        edit(dates) { isMarked($0) ? nil : markValue($0) }
    }

    /// «Quitar»: removes the day and its reason.
    @discardableResult
    func unmark(_ dates: [String]) -> MyAvailabilityUndo {
        edit(dates) { isMarked($0) ? .cleared : nil }
    }

    /// The reason field, as typed, for every marked day given.
    @discardableResult
    func setReason(_ dates: [String], _ text: String) -> MyAvailabilityUndo {
        edit(dates) { isMarked($0) ? .marked(.set(text)) : nil }
    }

    /// «Repetir»'s «Marcar»: marks the series and writes `reason` only on the days this marks newly.
    @discardableResult
    func markSeries(_ dates: [String], reason: String) -> MyAvailabilityUndo {
        let trimmed = JSTrim.trim(reason)
        return edit(dates) { date in
            guard !isMarked(date) else { return nil }
            return trimmed.isEmpty ? markValue(date) : .marked(.set(reason))
        }
    }

    /// «Deshacer»: every day back to the pending value it had (A4).
    func restore(_ undo: MyAvailabilityUndo) {
        for (date, value) in undo.before {
            pending[date] = value
            taps.remove(date)
        }
        clearLineAfterEdit()
    }

    // MARK: Taps, saved by themselves

    /// A tap on an unmarked day: marked, and on its way to the server. False when there was nothing to save (the day
    /// cannot be edited, or the tap only took back an unsaved «Quitar»).
    @discardableResult
    func tapMark(_ date: String) -> Bool {
        guard canEdit(date), !isMarked(date) else { return false }
        return offerUndo(date, was: nil, tapped(date, markValue(date)))
    }

    /// «Quitar» on one saved day: off, and on its way to the server. False when the server has nothing to take off (a
    /// mark that never left the phone, or one waiting for «Guardar», which `unmark` takes back). `offersUndo` false: the
    /// person serves that day, and marking it again would tell the admins a second time.
    @discardableResult
    func tapRemove(_ date: String, offersUndo: Bool = true) -> Bool {
        guard canEdit(date), let reason = shown(date), base[date] != nil || taps.contains(date) else { return false }
        let sent = tapped(date, .cleared)
        guard offersUndo else {
            tapUndo.removeAll { $0.date == date }
            return sent
        }
        return offerUndo(date, was: reason, sent)
    }

    /// A day already on offer keeps how it was before its first tap: «Quitar», a tap and «Deshacer» bring its reason back.
    private func offerUndo(_ date: String, was: String?, _ sent: Bool) -> Bool {
        let earlier = tapUndo.first { $0.date == date }
        let first = earlier == nil ? was : earlier?.was
        tapUndo.removeAll { $0.date == date }
        // Back to how it was by hand: there is nothing to take back.
        if sent, shown(date) != first {
            tapUndo.append(MyAvailabilityTap(date: date, was: first, marked: isMarked(date)))
        }
        return sent
    }

    /// «Deshacer»: every tap still on offer, each day back to how it was before, on the server too.
    func undoTaps() {
        let taps = tapUndo
        tapUndo = []
        for tap in taps {
            if let reason = tap.was { putBack(tap.date, reason) } else { undoTap(tap.date) }
        }
    }

    func dropTapUndo() { tapUndo = [] }

    /// Whether an offered tap still waits for its answer: its six seconds have not begun.
    var tapUndoWaits: Bool { tapUndo.contains { taps.contains($0.date) } }

    /// A mark taken back: unmarked again, on the server too when the mark already reached it.
    @discardableResult
    func undoTap(_ date: String) -> Bool {
        guard canEdit(date), isMarked(date) else { return false }
        let sent = tapped(date, .cleared)
        if sent { undone.insert(date) }
        return sent
    }

    /// Marked again with the reason it had, whether it is off now or was marked again without it.
    private func putBack(_ date: String, _ reason: String) {
        guard canEdit(date), shown(date) != reason else { return }
        _ = tapped(date, reason.isEmpty && !isMarked(date) ? .marked(.keep) : .marked(.set(reason)))
    }

    /// «Deshacer» stays only while each day is still as its tap left it. A mark with a reason in it got it from another
    /// device (or from «Guardar» since), and taking the day off would erase it.
    private func settleTapUndo() {
        tapUndo.removeAll { tap in
            guard !taps.contains(tap.date) else { return false }
            return base[tap.date] != (tap.marked ? "" : nil)
        }
    }

    private func tapped(_ date: String, _ end: DayEnd) -> Bool {
        put(date, end)
        clearLineAfterEdit()
        undone.remove(date)
        guard pending[date] != nil else {
            taps.remove(date)
            return false
        }
        taps.insert(date)
        startTaps()
        return true
    }

    private func startTaps() {
        guard tapFlight == nil, !taps.isEmpty, !saving, !locked else { return }
        tapFlight = Task { await self.sendTaps() }
    }

    /// One body after another until no tap is left. It stops at a lock: the confirming read starts it again.
    private func sendTaps() async {
        defer { tapFlight = nil }
        while let me = calls.memberId(), me == owner, let ends = nextTaps() {
            await send(MyAvailabilityBody.of(ends), ends: ends, fromTaps: true)
        }
    }

    /// The taps still to send, without the ones the last answer already shows (or whose day has passed).
    private func nextTaps() -> [String: DayEnd]? {
        guard !saving, !locked else { return nil }
        let t = today
        var ends: [String: DayEnd] = [:]
        for date in taps {
            let othersReason = undone.contains(date) && !(base[date] ?? "").isEmpty
            if let end = pending[date], date >= t, !isStored(end, date), !othersReason {
                ends[date] = end
            } else {
                pending[date] = nil
                taps.remove(date)
                undone.remove(date)
            }
        }
        clearSettledLine()
        settleTapUndo()
        return ends.isEmpty ? nil : ends
    }

    /// The last answer already holds this end state; a mark with no reason of its own accepts whatever reason is there.
    private func isStored(_ end: DayEnd, _ date: String) -> Bool {
        Self.drawn(end) == base[date] || (end == .marked(.keep) && base[date] != nil)
    }

    /// The answer was no: each day back to how it was, unless it changed again meanwhile.
    private func returnTaps(_ ends: [String: DayEnd]) {
        saving = false
        savingTaps = false
        sent = [:]
        lastBody = nil
        for (date, end) in ends where pending[date] == end {
            pending[date] = nil
            taps.remove(date)
            undone.remove(date)
        }
        clearSettledLine()
        settleTapUndo()
        failedCount += 1
        calls.say(.bad(MyAvailabilityCopy.tapFailed(ends.count)))
    }

    /// «No se pudo guardar» with nothing left to save: what it spoke of is saved, or gone.
    private func clearSettledLine() {
        if pending.isEmpty, !locked, saveLine == .notSaved { saveLine = nil }
    }

    /// «Descartar cambios» (A3): the pending edits only — never `sent`, never the lock, never a tap on its way.
    func discard() {
        pending = pending.filter { taps.contains($0.key) }
        clearLineAfterEdit()
    }

    func dismissMerge() {
        mergeNotice = nil
        mergePulse = []
    }

    func dismissNotes() {
        notes = []
    }

    // MARK: Reads

    /// On Inicio's first appearance (and the Calendario's) and the screen's: one read when nothing was read yet.
    func loadIfNeeded() async {
        guard let me = calls.memberId() else { return }
        if owner != me || phase == .idle || phase == .failed { await read() }
    }

    /// Back to the foreground: at most once a minute.
    func refreshIfStale() async {
        guard phase == .ready, let last = lastReadStart, calls.now().timeIntervalSince(last) >= 60 else { return }
        await read()
    }

    func read() async {
        guard let me = calls.memberId() else { return }
        if owner != me {
            reset()
            owner = me
        }
        // No read while a save is in flight: it would be overtaken anyway. It runs when the save ends.
        if saving {
            wantsRead = true
            return
        }
        generation += 1
        let mine = generation
        let started = calls.now()
        if phase != .ready { phase = .loading }
        let outcome = await calls.read()
        guard mine == generation, owner == me else { return }
        lastReadStart = started
        switch outcome {
        case .loaded(let answer):
            land(answer, started: started)
        case .failed:
            if phase == .ready { stale = true } else { phase = .failed }
            if let expiry, calls.now() >= expiry { scheduleConfirm(after: Self.confirmRetrySeconds) }
        }
    }

    private func land(_ answer: MyAvailabilityRead, started: Date) {
        let wasReady = phase == .ready
        let oldBase = base
        base = Self.dictionary(answer.days)
        readToday = answer.today
        until = answer.until
        services = Dictionary(answer.services.map { ($0.date, $0.tones) }, uniquingKeysWith: { a, _ in a })
        rehearsal = answer.rehearsal
        jovenesNotice = answer.jovenesNotice
        readAt = ISO8601DateFormatter.withFractions.date(from: answer.readAt) ?? started
        stale = false
        phase = .ready

        // The person's own days are not «changed elsewhere».
        var own = Set(pending.keys)
        if saving || locked { own.formUnion(sent.keys) }
        if let expiry, started >= expiry {
            // The confirming read: whatever the lost request did, it has done (D5 «The lock»).
            own.formUnion(sent.keys)
            self.expiry = nil
            sent = [:]
            lastBody = nil
            if saveLine == .unconfirmed { saveLine = nil }
        }
        if !locked, !saving {
            for (date, end) in pending where isStored(end, date) {
                pending[date] = nil
            }
            // A failed repeat of a request that had landed: nothing is left unsaved, so no failure line (review MEDIUM 1).
            clearSettledLine()
            for date in taps where pending[date] == nil { taps.remove(date) }
            settleTapUndo()
            // The taps an unconfirmed save held back.
            startTaps()
        }
        guard wasReady else { return }
        let t = today
        let moved = Set(oldBase.keys).union(base.keys).filter { $0 >= t && oldBase[$0] != base[$0] }
        let elsewhere = moved.filter { !own.contains($0) }.sorted()
        if !elsewhere.isEmpty {
            mergeNotice = MyAvailabilityCopy.merged(elsewhere, afterSave: false)
        }
        let pulse = Set(elsewhere).union(moved.filter { pending[$0] != nil })
        if !pulse.isEmpty { mergePulse = pulse }
    }

    // MARK: Save

    /// «Guardar»: the pending changes from today on. While locked, only the unconfirmed body (D5).
    func save() async {
        // The taps on their way first: one save at a time.
        if let tapFlight { await tapFlight.value }
        guard !saving, let me = calls.memberId(), me == owner else { return }
        let t = today
        let past = pending.keys.filter { $0 < t }
        if !past.isEmpty {
            for date in past { pending[date] = nil }
            notes = [MyAvailabilityCopy.pastDropped(past.count)]
        }
        guard !pending.isEmpty else {
            if saveLine == .notSaved { saveLine = nil }
            return
        }
        let body = MyAvailabilityBody.of(pending)
        if locked {
            // A different body is refused locally until the unconfirmed one is settled.
            guard body == lastBody else { return }
        }
        // «Guardar» takes everything pending, a tap an unconfirmed save had held back included.
        taps = []
        await send(body, ends: pending, fromTaps: false)
    }

    /// «Reintentar»: the same body while locked, else a fresh save of everything pending.
    func retry() async {
        if locked, let last = lastBody {
            guard !saving, let me = calls.memberId(), me == owner else { return }
            await send(last, ends: sent, fromTaps: false)
        } else {
            await save()
        }
    }

    /// «Reintentar» on the stale strip, or the confirming read by hand.
    func reread() async {
        await read()
    }

    private func send(_ body: MyAvailabilityBody, ends: [String: DayEnd], fromTaps: Bool) async {
        let me = owner
        saving = true
        savingTaps = fromTaps
        // A «Guardar» that failed keeps its line and its «Reintentar» while a tap goes by.
        if !fromTaps { saveLine = nil }
        generation += 1
        let mine = generation
        sent = ends
        lastBody = body
        var outcome = await calls.save(body)
        guard mine == generation, owner == me else { return }
        if outcome == .unknown {
            lockAfterUnknown()
            // A repeat of the same body is harmless (D4): once, by itself.
            outcome = await calls.save(body)
            guard mine == generation, owner == me else { return }
        }
        switch outcome {
        case .saved(let answer):
            landSave(answer, fromTaps: fromTaps)
        case .unknown:
            lockAfterUnknown()
            saving = false
            savingTaps = false
            saveLine = .unconfirmed
            dropSentUndo()
            failedCount += 1
        // Nothing was written, and no lock is waiting to be confirmed: the tap goes back.
        case _ where fromTaps && !locked:
            returnTaps(ends)
        case .invalid:
            failed(.invalid)
        case .busy, .unavailable, .refused, .notSent:
            failed(.notSaved)
        }
        afterSave()
    }

    /// An unconfirmed save says so under the calendar; its days are no longer offered back.
    private func dropSentUndo() {
        tapUndo.removeAll { sent[$0.date] != nil }
    }

    private func failed(_ line: Line) {
        saving = false
        savingTaps = false
        saveLine = line
        if locked { dropSentUndo() }
        if !locked { sent = [:] }
        failedCount += 1
    }

    private func lockAfterUnknown() {
        expiry = calls.now().addingTimeInterval(Self.lockSeconds)
        scheduleConfirm(after: Self.lockSeconds)
    }

    private func landSave(_ answer: MyAvailabilitySaved, fromTaps: Bool) {
        let oldBase = base
        base = Self.dictionary(answer.days)
        let dropped = Set(answer.droppedPast).union(answer.droppedOutside)
        if !locked {
            // Not edited during the flight: compared by REPRESENTATION (A9), so `.keep` ≠ `.set("")`.
            for (date, end) in sent where pending[date] == end {
                pending[date] = nil
            }
            for (date, end) in pending where Self.drawn(end) == base[date] {
                pending[date] = nil
            }
            for date in taps where pending[date] == nil { taps.remove(date) }
            settleTapUndo()
        } else {
            dropSentUndo()
        }
        // What the phone expected: its last read plus what it sent, minus what the server dropped.
        let t = today
        var expected = oldBase
        for (date, end) in sent where !dropped.contains(date) {
            expected[date] = Self.drawn(end)
        }
        let differing = Set(expected.keys).union(base.keys).filter { $0 >= t && expected[$0] != base[$0] }.sorted()
        // A tap leaves an earlier notice where it is until it has something newer to say: nobody pressed to clear it.
        if differing.isEmpty {
            if !fromTaps { mergeNotice = nil }
        } else {
            mergeNotice = MyAvailabilityCopy.merged(differing, afterSave: true)
            mergePulse = Set(differing)
        }
        var lines: [String] = []
        if !answer.droppedPast.isEmpty { lines.append(MyAvailabilityCopy.droppedPast(answer.droppedPast.count)) }
        if !answer.droppedOutside.isEmpty { lines.append(MyAvailabilityCopy.droppedOutside(answer.droppedOutside.count)) }
        if !fromTaps || !lines.isEmpty { notes = lines }
        if !locked {
            sent = [:]
            lastBody = nil
        }
        saving = false
        savingTaps = false
        if !fromTaps { saveLine = nil }
        clearSettledLine()
        savedCount += 1
        if !fromTaps { savedDrafts += 1 }
    }

    private func afterSave() {
        if wantsRead {
            wantsRead = false
            Task { await self.read() }
        } else if let expiry, calls.now() >= expiry {
            Task { await self.confirmIfDue() }
        }
        // The taps made while «Guardar» was on its way.
        startTaps()
    }

    // MARK: The confirming read

    private func scheduleConfirm(after delay: TimeInterval) {
        confirmTicket += 1
        let ticket = confirmTicket
        calls.after(delay) { [weak self] in
            guard let self, ticket == self.confirmTicket else { return }
            Task { await self.confirmIfDue() }
        }
    }

    /// At `expiry`, a read; it lifts the lock if it started at or after `expiry` (D5).
    func confirmIfDue() async {
        guard let expiry, calls.now() >= expiry, !saving else { return }
        await read()
    }

    // MARK: Ownership

    /// Sign-out and both of `AppModel.show(_:)`'s session arms: everything goes, and an answer in flight is
    /// dropped by the generation (D5 «One owner»).
    func reset() {
        generation += 1
        confirmTicket += 1
        phase = .idle
        owner = nil
        base = [:]
        pending = [:]
        sent = [:]
        lastBody = nil
        expiry = nil
        saving = false
        taps = []
        tapUndo = []
        undone = []
        savingTaps = false
        tapFlight = nil
        saveLine = nil
        mergeNotice = nil
        mergePulse = []
        notes = []
        stale = false
        readToday = ""
        until = ""
        readAt = nil
        services = [:]
        rehearsal = false
        jovenesNotice = false
        wantsRead = false
        lastReadStart = nil
    }

    // MARK: Helpers

    static func dictionary(_ days: [MyAvailabilityDay]) -> [String: String] {
        var out: [String: String] = [:]
        for day in days where out[day.date] == nil {
            out[day.date] = day.note ?? ""
        }
        return out
    }
}

extension ISO8601DateFormatter {
    /// `2026-12-08T18:00:00.000Z`, the server's `toISOString()`.
    static let withFractions: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
}
