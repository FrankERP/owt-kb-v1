import SwiftUI

// «Planear Kids» on the iPhone (ADR-0091 K2, spec D6): the web's `/kids/admin` in three sections — «Domingos» (the
// month's Sundays with the generator, «Otra opción», the bench «Falta colocar» and a seat picker that lists every pair
// of the pool, blocked ones included with their reason), «Parejas» (create, edit, retire) and «Disponibilidad» (a
// manager marks a volunteer's days). Nothing reaches the server until «Guardar» or «Publicar»; the view's facts come
// from `KidsPlannerViewBuilder`, the web's own `buildPlannerView` in Swift.

enum KidsSection: Hashable { case sundays, pairs, availability }

/// The seat the picker is showing.
struct KidsPick: Identifiable, Equatable {
    let date: String
    let seat: KidsSeat
    var id: String { "\(date)-\(seat.rawValue)" }
}

/// The pair sheet: a new pair, or a stored one.
enum KidsPairSheetItem: Identifiable {
    case new
    case edit(KidsWirePair)

    var id: String {
        switch self {
        case .new: "new"
        case .edit(let pair): pair.id
        }
    }
}

/// What a «¿Salir sin guardar?» answer leads to.
enum KidsLeave: Equatable {
    case close
    case month(String)
    case section(KidsSection)
}

struct KidsPlannerScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    /// The tab's root (a Kids manager who is not a volunteer, D0): the top bar instead of a way back.
    let root: Bool
    let me: Me
    let profile: () -> Void
    /// The door said this account no longer plans Kids (D5).
    let lostAccess: () -> Void
    @State private var controller = KidsPlannerController()
    @State private var section: KidsSection = .sundays
    @State private var picking: KidsPick?
    @State private var pairSheet: KidsPairSheetItem?
    @State private var confirmPublished = false
    /// The Sunday to publish: its sheet asks, publishes and says how it ended.
    @State private var publishing: KidsPublishDay?
    /// The Sunday to take back, waiting for a yes.
    @State private var takingBack: String?
    @State private var leaving: KidsLeave?
    /// «Disponibilidad»: the volunteer on screen, their days and the month shown.
    @State private var away: KidsAwayEdit?
    @State private var awayMonth = String(JovenesController.cdmxDay(Date()).prefix(7))
    @State private var awayMessage: String?
    @State private var awaySaving = false
    @State private var left = false

    private var sundaysDirty: Bool { controller.board?.isDirty ?? false }
    private var awayDirty: Bool { away?.isDirty ?? false }

    var body: some View {
        let _ = Fluidez.hit("KidsPlannerScreen")
        ScrollView {
            if root { PageToolsRow() }
            KidsPlannerContent(
                phase: controller.phase,
                board: controller.board,
                reloadFailed: controller.reloadFailed,
                moving: controller.moving,
                generating: controller.generating,
                saving: controller.saving,
                publishing: controller.publishing,
                message: controller.message,
                section: Binding(get: { section }, set: { changeSection($0) }),
                availability: AnyView(availabilitySection),
                act: act
            )
        }
        .background(BS.base.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        .refreshable { if !sundaysDirty { await controller.show(month: controller.month) } }
        .toolbar(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .top, spacing: 0) {
            if root { TopBar(me: me, profile: profile) } else { backBar }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if section == .sundays, let board = controller.board, board.isDirty {
                saveBar(board).liftsToast()
            }
        }
        .sheet(item: $picking) { pick in pickerSheet(pick) }
        .sheet(item: $pairSheet) { item in
            if let board = controller.board {
                KidsPairSheet(controller: controller, body: board.body, item: item)
            }
        }
        .confirmationDialog(
            KidsCopy.publishedWarning(controller.board?.dirtyPublished.count ?? 0),
            isPresented: $confirmPublished,
            titleVisibility: .visible
        ) {
            Button("Guardar") { Task { await controller.save() } }
            Button("Cancelar", role: .cancel) {}
        }
        .sheet(item: $publishing) { day in
            KidsPublishSheet(controller: controller, date: day.date)
        }
        .modifier(KidsTakeBackDialog(date: $takingBack) { date in
            Task {
                if case .landed = await controller.publish(date: date, next: false) { model.toast = .good(KidsCopy.takenBack) }
            }
        })
        .confirmationDialog(
            KidsCopy.leave,
            isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
            titleVisibility: .visible
        ) {
            Button("Descartar cambios", role: .destructive) { leave() }
            Button("Seguir editando", role: .cancel) { leaving = nil }
        }
        .task {
            controller.attach(.live(model))
            await controller.loadIfNeeded()
        }
        .onChange(of: controller.phase) { _, phase in
            if phase == .noAccess { lose() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await controller.refreshIfStale() } }
        }
    }

    // MARK: Chrome

    private var backBar: some View {
        HStack {
            PageCornerButton.back { close() }
            Spacer()
        }
        .answersBack { close() }
        .padding(.horizontal, 12)
        .padding(.top, 2)
    }

    private func saveBar(_ board: KidsBoard) -> some View {
        VStack(spacing: 0) {
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
            Button {
                if board.dirtyPublished.isEmpty { Task { await controller.save() } } else { confirmPublished = true }
            } label: {
                if controller.saving { ProgressView().tint(BS.onBrand) } else { Text("Guardar (\(board.dirtyDates.count))") }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(controller.busy)
            .staysBright(controller.saving)
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
        }
        .background(BS.base.opacity(0.45).background(.ultraThinMaterial).ignoresSafeArea(edges: .bottom))
    }

    private func close() {
        if sundaysDirty || awayDirty { leaving = .close } else { dismiss() }
    }

    private func changeSection(_ next: KidsSection) {
        if section == .availability, next != .availability, awayDirty { leaving = .section(next); return }
        section = next
    }

    private func leave() {
        guard let leaving else { return }
        self.leaving = nil
        switch leaving {
        case .close:
            dismiss()
        case .month(let month):
            Task { await controller.show(month: month) }
        case .section(let next):
            if let edit = away { away = KidsAwayEdit(token: edit.token, away: Array(edit.stored)) }
            section = next
        }
    }

    private func lose() {
        guard !left else { return }
        left = true
        model.toast = .bad(KidsCopy.lostAccess)
        lostAccess()
        if !root { dismiss() }
    }

    // MARK: Actions

    private func act(_ action: KidsPlannerContent.Action) {
        switch action {
        case .month(let month):
            if sundaysDirty { leaving = .month(month) } else { Task { await controller.show(month: month) } }
        case .retry:
            Task { await controller.retry() }
        case .generate(let fresh):
            Task { await controller.generate(fresh: fresh) }
        case .seat(let date, let seat):
            picking = KidsPick(date: date, seat: seat)
        case .publish(let date, let next):
            if next { publishing = KidsPublishDay(date: date) } else { takingBack = date }
        case .newPair:
            pairSheet = .new
        case .editPair(let pair):
            pairSheet = .edit(pair)
        }
    }

    @ViewBuilder
    private func pickerSheet(_ pick: KidsPick) -> some View {
        if let board = controller.board {
            let view = board.view
            if let seatView = view.seat(pick.date, pick.seat) {
                KidsSeatPickerSheet(
                    seatView: seatView,
                    dateLabel: KidsCopy.sunday(pick.date),
                    monthLoad: view.monthLoad,
                    assignedName: seatView.assignedPairId.map(board.pairName),
                    choose: { pairId in
                        controller.choose(date: pick.date, seat: pick.seat, pairId: pairId)
                        picking = nil
                    }
                )
            }
        }
    }

    // MARK: Disponibilidad

    @ViewBuilder
    private var availabilitySection: some View {
        if let board = controller.board {
            KidsAvailabilitySection(
                people: board.body.people,
                today: board.body.today,
                edit: away,
                month: $awayMonth,
                message: awayMessage,
                saving: awaySaving,
                pick: { token in
                    guard let person = board.body.person(token) else { return }
                    away = KidsAwayEdit(token: token, away: person.away)
                    awayMessage = nil
                },
                toggle: { date in
                    away?.toggle(date)
                    awayMessage = nil
                },
                save: { Task { await saveAway(board) } }
            )
        }
    }

    private func saveAway(_ board: KidsBoard) async {
        guard let edit = away, !awaySaving else { return }
        awaySaving = true
        defer { awaySaving = false }
        let name = board.body.person(edit.token)?.name ?? "esta persona"
        let answer = await controller.saveAway(edit, name: name)
        awayMessage = answer.message
        // Saved, or `busy` (the person's days as they stand now, read again; the person marks again, D5).
        if let days = answer.away, away?.token == edit.token { away?.landed(days) }
    }
}

// MARK: The content

/// The planner's content (the web's page under the navbar), apart from the controller so a test can draw it.
struct KidsPlannerContent: View {
    enum Action {
        case month(String)
        case retry
        case generate(fresh: Bool)
        case seat(date: String, seat: KidsSeat)
        case publish(date: String, next: Bool)
        case newPair
        case editPair(KidsWirePair)
    }

    let phase: KidsPlannerController.Phase
    let board: KidsBoard?
    var reloadFailed = false
    var moving = false
    var generating = false
    var saving = false
    var publishing: String?
    var message: String?
    @Binding var section: KidsSection
    /// «Disponibilidad», which holds its own edit; nil draws nothing there (a test of the other sections).
    var availability: AnyView?
    let act: (Action) -> Void

    private var busy: Bool { moving || generating || saving || publishing != nil }

    var body: some View {
        let _ = Fluidez.hit("KidsPlannerContent")
        VStack(alignment: .leading, spacing: 0) {
            switch phase {
            case .loading:
                Text("Planear Kids")
                    .font(.bsDisplay(46, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .padding(.top, 8)
                ServicesSkeleton(title: "Domingos", whole: false).accessibilityLabel("Cargando el mes")
            case .noAccess:
                QuietState(KidsCopy.lostAccess, .closed)
            case .failed:
                VStack(alignment: .leading, spacing: 16) {
                    Text("Planear Kids")
                        .font(.bsDisplay(46, relativeTo: .largeTitle))
                        .bigTitle()
                        .foregroundStyle(BS.ink)
                        .padding(.top, 8)
                    QuietState(KidsCopy.monthFailed, .failed) { act(.retry) }
                }
            case .loaded:
                if let board { loaded(board) }
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
    }

    @ViewBuilder
    private func loaded(_ board: KidsBoard) -> some View {
        let view = board.view
        header(board)
        if reloadFailed {
            HStack(spacing: 10) {
                Image(systemName: "wifi.exclamationmark")
                Text(KidsCopy.monthFailed).font(.bsBody(14))
                Spacer(minLength: 0)
                Button("Reintentar") { act(.retry) }.buttonStyle(WordButtonStyle()).font(.bsBody(14, .semibold)).foregroundStyle(BS.accent)
            }
            .foregroundStyle(BS.warning)
            .padding(.top, 12)
        }
        BrandSegments<KidsSection>(
            segments: [
                .init(value: .sundays, label: "Domingos", count: board.dirtyDates.count),
                .init(value: .pairs, label: "Parejas"),
                .init(value: .availability, label: "Disponibilidad"),
            ],
            selection: $section
        )
        .padding(.top, 22)
        .accessibilityLabel("Sección")
        switch section {
        case .sundays: sundays(board, view)
        case .pairs: KidsPairsList(body: board.body, newPair: { act(.newPair) }, open: { act(.editPair($0)) })
        case .availability: availability
        }
    }

    private func header(_ board: KidsBoard) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .bottom, spacing: 12) {
                Text(KidsCopy.monthTitle(board.month))
                    .font(.bsDisplay(46, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if moving { ProgressView().padding(.bottom, 12) }
                round("chevron.left", label: "Mes anterior") { act(.month(KidsMonthGrid.shift(board.month, -1))) }
                round("chevron.right", label: "Mes siguiente") { act(.month(KidsMonthGrid.shift(board.month, 1))) }
            }
            .padding(.top, 8)
            Text("Planear Kids").font(.bsBody(17)).foregroundStyle(BS.inkMuted)
        }
    }

    private func round(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .background(Circle().fill(BS.ink.opacity(0.05)))
                .overlay(Circle().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .disabled(busy)
        .accessibilityLabel(label)
        .padding(.bottom, 4)
    }

    // MARK: Domingos

    @ViewBuilder
    private func sundays(_ board: KidsBoard, _ view: KidsPlannerView) -> some View {
        if board.sundays.isEmpty {
            QuietState(KidsCopy.noMonthSundays, .icon("calendar"))
        } else {
            HStack(spacing: 8) {
                Button { act(.generate(fresh: true)) } label: {
                    if generating { ProgressView() } else { Label("Generar mes", systemImage: "wand.and.stars") }
                }
                .buttonStyle(JovenesQuietStyle())
                .disabled(busy)
                .staysBright(generating)
                if board.option > 0 {
                    Button { act(.generate(fresh: false)) } label: { Text("Otra opción") }
                        .buttonStyle(JovenesQuietStyle())
                        .disabled(busy)
                    Text("OPCIÓN \(board.option)")
                        .font(.bsLabel(11))
                        .tracking(1.4)
                        .foregroundStyle(BS.inkDim)
                }
            }
            .padding(.top, 18)
            Text(KidsCopy.explain)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 10)
            if board.isDirty, !saving {
                Text(KidsCopy.unsaved)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.warning)
                    .padding(.top, 14)
            }
            if let message {
                plannerLine(message, tone: BS.negative).padding(.top, 12)
            }
            bench(view)
            VStack(spacing: 12) {
                ForEach(board.sundays, id: \.self) { date in
                    KidsPlannerSundayCard(
                        date: date,
                        board: board,
                        view: view,
                        busy: busy,
                        publishing: publishing == date,
                        openSeat: { act(.seat(date: date, seat: $0)) },
                        publish: { act(.publish(date: date, next: $0)) }
                    )
                }
            }
            .padding(.top, 20)
        }
    }

    /// «Falta colocar» per room (the web's bench), longest wait first, «le toca» on the first free pair.
    @ViewBuilder
    private func bench(_ view: KidsPlannerView) -> some View {
        SheetTitle(text: "Falta colocar", hairline: true)
            .padding(.top, 26)
        VStack(alignment: .leading, spacing: 14) {
            ForEach(KidsSeat.rooms, id: \.self) { room in
                let bench = view.bench(room)
                VStack(alignment: .leading, spacing: 8) {
                    Text(room.label.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
                    if bench.disponibles.isEmpty && bench.colocadas.isEmpty {
                        Text(KidsCopy.roomEmpty).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    } else if bench.disponibles.isEmpty {
                        Text(KidsCopy.allPlaced).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    } else {
                        FlowLayout(spacing: 8, lineSpacing: 8) {
                            ForEach(bench.disponibles, id: \.pairId) { entry in
                                KidsBenchChip(
                                    name: entry.name,
                                    wait: entry.weeksSinceLabel,
                                    note: entry.block.map(KidsLabels.block) ?? KidsLabels.absence(entry.unavailableSundays),
                                    blocked: entry.block != nil,
                                    nextUp: entry.nextUp
                                )
                            }
                        }
                    }
                    if !bench.colocadas.isEmpty {
                        Text("Ya en el mes: " + bench.colocadas.map(\.name).joined(separator: " · "))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .padding(.top, 12)
    }
}

/// A pair on the bench (the web's `PairChip`): the name, the wait, the reason or the absence count, «le toca».
struct KidsBenchChip: View {
    let name: String
    let wait: String
    let note: String?
    var blocked = false
    var nextUp = false

    var body: some View {
        let _ = Fluidez.hit("KidsBenchChip")
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Text(name).font(.bsBody(14, .semibold)).foregroundStyle(blocked ? BS.inkDim : BS.ink)
                if nextUp {
                    Text("Le toca").font(.bsLabel(12)).foregroundStyle(BS.accent)
                }
            }
            Text(wait).font(.bsLabel(10)).tracking(1).foregroundStyle(BS.inkDim)
            if let note {
                Text(note).font(.bsBody(12)).foregroundStyle(blocked ? BS.negative : BS.inkDim)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(blocked ? BS.ink.opacity(0.03) : BS.accent.opacity(0.08)))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(nextUp ? BS.accent : BS.ink.opacity(blocked ? 0.08 : 0.14), lineWidth: nextUp ? 1.5 : 1)
        )
        .accessibilityElement(children: .combine)
    }
}

/// The Sunday whose publish sheet is open.
struct KidsPublishDay: Identifiable, Equatable {
    let date: String
    var id: String { date }
}

/// «¿Publicar el domingo 13 de diciembre?»: who is on it and who hears about it, the button that publishes, and in
/// the same sheet how it ended.
private struct KidsPublishSheet: View {
    @Environment(\.dismiss) private var dismiss
    let controller: KidsPlannerController
    let date: String
    @State private var end: PublishedEnd?
    @State private var problem: String?

    private var waits: Bool { controller.publishing != nil }

    var body: some View {
        let _ = Fluidez.hit("KidsPublishSheet")
        Group {
            if let end {
                PublishedEndView(end: end) { dismiss() }
            } else {
                question
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        // The sheet stays while the answer is on its way: it is the one that tells it.
        .interactiveDismissDisabled(waits)
        // The planner closes when this account no longer plans Kids; its sheet goes with it.
        .onChange(of: controller.phase) { _, phase in if phase == .noAccess { dismiss() } }
    }

    private var question: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(KidsCopy.askPublish(date, next: true))
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 24)
                if let board = controller.board { seats(board) }
                Text(KidsCopy.publishNotice(date, next: true, today: JovenesController.cdmxDay(Date())))
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                if let problem { plannerLine(problem, tone: BS.negative) }
                Button { Task { await publish() } } label: {
                    SaveButtonLabel(title: "Publicar", working: "Publicando…", stage: waits ? .working : .idle)
                }
                .buttonStyle(BrandButtonStyle())
                .allowsHitTesting(!waits)
                .padding(.top, 8)
                Button("Cancelar") { dismiss() }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .opacity(waits ? 0 : 1)
                    .disabled(waits)
                    .accessibilityHidden(waits)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }

    private func seats(_ board: KidsBoard) -> some View {
        let placed = board.seats(date)
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(KidsSeat.allCases, id: \.self) { seat in
                if let pair = placed[seat.rawValue] {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(seat.label)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.inkDim)
                            .frame(width: 110, alignment: .leading)
                        Text(board.pairName(pair))
                            .font(.bsBody(15))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface(glow: BS.dayGlowKids)
    }

    private func publish() async {
        guard !waits else { return }
        problem = nil
        switch await controller.publish(date: date, next: true) {
        case .landed(let told): end = .kidsSunday(date, told: told)
        case .stays(let line): problem = line
        }
    }
}

private struct KidsTakeBackDialog: ViewModifier {
    @Binding var date: String?
    let confirm: (String) -> Void

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("KidsTakeBackDialog")
        content.confirmationDialog(
            date.map { KidsCopy.askPublish($0, next: false) } ?? "",
            isPresented: Binding(get: { date != nil }, set: { if !$0 { date = nil } }),
            titleVisibility: .visible,
            presenting: date
        ) { date in
            Button("Despublicar") { confirm(date) }
            Button("Cancelar", role: .cancel) {}
        } message: { date in
            Text(KidsCopy.publishNotice(date, next: false, today: JovenesController.cdmxDay(Date())))
        }
    }
}

/// One Sunday of the month (the web's `KidsSundayCards`): the state, «Publicar», the four seats to tap.
struct KidsPlannerSundayCard: View {
    let date: String
    let board: KidsBoard
    let view: KidsPlannerView
    let busy: Bool
    let publishing: Bool
    let openSeat: (KidsSeat) -> Void
    let publish: (Bool) -> Void

    var body: some View {
        let _ = Fluidez.hit("KidsPlannerSundayCard")
        let published = board.published(date)
        let filled = board.seats(date).count
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 10) {
                JovenesDateLeaf(date: date, color: BS.dayFillKids, scale: 0.8)
                VStack(alignment: .leading, spacing: 4) {
                    Text(KidsCopy.sunday(date)).font(.bsDisplay(22)).foregroundStyle(BS.ink)
                    HStack(spacing: 8) {
                        statePill(published)
                        if board.isDirty(date) {
                            Text("Sin guardar").font(.bsBody(13, .semibold)).foregroundStyle(BS.warning)
                        }
                    }
                }
                Spacer(minLength: 0)
                Button {
                    publish(!published)
                } label: {
                    if publishing { ProgressView() } else { Text(published ? "Despublicar" : "Publicar") }
                }
                .buttonStyle(JovenesQuietStyle())
                .disabled(busy || (!published && filled == 0))
                .staysBright(publishing)
                .accessibilityHint(!published && filled == 0 ? KidsCopy.publishFirst : "")
            }
            VStack(spacing: 8) {
                ForEach(KidsSeat.allCases, id: \.self) { seat in
                    seatRow(seat)
                }
            }
        }
        .padding(16)
        .cardSurface(glow: BS.dayGlowKids)
    }

    private func statePill(_ published: Bool) -> some View {
        let tone = published ? BS.positive : BS.inkDim
        return Text(published ? "Publicado" : "Borrador")
            .font(.bsBody(13, .semibold))
            .foregroundStyle(tone)
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(Capsule().fill(tone.opacity(0.10)))
    }

    private func seatRow(_ seat: KidsSeat) -> some View {
        let seatView = view.seat(date, seat)
        let assigned = seatView?.assignedPairId
        let option = assigned.flatMap { id in seatView?.options.first { $0.pairId == id } }
        let note = board.note(view, date: date, seat: seat)
        return Button { openSeat(seat) } label: {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(seat.label.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
                    if let assigned {
                        HStack(spacing: 6) {
                            if !(option?.worshipOverlap.isEmpty ?? true) {
                                Text("♪").foregroundStyle(BS.warning).accessibilityHidden(true)
                            }
                            Text(option?.name ?? board.pairName(assigned)).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                            if let wait = option?.weeksSinceLabel {
                                Text(wait).font(.bsLabel(10)).tracking(1).foregroundStyle(BS.inkDim)
                            }
                        }
                        if let overlap = option.flatMap({ KidsLabels.overlap($0.worshipOverlap) }) {
                            Text(overlap).font(.bsBody(12)).foregroundStyle(BS.warning)
                        }
                        if option == nil {
                            Text(KidsCopy.outOfRotation).font(.bsBody(12)).foregroundStyle(BS.inkDim)
                        } else if let block = option?.block {
                            Text(KidsLabels.block(block)).font(.bsBody(12)).foregroundStyle(BS.negative)
                        }
                    } else {
                        Text("Sin asignar").font(.bsBody(16)).italic().foregroundStyle(BS.inkDim)
                    }
                    if let note {
                        Text(note).font(.bsBody(12)).foregroundStyle(BS.negative)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(busy)
        .accessibilityLabel("\(seat.label): \(assigned.map(board.pairName) ?? "sin asignar"). Cambiar")
    }
}

// MARK: The seat picker (the web's `SeatPicker`)

struct KidsSeatPickerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let seatView: KidsSeatView
    let dateLabel: String
    let monthLoad: [String: Int]
    let assignedName: String?
    let choose: (String?) -> Void

    var body: some View {
        let _ = Fluidez.hit("KidsSeatPickerSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let reason = seatView.unfillableReason {
                        plannerLine(reason, tone: BS.negative).padding(.bottom, 4)
                    }
                    if seatView.assignedPairId != nil {
                        Button { choose(nil) } label: {
                            Text("Quitar \(assignedName ?? "la pareja") — dejar sin asignar")
                                .font(.bsBody(15))
                                .foregroundStyle(BS.negative)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .padding(.horizontal, 12)
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle())
                    }
                    if seatView.options.isEmpty {
                        Text(KidsCopy.roomEmpty)
                            .font(.bsBody(15))
                            .foregroundStyle(BS.inkDim)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 24)
                    }
                    let nextUp = seatView.nextUpId
                    ForEach(seatView.options, id: \.pairId) { option in
                        row(option, nextUp: option.pairId == nextUp)
                    }
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("\(seatView.seat.label) · \(dateLabel)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ option: KidsPairOption, nextUp: Bool) -> some View {
        let blocked = option.block != nil
        let assigned = option.pairId == seatView.assignedPairId
        return Button { choose(option.pairId) } label: {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text((assigned ? "✓ " : "") + option.name)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if let block = option.block {
                        Text(KidsLabels.block(block)).font(.bsBody(13)).foregroundStyle(BS.negative)
                    }
                    if !blocked, let overlap = KidsLabels.overlap(option.worshipOverlap) {
                        Text(overlap).font(.bsBody(13)).foregroundStyle(BS.warning)
                    }
                    if !blocked, let load = KidsLabels.load(monthLoad[option.pairId] ?? 0) {
                        Text(load).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(option.weeksSinceLabel).font(.bsLabel(12)).foregroundStyle(BS.inkDim)
                    if nextUp {
                        Text("Le toca").font(.bsLabel(12)).foregroundStyle(BS.accent)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(blocked ? BS.ink.opacity(0.03) : (assigned ? BS.accent.opacity(0.12) : BS.card))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(assigned ? BS.accent.opacity(0.5) : BS.ink.opacity(0.12), lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(blocked)
        .accessibilityAddTraits(assigned ? .isSelected : [])
    }
}

// MARK: Parejas (the web's `PairRoster`)

struct KidsPairsList: View {
    let body_: KidsPlannerBody
    let newPair: () -> Void
    let open: (KidsWirePair) -> Void

    init(body: KidsPlannerBody, newPair: @escaping () -> Void, open: @escaping (KidsWirePair) -> Void) {
        body_ = body
        self.newPair = newPair
        self.open = open
    }

    var body: some View {
        let _ = Fluidez.hit("KidsPairsList")
        VStack(alignment: .leading, spacing: 0) {
            Button(action: newPair) { Label("Nueva pareja", systemImage: "plus") }
                .buttonStyle(JovenesQuietStyle())
                .disabled(body_.people.count < 2)
                .padding(.top, 18)
            if body_.people.isEmpty {
                Text(KidsCopy.noPeople).font(.bsBody(14)).foregroundStyle(BS.inkDim).padding(.top, 10)
            }
            ForEach(KidsSeat.rooms, id: \.self) { room in
                let pairs = body_.pairs.filter { $0.room == room }.sorted { $0.order < $1.order }
                SheetTitle(text: "\(room.label) · \(KidsCopy.active(pairs.filter(\.active).count))", hairline: true)
                    .padding(.top, 28)
                    .padding(.bottom, 10)
                if pairs.isEmpty {
                    Text(KidsCopy.roomEmpty).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                } else {
                    VStack(spacing: 8) {
                        ForEach(pairs) { pair in
                            Button { open(pair) } label: { row(pair) }.buttonStyle(CardPressStyle())
                        }
                    }
                }
            }
        }
    }

    private func row(_ pair: KidsWirePair) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(pair.name).font(.bsBody(16, .semibold)).foregroundStyle(pair.active ? BS.ink : BS.inkDim)
                    if !pair.active {
                        Text("Retirada").font(.bsLabel(12)).foregroundStyle(BS.inkDim)
                    }
                }
                Text(pair.members.map { $0.flatMap { body_.person($0)?.name } ?? "—" }.joined(separator: " · "))
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.inkDim)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(pair.active ? BS.card : BS.ink.opacity(0.03)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
    }
}

/// A menu that picks one value, drawn as the planner's fields are.
struct KidsMenuField<Value: Hashable>: View {
    let label: String
    let current: String
    let options: [(value: Value, label: String, enabled: Bool)]
    var disabled = false
    let pick: (Value) -> Void

    var body: some View {
        let _ = Fluidez.hit("KidsMenuField")
        VStack(alignment: .leading, spacing: 6) {
            Text(label.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            Menu {
                ForEach(options.indices, id: \.self) { i in
                    Button(options[i].label) { pick(options[i].value) }.disabled(!options[i].enabled)
                }
            } label: {
                HStack {
                    Text(current).font(.bsBody(17)).foregroundStyle(BS.ink)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 13)).foregroundStyle(BS.inkDim)
                }
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                .contentShape(Rectangle())
            }
            .disabled(disabled)
            .accessibilityLabel("\(label): \(current)")
        }
    }
}

struct KidsPairSheet: View {
    @Environment(\.dismiss) private var dismiss
    let controller: KidsPlannerController
    let body_: KidsPlannerBody
    let stored: KidsWirePair?
    @State private var name: String
    @State private var room: KidsSeat
    @State private var first: String?
    @State private var second: String?
    /// The members the sheet opened with: only a change from these sends `members` (D4c).
    private let openedFirst: String?
    private let openedSecond: String?
    @State private var saving = false
    @State private var message: String?
    @State private var confirmRetire = false
    @State private var confirmDiscard = false

    init(controller: KidsPlannerController, body: KidsPlannerBody, item: KidsPairSheetItem) {
        self.controller = controller
        body_ = body
        switch item {
        case .new:
            stored = nil
            _name = State(initialValue: "")
            _room = State(initialValue: .chiquitos)
            _first = State(initialValue: nil)
            _second = State(initialValue: nil)
            openedFirst = nil
            openedSecond = nil
        case .edit(let pair):
            stored = pair
            _name = State(initialValue: pair.name)
            _room = State(initialValue: pair.room ?? .chiquitos)
            let a = pair.members.first ?? nil
            let b = pair.members.count > 1 ? pair.members[1] : nil
            _first = State(initialValue: a)
            _second = State(initialValue: b)
            openedFirst = a
            openedSecond = b
        }
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var membersChanged: Bool {
        guard stored != nil else { return true }
        return first != openedFirst || second != openedSecond
    }
    /// Only the fields that changed (D4c).
    private var patch: KidsPairPatchBody {
        guard let stored else { return KidsPairPatchBody() }
        var body = KidsPairPatchBody()
        if trimmed != stored.name { body.name = trimmed }
        if room != stored.room { body.room = room }
        if membersChanged, let first, let second { body.members = [first, second] }
        return body
    }
    private var dirty: Bool { stored == nil ? (!trimmed.isEmpty || first != nil || second != nil) : !patch.isEmpty || (membersChanged) }
    private var problem: String? {
        if trimmed.isEmpty { return "La pareja necesita un nombre." }
        if membersChanged {
            guard let first, let second, first != second else { return "Elige dos personas distintas de Oasis Kids." }
        }
        return nil
    }

    private func personName(_ token: String?) -> String {
        guard let token else { return stored == nil ? "— Elegir —" : "—" }
        return body_.person(token)?.name ?? "—"
    }

    var body: some View {
        let _ = Fluidez.hit("KidsPairSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    PlannerField(label: "Nombre", placeholder: "Anel y Luis", text: $name, limit: 80, disabled: saving)
                    KidsMenuField(
                        label: "Sala",
                        current: room.label,
                        options: KidsSeat.rooms.map { (value: $0, label: $0.label, enabled: true) },
                        disabled: saving
                    ) { room = $0 }
                    KidsMenuField(
                        label: "Integrante 1",
                        current: personName(first),
                        options: body_.people.map { (value: $0.token, label: $0.name, enabled: $0.token != second) },
                        disabled: saving
                    ) { first = $0 }
                    KidsMenuField(
                        label: "Integrante 2",
                        current: personName(second),
                        options: body_.people.map { (value: $0.token, label: $0.name, enabled: $0.token != first) },
                        disabled: saving
                    ) { second = $0 }
                    if stored != nil, membersChanged {
                        plannerLine(KidsCopy.membersChange, tone: BS.warning)
                    }
                    if let message { plannerLine(message, tone: BS.negative) }
                    Button {
                        Task { await save() }
                    } label: {
                        if saving { ProgressView().tint(BS.onBrand) } else { Text(stored == nil ? "Crear pareja" : "Guardar") }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(saving || (stored != nil && !dirty))
                    .staysBright(saving)
                    if let stored { retire(stored) }
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(stored == nil ? "Nueva pareja" : "Editar pareja")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { if dirty { confirmDiscard = true } else { dismiss() } }.disabled(saving)
                }
            }
        }
        .interactiveDismissDisabled(dirty || saving)
        .confirmationDialog(PlannerCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
    }

    @ViewBuilder
    private func retire(_ pair: KidsWirePair) -> some View {
        if pair.active {
            if confirmRetire {
                VStack(alignment: .leading, spacing: 10) {
                    plannerLine(KidsCopy.retireNote(pair.name), tone: BS.warning)
                    HStack(spacing: 8) {
                        Button(role: .destructive) {
                            Task { await setActive(false) }
                        } label: { Text("Sí, retirar").foregroundStyle(BS.negative).frame(maxWidth: .infinity) }
                            .buttonStyle(JovenesQuietStyle())
                        Button("Cancelar") { confirmRetire = false }.buttonStyle(JovenesQuietStyle())
                    }
                }
                .disabled(saving)
            } else {
                Button("Retirar pareja") { confirmRetire = true }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity)
                    .disabled(saving)
            }
        } else {
            Button { Task { await setActive(true) } } label: { Text("Reactivar pareja").frame(maxWidth: .infinity) }
                .buttonStyle(JovenesQuietStyle())
                .disabled(saving)
        }
    }

    private func save() async {
        guard !saving else { return }
        if let problem {
            message = problem
            return
        }
        saving = true
        message = nil
        let refusal: String?
        if let stored {
            refusal = await controller.editPair(id: stored.id, body: patch, done: KidsCopy.pairSaved)
        } else if let first, let second {
            refusal = await controller.createPair(KidsPairCreateBody(name: trimmed, room: room, members: [first, second]))
        } else {
            refusal = "Elige dos personas distintas de Oasis Kids."
        }
        saving = false
        if let refusal { message = refusal } else { dismiss() }
    }

    private func setActive(_ active: Bool) async {
        guard let stored, !saving else { return }
        saving = true
        message = nil
        let refusal = await controller.editPair(
            id: stored.id,
            body: KidsPairPatchBody(active: active),
            done: active ? KidsCopy.pairBack : KidsCopy.pairRetired
        )
        saving = false
        if let refusal { message = refusal } else { dismiss() }
    }
}

// MARK: Disponibilidad (the web's `KidsAvailabilityPanel`)

struct KidsAvailabilitySection: View {
    let people: [KidsPerson]
    let today: String
    let edit: KidsAwayEdit?
    @Binding var month: String
    var message: String?
    var saving = false
    let pick: (String) -> Void
    let toggle: (String) -> Void
    let save: () -> Void
    @State private var switchTo: String?

    private static let weekdays = ["L", "M", "M", "J", "V", "S", "D"]

    var body: some View {
        let _ = Fluidez.hit("KidsAvailabilitySection")
        VStack(alignment: .leading, spacing: 16) {
            KidsMenuField(
                label: "Voluntario",
                current: edit.flatMap { e in people.first { $0.token == e.token }?.name } ?? "— Elegir —",
                options: people.map { (value: $0.token, label: $0.name, enabled: true) },
                disabled: saving
            ) { token in
                if edit?.isDirty == true, token != edit?.token { switchTo = token } else { pick(token) }
            }
            .padding(.top, 18)
            if people.isEmpty {
                Text(KidsCopy.noPeople).font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
            if let edit {
                grid(edit)
                Text(KidsCopy.upcomingAway(edit.upcoming(today: today))).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                if let message { plannerLine(message, tone: BS.negative) }
                Button(action: save) {
                    if saving { ProgressView().tint(BS.onBrand) } else { Text(edit.isDirty ? "Guardar •" : "Guardar") }
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(saving || !edit.isDirty)
                .staysBright(saving)
            }
        }
        .confirmationDialog(
            PlannerCopy.discard,
            isPresented: Binding(get: { switchTo != nil }, set: { if !$0 { switchTo = nil } }),
            titleVisibility: .visible
        ) {
            Button("Descartar", role: .destructive) {
                if let switchTo { pick(switchTo) }
                switchTo = nil
            }
            Button("Seguir editando", role: .cancel) { switchTo = nil }
        }
    }

    /// One month, Monday first; ‹ › move it, a tap marks or clears a day (no gesture marks: M-D1 A15).
    private func grid(_ edit: KidsAwayEdit) -> some View {
        VStack(spacing: 10) {
            HStack {
                Text(KidsCopy.monthTitle(month)).font(.bsDisplay(24)).foregroundStyle(BS.ink)
                Spacer()
                arrow("chevron.left", label: "Mes anterior") { month = KidsMonthGrid.shift(month, -1) }
                arrow("chevron.right", label: "Mes siguiente") { month = KidsMonthGrid.shift(month, 1) }
            }
            let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)
            LazyVGrid(columns: columns, spacing: 6) {
                ForEach(Self.weekdays.indices, id: \.self) { i in
                    Text(Self.weekdays[i]).font(.bsLabel(11)).foregroundStyle(BS.inkDim)
                }
                ForEach(Array(KidsMonthGrid.cells(month).enumerated()), id: \.offset) { _, cell in
                    if let date = cell {
                        day(date, away: edit.screen.contains(date))
                    } else {
                        Color.clear.frame(height: 40)
                    }
                }
            }
        }
        .padding(14)
        .cardSurface()
    }

    private func day(_ date: String, away: Bool) -> some View {
        let past = date < today
        let number = Int(date.suffix(2)) ?? 0
        return Button { toggle(date) } label: {
            Text("\(number)")
                .font(.bsBody(16, away ? .semibold : .regular))
                .monospacedDigit()
                .foregroundStyle(away ? BS.base : (past ? BS.inkDim : BS.ink))
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(away ? BS.availabilityInk : BS.ink.opacity(0.04)))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(date == today ? BS.accent : .clear, lineWidth: 1.5)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(saving)
        .accessibilityLabel("\(ServiceDay.longLabel(date))\(away ? ", no disponible" : "")")
        .accessibilityAddTraits(away ? .isSelected : [])
    }

    private func arrow(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 40, height: 40)
                .background(Circle().fill(BS.ink.opacity(0.05)))
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }
}
