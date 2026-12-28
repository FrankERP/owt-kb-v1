import SwiftUI

// «Roles del mes»: a whole month, one card per service: the day on its left, who sings as pills by seat, the band along the
// foot and «Falta» where nobody is. The first version (2026-12-26) was a table of the voices with the band behind a switch,
// which fitted a month on one screen; Frank preferred the cards of a picture he had («algo así pero más pulido, me gusta
// más», 2026-12-27): voices, band and what is missing are read together, for a screen and a half of height. A tap opens the
// service. The web (`ServicesRolesSheet.tsx`) and Android (`MonthRolesScreen.kt`) draw the same cards.
//
// In 2.0 the whole month stands over them on one screen (`RolesBoard`): a column per day, a line per place, an amber square
// where nobody is. The cards keep the names. The days are the track, each with how many places it still needs.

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
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BS.ink.opacity(0.07)))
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

    /// The day being read.
    @State private var places = RunPlaces()

    /// The track: the month's services, each with the places nobody has.
    private func pista(_ reader: ScrollViewProxy) -> Pista? {
        guard case .loaded(let answer)? = controller.phase else { return nil }
        let places = self.places
        places.order = answer.services.map(\.id)
        return Pista(
            label: "Servicios del mes",
            stops: answer.services.map { service in
                let leaf = ServiceDay.leaf(service.date)
                let missing = service.missing
                return PistaStop(
                    id: service.id, over: leaf.weekday.uppercased(), short: leaf.day, name: "\(leaf.weekday) \(leaf.day)",
                    color: ServiceTone(service.kind).fill, missing: missing,
                    spoken: ServiceDay.longLabel(service.date) + (missing > 0 ? (missing == 1 ? ", falta 1 lugar" : ", faltan \(missing) lugares") : "")
                )
            },
            live: { places.current },
            pick: { id in
                places.go(id)
                withAnimation(Motion.slide) { reader.scrollTo(id, anchor: .top) }
            }
        )
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                MonthRolesContent(
                    month: controller.month,
                    load: controller.phase,
                    opening: opening,
                    places: places,
                    jump: { id in
                        places.go(id)
                        withAnimation(Motion.slide) { reader.scrollTo(id, anchor: .top) }
                    },
                    move: { by in Task { await controller.show(CalendarMath.addMonths(controller.month, by), read: model.loadMonthRoles) } },
                    open: { service in Task { await open(service) } },
                    retry: { Task { await read() } }
                )
            }
            .pista(pista(reader))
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
    /// Where each day's card stands, for the track; nil in a test.
    var places: RunPlaces?
    /// To a day's card, from the board.
    var jump: ((String) -> Void)?
    /// Whose month is marked on the board and the cards.
    @State private var person: String?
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
                // The biggest letters keep the cards alone, which say everything the board does.
                let holes = answer.services.reduce(0) { $0 + $1.missing }
                if holes > 0 {
                    // What the amber squares are, in words and with how many.
                    HStack(spacing: 6) {
                        MissingTag(text: holes == 1 ? "Falta 1 lugar" : "Faltan \(holes) lugares")
                        Text("en \(answer.services.filter { $0.missing > 0 }.count) días").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    }
                    .accessibilityElement(children: .combine)
                }
                if !typeSize.isAccessibilitySize {
                    RolesBoard(answer: answer, wide: wide, person: person) { id in if let jump { jump(id) } }
                        .padding(.top, 4)
                    MonthPeople(answer: answer, person: $person)
                        .padding(.bottom, 10)
                }
                cards(answer)
            }
        }
        .onChange(of: month) { _, _ in person = nil }
        .padding(.horizontal, 16)
        .padding(.bottom, 24)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarMath.monthName(month))
                    .font(.bsDisplay(44, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityLabel("\(CalendarMath.monthName(month)) \(month.prefix(4))")
                    .accessibilityAddTraits(.isHeader)
                Text(countLine)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 4)
            arrow("chevron.left", label: "Mes anterior", by: -1)
            arrow("chevron.right", label: "Mes siguiente", by: 1)
        }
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
                .background(Circle().fill(BS.ink.opacity(0.10)).padding(3))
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
                            fills: wide, opening: opening == service.id, person: person
                        )
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(service.spoken)
                    .accessibilityHint("Abre el servicio")
                    .accessibilityAddTraits(.isButton)
                    .opacity(service.date < answer.today ? 0.6 : 1)
                    .runPlace(service.id, in: places)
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
    /// Three across, so a name is read whole.
    private static let across = 3

    let service: MonthRolesService
    /// Unpublished in a month that also has published ones.
    let draft: Bool
    /// The biggest letters leave no room for columns: each place takes a line of its own.
    let stacked: Bool
    /// In a grid: as tall as the tallest card beside it.
    let fills: Bool
    let opening: Bool
    /// Whose month is marked: everyone else steps back.
    var person: String?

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
            players.padding(.leading, stacked ? 0 : 64)
        }
        // Its own height always: a name shrinks for the width it has, never because the page was offered less height.
        .fixedSize(horizontal: false, vertical: true)
        .padding(14)
        .frame(maxHeight: fills ? .infinity : nil, alignment: .top)
        .cardSurface(tone: tone)
        .contentShape(Rectangle())
    }

    private var day: some View {
        let leaf = ServiceDay.leaf(service.date)
        return VStack(spacing: 5) {
            VStack(spacing: 0) {
                Text(leaf.weekday.uppercased())
                    .font(.bsLabel(11))
                    .tracking(11 * 0.12)
                    .foregroundStyle(BS.onFill)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 3)
                    .background(tone.fill)
                Text(leaf.day)
                    .font(.bsDisplay(28))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .padding(.vertical, 5)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: stacked ? 96 : 52)
            .background(BS.base.opacity(0.7))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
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
                        label(place).padding(.top, place.kind == .lead ? 4 : 1).frame(width: labelWidth, alignment: .leading)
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
        FlowLayout(spacing: 12, lineSpacing: 2) {
            if place.people.isEmpty { MissingTag() }
            ForEach(Array(place.people.enumerated()), id: \.offset) { _, one in
                HStack(spacing: 4) {
                    // Who leads is read first: bigger, in the voices' colour. The rest by weight.
                    Text(one.name)
                        .font(place.kind == .lead ? .bsBody(19, .extrabold) : .bsBody(16, place.kind == .bgv ? .semibold : .regular))
                        .foregroundStyle(one.mine ? BS.positive : place.kind == .lead ? BS.voces : BS.ink)
                    if one.away { away }
                }
                .opacity(dims(one) ? 0.3 : 1)
            }
        }
    }

    private func dims(_ one: MonthRolesPerson) -> Bool { person != nil && person != one.name }

    private var away: some View {
        Image(systemName: Self.awaySymbol).font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.availabilityInk)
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
            if place.people.isEmpty { MissingTag() }
            ForEach(Array(place.people.enumerated()), id: \.offset) { _, one in
                HStack(spacing: 3) {
                    name(one.name).foregroundStyle(one.mine ? BS.positive : BS.ink)
                    if one.away { away }
                }
                .opacity(dims(one) ? 0.3 : 1)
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

/// «Falta», on the solid amber that means only that.
struct MissingTag: View {
    var text = "Falta"

    var body: some View {
        Text(text)
            .font(.bsBody(14, .extrabold))
            .foregroundStyle(BS.onBrand)
            .padding(.horizontal, 8)
            .padding(.vertical, 1)
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BS.missingFill))
    }
}

// MARK: The month on one screen

extension MonthRolesService {
    /// The places nobody has.
    var missing: Int { (singers + players).filter(\.people.isEmpty).count }
}

/// A line of the board: one place all month.
private struct BoardLine: Identifiable {
    let label: String
    let short: String
    let kind: MonthRolesPlace.Kind
    var id: String { label }
}

/// The whole month: a column per service under its day, a line per place, two letters per person (the name where there is
/// room for it). What nobody has is an open amber square, so a hole is seen before a single name is read. A tap on a column
/// goes to that day's card.
struct RolesBoard: View {
    let answer: MonthRolesResponse
    let wide: Bool
    let person: String?
    let jump: (String) -> Void

    private static let gap: CGFloat = 3

    private var lines: [BoardLine] {
        var out: [BoardLine] = []
        var seen = Set<String>()
        for service in answer.services {
            for place in service.singers where seen.insert(place.label).inserted {
                out.append(BoardLine(label: place.label, short: place.label, kind: place.kind))
            }
        }
        // The band before the booth, in the order it is said; «Banda» alone is a band with nobody, which marks its five.
        for label in ["Batería", "Bajo", "Eléctrica", "Acústica", "Keys"] where seen.insert(label).inserted {
            out.append(BoardLine(label: label, short: label, kind: .band))
        }
        for service in answer.services {
            for place in service.players where place.label != "Banda" && seen.insert(place.label).inserted {
                out.append(BoardLine(label: place.label, short: place.label, kind: .band))
            }
        }
        return out
    }

    var body: some View {
        let lines = self.lines
        Grid(alignment: .center, horizontalSpacing: Self.gap, verticalSpacing: Self.gap) {
            GridRow {
                Color.clear.frame(width: wide ? 76 : 58, height: 1)
                ForEach(answer.services) { service in head(service) }
            }
            ForEach(lines) { line in
                GridRow {
                    Text(line.short)
                        .font(.bsBody(wide ? 14 : 12, .semibold))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(width: wide ? 76 : 58, alignment: .leading)
                    ForEach(answer.services) { service in
                        cell(service, line)
                    }
                }
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .overlay { columns }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private var spoken: String {
        let holes = answer.services.reduce(0) { $0 + $1.missing }
        return holes == 0 ? "El mes entero, todo cubierto" : "El mes entero, \(holes == 1 ? "falta 1 lugar" : "faltan \(holes) lugares"). Los nombres están abajo, por día."
    }

    /// Each column is one button, as tall as the board.
    private var columns: some View {
        HStack(spacing: Self.gap) {
            Color.clear.frame(width: wide ? 76 : 58).allowsHitTesting(false)
            ForEach(answer.services) { service in
                Button { jump(service.id) } label: { Color.clear.contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            }
        }
    }

    private func head(_ service: MonthRolesService) -> some View {
        let leaf = ServiceDay.leaf(service.date)
        return VStack(spacing: -2) {
            Text(leaf.weekday.prefix(wide ? 3 : 1).uppercased())
                .font(.bsBody(10, .extrabold))
            Text(leaf.day)
                .font(.bsDisplay(19, relativeTo: .body))
                .monospacedDigit()
        }
        .foregroundStyle(BS.onFill)
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(ServiceTone(service.kind).fill))
        // Only the admins see it yet.
        .opacity(service.published ? 1 : 0.62)
        .padding(.bottom, 3)
    }

    @ViewBuilder
    private func cell(_ service: MonthRolesService, _ line: BoardLine) -> some View {
        let places = service.singers + service.players
        let place = places.first { $0.label == line.label }
        let noBand = line.kind == .band && ["Batería", "Bajo", "Eléctrica", "Acústica", "Keys"].contains(line.label) && places.contains { $0.label == "Banda" }
        let square = RoundedRectangle(cornerRadius: 6, style: .continuous)
        if place?.people.isEmpty == true || noBand {
            // Open, with an edge: a place that waits, not one more thing on the board.
            square.fill(BS.missingFill.opacity(0.30))
                .overlay(square.strokeBorder(BS.warning, lineWidth: 1.5))
                .frame(maxWidth: .infinity, minHeight: 20, maxHeight: .infinity)
        } else if let place {
            VStack(spacing: 0) {
                ForEach(Array(place.people.enumerated()), id: \.offset) { _, one in
                    Text(wide ? one.name : String(one.name.prefix(2)))
                        .font(.bsBody(wide ? 13 : 12, place.kind == .lead ? .extrabold : .semibold))
                        .underline(one.away, color: BS.availability)
                        .foregroundStyle(person == one.name ? BS.onBrand : one.mine ? BS.positive : place.kind == .lead ? BS.voces : BS.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .padding(.horizontal, 2)
                        .frame(maxWidth: .infinity, minHeight: 17)
                        .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(person == one.name ? BS.brand : .clear))
                        .opacity(person != nil && person != one.name ? 0.35 : 1)
                }
            }
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, minHeight: 20, maxHeight: .infinity)
            .background(square.fill(BS.ink.opacity(0.06)))
        } else {
            // A place that day does not have (a Saturday's Coro).
            Color.clear.frame(maxWidth: .infinity, minHeight: 20, maxHeight: .infinity)
        }
    }
}

/// Everyone of the month with how many services they have, the most first: a tap marks one person on the board and the
/// cards, a second one takes the mark away.
private struct MonthPeople: View {
    let answer: MonthRolesResponse
    @Binding var person: String?

    private var counts: [(name: String, mine: Bool, count: Int)] {
        var out: [String: (mine: Bool, count: Int)] = [:]
        for service in answer.services {
            var here = Set<String>()
            for one in (service.singers + service.players).flatMap(\.people) where here.insert(one.name).inserted {
                let was = out[one.name] ?? (false, 0)
                out[one.name] = (was.mine || one.mine, was.count + 1)
            }
        }
        return out.map { (name: $0.key, mine: $0.value.mine, count: $0.value.count) }
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.name.localizedCompare($1.name) == .orderedAscending }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(counts, id: \.name) { one in
                    let on = person == one.name
                    Button {
                        withAnimation(Motion.fade) { person = on ? nil : one.name }
                    } label: {
                        HStack(spacing: 5) {
                            Text(one.name).foregroundStyle(on ? BS.onBrand : one.mine ? BS.positive : BS.ink)
                            Text("\(one.count)").monospacedDigit().foregroundStyle(on ? BS.onBrand : BS.inkDim)
                        }
                        .font(.bsBody(15, .semibold))
                        .padding(.horizontal, 11)
                        .frame(minHeight: 34)
                        .background(Capsule().fill(on ? BS.brand : .clear))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("\(one.name), \(one.count == 1 ? "1 servicio" : "\(one.count) servicios")")
                    .accessibilityHint("Marca sus días")
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, 6)
        }
        .padding(.horizontal, -16)
        .haptic(.pick, trigger: person)
    }
}
