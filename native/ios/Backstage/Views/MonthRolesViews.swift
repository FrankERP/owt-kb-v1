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
                Image(systemName: "person.3.fill")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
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
            .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.card))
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
                // The Admin stack opens no songs of its own; a service's setlist does, as everywhere else.
                .environment(\.openSong) { song = $0 }
                .navigationDestination(item: $song) { SongView(seed: $0) }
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
        VStack(alignment: .leading, spacing: 12) {
            header
            switch load {
            case .none:
                AdaptiveCardStack(spacing: 12) {
                    ForEach(0..<4, id: \.self) { _ in SkeletonBlock(height: 190, radius: BS.panelRadius) }
                }
            case .forbidden:
                QuietState("Los roles del mes son para los admins.", .closed)
            case .failed(let message):
                QuietState(message.isEmpty ? "No se pudo cargar." : message, .failed, run: retry)
            case .loaded(let answer) where answer.services.isEmpty:
                QuietState("No hay servicios en \(CalendarMath.monthName(month).lowercased()).", .icon("calendar"))
            case .loaded(let answer):
                cards(answer)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 24)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarMath.monthName(month))
                    .font(.bsDisplay(50, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityLabel("\(CalendarMath.monthName(month)) \(month.prefix(4))")
                    .accessibilityAddTraits(.isHeader)
                Text(countLine)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
            }
            Spacer(minLength: 4)
            HStack(spacing: 0) {
                arrow("chevron.left", label: "Mes anterior", by: -1)
                arrow("chevron.right", label: "Mes siguiente", by: 1)
            }
            .background(Capsule().fill(BS.ink.opacity(0.08)))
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
                .foregroundStyle(BS.accent)
                .frame(width: 48, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!CalendarMath.isValid(CalendarMath.addMonths(month, by)))
        .accessibilityLabel(label)
    }

    private func cards(_ answer: MonthRolesResponse) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            AdaptiveCardStack(spacing: 12) {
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
                }
            }
            if answer.mixed { legend("Sin publicar: solo lo ven los admins", "eye.slash.fill", BS.inkMuted) }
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

/// One service: its day in its paint down the side, who sings, and the band. Nobody has a colour: a leader is large, the BGVs
/// plain, the Coro light. The only blocks are the day and what is missing, so a month is read by going down it.
struct MonthRolesCard: View {
    static let awaySymbol = "calendar.badge.minus"

    let service: MonthRolesService
    /// Unpublished in a month that also has published ones.
    let draft: Bool
    /// The biggest letters leave no room for columns: each place takes a line of its own.
    let stacked: Bool
    /// In a grid: as tall as the tallest card beside it.
    let fills: Bool
    let opening: Bool

    /// The band in three across: a name reads whole, which in five it did not.
    private static let across = 3
    private static let side: CGFloat = 66
    private var paint: Color { ServiceTone(service.kind).paint }
    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 56

    var body: some View {
        let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .top, spacing: 0))
        layout {
            DateSide(date: service.date, paint: stacked ? paint : .clear, month: false, width: Self.side)
                .overlay(alignment: stacked ? .trailing : .bottom) { mark.padding(14) }
            VStack(alignment: .leading, spacing: 14) {
                if let heading = service.heading {
                    Text(heading)
                        .font(.bsDisplay(22, relativeTo: .title3))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                singers
                players
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // Its own height always: a name shrinks for the width it has, never because the page was offered less height.
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxHeight: fills ? .infinity : nil, alignment: .top)
        // Behind the whole card: in a grid it is as tall as the one beside it.
        .background(alignment: .leading) { if !stacked { Rectangle().fill(paint).frame(width: Self.side) } }
        .cardSurface()
        .contentShape(Rectangle())
    }

    /// Not published yet, or on its way to its page.
    @ViewBuilder
    private var mark: some View {
        if opening {
            ProgressView().controlSize(.small).tint(BS.onPaint)
        } else if draft {
            Image(systemName: "eye.slash.fill")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(BS.onPaint)
        }
    }

    private var singers: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(service.singers) { place in
                let layout = stacked
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 1)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    label(place).frame(width: stacked ? nil : labelWidth, alignment: .leading)
                    FlowLayout(spacing: 12, lineSpacing: 2) {
                        if place.people.isEmpty { MissingSeat() }
                        ForEach(Array(place.people.enumerated()), id: \.offset) { _, person in
                            MonthRolesName(person: person, kind: place.kind)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func label(_ place: MonthRolesPlace) -> some View {
        Text(place.label)
            .font(.bsBody(14))
            .foregroundStyle(BS.inkDim)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    private var players: some View {
        let places = service.players
        return VStack(alignment: .leading, spacing: 10) {
            if stacked {
                ForEach(places) { cell($0) }
            } else {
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
            label(place)
            if place.people.isEmpty { MissingSeat() }
            ForEach(Array(place.people.enumerated()), id: \.offset) { _, person in
                MonthRolesName(person: person, kind: place.kind)
            }
        }
    }
}

/// «Falta»: the one solid block inside a card, so an empty seat is found without reading.
private struct MissingSeat: View {
    var body: some View {
        Text("Falta")
            .font(.bsBody(15, .extrabold))
            .foregroundStyle(BS.onPaint)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BS.paintWarning))
            .padding(.vertical, 1)
    }
}

/// A name, by its place: its size and weight say the rank, green says it is you, and the orange sign that they marked that
/// day as one they cannot serve.
private struct MonthRolesName: View {
    let person: MonthRolesPerson
    let kind: MonthRolesPlace.Kind

    private var ink: Color {
        if person.away { return BS.availabilityInk }
        if person.mine { return BS.positive }
        return kind == .coro ? BS.inkMuted : BS.ink
    }

    private var font: Font {
        switch kind {
        case .lead: .bsBody(19, .extrabold)
        case .bgv, .band: .bsBody(16, .semibold)
        case .coro: .bsBody(16)
        }
    }

    var body: some View {
        let shown = person.mine ? "Tú · \(person.name)" : person.name
        HStack(spacing: 4) {
            Text(shown)
                .font(font)
                .lineLimit(kind == .band ? max(1, person.name.split(separator: " ").count) : 2)
                .minimumScaleFactor(0.7)
            if person.away {
                Image(systemName: MonthRolesCard.awaySymbol).font(.system(size: 14, weight: .semibold))
            }
        }
        .foregroundStyle(ink)
    }
}
