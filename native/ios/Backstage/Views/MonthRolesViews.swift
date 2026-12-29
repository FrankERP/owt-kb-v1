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
        ScrollViewReader { page in
            ScrollView {
                MonthRolesContent(
                    month: controller.month,
                    load: controller.phase,
                    opening: opening,
                    move: { by in Task { await controller.show(CalendarMath.addMonths(controller.month, by), read: model.loadMonthRoles) } },
                    open: { service in Task { await open(service) } },
                    retry: { Task { await read() } },
                    jump: { weekend in withAnimation(Motion.slide) { page.scrollTo(weekend, anchor: .top) } }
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
    let move: (Int) -> Void
    let open: (MonthRolesService) -> Void
    let retry: () -> Void
    /// Brings a weekend's table to the top of the page; nil where nothing scrolls (a test).
    var jump: ((String) -> Void)?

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

    /// The month at a glance, then weekend after weekend: Saturday on the left, Sunday on the right, a seat on each line.
    private func cards(_ answer: MonthRolesResponse) -> some View {
        let weekends = Weekend<MonthRolesService>.group(answer.services) { $0.date }
        let stacked = typeSize.isAccessibilitySize
        return VStack(alignment: .leading, spacing: 12) {
            MonthRolesMap(services: answer.services, today: answer.today) { service in
                jump?(MonthRolesRows.anchor(WeekendMath.saturday(of: service.date)))
            }
            FlowLayout(spacing: 14, lineSpacing: 6) {
                legend("Cubierto", "circle.fill", BS.inkMuted)
                if answer.services.contains(where: \.hasMine) { legend("Tú", MonthRolesRows.mineSymbol, BS.positive) }
                if answer.services.contains(where: \.hasMissing) { legend("Falta", "exclamationmark.circle", BS.warning) }
                if answer.services.contains(where: \.someoneAway) {
                    legend("Marcó que no puede", MonthRolesRows.awaySymbol, BS.availabilityInk)
                }
                if answer.mixed { legend("Sin publicar: solo admins", "eye.slash", BS.warning) }
            }
            .padding(.bottom, 4)
            AdaptiveCardStack(spacing: 18) {
                ForEach(weekends) { weekend in
                    let days = weekend.saturday + weekend.sunday
                    VStack(alignment: .leading, spacing: 8) {
                        Text(weekend.title)
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.inkMuted)
                            .padding(.horizontal, 4)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(weekend.others) { service in
                            table([.service(service)], answer)
                        }
                        if stacked {
                            ForEach(days) { service in
                                table([.service(service)], answer)
                            }
                        } else if !days.isEmpty {
                            table(MonthRolesTable.Column.pair(weekend), answer)
                        }
                    }
                    .id(MonthRolesRows.anchor(weekend.id))
                }
            }
        }
    }

    private func table(_ columns: [MonthRolesTable.Column], _ answer: MonthRolesResponse) -> some View {
        MonthRolesTable(
            columns: columns, today: answer.today, mixed: answer.mixed, opening: opening,
            stacked: typeSize.isAccessibilitySize, open: open
        )
    }

    /// What a sign on the map and the tables means; each column already says it to VoiceOver.
    private func legend(_ text: String, _ symbol: String, _ tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Image(systemName: symbol).foregroundStyle(tint)
            Text(text).foregroundStyle(BS.inkDim)
        }
        .font(.bsBody(13))
        .accessibilityHidden(true)
    }
}

// MARK: What the map and the tables read

/// The lines of a month's roster, the same in the map and in every table: who sings first, then the band, then whatever
/// else somebody holds.
enum MonthRolesRows {
    static let awaySymbol = "calendar.badge.minus"
    static let mineSymbol = "person.fill"
    static let voices = ["Líderes", "BGVs", "Coro"]
    static let band = ["Batería", "Bajo", "Eléctrica", "Acústica", "Keys"]
    /// In the map, where a column is a finger wide.
    static let short: [String: String] = ["Líderes": "Líder", "BGVs": "BGV", "Batería": "Bat", "Eléctrica": "EG", "Acústica": "AG"]

    static func anchor(_ saturday: String) -> String { "finde-\(saturday)" }

    static func labels(_ services: [MonthRolesService]) -> [String] {
        var seen: [String] = []
        for service in services {
            for place in service.singers + service.players where place.label != "Banda" && !seen.contains(place.label) {
                seen.append(place.label)
            }
        }
        let known = voices + band
        return voices.filter { seen.contains($0) } + (services.isEmpty ? [] : band) + seen.filter { !known.contains($0) }
    }

    /// Nil: that service has no such place (a Saturday's Coro).
    static func place(_ label: String, in service: MonthRolesService) -> MonthRolesPlace? {
        let all = service.singers + service.players
        if let found = all.first(where: { $0.label == label }) { return found }
        // Nobody at all in the band is said once on the server's side: here it is every one of its seats.
        if band.contains(label), all.contains(where: { $0.label == "Banda" }) {
            return MonthRolesPlace(kind: .band, label: label, people: [])
        }
        return nil
    }

    static func glyph(_ label: String) -> String {
        if voices.contains(label) { return "SeatMic" }
        switch label {
        case "Batería": return "SeatDrum"
        case "Keys": return "SeatKeys"
        case "Bajo", "Eléctrica", "Acústica": return "SeatGuitar"
        default:
            let key = label.lowercased()
            return key.hasPrefix("foh") || key == "console" || key == "visuals" ? "SeatSliders" : "SeatNote"
        }
    }

    /// Whoever sings, plays or is in the booth: the family's colour, on the line's glyph only.
    static func tint(_ label: String) -> Color {
        if voices.contains(label) { return BS.voices }
        return glyph(label) == "SeatSliders" ? BS.booth : BS.band
    }
}

extension MonthRolesService {
    var hasMine: Bool { (singers + players).contains { $0.people.contains(where: \.mine) } }
    var hasMissing: Bool { (singers + players).contains { $0.people.isEmpty } }
    var missing: Int {
        MonthRolesRows.labels([self]).filter { MonthRolesRows.place($0, in: self)?.people.isEmpty == true }.count
    }
}

// MARK: The month at a glance

/// Every service of the month as a column a finger wide and every seat as a line: a dot where somebody is, a sign where
/// nobody is. What is missing in the whole month shows without scrolling. A tap on a column brings its weekend's table up.
/// A diagram: its sizes are its own and do not grow with the letter; the tables under it say the same in words.
struct MonthRolesMap: View {
    let services: [MonthRolesService]
    let today: String
    let jump: (MonthRolesService) -> Void

    private static let line: CGFloat = 22
    private static let head: CGFloat = 40

    var body: some View {
        let rows = MonthRolesRows.labels(services)
        let missing = services.map(\.missing).reduce(0, +)
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Color.clear.frame(height: Self.head + 4)
                    ForEach(rows, id: \.self) { label in
                        HStack(spacing: 4) {
                            LineIcon(name: MonthRolesRows.glyph(label), size: 10)
                                .foregroundStyle(MonthRolesRows.tint(label))
                            Text(MonthRolesRows.short[label] ?? label)
                                .font(.custom("Urbanist-Regular", fixedSize: 12))
                                .foregroundStyle(BS.inkMuted)
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                        }
                        .frame(height: Self.line)
                    }
                }
                .frame(width: 58, alignment: .leading)
                ForEach(Array(services.enumerated()), id: \.element.id) { index, service in
                    let opens = index > 0 && WeekendMath.saturday(of: service.date) != WeekendMath.saturday(of: services[index - 1].date)
                    Button { jump(service) } label: {
                        column(service, rows: rows)
                            .padding(.leading, opens ? 8 : 2)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                }
            }
            HStack(spacing: 6) {
                Image(systemName: missing == 0 ? "checkmark.circle" : "exclamationmark.circle")
                Text(missing == 0 ? "Nadie falta este mes" : missing == 1 ? "Falta 1 lugar por cubrir este mes" : "Faltan \(missing) lugares por cubrir este mes")
            }
            .font(.bsBody(14, .semibold))
            .foregroundStyle(missing == 0 ? BS.positive : BS.warning)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(missing == 0 ? "El mes de un vistazo: nadie falta" : "El mes de un vistazo: faltan \(missing) lugares por cubrir")
    }

    private func column(_ service: MonthRolesService, rows: [String]) -> some View {
        let tone = ServiceTone(service.kind)
        let leaf = ServiceDay.leaf(service.date)
        return VStack(spacing: 0) {
            // A day already published is a block; one still to publish is its outline.
            VStack(spacing: -2) {
                Text(String(leaf.weekday.prefix(1)).uppercased())
                    .font(.custom("Jura-SemiBold", fixedSize: 10))
                Text(leaf.day)
                    .font(.custom("AdventPro-SemiBold", fixedSize: 19))
                    .monospacedDigit()
            }
            .foregroundStyle(service.published ? BS.onFill : tone.color)
            .frame(maxWidth: .infinity)
            .frame(height: Self.head)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(service.published ? tone.fill : tone.color.opacity(0.10)))
            .overlay {
                if !service.published {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .strokeBorder(tone.color, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2.5]))
                }
            }
            .padding(.bottom, 4)
            ForEach(rows, id: \.self) { label in
                mark(MonthRolesRows.place(label, in: service))
                    .frame(maxWidth: .infinity)
                    .frame(height: Self.line)
            }
        }
        .frame(maxWidth: .infinity)
        .opacity(service.date < today ? 0.5 : 1)
    }

    /// Somebody: a dot, or how many. You: the person. Marked as away: the crossed calendar. Nobody: the sign in a broken
    /// ring. No such place that day: a short line. Each one a shape of its own, whatever its colour.
    @ViewBuilder
    private func mark(_ place: MonthRolesPlace?) -> some View {
        if let place {
            if place.people.isEmpty {
                Image(systemName: "exclamationmark")
                    .font(.system(size: 9, weight: .heavy))
                    .foregroundStyle(BS.warning)
                    .frame(width: 17, height: 17)
                    .overlay(Circle().strokeBorder(BS.warning, style: StrokeStyle(lineWidth: 1.4, dash: [2.5, 2])))
            } else if place.people.contains(where: \.away) {
                Image(systemName: MonthRolesRows.awaySymbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(BS.availability)
            } else if place.people.contains(where: \.mine) {
                Image(systemName: MonthRolesRows.mineSymbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(BS.positive)
            } else if place.people.count > 1 {
                Text("\(place.people.count)")
                    .font(.custom("Jura-SemiBold", fixedSize: 12))
                    .monospacedDigit()
                    .foregroundStyle(BS.inkMuted)
            } else {
                Circle().fill(BS.inkMuted).frame(width: 7, height: 7)
            }
        } else {
            Capsule().fill(BS.ink.opacity(0.16)).frame(width: 7, height: 1.5)
        }
    }
}

// MARK: A weekend's table

/// A weekend's roster as a table: its days across, each under a block of its colour, and a seat on each line, so Saturday
/// and Sunday are read against each other. A day's block opens its service.
struct MonthRolesTable: View {
    enum Column: Identifiable {
        case service(MonthRolesService)
        /// The half of a weekend with no service: its date.
        case gap(String)

        var id: String {
            switch self {
            case .service(let service): return service.id
            case .gap(let date): return "gap-\(date)"
            }
        }

        /// Saturday's then Sunday's, with the date of a half that has none.
        static func pair(_ weekend: Weekend<MonthRolesService>) -> [Column] {
            var out: [Column] = []
            if weekend.saturday.isEmpty { out.append(.gap(weekend.id)) }
            for service in weekend.saturday { out.append(.service(service)) }
            if weekend.sunday.isEmpty { out.append(.gap(weekend.sundayDate)) }
            for service in weekend.sunday { out.append(.service(service)) }
            return out
        }
    }

    let columns: [Column]
    let today: String
    /// The month has published and unpublished services: each unpublished one says so.
    let mixed: Bool
    let opening: String?
    /// The biggest letters: a seat's name over who is in it.
    let stacked: Bool
    let open: (MonthRolesService) -> Void

    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 86

    private var services: [MonthRolesService] {
        columns.compactMap { column -> MonthRolesService? in
            if case .service(let service) = column { return service }
            return nil
        }
    }

    var body: some View {
        let rows = MonthRolesRows.labels(services)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 1) {
                if !stacked { Color.clear.frame(width: labelWidth, height: 1) }
                ForEach(columns) { column in
                    head(column).frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
            ForEach(Array(rows.enumerated()), id: \.element) { index, label in
                if index > 0 {
                    Rectangle().fill(BS.ink.opacity(0.07)).frame(height: 1).padding(.leading, stacked ? 12 : labelWidth)
                }
                row(label)
            }
        }
        .padding(.bottom, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BS.card)
        .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 12, y: 8)
    }

    @ViewBuilder
    private func head(_ column: Column) -> some View {
        switch column {
        case .gap(let date):
            let leaf = ServiceDay.leaf(date)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(leaf.weekday.uppercased()) \(leaf.day)")
                    .font(.bsLabel(13))
                    .tracking(1.6)
                Text("Sin servicio").font(.bsBody(13))
            }
            .foregroundStyle(BS.inkDim)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(ServiceDay.longLabel(date).capitalizedFirst): sin servicio")
        case .service(let service):
            let tone = ServiceTone(service.kind)
            Button { open(service) } label: {
                VStack(alignment: .leading, spacing: 0) {
                    DayBlock(
                        date: service.date, fill: tone.fill, time: service.kind == .special ? service.time : nil, large: false,
                        outline: service.published ? nil : tone.color
                    )
                    if let heading = service.kind == .special ? service.title : nil {
                        Text(heading)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(tone.color)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 12)
                            .padding(.top, 6)
                    }
                    if opening == service.id {
                        ProgressView().controlSize(.mini).padding(.horizontal, 12).padding(.top, 6)
                    } else if mixed, !service.published {
                        HStack(spacing: 4) {
                            Image(systemName: "eye.slash").font(.system(size: 11, weight: .semibold))
                            Text("Sin publicar").font(.bsBody(12, .semibold))
                        }
                        .foregroundStyle(BS.warning)
                        .padding(.horizontal, 12)
                        .padding(.top, 6)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .opacity(service.date < today ? 0.6 : 1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(service.spoken)
            .accessibilityHint("Abre el servicio")
            .accessibilityAddTraits(.isButton)
        }
    }

    @ViewBuilder
    private func row(_ label: String) -> some View {
        let name = HStack(spacing: 5) {
            LineIcon(name: MonthRolesRows.glyph(label), size: 12)
                .foregroundStyle(MonthRolesRows.tint(label))
            Text(label)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                // Shrinks only for want of width, never because a row is short of height (iPad).
                .fixedSize(horizontal: false, vertical: true)
        }
        if stacked {
            VStack(alignment: .leading, spacing: 4) {
                name
                ForEach(columns) { column in cell(label, column) }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 1) {
                name
                    .padding(.leading, 12)
                    .frame(width: labelWidth, alignment: .leading)
                ForEach(columns) { column in
                    cell(label, column)
                        .padding(.horizontal, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.vertical, 7)
        }
    }

    @ViewBuilder
    private func cell(_ label: String, _ column: Column) -> some View {
        switch column {
        case .gap:
            Color.clear.frame(height: 1).accessibilityHidden(true)
        case .service(let service):
            if let place = MonthRolesRows.place(label, in: service) {
                Group {
                    if place.people.isEmpty {
                        Text("Falta")
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.warning)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 1)
                            .overlay(Capsule().strokeBorder(BS.warning.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [3, 2.5])))
                    } else {
                        FlowLayout(spacing: 6, lineSpacing: 2) {
                            ForEach(Array(place.people.enumerated()), id: \.offset) { index, person in
                                who(person, strong: place.kind == .lead || place.kind == .band, more: index < place.people.count - 1)
                            }
                        }
                    }
                }
                .opacity(service.date < today ? 0.6 : 1)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(place.spoken)
            } else {
                Text("—")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim.opacity(0.6))
                    .accessibilityHidden(true)
            }
        }
    }

    /// A name: your own in the green of «tú» with the person beside it, one who marked the day with the crossed calendar.
    private func who(_ person: MonthRolesPerson, strong: Bool, more: Bool) -> some View {
        HStack(spacing: 3) {
            if person.mine {
                Image(systemName: MonthRolesRows.mineSymbol).font(.system(size: 10, weight: .semibold))
            }
            Text(more && !person.away ? "\(person.name)," : person.name)
                .font(.bsBody(15, strong ? .semibold : .regular))
                .lineLimit(1)
            if person.away {
                Image(systemName: MonthRolesRows.awaySymbol)
                    .font(.system(size: 11))
                    .foregroundStyle(BS.availabilityInk)
            }
        }
        .foregroundStyle(person.mine ? BS.positive : strong ? BS.ink : BS.inkMuted)
    }
}
