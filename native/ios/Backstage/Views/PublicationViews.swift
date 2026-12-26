import SwiftUI

// «Publicar / despublicar» on the iPhone (ADR-0091 A-W3): an admin publishes a draft from
// «Servicios sin publicar», or hides a published service from its page, through the web's writers.
// The rules live in `PublicationRules` and `PublicationState` (API/Publication.swift); this file
// draws them and runs the calls. Every confirmation shows only what its own read returned (D6), a
// write is never resent by itself, and a lost answer is settled by one read (D5).

// MARK: The draft's page

/// A draft service, pushed from «Servicios sin publicar» (D1): its header and team from the
/// publication read, the card that publishes it, and its «Mensajes del servicio».
struct DraftServiceDetail: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The list's row: its id, and the title while the first read is on its way. Nothing the
    /// confirmation shows comes from it (it has no revision, and its age is unbounded).
    let row: DraftService

    @State private var state = PublicationState()
    @State private var problem: AppModel.PublicationLoad?
    @State private var leaving = false
    @State private var refreshes = 0
    /// A read answered 404 after the page had a read: the service is gone.
    @State private var gone = false
    /// The last confirmation shown, so the sheet keeps its content while it animates out.
    @State private var lastConfirmation: PublicationState.Confirmation?
    /// What was published, in the sheet that asked: it stays there until «Listo», and the page leaves with it.
    @State private var end: PublishedEnd?
    @State private var endShown = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if gone {
                    quiet(PublicationRules.missingCopy)
                } else if let read = state.shown {
                    DraftServiceContent(
                        read: read, phase: state.phase, notice: state.notice,
                        open: { write in _ = state.openConfirmation(write) },
                        recheck: { Task { await check(again: true) } }
                    )
                    // A landed write leaves the page: nothing on it can start another.
                    .disabled(leaving)
                } else {
                    switch problem {
                    case .none:
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                    case .missing:
                        quiet(PublicationRules.missingCopy)
                    case .forbidden:
                        quiet(PublicationRules.forbiddenCopy)
                    case .failed(let message):
                        VStack(spacing: 12) {
                            quiet(message.isEmpty ? PublicationRules.readFailedCopy : message)
                            Button("Intentar de nuevo") { Task { await read() } }
                                .buttonStyle(BrandButtonStyle())
                                .padding(.horizontal, 40)
                        }
                    case .loaded:
                        EmptyView()
                    }
                }
                // A-W4 D9: a draft's team, today or later; a save reads the draft's page again.
                if !gone, TeamEditState.offered(date: row.date, today: ApprovedHistory.currentDay()) {
                    TeamEditEntry(roleId: row.id, date: row.date) { _ = await read() }
                        .disabled(state.busy || leaving)
                    // A-W5 D9: a draft's setlist, the same days; a save reads the draft's page again.
                    SetlistEditEntry(roleId: row.id) { _ = await read() }
                        .disabled(state.busy || leaving)
                    // N-SV1 D1: a draft's band, the same days; a copy reads the draft's page again.
                    BandCopyEntry(roleId: row.id) { _ = await read() }
                        .disabled(state.busy || leaving)
                }
                // From the row's id, so a failed publication read never hides a draft's messages.
                if !gone { ServiceMessagesEntry(roleId: row.id) }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(row.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        // One write at a time, and the page stays while it is on its way (D5).
        .navigationBarBackButtonHidden(state.busy)
        .refreshable {
            guard !state.busy, !gone else { return }
            if case .unknown = state.phase {
                await check(again: true)
            } else if await read() {
                refreshes += 1
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
        .task { await read() }
        .sheet(isPresented: confirmationShown, onDismiss: { if leaving { dismiss() } }) {
            if let end {
                PublishedEndView(end: end) { endShown = false }
            } else if let open = state.confirming ?? lastConfirmation {
                PublicationConfirmView(
                    confirmation: open, phase: state.phase, notice: state.notice,
                    confirm: { Task { await run() } },
                    cancel: { state.cancelConfirmation() },
                    recheck: { Task { await check(again: true) } }
                )
                .interactiveDismissDisabled(state.busy)
            }
        }
        .onChange(of: state.confirming) { _, open in remember(open) }
    }

    private var confirmationShown: Binding<Bool> {
        Binding(
            get: { state.confirming != nil || endShown },
            set: { shows in
                guard !shows else { return }
                if endShown { endShown = false } else { state.cancelConfirmation() }
            }
        )
    }

    private func remember(_ confirmation: PublicationState.Confirmation?) {
        if let confirmation { lastConfirmation = confirmation }
    }

    /// A read of the door; it lands only if nothing newer did (the ticket rule). True when it landed.
    @discardableResult
    private func read() async -> Bool {
        let ticket = state.startRead()
        let answer = await model.loadPublication(roleId: row.id)
        switch answer {
        case .loaded(let publication):
            return state.adopt(publication, ticket: ticket)
        case .missing:
            if state.shown == nil { problem = answer } else { await serviceGone() }
        case .forbidden, .failed:
            if state.shown == nil { problem = answer }
            else if case .failed(let message) = answer, !message.isEmpty { model.banner = message }
            else if case .forbidden = answer { state.notice = PublicationRules.forbiddenCopy }
        }
        return false
    }

    private func serviceGone() async {
        gone = true
        await model.publicationChanged()
    }

    private func run() async {
        let asked = state.confirming?.write
        let confirmed = state.confirming?.read
        guard let request = state.beginWrite() else { return }
        let outcome: PublicationWriteOutcome
        switch request {
        case .publish(let body): outcome = await model.publish(roleId: row.id, body: body)
        case .unpublish(let body): outcome = await model.unpublish(roleId: row.id, body: body)
        }
        let sheetOpen = state.confirming != nil
        switch state.answered(outcome) {
        case .landed(let write): await leave(after: write, sheetOpen: sheetOpen, published: confirmed, answered: true)
        case .check: await check(again: false)
        // A refusal: the fresh verdict, under the refusal's line. If that read shows the state
        // asked for (the first try landed late, or another admin did it), it is a landing.
        case .stays:
            if await read(), let write = asked, let now = state.shown, PublicationRules.landed(write, in: now) {
                state.notice = nil
                await leave(after: write, sheetOpen: false, published: nil, answered: false)
            }
        }
    }

    /// The one read that decides a lost answer (D5); `again` is «Comprobar de nuevo». A check that
    /// shows the old state IS the fresh read: the card offers the action again from it.
    private func check(again: Bool) async {
        if again, !state.recheck() { return }
        let answer = await model.loadPublication(roleId: row.id)
        if case .missing = answer {
            state.abandonCheck()
            await serviceGone()
            return
        }
        var read: Publication?
        if case .loaded(let publication) = answer { read = publication }
        let sheetOpen = state.confirming != nil
        if case .landed(let write) = state.settleCheck(read) {
            await leave(after: write, sheetOpen: sheetOpen, published: read, answered: false)
        }
    }

    /// A landed write: the open sheet says what was published until «Listo», and `onDismiss` pops the page; with no
    /// sheet (a check from the page after «Cerrar»), the page leaves now and the toast says it.
    private func leave(after write: PublicationWrite, sheetOpen: Bool, published: Publication?, answered: Bool) async {
        leaving = true
        if sheetOpen, let published {
            end = .service(published, answered: answered, today: ApprovedHistory.currentDay())
            endShown = true
        } else {
            dismiss()
        }
        await model.publicationLanded(write, toasts: !endShown)
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
    }
}

/// The draft page's content, apart from the model so a snapshot can draw it.
struct DraftServiceContent: View {
    let read: Publication
    let phase: PublicationState.Phase
    let notice: String?
    let open: (PublicationWrite) -> Void
    let recheck: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            PublicationHeader(read: read)
            PublicationCard(read: read, phase: phase, notice: notice, open: open, recheck: recheck)
            PublicationTeam(team: read.team, setlist: read.setlist)
        }
    }
}

/// The service as the read names it: the date leaf, the title, the time and who leads.
struct PublicationHeader: View {
    let read: Publication

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            if !read.service.date.isEmpty {
                DateLeaf(date: read.service.date, tone: ServiceTone(read.service.kind))
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(read.service.title.uppercased())
                    .font(.bsDisplay(22))
                    .tracking(0.44)
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                if !read.service.date.isEmpty {
                    Text([ServiceDay.longLabel(read.service.date), read.service.time].compactMap { $0 }.joined(separator: " · "))
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
                Text(read.service.leads.isEmpty ? "Sin líder" : "Líder: \(joinNames(read.service.leads))")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .cardSurface(tone: ServiceTone(read.service.kind))
        .accessibilityElement(children: .combine)
    }
}

/// The card that says what can happen now: publish, publish anyway, why not, or already done.
struct PublicationCard: View {
    let read: Publication
    let phase: PublicationState.Phase
    let notice: String?
    let open: (PublicationWrite) -> Void
    let recheck: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PUBLICACIÓN")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            switch phase {
            case .writing, .checking:
                HStack(spacing: 10) {
                    ProgressView()
                    Text(busyLabel).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                }
            case .unknown:
                line(PublicationRules.unknownCopy, symbol: "questionmark.circle", tint: BS.warning)
                Button("Comprobar de nuevo", action: recheck).buttonStyle(BrandButtonStyle())
            case .idle:
                if let notice { line(notice, symbol: "info.circle", tint: BS.warning) }
                actions
            }
        }
        .padding(16)
        .cardSurface()
    }

    private var busyLabel: String {
        switch phase {
        case .checking: return "Comprobando…"
        case .writing(.unpublish): return "Despublicando…"
        default: return "Publicando…"
        }
    }

    @ViewBuilder
    private var actions: some View {
        switch PublicationRules.action(for: read) {
        case .publish:
            line("Listo para publicarse.", symbol: "checkmark.circle", tint: BS.positive)
            Button("Publicar") { open(.publish) }.buttonStyle(BrandButtonStyle())
        case .override(let pending):
            list("Pendientes:", pending, tint: BS.warning)
            Button("Publicar de todos modos") { open(.override) }.buttonStyle(BrandButtonStyle())
        case .blocked(let reasons):
            list("No se puede publicar:", reasons, tint: BS.warning)
            Text(PublicationRules.fixOnWebLine).font(.bsBody(14)).foregroundStyle(BS.inkDim)
        case .alreadyPublished:
            line("Ya está publicado.", symbol: "checkmark.circle", tint: BS.positive)
        }
    }

    private func line(_ text: String, symbol: String, tint: Color) -> some View {
        Label(text, systemImage: symbol)
            .font(.bsBody(15))
            .foregroundStyle(tint)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func list(_ title: String, _ items: [String], tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(tint).frame(width: 6, height: 6)
                    Text(item).font(.bsBody(15)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

/// The team by seat, names only, and the setlist's state in one line.
struct PublicationTeam: View {
    let team: [Publication.Seat]
    let setlist: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("EQUIPO")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            if team.isEmpty {
                Text("Nadie asignado todavía.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } else {
                ForEach(Array(team.enumerated()), id: \.offset) { _, seat in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(seat.seat)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.inkDim)
                            .frame(width: 92, alignment: .leading)
                        Text(joinNames(seat.names))
                            .font(.bsBody(15))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Label(setlistLabel, systemImage: "music.note.list")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .padding(.top, 4)
        }
        .padding(16)
        .cardSurface()
    }

    private var setlistLabel: String {
        switch setlist {
        case "none": return "Sin setlist todavía"
        case "incomplete": return "Setlist incompleto"
        case "ready": return "Setlist listo"
        default: return "El setlist necesita revisión en la web"
        }
    }
}

// MARK: The confirmation

/// What the admin agrees to: everything it names comes from the read it was opened from (D6).
/// It cannot be swiped away while the write is on its way or being checked (D5).
struct PublicationConfirmView: View {
    let confirmation: PublicationState.Confirmation
    let phase: PublicationState.Phase
    let notice: String?
    let confirm: () -> Void
    let cancel: () -> Void
    let recheck: () -> Void

    var body: some View {
        ScrollView {
            PublicationConfirmContent(
                confirmation: confirmation, phase: phase, notice: notice,
                confirm: confirm, cancel: cancel, recheck: recheck
            )
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDragIndicator(.visible)
    }
}

/// The confirmation's content, apart from its scroll view so a snapshot can draw it.
struct PublicationConfirmContent: View {
    let confirmation: PublicationState.Confirmation
    let phase: PublicationState.Phase
    let notice: String?
    let confirm: () -> Void
    let cancel: () -> Void
    let recheck: () -> Void

    private var read: Publication { confirmation.read }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(question)
                .font(.bsDisplay(26))
                .foregroundStyle(BS.ink)
                .padding(.top, 24)
            PublicationHeader(read: read)
            if confirmation.write == .unpublish {
                Text(PublicationRules.unpublishLine).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } else {
                if !read.team.isEmpty { PublicationTeam(team: read.team, setlist: read.setlist) }
                if confirmation.write == .override {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Pendientes:").font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                        ForEach(Array(read.workflow.enumerated()), id: \.offset) { _, item in
                            Label(item.label, systemImage: "exclamationmark.circle")
                                .font(.bsBody(15))
                                .foregroundStyle(BS.warning)
                        }
                    }
                }
                Text(PublicationRules.notifyLine(assignees: read.assignees)).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                Text(PublicationRules.setlistLine).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
            buttons.padding(.top, 8)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 24)
    }

    private var question: String {
        switch confirmation.write {
        case .publish: return "¿Publicar este servicio?"
        case .override: return "¿Publicar de todos modos?"
        case .unpublish: return "¿Despublicar este servicio?"
        }
    }

    private var actionLabel: String {
        switch confirmation.write {
        case .publish: return "Publicar"
        case .override: return "Publicar de todos modos"
        case .unpublish: return "Despublicar"
        }
    }

    private var workingLabel: String {
        if case .checking = phase { return "Comprobando…" }
        return confirmation.write == .unpublish ? "Despublicando…" : "Publicando…"
    }

    @ViewBuilder
    private var buttons: some View {
        switch phase {
        case .idle, .writing, .checking:
            // The press goes on inside the button; «Cancelar» keeps its place so nothing moves under the finger.
            let waits = phase != .idle
            Button(action: confirm) {
                SaveButtonLabel(title: actionLabel, working: workingLabel, stage: waits ? .working : .idle)
            }
            .buttonStyle(PublicationActionStyle(destructive: confirmation.write == .unpublish))
            .allowsHitTesting(!waits)
            Button("Cancelar", action: cancel)
                .font(.bsBody(16, .semibold))
                .foregroundStyle(BS.accent)
                .frame(maxWidth: .infinity, minHeight: 44)
                .opacity(waits ? 0 : 1)
                .disabled(waits)
                .accessibilityHidden(waits)
        case .unknown:
            Label(notice ?? PublicationRules.unknownCopy, systemImage: "questionmark.circle")
                .font(.bsBody(15))
                .foregroundStyle(BS.warning)
            Button("Comprobar de nuevo", action: recheck).buttonStyle(BrandButtonStyle())
            Button("Cerrar", action: cancel)
                .font(.bsBody(16, .semibold))
                .foregroundStyle(BS.accent)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
    }
}

/// The confirmation's button: the house button, or the warning fill for «Despublicar».
struct PublicationActionStyle: ButtonStyle {
    let destructive: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.base)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .frame(maxWidth: .infinity)
            .background(Capsule().fill(destructive ? BS.warning : BS.accent))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

// MARK: «Despublicar» on a published service's page

/// For an admin, under a published service (D6): the tap reads the door first («Revisando…»),
/// then confirms from that read. There is no read on open: each one loads the whole catalogue.
struct UnpublishRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let roleId: String

    @State private var state = PublicationState()
    @State private var reading = false
    @State private var line: String?
    @State private var leaving = false
    @State private var lastConfirmation: PublicationState.Confirmation?

    var body: some View {
        Button { Task { await tap() } } label: {
            HStack(spacing: 12) {
                Image(systemName: "eye.slash")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.warning)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.warning.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Despublicar")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(subtitle)
                        .font(.bsBody(13))
                        .foregroundStyle(line == nil && state.notice == nil ? BS.inkDim : BS.warning)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 4)
                if reading || state.busy {
                    ProgressView()
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(reading || state.busy)
        .sheet(isPresented: confirmationShown, onDismiss: { if leaving { dismiss() } }) {
            if let open = state.confirming ?? lastConfirmation {
                PublicationConfirmView(
                    confirmation: open, phase: state.phase, notice: state.notice,
                    confirm: { Task { await run() } },
                    cancel: { state.cancelConfirmation() },
                    recheck: { Task { await check(again: true) } }
                )
                .interactiveDismissDisabled(state.busy)
            }
        }
        .onChange(of: state.confirming) { _, open in remember(open) }
    }

    private var subtitle: String {
        if reading { return "Revisando…" }
        if case .unknown = state.phase { return PublicationRules.unknownCopy + " Toca para comprobar." }
        return state.notice ?? line ?? "Ocultarlo del equipo"
    }

    private var confirmationShown: Binding<Bool> {
        Binding(get: { state.confirming != nil }, set: { if !$0 { state.cancelConfirmation() } })
    }

    private func remember(_ confirmation: PublicationState.Confirmation?) {
        if let confirmation { lastConfirmation = confirmation }
    }

    private func tap() async {
        if case .unknown = state.phase {
            await check(again: true)
            return
        }
        reading = true
        line = nil
        state.notice = nil
        let ticket = state.startRead()
        let answer = await model.loadPublication(roleId: roleId)
        reading = false
        switch answer {
        case .loaded(let read):
            guard state.adopt(read, ticket: ticket) else { return }
            if read.state == .draft {
                line = PublicationRules.alreadyDraftCopy
                await model.publicationChanged()
            } else if state.openConfirmation(.unpublish) {
                return
            } else {
                line = read.rev == nil ? PublicationRules.unsafeRevCopy : PublicationRules.cannotUnpublishCopy
            }
        case .missing:
            line = PublicationRules.missingCopy
            await model.publicationChanged()
        case .forbidden:
            line = PublicationRules.forbiddenCopy
        case .failed:
            line = PublicationRules.readFailedCopy
        }
    }

    private func run() async {
        guard let request = state.beginWrite(), case .unpublish(let body) = request else { return }
        let outcome = await model.unpublish(roleId: roleId, body: body)
        let sheetOpen = state.confirming != nil
        switch state.answered(outcome) {
        case .landed(let write): await leave(after: write, sheetOpen: sheetOpen)
        case .check: await check(again: false)
        // A refusal: its line shows on the row, and one read says whether the service is already
        // a draft (another admin, or a late first try): then it is a landing. Otherwise the next
        // tap reads again before any confirmation.
        case .stays:
            let ticket = state.startRead()
            if case .loaded(let now) = await model.loadPublication(roleId: roleId),
               state.adopt(now, ticket: ticket), PublicationRules.landed(.unpublish, in: now) {
                state.notice = nil
                await leave(after: .unpublish, sheetOpen: false)
            }
        }
    }

    private func check(again: Bool) async {
        if again, !state.recheck() { return }
        let answer = await model.loadPublication(roleId: roleId)
        if case .missing = answer {
            state.abandonCheck()
            await model.publicationChanged()
            return
        }
        var read: Publication?
        if case .loaded(let publication) = answer { read = publication }
        let sheetOpen = state.confirming != nil
        if case .landed(let write) = state.settleCheck(read) { await leave(after: write, sheetOpen: sheetOpen) }
    }

    private func leave(after write: PublicationWrite, sheetOpen: Bool) async {
        leaving = true
        if !sheetOpen { dismiss() }
        await model.publicationLanded(write)
    }
}

// MARK: The toast

/// A line over the tabs for a moment (D7): its icon and edge follow what it means (`AppToast.Tone`).
struct ToastView: View {
    let toast: AppToast

    private var tint: Color {
        switch toast.tone {
        case .good: BS.positive
        case .info: BS.accent
        case .bad: BS.warning
        }
    }

    var body: some View {
        Label {
            Text(toast.text).foregroundStyle(BS.ink)
        } icon: {
            Image(systemName: toast.symbol).foregroundStyle(tint)
        }
        .font(.bsBody(15, .semibold))
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(tint.opacity(0.4), lineWidth: 1))
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isStaticText)
    }
}
