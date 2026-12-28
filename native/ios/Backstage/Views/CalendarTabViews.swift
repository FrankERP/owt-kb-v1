import SwiftUI

// The Calendario tab (N-C1): the web's `/schedule` on the iPhone. The header is the month (a tap opens the month
// sheet), its year and the count line («8 servicios por venir · te toca en 3»), ‹ › to move a month, «Hoy» to come
// back; «Mi disponibilidad» (the days you can't serve, moved here from Inicio, Frank 2026-12-10); then «Ministerio»
// (only for someone in Kids or Jóvenes too), Agenda · Mes, and the window's three months.
// A service opens its page as on Inicio; a Jóvenes meeting opens its page here; a day on «Mes» opens the
// day's sheet with everything on it. On a wide screen what is chosen shows beside the list instead (2026-12-26), and
// moves to the stack or the sheet, and back, when the width changes (`followsWidth`, `CalendarNavigation`).

struct CalendarTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.ministryShowing) private var ministryShowing
    @Environment(\.scenePhase) private var scenePhase
    let me: Me
    let controller: CalendarController
    /// «Mi disponibilidad»'s row and the profile's way to it land here (`MainDestinations.availabilityTab`).
    var ownsAvailability = true
    let profile: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var path: [Route] = []
    /// A Jóvenes meeting opened from here: its page on this tab's own stack, over the by-token door (any date).
    @State private var meeting: CalendarMeetingTarget?
    /// The day whose sheet is up, on a narrow screen.
    @State private var day: CalendarDay?
    /// What shows beside the list, on a wide one.
    @State private var pick: CalendarPick?
    /// The way it is drawn, which waits for unsaved work before it follows the width (`followsWidth`).
    @State private var drawnWide: Bool?
    @State private var onScreen = false
    @State private var lens: CalendarTabLens = .agenda
    @Namespace private var zoom

    private var wide: Bool { drawnWide ?? (sizeClass == .regular) }
    private var today: String { controller.window?.today ?? CalendarController.cdmxToday(Date()) }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if wide {
                    VStack(spacing: 0) {
                        // Over both sides, so it ends where every tab's does.
                        PageToolsRow()
                        HStack(spacing: 0) {
                            list.frame(minWidth: 340, maxWidth: 440)
                            Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1).ignoresSafeArea(edges: .bottom)
                            CalendarBeside(
                                controller: controller, pick: $pick, addPhoto: profile
                            )
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    }
                } else {
                    list
                }
            }
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) { TopBar(me: me, profile: profile) }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Route.self) { route in
                RouteDestination(route: route, today: today, zoom: zoom)
            }
            // J2a's by-token page (D3b): it reads the meeting itself, so a month far from the Jóvenes tab's own
            // window opens too, and «Mi parte» saves as on that tab.
            .navigationDestination(item: $meeting) { target in
                PlannedMeetingScreen(token: target.token, date: target.date, addPhoto: profile)
                    .readableColumn()
            }
        }
        .onAppear { onScreen = true }
        .onDisappear { onScreen = false }
        .followsWidth($drawnWide, unsaved: { proposing }, move: { carry(toWide: $0) })
        // A service unpublished on its page is no longer on the list behind or beside it.
        .onChange(of: model.publicationChanges) { _, _ in
            if controller.window != nil { Task { await controller.reload() } }
        }
        .environment(\.openSong) { path.append(.song($0)) }
        .environment(\.songZoom, zoom)
        .miniPlayer()
        // Again when `me` changes what this person reads (gaining or losing Kids or Jóvenes).
        .task(id: CalendarController.Reads.of(me)) {
            if controller.attach(.live(model), reads: .of(me)) { await controller.reload() }
            await controller.loadIfNeeded()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await controller.refreshIfStale() } }
        }
        .task { if ownsAvailability { await model.myAvailability.loadIfNeeded() } }
        // The profile's «Mi disponibilidad» row: MainTabs selects this tab, the screen goes on its stack. On first
        // appearance too, since this tab is only built when first shown.
        .task(id: model.myAvailabilityRequests) {
            if ownsAvailability, ministryShowing, model.consumeMyAvailabilityRequest() { openMyAvailability() }
        }
    }

    private var list: some View {
        ScrollView {
            CalendarScreen(
                controller: controller,
                // What opens beside the list grows from nothing.
                zoom: wide ? nil : zoom,
                lens: $lens,
                open: { if wide { pick = .entry(CalendarEntry.service($0).id) } else { path.append(.service($0)) } },
                openMeeting: { if wide { pick = .entry($0.entryId) } else { meeting = $0 } },
                myAvailability: ownsAvailability ? { openMyAvailability() } : nil,
                day: $day,
                pick: $pick,
                wide: wide
            )
        }
        .refreshable {
            await controller.reload()
        }
    }

    /// «Proponer setlist» is open and may hold a set nobody saved: moved to another stack it would start over.
    private var proposing: Bool {
        path.contains { if case .proposal = $0 { return true } else { return false } }
    }

    /// The width changed with the Calendario open: what was being looked at moves to the other way of showing it. No day's
    /// sheet is up then (`followsWidth` waits for it).
    private func carry(toWide: Bool) {
        let shown = CalendarNavigation(path: path, meeting: meeting, pick: pick)
        let next = toWide ? shown.wide : shown.narrow(entries: controller.window?.entries(.all) ?? [])
        path = next.path
        meeting = next.meeting
        // A sheet never comes up from a tab nobody is looking at.
        day = onScreen && ministryShowing ? next.day : nil
        pick = next.pick
    }

    /// One «Mi disponibilidad» on the stack: a second request while it shows changes nothing.
    private func openMyAvailability() {
        guard path.last != .myAvailability else { return }
        path.append(.myAvailability)
    }
}

/// A Jóvenes meeting to open from the Calendario.
struct CalendarMeetingTarget: Hashable, Identifiable {
    let token: String
    let date: String
    var id: String { token }

    init(_ meeting: JovenesMeeting) {
        token = meeting.token
        date = meeting.date
    }

    /// `CalendarEntry.id` of the same meeting.
    var entryId: String { "j-\(token)" }
}

/// What the Calendario has open, each way of showing it: pushed pages and a day's sheet on a narrow screen, one choice
/// beside the list on a wide one. When the width changes, the choice becomes the page under whatever it had opened (a day,
/// its sheet), and a page becomes the choice. A choice nobody made (the next day, shown by itself) opens nothing.
struct CalendarNavigation: Equatable {
    var path: [Route] = []
    var meeting: CalendarMeetingTarget?
    var day: CalendarDay?
    var pick: CalendarPick?

    var wide: CalendarNavigation {
        if case .service(let service)? = path.first {
            return CalendarNavigation(path: Array(path.dropFirst()), meeting: meeting, pick: .entry(CalendarEntry.service(service).id))
        }
        if path.isEmpty, let meeting { return CalendarNavigation(pick: .entry(meeting.entryId)) }
        return CalendarNavigation(path: path, meeting: meeting)
    }

    func narrow(entries: [CalendarEntry]) -> CalendarNavigation {
        let bare = path.isEmpty && meeting == nil
        switch pick {
        case .day(let date)? where bare:
            return CalendarNavigation(day: CalendarDay(date: date))
        case .entry(let id)?:
            switch entries.first(where: { $0.id == id }) {
            case .service(let service)?:
                return CalendarNavigation(path: [.service(service)] + path, meeting: meeting)
            case .jovenes(let chosen)? where bare:
                return CalendarNavigation(meeting: CalendarMeetingTarget(chosen))
            default:
                break
            }
        default:
            break
        }
        // Nothing chosen, or what it opened covers it: that stays.
        return CalendarNavigation(path: path, meeting: meeting)
    }
}

/// One day's sheet («Mes»): its date and everything on it.
struct CalendarDay: Identifiable, Equatable {
    let date: String
    var id: String { date }
}

enum CalendarTabLens: Hashable {
    case agenda, month
}

struct CalendarScreen: View {
    let controller: CalendarController
    let zoom: Namespace.ID?
    let open: (AppService) -> Void
    let openMeeting: (CalendarMeetingTarget) -> Void
    /// «Mi disponibilidad» under the month header (it reads the app model); nil in a test without one.
    let myAvailability: (() -> Void)?
    /// The remembered «Ministerio» (the web keeps it in a cookie).
    @AppStorage("calendar.ministry") private var ministryRaw = CalendarMinistry.all.rawValue
    @Binding private var lens: CalendarTabLens
    /// The day whose sheet is up; never on a wide screen.
    @Binding private var day: CalendarDay?
    /// What shows beside this on a wide screen.
    @Binding private var pick: CalendarPick?
    /// What is chosen shows beside this, marked on the list, and nothing opens over it.
    private let wide: Bool

    init(
        controller: CalendarController, zoom: Namespace.ID?, lens: Binding<CalendarTabLens> = .constant(.agenda),
        open: @escaping (AppService) -> Void, openMeeting: @escaping (CalendarMeetingTarget) -> Void,
        myAvailability: (() -> Void)? = nil, day: Binding<CalendarDay?> = .constant(nil),
        pick: Binding<CalendarPick?> = .constant(nil), wide: Bool = false
    ) {
        self.controller = controller
        self.zoom = zoom
        self.open = open
        self.openMeeting = openMeeting
        self.myAvailability = myAvailability
        _lens = lens
        _day = day
        _pick = pick
        self.wide = wide
    }
    @State private var showPast = false
    @State private var picking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if let myAvailability {
                MyAvailabilityEntry(open: myAvailability)
                    .padding(.top, 16)
            }
            let options = controller.ministries
            if !options.isEmpty {
                ministryRow(options)
                    .padding(.top, 18)
            }
            BrandSegments<CalendarTabLens>(
                segments: [.init(value: .agenda, label: "Agenda"), .init(value: .month, label: "Mes")],
                selection: $lens
            )
            .padding(.top, 16)
            content
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
        .sheet(item: $day) { picked in
            if let window = controller.window {
                CalendarDaySheet(
                    date: picked.date,
                    entries: window.entries(filter).filter { $0.date == picked.date },
                    today: window.today,
                    open: { service in
                        day = nil
                        open(service)
                    },
                    openMeeting: { target in
                        day = nil
                        openMeeting(target)
                    }
                )
            }
        }
        .sheet(isPresented: $picking) {
            CalendarMonthSheet(current: anchor, today: today) { month in
                picking = false
                Task { await controller.show(month: month) }
            }
            .presentationDetents([.height(420)])
            .presentationDragIndicator(.visible)
        }
    }

    /// What shows beside the list, marked on it.
    private func beside(_ entries: [CalendarEntry], today: String) -> [CalendarEntry] {
        wide ? CalendarMath.beside(pick, in: entries, today: today) : []
    }

    private var filter: CalendarMinistry { CalendarMinistry.valid(ministryRaw, in: controller.ministries) }
    private var today: String { controller.window?.today ?? CalendarController.cdmxToday(Date()) }
    private var anchor: String { controller.anchor ?? String(today.prefix(7)) }
    private var isTodayMonth: Bool { anchor == String(today.prefix(7)) }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 4) {
                Button { picking = true } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(CalendarMath.monthName(anchor))
                            .font(.bsDisplay(46, relativeTo: .largeTitle))
                            .bigTitle()
                            .foregroundStyle(BS.ink)
                        Image(systemName: "chevron.down")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(BS.inkMuted)
                    }
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel("\(CalendarMath.monthName(anchor)) \(anchor.prefix(4)), elegir otro mes")
                .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 4)
                if controller.switching != nil {
                    ProgressView().controlSize(.small).padding(.trailing, 4)
                }
                arrow("chevron.left", label: "Mes anterior", by: -1)
                arrow("chevron.right", label: "Mes siguiente", by: 1)
            }
            .padding(.top, 20)
            HStack(spacing: 10) {
                countLine
                Spacer(minLength: 8)
                if !isTodayMonth {
                    Button("Hoy") { Task { await controller.show(month: String(today.prefix(7))) } }
                        .buttonStyle(JovenesQuietStyle())
                        .controlSize(.small)
                }
            }
        }
    }

    private func arrow(_ symbol: String, label: String, by: Int) -> some View {
        let target = CalendarMath.addMonths(anchor, by)
        return Button {
            Task { await controller.show(month: target) }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1).padding(4))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!CalendarMath.isValid(target))
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private var countLine: some View {
        let year = String(anchor.prefix(4))
        if let window = controller.window, window.month == anchor {
            let line = CalendarMath.countLine(window.entries(filter), anchor: anchor, today: window.today)
            (Text("\(year) · \(line.services)").foregroundColor(BS.inkMuted)
                + Text(line.mine.map { " · \($0)" } ?? "").foregroundColor(BS.positive))
                .font(.bsBody(15))
        } else {
            Text(year).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
        }
    }

    // MARK: Ministerio

    private func ministryRow(_ options: [CalendarMinistry]) -> some View {
        BrandSegments<CalendarMinistry>(
            segments: options.map { .init(value: $0, label: $0.label) },
            selection: Binding(get: { filter }, set: { ministryRaw = $0.rawValue })
        )
        .accessibilityLabel("Ministerio")
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        switch controller.phase {
        case .loading:
            ServicesSkeleton(title: "Agenda", whole: false)
        case .unavailable:
            QuietState("Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.", .closed)
        case .failed:
            QuietState("No pudimos cargar el calendario. Revisa tu conexión.", .failed) { Task { await controller.retry() } }
        case .loaded(let window):
            VStack(alignment: .leading, spacing: 0) {
                if controller.reloadFailed {
                    note("No se pudo actualizar. Lo que ves puede no estar al día.")
                }
                let entries = window.entries(filter)
                switch lens {
                case .agenda: agenda(entries, window: window)
                case .month: months(entries, window: window)
                }
                if window.kidsFailed, filter == .all || filter == .kids {
                    note("No pudimos leer los domingos de Kids en este momento.")
                }
                if window.jovenesFailed, filter == .all || filter == .jovenes {
                    note("No pudimos leer las reuniones de Jóvenes en este momento.")
                }
            }
            .opacity(controller.switching != nil ? 0.55 : 1)
            .animation(Motion.fade, value: controller.switching)
        }
    }

    private func emptyLine(_ window: CalendarWindow) -> String {
        if window.month == String(window.today.prefix(7)) { return "No hay servicios próximos." }
        let end = CalendarMath.addMonths(window.month, CalendarMath.windowMonths - 1)
        let sameYear = window.month.prefix(4) == end.prefix(4)
        let range = sameYear
            ? "\(CalendarMath.monthName(window.month)) – \(CalendarMath.monthName(end)) \(end.prefix(4))"
            : "\(CalendarMath.monthName(window.month)) \(window.month.prefix(4)) – \(CalendarMath.monthName(end)) \(end.prefix(4))"
        return "No hay servicios en \(range)."
    }

    // MARK: Agenda

    @ViewBuilder
    private func agenda(_ entries: [CalendarEntry], window: CalendarWindow) -> some View {
        let current = window.month == String(window.today.prefix(7))
        let (months, past) = CalendarMath.agenda(entries, today: window.today, showPast: !current || showPast)
        if current, past > 0 {
            Button {
                withAnimation(Motion.slide) { showPast.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: showPast ? "chevron.up" : "clock.arrow.circlepath")
                    Text(showPast ? "Ocultar los anteriores" : (past == 1 ? "Ver 1 anterior de este mes" : "Ver \(past) anteriores de este mes"))
                }
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.inkMuted)
                .frame(minHeight: 44)
            }
            .buttonStyle(PressStyle())
            .padding(.top, 12)
        }
        if months.isEmpty {
            QuietState(emptyLine(window), .icon("calendar"))
        }
        let shown = Set(beside(entries, today: window.today).map(\.id))
        // Weekend after weekend, every ministry in its day: read down, the left side is every Saturday and the right
        // every Sunday. What falls on a weekday goes across, over its weekend.
        let weekends = Weekend<CalendarEntry>.group(months.flatMap(\.entries)) { $0.date }
        ForEach(Array(weekends.enumerated()), id: \.element.id) { index, weekend in
            HStack(spacing: 12) {
                Text(weekend.title)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.inkMuted)
                    .accessibilityAddTraits(.isHeader)
                Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1)
            }
            .padding(.top, index == 0 ? 22 : 26)
            .padding(.bottom, 10)
            VStack(spacing: 10) {
                ForEach(weekend.others) { entry in
                    cell(entry, today: window.today, shown: shown)
                }
                if !weekend.saturday.isEmpty || !weekend.sunday.isEmpty {
                    WeekendPair {
                        half(weekend.saturday, date: weekend.id, today: window.today, shown: shown)
                    } sunday: {
                        half(weekend.sunday, date: weekend.sundayDate, today: window.today, shown: shown)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func half(_ entries: [CalendarEntry], date: String, today: String, shown: Set<String>) -> some View {
        if entries.isEmpty {
            WeekendGap(date: date, words: "Nada este día")
        } else {
            VStack(spacing: 10) {
                ForEach(entries) { entry in
                    cell(entry, today: today, shown: shown)
                }
            }
        }
    }

    private func cell(_ entry: CalendarEntry, today: String, shown: Set<String>) -> some View {
        row(entry, today: today)
            .opacity(entry.date < today ? 0.6 : 1)
            .shownBeside(shown.contains(entry.id))
    }

    @ViewBuilder
    private func row(_ entry: CalendarEntry, today: String) -> some View {
        switch entry {
        case .service(let service):
            Button { open(service) } label: { WeekendCell(service: service, today: today) }
                .buttonStyle(CardPressStyle())
                .zoomSource(id: service.id, in: zoom)
        case .kids(let sunday):
            KidsWeekendCell(sunday: sunday)
        case .jovenes(let meeting):
            Button { openMeeting(CalendarMeetingTarget(meeting)) } label: { MeetingWeekendCell(meeting: meeting) }
                .buttonStyle(CardPressStyle())
                .accessibilityHint("Abre la reunión en Jóvenes")
        }
    }

    // MARK: Mes

    @ViewBuilder
    private func months(_ entries: [CalendarEntry], window: CalendarWindow) -> some View {
        if entries.isEmpty {
            QuietState(emptyLine(window), .icon("calendar"))
        } else {
            let marks = CalendarMath.dayMarks(entries)
            let chosen = beside(entries, today: window.today).first?.date
            VStack(alignment: .leading, spacing: 28) {
                ForEach(CalendarMath.months(from: window.month), id: \.self) { month in
                    CalendarMonthGrid(month: month, marks: marks, today: window.today, chosen: chosen) {
                        if wide { pick = .day($0) } else { day = CalendarDay(date: $0) }
                    }
                }
                CalendarLegend(entries: entries)
            }
            .padding(.top, 24)
        }
    }

    /// A line inside a screen that does show something.
    private func note(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: One month's grid

struct CalendarMonthGrid: View {
    let month: String
    let marks: [String: CalendarMath.DayMark]
    let today: String
    /// The day shown beside the grid, on a wide screen.
    var chosen: String?
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("\(CalendarMath.monthName(month)) \(month.prefix(4))")
                .font(.bsDisplay(24))
                .foregroundStyle(BS.ink)
                .accessibilityAddTraits(.isHeader)
            let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: 7)
            LazyVGrid(columns: columns, spacing: 6) {
                ForEach(Array(["L", "M", "M", "J", "V", "S", "D"].enumerated()), id: \.offset) { at, d in
                    // The weekend's two columns under a block of their colour, as everywhere else.
                    Text(d)
                        .font(.bsLabel(11))
                        .foregroundStyle(at >= 5 ? BS.onFill : BS.inkDim)
                        .frame(maxWidth: .infinity, minHeight: 18)
                        .background {
                            if at >= 5 {
                                RoundedRectangle(cornerRadius: 5, style: .continuous).fill(at == 5 ? BS.daySaturdayFill : BS.daySundayFill)
                            }
                        }
                        .accessibilityHidden(true)
                }
                ForEach(Array(JovenesCalendar.cells(month).enumerated()), id: \.offset) { _, cell in
                    if let cell {
                        cellView(cell, mark: marks[cell.date])
                    } else {
                        Color.clear.frame(height: 48)
                    }
                }
            }
        }
    }

    private func cellView(_ cell: JovenesCalendar.Cell, mark: CalendarMath.DayMark?) -> some View {
        let isToday = cell.date == today
        let past = cell.date < today
        let lit = mark != nil
        return Button {
            if lit { pick(cell.date) }
        } label: {
            VStack(spacing: 4) {
                Text("\(cell.day)")
                    .font(.bsBody(15, lit ? .semibold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(lit ? BS.ink : BS.inkDim)
                    .frame(width: 34, height: 34)
                    .background {
                        if mark?.mine == true {
                            Circle().fill(BS.positive.opacity(0.16))
                        } else if lit {
                            Circle().fill(BS.ink.opacity(0.06))
                        }
                    }
                    .overlay { if isToday { Circle().strokeBorder(BS.accent, lineWidth: 1.5) } }
                HStack(spacing: 3) {
                    // Round: a service of Alabanza. Square: another ministry. A bar: it is your turn.
                    ForEach(Array((mark?.tones ?? []).prefix(3).enumerated()), id: \.offset) { _, tone in
                        RoundedRectangle(cornerRadius: tone == .kids || tone == .jovenes ? 1 : 3, style: .continuous)
                            .fill(tone.color)
                            .frame(width: 6, height: 6)
                    }
                    if mark?.mine == true { Capsule().fill(BS.positive).frame(width: 10, height: 4) }
                }
                .frame(height: 6)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.accent.opacity(cell.date == chosen ? 0.16 : 0)))
            .opacity(past && !isToday ? 0.5 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!lit)
        .staysBright()
        .accessibilityLabel(spoken(cell, mark: mark, isToday: isToday))
        .accessibilityAddTraits(cell.date == chosen ? .isSelected : [])
    }

    private func spoken(_ cell: JovenesCalendar.Cell, mark: CalendarMath.DayMark?, isToday: Bool) -> String {
        var parts = [ServiceDay.longLabel(cell.date)]
        if isToday { parts.append("hoy") }
        if let mark {
            parts += mark.labels
            if mark.mine { parts.append("te toca") }
        }
        return parts.joined(separator: ", ")
    }
}

struct CalendarLegend: View {
    let entries: [CalendarEntry]

    var body: some View {
        let legend = CalendarMath.legend(entries)
        FlowLayout(spacing: 14) {
            ForEach(legend.tones, id: \.self) { tone in item(tone.color, tone.label, square: tone == .kids || tone == .jovenes) }
            if legend.mine { item(BS.positive, "Te toca", bar: true) }
        }
        .accessibilityElement(children: .combine)
    }

    private func item(_ color: Color, _ label: String, square: Bool = false, bar: Bool = false) -> some View {
        HStack(spacing: 6) {
            if bar {
                Capsule().fill(color).frame(width: 10, height: 4)
            } else {
                RoundedRectangle(cornerRadius: square ? 1 : 3.5, style: .continuous).fill(color).frame(width: 7, height: 7)
            }
            Text(label).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
        }
    }
}

// MARK: A day's sheet

struct CalendarDaySheet: View {
    @Environment(\.dismiss) private var dismiss
    let date: String
    let entries: [CalendarEntry]
    let today: String
    let open: (AppService) -> Void
    let openMeeting: (CalendarMeetingTarget) -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    subline
                    CalendarDayEntries(entries: entries, today: today, open: open, openMeeting: openMeeting)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(ServiceDay.longLabel(date).capitalizedFirst)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Cerrar") { dismiss() } }
            }
        }
        // A look only: a song row here neither navigates nor joins the page's zoom.
        .environment(\.openSong, nil)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    /// One entry: its time and how far away it is (the web's `serviceClock` · countdown), «11:00 · empieza en 2 h».
    @ViewBuilder
    private var subline: some View {
        if entries.count == 1, let entry = entries.first {
            CountdownReader(today: today, date: date, time: entry.time, other: ServiceDay.countdown(from: today, to: date)) { words, _ in
                let parts = [entry.time, words.map { entry.time == nil ? $0 : ServiceCountdown.inline($0) }].compactMap { $0 }
                if !parts.isEmpty {
                    Text(parts.joined(separator: " · ")).font(.bsBody(17)).foregroundStyle(BS.inkMuted)
                }
            }
        }
    }
}

/// Everything on one day, whole, each with the way to its page.
struct CalendarDayEntries: View {
    let entries: [CalendarEntry]
    let today: String
    let open: (AppService) -> Void
    let openMeeting: (CalendarMeetingTarget) -> Void

    var body: some View {
        ForEach(entries) { entry in
            switch entry {
            case .service(let service):
                VStack(alignment: .leading, spacing: 10) {
                    // «Proponer setlist» lives on the service's own page.
                    ServiceFullCard(service: service, today: today, proposes: false)
                        // MA1 D4: the day's service shown whole counts as opened.
                        .recordsServiceOpen(service.id)
                    Button("Abrir el servicio") { open(service) }
                        .buttonStyle(JovenesQuietStyle())
                }
            case .kids(let sunday):
                KidsMemberSundayCard(sunday: sunday, today: today)
            case .jovenes(let meeting):
                VStack(alignment: .leading, spacing: 10) {
                    MeetingFoldedCard(meeting: meeting, today: today, held: true)
                    Button("Abrir la reunión") { openMeeting(CalendarMeetingTarget(meeting)) }
                        .buttonStyle(JovenesQuietStyle())
                }
            }
        }
    }
}

// MARK: Beside the list

/// The other side of a wide Calendario: a service's own page, a meeting's, or a day that has several things on it. The
/// same pages a phone pushes, without a way back: the list is beside them.
struct CalendarBeside: View {
    let controller: CalendarController
    @Binding var pick: CalendarPick?
    let addPhoto: () -> Void
    @AppStorage("calendar.ministry") private var ministryRaw = CalendarMinistry.all.rawValue

    var body: some View {
        if let window = controller.window {
            let filter = CalendarMinistry.valid(ministryRaw, in: controller.ministries)
            let shown = CalendarMath.beside(pick, in: window.entries(filter), today: window.today)
            CalendarBesideContent(
                entries: shown,
                today: window.today,
                pick: { pick = $0 },
                addPhoto: addPhoto
            )
            .environment(\.pageBesideList, true)
            .environment(\.countsAsOpened, CalendarMath.opened(pick, shown: shown, window: window))
            // A meeting that is gone: the next day takes its place, and the list is read again.
            .environment(\.closePage) {
                pick = nil
                Task { await controller.reload() }
            }
        } else {
            // The list says what is going on: loading, failed or closed.
            BS.base
        }
    }
}

struct CalendarBesideContent: View {
    let entries: [CalendarEntry]
    let today: String
    let pick: (CalendarPick) -> Void
    let addPhoto: () -> Void

    var body: some View {
        if entries.count == 1, case .service(let service)? = entries.first {
            ServiceDetailView(service: service, today: today).id(service.id)
        } else if entries.count == 1, case .jovenes(let meeting)? = entries.first {
            PlannedMeetingScreen(token: meeting.token, date: meeting.date, addPhoto: addPhoto).id(meeting.token)
        } else if let first = entries.first {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(ServiceDay.longLabel(first.date).capitalizedFirst)
                        .font(.bsDisplay(28))
                        .foregroundStyle(BS.ink)
                        .accessibilityAddTraits(.isHeader)
                    CalendarDayEntries(
                        entries: entries, today: today,
                        open: { pick(.entry(CalendarEntry.service($0).id)) },
                        openMeeting: { pick(.entry($0.entryId)) }
                    )
                }
                .padding(20)
            }
            .id(first.date)
        } else {
            QuietState("Elige un día para verlo aquí.", .icon("calendar"))
        }
    }
}

// MARK: The month sheet

/// The web's month sheet: a year with ‹ ›, and its twelve months.
struct CalendarMonthSheet: View {
    let current: String
    let today: String
    let pick: (String) -> Void
    @State private var year: Int

    init(current: String, today: String, pick: @escaping (String) -> Void) {
        self.current = current
        self.today = today
        self.pick = pick
        _year = State(initialValue: Int(current.prefix(4)) ?? 2026)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Button { year -= 1 } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                    .buttonStyle(PressStyle())
                    .disabled(year <= CalendarMath.minYear)
                    .accessibilityLabel("Año anterior")
                Spacer()
                Text(String(year))
                    .font(.bsDisplay(30))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                Spacer()
                Button { year += 1 } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                    .buttonStyle(PressStyle())
                    .disabled(year >= CalendarMath.maxYear)
                    .accessibilityLabel("Año siguiente")
            }
            .foregroundStyle(BS.ink)
            let columns = Array(repeating: GridItem(.flexible(), spacing: 10), count: 3)
            LazyVGrid(columns: columns, spacing: 10) {
                ForEach(1...12, id: \.self) { m in
                    let month = String(format: "%04d-%02d", year, m)
                    let on = month == current
                    let now = month == String(today.prefix(7))
                    Button { pick(month) } label: {
                        Text(String(CalendarMath.monthName(month).prefix(3)))
                            .font(.bsBody(16, on ? .semibold : .regular))
                            .foregroundStyle(on ? BS.ink : BS.inkMuted)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? BS.accent.opacity(0.16) : BS.ink.opacity(0.04)))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(now ? BS.accent : BS.ink.opacity(0.10), lineWidth: now ? 1.5 : 1)
                            )
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(CalendarMath.monthName(month) + " " + String(year))
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            Button("Ir a hoy") { pick(String(today.prefix(7))) }
                .buttonStyle(JovenesQuietStyle())
        }
        .padding(.horizontal, 20)
        .padding(.top, 24)
        .background(BS.base.ignoresSafeArea())
    }
}
