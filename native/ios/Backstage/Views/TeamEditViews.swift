import SwiftUI

// «Editar equipo» on the iPhone (ADR-0091 A-W4): an admin adds, removes or swaps who serves in ONE
// service. The server judges every step (the chat card's editor); `TeamEditState` decides what each
// answer does (API/TeamEdit.swift). This file draws it and runs the calls, one board check at a time.
// A tap shows its change at once, marked «Revisando…», while that check is on its way (A7).

// MARK: The row on a service's page

/// The entry row (D9). It owns the editor's state, so closing the sheet while a save's answer is
/// unknown keeps that save's body, and opening it again offers «Guardar de nuevo».
struct TeamEditEntry: View {
    let roleId: String
    /// `YYYY-MM-DD`; the month the editor reads is its first seven characters.
    let date: String
    /// After a save landed: the page reads its service again.
    var onSaved: () async -> Void = {}

    @State private var open = false
    @State private var state: TeamEditState

    init(roleId: String, date: String, onSaved: @escaping () async -> Void = {}) {
        self.roleId = roleId
        self.date = date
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
            TeamEditSheet(state: $state, onSaved: onSaved)
        }
    }
}

// MARK: The editor

@MainActor
struct TeamEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Binding var state: TeamEditState
    let onSaved: () async -> Void

    /// The candidate sheet for one row, while it is open.
    @State private var seat: SeatSheet?
    /// A candidate whose pick breaks a solver rule: «¿Asignar de todos modos?» before anything goes.
    @State private var rulePick: RulePick?
    /// A rule pick made in the candidate sheet: raised once that sheet has gone, because an alert
    /// asked for while a child sheet is still dismissing can be dropped.
    @State private var pickedWhileOpen: RulePick?
    @State private var confirming = false
    /// Counts the edits the admin started: the light haptic (never the automatic checks).
    @State private var taps = 0

    struct SeatSheet: Identifiable, Equatable {
        let row: String
        let label: String
        let number: Int
        /// Who already holds this row: never offered again.
        let seated: Set<String>
        var candidates: [TeamCheckAnswer.Candidate]?
        var id: Int { number }
    }

    struct RulePick: Equatable {
        let row: String
        let candidate: TeamCheckAnswer.Candidate
    }

    /// Nothing new starts while a check is on its way: every edit is judged on the last answer. The
    /// board does not grey out for it (the check takes about a second); it only ignores taps.
    private var canEdit: Bool { state.canEdit && !state.checking }

    var body: some View {
        NavigationStack {
            ScrollView {
                content
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 32)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(TeamEditCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cerrar") { dismiss() }.disabled(state.saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar") { confirming = true }
                        .disabled(!state.canSave)
                }
            }
            .safeAreaInset(edge: .bottom) { bottomBar }
        }
        .interactiveDismissDisabled(state.saving)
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
        .sheet(item: $seat, onDismiss: {
            state.closeSeat()
            if let picked = pickedWhileOpen {
                pickedWhileOpen = nil
                rulePick = picked
            }
        }) { open in
            TeamCandidateSheet(seat: open, pick: { pick($0, row: open.row) })
                .presentationDetents([.medium, .large])
        }
        .alert(
            TeamEditCopy.forceTitle,
            // Only its two buttons close it, and each answers the prompt itself.
            isPresented: Binding(get: { state.ask != nil }, set: { _ in }),
            presenting: state.ask
        ) { _ in
            Button("Asignar") { Task { await answerAsk(force: true) } }
            Button("Cancelar", role: .cancel) { Task { await answerAsk(force: false) } }
        } message: { ask in
            Text(([ask.sentence] + ask.rules.filter { $0 != ask.sentence }).joined(separator: "\n"))
        }
        .alert(
            TeamEditCopy.forceTitle,
            isPresented: Binding(get: { rulePick != nil }, set: { if !$0 { rulePick = nil } }),
            presenting: rulePick
        ) { picked in
            Button("Asignar") {
                rulePick = nil
                taps += 1
                Task { await check(state.edits + [.place(row: picked.row, member: picked.candidate.token, force: true)]) }
            }
            Button("Cancelar", role: .cancel) { rulePick = nil }
        } message: { picked in
            Text(picked.candidate.rule ?? "")
        }
        .alert("¿Guardar?", isPresented: $confirming) {
            Button("Guardar") { Task { await save() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(state.confirmationLines.joined(separator: "\n"))
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if state.gone {
            quiet(TeamEditCopy.gone)
        } else if state.forbidden {
            quiet(TeamEditCopy.forbidden)
        } else if state.board != nil {
            VStack(alignment: .leading, spacing: 14) {
                saveResult
                TeamEditBoardView(
                    state: state,
                    enabled: state.canEdit,
                    add: { seat in
                        guard canEdit else { return }
                        openSeat(seat)
                    },
                    remove: { seat, member in
                        guard canEdit else { return }
                        taps += 1
                        Task { await check(state.removing(row: seat.row, member: member.token)) }
                    },
                    swap: { a, b in
                        guard canEdit else { return }
                        taps += 1
                        Task { await check(state.swapping(a, b)) }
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
                line(result.line, tone: BS.warning)
                switch result {
                case .unknown:
                    action("Guardar de nuevo") { await resend() }
                    // A way out when the same body keeps coming back unknown.
                    Button("Descartar y volver a cargar") {
                        Task {
                            state.discardPending()
                            await check([])
                        }
                    }
                    .font(.bsBody(15, .semibold))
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

    private var bottomBar: some View {
        HStack(spacing: 12) {
            if state.checking {
                ProgressView()
                Text("Revisando…").font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
            Spacer()
            if !state.edits.isEmpty, state.board != nil {
                Button {
                    Task { await check(state.undoing) }
                } label: {
                    Label("Deshacer", systemImage: "arrow.uturn.backward")
                        .font(.bsBody(15, .semibold))
                }
                .disabled(!(state.pending == nil && !state.saving && !state.checking && state.ask == nil))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(16))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .padding(32)
            .frame(maxWidth: .infinity)
    }

    private func line(_ text: String, tone: Color) -> some View {
        Text(text)
            .font(.bsBody(14))
            .foregroundStyle(tone)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func action(_ title: String, _ run: @escaping () async -> Void) -> some View {
        Button(title) { Task { await run() } }
            .buttonStyle(BrandButtonStyle())
    }

    // MARK: Calls

    /// One board check of `next`; a refused edit is dropped and the rest judged again (D8).
    private func check(_ next: [TeamEdit]) async {
        guard let ticket = state.begin(next) else { return }
        let outcome: TeamCheckOutcome
        if let body = TeamEditBodies.check(month: state.month, service: state.roleId, edits: ticket.edits) {
            outcome = await model.teamEditCheck(roleId: state.roleId, body: body)
        } else {
            outcome = .invalid
        }
        if let again = state.land(ticket, outcome) { await check(again) }
    }

    private func answerAsk(force: Bool) async {
        guard let next = state.answerAsk(force: force) else { return }
        await check(next)
    }

    private func openSeat(_ seat: TeamCheckAnswer.Seat) {
        let number = state.beginSeat(row: seat.row)
        let kept = state.cachedCandidates(row: seat.row)
        let open = SeatSheet(row: seat.row, label: seat.label, number: number, seated: Set(seat.members.map(\.token)), candidates: kept)
        self.seat = open
        // The same list asked again answers the same: the kept candidates show at once (A7). A pick
        // is judged by its own check either way.
        guard kept == nil else { return }
        Task {
            let outcome: TeamCheckOutcome
            if let body = TeamEditBodies.check(month: state.month, service: state.roleId, edits: state.edits, seatRow: seat.row) {
                outcome = await model.teamEditCheck(roleId: state.roleId, body: body)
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

    private func pick(_ candidate: TeamCheckAnswer.Candidate, row: String) {
        state.closeSeat()
        seat = nil
        guard candidate.blocked == nil else { return }
        if candidate.rule != nil {
            pickedWhileOpen = RulePick(row: row, candidate: candidate)
        } else {
            taps += 1
            Task { await check(state.adding(row: row, member: candidate.token)) }
        }
    }

    private func save() async {
        guard let body = state.beginSave() else { return }
        state.settle(await model.teamEditSave(roleId: state.roleId, body: body))
        await afterSave()
    }

    private func resend() async {
        guard let body = state.resendSave() else { return }
        state.settle(await model.teamEditSave(roleId: state.roleId, body: body))
        await afterSave()
    }

    private func afterSave() async {
        guard case .done(let unconfirmed) = state.saveResult else { return }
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

// MARK: The board (presentational, drawn by the snapshots too)

/// The service's rows, what would be saved and what it warns about. The rows are `state.shown`: the
/// landed board, or the edit on its way drawn over a clean one with its rows marked «Revisando…»
/// (A7). What would be saved and the warnings are always the landed answer's, dimmed while a check
/// is on its way, and «Guardar» waits for it (D8).
struct TeamEditBoardView: View {
    let state: TeamEditState
    let enabled: Bool
    let add: (TeamCheckAnswer.Seat) -> Void
    let remove: (TeamCheckAnswer.Seat, TeamCheckAnswer.Member) -> Void
    let swap: (TeamSeatRef, TeamSeatRef) -> Void

    var body: some View {
        if let shown = state.shown {
            let board = shown.service
            VStack(alignment: .leading, spacing: 14) {
                Text(board.label.capitalizedFirst)
                    .font(.bsDisplay(24))
                    .foregroundStyle(BS.ink)
                if !board.editable {
                    line(TeamEditCopy.readOnly, tone: BS.warning)
                }
                if let notice = state.notice {
                    line(notice, tone: BS.warning)
                }
                ForEach(board.seats) { seat in
                    TeamSeatRow(
                        seat: seat,
                        others: board.seats,
                        revising: shown.revising.contains(seat.row),
                        enabled: enabled,
                        add: { add(seat) },
                        remove: { remove(seat, $0) },
                        swap: swap
                    )
                    // A check with no preview to draw (the opening one, an edit it cannot draw):
                    // the rows say so, as before A7.
                    .opacity(state.checking && shown.revising.isEmpty ? 0.6 : 1)
                }
                if board.editable {
                    Text(TeamEditCopy.noNewRow)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                changesAndWarnings
                    .opacity(state.checking ? 0.45 : 1)
            }
            .animation(.snappy(duration: 0.28), value: shown)
        }
    }

    /// What the landed answer would save, and what it warns about (D7, D10).
    @ViewBuilder
    private var changesAndWarnings: some View {
        let answer = state.landed?.answer
        let changeLines = answer?.changes?.first?.lines ?? []
        let warnings = (answer?.warnings ?? []).map(\.sentence) + (answer?.monthCheck?.rules ?? [])
        if !changeLines.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SheetTitle(text: "Cambios por guardar")
                ForEach(Array(changeLines.enumerated()), id: \.offset) { _, text in
                    Text(text).font(.bsBody(15)).foregroundStyle(BS.ink)
                }
            }
            .padding(.top, 6)
        }
        if answer?.needsCard == true {
            line(TeamEditCopy.needsCard, tone: BS.warning)
        }
        if answer?.monthCheck?.checked == false {
            line(TeamEditCopy.unchecked, tone: BS.inkDim)
        }
        if !warnings.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SheetTitle(text: "Avisos")
                ForEach(Array(warnings.enumerated()), id: \.offset) { _, text in
                    Label(text, systemImage: "exclamationmark.triangle")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.warning)
                }
            }
            .padding(.top, 6)
        }
    }

    private func line(_ text: String, tone: Color) -> some View {
        Text(text)
            .font(.bsBody(14))
            .foregroundStyle(tone)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: One row of the board

private struct TeamSeatRow: View {
    let seat: TeamCheckAnswer.Seat
    let others: [TeamCheckAnswer.Seat]
    /// The check on its way may still change this row (A7).
    var revising = false
    let enabled: Bool
    let add: () -> Void
    let remove: (TeamCheckAnswer.Member) -> Void
    let swap: (TeamSeatRef, TeamSeatRef) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(seat.label)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                if let target = seat.target {
                    Text("\(seat.members.count) de \(target)")
                        .font(.bsBody(13))
                        .foregroundStyle(seat.members.count < target ? BS.warning : BS.inkDim)
                        .contentTransition(.numericText())
                }
                if revising {
                    Text("Revisando…")
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                        .transition(.opacity)
                }
                Spacer()
                Button(action: add) {
                    Label("Añadir", systemImage: "plus")
                        .font(.bsBody(14, .semibold))
                }
                .disabled(!enabled)
                .accessibilityLabel("Añadir a \(seat.label)")
            }
            if seat.members.isEmpty {
                Text("Nadie")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
            }
            ForEach(seat.members, id: \.token) { member in
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(member.name)
                            .font(.bsBody(15))
                            .foregroundStyle(BS.ink)
                        if member.unavailable {
                            Text("No disponible ese día")
                                .font(.bsBody(12))
                                .foregroundStyle(BS.warning)
                        }
                    }
                    Spacer()
                    Menu {
                        let partners = swapPartners(for: member)
                        if !partners.isEmpty {
                            Menu("Intercambiar con…") {
                                ForEach(partners, id: \.ref) { partner in
                                    Button("\(partner.name) · \(partner.label)") {
                                        swap(TeamSeatRef(row: seat.row, member: member.token), partner.ref)
                                    }
                                }
                            }
                        }
                        Button("Quitar de \(seat.label)", role: .destructive) { remove(member) }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                            .font(.system(size: 18))
                            .foregroundStyle(BS.inkDim)
                            .frame(width: 44, height: 36)
                    }
                    .disabled(!enabled)
                    .accessibilityLabel("Opciones para \(member.name)")
                }
                .transition(.asymmetric(insertion: .move(edge: .leading).combined(with: .opacity), removal: .opacity))
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
    }

    private struct Partner {
        let ref: TeamSeatRef
        let name: String
        let label: String
    }

    /// Everyone seated in ANOTHER row of this service (an exchange swaps two filled seats).
    private func swapPartners(for member: TeamCheckAnswer.Member) -> [Partner] {
        others.filter { $0.row != seat.row }.flatMap { other in
            other.members.filter { $0.token != member.token }.map {
                Partner(ref: TeamSeatRef(row: other.row, member: $0.token), name: $0.name, label: other.label)
            }
        }
    }
}

// MARK: The candidates of one row

struct TeamCandidateSheet: View {
    @Environment(\.dismiss) private var dismiss
    let seat: TeamEditSheet.SeatSheet
    let pick: (TeamCheckAnswer.Candidate) -> Void

    var body: some View {
        NavigationStack {
            Group {
                if let candidates = seat.candidates {
                    let offered = candidates.filter { !seat.seated.contains($0.token) }
                    if offered.isEmpty {
                        Text("No hay nadie más para este lugar.")
                            .font(.bsBody(15))
                            .foregroundStyle(BS.inkMuted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        List(offered) { candidate in
                            Button { pick(candidate) } label: { CandidateLine(candidate: candidate) }
                                .disabled(candidate.blocked != nil)
                                .listRowBackground(BS.card)
                        }
                        .scrollContentBackground(.hidden)
                    }
                } else {
                    CandidateSkeleton()
                }
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(seat.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
    }
}

private struct CandidateLine: View {
    let candidate: TeamCheckAnswer.Candidate

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(candidate.name)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(candidate.blocked == nil && candidate.rule == nil ? BS.ink : BS.inkDim)
                let tags = self.tags
                if !tags.isEmpty {
                    Text(tags.joined(separator: " · "))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                if let reason = candidate.blocked ?? candidate.rule {
                    Text(reason)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 4)
            Text("\(candidate.load)")
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.inkDim)
                .accessibilityLabel("\(candidate.load) servicios este mes")
        }
        .contentShape(Rectangle())
    }

    private var tags: [String] {
        var out: [String] = []
        if !candidate.available { out.append("No disponible") }
        if candidate.alreadyAssigned { out.append("Ya asignado") }
        if candidate.undeclared { out.append("No dijo que toca esto") }
        return out
    }
}

// MARK: Waiting shapes

/// The board's shape while the first check is on its way: the page does not jump when it lands.
private struct TeamEditSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SkeletonBlock(width: 180, height: 24)
            ForEach(0..<3, id: \.self) { _ in
                VStack(alignment: .leading, spacing: 10) {
                    SkeletonBlock(width: 90, height: 14)
                    SkeletonBlock(width: 160, height: 14)
                    SkeletonBlock(width: 130, height: 14)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando el equipo")
    }
}

/// The candidate list's shape while its check is on its way.
private struct CandidateSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(0..<6, id: \.self) { i in
                HStack {
                    VStack(alignment: .leading, spacing: 6) {
                        SkeletonBlock(width: i.isMultiple(of: 2) ? 140 : 110, height: 15)
                        SkeletonBlock(width: 90, height: 11)
                    }
                    Spacer()
                    SkeletonBlock(width: 18, height: 15)
                }
            }
            Spacer()
        }
        .padding(20)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Buscando a quién poner")
    }
}
