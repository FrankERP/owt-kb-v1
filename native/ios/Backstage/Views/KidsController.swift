import Foundation
import Observation

/// The Kids tab's answer (K1, D1): read when the tab first appears, on pull to refresh, and on coming back to the app
/// after five minutes or on another CDMX day. Held in memory only, by the tabs view, so it goes with the person.
@MainActor
@Observable
final class KidsController {
    enum Phase: Equatable {
        case loading
        case loaded(KidsMemberBody)
        /// The door said this account is not in Kids any more (D5): `me` is read again and the tabs follow.
        case unavailable
        case failed
    }

    struct Calls {
        let load: @MainActor () async -> KidsRead<KidsMemberBody>
        let refreshMe: @MainActor () async -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(load: { await model.kids() }, refreshMe: { await model.refreshMe() })
        }
    }

    private(set) var phase: Phase = .loading
    private(set) var reloadFailed = false
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var reads = 0

    var body: KidsMemberBody? {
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

    func reload() async {
        guard let calls else { return }
        reads += 1
        let read = reads
        let answer = await calls.load()
        guard read == reads else { return }
        switch answer {
        case .loaded(let body):
            phase = .loaded(body)
            loadedAt = Date()
            reloadFailed = false
        case .noAccess:
            phase = .unavailable
            await calls.refreshMe()
        case .failed:
            if case .loaded = phase { reloadFailed = true } else { phase = .failed }
        }
    }

    func retry() async {
        phase = .loading
        await reload()
    }

    func refreshIfStale(now: Date = Date()) async {
        guard let body, let loadedAt else { return }
        if JovenesController.isStale(loadedAt: loadedAt, today: body.today, now: now) { await reload() }
    }
}

/// «Planear Kids» (K2): the month's board (`KidsBoard`), the generator, the save loop, the pairs and a volunteer's
/// days. Every rule that matters is the server's; this keeps the screen honest about what landed (D4, D5).
@MainActor
@Observable
final class KidsPlannerController {
    enum Phase: Equatable {
        case loading
        case loaded
        case failed
        /// The door said this account no longer plans Kids (D5): the screen closes.
        case noAccess
    }

    struct Calls {
        let planner: @MainActor (_ month: String) async -> KidsRead<KidsPlannerBody>
        let generate: @MainActor (KidsGenerateBody) async -> KidsRead<KidsProposal>
        let saveSunday: @MainActor (_ date: String, KidsSundayBody) async -> KidsWrite<KidsSavedState>
        let createPair: @MainActor (KidsPairCreateBody) async -> KidsWrite<String>
        let editPair: @MainActor (_ id: String, KidsPairPatchBody) async -> KidsWrite<Bool>
        let saveAway: @MainActor (_ token: String, KidsAbsencesBody) async -> KidsWrite<[String]>
        let refreshMe: @MainActor () async -> Void
        let toast: @MainActor (AppToast) -> Void

        @MainActor
        static func live(_ model: AppModel) -> Calls {
            Calls(
                planner: { await model.kidsPlanner(month: $0) },
                generate: { await model.kidsGenerate($0) },
                saveSunday: { await model.kidsSaveSunday(date: $0, body: $1) },
                createPair: { await model.kidsCreatePair($0) },
                editPair: { await model.kidsEditPair(id: $0, body: $1) },
                saveAway: { await model.kidsSaveAway(token: $0, body: $1) },
                refreshMe: { await model.refreshMe() },
                toast: { model.toast = $0 }
            )
        }
    }

    private(set) var phase: Phase = .loading
    private(set) var board: KidsBoard?
    /// A read failed while a month was on screen: the board stays, a line says so (D5).
    private(set) var reloadFailed = false
    private(set) var moving = false
    private(set) var generating = false
    private(set) var saving = false
    /// The Sunday whose «Publicar/Despublicar» is on its way.
    private(set) var publishing: String?
    /// What the last save left to say, under the board («No se guardaron…», a door's words).
    private(set) var message: String?
    /// The month the board shows or is about to show.
    private(set) var month: String
    @ObservationIgnored private var calls: Calls?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private var loadedAt: Date?

    init(month: String = String(JovenesController.cdmxDay(Date()).prefix(7))) {
        self.month = month
    }

    var busy: Bool { moving || generating || saving || publishing != nil }

    func attach(_ calls: Calls) {
        if self.calls == nil { self.calls = calls }
    }

    func loadIfNeeded() async {
        guard !started else { return }
        started = true
        await show(month: month)
    }

    /// Reads a month. A failure leaves the month that was on screen where it was.
    func show(month next: String) async {
        guard let calls else { return }
        reads += 1
        let read = reads
        moving = true
        defer { if read == reads { moving = false } }
        let answer = await calls.planner(next)
        guard read == reads else { return }
        switch answer {
        case .loaded(let body):
            if var board, board.month == body.month {
                board.reread(body, keepScreen: true)
                self.board = board
            } else {
                board = KidsBoard(body)
            }
            if body.month != month || phase != .loaded { message = nil }
            month = body.month
            phase = .loaded
            reloadFailed = false
            loadedAt = Date()
        case .noAccess:
            await lose(calls)
        case .failed:
            if board == nil { phase = .failed } else { reloadFailed = true }
        }
    }

    func retry() async {
        if board == nil { phase = .loading }
        await show(month: month)
    }

    /// Back in the foreground: a quiet re-read that keeps every unsaved seat.
    func refreshIfStale(now: Date = Date()) async {
        guard let board, let loadedAt, !busy else { return }
        if JovenesController.isStale(loadedAt: loadedAt, today: board.body.today, now: now) { await show(month: month) }
    }

    private func lose(_ calls: Calls) async {
        phase = .noAccess
        await calls.refreshMe()
    }

    // MARK: Domingos

    func generate(fresh: Bool) async {
        guard let calls, let board, !busy else { return }
        generating = true
        defer { generating = false }
        let answer = await calls.generate(board.generateRequest(fresh: fresh))
        guard var current = self.board, current.month == board.month else { return }
        switch answer {
        case .loaded(let proposal):
            let adopted = current.adopt(proposal, fresh: fresh)
            self.board = current
            calls.toast(adopted ? .good(fresh ? KidsCopy.proposed : KidsCopy.another) : .info(KidsCopy.exhausted))
        case .noAccess:
            await lose(calls)
        case .failed:
            message = KidsCopy.monthFailed
        }
    }

    func choose(date: String, seat: KidsSeat, pairId: String?) {
        guard var board, !saving else { return }
        board.choose(date: date, seat: seat, pairId: pairId)
        self.board = board
    }

    /// «Guardar»: one PUT per changed Sunday, continuing after a failed one, as the web does (D4a).
    func save() async {
        guard let calls, let start = board, !busy else { return }
        let dates = start.dirtyDates
        guard !dates.isEmpty else { return }
        saving = true
        defer { saving = false }
        message = nil
        var failed: [String] = []
        var words: [String] = []
        var savedCount = 0
        var unsure = false
        for date in dates {
            guard let current = board else { return }
            let answer = await calls.saveSunday(date, current.request(date))
            guard var next = board else { return }
            switch answer {
            case .done(let state):
                next.landed(date, state)
                savedCount += 1
            case .changed(let fresh):
                next.changed(date, fresh)
                failed.append(date)
                words.append(KidsCopy.changed)
            case .refused(let text), .busy(let text):
                failed.append(date)
                words.append(text)
            case .notRun:
                failed.append(date)
            case .unknown:
                failed.append(date)
                unsure = true
            case .noAccess:
                board = next
                await lose(calls)
                return
            }
            board = next
        }
        if unsure {
            // One re-read of the SAVED state; every still-changed Sunday keeps its seats on screen.
            if case .loaded(let body) = await calls.planner(start.month), var next = board, next.month == body.month {
                next.reread(body, keepScreen: true)
                board = next
            }
            words.append(KidsCopy.unknown)
            // A lost answer that turned out to have landed is not «no se guardó».
            failed = failed.filter { board?.isDirty($0) ?? true }
        }
        if failed.isEmpty {
            calls.toast(.good(KidsCopy.saved(savedCount, published: !start.dirtyPublished.isEmpty)))
        } else {
            var lines = [KidsCopy.notSavedSundays(failed)]
            for w in words where !lines.contains(w) { lines.append(w) }
            message = lines.joined(separator: " ")
        }
    }

    /// What a «Publicar» or «Despublicar» came to, for the sheet that asked.
    enum PublishAnswer: Equatable {
        /// It is so on the server now. `told`: who a publish tells, when it is known.
        case landed(told: Int?)
        /// It is not, or nobody knows: the line under the board, here too.
        case stays(String)
    }

    /// «Publicar» / «Despublicar»: one PUT with that Sunday's on-screen seats and the flag (the web's).
    func publish(date: String, next: Bool, today: String = JovenesController.cdmxDay(Date())) async -> PublishAnswer {
        guard let calls, let current = board, !busy else { return .stays(KidsCopy.notSaved) }
        let told = next ? current.told(date, today: today) : nil
        publishing = date
        defer { publishing = nil }
        message = nil
        let answer = await calls.saveSunday(date, current.request(date, published: next))
        guard var board else { return .stays(KidsCopy.notSaved) }
        switch answer {
        case .done(let state):
            board.landed(date, state)
            self.board = board
            if state.published == next { return .landed(told: told) }
            message = KidsCopy.unknown
        case .changed(let fresh):
            board.changed(date, fresh)
            self.board = board
            message = KidsCopy.changed
        case .refused(let text), .busy(let text):
            message = text
        case .notRun:
            message = KidsCopy.notSaved
        case .unknown:
            // One read decides. If it landed, who was told is not known: the answer that said so is the one lost.
            if case .loaded(let body) = await calls.planner(board.month), var fresh = self.board, fresh.month == body.month {
                fresh.reread(body, keepScreen: true)
                self.board = fresh
                if fresh.published(date) == next { return .landed(told: nil) }
            }
            message = KidsCopy.unknown
        case .noAccess:
            await lose(calls)
        }
        return .stays(message ?? KidsCopy.notSaved)
    }

    // MARK: Parejas and Disponibilidad

    /// A pair's create or edit. On success or an unknown outcome, the month is read again (the roster changed, or may
    /// have); the screen's seats stay. Returns what the sheet shows, nil when it may close.
    func createPair(_ body: KidsPairCreateBody) async -> String? {
        guard let calls else { return KidsCopy.notSaved }
        // A lost create closes the sheet so the re-read list shows: one more tap must not make a second pair (D4b).
        return await afterPairWrite(await calls.createPair(body), done: KidsCopy.pairCreated, closeOnUnknown: true)
    }

    func editPair(id: String, body: KidsPairPatchBody, done: String) async -> String? {
        guard let calls else { return KidsCopy.notSaved }
        guard !body.isEmpty else { return nil }
        return await afterPairWrite(await calls.editPair(id, body), done: done)
    }

    private func afterPairWrite<T: Equatable & Sendable>(
        _ answer: KidsWrite<T>, done: String, closeOnUnknown: Bool = false
    ) async -> String? {
        guard let calls else { return nil }
        switch answer {
        case .done:
            await rereadRoster()
            calls.toast(.good(done))
            return nil
        case .refused(let text), .busy(let text):
            return text
        case .changed, .notRun:
            return KidsCopy.notSaved
        case .unknown:
            // A lost answer may have landed: the list is read again and shown, never repeated blind (D4b).
            await rereadRoster()
            if closeOnUnknown {
                calls.toast(.bad(KidsCopy.unknownCreate))
                return nil
            }
            return KidsCopy.unknown
        case .noAccess:
            await lose(calls)
            return KidsCopy.lostAccess
        }
    }

    /// The month again after a pair or a volunteer's days changed, sequenced with `show` so a late answer never wins.
    private func rereadRoster() async {
        guard let calls, let board else { return }
        reads += 1
        let read = reads
        let answer = await calls.planner(board.month)
        guard read == reads else { return }
        switch answer {
        case .loaded(let body):
            if var next = self.board {
                next.replaceRoster(body)
                self.board = next
                reloadFailed = false
            }
        case .noAccess:
            await lose(calls)
        case .failed:
            reloadFailed = true
        }
    }

    /// A volunteer's changed days (D4d). The answer's days become the stored ones; `busy` re-reads that person.
    func saveAway(_ edit: KidsAwayEdit, name: String) async -> (away: [String]?, message: String?) {
        guard let calls else { return (nil, KidsCopy.notSaved) }
        let changes = edit.changes
        guard !changes.isEmpty else { return (Array(edit.stored), nil) }
        switch await calls.saveAway(edit.token, KidsAbsencesBody(changes: changes)) {
        case .done(let away):
            await rereadRoster()
            calls.toast(.good(KidsCopy.awaySaved(name)))
            return (away, nil)
        case .busy(let text):
            await rereadRoster()
            return (board?.body.person(edit.token)?.away, text)
        case .refused(let text):
            return (nil, text)
        case .changed, .notRun:
            return (nil, KidsCopy.notSaved)
        case .unknown:
            // End states: the same changes may be sent again.
            return (nil, KidsCopy.unknown)
        case .noAccess:
            await lose(calls)
            return (nil, KidsCopy.lostAccess)
        }
    }
}
