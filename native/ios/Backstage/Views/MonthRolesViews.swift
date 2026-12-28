import SwiftUI

// «Roles del mes»: a whole month, one card per service: the day on its left, who sings as pills by seat, the band along the
// foot and «Falta» where nobody is. The first version (2026-12-26) was a table of the voices with the band behind a switch,
// which fitted a month on one screen; Frank preferred the cards of a picture he had («algo así pero más pulido, me gusta
// más», 2026-12-27): voices, band and what is missing are read together, for a screen and a half of height. A tap opens the
// service. The web (`ServicesRolesSheet.tsx`) and Android (`MonthRolesScreen.kt`) draw the same cards.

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

    private var wide: Bool { sizeClass == .regular }

    var body: some View {
        ScrollViewReader { page in
            content(page)
        }
    }

    private func content(_ page: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            switch load {
            case .none:
                AdaptiveCardStack(spacing: 10) {
                    ForEach(0..<4, id: \.self) { _ in SkeletonBlock(height: 190, radius: BS.panelRadius) }
                }
            case .forbidden:
                QuietState("Los roles del mes son para los admins.", .closed)
            case .failed(let message):
                QuietState(message.isEmpty ? "No se pudo cargar." : message, .failed, run: retry)
            case .loaded(let answer) where answer.services.isEmpty:
                QuietState("No hay servicios en \(CalendarMath.monthName(month).lowercased()).", .icon("calendar"))
            case .loaded(let answer):
                // The whole month before its cards: which days, and what is missing on each. A tap goes to the day.
                MonthRolesStrip(answer: answer) { service in
                    withAnimation(Motion.move) { page.scrollTo("dia-\(service.id)", anchor: .top) }
                }
                .padding(.bottom, 4)
                cards(answer)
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

    private func cards(_ answer: MonthRolesResponse) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            AdaptiveCardStack(spacing: 10) {
                ForEach(answer.services) { service in
                    Button { open(service) } label: {
                        MonthRolesCard(
                            service: service, draft: answer.mixed && !service.published, stacked: typeSize.isAccessibilitySize,
                            fills: wide, opening: opening == service.id
                        )
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(service.spoken)
                    .accessibilityHint("Abre el servicio")
                    .accessibilityAddTraits(.isButton)
                    .opacity(service.date < answer.today ? 0.6 : 1)
                    .id("dia-\(service.id)")
                }
            }
            if answer.mixed { legend("Sin publicar: solo lo ven los admins", "eye.slash", BS.warning) }
            if answer.services.contains(where: \.someoneAway) {
                legend("Marcó que no puede ese día", MonthRolesCard.awaySymbol, BS.availabilityInk)
            }
        }
    }

    /// What a sign on the cards means; each card already says it to VoiceOver.
    private func legend(_ text: String, _ symbol: String, _ tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: symbol).foregroundStyle(tint)
            Text(text).foregroundStyle(BS.inkDim)
        }
        .font(.bsBody(13))
        .padding(.horizontal, 4)
        .accessibilityHidden(true)
    }
}

/// One service: its day, who sings, and the band along the foot.
struct MonthRolesCard: View {
    static let awaySymbol = "calendar.badge.minus"
    /// The band's five fit across a phone; anything after them starts a second row.
    private static let across = 5

    let service: MonthRolesService
    /// Unpublished in a month that also has published ones.
    let draft: Bool
    /// The biggest letters leave no room for columns: each place takes a line of its own.
    let stacked: Bool
    /// In a grid: as tall as the tallest card beside it.
    let fills: Bool
    let opening: Bool

    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 54

    private var tone: ServiceTone { ServiceTone(service.kind) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if stacked {
                day
                singers
            } else {
                HStack(alignment: .top, spacing: 12) {
                    day
                    singers
                }
            }
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
            players
        }
        // Its own height always: a name shrinks for the width it has, never because the page was offered less height.
        .fixedSize(horizontal: false, vertical: true)
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .padding(.vertical, 12)
        .frame(maxHeight: fills ? .infinity : nil, alignment: .top)
        .cardSurface(tone: tone)
        .contentShape(Rectangle())
    }

    private var day: some View {
        let leaf = ServiceDay.leaf(service.date)
        return VStack(spacing: 5) {
            VStack(spacing: 0) {
                LeafHead(weekday: leaf.weekday, color: tone.fill, size: 11)
                Text(leaf.day)
                    .font(.bsDisplay(28))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .padding(.vertical, 5)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: stacked ? 96 : 52)
            .background(BS.base.opacity(0.6))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
            if opening {
                ProgressView().controlSize(.mini)
            } else if draft {
                Image(systemName: "eye.slash")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.warning)
            }
        }
    }

    private var singers: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let heading = service.heading {
                Text(heading)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(tone.color)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(service.singers) { place in
                if stacked {
                    label(place)
                    pills(place)
                } else {
                    HStack(alignment: .top, spacing: 6) {
                        // On the first row of pills, whose words sit 2 pt in.
                        label(place).padding(.top, 3).frame(width: labelWidth, alignment: .leading)
                        pills(place)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func label(_ place: MonthRolesPlace) -> some View {
        Text(place.label)
            .font(.bsBody(14))
            .foregroundStyle(BS.inkDim)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    private func pills(_ place: MonthRolesPlace) -> some View {
        FlowLayout(spacing: 6, lineSpacing: 6) {
            if place.people.isEmpty {
                Text("Falta")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.warning)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 2)
                    // Dashed: an empty seat's outline, the same one «Setlist pendiente» has.
                    .overlay(Capsule().strokeBorder(BS.warning.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
            }
            ForEach(Array(place.people.enumerated()), id: \.offset) { _, person in
                MonthRolesPill(person: person, kind: place.kind)
            }
        }
    }

    @ViewBuilder
    private var players: some View {
        let places = service.players
        if stacked {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(places) { cell($0) }
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(stride(from: 0, to: places.count, by: Self.across)), id: \.self) { start in
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(start..<(start + Self.across), id: \.self) { at in
                            Group {
                                if at < places.count { cell(places[at]) } else { Color.clear.frame(height: 1) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
        }
    }

    private func cell(_ place: MonthRolesPlace) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(place.label)
                .font(.bsBody(12))
                .foregroundStyle(BS.inkDim)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            if place.people.isEmpty {
                name("Falta").foregroundStyle(BS.warning)
            }
            ForEach(Array(place.people.enumerated()), id: \.offset) { _, person in
                HStack(spacing: 3) {
                    name(person.name).foregroundStyle(person.mine ? BS.positive : BS.ink)
                    if person.away {
                        Image(systemName: Self.awaySymbol).font(.system(size: 11)).foregroundStyle(BS.availabilityInk)
                    }
                }
            }
        }
    }

    /// A fifth of a phone is narrow: a long name shrinks before it is cut in the middle of a word.
    private func name(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15, .semibold))
            .lineLimit(max(1, text.split(separator: " ").count))
            .minimumScaleFactor(0.6)
    }
}

/// Who sings, as names and not as buttons: nothing here is pressed, so nothing is cyan. Who leads is told by weight and
/// ink (the row's own label says «Líderes»); a capsule is drawn only around a STATE: one's own name in the green of
/// «tú», someone who marked the day in the orange of «no puedo» with its sign.
private struct MonthRolesPill: View {
    let person: MonthRolesPerson
    let kind: MonthRolesPlace.Kind

    private var fill: Color { person.mine ? BS.positive.opacity(0.10) : .clear }

    private var ink: Color {
        if person.mine { return BS.positive }
        return kind == .lead ? BS.ink : BS.inkMuted
    }

    private var edge: (color: Color, width: CGFloat) {
        if person.away { return (BS.availability, 2) }
        if person.mine { return (BS.positive.opacity(0.5), 1) }
        return (.clear, 1)
    }

    /// Only a state has a capsule around it, and so its inset; a plain name sits on the row's own margin.
    private var framed: Bool { person.mine || person.away }

    var body: some View {
        HStack(spacing: 4) {
            Text(person.name).font(.bsBody(kind == .lead ? 17 : 15, kind == .lead ? .extrabold : .regular))
            if person.away {
                Image(systemName: MonthRolesCard.awaySymbol).font(.system(size: 12)).foregroundStyle(BS.availabilityInk)
            }
        }
        .foregroundStyle(ink)
        .padding(.horizontal, framed ? 10 : 0)
        .padding(.trailing, framed ? 0 : 6)
        .padding(.vertical, 2)
        .background(Capsule().fill(fill))
        .overlay(Capsule().strokeBorder(edge.color, lineWidth: edge.width))
    }
}
