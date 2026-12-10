import SwiftUI

// «Editar equipo» on the iPhone (ADR-0091 A-W4): an admin adds, removes or swaps who serves in ONE
// service. The server judges every step (the chat card's editor); `TeamEditState` decides what each
// answer does (API/TeamEdit.swift). This file draws it and runs the calls, one board check at a time.
// A tap shows its change at once, marked «Revisando…», while that check is on its way (A7).
//
// The look (2026-12, Frank's «no me gusta cómo se ve ni cómo eliges a la persona»): the team as the
// service card draws it, faces in Voces, Banda and Cabina; a tap on a face opens that person
// (change, exchange, remove); the picker groups who can go in, who comes with a warning and who
// cannot, with a search; a rule asks in its own sheet; what would be saved sits by «Guardar».

// MARK: The row on a service's page

/// The entry row (D9). It owns the editor's state, so closing the sheet while a save's answer is
/// unknown keeps that save's body, and opening it again offers «Guardar de nuevo».
struct TeamEditEntry: View {
    let roleId: String
    /// `YYYY-MM-DD`; the month the editor reads is its first seven characters.
    let date: String
    /// The service as the page read it, when there is one: the header's title, time and colour,
    /// and the faces' photos. A draft's row has none and draws its header from the date.
    let service: AppService?
    /// After a save landed: the page reads its service again.
    var onSaved: () async -> Void = {}

    @State private var open = false
    @State private var state: TeamEditState

    init(roleId: String, date: String, service: AppService? = nil, onSaved: @escaping () async -> Void = {}) {
        self.roleId = roleId
        self.date = date
        self.service = service
        self.onSaved = onSaved
        _state = State(initialValue: TeamEditState(roleId: roleId, month: String(date.prefix(7))))
    }

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 12) {
                Image(systemName: "person.2.badge.gearshape")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(TeamEditCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(state.pending == nil ? "Quién sirve en este servicio" : TeamEditCopy.unknown)
                        .font(.bsBody(13))
                        .foregroundStyle(state.pending == nil ? BS.inkDim : BS.warning)
                }
                Spacer(minLength: 4)
                if state.saving {
                    ProgressView()
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .sheet(isPresented: $open) {
            TeamEditSheet(state: $state, context: TeamEditContext(date: date, service: service), onSaved: onSaved)
        }
    }
}

/// What the editor knows about its service before the board lands: the header, and the photos.
struct TeamEditContext: Equatable {
    let date: String
    let title: String
    let time: String?
    let tone: ServiceTone
    /// A seated person's photo by name, only where that name has one photo on the service: the
    /// editor's payload carries tokens and names, never photos.
    let photos: [String: String]

    init(date: String, service: AppService? = nil) {
        self.date = date
        title = service?.title ?? ServiceDay.weekday(date).capitalizedFirst
        time = service?.time
        tone = service.map { ServiceTone($0.kind) } ?? Self.toneOf(date)
        photos = Self.photosOf(service)
    }

    /// A service of a month proposal (A-M2): its label and colour; photos by the plan's names.
    init(planned: PlannedService, photos: [String: String]) {
        date = planned.date
        title = planned.service
        time = nil
        tone = planned.tone
        self.photos = photos
    }

    /// «Domingo 6 dic», then the time.
    var dayLine: String {
        let leaf = ServiceDay.leaf(date)
        let day = "\(ServiceDay.weekday(date).capitalizedFirst) \(leaf.day) \(leaf.month)"
        return time.map { "\(day), \($0)" } ?? day
    }

    private static func toneOf(_ date: String) -> ServiceTone {
        switch ServiceDay.weekday(date) {
        case "domingo": .sunday
        case "sábado": .saturday
        default: .special
        }
    }

    private static func photosOf(_ service: AppService?) -> [String: String] {
        var seen: [String: Set<String>] = [:]
        for person in service?.sections.flatMap(\.people) ?? [] {
            seen[person.name, default: []].insert(person.photo ?? "")
        }
        // Two people with one name, or one with a photo and one without: no photo, never a wrong one.
        return seen.compactMapValues { photos in
            guard photos.count == 1, let only = photos.first, !only.isEmpty else { return nil }
            return only
        }
    }
}

// MARK: The editor

@MainActor
struct TeamEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Binding var state: TeamEditState
    let context: TeamEditContext
    let onSaved: () async -> Void

    /// The candidate sheet for one row, while it is open.
    @State private var seat: SeatSheet?
    /// The person sheet, while it is open.
    @State private var person: PersonSheet?
    /// What the person sheet asked for: done once that sheet has gone, because a sheet or a prompt
    /// asked for while another is still closing can be dropped.
    @State private var afterPerson: PersonAction?
    /// The rule sheet: a pick that breaks a rule, or the server's «¿Asignar de todos modos?».
    @State private var prompt: RulePrompt?
    /// The rule sheet's answer, run once it has gone (the same reason).
    @State private var afterPrompt: PromptAnswer?
    /// A rule pick made in the candidate sheet: raised once that sheet has gone.
    @State private var pickedWhileOpen: RulePrompt?
    /// A plain pick made in the candidate sheet: checked once that sheet has gone, so a rule the
    /// server raises on it never asks for its sheet while the picker is still closing.
    @State private var placeWhenClosed: [TeamEdit]?
    /// The «Cambiar por otra persona» pairs sent: a replacement is one change, so when its placing
    /// is declined or refused, its clearing goes with it (the person who was there stays).
    @State private var replacements: [Replacement] = []
    @State private var confirming = false
    /// Counts the edits the admin started: the light haptic (never the automatic checks).
    @State private var taps = 0

    struct SeatSheet: Identifiable, Equatable {
        let row: String
        let label: String
        let number: Int
        /// Who already holds this row: never offered again.
        let seated: Set<String>
        /// «Cambiar por otra persona»: who leaves this row when the pick goes in, in the same check.
        var replacing: TeamCheckAnswer.Member? = nil
        var candidates: [TeamCheckAnswer.Candidate]?
        var id: Int { number }
    }

    struct PersonSheet: Identifiable, Equatable {
        let seat: TeamCheckAnswer.Seat
        let member: TeamCheckAnswer.Member
        var id: String { "\(seat.row)|\(member.token)" }
    }

    enum PersonAction: Equatable {
        case change(TeamCheckAnswer.Seat, TeamCheckAnswer.Member)
        case swap(TeamSeatRef, TeamSeatRef)
        case remove(row: String, member: String)
    }

    struct RulePick: Equatable {
        let row: String
        let label: String
        let candidate: TeamCheckAnswer.Candidate
        let replacing: TeamCheckAnswer.Member?
    }

    enum RulePrompt: Identifiable, Equatable {
        case pick(RulePick)
        case ask(TeamEditState.ForceAsk)

        var id: String {
            switch self {
            case .pick(let picked): "pick|\(picked.row)|\(picked.candidate.token)"
            case .ask: "ask"
            }
        }
    }

    struct Replacement: Equatable {
        let clear: TeamEdit
        /// Unforced: a forced resend is the same placing.
        let place: TeamEdit
    }

    struct PromptAnswer: Equatable {
        let prompt: RulePrompt
        let assign: Bool
    }

    /// Nothing new starts while a check is on its way: every edit is judged on the last answer. The
    /// board does not grey out for it (the check takes about a second); it only ignores taps.
    private var canEdit: Bool { state.canEdit && !state.checking }

    var body: some View {
        VStack(spacing: 0) {
            TeamEditHeader(context: context, canClose: !state.saving) { dismiss() }
            ScrollView {
                content
                    .padding(.horizontal, 16)
                    .padding(.top, 16)
                    .padding(.bottom, 32)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            if let board = state.board, board.editable {
                TeamEditBar(
                    state: state,
                    undo: { Task { await check(state.undoing) } },
                    save: { confirming = true }
                )
            }
        }
        .presentationDragIndicator(.visible)
        // A proposal save whose answer is unknown leaves only by «Cerrar», which keeps its body (A-M2 D6).
        .interactiveDismissDisabled(state.saving || (state.target.isProposal && state.pending != nil))
        // The proposal is over (A-M2 D6): the sheet closes and the plan shows why.
        .onChange(of: state.ended) { _, line in
            guard let line, case .proposal(let handle, _) = state.target else { return }
            model.proposalEditEnded(line, handle: handle)
            dismiss()
        }
        // A light tap when an edit goes out; a warning when the server sends one back.
        .sensoryFeedback(.impact(weight: .light), trigger: taps)
        .sensoryFeedback(.warning, trigger: state.sentBack)
        .task {
            // Every opening judges the list again on a fresh read. A sheet re-opened over an
            // unsettled save keeps it (only the same body settles it); one re-opened after a save
            // that said «read the stored state again» drops the list, never replaying it (D8).
            guard state.pending == nil, !state.saving, !state.checking else { return }
            switch state.saveResult {
            case .some(.refused): state.clearSaveResult()
            case nil: break
            default: state.dropEdits()
            }
            // A new sitting asks the rows' candidates again: others may have changed who is free.
            state.forgetCandidates()
            await check(state.edits)
        }
        // The server's «¿Asignar de todos modos?» opens the rule sheet; answered, it closes it.
        .onChange(of: state.ask, initial: true) { _, ask in
            if let ask {
                prompt = .ask(ask)
            } else if case .ask = prompt {
                prompt = nil
            }
        }
        .sheet(item: $seat, onDismiss: {
            state.closeSeat()
            if let picked = pickedWhileOpen {
                pickedWhileOpen = nil
                prompt = picked
            }
            if let next = placeWhenClosed {
                placeWhenClosed = nil
                guard canEdit else { return }
                taps += 1
                Task { await check(next) }
            }
        }) { open in
            TeamCandidateSheet(seat: open, dayLine: context.dayLine) { pick($0, in: open) }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $person, onDismiss: runAfterPerson) { open in
            TeamPersonSheet(
                seat: open.seat,
                member: open.member,
                partners: partners(for: open),
                photo: open.member.photo ?? (TeamEditBoardView.entering(state).contains(TeamSeatRef(row: open.seat.row, member: open.member.token)) ? nil : context.photos[open.member.name]),
                dayLine: context.dayLine,
                entering: TeamEditBoardView.entering(state).contains(TeamSeatRef(row: open.seat.row, member: open.member.token))
            ) { action in
                afterPerson = action
                person = nil
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .sheet(item: $prompt, onDismiss: runAfterPrompt) { open in
            TeamRuleSheet(prompt: open) { assign in
                afterPrompt = PromptAnswer(prompt: open, assign: assign)
                prompt = nil
            }
        }
        .alert(state.confirmationTitle, isPresented: $confirming) {
            Button("Guardar") { Task { await save() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(state.confirmationMessage)
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if state.gone {
            quiet(state.target.isProposal ? ProposalEditCopy.serviceGone : TeamEditCopy.gone)
        } else if state.forbidden {
            quiet(TeamEditCopy.forbidden)
        } else if state.board != nil {
            VStack(alignment: .leading, spacing: 14) {
                saveResult
                TeamEditBoardView(
                    state: state,
                    photos: context.photos,
                    enabled: state.canEdit,
                    add: { seat in
                        guard canEdit else { return }
                        openSeat(seat)
                    },
                    open: { seat, member in
                        guard canEdit else { return }
                        person = PersonSheet(seat: seat, member: member)
                    }
                )
                // Touch waits for the check without greying the board; the guards above stop an
                // assistive activation too (one check at a time, D8).
                .allowsHitTesting(canEdit)
            }
        } else if state.openFailed {
            VStack(spacing: 14) {
                quiet(state.notice ?? TeamEditCopy.checkFailed)
                Button("Intentar de nuevo") { Task { await check(state.edits) } }
                    .buttonStyle(BrandButtonStyle())
                    .padding(.horizontal, 40)
            }
        } else if state.pending != nil {
            // Re-opened over a save whose answer was lost: only the same body again settles it.
            VStack(spacing: 14) {
                saveResult
            }
        } else {
            TeamEditSkeleton()
        }
    }

    /// The last save's line and the one thing it lets the admin do next (D8's table).
    @ViewBuilder
    private var saveResult: some View {
        if state.saving {
            HStack(spacing: 10) {
                ProgressView()
                Text("Guardando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
        } else if let result = state.saveResult {
            VStack(alignment: .leading, spacing: 10) {
                TeamStrip(text: result.line, tone: BS.warning)
                switch result {
                case .unknown:
                    action("Guardar de nuevo") { await resend() }
                    // A way out when the same body keeps coming back unknown. Never on a proposal
                    // (A-M2 D6): a landed save superseded the base, so re-reading it loses the body;
                    // «Cerrar» keeps it for the plan's «Confirmar cambio» instead.
                    if !state.target.isProposal {
                        Button("Descartar y volver a cargar") {
                            Task {
                                state.discardPending()
                                await check([])
                            }
                        }
                        .font(.bsBody(15, .semibold))
                        .frame(maxWidth: .infinity)
                    }
                case .retry:
                    action("Intentar de nuevo") { await resend() }
                case .changed:
                    action("Volver a cargar") { await reopen() }
                case .recheck, .failed:
                    action("Revisar de nuevo") { await reopen() }
                case .refused:
                    action("Revisar de nuevo") {
                        state.clearSaveResult()
                        await check(state.edits)
                    }
                case .done, .forbidden:
                    EmptyView()
                }
            }
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(16))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .padding(32)
            .frame(maxWidth: .infinity)
    }

    private func action(_ title: String, _ run: @escaping () async -> Void) -> some View {
        Button(title) { Task { await run() } }
            .buttonStyle(BrandButtonStyle())
    }

    /// Everyone seated in ANOTHER row of this service (an exchange swaps two filled seats).
    private func partners(for open: PersonSheet) -> [TeamPartner] {
        guard let board = state.shown?.service else { return [] }
        let entering = TeamEditBoardView.entering(state)
        return board.seats.filter { $0.row != open.seat.row }.flatMap { other in
            other.members.filter { $0.token != open.member.token }.map {
                TeamPartner(
                    ref: TeamSeatRef(row: other.row, member: $0.token),
                    name: $0.name,
                    label: other.label,
                    section: TeamSection.of(row: other.row),
                    photo: $0.photo ?? (entering.contains(TeamSeatRef(row: other.row, member: $0.token)) ? nil : context.photos[$0.name])
                )
            }
        }
    }

    // MARK: Calls

    /// One board check of `next`; a refused edit is dropped and the rest judged again (D8).
    private func check(_ next: [TeamEdit]) async {
        guard let ticket = state.begin(next) else { return }
        let outcome: TeamCheckOutcome
        if let body = TeamEditBodies.check(target: state.target, edits: ticket.edits) {
            outcome = await model.teamEditCheck(target: state.target, body: body)
        } else {
            outcome = .invalid
        }
        guard var again = state.land(ticket, outcome) else { return }
        // A refused edit was dropped: if it was a replacement's placing, its clearing goes too.
        if again.count + 1 == ticket.edits.count {
            let index = ticket.edits.indices.first { $0 >= again.count || ticket.edits[$0] != again[$0] } ?? again.count
            again = withoutOrphanedClear(again, dropped: ticket.edits[index], at: index)
        }
        await check(again)
    }

    private func answerAsk(force: Bool) async {
        let last = state.edits.last
        guard var next = state.answerAsk(force: force) else { return }
        if !force, let last { next = withoutOrphanedClear(next, dropped: last, at: next.count) }
        await check(next)
    }

    /// `list` once `dropped` left it at `index`: when `dropped` placed someone in a replacement,
    /// the clearing just before it leaves too, so declining a change never leaves a plain removal.
    private func withoutOrphanedClear(_ list: [TeamEdit], dropped: TeamEdit, at index: Int) -> [TeamEdit] {
        guard index > 0, index <= list.count,
              replacements.contains(Replacement(clear: list[index - 1], place: dropped.unforced)) else { return list }
        var out = list
        out.remove(at: index - 1)
        return out
    }

    /// The row's candidates. «Cambiar por otra persona» asks them with the leaving person already
    /// out (their count and the rules see the row as it will be); that list is not the one on
    /// screen, so it is never kept as the row's.
    private func openSeat(_ seat: TeamCheckAnswer.Seat, replacing: TeamCheckAnswer.Member? = nil) {
        let number = state.beginSeat(row: replacing == nil ? seat.row : nil)
        let kept = replacing == nil ? state.cachedCandidates(row: seat.row) : nil
        let open = SeatSheet(
            row: seat.row, label: seat.label, number: number,
            seated: Set(seat.members.map(\.token)), replacing: replacing, candidates: kept
        )
        self.seat = open
        // The same list asked again answers the same: the kept candidates show at once (A7). A pick
        // is judged by its own check either way.
        guard kept == nil else { return }
        let asked = replacing.map { state.removing(row: seat.row, member: $0.token) } ?? state.edits
        Task {
            let outcome: TeamCheckOutcome
            if let body = TeamEditBodies.check(target: state.target, edits: asked, seatRow: seat.row) {
                outcome = await model.teamEditCheck(target: state.target, body: body)
            } else {
                outcome = .invalid
            }
            switch state.landSeat(number, outcome) {
            case .candidates(let list):
                if self.seat?.number == number { self.seat?.candidates = list }
            case .closed:
                if self.seat?.number == number { self.seat = nil }
            case nil:
                break
            }
        }
    }

    /// The list with `token` placed in `row`; a replacement takes the leaving person out first, so
    /// both go in one check and «Deshacer» takes back the placing first.
    private func placing(_ token: String, in row: String, replacing: TeamCheckAnswer.Member?, force: Bool) -> [TeamEdit] {
        var next = state.edits
        let place = TeamEdit.place(row: row, member: token, force: force)
        if let replacing {
            let clear = TeamEdit.clear(row: row, member: replacing.token)
            next.append(clear)
            replacements.append(Replacement(clear: clear, place: place.unforced))
        }
        next.append(place)
        return next
    }

    private func pick(_ candidate: TeamCheckAnswer.Candidate, in open: SeatSheet) {
        // One pick per sheet: a second tap while it closes does nothing.
        guard seat?.number == open.number else { return }
        state.closeSeat()
        seat = nil
        guard candidate.blocked == nil else { return }
        if candidate.rule != nil {
            pickedWhileOpen = .pick(RulePick(row: open.row, label: open.label, candidate: candidate, replacing: open.replacing))
        } else {
            placeWhenClosed = placing(candidate.token, in: open.row, replacing: open.replacing, force: false)
        }
    }

    private func runAfterPerson() {
        guard let action = afterPerson else { return }
        afterPerson = nil
        guard canEdit else { return }
        switch action {
        case .change(let seat, let member):
            openSeat(seat, replacing: member)
        case .swap(let a, let b):
            taps += 1
            Task { await check(state.swapping(a, b)) }
        case .remove(let row, let member):
            taps += 1
            Task { await check(state.removing(row: row, member: member)) }
        }
    }

    private func runAfterPrompt() {
        guard let answer = afterPrompt else { return }
        afterPrompt = nil
        switch answer.prompt {
        case .ask:
            // «Asignar» forces the edit the server asked about; «No asignar» drops it.
            Task { await answerAsk(force: answer.assign) }
        case .pick(let picked):
            guard answer.assign, canEdit else { return }
            taps += 1
            Task { await check(placing(picked.candidate.token, in: picked.row, replacing: picked.replacing, force: true)) }
        }
    }

    private func save() async {
        guard let body = state.beginSave() else { return }
        await send(body)
    }

    private func resend() async {
        guard let body = state.resendSave() else { return }
        await send(body)
    }

    /// One save at the target's door; a proposal's landed version reaches the plan in the model.
    private func send(_ body: Data) async {
        switch state.target {
        case .service(_, let roleId):
            state.settle(await model.teamEditSave(roleId: roleId, body: body))
        case .proposal(let handle, _):
            state.settleProposal(await model.proposalEditSave(handle: handle, body: body))
        }
        await afterSave()
    }

    private func afterSave() async {
        guard case .done(let unconfirmed) = state.saveResult else { return }
        if state.target.isProposal {
            // The plan already shows the new version (`AppModel.proposalEditSave`).
            state = TeamEditState(target: state.target)
            dismiss()
            return
        }
        let landedOn = state.roleId
        state = TeamEditState(roleId: landedOn, month: state.month)
        dismiss()
        await model.teamSaved(noticesUnconfirmed: unconfirmed)
        await onSaved()
    }

    /// From the stored state again: the list is dropped, never replayed (D8).
    private func reopen() async {
        state.dropEdits()
        await check([])
    }
}

// MARK: Pieces

/// The three parts of a team, as the service card draws them: the row id says which (the planner's
/// `instrumento:` and `foh:` rows; every other row is a voice).
enum TeamSection: String, CaseIterable {
    case voces, banda, cabina

    static func of(row: String) -> TeamSection {
        if row.hasPrefix("instrumento:") { return .banda }
        if row.hasPrefix("foh:") { return .cabina }
        return .voces
    }

    var title: String {
        switch self {
        case .voces: "Voces"
        case .banda: "Banda"
        case .cabina: "Cabina"
        }
    }

    /// A seat's glyph on its face: none in Voces (the section says it), the instrument elsewhere.
    func badge(_ label: String) -> String? {
        self == .voces ? nil : SeatGlyph.asset(for: label, section: rawValue)
    }
}

/// The sheet's top: the date leaf, «EDITAR EQUIPO», the day and its time, and «Cerrar».
private struct TeamEditHeader: View {
    let context: TeamEditContext
    let canClose: Bool
    let close: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            DateLeaf(date: context.date, tone: context.tone)
            VStack(alignment: .leading, spacing: 3) {
                TeamEyebrow(text: TeamEditCopy.title)
                Text(context.title.uppercased())
                    .font(.bsDisplay(28))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                if let time = context.time {
                    ClockLine(time: time)
                }
            }
            Spacer(minLength: 8)
            Button("Cerrar", action: close)
                .buttonStyle(TeamCapsuleStyle())
                .disabled(!canClose)
                .opacity(canClose ? 1 : 0.4)
        }
        .padding(.horizontal, 16)
        .padding(.top, 22)
        .padding(.bottom, 14)
        .overlay(alignment: .bottom) {
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
        }
    }
}

/// A small tracked caption over a title («EDITAR EQUIPO», «AÑADIR A»).
struct TeamEyebrow: View {
    let text: String
    var tone: Color = BS.sheetTitle

    var body: some View {
        Text(text.uppercased())
            .font(.bsLabel(11))
            .tracking(11 * 0.22)
            .foregroundStyle(tone)
            .lineLimit(1)
    }
}

/// A one-line message on a tinted card, with the warning glyph.
struct TeamStrip: View {
    let text: String
    let tone: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 13, weight: .semibold))
            Text(text)
                .font(.bsBody(14))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .foregroundStyle(tone)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tone.opacity(0.12)))
    }
}

/// «Cerrar»: a quiet capsule.
struct TeamCapsuleStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(15, .semibold))
            .foregroundStyle(BS.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Capsule().fill(BS.raised))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

/// «Guardar»: the house button's fill, sized to its word.
struct TeamSaveStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.base)
            .lineLimit(1)
            // The summary beside it has the higher layout priority; the word never breaks (it
            // rendered «Guarda / r» beside a long summary in the 2026-12-04 snapshots).
            .fixedSize()
            .padding(.horizontal, 24)
            .frame(minHeight: 50)
            .background(Capsule().fill(BS.accent))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

/// A face with the editor's ring: amber for someone who marked the day unavailable, green for
/// someone this change brings in.
struct TeamFace: View {
    let name: String
    let photo: String?
    var size: CGFloat = 44
    var badge: String?
    var entering = false
    var unavailable = false

    var body: some View {
        FaceView(name: name, photo: photo, size: size, badge: badge)
            .overlay {
                if let ring {
                    Circle().strokeBorder(ring, lineWidth: 2)
                }
            }
    }

    private var ring: Color? {
        if unavailable { return BS.warning }
        if entering { return BS.positive }
        return nil
    }
}

// MARK: The board (presentational, drawn by the snapshots too)

/// The service's team in Voces, Banda and Cabina. The rows are `state.shown`: the landed board, or
/// the edit on its way drawn over a clean one with its rows marked «Revisando…» (A7). Who a change
/// brings in comes from the landed answer's diff, against the stored service.
struct TeamEditBoardView: View {
    let shown: TeamEditState.Shown?
    /// Who the landed answer brings in (green rings, «Entra»).
    let entering: Set<TeamSeatRef>
    let notice: String?
    let checking: Bool
    /// The strip over a service that cannot be edited here.
    var readOnlyLine: String = TeamEditCopy.readOnly
    /// The line under the rows («Para agregar otro instrumento, usa la web.»); nil draws none.
    var footer: String? = TeamEditCopy.noNewRow
    var photos: [String: String] = [:]
    let enabled: Bool
    let add: (TeamCheckAnswer.Seat) -> Void
    let open: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Void

    /// One service's sheet (A-W4, A-M2): everything from its state.
    init(state: TeamEditState, photos: [String: String] = [:], enabled: Bool, add: @escaping (TeamCheckAnswer.Seat) -> Void, open: @escaping (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Void) {
        self.init(shown: state.shown, entering: Self.entering(state), notice: state.notice, checking: state.checking, photos: photos, enabled: enabled, add: add, open: open)
    }

    /// The same board from plain values: one service of «Editar mes» (A-M3) draws through it, so the
    /// admin learns one board.
    init(
        shown: TeamEditState.Shown?, entering: Set<TeamSeatRef>, notice: String?, checking: Bool,
        readOnlyLine: String = TeamEditCopy.readOnly, footer: String? = TeamEditCopy.noNewRow, photos: [String: String] = [:],
        enabled: Bool, add: @escaping (TeamCheckAnswer.Seat) -> Void, open: @escaping (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Void
    ) {
        self.shown = shown
        self.entering = entering
        self.notice = notice
        self.checking = checking
        self.readOnlyLine = readOnlyLine
        self.footer = footer
        self.photos = photos
        self.enabled = enabled
        self.add = add
        self.open = open
    }

    var body: some View {
        if let shown {
            let board = shown.service
            VStack(alignment: .leading, spacing: 20) {
                if !board.editable {
                    TeamStrip(text: readOnlyLine, tone: BS.warning)
                }
                if let notice {
                    TeamStrip(text: notice, tone: BS.warning)
                }
                ForEach(TeamSection.allCases, id: \.self) { section in
                    let seats = board.seats.filter { TeamSection.of(row: $0.row) == section }
                    if !seats.isEmpty {
                        TeamSectionView(
                            section: section,
                            seats: seats,
                            revising: shown.revising,
                            entering: entering,
                            photos: photos,
                            enabled: enabled,
                            add: add,
                            open: open
                        )
                    }
                }
                if board.editable, let footer {
                    Text(footer)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            // A check with no preview to draw (the opening one, an edit it cannot draw): the rows
            // say so, as before A7.
            .opacity(checking && shown.revising.isEmpty ? 0.6 : 1)
            .animation(.snappy(duration: 0.28), value: shown)
        }
    }

    /// The answer's own photo for this person (by token) first. Otherwise the stored service's, by
    /// name: someone a change brings in, or a row the check on its way may change, may only share a
    /// name with a person there, so they show initials.
    static func photo(_ photos: [String: String], _ member: TeamCheckAnswer.Member, row: String, entering: Set<TeamSeatRef>, revising: Set<String>) -> String? {
        if let own = member.photo { return own }
        guard !revising.contains(row), !entering.contains(TeamSeatRef(row: row, member: member.token)) else { return nil }
        return photos[member.name]
    }

    /// Who the landed answer brings into a row that the stored service did not have there.
    static func entering(_ state: TeamEditState) -> Set<TeamSeatRef> {
        let added = state.landed?.answer.changes?.first?.diff?.added ?? []
        return Set(added.map { TeamSeatRef(row: $0.row, member: $0.member) })
    }
}

/// One part of the team: its glyph, title and count, then its rows in one card.
private struct TeamSectionView: View {
    let section: TeamSection
    let seats: [TeamCheckAnswer.Seat]
    let revising: Set<String>
    let entering: Set<TeamSeatRef>
    let photos: [String: String]
    let enabled: Bool
    let add: (TeamCheckAnswer.Seat) -> Void
    let open: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                LineIcon(name: SeatGlyph.section(section.rawValue), size: 16)
                    .foregroundStyle(BS.inkMuted)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(BS.raised))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                Text(section.title)
                    .font(.bsBody(19, .semibold))
                    .foregroundStyle(BS.ink)
                Text("· \(people)")
                    .font(.bsBody(15))
                    .monospacedDigit()
                    .foregroundStyle(BS.inkDim)
                    .contentTransition(.numericText())
                if section != .voces, seats.contains(where: { revising.contains($0.row) }) {
                    RevisingLabel()
                }
                Spacer()
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: 0) {
                if section == .voces {
                    ForEach(Array(seats.enumerated()), id: \.element.row) { index, seat in
                        if index > 0 {
                            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.horizontal, 14)
                        }
                        TeamVoiceRow(
                            seat: seat,
                            revising: revising.contains(seat.row),
                            entering: entering,
                            photos: photos,
                            enabled: enabled,
                            add: { add(seat) },
                            open: { open(seat, $0) }
                        )
                    }
                } else {
                    LazyVGrid(columns: TeamGrid.columns, alignment: .leading, spacing: 12) {
                        ForEach(cells) { cell in
                            Group {
                                if let member = cell.member {
                                    TeamMemberCell(
                                        member: member,
                                        photo: TeamEditBoardView.photo(photos, member, row: cell.seat.row, entering: entering, revising: revising),
                                        badge: section.badge(cell.seat.label),
                                        seatLabel: cell.seat.label,
                                        entering: entering.contains(TeamSeatRef(row: cell.seat.row, member: member.token)),
                                        enabled: enabled
                                    ) { open(cell.seat, member) }
                                } else {
                                    TeamEmptyCell(label: cell.seat.label, enabled: enabled) { add(cell.seat) }
                                }
                            }
                            .opacity(revising.contains(cell.seat.row) ? 0.6 : 1)
                        }
                    }
                    .padding(14)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        }
    }

    /// One face per person, as the card counts.
    private var people: Int { Set(seats.flatMap { $0.members.map(\.token) }).count }

    private struct Cell: Identifiable {
        let seat: TeamCheckAnswer.Seat
        let member: TeamCheckAnswer.Member?
        var id: String { "\(seat.row)|\(member?.token ?? "")" }
    }

    /// A seat's people, then an empty place while it is short of its target (an instrument's is one).
    private var cells: [Cell] {
        seats.flatMap { seat -> [Cell] in
            let filled = seat.members.map { Cell(seat: seat, member: $0) }
            return seat.members.count < (seat.target ?? 1) ? filled + [Cell(seat: seat, member: nil)] : filled
        }
    }
}

private enum TeamGrid {
    static let columns = [
        GridItem(.flexible(), spacing: 12, alignment: .leading),
        GridItem(.flexible(), spacing: 12, alignment: .leading),
    ]
}

private struct RevisingLabel: View {
    var body: some View {
        Text("Revisando…")
            .font(.bsBody(12))
            .foregroundStyle(BS.inkDim)
            .transition(.opacity)
    }
}

/// A voice row: its name, how full it is, «Añadir», and its faces two by two.
private struct TeamVoiceRow: View {
    let seat: TeamCheckAnswer.Seat
    /// The check on its way may still change this row (A7).
    let revising: Bool
    let entering: Set<TeamSeatRef>
    let photos: [String: String]
    let enabled: Bool
    let add: () -> Void
    let open: (TeamCheckAnswer.Member) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(seat.label)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                count
                if revising { RevisingLabel() }
                Spacer()
                Button(action: add) {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.system(size: 13, weight: .semibold))
                        Text("Añadir")
                            .font(.bsBody(15, .semibold))
                    }
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 40)
                    .padding(.leading, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .opacity(enabled ? 1 : 0.4)
                .accessibilityLabel("Añadir a \(seat.label)")
            }
            if seat.members.isEmpty {
                Text("Nadie todavía")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                    .padding(.bottom, 4)
            } else {
                LazyVGrid(columns: TeamGrid.columns, alignment: .leading, spacing: 12) {
                    ForEach(seat.members, id: \.token) { member in
                        TeamMemberCell(
                            member: member,
                            photo: TeamEditBoardView.photo(photos, member, row: seat.row, entering: entering, revising: revising ? [seat.row] : []),
                            badge: nil,
                            seatLabel: seat.label,
                            showsSeat: false,
                            entering: entering.contains(TeamSeatRef(row: seat.row, member: member.token)),
                            enabled: enabled
                        ) { open(member) }
                        .transition(.asymmetric(insertion: .scale(scale: 0.85).combined(with: .opacity), removal: .opacity))
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 6)
        .padding(.bottom, 14)
    }

    /// «2 de 2», amber while the row is short; a row with no target shows its count alone.
    @ViewBuilder
    private var count: some View {
        let n = seat.members.count
        if let target = seat.target {
            pill("\(n) de \(target)", short: n < target)
        } else if n > 0 {
            pill("\(n)", short: false)
        }
    }

    private func pill(_ text: String, short: Bool) -> some View {
        Text(text)
            .font(.bsBody(13, .semibold))
            .monospacedDigit()
            .foregroundStyle(short ? BS.warning : BS.inkDim)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(short ? BS.warning.opacity(0.14) : BS.ink.opacity(0.06)))
            .contentTransition(.numericText())
    }
}

/// A seated person: the face, the name, and the one thing to know (the seat in the band, «Entra»,
/// «No disponible»). A tap opens that person.
private struct TeamMemberCell: View {
    let member: TeamCheckAnswer.Member
    let photo: String?
    let badge: String?
    let seatLabel: String
    var showsSeat = true
    let entering: Bool
    let enabled: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                TeamFace(name: member.name, photo: photo, size: 44, badge: badge, entering: entering, unavailable: member.unavailable)
                VStack(alignment: .leading, spacing: 1) {
                    Text(member.name)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(entering ? BS.positive : BS.ink)
                        .lineLimit(1)
                    if let detail {
                        Text(detail)
                            .font(.bsBody(13))
                            .foregroundStyle(detailTone)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(!enabled)
        .accessibilityLabel([member.name, seatLabel, entering ? "entra" : nil, member.unavailable ? "no disponible" : nil].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint(enabled ? "Cambiar, intercambiar o quitar" : "")
    }

    private var detail: String? {
        let parts = [
            showsSeat ? seatLabel : nil,
            member.unavailable ? "No disponible" : nil,
            entering && !member.unavailable ? "Entra" : nil,
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var detailTone: Color {
        if member.unavailable { return BS.warning }
        if entering { return BS.positive }
        return BS.inkDim
    }
}

/// An instrument's place with nobody in it: a dashed circle and «Añadir».
private struct TeamEmptyCell: View {
    let label: String
    let enabled: Bool
    let add: () -> Void

    var body: some View {
        Button(action: add) {
            HStack(spacing: 10) {
                Image(systemName: "plus")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(width: 44, height: 44)
                    .overlay(Circle().strokeBorder(BS.accent.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])))
                VStack(alignment: .leading, spacing: 1) {
                    Text(label)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                    Text("Añadir")
                        .font(.bsBody(13, .semibold))
                        .foregroundStyle(BS.accent)
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.5)
        .accessibilityLabel("Añadir a \(label), vacío")
    }
}

// MARK: What would be saved, by «Guardar» (presentational, drawn by the snapshots too)

/// The bar under the board: the warnings, what the landed answer would save, «Deshacer» and
/// «Guardar». Dimmed while a check is on its way, and «Guardar» waits for it (D8).
struct TeamEditBar: View {
    let state: TeamEditState
    let undo: () -> Void
    let save: () -> Void
    @State private var showsAll = false

    init(state: TeamEditState, undo: @escaping () -> Void, save: @escaping () -> Void) {
        self.state = state
        self.undo = undo
        self.save = save
    }

    var body: some View {
        let answer = state.landed?.answer
        let label = state.board?.label ?? ""
        let lines = (answer?.changes?.first?.lines ?? []).map { Self.trim($0, label: label) }
        let warnings = ((answer?.warnings ?? []).map(\.sentence) + (answer?.monthCheck?.rules ?? [])).map { Self.trim($0, label: label) }
        VStack(alignment: .leading, spacing: 10) {
            if !warnings.isEmpty {
                warningStrip(warnings)
                    .opacity(state.checking ? 0.45 : 1)
            }
            if answer?.needsCard == true {
                Text(TeamEditCopy.needsCard)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(alignment: .center, spacing: 12) {
                summary(lines, unchecked: answer?.monthCheck?.checked == false)
                    .layoutPriority(1)
                Spacer(minLength: 4)
                if !state.edits.isEmpty {
                    Button(action: undo) {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(BS.ink)
                            .frame(width: 48, height: 48)
                            .background(Circle().fill(BS.raised))
                            .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(!canUndo)
                    .opacity(canUndo ? 1 : 0.4)
                    .accessibilityLabel("Deshacer")
                }
                Button("Guardar", action: save)
                    .buttonStyle(TeamSaveStyle())
                    .disabled(!state.canSave)
                    .opacity(state.canSave ? 1 : 0.4)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .background(BS.card.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1)
        }
        .animation(.snappy(duration: 0.25), value: showsAll)
    }

    private var canUndo: Bool { state.pending == nil && !state.saving && !state.checking && state.ask == nil }

    @ViewBuilder
    private func summary(_ lines: [String], unchecked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if state.saving {
                waiting("Guardando…")
            } else if state.checking {
                waiting("Revisando…")
            } else if !lines.isEmpty {
                Text("\(lines.count) \(lines.count == 1 ? "cambio" : "cambios") por guardar")
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                ForEach(Array(lines.prefix(2).enumerated()), id: \.offset) { _, line in
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 11, weight: .bold))
                        Text(line)
                            .font(.bsBody(13))
                            .lineLimit(1)
                    }
                    .foregroundStyle(BS.positive)
                }
                if lines.count > 2 {
                    Text("y \(lines.count - 2) más")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            } else {
                Text(state.edits.isEmpty ? "Sin cambios todavía" : "Nada que guardar")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkDim)
            }
            if unchecked, !state.checking, !state.saving {
                Text(TeamEditCopy.unchecked)
                    .font(.bsBody(12))
                    .foregroundStyle(BS.inkDim)
            }
        }
    }

    private func waiting(_ text: String) -> some View {
        HStack(spacing: 8) {
            ProgressView()
            Text(text).font(.bsBody(15)).foregroundStyle(BS.inkDim)
        }
    }

    /// «1 aviso · …»: one line, and every warning under it after a tap.
    private func warningStrip(_ warnings: [String]) -> some View {
        Button { showsAll.toggle() } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.system(size: 13, weight: .semibold))
                    (Text("\(warnings.count) \(warnings.count == 1 ? "aviso" : "avisos")").font(.bsBody(14, .semibold))
                        + Text(showsAll ? "" : " · \(warnings[0])").font(.bsBody(14)))
                        .lineLimit(showsAll ? nil : 1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .rotationEffect(.degrees(showsAll ? 180 : 0))
                }
                if showsAll {
                    ForEach(Array(warnings.enumerated()), id: \.offset) { _, warning in
                        Text(warning)
                            .font(.bsBody(14))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .foregroundStyle(BS.warning)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.warning.opacity(0.12)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(warnings.joined(separator: ". "))
        .accessibilityHint(showsAll ? "Toca para cerrar" : "Toca para ver todos")
    }

    /// The server's lines start with the service («domingo 11 ene · BGV: entra Anel»); in its own
    /// editor the service goes without saying.
    static func trim(_ line: String, label: String) -> String {
        let prefix = "\(label) · "
        guard !label.isEmpty, line.hasPrefix(prefix) else { return line }
        return String(line.dropFirst(prefix.count)).capitalizedFirst
    }
}

// MARK: One person

/// Someone in another row, for an exchange.
struct TeamPartner: Identifiable, Equatable {
    let ref: TeamSeatRef
    let name: String
    let label: String
    let section: TeamSection
    let photo: String?
    var id: String { "\(ref.row)|\(ref.member)" }
}

/// A tap on a face: change that person, exchange their place with someone else's, or take them out.
struct TeamPersonSheet: View {
    let seat: TeamCheckAnswer.Seat
    let member: TeamCheckAnswer.Member
    let partners: [TeamPartner]
    let photo: String?
    let dayLine: String
    let entering: Bool
    let act: (TeamEditSheet.PersonAction) -> Void

    var body: some View {
        let section = TeamSection.of(row: seat.row)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 14) {
                    TeamFace(name: member.name, photo: photo, size: 56, badge: section.badge(seat.label), entering: entering, unavailable: member.unavailable)
                    VStack(alignment: .leading, spacing: 2) {
                        TeamEyebrow(text: "\(seat.label) · \(dayLine)")
                        Text(member.name.uppercased())
                            .font(.bsDisplay(26))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    Spacer(minLength: 8)
                }
                if member.unavailable {
                    TeamStrip(text: "Marcó que no está disponible ese día.", tone: BS.warning)
                }
                Button { act(.change(seat, member)) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.system(size: 17))
                            .foregroundStyle(BS.accent)
                            .frame(width: 36, height: 36)
                            .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(BS.raised))
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Cambiar por otra persona")
                                .font(.bsBody(16, .semibold))
                                .foregroundStyle(BS.ink)
                            Text("Sale \(member.name) y eliges quién entra a \(seat.label)")
                                .font(.bsBody(13))
                                .foregroundStyle(BS.inkDim)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(BS.inkDim)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(minHeight: 60)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.card))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardPressStyle())
                if !partners.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 8) {
                            Image(systemName: "arrow.left.arrow.right")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(BS.sheetTitle)
                            TeamEyebrow(text: "Intercambiar lugar con")
                        }
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(alignment: .top, spacing: 8) {
                                ForEach(partners) { partner in
                                    Button { act(.swap(TeamSeatRef(row: seat.row, member: member.token), partner.ref)) } label: {
                                        VStack(spacing: 4) {
                                            FaceView(name: partner.name, photo: partner.photo, size: 48, badge: partner.section.badge(partner.label))
                                            Text(partner.name)
                                                .font(.bsBody(13, .semibold))
                                                .foregroundStyle(BS.ink)
                                                .lineLimit(1)
                                            Text(partner.label)
                                                .font(.bsBody(11))
                                                .foregroundStyle(BS.inkDim)
                                                .lineLimit(1)
                                        }
                                        .frame(width: 68)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(CardPressStyle())
                                    .accessibilityLabel("Intercambiar con \(partner.name), \(partner.label)")
                                }
                            }
                            .padding(.vertical, 2)
                            .padding(.trailing, 8)
                        }
                        Text("Toca a alguien y cambian de lugar entre sí.")
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                }
                Button { act(.remove(row: seat.row, member: member.token)) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "person.badge.minus")
                            .font(.system(size: 16, weight: .semibold))
                        Text("Quitar de \(seat.label)")
                            .font(.bsBody(16, .semibold))
                    }
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.negative.opacity(0.10)))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.negative.opacity(0.35), lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 16)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: A rule

/// «¿Asignar de todos modos?»: a pick that breaks a solver rule, or the server's own prompt for the
/// last edit. Nothing is saved either way; only its two buttons close it.
struct TeamRuleSheet: View {
    let prompt: TeamEditSheet.RulePrompt
    let answer: (Bool) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                top
                Text(TeamEditCopy.forceTitle.uppercased())
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .multilineTextAlignment(.center)
                Text(lead)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(rules.enumerated()), id: \.offset) { _, rule in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: "exclamationmark.triangle")
                                .font(.system(size: 14, weight: .semibold))
                            Text(rule)
                                .font(.bsBody(16, .semibold))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .foregroundStyle(BS.warning)
                    }
                    if case .pick(let picked) = prompt {
                        let load = picked.candidate.load
                        Text("Lleva \(load) \(load == 1 ? "vez" : "veces") este mes.")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.12)))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.warning.opacity(0.3), lineWidth: 1))
                Text("Nada se guarda todavía: después aún falta «Guardar».")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .multilineTextAlignment(.center)
                Button("No asignar") { answer(false) }
                    .buttonStyle(BrandButtonStyle())
                Button { answer(true) } label: {
                    Text("Asignar de todos modos")
                        .font(.bsBody(17, .semibold))
                        .foregroundStyle(BS.warning)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .overlay(Capsule().strokeBorder(BS.warning.opacity(0.6), lineWidth: 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(CardPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 28)
            .padding(.bottom, 16)
        }
        .background(BS.card.ignoresSafeArea())
        .presentationDetents([.height(560), .large])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled()
    }

    /// The person and the seat, when it is a pick; the warning glyph for the server's prompt.
    @ViewBuilder
    private var top: some View {
        if case .pick(let picked) = prompt {
            let section = TeamSection.of(row: picked.row)
            HStack(spacing: 12) {
                TeamFace(name: picked.candidate.name, photo: picked.candidate.photo, size: 56, unavailable: true)
                Image(systemName: "chevron.right")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
                HStack(spacing: 8) {
                    LineIcon(name: SeatGlyph.asset(for: picked.label, section: section.rawValue), size: 16)
                        .foregroundStyle(BS.accent)
                    Text(picked.label)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(picked.candidate.name) a \(picked.label)")
        } else {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(BS.warning)
                .frame(width: 56, height: 56)
                .background(Circle().fill(BS.warning.opacity(0.14)))
                .accessibilityHidden(true)
        }
    }

    private var lead: String {
        switch prompt {
        case .pick(let picked):
            let instead = picked.replacing.map { " en lugar de \($0.name)" } ?? ""
            return "Poner a \(picked.candidate.name) en \(picked.label)\(instead) rompe una regla del planeador."
        case .ask:
            return "Este cambio rompe una regla del planeador."
        }
    }

    private var rules: [String] {
        switch prompt {
        case .pick(let picked):
            return [picked.candidate.rule].compactMap { $0 }
        case .ask(let ask):
            return [ask.sentence] + ask.rules.filter { $0 != ask.sentence }
        }
    }
}

// MARK: The candidates of one row

/// Who can go into one row, in the planner's order inside three groups: who can, who comes with a
/// warning (unavailable, not declared, a rule that asks first), and who cannot (another seat
/// clashes). A search narrows them by name.
struct TeamCandidateSheet: View {
    @Environment(\.dismiss) private var dismiss
    let seat: TeamEditSheet.SeatSheet
    let dayLine: String?
    let pick: (TeamCheckAnswer.Candidate) -> Void
    @State private var query = ""

    init(seat: TeamEditSheet.SeatSheet, dayLine: String? = nil, pick: @escaping (TeamCheckAnswer.Candidate) -> Void) {
        self.seat = seat
        self.dayLine = dayLine
        self.pick = pick
    }

    enum Kind: CaseIterable {
        case can, warned, blocked

        static func of(_ candidate: TeamCheckAnswer.Candidate) -> Kind {
            if candidate.blocked != nil { return .blocked }
            if candidate.rule != nil || !candidate.available || candidate.undeclared { return .warned }
            return .can
        }

        var title: String {
            switch self {
            case .can: "Pueden"
            case .warned: "Con aviso"
            case .blocked: "No se puede"
            }
        }

        var tone: Color {
            switch self {
            case .can: BS.positive
            case .warned: BS.warning
            case .blocked: BS.inkDim
            }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            if let candidates = seat.candidates {
                let offered = candidates.filter { !seat.seated.contains($0.token) }
                if offered.isEmpty {
                    Text("No hay nadie más para este lugar.")
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            SearchLine(query: $query, prompt: "Buscar por nombre")
                            let shown = Self.matching(offered, query)
                            if shown.isEmpty {
                                Text("Nadie se llama así.")
                                    .font(.bsBody(15))
                                    .foregroundStyle(BS.inkMuted)
                            }
                            let groups = Kind.allCases.filter { group in shown.contains { Kind.of($0) == group } }
                            ForEach(groups, id: \.self) { group in
                                groupView(group, shown.filter { Kind.of($0) == group }, first: group == groups.first)
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        .padding(.bottom, 24)
                    }
                    .scrollDismissesKeyboard(.interactively)
                }
            } else {
                CandidateSkeleton()
            }
        }
        .background(BS.base.ignoresSafeArea())
    }

    /// Case and accents folded, so «noe» finds Nidia.
    static func matching(_ list: [TeamCheckAnswer.Candidate], _ query: String) -> [TeamCheckAnswer.Candidate] {
        let wanted = Library.fold(query.trimmingCharacters(in: .whitespaces))
        guard !wanted.isEmpty else { return list }
        return list.filter { Library.fold($0.name).contains(wanted) }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 14) {
                LineIcon(name: SeatGlyph.asset(for: seat.label, section: TeamSection.of(row: seat.row).rawValue), size: 22)
                    .foregroundStyle(BS.accent)
                    .frame(width: 48, height: 48)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.raised))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                VStack(alignment: .leading, spacing: 2) {
                    TeamEyebrow(text: seat.replacing.map { "En lugar de \($0.name)" } ?? "Añadir a")
                    Text(seat.label.uppercased())
                        .font(.bsDisplay(26))
                        .foregroundStyle(BS.ink)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                Button("Cerrar") { dismiss() }
                    .buttonStyle(TeamCapsuleStyle())
            }
            if let dayLine {
                Text("\(dayLine) · en el orden del planeador")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 24)
        .padding(.bottom, 12)
    }

    private func groupView(_ group: Kind, _ list: [TeamCheckAnswer.Candidate], first: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                TeamEyebrow(text: "\(group.title) · \(list.count)", tone: group.tone)
                Spacer()
                if first {
                    Text("VECES ESTE MES")
                        .font(.bsLabel(10))
                        .tracking(10 * 0.2)
                        .foregroundStyle(BS.inkDim)
                }
            }
            .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(Array(list.enumerated()), id: \.element.token) { index, candidate in
                    if index > 0 {
                        Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 68)
                    }
                    Button { pick(candidate) } label: { CandidateLine(candidate: candidate, group: group) }
                        .buttonStyle(CardPressStyle())
                        .disabled(group == .blocked)
                }
            }
            .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(group == .warned ? BS.warning.opacity(0.3) : BS.ink.opacity(0.08), lineWidth: 1)
            )
        }
    }
}

private struct CandidateLine: View {
    let candidate: TeamCheckAnswer.Candidate
    let group: TeamCandidateSheet.Kind

    private struct Note: Identifiable {
        let icon: String
        let text: String
        let tone: Color
        var id: String { text }
    }

    var body: some View {
        let blocked = group == .blocked
        HStack(spacing: 14) {
            TeamFace(name: candidate.name, photo: candidate.photo, size: 44, unavailable: group == .warned)
                .opacity(blocked ? 0.5 : 1)
            VStack(alignment: .leading, spacing: 3) {
                Text(candidate.name)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(blocked ? BS.inkDim : BS.ink)
                ForEach(notes) { note in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: note.icon)
                            .font(.system(size: 11, weight: .semibold))
                        Text(note.text)
                            .font(.bsBody(14))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .foregroundStyle(note.tone)
                }
                if candidate.rule != nil, !blocked {
                    Text("Te pregunta antes de asignar")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            Spacer(minLength: 8)
            Text("\(candidate.load)")
                .font(.bsDisplay(22))
                .monospacedDigit()
                .foregroundStyle(blocked ? BS.inkDim : BS.ink)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(([candidate.name] + notes.map(\.text) + ["\(candidate.load) servicios este mes"]).joined(separator: ", "))
    }

    /// Why this group: a clash alone when it cannot go in; otherwise each warning, then a seat it
    /// already holds on this service.
    private var notes: [Note] {
        if let blocked = candidate.blocked {
            return [Note(icon: "lock", text: blocked, tone: BS.inkDim)]
        }
        var out: [Note] = []
        if let rule = candidate.rule { out.append(Note(icon: "exclamationmark.triangle", text: rule, tone: BS.warning)) }
        if !candidate.available { out.append(Note(icon: "exclamationmark.triangle", text: "No disponible ese día", tone: BS.warning)) }
        if candidate.undeclared { out.append(Note(icon: "exclamationmark.triangle", text: "No dijo que toca esto", tone: BS.warning)) }
        if candidate.alreadyAssigned { out.append(Note(icon: "person.2", text: "Ya sirve en otro lugar este día", tone: BS.inkDim)) }
        return out
    }
}

// MARK: Waiting shapes

/// The board's shape while the first check is on its way: the page does not jump when it lands.
private struct TeamEditSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            ForEach(0..<2, id: \.self) { section in
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 12) {
                        SkeletonBlock(width: 32, height: 32)
                        SkeletonBlock(width: 90, height: 18)
                    }
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(0..<(section == 0 ? 3 : 2), id: \.self) { _ in
                            HStack(spacing: 10) {
                                face
                                SkeletonBlock(width: 70, height: 14)
                                Spacer()
                                face
                                SkeletonBlock(width: 70, height: 14)
                                Spacer()
                            }
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando el equipo")
    }

    private var face: some View {
        SkeletonBlock(width: 44, height: 44).clipShape(Circle())
    }
}

/// The candidate list's shape while its check is on its way.
private struct CandidateSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SkeletonBlock(width: 160, height: 14)
            ForEach(0..<5, id: \.self) { i in
                HStack(spacing: 14) {
                    SkeletonBlock(width: 44, height: 44).clipShape(Circle())
                    VStack(alignment: .leading, spacing: 6) {
                        SkeletonBlock(width: i.isMultiple(of: 2) ? 140 : 110, height: 15)
                        SkeletonBlock(width: 90, height: 11)
                    }
                    Spacer()
                    SkeletonBlock(width: 18, height: 18)
                }
            }
            Spacer()
        }
        .padding(20)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Buscando a quién poner")
    }
}
