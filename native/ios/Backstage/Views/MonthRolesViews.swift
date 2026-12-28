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
        ScrollViewReader { reader in
        ScrollView {
            MonthRolesContent(
                month: controller.month,
                load: controller.phase,
                opening: opening,
                show: { id in withAnimation(Motion.slide) { reader.scrollTo(id, anchor: .top) } },
                move: { by in Task { await controller.show(CalendarMath.addMonths(controller.month, by), read: model.loadMonthRoles) } },
                open: { service in Task { await open(service) } },
                retry: { Task { await read() } }
            )
        }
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
    /// The map's way to a service's card.
    var show: (String) -> Void = { _ in }
    let move: (Int) -> Void
    let open: (MonthRolesService) -> Void
    let retry: () -> Void

    private var wide: Bool { sizeClass == .regular }

    var body: some View {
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
                cards(answer)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 24)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarMath.monthName(month))
                    .font(.bsDisplay(46, relativeTo: .largeTitle))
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
                .floatingGlass(in: Circle())
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!CalendarMath.isValid(CalendarMath.addMonths(month, by)))
        .accessibilityLabel(label)
    }

    private func cards(_ answer: MonthRolesResponse) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if !typeSize.isAccessibilitySize {
                MonthRolesMap(services: answer.services, today: answer.today, marksDrafts: answer.mixed, show: show)
                    .padding(.top, 4)
                    .padding(.bottom, 10)
            }
            AdaptiveCardStack(spacing: 14) {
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
                    .id(service.id)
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

/// The whole month on one screen: a column a week, Saturday over Sunday, each service its own small stage. An empty spot is
/// a dashed ring and its count is written under it, so what is missing is seen before a single name is read. A tap goes to
/// that service's card.
struct MonthRolesMap: View {
    let services: [MonthRolesService]
    let today: String
    let marksDrafts: Bool
    let show: (String) -> Void

    private struct Week: Identifiable {
        let id: Int
        var saturday: MonthRolesService?
        var sunday: MonthRolesService?
        var others: [MonthRolesService] = []
    }

    /// Weeks from Monday, so a weekend is never cut in two.
    private var weeks: [Week] {
        var out: [Week] = []
        for service in services {
            let id = (ServiceDay.daysBetween("2024-01-01", service.date) ?? 0) / 7
            if out.last?.id != id { out.append(Week(id: id)) }
            let last = out.count - 1
            if service.kind == .saturday, out[last].saturday == nil {
                out[last].saturday = service
            } else if service.kind == .sunday, out[last].sunday == nil {
                out[last].sunday = service
            } else {
                out[last].others.append(service)
            }
        }
        return out
    }

    var body: some View {
        let weeks = self.weeks
        VStack(spacing: 8) {
            row(weeks) { $0.saturday }
            row(weeks) { $0.sunday }
            ForEach(weeks.flatMap(\.others)) { wide($0) }
        }
        .frame(maxWidth: 620)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    private func row(_ weeks: [Week], _ pick: @escaping (Week) -> MonthRolesService?) -> some View {
        HStack(spacing: 8) {
            ForEach(weeks) { week in
                if let service = pick(week) {
                    cell(service)
                } else {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(BS.ink.opacity(0.08), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                        .frame(maxWidth: .infinity)
                        .frame(height: 96)
                        .accessibilityHidden(true)
                }
            }
        }
    }

    private func cell(_ service: MonthRolesService) -> some View {
        let leaf = ServiceDay.leaf(service.date)
        let tone = ServiceTone(service.kind)
        let escena = Escena(service)
        return Button { show(service.id) } label: {
            VStack(spacing: 0) {
                EscenaMini(escena: escena, color: tone.fill, width: 62, height: 42)
                    .padding(.top, 24)
                    .overlay(alignment: .top) {
                        HStack(spacing: 3) {
                            Text(leaf.weekday).font(.bsBody(11, .semibold)).foregroundStyle(BS.inkMuted)
                            Text(leaf.day).font(.bsDisplay(18)).monospacedDigit().foregroundStyle(BS.ink)
                        }
                        .padding(.top, 3)
                    }
                state(service, escena).padding(.top, 5)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 96, alignment: .top)
            .background(LinearGradient(colors: [tone.fill.opacity(0.30), tone.fill.opacity(0.06)], startPoint: .top, endPoint: .bottom))
            .background(BS.card)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(service.date < today ? 0.55 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityLabel(spoken(service, escena))
        .accessibilityHint("Va a ese servicio")
    }

    /// A special has a name, and no weekend to stand under.
    private func wide(_ service: MonthRolesService) -> some View {
        let leaf = ServiceDay.leaf(service.date)
        let tone = ServiceTone(service.kind)
        let escena = Escena(service)
        return Button { show(service.id) } label: {
            HStack(spacing: 12) {
                EscenaMini(escena: escena, color: tone.fill, width: 62, height: 42)
                VStack(alignment: .leading, spacing: 1) {
                    Text("\(leaf.weekday) \(leaf.day)").font(.bsBody(12, .semibold)).foregroundStyle(BS.inkMuted)
                    Text(service.title).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                }
                Spacer(minLength: 4)
                state(service, escena)
            }
            .padding(.horizontal, 8)
            .padding(.trailing, 6)
            .frame(minHeight: 58)
            .background(LinearGradient(colors: [tone.fill.opacity(0.28), tone.fill.opacity(0.06)], startPoint: .leading, endPoint: .trailing))
            .background(BS.card)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(service.date < today ? 0.55 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityLabel(spoken(service, escena))
        .accessibilityHint("Va a ese servicio")
    }

    private func state(_ service: MonthRolesService, _ escena: Escena) -> some View {
        HStack(spacing: 3) {
            if marksDrafts, !service.published { Image(systemName: "eye.slash").font(.system(size: 10, weight: .semibold)) }
            Text(escena.missing == 0 ? "Completo" : escena.missing == 1 ? "Falta 1" : "Faltan \(escena.missing)")
                .font(.bsBody(12, .semibold))
        }
        .foregroundStyle(escena.missing == 0 ? BS.inkMuted : BS.warning)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }

    private func spoken(_ service: MonthRolesService, _ escena: Escena) -> String {
        [
            ServiceDay.longLabel(service.date), service.heading, service.published ? nil : "sin publicar",
            escena.missing == 0 ? "completo" : escena.missing == 1 ? "falta 1" : "faltan \(escena.missing)",
        ].compactMap { $0 }.joined(separator: ", ")
    }
}

/// One service with its names where the people stand: the band behind, the voices in the middle, who leads at the front and
/// larger. The same place every time, so a month of cards is compared by looking at one spot.
struct MonthRolesCard: View {
    static let awaySymbol = "calendar.badge.minus"

    let service: MonthRolesService
    /// Unpublished in a month that also has published ones.
    let draft: Bool
    /// The biggest letters leave no room for a stage: each place takes a line of its own.
    let stacked: Bool
    /// In a grid: as tall as the tallest card beside it.
    let fills: Bool
    let opening: Bool

    private var tone: ServiceTone { ServiceTone(service.kind) }

    var body: some View {
        let escena = Escena(service)
        VStack(alignment: .leading, spacing: 0) {
            head
                .padding(.horizontal, 16)
                .padding(.top, 14)
            if stacked {
                list.padding(16)
            } else {
                VStack(spacing: 10) {
                    ForEach(Array(bandRows(escena).enumerated()), id: \.offset) { _, row in
                        HStack(alignment: .top, spacing: 4) {
                            ForEach(row) { seat($0).frame(maxWidth: .infinity) }
                        }
                    }
                    VStack(spacing: 3) {
                        ForEach(service.singers.filter { $0.kind != .lead }) { voices($0) }
                    }
                    leads
                }
                .padding(.horizontal, 10)
                .padding(.top, 12)
                .padding(.bottom, 22)
                .frame(maxWidth: .infinity)
                .background { EscenaLight(color: tone.fill, curve: 12).padding(.top, -70).opacity(0.72) }
                if !escena.booth.isEmpty {
                    booth(escena.booth)
                        .padding(.horizontal, 16)
                        .padding(.top, 8)
                        .padding(.bottom, 12)
                }
            }
            Spacer(minLength: 0)
        }
        // Its own height always: a name shrinks for the width it has, never because the page was offered less height.
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxHeight: fills ? .infinity : nil, alignment: .top)
        .cardSurface()
        .contentShape(Rectangle())
    }

    private func bandRows(_ escena: Escena) -> [[EscenaPlace]] { escena.rows.filter { !($0.first?.sings ?? true) } }

    /// «Sáb 2 · Noche de adoración», and what is missing said in words.
    private var head: some View {
        let leaf = ServiceDay.leaf(service.date)
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                day(leaf)
                Spacer(minLength: 6)
                state
            }
            VStack(alignment: .leading, spacing: 2) {
                day(leaf)
                state
            }
        }
    }

    private func day(_ leaf: (weekday: String, day: String, month: String)) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(leaf.weekday) \(leaf.day)")
                .font(.bsDisplay(28, relativeTo: .title2))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
            if let heading = service.heading {
                Text(heading)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(tone.color)
                    .lineLimit(2)
            }
        }
    }

    private var state: some View {
        HStack(spacing: 8) {
            if opening { ProgressView().controlSize(.mini) }
            if draft {
                Image(systemName: "eye.slash").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.warning)
            }
            let missing = (service.singers + service.players).filter(\.people.isEmpty).map { $0.label.lowercased() }
            if !missing.isEmpty {
                Text("Falta \(joinNames(missing))")
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.warning)
                    .lineLimit(2)
            }
        }
    }

    private func words(_ person: EscenaPlace) -> Text {
        let name = Text(person.name ?? "Falta").foregroundColor(person.name == nil ? BS.warning : person.mine ? BS.positive : BS.ink)
        guard person.away else { return name }
        return name + Text(" ") + Text(Image(systemName: Self.awaySymbol)).foregroundColor(BS.availabilityInk)
    }

    private func words(_ person: MonthRolesPerson) -> Text {
        words(EscenaPlace(id: "", name: person.name, seat: "", mine: person.mine, away: person.away))
    }

    /// A player: what they play over their name.
    private func seat(_ place: EscenaPlace) -> some View {
        VStack(spacing: 1) {
            Text(place.seat)
                .font(.bsBody(12))
                .foregroundStyle(BS.inkMuted)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            words(place)
                .font(.bsBody(15, .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, 5)
                .padding(.vertical, 1)
                .overlay {
                    if place.name == nil {
                        Capsule().strokeBorder(BS.warning, style: StrokeStyle(lineWidth: 1, dash: [3, 2.5]))
                    }
                }
        }
    }

    /// «BGV Camila, Elisa y Greta».
    private func voices(_ place: MonthRolesPlace) -> some View {
        let label = Text(place.kind == .bgv ? "BGV  " : "Coro  ").foregroundColor(BS.voces)
        let names = place.people.isEmpty ? Text("Falta").foregroundColor(BS.warning) : joined(place.people)
        return (label + names)
            .font(.bsBody(15, .semibold))
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var leads: some View {
        let people = service.singers.first { $0.kind == .lead }?.people ?? []
        return VStack(spacing: 0) {
            Text("Lead").font(.bsBody(12, .semibold)).foregroundStyle(BS.voces)
            (people.isEmpty ? Text("Falta").foregroundColor(BS.warning) : joined(people, last: " y "))
                .font(.bsDisplay(26, relativeTo: .title2))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 2)
    }

    private func joined(_ people: [MonthRolesPerson], last: String = " · ") -> Text {
        var out = Text("")
        for (index, person) in people.enumerated() {
            if index > 0 { out = out + Text(index == people.count - 1 ? last : " · ").foregroundColor(BS.inkMuted) }
            out = out + words(person)
        }
        return out
    }

    private func booth(_ people: [EscenaPlace]) -> some View {
        var line = Text("")
        for (index, person) in people.enumerated() {
            if index > 0 { line = line + Text("     ") }
            line = line + Text("\(person.seat)  ").foregroundColor(BS.inkMuted) + words(person)
        }
        return line
            .font(.bsBody(14, .semibold))
            .frame(maxWidth: .infinity)
            .multilineTextAlignment(.center)
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(service.singers + service.players) { place in
                VStack(alignment: .leading, spacing: 0) {
                    Text(place.label).font(.bsBody(14)).foregroundStyle(place.kind == .band ? BS.inkMuted : BS.voces)
                    (place.people.isEmpty ? Text("Falta").foregroundColor(BS.warning) : joined(place.people))
                        .font(.bsBody(17, .semibold))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}
