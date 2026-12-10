import SwiftUI

// «Editar mes» on the iPhone (ADR-0091 A-M3; spec `2026-12-05-native-edit-month-design.md`, screens
// `2026-12-05-native-edit-month-ux.md`). The web grid read in three directions, each a full-width
// lens over the SAME month and the SAME draft: «Servicios» (the columns), «Lugares» (the rows),
// «Personas» (the participation sidebar and the fairness panel). Every seat edit opens the sheets the
// admin knows from «Editar equipo», is judged by the server («Revisando…»), and lands in one draft
// with one bar, one confirmation in words and one «Guardar».

// MARK: The row on the Admin tab

struct EditMonthEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "calendar")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(MonthEditCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(MonthEditCopy.entrySubtitle)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The screen

enum MonthLens: String, CaseIterable, Hashable {
    case servicios, lugares, personas

    var title: String {
        switch self {
        case .servicios: "Servicios"
        case .lugares: "Lugares"
        case .personas: "Personas"
        }
    }
}

struct EditMonthScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Bindable var controller: MonthEditController
    let photos: [String: String]
    @State private var lens: MonthLens = .servicios
    /// The month the admin tapped while a draft was open: asked first.
    @State private var askMonth: String?
    @State private var askLeave = false
    @State private var shownMonth: String = ""

    private var state: MonthEditState { controller.state }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MonthResultBanner(controller: controller)
                content
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(BS.base.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if state.board != nil, !(state.steps.isEmpty && state.pending == nil && !state.saving && !state.checking) {
                MonthEditBar(controller: controller)
            }
        }
        .navigationTitle(MonthEditCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    if state.steps.isEmpty && state.pending == nil { dismiss() } else { askLeave = true }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left").font(.system(size: 16, weight: .semibold))
                        Text("Admin").font(.bsBody(16))
                    }
                }
                .disabled(state.saving)
                .accessibilityLabel("Volver a Admin")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { controller.present(.actions) } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(BS.raised))
                }
                .disabled(state.board == nil || state.saving)
                .accessibilityLabel("Acciones del mes")
            }
        }
        .navigationDestination(item: $controller.openService) { open in
            MonthServicePage(controller: controller, serviceId: open.id, photos: photos)
        }
        .sheet(item: controller.sheetBinding(forServicePage: false), onDismiss: controller.closedSheet) { sheet in
            MonthSheetView(controller: controller, sheet: sheet, photos: photos)
        }
        .confirmationDialog(
            askMonth.map { _ in MonthEditCopy.discard(state.steps.count, month: controller.monthLabel(controller.month)) } ?? "",
            isPresented: Binding(get: { askMonth != nil }, set: { if !$0 { askMonth = nil } }),
            titleVisibility: .visible
        ) {
            Button("Descartar", role: .destructive) {
                if let next = askMonth { Task { await controller.open(next) } }
                askMonth = nil
            }
            Button("Seguir en \(controller.monthLabel(controller.month).lowercased())", role: .cancel) { askMonth = nil }
        }
        .confirmationDialog(MonthEditCopy.discard(state.steps.count, month: controller.monthLabel(controller.month)), isPresented: $askLeave, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        } message: {
            if state.pending != nil { Text(MonthEditCopy.unknown) }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: controller.taps)
        .sensoryFeedback(.warning, trigger: state.sentBack)
        .task {
            shownMonth = controller.month
            if state.board == nil, !state.checking { await controller.check([]) }
        }
    }

    // MARK: Header: the months and the lenses

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            BrandSegments(
                segments: controller.months.map { BrandSegments<String>.Segment(value: $0, label: controller.monthLabel($0)) },
                selection: Binding(
                    get: { shownMonth.isEmpty ? controller.month : shownMonth },
                    set: { chosen in
                        guard chosen != controller.month else { return }
                        if state.pending != nil || state.saving {
                            shownMonth = controller.month
                            return
                        }
                        if state.steps.isEmpty {
                            shownMonth = chosen
                            Task { await controller.open(chosen) }
                        } else {
                            shownMonth = controller.month
                            askMonth = chosen
                        }
                    }
                )
            )
            MonthLensControl(lens: $lens)
            if let token = controller.highlight {
                HighlightChip(name: name(of: token)) { controller.highlight = nil }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(BS.base.opacity(0.98).ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) { Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1) }
        .onChange(of: controller.month) { _, month in shownMonth = month }
    }

    private func name(of token: String) -> String {
        state.board?.services.flatMap { $0.seats.flatMap(\.members) }.first { $0.token == token }?.name
            ?? state.answer?.participation?.people.first { $0.token == token }?.name ?? ""
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if state.forbidden {
            quiet(MonthEditCopy.forbidden)
        } else if let board = state.shown?.board {
            if board.services.isEmpty {
                MonthEmpty(controller: controller)
            } else {
                switch lens {
                case .servicios: MonthServicesLens(controller: controller, photos: photos)
                case .lugares: MonthPlacesLens(controller: controller, photos: photos)
                case .personas: MonthPeopleLens(controller: controller, photos: photos)
                }
            }
        } else if state.openFailed {
            VStack(spacing: 14) {
                quiet(state.notice ?? MonthEditCopy.loadFailed)
                Button("Intentar de nuevo") { Task { await controller.check(state.steps) } }
                    .buttonStyle(BrandButtonStyle())
                    .padding(.horizontal, 40)
            }
        } else {
            VStack(alignment: .leading, spacing: 12) {
                Text("Cargando \(controller.monthLabel(controller.month).lowercased())")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                ForEach(0..<5, id: \.self) { _ in
                    SkeletonBlock(height: 84, radius: BS.panelRadius)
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
}

/// «Servicios · Lugares · Personas»: a quiet three-way surface (the cyan capsule stays the month's).
private struct MonthLensControl: View {
    @Binding var lens: MonthLens
    @Namespace private var indicator

    var body: some View {
        HStack(spacing: 4) {
            ForEach(MonthLens.allCases, id: \.self) { item in
                let on = item == lens
                Button {
                    withAnimation(.snappy(duration: 0.25)) { lens = item }
                } label: {
                    Text(item.title)
                        .font(.bsBody(14, on ? .semibold : .regular))
                        .foregroundStyle(on ? BS.ink : BS.inkDim)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background {
                            if on {
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(BS.raised)
                                    .shadow(color: .black.opacity(0.08), radius: 2, y: 1)
                                    .matchedGeometryEffect(id: "lens", in: indicator)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.06)))
        .sensoryFeedback(.selection, trigger: lens)
    }
}

private struct HighlightChip: View {
    let name: String
    let clear: () -> Void

    var body: some View {
        Button(action: clear) {
            HStack(spacing: 6) {
                Circle().strokeBorder(BS.accent, lineWidth: 2).frame(width: 12, height: 12)
                Text("Resaltando a \(name)").font(.bsBody(14, .semibold))
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold))
            }
            .foregroundStyle(BS.accent)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .background(Capsule().fill(BS.accent.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Dejar de resaltar a \(name)")
    }
}

/// The last save's or write's line, above the month (D6's table), and the one thing it lets the
/// admin do next.
struct MonthResultBanner: View {
    @Bindable var controller: MonthEditController
    @State private var showsLines = false

    var body: some View {
        let state = controller.state
        VStack(alignment: .leading, spacing: 10) {
            if state.saving {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Guardando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                }
            } else if let result = state.saveResult, !isQuietDone(result) {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .firstTextBaseline) {
                        TeamStrip(text: result.line, tone: tone(result))
                        if result.isBanner {
                            Button { controller.state.dismissBanner() } label: {
                                Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).foregroundStyle(BS.inkDim)
                                    .frame(width: 32, height: 32)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Cerrar")
                        }
                    }
                    lines(result)
                    actions(result)
                }
            }
            if let info = controller.info {
                TeamStrip(text: info, tone: BS.accent)
            }
        }
    }

    /// A save that went through says so in the toast; the banner stays quiet.
    private func isQuietDone(_ result: MonthEditState.SaveResult) -> Bool {
        if case .done = result { return true }
        return false
    }

    private func tone(_ result: MonthEditState.SaveResult) -> Color {
        switch result {
        case .done: BS.positive
        default: BS.warning
        }
    }

    @ViewBuilder
    private func lines(_ result: MonthEditState.SaveResult) -> some View {
        switch result {
        case .partial(_, let list, _), .unfinished(_, let list):
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(list.enumerated()), id: \.offset) { _, line in
                    Text(line).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                }
            }
            .padding(.horizontal, 4)
        default:
            EmptyView()
        }
    }

    @ViewBuilder
    private func actions(_ result: MonthEditState.SaveResult) -> some View {
        switch result {
        case .unknown:
            Button("Guardar de nuevo") { Task { await controller.resend() } }.buttonStyle(BrandButtonStyle())
            Button("Descartar y volver a cargar") { Task { await controller.discardPending() } }
                .font(.bsBody(15, .semibold))
                .frame(maxWidth: .infinity)
        case .retry:
            Button("Intentar de nuevo") { Task { await controller.resend() } }.buttonStyle(BrandButtonStyle())
        case .unfinished:
            Button("Terminar de guardar") { Task { await controller.resend() } }.buttonStyle(BrandButtonStyle())
        case .stale:
            Button("Revisar de nuevo") {
                controller.state.clearSaveResult()
                Task { await controller.check(controller.state.steps) }
            }
            .buttonStyle(BrandButtonStyle())
            Button("Descartar y volver a cargar") { controller.discard() }
                .font(.bsBody(15, .semibold))
                .frame(maxWidth: .infinity)
        case .refused:
            Button("Revisar de nuevo") {
                controller.state.clearSaveResult()
                Task { await controller.check(controller.state.steps) }
            }
            .buttonStyle(BrandButtonStyle())
        default:
            EmptyView()
        }
    }
}

/// A month with no saved service.
private struct MonthEmpty: View {
    @Bindable var controller: MonthEditController

    var body: some View {
        VStack(spacing: 14) {
            Text("\(controller.monthLabel(controller.month)) no tiene servicios guardados.")
                .font(.bsBody(16))
                .foregroundStyle(BS.inkMuted)
                .multilineTextAlignment(.center)
                .padding(.top, 24)
            Button("Nuevo servicio") { controller.present(.create) }
                .buttonStyle(BrandButtonStyle())
                .padding(.horizontal, 40)
            Text("Para planear el mes completo, usa «Generar mes» en Admin.")
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: Lens «Servicios»

/// What the month's chips filter the list to (UX §3).
private enum ServicesFilter: Hashable {
    case all, uncovered, changed
}

private struct MonthServicesLens: View {
    @Bindable var controller: MonthEditController
    let photos: [String: String]
    @State private var filter: ServicesFilter = .all
    @State private var showsPast = false

    var body: some View {
        let state = controller.state
        if let shown = state.shown {
            let services = shown.board.services
            let past = services.filter { $0.past(today: controller.today) }
            let upcoming = services.filter { !$0.past(today: controller.today) }
            let changed = state.changedServices
            let uncovered = upcoming.filter(\.editable).flatMap { service in
                service.seats.filter { $0.missing > 0 }.map { (service, $0) }
            }
            let rules = ruleCount(state)
            VStack(alignment: .leading, spacing: 12) {
                chips(total: services.count, uncovered: uncovered.reduce(0) { $0 + $1.1.missing }, rules: rules, changed: changed.count)
                if upcoming.isEmpty {
                    TeamStrip(text: MonthEditCopy.allPast, tone: BS.warning)
                }
                if !past.isEmpty, filter == .all {
                    pastFold(past)
                }
                switch filter {
                case .uncovered:
                    SheetTitle(text: "Lugares sin cubrir", hairline: true, count: uncovered.reduce(0) { $0 + $1.1.missing })
                    ForEach(Array(uncovered.enumerated()), id: \.offset) { _, pair in
                        UncoveredRow(service: pair.0, seat: pair.1, enabled: state.canEdit) {
                            controller.openSeat(MonthSeatOpen(
                                service: pair.0.service, row: pair.1.row, label: pair.1.label, dayLine: pair.0.label.capitalizedFirst,
                                seated: Set(pair.1.members.map(\.token))
                            ))
                        }
                    }
                    if uncovered.isEmpty {
                        Text("Todo cubierto.").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                    }
                case .changed:
                    list(upcoming.filter { changed[$0.service] != nil }, state: state)
                case .all:
                    list(upcoming, state: state)
                }
            }
            .opacity(state.checking && shown.revising.isEmpty ? 0.7 : 1)
            .animation(.snappy(duration: 0.28), value: shown)
        }
    }

    private func ruleCount(_ state: MonthEditState) -> Int {
        let open = (state.answer?.seatFindings ?? []).filter { !$0.waived }.count
        return open + (state.answer?.monthCheck?.rules.count ?? 0)
    }

    private func chips(total: Int, uncovered: Int, rules: Int, changed: Int) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("\(total) \(total == 1 ? "servicio" : "servicios")", tone: BS.inkMuted, on: filter == .all) { filter = .all }
                if uncovered > 0 {
                    chip("Sin cubrir · \(uncovered)", tone: BS.warning, on: filter == .uncovered) { filter = filter == .uncovered ? .all : .uncovered }
                }
                if rules > 0 {
                    chip("Reglas · \(rules)", tone: BS.warning, on: false) { controller.present(.rules) }
                }
                if changed > 0 {
                    chip("Con cambios · \(changed)", tone: BS.accent, on: filter == .changed) { filter = filter == .changed ? .all : .changed }
                }
            }
            .padding(.vertical, 2)
        }
        .scrollClipDisabled()
    }

    private func chip(_ text: String, tone: Color, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text)
                .font(.bsBody(14, .semibold))
                .monospacedDigit()
                .foregroundStyle(tone)
                .padding(.horizontal, 12)
                .frame(minHeight: 34)
                .background(Capsule().fill(tone.opacity(on ? 0.20 : 0.08)))
                .overlay(Capsule().strokeBorder(tone.opacity(on ? 0.6 : 0.25), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder
    private func list(_ services: [MonthBoard.Service], state: MonthEditState) -> some View {
        ForEach(services) { service in
            MonthServiceCard(
                service: service,
                changes: state.changedServices[service.service] ?? 0,
                findings: findings(of: service, state),
                entering: state.entering,
                revising: state.shown?.revising ?? [],
                highlight: controller.highlight,
                photos: photos,
                today: controller.today
            ) {
                controller.openService = MonthServiceOpen(id: service.service)
            }
        }
    }

    private func findings(of service: MonthBoard.Service, _ state: MonthEditState) -> [String] {
        var out = (state.answer?.seatFindings ?? []).filter { $0.service == service.service }.map { finding -> String in
            let names = finding.members.compactMap { token in service.seats.flatMap(\.members).first { $0.token == token }?.name }
            let who = names.isEmpty ? "" : MonthEditCopy.joined(names) + ": "
            return (finding.waived ? "Regla anulada — " : "⚠ ") + who + finding.sentence
        }
        if !service.countsForFairness { out.append("No cuenta para equidad") }
        return out
    }

    private func pastFold(_ past: [MonthBoard.Service]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation(.snappy(duration: 0.25)) { showsPast.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "lock").font(.system(size: 12, weight: .semibold))
                    Text("Ya pasaron · \(past.count) · solo lectura").font(.bsBody(14, .semibold))
                    Spacer()
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).rotationEffect(.degrees(showsPast ? 180 : 0))
                }
                .foregroundStyle(BS.inkDim)
                .padding(.horizontal, 12)
                .frame(minHeight: 40)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.05)))
            }
            .buttonStyle(.plain)
            if showsPast {
                ForEach(past) { service in
                    MonthServiceCard(service: service, changes: 0, findings: [], entering: [], revising: [], highlight: controller.highlight, photos: photos, today: controller.today) {
                        controller.openService = MonthServiceOpen(id: service.service)
                    }
                    .opacity(0.6)
                }
            }
        }
    }
}

/// One empty place in the «Sin cubrir» queue.
private struct UncoveredRow: View {
    let service: MonthBoard.Service
    let seat: MonthBoard.Seat
    let enabled: Bool
    let add: () -> Void

    var body: some View {
        Button(action: add) {
            HStack(spacing: 12) {
                MiniLeaf(date: service.date, tone: service.tone)
                VStack(alignment: .leading, spacing: 2) {
                    Text(seat.label).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Text("\(service.label.capitalizedFirst) · \(seat.members.count) de \(seat.target ?? 0)")
                        .font(.bsBody(13)).foregroundStyle(BS.warning)
                }
                Spacer()
                Text("Añadir").font(.bsBody(15, .semibold)).foregroundStyle(BS.accent)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .cardSurface(tone: service.tone)
        }
        .buttonStyle(CardPressStyle())
        .disabled(!enabled)
    }
}

/// A compact service (UX §3): date leaf, name, pills, three face stacks, and only what is wrong.
struct MonthServiceCard: View {
    let service: MonthBoard.Service
    /// Lines the draft changes in this service.
    let changes: Int
    let findings: [String]
    let entering: Set<MonthSeatRef>
    let revising: Set<MonthCell>
    let highlight: String?
    let photos: [String: String]
    let today: String
    let open: () -> Void

    var body: some View {
        let dims = highlight.map { token in !service.seats.contains { $0.members.contains { $0.token == token } } } ?? false
        Button(action: open) {
            HStack(alignment: .top, spacing: 12) {
                DateLeaf(date: service.date, tone: service.tone)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        Text(title.uppercased())
                            .font(.bsDisplay(20))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                        if let time = service.time {
                            Text(time).font(.bsBody(13, .semibold)).monospacedDigit().foregroundStyle(BS.inkDim)
                        }
                        Spacer(minLength: 4)
                        if service.past(today: today) {
                            Image(systemName: "lock").font(.system(size: 12)).foregroundStyle(BS.inkDim)
                        }
                    }
                    HStack(spacing: 6) {
                        pill(service.published ? "Publicado" : "Borrador", tone: service.published ? BS.positive : BS.inkDim)
                        if changes > 0 { pill("\(changes) \(changes == 1 ? "cambio" : "cambios")", tone: BS.accent) }
                        if service.moved { pill("Cambia de fecha", tone: BS.accent) }
                        if !revising.filter({ $0.service == service.service }).isEmpty {
                            Text("Revisando…").font(.bsBody(12)).foregroundStyle(BS.inkDim)
                        }
                    }
                    HStack(spacing: 14) {
                        ForEach(TeamSection.allCases, id: \.self) { section in
                            let seats = service.seats.filter { TeamSection.of(row: $0.row) == section }
                            if !seats.isEmpty { stack(section, seats) }
                        }
                    }
                    if let wrong = problem {
                        Text(wrong)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.warning)
                            .lineLimit(2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
                    .padding(.top, 4)
            }
            .padding(12)
            .cardSurface(tone: service.tone)
        }
        .buttonStyle(CardPressStyle())
        .opacity(dims ? 0.45 : 1)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Abre el servicio")
    }

    private var title: String {
        if let name = service.name, !name.isEmpty { return name }
        switch service.kind {
        case .sunday: return "Domingo"
        case .saturday: return "Sábado"
        case .special: return "Especial"
        }
    }

    /// The first thing wrong: the empty places, then a rule.
    private var problem: String? {
        let empty = service.seats.filter { $0.missing > 0 }
        var parts: [String] = []
        if !empty.isEmpty, !service.past(today: today) {
            let n = empty.reduce(0) { $0 + $1.missing }
            parts.append("\(n) \(n == 1 ? "lugar sin cubrir" : "lugares sin cubrir") · " + empty.map(\.label).joined(separator: ", "))
        }
        parts += findings.prefix(1)
        return parts.isEmpty ? nil : parts.joined(separator: "\n")
    }

    private func pill(_ text: String, tone: Color) -> some View {
        Text(text)
            .font(.bsBody(12, .semibold))
            .foregroundStyle(tone)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Capsule().fill(tone.opacity(0.12)))
    }

    /// One section's faces, overlapped, with an empty dashed circle when a place is missing.
    private func stack(_ section: TeamSection, _ seats: [MonthBoard.Seat]) -> some View {
        let people = seats.flatMap { seat in seat.members.map { (seat, $0) } }
        let missing = seats.reduce(0) { $0 + $1.missing }
        return HStack(spacing: -8) {
            ForEach(Array(people.prefix(5).enumerated()), id: \.offset) { _, pair in
                let ref = MonthSeatRef(service: service.service, row: pair.0.row, member: pair.1.token)
                TeamFace(
                    name: pair.1.name,
                    photo: pair.1.photo ?? (entering.contains(ref) ? nil : photos[pair.1.name]),
                    size: 26,
                    entering: entering.contains(ref),
                    unavailable: pair.1.unavailable
                )
                .overlay {
                    if highlight == pair.1.token { Circle().strokeBorder(BS.accent, lineWidth: 2.5) }
                }
            }
            if people.count > 5 {
                Text("+\(people.count - 5)")
                    .font(.bsBody(11, .semibold))
                    .foregroundStyle(BS.inkDim)
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(BS.raised))
            }
            if missing > 0, !service.past(today: today) {
                Circle()
                    .strokeBorder(BS.warning.opacity(0.7), style: StrokeStyle(lineWidth: 1.5, dash: [3, 2]))
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(BS.base))
            }
            if people.isEmpty, missing == 0 {
                Text("—").font(.bsBody(13)).foregroundStyle(BS.inkDim)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(section.title): \(people.map(\.1.name).joined(separator: ", "))" + (missing > 0 ? ", \(missing) sin cubrir" : ""))
    }
}

// MARK: Lens «Lugares»

private struct MonthPlacesLens: View {
    @Bindable var controller: MonthEditController
    let photos: [String: String]
    @State private var row: String?

    var body: some View {
        let state = controller.state
        if let shown = state.shown {
            let services = shown.board.services.filter { !$0.past(today: controller.today) }
            let rows = Self.rows(services)
            let chosen = row.flatMap { r in rows.first { $0.row == r } } ?? rows.first
            VStack(alignment: .leading, spacing: 14) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(rows, id: \.row) { item in
                            let missing = services.compactMap { $0.seats.first { $0.row == item.row } }.reduce(0) { $0 + $1.missing }
                            seatChip(item.label, missing: missing, on: item.row == chosen?.row) {
                                withAnimation(.snappy(duration: 0.25)) { row = item.row }
                            }
                        }
                        Button { controller.present(.newRow) } label: {
                            Label("Lugar", systemImage: "plus")
                                .font(.bsBody(14, .semibold))
                                .foregroundStyle(BS.accent)
                                .padding(.horizontal, 12)
                                .frame(minHeight: 34)
                                .overlay(Capsule().strokeBorder(BS.accent.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
                        }
                        .buttonStyle(.plain)
                        .disabled(!state.canEdit)
                        .accessibilityLabel("Nuevo lugar")
                    }
                    .padding(.vertical, 2)
                }
                .scrollClipDisabled()
                if let chosen {
                    rowBody(chosen, services: services, state: state)
                }
            }
        }
    }

    struct RowItem: Equatable {
        let row: String
        let label: String
        let section: TeamSection
    }

    /// Every row of the month, voices first, in the board's order.
    static func rows(_ services: [MonthBoard.Service]) -> [RowItem] {
        var seen = Set<String>()
        var out: [RowItem] = []
        for service in services {
            for seat in service.seats where seen.insert(seat.row).inserted {
                out.append(RowItem(row: seat.row, label: seat.label, section: TeamSection.of(row: seat.row)))
            }
        }
        let order: [TeamSection] = [.voces, .banda, .cabina]
        return out.enumerated().sorted { a, b in
            let x = order.firstIndex(of: a.element.section) ?? 0, y = order.firstIndex(of: b.element.section) ?? 0
            return x == y ? a.offset < b.offset : x < y
        }.map(\.element)
    }

    private func seatChip(_ label: String, missing: Int, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(label).font(.bsBody(14, on ? .semibold : .regular))
                if missing > 0 {
                    Text("\(missing)")
                        .font(.bsBody(12, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(BS.warning)
                        .padding(.horizontal, 6)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(Capsule().fill(BS.warning.opacity(0.16)))
                }
            }
            .foregroundStyle(on ? BS.base : BS.inkMuted)
            .padding(.horizontal, 14)
            .frame(minHeight: 34)
            .background(Capsule().fill(on ? BS.ink : BS.ink.opacity(0.05)))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(on ? 0 : 0.10), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder
    private func rowBody(_ item: RowItem, services: [MonthBoard.Service], state: MonthEditState) -> some View {
        let holders = services.filter { $0.seats.contains { $0.row == item.row } }
        let filled = holders.filter { s in (s.seats.first { $0.row == item.row }?.missing ?? 0) == 0 }.count
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.label.uppercased()).font(.bsDisplay(24)).foregroundStyle(BS.ink)
                    Text("\(item.section.title) · \(filled) de \(holders.count) cubiertos")
                        .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                Spacer()
                if item.section != .voces {
                    Menu {
                        Section("Copiar a todo el mes desde") {
                            ForEach(holders.filter { s in s.editable && !(s.seats.first { $0.row == item.row }?.members.isEmpty ?? true) }) { service in
                                Button(service.label.capitalizedFirst) {
                                    if let seat = service.seats.first(where: { $0.row == item.row }) { controller.copy(service: service, seat: seat) }
                                }
                            }
                        }
                        if state.addedRows.contains(item.row) {
                            let held = holders.contains { !($0.seats.first { $0.row == item.row }?.members.isEmpty ?? true) }
                            Button("Quitar \(item.label) del mes", role: .destructive) { controller.removeAddedRow(item.row) }
                                .disabled(held)
                        }
                    } label: {
                        Label("Copiar a todo el mes", systemImage: "square.on.square")
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.accent)
                            .labelStyle(.titleAndIcon)
                    }
                    .disabled(!state.canEdit)
                }
            }
            ForEach(holders) { service in
                if let seat = service.seats.first(where: { $0.row == item.row }) {
                    PlaceRow(
                        service: service, seat: seat, entering: state.entering, photos: photos,
                        revising: state.shown?.revising.contains(MonthCell(service: service.service, row: seat.row)) ?? false,
                        enabled: state.canEdit && service.editable,
                        add: {
                            controller.openSeat(MonthSeatOpen(
                                service: service.service, row: seat.row, label: seat.label, dayLine: service.label.capitalizedFirst,
                                seated: Set(seat.members.map(\.token))
                            ))
                        },
                        open: { member in controller.present(.person(MonthPersonOpen(service: service, seat: seat, member: member))) }
                    )
                }
            }
        }
    }
}

/// One service's place in the «Lugares» lens: its date, who is there, «Añadir».
private struct PlaceRow: View {
    let service: MonthBoard.Service
    let seat: MonthBoard.Seat
    let entering: Set<MonthSeatRef>
    let photos: [String: String]
    let revising: Bool
    let enabled: Bool
    let add: () -> Void
    let open: (MonthBoard.Member) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            MiniLeaf(date: service.date, tone: service.tone)
            VStack(alignment: .leading, spacing: 6) {
                if seat.members.isEmpty {
                    Text("Sin asignar").font(.bsBody(15)).foregroundStyle(BS.warning)
                }
                ForEach(seat.members, id: \.token) { member in
                    let ref = MonthSeatRef(service: service.service, row: seat.row, member: member.token)
                    Button { open(member) } label: {
                        HStack(spacing: 8) {
                            TeamFace(name: member.name, photo: member.photo ?? (entering.contains(ref) ? nil : photos[member.name]), size: 32, entering: entering.contains(ref), unavailable: member.unavailable)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(member.name).font(.bsBody(15, .semibold)).foregroundStyle(entering.contains(ref) ? BS.positive : BS.ink)
                                if let note = MonthPersonNote.of(member, entering: entering.contains(ref), label: seat.label) {
                                    Text(note.text).font(.bsBody(12)).foregroundStyle(note.tone)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 40)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(CardPressStyle())
                    .disabled(!enabled)
                }
                if revising { Text("Revisando…").font(.bsBody(12)).foregroundStyle(BS.inkDim) }
            }
            Spacer(minLength: 4)
            if seat.missing > 0 || seat.target == nil {
                Button(action: add) {
                    Text("Añadir").font(.bsBody(15, .semibold)).foregroundStyle(BS.accent).frame(minHeight: 40)
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .accessibilityLabel("Añadir a \(seat.label), \(service.label)")
            }
        }
        .padding(10)
        .cardSurface(tone: service.tone)
        .opacity(revising ? 0.7 : 1)
    }
}

/// The one thing to know about a seated person (UX §4): «No disponible», «Tipo: no es…»,
/// «no declara {instrumento}», «Entra».
enum MonthPersonNote {
    static func of(_ member: MonthBoard.Member, entering: Bool, label: String) -> (text: String, tone: Color)? {
        if member.unavailable { return ("No disponible", BS.warning) }
        if member.unknown { return ("Ya no está en el equipo", BS.warning) }
        if member.tipoMismatch { return ("Su Tipo no incluye este lugar", BS.warning) }
        if member.undeclared { return ("No declara \(label)", BS.warning) }
        if entering { return ("Entra", BS.positive) }
        return nil
    }
}

// MARK: Lens «Personas»

private enum PeopleGroup: Hashable { case voces, banda }
private enum PeopleSort: Hashable { case most, least, name }

private struct MonthPeopleLens: View {
    @Bindable var controller: MonthEditController
    let photos: [String: String]
    @State private var group: PeopleGroup = .voces
    @State private var sort: PeopleSort = .most
    @State private var withSpecials = true

    var body: some View {
        let state = controller.state
        let participation = state.answer?.participation
        VStack(alignment: .leading, spacing: 14) {
            Button { controller.present(.fairness) } label: {
                HStack(spacing: 12) {
                    Image(systemName: "scalemass").font(.system(size: 15)).foregroundStyle(BS.accent)
                        .frame(width: 32, height: 32)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Equidad · saldo acumulado").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                        Text("Quién lleva de más o de menos, y registrar elegibilidad").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.inkDim)
                }
                .padding(12)
                .cardSurface()
            }
            .buttonStyle(CardPressStyle())
            if let participation {
                HStack {
                    BrandSegments(
                        segments: [.init(value: PeopleGroup.voces, label: "Voces"), .init(value: PeopleGroup.banda, label: "Banda y cabina")],
                        selection: $group
                    )
                    Menu {
                        Picker("Orden", selection: $sort) {
                            Text("Más carga").tag(PeopleSort.most)
                            Text("Menos carga").tag(PeopleSort.least)
                            Text("A–Z").tag(PeopleSort.name)
                        }
                        if group == .voces {
                            Toggle("Incluir especiales", isOn: $withSpecials)
                        }
                    } label: {
                        Image(systemName: "arrow.up.arrow.down")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(BS.inkMuted)
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(BS.raised))
                    }
                    .accessibilityLabel("Ordenar")
                }
                let people = rows(participation)
                let average = people.isEmpty ? 0 : Double(people.reduce(0) { $0 + $1.value }) / Double(people.count)
                Text("Promedio \(String(format: "%.1f", average))")
                    .font(.bsBody(13)).monospacedDigit().foregroundStyle(BS.inkDim)
                let top = max(1, people.map(\.value).max() ?? 1)
                VStack(spacing: 8) {
                    ForEach(people, id: \.person.token) { row in
                        PersonLoadRow(person: row.person, parts: row.parts, total: row.value, top: top, photo: photos[row.person.name], highlighted: controller.highlight == row.person.token) {
                            controller.present(.personMonth(row.person.token))
                        }
                    }
                }
                let out = idle(participation)
                if !out.isEmpty {
                    SheetTitle(text: "Sin participar este mes", hairline: true, count: out.count)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 64), spacing: 10)], alignment: .leading, spacing: 10) {
                        ForEach(out) { member in
                            VStack(spacing: 4) {
                                FaceView(name: member.name, photo: photos[member.name], size: 40)
                                    .opacity(member.unavailable ? 0.5 : 1)
                                Text(member.name).font(.bsBody(12)).foregroundStyle(BS.inkMuted).lineLimit(1)
                            }
                        }
                    }
                }
            } else if state.answer?.monthCheck?.checked == false {
                Text(MonthEditCopy.unchecked).font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
        }
    }

    private struct LoadRow {
        let person: MonthCheckAnswer.Participation.Person
        let parts: [(String, Int, Color)]
        let value: Int
    }

    private func rows(_ p: MonthCheckAnswer.Participation) -> [LoadRow] {
        let source = group == .voces && !withSpecials ? (p.weekendPeople ?? p.people) : p.people
        let list: [LoadRow] = source.compactMap { person in
            switch group {
            case .voces:
                let lead = person.sunLead + person.satLead, bgv = person.sunBGV + person.satBGV
                let total = lead + bgv + person.coro + (withSpecials ? person.especial : 0)
                guard total > 0 else { return nil }
                return LoadRow(person: person, parts: [("Líder", lead, BS.accent), ("BGV", bgv, BS.accent.opacity(0.6)), ("Coro", person.coro, BS.accent.opacity(0.35)), ("Especial", withSpecials ? person.especial : 0, BS.info)], value: total)
            case .banda:
                let total = person.instrWeeks + person.fohWeeks
                guard total > 0 else { return nil }
                return LoadRow(person: person, parts: [("Instr", person.instrWeeks, BS.accent), ("FOH", person.fohWeeks, BS.accent.opacity(0.5))], value: total)
            }
        }
        switch sort {
        case .most: return list.sorted { $0.value == $1.value ? $0.person.name < $1.person.name : $0.value > $1.value }
        case .least: return list.sorted { $0.value == $1.value ? $0.person.name < $1.person.name : $0.value < $1.value }
        case .name: return list.sorted { $0.person.name.localizedCompare($1.person.name) == .orderedAscending }
        }
    }

    private func idle(_ p: MonthCheckAnswer.Participation) -> [MonthCheckAnswer.Participation.PoolMember] {
        let busy = Set(rows(p).map(\.person.token))
        return p.pool.filter { member in
            (group == .voces ? member.voces : member.instrumentos) && !busy.contains(member.token)
        }
    }
}

private struct PersonLoadRow: View {
    let person: MonthCheckAnswer.Participation.Person
    let parts: [(String, Int, Color)]
    let total: Int
    let top: Int
    let photo: String?
    let highlighted: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                FaceView(name: person.name, photo: photo, size: 34)
                    .overlay { if highlighted { Circle().strokeBorder(BS.accent, lineWidth: 2.5) } }
                VStack(alignment: .leading, spacing: 4) {
                    Text(person.name).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                    GeometryReader { geo in
                        HStack(spacing: 1) {
                            ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                                if part.1 > 0 {
                                    Rectangle().fill(part.2).frame(width: geo.size.width * CGFloat(part.1) / CGFloat(top))
                                }
                            }
                        }
                        .clipShape(Capsule())
                    }
                    .frame(height: 8)
                }
                Text("\(total)")
                    .font(.bsDisplay(22))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .frame(minWidth: 28, alignment: .trailing)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .cardSurface()
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(person.name), \(total): " + parts.filter { $0.1 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: ", "))
    }
}

// MARK: The bar (UX §7)

/// «N cambios en M servicios», the first change in words, «Deshacer», «Guardar». Dimmed while a
/// check is on its way; «Guardar» waits for it and says why when it stays off.
struct MonthEditBar: View {
    @Bindable var controller: MonthEditController
    @State private var showsAll = false

    var body: some View {
        let state = controller.state
        let changes = state.changes
        let lines = changes.flatMap(\.lines)
        let warnings = (state.answer?.warnings ?? []).map(\.sentence) + (state.answer?.monthCheck?.rules ?? [])
        VStack(alignment: .leading, spacing: 10) {
            if !warnings.isEmpty, state.current {
                warningStrip(warnings)
            }
            if let notice = state.notice {
                Text(notice).font(.bsBody(13)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
            } else if let blocker = state.saveBlocker {
                Text(blocker).font(.bsBody(13)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
            }
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    if state.saving {
                        waiting("Guardando…")
                    } else if state.checking {
                        waiting("Revisando…")
                    } else if !lines.isEmpty, state.current {
                        Text("\(lines.count) \(lines.count == 1 ? "cambio" : "cambios") en \(changes.count) \(changes.count == 1 ? "servicio" : "servicios")")
                            .font(.bsBody(16, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        HStack(spacing: 6) {
                            Image(systemName: "checkmark").font(.system(size: 11, weight: .bold))
                            Text(lines[0]).font(.bsBody(13)).lineLimit(1)
                        }
                        .foregroundStyle(BS.positive)
                        if lines.count > 1 {
                            Text("y \(lines.count - 1) más").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                        }
                    } else {
                        Text(state.steps.isEmpty ? "Sin cambios todavía" : "Nada que guardar")
                            .font(.bsBody(15)).foregroundStyle(BS.inkDim)
                    }
                }
                .layoutPriority(1)
                Spacer(minLength: 4)
                if !state.steps.isEmpty {
                    Menu {
                        Button("Deshacer el último cambio") { controller.undo() }
                        Button("Descartar todos los cambios", role: .destructive) { controller.discard() }
                    } label: {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(BS.ink)
                            .frame(width: 48, height: 48)
                            .background(Circle().fill(BS.raised))
                            .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
                    } primaryAction: {
                        controller.undo()
                    }
                    .disabled(state.checking || state.saving || state.pending != nil)
                    .accessibilityLabel("Deshacer")
                    .accessibilityHint("Mantén para descartar todo")
                }
                Button("Guardar") { controller.present(.confirmSave) }
                    .buttonStyle(TeamSaveStyle())
                    .disabled(!state.canSave)
                    .opacity(state.canSave ? 1 : 0.4)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .background(BS.card.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
        .animation(.snappy(duration: 0.25), value: showsAll)
    }

    private func waiting(_ text: String) -> some View {
        HStack(spacing: 8) {
            ProgressView()
            Text(text).font(.bsBody(15)).foregroundStyle(BS.inkDim)
        }
    }

    private func warningStrip(_ warnings: [String]) -> some View {
        Button { showsAll.toggle() } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle").font(.system(size: 13, weight: .semibold))
                    (Text("\(warnings.count) \(warnings.count == 1 ? "aviso" : "avisos")").font(.bsBody(14, .semibold))
                        + Text(showsAll ? "" : " · \(warnings[0])").font(.bsBody(14)))
                        .lineLimit(showsAll ? nil : 1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).rotationEffect(.degrees(showsAll ? 180 : 0))
                }
                if showsAll {
                    ForEach(Array(warnings.enumerated()), id: \.offset) { _, warning in
                        Text(warning).font(.bsBody(14)).fixedSize(horizontal: false, vertical: true)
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
    }
}
