import SwiftUI

// «Roles del mes»: a whole month on one screen, one row per service with its voices across (Lead, BGV, Coro), so who
// sings each day is read down the month without opening anything. Seven services with eight voices each fit an iPhone's
// height. Rows of names rather than cards of sentences because the columns are what makes a month comparable; and not a
// table of people by dates, which answers «when does Anel serve», not «who sings on Sunday». A tap opens the service.
// The web's phone draws the same sheet (`ServicesRolesSheet.tsx`) and so does Android.

// MARK: The ways in

/// The row on the Admin tab.
struct MonthRolesEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "person.3")
                    .font(.system(size: 13))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Roles del mes")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text("Quién canta y quién toca en cada servicio")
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

struct MonthRolesScreen: View {
    @Environment(AppModel.self) private var model
    @State private var controller: MonthRolesController
    @State private var draft: DraftService?
    @State private var published: AppService?
    @State private var song: SongSeed?
    /// The published service on its way: its page needs what the services list carries.
    @State private var opening: String?

    init(month: String) { _controller = State(initialValue: MonthRolesController(month: month)) }

    var body: some View {
        ScrollView {
            MonthRolesContent(
                month: controller.month,
                load: controller.phase,
                opening: opening,
                move: { by in Task { await controller.show(CalendarMath.addMonths(controller.month, by), read: model.loadMonthRoles) } },
                open: { service in Task { await open(service) } },
                retry: { Task { await read() } }
            )
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Roles del mes")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable { await read() }
        // Each time it is on screen, a team changed on a service's page included, and after a publish or an unpublish.
        // Its own task: leaving half way must not read as «sin conexión».
        .task(id: model.publicationChanges) { await Task { await read() }.value }
        .navigationDestination(item: $draft) { DraftServiceDetail(row: $0).readableColumn() }
        .navigationDestination(item: $published) { service in
            ServiceDetailView(service: service, today: CalendarController.cdmxToday(Date()))
                .readableColumn()
                // The Admin stack opens no songs of its own; a service's setlist does, as everywhere else.
                .environment(\.openSong) { song = $0 }
                .navigationDestination(item: $song) { SongView(seed: $0).readableColumn(AdaptiveLayout.wide) }
        }
    }

    private func read() async {
        await controller.reload(read: model.loadMonthRoles) { message in
            if !message.isEmpty { model.banner = message }
        }
    }

    private func open(_ service: MonthRolesService) async {
        guard opening == nil else { return }
        guard service.published else {
            draft = service.draft
            return
        }
        if case .loaded(_, let list) = model.services, let held = list.first(where: { $0.id == service.id }) {
            published = held
            return
        }
        // Outside the services list (a past day): the Calendario's read of that month has it.
        let month = controller.month
        opening = service.id
        let answer = await model.calendarServices(month: month)
        opening = nil
        guard month == controller.month, !Task.isCancelled else { return }
        if case .loaded(let body) = answer, let found = body.services.first(where: { $0.id == service.id }) {
            published = found
        } else {
            model.banner = "No se pudo abrir ese servicio. Intenta de nuevo."
        }
    }
}

/// Presentational: the snapshots draw it without a network.
struct MonthRolesContent: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    let month: String
    let load: MonthRolesLoad?
    var opening: String?
    let move: (Int) -> Void
    let open: (MonthRolesService) -> Void
    let retry: () -> Void
    @State private var group: Seats

    enum Seats: Hashable { case voices, players }

    init(
        month: String, load: MonthRolesLoad?, opening: String? = nil, group: Seats = .voices,
        move: @escaping (Int) -> Void, open: @escaping (MonthRolesService) -> Void, retry: @escaping () -> Void
    ) {
        self.month = month
        self.load = load
        self.opening = opening
        self.move = move
        self.open = open
        self.retry = retry
        _group = State(initialValue: group)
    }

    private var wide: Bool { sizeClass == .regular }
    /// The biggest letters leave no room for columns: each seat takes a line of its own.
    private var stacked: Bool { typeSize.isAccessibilitySize }
    private var columns: [MonthRolesColumn] {
        if wide { return MonthRolesColumn.allCases }
        return group == .voices ? MonthRolesColumn.voices : MonthRolesColumn.players
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            if !wide {
                BrandSegments<Seats>(
                    segments: [.init(value: .voices, label: "Voces"), .init(value: .players, label: "Banda y cabina")],
                    selection: $group
                )
            }
            switch load {
            case .none:
                VStack(spacing: 6) {
                    ForEach(0..<6, id: \.self) { _ in SkeletonBlock(height: 74, radius: BS.panelRadius) }
                }
            case .forbidden:
                QuietState("Los roles del mes son para los admins.", .closed)
            case .failed(let message):
                QuietState(message.isEmpty ? "No se pudo cargar." : message, .failed, run: retry)
            case .loaded(let answer) where answer.services.isEmpty:
                QuietState("No hay servicios en \(CalendarMath.monthName(month).lowercased()).", .icon("calendar"))
            case .loaded(let answer):
                sheet(answer)
            }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 24)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarMath.monthName(month))
                    .font(.bsDisplay(38, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityLabel("\(CalendarMath.monthName(month)) \(month.prefix(4))")
                    .accessibilityAddTraits(.isHeader)
                Text(countLine)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            Spacer(minLength: 4)
            arrow("chevron.left", label: "Mes anterior", by: -1)
            arrow("chevron.right", label: "Mes siguiente", by: 1)
        }
        .padding(.horizontal, 4)
    }

    private var countLine: String {
        if case .loaded(let answer) = load { return answer.countLine }
        return String(month.prefix(4))
    }

    private func arrow(_ symbol: String, label: String, by: Int) -> some View {
        Button { move(by) } label: {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1).padding(4))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!CalendarMath.isValid(CalendarMath.addMonths(month, by)))
        .accessibilityLabel(label)
    }

    private func sheet(_ answer: MonthRolesResponse) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if !stacked {
                HStack(spacing: MonthRolesRow.gap) {
                    Color.clear.frame(width: MonthRolesRow.dayWidth, height: 1)
                    ForEach(columns) { column in
                        Text(column.label.uppercased())
                            .font(.bsLabel(11))
                            .tracking(11 * 0.18)
                            .foregroundStyle(BS.inkDim)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.horizontal, MonthRolesRow.inset)
                // Each row says its own seats.
                .accessibilityHidden(true)
            }
            ForEach(answer.services) { service in
                Button { open(service) } label: {
                    MonthRolesRow(service: service, columns: columns, stacked: stacked, opening: opening == service.id)
                }
                .buttonStyle(CardPressStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken(service))
                .accessibilityHint("Abre el servicio")
                .accessibilityAddTraits(.isButton)
                .opacity(service.date < answer.today ? 0.6 : 1)
            }
            if answer.services.contains(where: { !$0.published }) {
                Label("Sin publicar: solo lo ven los admins", systemImage: "eye.slash")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .padding(.horizontal, 4)
                    .padding(.top, 4)
                    .accessibilityHidden(true)
            }
        }
    }

    private func spoken(_ service: MonthRolesService) -> String {
        var parts = [ServiceDay.longLabel(service.date).capitalizedFirst]
        if let heading = service.heading { parts.append(heading) }
        if !service.published { parts.append("sin publicar") }
        return ([parts.joined(separator: ", ")] + columns.compactMap { $0.spoken(of: service) }).joined(separator: ". ")
    }
}

/// One service: its day, then who holds each seat, one name under another.
struct MonthRolesRow: View {
    static let dayWidth: CGFloat = 44
    static let gap: CGFloat = 10
    static let inset: CGFloat = 12

    let service: MonthRolesService
    let columns: [MonthRolesColumn]
    let stacked: Bool
    let opening: Bool

    var body: some View {
        let leaf = ServiceDay.leaf(service.date)
        HStack(alignment: .top, spacing: Self.gap) {
            VStack(spacing: 2) {
                Text(leaf.weekday.uppercased())
                    .font(.bsLabel(11))
                    .tracking(11 * 0.12)
                    .foregroundStyle(ServiceTone(service.kind).color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Text(leaf.day)
                    .font(.bsDisplay(26))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if opening {
                    ProgressView().controlSize(.mini)
                } else if !service.published {
                    Image(systemName: "eye.slash")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(BS.warning)
                }
            }
            .frame(width: Self.dayWidth)
            VStack(alignment: .leading, spacing: 4) {
                if let heading = service.heading {
                    Text(heading)
                        .font(.bsBody(13, .semibold))
                        .foregroundStyle(ServiceTone(service.kind).color)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if stacked {
                    ForEach(columns) { column in
                        if let lines = column.lines(of: service) {
                            Text(column.label).font(.bsLabel(12)).foregroundStyle(BS.inkDim)
                            names(lines, column: column)
                        }
                    }
                } else {
                    HStack(alignment: .top, spacing: Self.gap) {
                        ForEach(columns) { column in
                            VStack(alignment: .leading, spacing: 1) {
                                if let lines = column.lines(of: service) {
                                    names(lines, column: column)
                                } else {
                                    Text("—").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Self.inset)
        .padding(.vertical, 8)
        .cardSurface(tone: ServiceTone(service.kind))
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func names(_ lines: [MonthRolesLine], column: MonthRolesColumn) -> some View {
        if lines.isEmpty {
            Text("Sin asignar")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
        }
        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
            (Text(line.seat.map { "\($0)  " } ?? "").foregroundColor(BS.inkDim)
                + Text(line.name).foregroundColor(column == .lead ? BS.ink : BS.inkMuted))
                .font(.bsBody(15, column == .lead ? .semibold : .regular))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
