import Observation
import SwiftUI

// «Setlist propuesto» inside Inicio's card (Frank, 2026-12-30: «debería de aparecerme en la tarjeta también algún
// indicador o el set sombreado con un botón de aprobar»). The proposal that waits on an admin shows where the setlist
// goes, and is approved from there through the same confirmation as the review's (`DecisionSheetView`).

// MARK: One review, wherever it is decided

/// A proposal under review and its decision from start to end: which revision is sent, what each answer does and what
/// is said after. The review's page and Inicio's block both hold one, so the rules are written once.
@MainActor
@Observable
final class ProposalReview {
    struct DecisionSheet: Identifiable {
        let action: ProposalAction
        /// The revision on screen when it opened: the decision is sent only on that one.
        let openedRev: String
        var id: String { action.rawValue }
    }

    var state: ProposalReviewState?
    /// What the last decision left to say.
    var note: String?
    /// How that line reads where it is shown as a toast.
    private(set) var noteTone: AppToast.Tone = .info
    /// Counts the decisions that landed, for the haptic.
    private(set) var decisions = 0
    /// Reloads in flight (a counter: back-to-back messages each start one, and the decisions must wait for the last).
    private(set) var reloads = 0
    var reloading: Bool { reloads > 0 }
    /// A note typed into a sheet that closed without sending (the proposal moved): offered again.
    private(set) var keptNotes: [ProposalAction: String] = [:]

    func published(_ proposal: AdminProposal?, model: AppModel) -> Bool? {
        guard let proposal else { return nil }
        return model.isPublished(serviceId: proposal.serviceId, date: proposal.service.date)
    }

    /// A list read, then that read applied here if it landed.
    func reload(model: AppModel) async {
        reloads += 1
        await model.loadAdminProposals()
        reloads -= 1
        land(model: model)
    }

    /// Applies the model's list when it comes from a read newer than the last one applied here
    /// (`ProposalReviewState.land`). A read refused while a decision or a message is in flight is
    /// applied when the flight ends, which calls this again.
    @discardableResult
    func land(model: AppModel) -> Bool {
        guard case .loaded(let rows) = model.adminProposals else { return false }
        return state?.land(rows, read: model.adminProposalsLanded) == true
    }

    func passOverReadsSoFar(model: AppModel) { state?.passOver(read: model.adminProposalsLanded) }

    /// What the sheet does next: close, or stay open saying why.
    func decide(_ open: DecisionSheet, notes: String, model: AppModel) async -> DecisionSheetView.Next {
        guard var current = state else { return .close }
        let proposalId = current.proposal.id
        switch current.beginDecision(open.action, openedRev: open.openedRev) {
        case .busy:
            return .stay(nil)
        case .moved:
            keptNotes[open.action] = notes
            say(HomeProposalBlock.moved, .info)
            return .close
        case .send(let rev):
            keptNotes[open.action] = nil
            state = current
            let body = ProposalDecisionBody(action: open.action, rev: rev, adminNotes: notes)
            let outcome = await model.decideProposal(proposalId: proposalId, body: body)
            state?.finishDecision(outcome)
            switch outcome {
            case .done(let answer):
                decisions += 1
                passOverReadsSoFar(model: model)
                // Inicio's setlist just changed; and the line below needs to know whether anyone sees the service.
                if open.action == .approve { await model.loadServices() }
                say(
                    ProposalDecisionOutcome.doneText(answer, action: open.action, published: published(state?.proposal, model: model)),
                    answer.idempotent ? .info : .good
                )
                await reload(model: model)
                return .close
            case .conflict, .blocked:
                // Locked: only a read started after this answer (`Recargar`) clears it.
                keptNotes[open.action] = notes
                note = nil
                passOverReadsSoFar(model: model)
                return .close
            case .forbidden:
                say("Ya no puedes revisar propuestas.", .bad)
                land(model: model)
                return .close
            case .refused:
                say("Esta propuesta ya no existe.", .bad)
                await reload(model: model)
                return .close
            case .invalid:
                keptNotes[open.action] = notes
                land(model: model)
                return .stay("No se pudo procesar. Revisa la nota.")
            case .failed:
                // A repeated identical decision is a no-write replay on the server: retrying is safe.
                keptNotes[open.action] = notes
                land(model: model)
                return .stay("No se pudo confirmar. Recarga para ver si quedó, o intenta de nuevo.")
            case .notSent:
                return .stay(nil)
            }
        }
    }

    private func say(_ text: String, _ tone: AppToast.Tone) {
        note = text
        noteTone = tone
    }
}

// MARK: Inicio's setlist, with the proposal that waits on it

/// The card's Setlist section for whoever reviews proposals: the setlist as everyone sees it, and the proposal that
/// waits on this very service, in its place or under it (`HomeProposalBlock`). Keyed on the service by its card, so
/// the other day of the weekend starts from nothing: no note, no sheet, no lock of this one's.
struct HomeSetlist: View {
    @Environment(AppModel.self) private var model
    let service: AppService
    let rehearse: AppService?
    /// «Ver propuesta»: the whole review, where «Pedir cambios» and the conversation are.
    let openProposal: (String) -> Void
    @State private var review = ProposalReview()
    @State private var sheet: ProposalReview.DecisionSheet?

    private var block: HomeProposalBlock? {
        guard case .loaded(let list) = model.adminProposals else { return nil }
        return HomeProposalBlock.make(
            serviceId: service.id, hasSetlist: !service.songs.isEmpty,
            reviews: ServiceAdminActions.shown(model), proposals: list
        )
    }

    /// The review held here, when it is this block's.
    private func held(for block: HomeProposalBlock) -> ProposalReviewState? {
        guard let state = review.state, state.proposal.id == block.proposal.id else { return nil }
        return state
    }

    private func lock(of state: ProposalReviewState?) -> ProposedSetlistBlock.Lock? {
        guard let state, state.locked else { return nil }
        return state.lockReason == .blocked ? ProposedSetlistBlock.Lock.blocked : ProposedSetlistBlock.Lock.conflict
    }

    var body: some View {
        let _ = Fluidez.hit("HomeSetlist")
        let block = block
        VStack(alignment: .leading, spacing: 16) {
            if block?.place != .insteadOfEmpty {
                SetlistSection(songs: service.songs, rehearse: rehearse)
            }
            if let block {
                let state = held(for: block)
                ProposedSetlistBlock(
                    block: block,
                    note: review.note,
                    lock: lock(of: state),
                    busy: review.reloading || state?.deciding == true,
                    reloading: review.reloading,
                    approve: { open(block.proposal) },
                    see: { openProposal(block.proposal.id) },
                    reload: { Task { await review.reload(model: model) } }
                )
            }
        }
        .haptic(.done, trigger: review.decisions)
        // Every list read lands on the review held here, as on the review's page.
        .onChange(of: model.adminProposals) { _, _ in review.land(model: model) }
        .sheet(item: $sheet) { open in
            DecisionSheetView(
                action: open.action,
                proposal: review.state?.proposal,
                published: review.published(review.state?.proposal, model: model),
                confirm: { text in await confirm(open, notes: text) }
            )
            .presentationDetents([.large])
        }
    }

    /// «Aprobar» never approves: it opens the confirmation on what the block shows.
    private func open(_ shown: AdminProposal) {
        review.state = ProposalReviewState.opening(shown, held: review.state, read: model.adminProposalsLanded)
        review.note = nil
        sheet = ProposalReview.DecisionSheet(action: .approve, openedRev: shown.rev)
    }

    private func confirm(_ open: ProposalReview.DecisionSheet, notes: String) async -> DecisionSheetView.Next {
        // Gone from the list under the open sheet (deleted, or decided into the past): nothing to send.
        if review.state?.gone == true {
            model.toast = .info(HomeProposalBlock.gone)
            return .close
        }
        let next = await review.decide(open, notes: notes, model: model)
        // An answer that takes the block away (approved, gone, no longer an admin) has nowhere to be said in the card:
        // it is the app's toast, over the tab bar of the same Inicio. What leaves the block in place is said in it.
        if next == .close, block == nil, let line = review.note {
            model.toast = AppToast(text: line, tone: review.noteTone)
            review.note = nil
        }
        return next
    }
}

/// «Setlist propuesto»: who sent it, its songs in order with the key each would be sung in, what else an approval
/// takes along, and the two things to do. Drawn as «not the setlist yet»: the dashed edge «Setlist pendiente» had,
/// songs in the quieter ink with no covers and nothing to play, and «Por revisar» in words. Presentational, so the
/// snapshots draw it without a model.
struct ProposedSetlistBlock: View {
    enum Lock: Equatable {
        /// Something moved under the decision: a reload and another look.
        case conflict
        /// A problem a reload will not fix.
        case blocked
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    let block: HomeProposalBlock
    var note: String?
    var lock: Lock?
    /// A decision or a reload is in flight: «Aprobar» waits.
    var busy = false
    var reloading = false
    let approve: () -> Void
    let see: () -> Void
    var reload: () -> Void = {}

    var body: some View {
        let _ = Fluidez.hit("ProposedSetlistBlock")
        VStack(alignment: .leading, spacing: 10) {
            if block.titlesSection {
                Text("SETLIST")
                    .font(.bsLabel(12))
                    .tracking(12 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                    .accessibilityAddTraits(.isHeader)
            }
            VStack(alignment: .leading, spacing: 14) {
                head
                if block.proposal.songs.isEmpty {
                    Text(HomeProposalBlock.noSongs)
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                } else {
                    songs
                }
                if !block.carries.isEmpty || block.place == .underSetlist {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(block.carries, id: \.self) { line in
                            Text(line)
                        }
                        if block.place == .underSetlist {
                            Text(HomeProposalBlock.replaces)
                        }
                    }
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                }
                if let lock { locked(lock) }
                if let note {
                    Label(note, systemImage: "arrow.triangle.2.circlepath")
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.warning)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .noticeWash(BS.warning)
                }
                actions
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.ink.opacity(0.03)))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.22), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
            )
        }
    }

    // MARK: Head

    private var head: some View {
        VStack(alignment: .leading, spacing: 4) {
            // One line; at a big text the label goes under the name, which stays whole.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) {
                    name
                    Spacer(minLength: 0)
                    waiting
                }
                VStack(alignment: .leading, spacing: 6) {
                    name
                    waiting
                }
            }
            if !block.detail.isEmpty {
                Text(block.detail)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var name: some View {
        Text(HomeProposalBlock.title)
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.ink)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// «Por revisar», in words and in the neutral ink: the cyan is kept for what is pressed.
    private var waiting: some View {
        Label(HomeProposalBlock.waiting, systemImage: "hourglass")
            .font(.bsLabel(12))
            .foregroundStyle(BS.inkMuted)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(BS.ink.opacity(0.07)))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(0.16), lineWidth: 1))
    }

    // MARK: Songs

    private var songs: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(block.runs) { run in
                if run.medley {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Image(systemName: "link").font(.system(size: 10))
                            Text("MEDLEY · \(run.rows.count) CANCIONES SEGUIDAS")
                                .font(.bsLabel(10))
                                .tracking(1.8)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .foregroundStyle(BS.inkDim)
                        ForEach(run.rows) { row in
                            songRow(row)
                        }
                    }
                    // The run's songs held together by a quiet wash: no line down their side (the app has no rails) and no
                    // second edge inside the dashed one. The wash reaches out, so every number keeps its column.
                    .padding(.vertical, 8)
                    .padding(.horizontal, 8)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.ink.opacity(0.05)))
                    .padding(.horizontal, -8)
                } else if let row = run.rows.first {
                    songRow(row)
                }
            }
        }
    }

    private func songRow(_ row: HomeProposalBlock.Row) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(row.number)")
                .font(.bsLabel(13))
                .monospacedDigit()
                .foregroundStyle(BS.inkDim)
                .frame(minWidth: 18, alignment: .trailing)
            Text(row.title)
                .font(.bsBody(16))
                .foregroundStyle(BS.inkMuted)
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            Spacer(minLength: 6)
            Text(row.key)
                .font(.bsLabel(14))
                .foregroundStyle(BS.inkMuted)
                .lineLimit(1)
                .fixedSize()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.spoken)
    }

    // MARK: Locked

    private func locked(_ lock: Lock) -> some View {
        let blocked = lock == .blocked
        return VStack(alignment: .leading, spacing: 4) {
            Label(ProposalReviewState.lockedTitle(blocked: blocked), systemImage: blocked ? "exclamationmark.triangle" : "arrow.triangle.2.circlepath")
                .font(.bsBody(14, .semibold))
            Text(ProposalReviewState.lockedText(blocked: blocked))
                .font(.bsBody(14))
                .fixedSize(horizontal: false, vertical: true)
            Button(reloading ? "Recargando…" : "Recargar", action: reload)
                .buttonStyle(WordButtonStyle())
                .font(.bsBody(15, .semibold))
                .disabled(reloading)
                .staysBright(reloading)
        }
        .foregroundStyle(BS.warning)
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .noticeWash(BS.warning)
    }

    // MARK: Actions

    @ViewBuilder
    private var actions: some View {
        if !block.canApprove {
            seeButton
        } else if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 4) {
                approveButton
                seeButton.frame(maxWidth: .infinity)
            }
        } else {
            HStack(spacing: 6) {
                approveButton
                seeButton
            }
        }
    }

    /// The block's one filled button. It only opens the confirmation.
    private var approveButton: some View {
        Button(HomeProposalBlock.approve, action: approve)
            .buttonStyle(BrandButtonStyle())
            .disabled(busy || lock != nil)
            .accessibilityHint("Pide confirmar antes de aprobar")
    }

    private var seeButton: some View {
        Button(HomeProposalBlock.see, action: see)
            .buttonStyle(WordButtonStyle(tone: BS.accent))
            .font(.bsBody(16, .semibold))
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 10)
            .accessibilityHint("Abre la propuesta completa")
    }
}
