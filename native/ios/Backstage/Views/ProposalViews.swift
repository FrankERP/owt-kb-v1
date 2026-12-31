import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    /// A song row dragged inside the proposal editor (declared in project.yml).
    static let setlistRow = UTType(exportedAs: "com.owtBackstage.app.setlist-row")
}

// «Proponer setlist» (ADR-0091 W1): a Lead builds the service's shared setlist proposal, the same
// one the web editor (`/me/propose/{roleId}`) edits, with the same rules. Every answer of a save
// goes through `ProposalDraftState`, which never throws the lead's work away.

/// The way in, on a service the caller leads: «Proponer setlist», or «Editar propuesta» with the
/// proposal's status.
struct ProposeEntry: View {
    let service: AppService

    var body: some View {
        let _ = Fluidez.hit("ProposeEntry")
        if service.mayPropose {
            NavigationLink(value: Route.proposal(service)) {
                HStack(spacing: 12) {
                    Image(systemName: symbol)
                        .font(.system(size: 15))
                        .foregroundStyle(tone)
                        .frame(width: 32, height: 32)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(tone.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .font(.bsBody(16, .semibold))
                            .foregroundStyle(BS.ink)
                        if let status = service.proposal {
                            Text(status.label)
                                .font(.bsBody(13, status == .approved || status == .changesRequested ? .semibold : .regular))
                                .foregroundStyle(status == .approved || status == .changesRequested ? tone : BS.inkDim)
                        } else {
                            Text("Diriges este servicio")
                                .font(.bsBody(13))
                                .foregroundStyle(BS.inkDim)
                        }
                    }
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(tone.opacity(0.05)))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(tone.opacity(0.25), lineWidth: 1))
                .shinesOnce(service.proposal == .approved ? service.id : nil, cornerRadius: 16)
                .contentShape(Rectangle())
            }
            .buttonStyle(CardPressStyle())
        }
    }

    /// The chip's colours (`StatusChip`): amber asks for something, green is done, anything else is the way in.
    private var tone: Color {
        switch service.proposal {
        case .changesRequested: BS.warning
        case .approved: BS.positive
        default: BS.accent
        }
    }

    private var symbol: String {
        switch service.proposal {
        case .changesRequested: "arrow.uturn.backward"
        case .approved: "checkmark.seal.fill"
        default: "music.note.list"
        }
    }

    private var title: String {
        switch service.proposal {
        case nil: "Proponer setlist"
        case .approved: "Ver propuesta"
        case .changesRequested: "Ver qué cambiar"
        default: "Editar propuesta"
        }
    }
}

/// The editor page: loads the proposal, keeps the lead's draft, saves it. What it looks like is
/// `ProposalEditorContent`, which the snapshot test draws with made-up data.
struct ProposalEditorView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let service: AppService

    private struct Said: Equatable {
        let save: Int
        let target: ProposalStatus
    }

    private enum Phase: Equatable {
        case loading
        case ready
        case unavailable
        case failed(String)
    }

    @State private var phase: Phase = .loading
    @State private var editor: ProposalEditorResponse?
    @State private var draft: ProposalDraftState?
    @State private var picking = false
    @State private var confirmSend = false
    @State private var confirmReload = false
    @State private var confirmLeave = false
    @State private var reloading = false
    @State private var saves = 0
    /// The save its button is saying «Guardado» for, for a moment.
    @State private var said: Said?
    /// The proposal's thread as the last save answered it, until the next load or reload.
    @State private var savedMessages: [ThreadMessage]?
    /// «Ver tonos», by song. Kept apart from the draft: it is read, never saved.
    @State private var keyHistories: [String: SongKeyHistory] = [:]
    /// The row whose keys are open.
    @State private var keysOf: KeysTarget?

    private struct KeysTarget: Identifiable { let id: UUID }

    var body: some View {
        let _ = Fluidez.hit("ProposalEditorView")
        content
            .background(BS.base.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            // Unsaved work: no back swipe, so leaving goes through the arrow and its question.
            .navigationBarBackButtonHidden(draft?.isDirty == true)
            .safeAreaInset(edge: .top, spacing: 0) { header }
            .answersBack { leave() }
            .task {
                if phase == .loading { await load() }
                // The covers come from the Biblioteca the phone already keeps.
                await model.loadCatalogue()
            }
            // As each song enters the list; one that could not be read is asked for again with the next.
            .task(id: missingKeyHistories) { await loadKeyHistories() }
            .haptic(.done, trigger: saves)
            .sheet(isPresented: $picking) {
                SongPicker(chosen: Set(draft?.songs.map(\.songId) ?? [])) { song in add(song) }
            }
            .sheet(item: $keysOf) { target in keysSheet(target.id) }
            .confirmationDialog("¿Enviar la propuesta?", isPresented: $confirmSend, titleVisibility: .visible) {
                Button("Enviar a revisión") { Task { await save(as: .pending) } }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Los administradores la revisan antes de publicarla. Puedes seguir editándola mientras tanto.")
            }
            .confirmationDialog("¿Recargar la propuesta?", isPresented: $confirmReload, titleVisibility: .visible) {
                Button("Descartar mis cambios y recargar", role: .destructive) { Task { await reload() } }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Alguien más la cambió. Tus cambios sin guardar se pierden al recargar.")
            }
            .confirmationDialog("¿Salir sin guardar?", isPresented: $confirmLeave, titleVisibility: .visible) {
                Button("Salir sin guardar", role: .destructive) { dismiss() }
                Button("Seguir editando", role: .cancel) {}
            }
    }

    // MARK: Pieces

    /// Only the way back: the page's own head card says which service this is.
    private var header: some View {
        HStack {
            PageCornerButton.back { leave() }
            Spacer()
        }
        .padding(.horizontal, 12)
        .padding(.top, 2)
    }

    private func leave() {
        if draft?.isDirty == true { confirmLeave = true } else { dismiss() }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable:
            QuietState("Ya no puedes proponer para este servicio.", .closed)
                .frame(maxHeight: .infinity)
        case .failed(let text):
            QuietState(text, .failed) { Task { phase = .loading; await load() } }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready:
            if let editor, let bound = Binding($draft) {
                ScrollView {
                    ProposalEditorContent(
                        service: service,
                        editor: editor,
                        draft: bound,
                        covers: covers,
                        messages: conversation(editor),
                        showsPastorField: showsPastorField(bound.wrappedValue, editor),
                        reloading: reloading,
                        threadOpen: ProposalThreadRule.isOpen(serviceDate: editor.role.date),
                        keyHistories: keyHistories,
                        openKeys: { keysOf = KeysTarget(id: $0) },
                        addSongs: { picking = true },
                        reload: {
                            if draft?.reloadDiscardsWork == true { confirmReload = true } else { Task { await reload() } }
                        },
                        postMessage: { text in await postMessage(text) },
                        verifyThread: { await verifyThread() }
                    )
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                    .padding(.bottom, 24)
                }
                .scrollDismissesKeyboard(.interactively)
                .safeAreaInset(edge: .bottom, spacing: 0) { actionBar }
                // «Te pidieron cambios»: the comment is at the top already, so nothing scrolls and it is marked once.
                .landsOnArrival([.review], serviceId: service.id) { _ in }
            }
        }
    }

    /// Drawn from the live row: the key a tap puts is marked in the sheet that stays open.
    @ViewBuilder
    private func keysSheet(_ id: UUID) -> some View {
        if let song = draft?.songs.first(where: { $0.id == id }), let history = keyHistories[song.songId] {
            SongKeysSheet(song: song, cover: covers[song.songId], history: history, pick: { setKey($0, for: id) })
        }
    }

    private func setKey(_ key: String, for id: UUID) {
        guard let index = draft?.songs.firstIndex(where: { $0.id == id }) else { return }
        draft?.setPlayKey(key, at: index)
    }

    /// Song id → its album cover, from the Biblioteca (empty until it loads: the rows show notes).
    private var covers: [String: String] {
        guard case .loaded(let songs) = model.catalogue else { return [:] }
        var map: [String: String] = [:]
        for song in songs { if let cover = song.cover { map[song.id] = cover } }
        return map
    }

    private var actionBar: some View {
        let state = draft
        let enabled = state?.canSave == true
        let draftStage = stage(of: .draft)
        let sendStage = stage(of: .pending)
        return Group {
            if state?.isApproved == false {
                VStack(spacing: 8) {
                    if state?.isDirty == true {
                        HStack(spacing: 6) {
                            Circle().fill(BS.warning).frame(width: 6, height: 6)
                            Text("Cambios sin guardar")
                        }
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                        .transition(.opacity)
                    }
                    HStack(spacing: 12) {
                        Button {
                            Task { await save(as: .draft) }
                        } label: {
                            SaveButtonLabel(title: "Guardar borrador", tint: BS.accent, stage: draftStage)
                                .padding(.horizontal, 8)
                                .font(.bsBody(16, .semibold))
                                .frame(maxWidth: .infinity, minHeight: 50)
                                .foregroundStyle(BS.accent)
                                .background(Capsule().fill(BS.accent.opacity(0.08)))
                                .overlay(Capsule().strokeBorder(BS.accent.opacity(0.5), lineWidth: 1))
                        }
                        .buttonStyle(CardPressStyle())
                        .disabled(!enabled)
                        .allowsHitTesting(draftStage == .idle)
                        .staysBright(draftStage != .idle)
                        Button {
                            confirmSend = true
                        } label: {
                            SaveButtonLabel(
                                title: "Enviar", systemImage: "paperplane.fill",
                                working: "Enviando…", done: "Enviada", stage: sendStage
                            )
                        }
                        .buttonStyle(BrandButtonStyle())
                        .disabled(!enabled || (state?.songs.isEmpty ?? true))
                        .allowsHitTesting(sendStage == .idle)
                        .staysBright(sendStage != .idle)
                    }
                }
                .animation(Motion.move, value: state?.isDirty)
                .padding(.horizontal, 20)
                .padding(.top, 10)
                .padding(.bottom, 8)
                .background(BS.base.opacity(0.6).background(.ultraThinMaterial).ignoresSafeArea(edges: .bottom))
                .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1) }
            }
        }
    }

    /// The pressed button says what its own save is doing; the other one waits.
    private func stage(of target: ProposalStatus) -> SaveStage {
        if draft?.saving == target { return .working }
        return said?.target == target && draft?.isSaving != true ? .done : .idle
    }

    // MARK: Rules the web editor follows

    /// ADR-0087: offered while the service has no pastor's message, and kept whenever this
    /// proposal holds one (stored, or being typed).
    private func showsPastorField(_ state: ProposalDraftState, _ editor: ProposalEditorResponse) -> Bool {
        guard !state.isApproved else { return false }
        let stored = editor.proposal?.pastorMessage.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return editor.serviceThread.pastorMessage == nil || !stored.isEmpty
            || !state.pastorMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The proposal's thread and the service's conversation, oldest first.
    private func conversation(_ editor: ProposalEditorResponse) -> [ThreadMessage] {
        Self.merged(editor.serviceThread.messages, savedMessages ?? editor.proposal?.messages ?? [])
    }

    private static func merged(_ service: [ThreadMessage], _ proposal: [ThreadMessage]) -> [ThreadMessage] {
        var seen = Set<String>()
        return (service + proposal)
            .filter { seen.insert($0.key).inserted }
            .sorted { ($0.at ?? "") < ($1.at ?? "") }
    }

    // MARK: Work

    private func load() async {
        switch await model.loadProposalEditor(roleId: service.id) {
        case .loaded(let answer):
            editor = answer
            draft = ProposalDraftState(loaded: answer)
            savedMessages = nil
            phase = .ready
        case .unavailable:
            phase = .unavailable
        case .failed(let text):
            phase = .failed(text.isEmpty ? "No se pudo abrir la propuesta." : text)
        }
    }

    /// «Recargar»: the one place the editor adopts what the server holds.
    private func reload() async {
        // A message in flight first: reloading now would forget it and invite a duplicate.
        guard draft?.canReload != false else { return }
        reloading = true
        defer { reloading = false }
        let read = await model.loadProposalEditor(roleId: service.id)
        // The composer waits for a reload, so nothing should have started meanwhile; if it did,
        // what the read answered may predate it: keep everything as it is.
        guard draft?.canReload != false else { return }
        switch read {
        case .loaded(let answer):
            editor = answer
            draft?.reload(from: answer)
            savedMessages = nil
        case .unavailable:
            // No longer the Lead (or the service left): say so over the draft instead of
            // replacing the screen, so what was typed stays visible to copy.
            draft?.noteForbidden()
        case .failed:
            // Nothing replaced: the banner stays, the lead can try again.
            break
        }
    }

    private func save(as target: ProposalStatus) async {
        guard let body = draft?.beginSave(as: target) else { return }
        let outcome = await model.saveProposal(body)
        draft?.finishSave(outcome)
        if case .saved(let answer) = outcome {
            if let messages = answer.messages { savedMessages = messages }
            saves += 1
            let now = Said(save: saves, target: target)
            said = now
            try? await Task.sleep(for: SaveMoment.hold)
            if said == now { said = nil }
        }
    }

    /// One message into the proposal's thread (W1b). The thread on screen follows the answer when
    /// the server could read it back; otherwise what is shown stays.
    private func postMessage(_ text: String) async -> ProposalMessageOutcome {
        // A reload in flight may answer with what predates this message: wait for it.
        guard !reloading, let id = draft?.beginMessage() else { return .notSent }
        let outcome = await model.postProposalMessage(proposalId: id, body: text)
        var rev: String?
        var observedRev: String?
        if case .posted(let answer) = outcome {
            rev = answer.rev
            observedRev = answer.observedRev
            if let messages = answer.messages { savedMessages = messages }
        }
        draft?.finishMessage(proposalId: id, rev: rev, observedRev: observedRev)
        return outcome
    }

    /// The editor read again for its conversation only, after a message's answer was lost: the
    /// thread on screen follows it, the draft is never touched. Nil when the read fails.
    ///
    /// What it answers is always this read's own thread, never the one on screen: the outbox judges
    /// whether the message landed on it, and judging a fresh read on an older thread would call a
    /// landed message «No se envió» and offer the resend that duplicates it.
    private func verifyThread() async -> [ThreadMessage]? {
        guard case .loaded(let answer) = await model.loadProposalEditor(roleId: service.id) else { return nil }
        let fresh = answer.proposal?.messages ?? []
        if !reloading, draft?.isSaving != true {
            if let messages = answer.proposal?.messages { savedMessages = messages }
        } else {
            // A save or «Recargar» in flight brings its own, newer thread: replace nothing, only
            // add what the screen lacks, so a message the outbox now hands over stays in view.
            let shown = savedMessages ?? editor?.proposal?.messages ?? []
            let have = Set(shown.map(\.key))
            let missing = fresh.filter { !have.contains($0.key) }
            if !missing.isEmpty { savedMessages = shown + missing }
        }
        return Self.merged(answer.serviceThread.messages, fresh)
    }

    private func add(_ song: LibrarySong) {
        draft?.add(songId: song.id, title: song.title, author: song.artist, key: song.key, previousKeys: [])
        Task {
            let keys = await model.previousKeys(songIds: [song.id])
            draft?.setPreviousKeys(keys)
        }
    }

    /// The songs whose «Ver tonos» is still to be read; none on an approved proposal, whose keys are settled.
    private var missingKeyHistories: [String] {
        guard let draft, !draft.isApproved else { return [] }
        return Set(draft.songs.map(\.songId)).subtracting(keyHistories.keys).sorted()
    }

    private func loadKeyHistories() async {
        let missing = missingKeyHistories
        guard !missing.isEmpty else { return }
        let read = await model.keyHistories(roleId: service.id, songIds: missing)
        guard !Task.isCancelled else { return }
        keyHistories.merge(read) { _, new in new }
    }
}

// MARK: The page

/// Everything between the close and the action bar: the service as a card, the notices, the
/// songs (covers, keys, medleys, reorder by dragging), the notes and the conversation.
struct ProposalEditorContent: View {
    let service: AppService
    let editor: ProposalEditorResponse
    @Binding var draft: ProposalDraftState
    let covers: [String: String]
    let messages: [ThreadMessage]
    let showsPastorField: Bool
    let reloading: Bool
    /// The service day has not passed (the writer's `isThreadOpen`): the composer may show.
    let threadOpen: Bool
    /// «Ver tonos», by song id: a row whose history has not been read keeps its plain previous keys.
    let keyHistories: [String: SongKeyHistory]
    let openKeys: (UUID) -> Void
    let addSongs: () -> Void
    let reload: () -> Void
    let postMessage: (String) async -> ProposalMessageOutcome
    /// Reads the conversation again after a message's answer was lost (`ConversationThread`).
    let verifyThread: () async -> [ThreadMessage]?

    /// The row being dragged: it stays in the list as a faint placeholder while the others make
    /// room, so the order on screen is always the order that will be saved.
    @State private var dragging: UUID?
    @Environment(\.scenePhase) private var scenePhase

    init(
        service: AppService,
        editor: ProposalEditorResponse,
        draft: Binding<ProposalDraftState>,
        covers: [String: String],
        messages: [ThreadMessage],
        showsPastorField: Bool,
        reloading: Bool = false,
        threadOpen: Bool = false,
        keyHistories: [String: SongKeyHistory] = [:],
        openKeys: @escaping (UUID) -> Void = { _ in },
        addSongs: @escaping () -> Void = {},
        reload: @escaping () -> Void = {},
        postMessage: @escaping (String) async -> ProposalMessageOutcome = { _ in .failed },
        verifyThread: @escaping () async -> [ThreadMessage]? = { nil }
    ) {
        self.service = service
        self.editor = editor
        _draft = draft
        self.covers = covers
        self.messages = messages
        self.showsPastorField = showsPastorField
        self.reloading = reloading
        self.threadOpen = threadOpen
        self.keyHistories = keyHistories
        self.openKeys = openKeys
        self.addSongs = addSongs
        self.reload = reload
        self.postMessage = postMessage
        self.verifyThread = verifyThread
    }

    var body: some View {
        let _ = Fluidez.hit("ProposalEditorContent")
        let review = ReviewComment.of(
            status: draft.status, conversation: messages,
            service: editor.serviceThread.messages, reviewedAt: editor.proposal?.reviewedAt,
            adminNotes: editor.proposal?.adminNotes
        )
        VStack(alignment: .leading, spacing: 20) {
            headCard
            // What the page is for while changes are asked: the first thing under its name.
            if let review {
                ReviewCommentBox(comment: review)
                    .arrivalPart(.review)
            }
            if let notice = draft.notice { noticeView(notice) }
            if let problem = draft.limitProblem {
                banner(problem, symbol: "exclamationmark.triangle", dismissible: false)
            }
            if let pastor = editor.serviceThread.pastorMessage {
                NoteBox(title: "Mensaje del pastor", text: pastor, symbol: "megaphone", pastor: true)
            }
            if let admin = editor.proposal?.adminNotes, admin != review?.text {
                NoteBox(title: "Comentarios del admin", text: admin, symbol: "checkmark.bubble", pastor: false)
            }
            songsCard
            notesCard
            if !messages.isEmpty || showsComposer { conversationCard }
        }
        // A drag released anywhere on the page ends; so does any touch after one the system
        // cancelled, and leaving the app (no drop is ever reported for those).
        .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
            dragging = nil
            return true
        }
        .simultaneousGesture(TapGesture().onEnded { if dragging != nil { dragging = nil } })
        .onChange(of: scenePhase) { dragging = nil }
    }

    // MARK: The service

    private var headCard: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: service.date, tone: ServiceTone(service.kind))
            VStack(alignment: .leading, spacing: 8) {
                Text("PROPUESTA DE SETLIST")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text(service.title.uppercased())
                    .font(.bsDisplay(22))
                    .tracking(0.44)
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let time = service.time {
                    ClockLine(time: time)
                }
                StatusChip(status: draft.status, shineKey: service.id)
                let others = (editor.proposal?.contributors ?? []).filter { !$0.mine }.map(\.name)
                if !others.isEmpty {
                    Label("También la editan \(joinNames(others))", systemImage: "person.2")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                if draft.isApproved {
                    Text("Ya está aprobada: se ve aquí, sin cambios.")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .background(alignment: .top) {
            LinearGradient(colors: [BS.ink.opacity(0.06), .clear], startPoint: .top, endPoint: .bottom)
                .frame(height: 120)
        }
        .cardSurface(tone: ServiceTone(service.kind))
        .accessibilityElement(children: .combine)
    }

    // MARK: Notices

    @ViewBuilder
    private func noticeView(_ notice: ProposalDraftState.Notice) -> some View {
        switch notice {
        case .reloadNeeded:
            HStack(spacing: 10) {
                Image(systemName: "arrow.triangle.2.circlepath")
                Text("Propuesta actualizada").font(.bsBody(15, .semibold))
                Spacer()
                Button(reloading ? "Recargando…" : "Recargar", action: reload)
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .disabled(reloading || !draft.canReload)
                    .staysBright(reloading)
            }
            .foregroundStyle(BS.warning)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.10)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
        case .needsAdmin:
            banner("Este servicio necesita que un admin lo revise. Tu borrador sigue aquí.", symbol: "exclamationmark.triangle")
        case .notSaved:
            banner("No se pudo guardar. Tus cambios siguen aquí; intenta de nuevo.", symbol: "wifi.exclamationmark")
        case .forbidden:
            banner("Ya no puedes proponer para este servicio.", symbol: "lock")
        case .invalid:
            banner("El servidor no aceptó la propuesta. Revisa las notas y las canciones.", symbol: "exclamationmark.triangle")
        }
    }

    private func banner(_ text: String, symbol: String, dismissible: Bool = true) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
            Text(text).font(.bsBody(14))
            Spacer(minLength: 0)
            if dismissible {
                Button { draft.dismissNotice() } label: { Image(systemName: "xmark").font(.system(size: 12, weight: .bold)) }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("Cerrar aviso")
            }
        }
        .foregroundStyle(BS.warning)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
    }

    // MARK: Songs

    private var songsCard: some View {
        let approved = draft.isApproved
        let tags = draft.songs.map(\.medleyTag)
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                SheetTitle(text: "Canciones", count: draft.songs.isEmpty ? nil : draft.songs.count)
                Spacer()
                if !approved && draft.songs.count > 1 {
                    Text("Mantén presionada para mover o quitar")
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
            }
            if draft.songs.isEmpty {
                emptySongs(approved: approved)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(draft.songs.enumerated()), id: \.element.id) { index, song in
                        if index > 0 {
                            MedleyLink(
                                linked: MedleyTags.linked(tags, at: index - 1),
                                editable: !approved,
                                toggle: { withAnimation(Motion.move) { draft.toggleMedley(at: index - 1) } }
                            )
                        }
                        ProposalSongRow(
                            number: index + 1,
                            song: song,
                            cover: covers[song.songId],
                            approved: approved,
                            history: approved ? nil : keyHistories[song.songId],
                            openKeys: { openKeys(song.id) },
                            setKey: { key in setKey(key, for: song.id) }
                        )
                        .opacity(dragging == song.id ? 0.35 : 1)
                        .modifier(SongReorder(
                            enabled: !approved,
                            id: song.id,
                            dragging: $dragging,
                            preview: ProposalSongRow(number: index + 1, song: song, cover: covers[song.songId], approved: true, history: keyHistories[song.songId], setKey: { _ in }),
                            move: move
                        ))
                        .contextMenu {
                            if !approved {
                                if index > 0 {
                                    Button { step(song.id, by: -1) } label: { Label("Subir", systemImage: "arrow.up") }
                                }
                                if index + 1 < draft.songs.count {
                                    Button { step(song.id, by: 1) } label: { Label("Bajar", systemImage: "arrow.down") }
                                }
                                Button(role: .destructive) { removeSong(song.id) } label: {
                                    Label("Quitar de la propuesta", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
                // A drop in the gaps between rows ends the drag too.
                .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
                    dragging = nil
                    return true
                }
                // One tick for each place it crosses; a song added or taken off says it elsewhere.
                .haptic(.pick, trigger: draft.songs.map(\.id)) { before, now in before.count == now.count }
                if !approved {
                    addButton
                        .disabled(draft.songs.count >= ProposalLimits.songsMax)
                }
            }
        }
    }

    @ViewBuilder
    private func emptySongs(approved: Bool) -> some View {
        if approved {
            QuietState("Esta propuesta no tiene canciones.", .icon("music.note.list"))
        } else {
            QuietState(
                "Elige de la Biblioteca las canciones que propones para este servicio.",
                .icon("music.note.list"),
                action: "Agregar canciones",
                run: addSongs
            )
        }
    }

    private var addButton: some View {
        Button(action: addSongs) {
            HStack(spacing: 8) {
                Image(systemName: "plus.circle.fill").font(.system(size: 18))
                Text("Agregar canciones").font(.bsBody(16, .semibold))
            }
            .foregroundStyle(BS.accent)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
    }

    /// The dragged row takes the place of the one it is over, right away: the list is already in
    /// its final order when the finger lifts, so nothing settles afterwards.
    private func move(_ moving: UUID, over target: UUID) {
        guard moving != target,
              let from = draft.songs.firstIndex(where: { $0.id == moving }),
              let to = draft.songs.firstIndex(where: { $0.id == target }) else { return }
        withAnimation(Motion.move) {
            draft.move(from: IndexSet(integer: from), to: to > from ? to + 1 : to)
        }
    }

    // The menus act on the row they were opened on, found by its identity when tapped: the
    // list may have changed under an open menu (a reload landing).

    private func step(_ id: UUID, by delta: Int) {
        dragging = nil
        guard let index = draft.songs.firstIndex(where: { $0.id == id }) else { return }
        let to = index + delta
        guard draft.songs.indices.contains(to) else { return }
        withAnimation(Motion.move) {
            draft.move(from: IndexSet(integer: index), to: delta > 0 ? to + 1 : to)
        }
    }

    private func removeSong(_ id: UUID) {
        dragging = nil
        guard let index = draft.songs.firstIndex(where: { $0.id == id }) else { return }
        withAnimation(Motion.move) { draft.remove(at: IndexSet(integer: index)) }
    }

    private func setKey(_ key: String, for id: UUID) {
        guard let index = draft.songs.firstIndex(where: { $0.id == id }) else { return }
        draft.setPlayKey(key, at: index)
    }

    // MARK: Notes

    private var notesCard: some View {
        let approved = draft.isApproved
        return VStack(alignment: .leading, spacing: 16) {
            SheetTitle(text: "Notas")
            NoteField(
                title: "Notas para el equipo", symbol: "text.bubble",
                text: $draft.teamNotes, placeholder: "Lo que el equipo debe saber", disabled: approved
            )
            if showsPastorField {
                NoteField(
                    title: "Mensaje del pastor", symbol: "megaphone",
                    text: $draft.pastorMessage, placeholder: "Lo que el pastor compartió para este servicio", disabled: approved
                )
            }
            if !draft.proposalExists && !approved {
                NoteField(
                    title: "Nota para los admins", symbol: "lock",
                    text: $draft.leadNotes, placeholder: "Solo la ven los administradores", disabled: false
                )
            }
        }
        .padding(16)
        .cardSurface()
    }

    // MARK: Conversation

    /// The web's composer: once the proposal exists, until the service day has passed.
    private var showsComposer: Bool { draft.proposalExists && threadOpen }

    private var conversationCard: some View {
        ConversationThread(
            messages: messages,
            canCompose: showsComposer,
            // A message waits while a save or a reload is in flight.
            canPostNow: draft.canPostMessage && !reloading,
            hint: "Solo la ven los líderes y los admins.",
            post: postMessage,
            verify: verifyThread
        )
        .padding(16)
        .cardSurface()
    }
}

/// The proposal's state as a chip: a draft is quiet, a review in progress cyan, a change
/// request amber, an approval a green stamp.
struct StatusChip: View {
    let status: ProposalStatus?
    /// The service it speaks of, on its lead's own page: «Aprobada» shines the first time they see it there. Nil
    /// where an admin reviews.
    var shineKey: String?

    private var look: (text: String, symbol: String, color: Color) {
        switch status {
        case nil: return ("Nueva", "sparkles", BS.inkDim)
        case .draft: return ("Borrador", "pencil", BS.inkMuted)
        case .pending: return ("En revisión", "hourglass", BS.accent)
        case .changesRequested: return ("Cambios solicitados", "arrow.uturn.backward", BS.warning)
        case .approved: return ("Aprobada", "checkmark.seal.fill", BS.positive)
        }
    }

    var body: some View {
        let _ = Fluidez.hit("StatusChip")
        let look = look
        Label(look.text, systemImage: look.symbol)
            .font(.bsLabel(12))
            .foregroundStyle(look.color)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(look.color.opacity(status == .approved ? 0.18 : 0.12)))
            .overlay(Capsule().strokeBorder(look.color.opacity(status == .approved ? 0.70 : 0.30), lineWidth: status == .approved ? 1.5 : 1))
            .shinesOnce(status == .approved ? shineKey : nil, cornerRadius: 40)
    }
}

/// The reviewer's words, whole, in the change request's amber.
struct ReviewCommentBox: View {
    let comment: ReviewComment

    var body: some View {
        let _ = Fluidez.hit("ReviewCommentBox")
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "arrow.uturn.backward")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(BS.warning)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.warning.opacity(0.14)))
            VStack(alignment: .leading, spacing: 4) {
                Text("TE PIDIERON CAMBIOS")
                    .font(.bsLabel(11))
                    .tracking(1.1)
                    .foregroundStyle(BS.warning)
                Text(comment.text)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                if let author = comment.author {
                    Text(author).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.35), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// One sweep of light over «Aprobada», the first time this phone shows it for `key` (`ApprovalShine`), once the
    /// whole of it is in view. Nothing for a nil key; with reduced motion it counts as seen and nothing moves.
    func shinesOnce(_ key: String?, cornerRadius: CGFloat) -> some View {
        modifier(ShineOnce(key: key, cornerRadius: cornerRadius))
    }
}

private struct ShineOnce: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    let key: String?
    let cornerRadius: CGFloat
    @State private var inView = false
    @State private var running = false
    @State private var swept = false

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ShineOnce")
        content
            .overlay {
                if running {
                    GeometryReader { geo in
                        // White at every stop: `.clear` is a black at zero, which would darken the edges of the light.
                        let light = Color.white.opacity(scheme == .dark ? 0.4 : 0.6)
                        LinearGradient(colors: [.white.opacity(0), light, .white.opacity(0)], startPoint: .leading, endPoint: .trailing)
                            .frame(width: geo.size.width * 0.6)
                            .offset(x: swept ? geo.size.width : -geo.size.width * 0.6)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                }
            }
            .onGeometryChange(for: Bool.self) { proxy in
                guard let shown = proxy.bounds(of: .scrollView) else { return true }
                return shown.contains(CGRect(origin: .zero, size: proxy.size))
            } action: { inView = $0 }
            .task(id: inView ? key : nil) { await shine() }
    }

    private func shine() async {
        guard inView, let key else { return }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled, ApprovalShine.firstSight(key), !reduceMotion else { return }
        running = true
        // One frame with the light at its start, so it sweeps instead of appearing at the end.
        try? await Task.sleep(for: .milliseconds(30))
        withAnimation(Motion.pass(Motion.shine)) { swept = true }
        try? await Task.sleep(for: .milliseconds(650))
        running = false
        swept = false
    }
}

/// One song of the draft: its cover with its place, the title, the author, the keys it was
/// played in before (or the way into them, «Ver tonos»), the key it is proposed in (a menu, in the key's rose) and a grip.
struct ProposalSongRow: View {
    let number: Int
    let song: DraftSong
    let cover: String?
    let approved: Bool
    /// «Ver tonos», on a lead's own proposal; nil draws the plain previous keys.
    var history: SongKeyHistory?
    var openKeys: () -> Void = {}
    let setKey: (String) -> Void

    /// The web's `KEY_OPTIONS`, plus the song's own spellings when the list lacks them.
    static let keys = [
        "A", "Am", "Bb", "Bbm", "B", "Bm", "C", "Cm",
        "Db", "C#m", "D", "Dm", "Eb", "Ebm", "E", "Em",
        "F", "Fm", "F#", "F#m", "G", "Gm", "Ab", "G#m",
    ]

    private var options: [String] {
        // One key, one row: a song stored in `C#` takes the list's `Db` row, still under its own spelling, which is what
        // the menu marks as chosen.
        let own = [song.playKey, song.key ?? ""].filter { !$0.isEmpty }
        let listed = Self.keys.map { key in own.first { Transpose.same($0, key) } ?? key }
        var odd: [String] = []
        for key in own where !listed.contains(where: { Transpose.same($0, key) }) && !odd.contains(key) { odd.append(key) }
        return odd + listed
    }

    var body: some View {
        let _ = Fluidez.hit("ProposalSongRow")
        HStack(spacing: 12) {
            CoverView(url: cover, size: 52, number: number)
            VStack(alignment: .leading, spacing: 3) {
                Text(song.title)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                if let author = song.author {
                    Text(author)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
                if let history {
                    SongKeysButton(title: song.title, history: history, open: openKeys)
                } else if !song.previousKeys.isEmpty {
                    HStack(spacing: 4) {
                        Text("Antes")
                            .font(.bsBody(11))
                            .foregroundStyle(BS.inkDim)
                        ForEach(song.previousKeys.prefix(4), id: \.self) { key in
                            Text(Transpose.shown(key))
                                .font(.bsLabel(10))
                                .foregroundStyle(BS.inkMuted)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Tonos anteriores: \(song.previousKeys.map { Transpose.spoken($0) }.joined(separator: ", "))")
                }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 3) {
                keyControl
                if let original = song.key, !original.isEmpty, !Transpose.same(original, song.playKey) {
                    Text("orig. \(Transpose.shown(original))")
                        .font(.bsLabel(10))
                        .foregroundStyle(BS.inkDim)
                }
            }
            if !approved {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(BS.inkDim)
                    .frame(width: 22)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
        .contentShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
    }

    private func isOriginal(_ key: String) -> Bool { song.key.map { Transpose.same($0, key) } ?? false }

    @ViewBuilder
    private var keyControl: some View {
        let label = HStack(spacing: 3) {
            Text(song.playKey.isEmpty ? "Tono" : Transpose.shown(song.playKey))
            if !approved {
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .semibold))
            }
        }
        .font(.bsLabel(14))
        .foregroundStyle(BS.key)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .frame(minWidth: 44)
        .background(Capsule().fill(BS.key.opacity(0.10)))
        .overlay(Capsule().strokeBorder(BS.key.opacity(0.35), lineWidth: 1))
        if approved {
            label
        } else {
            Menu {
                Picker("Tono", selection: Binding(get: { song.playKey }, set: setKey)) {
                    ForEach(options, id: \.self) { key in
                        Text(isOriginal(key) ? "\(Transpose.shown(key)) (original)" : Transpose.shown(key)).tag(key)
                    }
                }
            } label: {
                label
            }
            .accessibilityLabel("Tono: \(Transpose.spoken(song.playKey))")
        }
    }
}

/// The gap between two songs: a thread joins them when they are a medley, and the chip there
/// links or unlinks them.
struct MedleyLink: View {
    let linked: Bool
    let editable: Bool
    let toggle: () -> Void

    var body: some View {
        let _ = Fluidez.hit("MedleyLink")
        HStack(spacing: 10) {
            // Under the covers' centre (row padding 12 + half a 52 pt cover).
            Capsule()
                .fill(linked ? BS.accent : BS.ink.opacity(0.10))
                .frame(width: linked ? 3 : 1, height: 26)
                .padding(.leading, 37)
            if editable || linked {
                Button(action: toggle) {
                    Label(linked ? "Medley" : "Unir en medley", systemImage: linked ? "link" : "plus")
                        .font(.bsLabel(10))
                        .tracking(0.8)
                        .foregroundStyle(linked ? BS.accent : BS.inkDim)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(linked ? BS.accent.opacity(0.12) : Color.clear))
                        .overlay(Capsule().strokeBorder(linked ? BS.accent.opacity(0.40) : BS.ink.opacity(0.12), lineWidth: 1))
                        .reach(11)
                }
                .buttonStyle(PressStyle())
                .disabled(!editable)
                .staysBright()
                .accessibilityHint(linked ? "Separa estas dos canciones" : "Las une en un medley")
            }
            Spacer()
        }
        .frame(height: 30)
    }
}

/// Long-press a row and drag it: the row under the finger gives up its place at once.
/// `ID`: a song's own id, or a step's ref in «Orden del programa».
struct SongReorder<ID: Hashable, Preview: View>: ViewModifier {
    let enabled: Bool
    let id: ID
    @Binding var dragging: ID?
    let preview: Preview
    let move: (ID, ID) -> Void
    /// The row's own, so what is lifted is as wide as what was there (an iPad, a split screen, a small phone).
    @State private var width: CGFloat?

    @ViewBuilder
    func body(content: Content) -> some View {
        let _ = Fluidez.hit("SongReorder")
        if enabled {
            content
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .onDrag {
                    dragging = id
                    // Only this app's own rows read this type, and only inside this app: nothing
                    // takes the row as text (a notes field would paste its id).
                    let provider = NSItemProvider()
                    let payload = Data(String(describing: id).utf8)
                    provider.registerDataRepresentation(forTypeIdentifier: UTType.setlistRow.identifier, visibility: .ownProcess) { done in
                        done(payload, nil)
                        return nil
                    }
                    return provider
                } preview: {
                    preview.frame(width: width)
                }
                .onDrop(of: [UTType.setlistRow], delegate: SongDropDelegate(target: id, dragging: $dragging, move: move))
        } else {
            content
        }
    }
}

private struct SongDropDelegate<ID: Hashable>: DropDelegate {
    let target: ID
    @Binding var dragging: ID?
    let move: (ID, ID) -> Void

    func dropEntered(info: DropInfo) {
        guard let dragging, dragging != target else { return }
        move(dragging, target)
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        dragging = nil
        return true
    }
}

/// A note the lead writes: an icon, a small-caps title, the field in a soft well.
private struct NoteField: View {
    let title: String
    let symbol: String
    @Binding var text: String
    let placeholder: String
    let disabled: Bool

    var body: some View {
        let _ = Fluidez.hit("NoteField")
        VStack(alignment: .leading, spacing: 8) {
            Label(title.uppercased(), systemImage: symbol)
                .font(.bsLabel(11))
                .tracking(1.1)
                .foregroundStyle(BS.inkDim)
            TextField(placeholder, text: $text, axis: .vertical)
                .font(.bsBody(16))
                .foregroundStyle(BS.ink)
                .lineLimit(2...8)
                .disabled(disabled)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
            if text.utf16.count > ProposalLimits.notesMax - 200 {
                Text("\(text.utf16.count) / \(ProposalLimits.notesMax)")
                    .font(.bsBody(12))
                    .monospacedDigit()
                    .foregroundStyle(ProposalLimits.fits(text) ? BS.inkDim : BS.warning)
            }
        }
    }
}

/// One message of the conversation as a bubble: the lead's own on the right, everyone else's on
/// the left with their name and role.
struct MessageBubble: View {
    let message: ThreadMessage
    /// Sent from this screen: it carries «Enviado», as a messaging app does.
    var sent = false

    var body: some View {
        let _ = Fluidez.hit("MessageBubble")
        HStack {
            if message.mine { Spacer(minLength: 40) }
            VStack(alignment: message.mine ? .trailing : .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(message.mine ? "Tú" : (message.authorName ?? "Administración"))
                        .font(.bsBody(12, .semibold))
                        .foregroundStyle(message.mine ? BS.accent : BS.ink)
                    if let role = roleLabel {
                        Text(role).font(.bsBody(11)).foregroundStyle(BS.inkDim)
                    }
                    if let day = dayLabel {
                        Text(day).font(.bsBody(11)).foregroundStyle(BS.inkDim)
                    }
                }
                Text(message.body)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(message.mine ? .trailing : .leading)
                    .textSelection(.enabled)
                if sent && message.mine { SentMark() }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(message.mine ? BS.accent.opacity(0.10) : BS.ink.opacity(0.05))
            )
            if !message.mine { Spacer(minLength: 40) }
        }
        .accessibilityElement(children: .combine)
    }

    private var roleLabel: String? {
        switch message.authorRole {
        case "admin": "Admin"
        case "pastor": "Pastor"
        case "lead": "Lead"
        default: nil
        }
    }

    /// «26 nov»: the day it was written, read from the ISO instant's date part.
    /// The day the message was sent, in Mexico City (Fable review 2026-12-23): `at` is a UTC instant, so its first ten
    /// characters named the next day for anything written after 6 p.m. A bare date still reads as itself.
    private var dayLabel: String? {
        guard let at = message.at, at.count >= 10 else { return nil }
        if let day = ActivityClock.noticeDay(at) { return day }
        return ServiceDay.parse(String(at.prefix(10))).map { date in
            let f = DateFormatter()
            f.locale = Locale(identifier: "es_MX")
            f.dateFormat = "d MMM"
            return f.string(from: date).replacingOccurrences(of: ".", with: "")
        }
    }
}

/// The Biblioteca, to pick songs from: search, tap to add. The row's + becomes a ✓ in its place and the line beside
/// «Listo» counts the list, so the sheet stays open for the whole set. A second tap on a ✓ does nothing: a song is taken off in
/// the editor, never by accident here.
struct SongPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The editor's own list, as it is now: the ✓ and the count say what it holds, not what was tapped.
    let chosen: Set<String>
    let pick: (LibrarySong) -> Void
    @State private var query = ""

    init(chosen: Set<String>, pick: @escaping (LibrarySong) -> Void) {
        self.chosen = chosen
        self.pick = pick
    }

    var body: some View {
        let _ = Fluidez.hit("SongPicker")
        NavigationStack {
            Group {
                switch model.catalogue {
                case .idle, .loading:
                    ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
                case .notInWorship:
                    QuietState("La Biblioteca es del equipo de Alabanza.", .closed)
                case .failed(let text):
                    QuietState(text, .failed) { Task { await model.loadCatalogue(force: true) } }
                case .loaded(let songs):
                    List(Library.search(songs, query)) { song in
                        let inList = chosen.contains(song.id)
                        Button {
                            guard !inList else { return }
                            pick(song)
                        } label: {
                            HStack(spacing: 12) {
                                CoverView(url: song.cover, size: 44, number: nil)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(song.title).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                                    if let byline = song.byline {
                                        Text(byline).font(.bsBody(13)).foregroundStyle(BS.inkMuted).lineLimit(1)
                                    }
                                }
                                Spacer(minLength: 4)
                                if let key = song.key {
                                    Text(Transpose.shown(key))
                                        .font(.bsLabel(13))
                                        .foregroundStyle(BS.inkDim)
                                        .accessibilityLabel("Tono \(Transpose.spoken(key))")
                                }
                                Image(systemName: inList ? "checkmark.circle.fill" : "plus.circle")
                                    .font(.system(size: 22))
                                    .foregroundStyle(inList ? BS.positive : BS.accent)
                                    .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
                                    .animation(Motion.move, value: inList)
                                    .frame(width: 30, height: 44)
                                    .accessibilityHidden(true)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityValue(inList ? "En la lista" : "")
                        .accessibilityHint(inList ? "" : "La agrega a la lista")
                        .listRowBackground(BS.card)
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar canción")
                }
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("Agregar canciones")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    HStack(spacing: 12) {
                        if !chosen.isEmpty {
                            Text("\(chosen.count) en la lista")
                                .font(.bsBody(15, .semibold))
                                .monospacedDigit()
                                .foregroundStyle(BS.ink)
                                .contentTransition(.numericText())
                                .animation(Motion.move, value: chosen.count)
                                .fixedSize()
                                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                        }
                        Button("Listo") { dismiss() }
                    }
                }
            }
        }
        .haptic(.pick, trigger: chosen)
        .task { await model.loadCatalogue() }
    }
}
