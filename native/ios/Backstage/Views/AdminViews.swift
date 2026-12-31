import SwiftUI

// «Admin» → «Propuestas»: an admin reviews the leads' setlist proposals from the phone (ADR-0091
// A-W1). The web's `/admin` «Propuestas» tab, through the same writers; better where a phone is
// riskier: an approval shows the songs it will publish and asks first, and a proposal that changed
// under an open detail must be looked at again before any decision (`ProposalReviewState`).

// MARK: The tab

struct AdminTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.ministryShowing) private var ministryShowing
    @Environment(\.scenePhase) private var scenePhase
    let me: Me
    let profile: () -> Void
    @State private var path: [String] = []
    @State private var filter: AdminFilter = .pending
    /// «Servicios sin publicar» (A-W2 amendment A11): nil until the first read lands.
    @State private var drafts: AppModel.DraftServicesLoad?
    @State private var showDrafts = false
    /// «Roles del mes» (2026-12-26): a new screen (and a fresh read) per visit.
    @State private var showRoles = false
    /// «Generar mes» (A-M1).
    @State private var showGenerate = false
    /// «Editar mes» (A-M3): one controller per visit, made on the tap.
    @State private var editMonth: MonthEditController?
    @State private var showEditMonth = false
    /// «Reglas del planeador» (A-M4): a new screen (and an empty draft) per visit.
    @State private var showRules = false
    /// «Disponibilidad» (A-M5): a new screen (and a fresh read) per visit.
    @State private var showAvailability = false
    /// «Datos de servicios» (N-SV1 D11): nil until the first read lands; read when the tab appears, at
    /// most once per ten minutes (the read covers every stored service).
    @State private var integrity: IntegrityLoad?
    @State private var integrityReadAt: Date?
    /// The last read failed after an earlier one landed: the list stays, the subtitle says it failed.
    @State private var integrityStale = false
    @State private var showIntegrity = false
    /// «Actividad» (N-A1): a new screen (and a fresh read) per visit.
    @State private var showActivity = false
    /// «Resumen del año» (2026-12-15): admins and the super-admin; a new screen (and a fresh read) per visit.
    @State private var showYearSummary = false
    /// «Personas» (N-PE1): super-admin only; a new screen (and a fresh read) per visit.
    @State private var showPeople = false
    /// «Opciones de servicios»: folded until the admin opens it (Frank, 2026-12-10).
    @State private var optionsOpen = false
    /// The `publicationChanges` the drafts list was last read after.
    @State private var draftsSeen = 0
    @State private var draftsReadAt: Date?
    /// Reads of what the next step says, on their way: nothing is said meanwhile.
    @State private var stepReads = 0
    /// «Aprobadas»'s past months, loaded when that filter is first shown (Frank, 2026-12-01).
    @State private var history = ApprovedHistory(day: ApprovedHistory.currentDay())
    @State private var archived: ArchivedOpen?

    var body: some View {
        let _ = Fluidez.hit("AdminTab")
        NavigationStack(path: $path) {
            ScrollView {
                AdminProposalList(
                    proposals: model.adminProposals,
                    filter: $filter,
                    open: { path.append($0) },
                    retry: { Task { await model.loadAdminProposals() } },
                    history: history,
                    loadOlder: { Task { await loadOlderMonth() } },
                    openArchived: { archived = ArchivedOpen(proposal: $0) }
                ) {
                    let step = nextStep(at: Date())
                    if let step {
                        AdminNextStepCard(step: step) { take(step) }
                    }
                    // The drafts stay in view; the other options fold under one row, closed on
                    // each new tab (Frank, 2026-12-10: eight open rows pushed the drafts and the
                    // queue off the screen, «parece como que no hay dónde revisarlos»).
                    // While the sentence is about them, its button opens the same list.
                    if step?.publishes != true {
                        DraftServicesEntry(drafts: drafts) { showDrafts = true }
                    }
                    // In view, not in the fold: reading who serves is the everyday look, not an option (Frank, 2026-12-26).
                    MonthRolesEntry { showRoles = true }
                    AdminOptionsFold(
                        open: $optionsOpen,
                        attention: AdminOptionsCopy.attention(
                            generatePending: model.monthPlan?.pending != nil,
                            integrity: integrityStale ? .failed : integrity
                        )
                    ) {
                        GenerateMonthEntry(pending: model.monthPlan?.pending != nil) { showGenerate = true }
                        EditMonthEntry {
                            editMonth = MonthEditController(model: model)
                            showEditMonth = true
                        }
                        RulesEntry { showRules = true }
                        AvailabilityEntry { showAvailability = true }
                        ServiceIntegrityEntry(load: integrityStale ? .failed : integrity) { showIntegrity = true }
                        ActivityEntry { showActivity = true }
                        if me.role == "admin" || me.role == "super-admin" {
                            YearSummaryEntry { showYearSummary = true }
                        }
                        if me.role == "super-admin" {
                            PeopleEntry { showPeople = true }
                        }
                    }
                }
            }
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) {
                TopBar(me: me, profile: profile)
            }
            .refreshable {
                let unpublished = Task { await loadDrafts() }
                let checked = Task { await loadIntegrity() }
                await model.loadAdminProposals()
                _ = await unpublished.value
                _ = await checked.value
                // Whatever the filter: the history is read again with the list it sits under.
                history.restart(day: ApprovedHistory.currentDay())
                if filter == .approved { await startHistory() }
            }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: String.self) { id in
                AdminProposalDetail(proposalId: id)
            }
            .navigationDestination(isPresented: $showDrafts) {
                DraftServicesScreen(drafts: drafts, reload: loadDrafts)
            }
            .navigationDestination(isPresented: $showRoles) {
                MonthRolesScreen(month: MonthRolesController.start(drafts: draftList, today: CalendarController.cdmxToday(Date())))
            }
            .navigationDestination(isPresented: $showGenerate) {
                GenerateMonthScreen(storedDates: storedDates, photos: photos) {
                    showGenerate = false
                    showDrafts = true
                }
            }
            .navigationDestination(isPresented: $showEditMonth) {
                if let controller = editMonth {
                    EditMonthScreen(controller: controller, photos: photos)
                }
            }
            .navigationDestination(isPresented: $showIntegrity) {
                ServiceIntegrityScreen(load: integrity, reload: loadIntegrity)
            }
            .navigationDestination(isPresented: $showActivity) {
                ActivityScreen()
            }
            .navigationDestination(isPresented: $showYearSummary) {
                YearSummaryScreen()
            }
            .navigationDestination(isPresented: $showPeople) {
                PeopleScreen()
            }
            .navigationDestination(isPresented: $showRules) {
                RulesScreenHost()
            }
            .navigationDestination(isPresented: $showAvailability) {
                AvailabilityScreenHost()
            }
            // A tapped notice that opens on Admin (N-P1 D7 «Tap»); on appear too, the tab being new; and when its
            // ministry comes forward for it.
            .task(id: model.pushTargetTick) { openPushTarget() }
            .onChange(of: ministryShowing) { _, now in if now { openPushTarget() } }
            .navigationDestination(item: $archived) { open in
                ArchivedProposalDetail(proposal: open.proposal)
            }
            .task(id: filter) {
                if filter == .approved { await startHistory() }
            }
            .onChange(of: scenePhase) { _, phase in
                // Back from the background on «Aprobadas», maybe on another day.
                if phase == .active, filter == .approved { Task { await startHistory() } }
            }
        }
        .task {
            if case .idle = model.adminProposals { await model.loadAdminProposals() }
        }
        .task {
            // D11: one read when the tab first appears; a failed one is tried again on the next visit. Once read, it is
            // read again when it is old, with the rest of the next step.
            if integrityReadAt != nil, !integrityStale { return }
            _ = await loadIntegrity()
        }
        .task(id: scenePhase) {
            // Each visit to the tab, each return of the app, and again when what was read gets old with the tab open.
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await readStepAgain()
                if stepIsOld {
                    // It failed, or the app's own read on its return overtook it: a minute later it is known, and what
                    // failed waits for the next visit.
                    try? await Task.sleep(for: .seconds(60))
                    if Task.isCancelled || stepIsOld { return }
                }
                try? await Task.sleep(for: .seconds(stepHolds))
            }
        }
        .task(id: model.publicationChanges) {
            // Each visit to the tab: a first read that failed (or found the caller not an admin
            // yet) is tried again, as the proposals list is. A publish or unpublish anywhere in the
            // app reads the list again (A-W3 D7).
            if case .loaded = drafts, draftsSeen == model.publicationChanges { return }
            let changes = model.publicationChanges
            if await loadDrafts() { draftsSeen = changes }
        }
    }

    /// Nil until the drafts and the proposals are read, and again once either is old.
    private func nextStep(at now: Date) -> AdminNextStep? {
        guard stepReads == 0,
              case .loaded(let unpublished) = drafts, AdminNextStep.isFresh(draftsReadAt, now: now),
              case .loaded(let proposals) = model.adminProposals, AdminNextStep.isFresh(model.adminProposalsReadAt, now: now)
        else { return nil }
        var published: [AppService]?
        if case .loaded(_, let list) = model.services, AdminNextStep.isFresh(model.servicesLoadedAt, now: now) { published = list }
        var clear = false
        if case .loaded(let answer) = integrity, !integrityStale, AdminNextStep.isFresh(integrityReadAt, now: now) {
            clear = answer.clean && model.monthPlan?.pending == nil
        }
        return .of(
            today: CalendarController.cdmxToday(now), drafts: unpublished, proposals: proposals, services: published, allClear: clear
        )
    }

    /// When each thing the next step says was read; nil while its first read is on its way (or, for the integrity, being
    /// tried again), which is not `readStepAgain`'s.
    private var stepReadAt: [Date?] {
        [draftsReadAt, model.adminProposalsReadAt, model.servicesLoadedAt, integrityStale ? nil : integrityReadAt]
    }

    private var stepIsOld: Bool {
        let now = Date()
        return stepReadAt.contains { $0 != nil && !AdminNextStep.isFresh($0, now: now) }
    }

    /// Seconds until the oldest of those reads is too old; a minute at most while one is missing.
    private var stepHolds: TimeInterval {
        let known = stepReadAt.compactMap { $0 }
        let left = known.min().map { AdminNextStep.trusted - Date().timeIntervalSince($0) } ?? 60
        return max(1, known.count == stepReadAt.count ? left : min(left, 60))
    }

    /// Reads again whatever of the next step is old; `all`, whatever its age: a push may bring what the last read did not
    /// have.
    private func readStepAgain(all: Bool = false) async {
        let now = Date()
        let wanted = stepReadAt.map { $0 != nil && (all || !AdminNextStep.isFresh($0, now: now)) }
        guard wanted.contains(true) else { return }
        stepReads += 1
        // Their own tasks: leaving the tab half way must not read as «sin conexión».
        let unpublished = Task { if wanted[0] { _ = await loadDrafts() } }
        let proposals = Task { if wanted[1] { await model.loadAdminProposals() } }
        let services = Task { if wanted[2] { await model.loadServices() } }
        let checked = Task { if wanted[3] { _ = await loadIntegrity() } }
        _ = await unpublished.value
        _ = await proposals.value
        _ = await services.value
        _ = await checked.value
        stepReads -= 1
    }

    private func take(_ step: AdminNextStep) {
        switch step {
        case .publish: showDrafts = true
        case .review(_, let first): path.append(first)
        case .plan: showGenerate = true
        case .done: break
        }
    }

    /// «Disponibilidad» for a conflict notice, the list for any other admin notice. A screen holding
    /// unsaved work («Reglas del planeador», «Editar mes») stays open: the tap only brings the tab
    /// forward, and nothing the admin was writing is thrown away. «Personas» too: its form sheets hold typing. The rest keep their state elsewhere
    /// (the month plan lives on the model), so they close.
    private func openPushTarget() {
        guard ministryShowing, let target = model.pushTarget, target.isAdmin, let taken = model.consumePushTarget() else { return }
        Task { await readStepAgain(all: true) }
        guard !showRules, !showEditMonth, !showPeople else { return }
        path = []
        archived = nil
        showGenerate = false
        showDrafts = false
        showRoles = false
        showIntegrity = false
        showActivity = false
        showYearSummary = false
        showAvailability = taken == .adminAvailability
    }

    /// The services the app holds, for «Generar mes»'s faces and «Guardado» marks (information only).
    private var heldServices: [AppService] {
        if case .loaded(_, let list) = model.services { return list }
        return []
    }

    private var draftList: [DraftService]? {
        if case .loaded(let list) = drafts { return list }
        return nil
    }

    private var storedDates: Set<String> {
        var dates = Set(heldServices.map(\.date))
        if case .loaded(let list) = drafts { dates.formUnion(list.map(\.date)) }
        return dates
    }

    private var photos: [String: String] { MonthPlanPhotos.from(heldServices) }

    /// A look at «Aprobadas»: this month's past services and last month's. A history read on
    /// another day starts over (the live list has moved on, and the days between belong here);
    /// an arrival cut short by leaving the filter carries on.
    private func startHistory() async {
        let today = ApprovedHistory.currentDay()
        if history.day != today { history.restart(day: today) }
        while history.wantsArrival {
            guard await loadOlderMonth() else { return }
        }
    }

    /// One more month back. A month whose read fails shows its line and «Intentar de nuevo»; a
    /// read the screen stopped waiting for shows nothing. True when the month landed.
    @discardableResult
    private func loadOlderMonth() async -> Bool {
        guard let read = history.begin() else { return false }
        let answer = await model.loadApprovedHistory(month: read.month)
        if Task.isCancelled {
            history.abandoned(read)
            return false
        }
        switch answer {
        case .loaded(let rows):
            let current = history.inFlight == read
            history.landed(read, rows)
            return current
        case .forbidden: history.failedRead(read, "Revisar propuestas es para los admins.")
        case .failed(let message): history.failedRead(read, message)
        }
        return false
    }

    /// One integrity read. A failure after a list was shown keeps that list on the screen and says so,
    /// but the entry's subtitle says «No se pudo revisar» (A5: a failed read never reads «Todo en orden»);
    /// a failure before any list is the failed state.
    private func loadIntegrity() async -> Bool {
        let answer = await model.serviceIntegrity()
        if case .loaded = answer {
            integrity = answer
            integrityStale = false
            integrityReadAt = Date()
            return true
        }
        if case .loaded = integrity {
            integrityStale = true
            model.banner = IntegrityCopy.failed
            return false
        }
        integrity = answer
        return false
    }

    /// Only the newest read lands; a failed refresh keeps the list already shown and says so (the
    /// app's banner), and answers false so the pull gives no "done" tap. True when a read landed.
    @State private var draftReads = 0
    @discardableResult
    private func loadDrafts() async -> Bool {
        draftReads += 1
        let read = draftReads
        let answer = await model.loadDraftServices()
        guard read == draftReads else { return false }
        if case .failed(let message) = answer, case .loaded = drafts {
            if !message.isEmpty { model.banner = message }
            return false
        }
        drafts = answer
        draftsReadAt = Date()
        return true
    }
}

enum AdminFilter: String, CaseIterable, Identifiable {
    case pending, changesRequested, approved, draft
    var id: String { rawValue }

    var status: ProposalStatus {
        switch self {
        case .pending: .pending
        case .changesRequested: .changesRequested
        case .approved: .approved
        case .draft: .draft
        }
    }

    var label: String {
        switch self {
        case .pending: "Pendientes"
        case .changesRequested: "En revisión"
        case .approved: "Aprobadas"
        case .draft: "Borradores"
        }
    }

    var empty: String {
        switch self {
        case .pending: "No hay propuestas pendientes."
        case .changesRequested: "Ninguna propuesta espera cambios."
        case .approved: "No hay propuestas aprobadas de hoy en adelante."
        case .draft: "No hay borradores de aquí en adelante."
        }
    }
}

// MARK: The next step

/// `AdminNextStep` at the top of the tab: its sentence and its button, or a quiet «Todo al día».
struct AdminNextStepCard: View {
    let step: AdminNextStep
    let act: () -> Void

    var body: some View {
        let _ = Fluidez.hit("AdminNextStepCard")
        if let action = step.action {
            VStack(alignment: .leading, spacing: 14) {
                Text(step.sentence)
                    .font(.bsBody(19, .semibold))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Button(action, action: act)
                    .buttonStyle(BrandButtonStyle(hugs: true))
            }
            .padding(16)
            .cardSurface()
        } else {
            Label(step.sentence, systemImage: "checkmark.circle")
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.inkMuted)
                .padding(.vertical, 2)
        }
    }
}

// MARK: «Opciones de servicios»

/// The words of the fold's row. Pure, so the tests read them without drawing anything.
enum AdminOptionsCopy {
    static let title = "Opciones de servicios"
    static let subtitle = "Generar mes, editar mes, reglas y más"

    /// A line for the closed row when something folded inside it needs a look; nil when nothing
    /// does. Only what the rows themselves flag: an unfinished «Generar mes» and integrity problems.
    /// A failed or unfinished integrity read is not news here: its own row says so once opened.
    static func attention(generatePending: Bool, integrity: IntegrityLoad?) -> String? {
        var parts: [String] = []
        if generatePending { parts.append("Creación sin terminar") }
        if case .loaded(let answer) = integrity, !answer.clean { parts.append("Datos de servicios con avisos") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// One row that opens and closes the Admin tab's service options (Frank, 2026-12-10). Closed, the
/// tab shows «Servicios sin publicar» and the proposals queue without scrolling; the row's subtitle
/// turns into a warning line when an option inside needs a look, so folding hides nothing urgent.
struct AdminOptionsFold<Content: View>: View {
    @Binding var open: Bool
    let attention: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        let _ = Fluidez.hit("AdminOptionsFold")
        VStack(spacing: 12) {
            Button {
                withAnimation(Motion.slide) { open.toggle() }
            } label: {
                header
            }
            .buttonStyle(CardPressStyle())
            .accessibilityElement(children: .combine)
            .accessibilityValue(open ? "Abiertas" : "Cerradas")
            if open {
                VStack(spacing: 12) { content() }
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Image(systemName: "slider.horizontal.3")
                .font(.system(size: 15))
                .foregroundStyle(BS.accent)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
            VStack(alignment: .leading, spacing: 2) {
                Text(AdminOptionsCopy.title)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                Text(attention ?? AdminOptionsCopy.subtitle)
                    .font(.bsBody(13))
                    .foregroundStyle(attention == nil ? BS.inkDim : BS.warning)
            }
            Spacer(minLength: 4)
            Image(systemName: "chevron.down")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(BS.inkDim)
                .rotationEffect(.degrees(open ? 180 : 0))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
        .contentShape(Rectangle())
    }
}

// MARK: The list

struct AdminProposalList<Accessory: View>: View {
    let proposals: AppModel.AdminProposals
    @Binding var filter: AdminFilter
    let open: (String) -> Void
    let retry: () -> Void
    /// The «Aprobadas» history, drawn under the upcoming approved ones (nil: not shown).
    var history: ApprovedHistory? = nil
    var loadOlder: () -> Void = {}
    var openArchived: (AdminProposal) -> Void = { _ in }
    /// Drawn under the title, above the queue (the tab's «Servicios sin publicar» and its folded options).
    @ViewBuilder var accessory: () -> Accessory

    var body: some View {
        let _ = Fluidez.hit("AdminProposalList")
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("ADMIN")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text("PROPUESTAS")
                    .font(.bsDisplay(28))
                    .tracking(0.56)
                    .foregroundStyle(BS.ink)
            }
            .besidePageTools()
            .padding(.top, 8)
            accessory()
            switch proposals {
            case .idle, .loading:
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                QuietState("Revisar propuestas es para los admins.", .closed)
            case .failed(let message):
                QuietState(message, .failed, run: retry)
            case .loaded(let list):
                BrandSegments(
                    segments: AdminFilter.allCases.map { f in
                        BrandSegments<AdminFilter>.Segment(value: f, label: f.label, count: queueCount(f, list))
                    },
                    selection: $filter
                )
                let shown = list.filter { $0.status == filter.status.rawValue }
                if shown.isEmpty {
                    QuietState(filter.empty)
                } else {
                    VStack(spacing: 12) {
                        ForEach(shown) { proposal in
                            Button { open(proposal.id) } label: { AdminProposalRow(proposal: proposal) }
                                .buttonStyle(CardPressStyle())
                        }
                    }
                }
                if filter == .approved, let history {
                    ApprovedHistorySection(history: history, open: openArchived, loadOlder: loadOlder)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 32)
        .animation(Motion.slide, value: filter)
    }

    /// The queue's counts only: an approved or draft count would read as work to do.
    private func queueCount(_ f: AdminFilter, _ list: [AdminProposal]) -> Int? {
        guard f == .pending || f == .changesRequested else { return nil }
        return list.filter { $0.status == f.status.rawValue }.count
    }
}

extension AdminProposalList where Accessory == EmptyView {
    init(proposals: AppModel.AdminProposals, filter: Binding<AdminFilter>, open: @escaping (String) -> Void, retry: @escaping () -> Void) {
        self.init(proposals: proposals, filter: filter, open: open, retry: retry) { EmptyView() }
    }
}

struct AdminProposalRow: View {
    let proposal: AdminProposal

    var body: some View {
        let _ = Fluidez.hit("AdminProposalRow")
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: proposal.service.date, tone: ServiceTone(proposal.service.kind))
            VStack(alignment: .leading, spacing: 6) {
                Text(proposal.service.title.uppercased())
                    .font(.bsDisplay(18))
                    .tracking(0.36)
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                Text(proposal.leadName ?? "Sin líder")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                HStack(spacing: 8) {
                    StatusChip(status: proposal.proposalStatus)
                    Label("\(proposal.songs.count)", systemImage: "music.note")
                        .font(.bsLabel(12))
                        .foregroundStyle(BS.inkDim)
                        .accessibilityLabel("\(proposal.songs.count) canciones")
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(BS.inkDim)
                .padding(.top, 6)
        }
        .padding(.vertical, 14)
        .padding(.leading, 16)
        .padding(.trailing, 14)
        .cardSurface(tone: ServiceTone(proposal.service.kind))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The detail

struct AdminProposalDetail: View {
    @Environment(AppModel.self) private var model
    let proposalId: String
    @State private var state: ProposalReviewState?
    @State private var sheet: DecisionSheet?
    @State private var note: String?
    @State private var decisions = 0
    /// Reloads in flight (a counter: back-to-back messages each start one, and the decisions must
    /// wait for the last).
    @State private var reloads = 0
    private var reloading: Bool { reloads > 0 }
    /// A note typed into a sheet that closed without sending (the proposal moved): offered again.
    @State private var keptNotes: [ProposalAction: String] = [:]

    struct DecisionSheet: Identifiable {
        let action: ProposalAction
        /// The revision on screen when it opened: the decision is sent only on that one.
        let openedRev: String
        var id: String { action.rawValue }
    }

    var body: some View {
        let _ = Fluidez.hit("AdminProposalDetail")
        ScrollView {
            if let binding = Binding($state) {
                AdminProposalContent(
                    state: binding,
                    covers: covers,
                    note: note,
                    reloading: reloading,
                    decide: { action in
                        note = nil
                        sheet = DecisionSheet(action: action, openedRev: binding.wrappedValue.heldRev)
                    },
                    reload: { Task { await reload() } },
                    postMessage: postMessage,
                    verifyThread: verifyThread,
                    published: published(binding.wrappedValue.proposal)
                )
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            } else {
                Text("Esta propuesta ya no está en la lista.")
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .padding(32)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Propuesta")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable { await reload() }
        .haptic(.done, trigger: decisions)
        .task {
            if state == nil, case .loaded(let list) = model.adminProposals,
               let row = list.first(where: { $0.id == proposalId }) {
                state = ProposalReviewState(proposal: row)
                state?.passOver(read: model.adminProposalsLanded)
            }
            // The covers come from the Biblioteca the phone already keeps (refused outside
            // Alabanza: the rows then show a note instead).
            await model.loadCatalogue()
        }
        // Every list read lands here, whatever started it (a pull, the return to the app): the
        // state decides whether the content changed under the admin.
        .onChange(of: model.adminProposals) { _, _ in land() }
        .sheet(item: $sheet) { open in
            DecisionSheetView(
                action: open.action,
                proposal: state?.proposal,
                initialText: keptNotes[open.action] ?? "",
                published: published(state?.proposal),
                confirm: { text in await decide(open, notes: text) }
            )
            .presentationDetents(open.action == .approve ? [.large] : [.medium, .large])
        }
    }

    private func published(_ proposal: AdminProposal?) -> Bool? {
        guard let proposal else { return nil }
        return model.isPublished(serviceId: proposal.serviceId, date: proposal.service.date)
    }

    private var covers: [String: String] {
        guard case .loaded(let songs) = model.catalogue else { return [:] }
        var map: [String: String] = [:]
        for song in songs { if let cover = song.cover { map[song.id] = cover } }
        return map
    }

    /// A list read, then that read applied here if it landed.
    private func reload() async {
        reloads += 1
        await model.loadAdminProposals()
        reloads -= 1
        land()
    }

    /// Applies the model's list when it comes from a read newer than the last one applied here
    /// (`ProposalReviewState.land`). A read refused while a decision or a message is in flight is
    /// applied when the flight ends, which calls this again.
    @discardableResult
    private func land() -> Bool {
        guard case .loaded(let rows) = model.adminProposals else { return false }
        return state?.land(rows, read: model.adminProposalsLanded) == true
    }

    private func passOverReadsSoFar() { state?.passOver(read: model.adminProposalsLanded) }

    /// What the sheet does next: close, or stay open saying why.
    private func decide(_ open: DecisionSheet, notes: String) async -> DecisionSheetView.Next {
        guard var current = state else { return .close }
        switch current.beginDecision(open.action, openedRev: open.openedRev) {
        case .busy:
            return .stay(nil)
        case .moved:
            keptNotes[open.action] = notes
            note = "La propuesta cambió. Revísala de nuevo."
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
                passOverReadsSoFar()
                // Inicio's setlist just changed; and the line below needs to know whether anyone sees the service.
                if open.action == .approve { await model.loadServices() }
                note = ProposalDecisionOutcome.doneText(answer, action: open.action, published: published(state?.proposal))
                await reload()
                return .close
            case .conflict, .blocked:
                // Locked: only a read started after this answer (`Recargar`) clears it.
                keptNotes[open.action] = notes
                note = nil
                passOverReadsSoFar()
                return .close
            case .forbidden:
                note = "Ya no puedes revisar propuestas."
                land()
                return .close
            case .refused:
                note = "Esta propuesta ya no existe."
                await reload()
                return .close
            case .invalid:
                keptNotes[open.action] = notes
                land()
                return .stay("No se pudo procesar. Revisa la nota.")
            case .failed:
                // A repeated identical decision is a no-write replay on the server: retrying is safe.
                keptNotes[open.action] = notes
                land()
                return .stay("No se pudo confirmar. Recarga para ver si quedó, o intenta de nuevo.")
            case .notSent:
                return .stay(nil)
            }
        }
    }

    /// A list read, and this proposal's conversation from it when the read landed; nil otherwise.
    /// What it read lands on the detail as any list read does.
    private func verifyThread() async -> [ThreadMessage]? {
        let before = model.adminProposalsLanded
        await model.loadAdminProposals()
        guard model.adminProposalsLanded > before, case .loaded(let rows) = model.adminProposals,
              let row = rows.first(where: { $0.id == proposalId }) else { return nil }
        // Only a read that landed on the detail counts (one refused during a decision does not:
        // the thread on screen would not show what the check found).
        guard land() || state?.appliedRead == model.adminProposalsLanded else { return nil }
        return row.conversation
    }

    private func postMessage(_ text: String) async -> ProposalMessageOutcome {
        guard let id = state?.beginMessage() else { return .notSent }
        let outcome = await model.postAdminProposalMessage(proposalId: id, body: text)
        if case .posted(let answer) = outcome {
            state?.finishMessage(proposalId: id, observedRev: answer.observedRev, messages: answer.messages)
            passOverReadsSoFar()
            // Content and revision arrive together only from a list read (spec D4). It runs after
            // the answer goes back, so the composer clears at once and nothing typed during the
            // read is erased; decisions wait for it (`reloading`).
            Task { await reload() }
        } else {
            state?.endMessage()
            land()
        }
        return outcome
    }
}

struct AdminProposalContent: View {
    @Binding var state: ProposalReviewState
    let covers: [String: String]
    let note: String?
    let reloading: Bool
    let decide: (ProposalAction) -> Void
    let reload: () -> Void
    let postMessage: (String) async -> ProposalMessageOutcome
    /// Reads the conversation again after a message's answer was lost (`ConversationThread`).
    let verifyThread: () async -> [ThreadMessage]?
    /// Whether the team already sees this service; nil when the app cannot tell.
    var published: Bool? = nil

    private var proposal: AdminProposal { state.proposal }

    var body: some View {
        let _ = Fluidez.hit("AdminProposalContent")
        VStack(alignment: .leading, spacing: 20) {
            headCard
            if state.gone {
                banner("Esta propuesta ya no está en la lista.", symbol: "tray")
            }
            if !state.changeSeen { changedBanner }
            if state.locked { lockedBanner }
            if let note { banner(note, symbol: "info.circle") }
            songsCard
            if let pastor = proposal.pastorMessage {
                VStack(alignment: .leading, spacing: 6) {
                    NoteBox(title: "Mensaje del pastor", text: pastor, symbol: "megaphone", pastor: true)
                    if !state.archived {
                        Text("Al aprobar, pasa al servicio si el servicio no tiene uno.")
                            .font(.bsBody(12))
                            .foregroundStyle(BS.inkDim)
                            .padding(.leading, 44)
                    }
                }
            }
            if let team = proposal.teamNotes {
                NoteBox(title: "Mensaje para el equipo", text: team, symbol: "text.bubble", pastor: false)
            }
            if !proposal.conversation.isEmpty || proposal.threadOpen { conversationCard }
            if !state.gone && !state.archived { actions }
        }
        .padding(.top, 8)
    }

    // MARK: Head

    private var headCard: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: proposal.service.date, tone: ServiceTone(proposal.service.kind))
            VStack(alignment: .leading, spacing: 8) {
                Text("PROPUESTA DE SETLIST")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text(proposal.service.title.uppercased())
                    .font(.bsDisplay(22))
                    .tracking(0.44)
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                StatusChip(status: proposal.proposalStatus)
                if let lead = proposal.leadName {
                    Label(lead, systemImage: "music.mic")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
                if !proposal.coLeads.isEmpty {
                    Label("También la editan \(joinNames(proposal.coLeads))", systemImage: "person.2")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .cardSurface(tone: ServiceTone(proposal.service.kind))
        .accessibilityElement(children: .combine)
    }

    // MARK: Banners

    private var changedBanner: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("La propuesta cambió", systemImage: "arrow.triangle.2.circlepath")
                .font(.bsBody(15, .semibold))
            Text("Revisa las canciones y notas antes de decidir.")
                .font(.bsBody(14))
            Button("Ya la revisé") {
                withAnimation(Motion.move) { state.acknowledgeChange() }
            }
            .buttonStyle(WordButtonStyle())
            .font(.bsBody(15, .semibold))
        }
        .foregroundStyle(BS.warning)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
    }

    private var lockedBanner: some View {
        let blocked = state.lockReason == .blocked
        return VStack(alignment: .leading, spacing: 10) {
            Label(blocked ? "No se pudo decidir" : "Propuesta actualizada", systemImage: blocked ? "exclamationmark.triangle" : "arrow.triangle.2.circlepath")
                .font(.bsBody(15, .semibold))
            Text(blocked
                 ? "Esta propuesta tiene un problema que hay que arreglar desde la web."
                 : "Cambió mientras la revisabas. Recarga y vuelve a revisar.")
                .font(.bsBody(14))
            Button(reloading ? "Recargando…" : "Recargar", action: reload)
                .buttonStyle(WordButtonStyle())
                .font(.bsBody(15, .semibold))
                .disabled(reloading || !state.canApply)
                .staysBright(reloading)
        }
        .foregroundStyle(BS.warning)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
    }

    private func banner(_ text: String, symbol: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
            Text(text).font(.bsBody(14))
            Spacer(minLength: 0)
        }
        .foregroundStyle(BS.accent)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
    }

    // MARK: Songs

    private var songsCard: some View {
        let tags = proposal.songs.map(\.medleyTag)
        return VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Canciones", count: proposal.songs.isEmpty ? nil : proposal.songs.count)
            if proposal.songs.isEmpty {
                Text("Esta propuesta no tiene canciones.")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 20)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(proposal.songs.enumerated()), id: \.offset) { index, song in
                        if index > 0 && MedleyTags.linked(tags, at: index - 1) {
                            MedleyLink(linked: true, editable: false, toggle: {})
                        } else if index > 0 {
                            Spacer().frame(height: 8)
                        }
                        ProposalSongRow(
                            number: index + 1,
                            song: DraftSong(song),
                            cover: covers[song.songId],
                            approved: true,
                            setKey: { _ in }
                        )
                    }
                }
            }
        }
    }

    // MARK: Conversation

    private var conversationCard: some View {
        ConversationThread(
            messages: proposal.conversation,
            canCompose: proposal.threadOpen && !state.gone && !state.archived,
            canPostNow: state.canPost,
            hint: "Lo ven el líder y los admins.",
            post: postMessage,
            verify: verifyThread
        )
        .padding(16)
        .cardSurface()
    }

    // MARK: Actions

    @ViewBuilder
    private var actions: some View {
        switch state.status {
        case .pending, .changesRequested:
            VStack(spacing: 10) {
                Button { decide(.approve) } label: {
                    if state.deciding { ProgressView().tint(BS.onBrand) } else { Text("Aprobar") }
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(reloading || !state.canDecide(.approve))
                .staysBright(state.deciding)
                if proposal.songs.isEmpty {
                    Text("Sin canciones no se puede aprobar.")
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
                Button("Pedir cambios") { decide(.requestChanges) }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .disabled(reloading || !state.canDecide(.requestChanges))
            }
        case .approved:
            VStack(alignment: .leading, spacing: 10) {
                Label(ProposalDecisionOutcome.approvedText(published: published), systemImage: published == false ? "pencil.circle" : "checkmark.seal.fill")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(published == false ? BS.warning : BS.positive)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Reabrir para ajustes") { decide(.reopen) }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 44)
                    .disabled(reloading || !state.canDecide(.reopen))
            }
        case .draft:
            Text("El líder todavía no la envía.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkDim)
        case nil:
            EmptyView()
        }
    }
}

extension DraftSong {
    /// A proposal's song as the read-only row draws it.
    init(_ song: AdminProposal.Song) {
        self.init(
            songId: song.songId, title: song.title, author: song.author, key: song.key,
            playKey: song.playKey, medleyTag: song.medleyTag, previousKeys: []
        )
    }
}

// MARK: Decision sheets

/// «Aprobar» shows the songs it publishes and what happens; «Pedir cambios» needs a note;
/// «Reabrir» takes an optional one. The sheet closes when the detail says so.
struct DecisionSheetView: View {
    enum Next: Equatable {
        case close
        /// Stay open, saying why (nil: say nothing).
        case stay(String?)
    }

    @Environment(\.dismiss) private var dismiss
    let action: ProposalAction
    let proposal: AdminProposal?
    /// Whether the team already sees the service; nil when the app cannot tell.
    let published: Bool?
    let confirm: (String) async -> Next
    @State private var text: String
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    init(
        action: ProposalAction, proposal: AdminProposal?, initialText: String = "", published: Bool? = nil,
        confirm: @escaping (String) async -> Next
    ) {
        self.action = action
        self.proposal = proposal
        self.published = published
        self.confirm = confirm
        _text = State(initialValue: initialText)
    }

    private var title: String {
        switch action {
        case .approve: published == false ? "¿Aprobar este setlist?" : "¿Aprobar y publicar este setlist?"
        case .requestChanges: "Pedir cambios"
        case .reopen: "Reabrir para ajustes"
        }
    }

    private var canConfirm: Bool {
        guard !sending, ProposalLimits.fits(text) else { return false }
        if action == .requestChanges { return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return true
    }

    var body: some View {
        let _ = Fluidez.hit("DecisionSheetView")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(title)
                        .font(.bsDisplay(22))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if action == .approve, let proposal {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(proposal.songs.enumerated()), id: \.offset) { index, song in
                                HStack(spacing: 10) {
                                    Text("\(index + 1)")
                                        .font(.bsLabel(13))
                                        .foregroundStyle(BS.inkDim)
                                        .frame(width: 22, alignment: .trailing)
                                    Text(song.title)
                                        .font(.bsBody(15, .semibold))
                                        .foregroundStyle(BS.ink)
                                        .lineLimit(1)
                                    Spacer(minLength: 6)
                                    Text(song.playKey.isEmpty ? "—" : Transpose.shown(song.playKey))
                                        .font(.bsLabel(14))
                                        .foregroundStyle(BS.key)
                                }
                            }
                        }
                        .padding(14)
                        .cardSurface()
                        Text("El setlist del servicio se reemplaza por esta propuesta y se avisa al líder y a quienes editaron la propuesta. "
                            + (published == false
                                ? "El servicio sigue en borrador: el equipo lo ve cuando lo publiques."
                                : "Si el servicio está publicado, el equipo recibe el aviso del setlist."))
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                    } else {
                        TextField(
                            action == .requestChanges ? "Explica qué debe cambiar el líder…" : "¿Qué debe ajustarse? (opcional)",
                            text: $text, axis: .vertical
                        )
                        .lineLimit(3...8)
                        .font(.bsBody(16))
                        .foregroundStyle(BS.ink)
                        .focused($focused)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.ink.opacity(0.05)))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                        Text(ProposalLimits.fits(text)
                             ? "El líder lo ve en la conversación y recibe un aviso."
                             : "Una nota puede tener hasta \(ProposalLimits.notesMax) caracteres.")
                            .font(.bsBody(12))
                            .foregroundStyle(ProposalLimits.fits(text) ? BS.inkDim : BS.warning)
                    }
                    if let problem {
                        Label(problem, systemImage: "exclamationmark.triangle")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.warning)
                    }
                    Button {
                        Task {
                            sending = true
                            problem = nil
                            let next = await confirm(text)
                            sending = false
                            switch next {
                            case .close: dismiss()
                            case .stay(let why): problem = why
                            }
                        }
                    } label: {
                        if sending { ProgressView().tint(BS.onBrand) } else { Text(confirmLabel) }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(!canConfirm)
                    .staysBright(sending)
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }.disabled(sending)
                }
            }
            .onAppear { if action != .approve { focused = true } }
        }
        .interactiveDismissDisabled(sending)
    }

    private var confirmLabel: String {
        switch action {
        case .approve: "Aprobar"
        case .requestChanges: "Enviar"
        case .reopen: "Reabrir"
        }
    }
}

// MARK: «Aprobadas» history (Frank, 2026-12-01)

/// The approved proposals of past services under «Aprobadas», a month at a time, newest first.
struct ApprovedHistorySection: View {
    let history: ApprovedHistory
    let open: (AdminProposal) -> Void
    let loadOlder: () -> Void

    var body: some View {
        let _ = Fluidez.hit("ApprovedHistorySection")
        VStack(alignment: .leading, spacing: 14) {
            Text("ANTERIORES")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
                .padding(.top, 10)
            ForEach(history.months) { month in
                VStack(alignment: .leading, spacing: 10) {
                    Text(month.title)
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.inkMuted)
                    if month.proposals.isEmpty {
                        Text("Ninguna aprobada.")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkDim)
                    } else {
                        ForEach(month.proposals) { proposal in
                            Button { open(proposal) } label: { AdminProposalRow(proposal: proposal) }
                                .buttonStyle(CardPressStyle())
                        }
                    }
                }
            }
            if history.loading != nil {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 8)
            } else if let failed = history.failed {
                VStack(spacing: 10) {
                    Text(failed.isEmpty ? "No se pudo cargar." : failed)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .multilineTextAlignment(.center)
                    Button("Intentar de nuevo", action: loadOlder)
                        .buttonStyle(WordButtonStyle())
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                }
                .frame(maxWidth: .infinity)
            } else if history.canLoadOlder {
                Button(action: loadOlder) {
                    Label(history.olderLabel, systemImage: "clock.arrow.circlepath")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(PressStyle())
            }
        }
    }
}

/// A past service's proposal, opened from the history: its songs, notes and conversation, for
/// reference only. Nothing on it decides or writes (`ProposalReviewState.archived`).
struct ArchivedProposalDetail: View {
    @Environment(AppModel.self) private var model
    @State private var state: ProposalReviewState

    init(proposal: AdminProposal) {
        _state = State(initialValue: ProposalReviewState(proposal: proposal, archived: true))
    }

    var body: some View {
        let _ = Fluidez.hit("ArchivedProposalDetail")
        ScrollView {
            AdminProposalContent(
                state: $state,
                covers: covers,
                note: "Este servicio ya pasó: la propuesta queda solo para consulta.",
                reloading: false,
                decide: { _ in },
                reload: {},
                postMessage: { _ in .notSent },
                verifyThread: { nil }
            )
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Propuesta")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .task { await model.loadCatalogue() }
    }

    private var covers: [String: String] {
        guard case .loaded(let songs) = model.catalogue else { return [:] }
        var map: [String: String] = [:]
        for song in songs { if let cover = song.cover { map[song.id] = cover } }
        return map
    }
}

/// The navigation value for an archived proposal: one row, identified by its id.
struct ArchivedOpen: Hashable {
    let proposal: AdminProposal

    static func == (a: ArchivedOpen, b: ArchivedOpen) -> Bool { a.proposal.id == b.proposal.id }
    func hash(into hasher: inout Hasher) { hasher.combine(proposal.id) }
}

