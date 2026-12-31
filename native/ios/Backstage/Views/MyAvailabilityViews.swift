import SwiftUI

// «Mi disponibilidad» (ADR-0091 M-D1; screens in `2026-12-08-native-my-availability-ux.md`, rules in the spec
// beside it): the days the signed-in person cannot serve. Sliding only scrolls (Frank 2026-12-08: a drag
// that marked days marked them by accident). A tap on an unmarked day marks it and saves it at once, with
// «Deshacer» for a few seconds; on a day the person serves (`MyAvailabilityTapRule`) it opens the sheet, whose button
// does the same. A tap on a marked one opens its sheet, for the reason or to take it off; «Quitar» on one saved day saves
// at once too. «Marcar fechas» marks one date or a range from a start date to an end date, and «Repetir» a series: those,
// a reason and several days at once stay local until «Guardar». The state lives in `MyAvailabilityStore` on the app model, so the Calendario's row (Inicio's for someone without one) and the profile's say the same.

// MARK: Entry rows (the Calendario or Inicio, «Tu perfil»)

struct MyAvailabilityEntry: View {
    @Environment(AppModel.self) private var model
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityEntry")
        let line = Self.subtitle(model.myAvailability.summary)
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "calendar.badge.minus")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.availability)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.availability.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(MyAvailabilityCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(line.text)
                        .font(.bsBody(13))
                        .foregroundStyle(line.tone)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.availability.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.availability.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }

    /// UX §2: never «Sin días marcados» on a guess.
    static func subtitle(_ summary: MyAvailabilityStore.Summary) -> (text: String, tone: Color) {
        switch summary {
        case .unsaved(let n): (MyAvailabilityCopy.changes(n), BS.warning)
        case .days(let n): n > 0 ? (MyAvailabilityCopy.days(n), BS.availabilityInk) : ("Sin días marcados", BS.inkDim)
        case .unknown: (MyAvailabilityCopy.entrySubtitle, BS.inkDim)
        }
    }
}

// MARK: The screen

enum MyAvailabilityLens: Hashable {
    case calendar, list
}

enum MyAvailabilitySheet: Identifiable, Equatable {
    /// S1: a day or a run, with what was just marked (to undo it).
    case days([String], MyAvailabilityUndo?)
    /// S2.
    case repeatSeries
    /// «Marcar fechas»: one date or a range from a start date to an end date.
    case range
    case legend

    var id: String {
        switch self {
        case .days(let dates, _): "days|" + dates.joined(separator: ",")
        case .repeatSeries: "repeat"
        case .range: "range"
        case .legend: "legend"
        }
    }
}

/// «49 días marcados · Deshacer», for six seconds: edits not saved yet, put back as they were. The taps, saved by
/// themselves, are the store's (`tapUndo`).
struct MyAvailabilityUndoToast: Equatable, Identifiable {
    let id = UUID()
    let text: String
    let undo: MyAvailabilityUndo
}

struct MyAvailabilityScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var lens: MyAvailabilityLens = .calendar
    @State private var sheet: MyAvailabilitySheet?
    @State private var editsUndo: MyAvailabilityUndoToast?
    @State private var leaving = false
    @State private var confirmDiscard = false
    @State private var visibleMonth: String?
    @State private var marks = 0
    /// A day taken off with no «Deshacer» to say so, until the server has it.
    @State private var removed: String?

    private var store: MyAvailabilityStore { model.myAvailability }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityScreen")
        content
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) { topBar }
            .answersBack { leave() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 0) {
                    undoLine
                    MyAvailabilitySaveBar(store: store, save: { Task { await store.save() } }, retry: { Task { await store.retry() } })
                        .liftsToast()
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .navigationBarBackButtonHidden(true)
            .sheet(item: $sheet) { which in
                sheetView(which)
                    .presentationDetents(which == .legend ? [.medium] : [.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .confirmationDialog(leavingTitle, isPresented: $leaving, titleVisibility: .visible) {
                Button("Guardar y salir") {
                    Task {
                        await store.save()
                        // Leaves only after a good answer (UX §9); a refused or unsent save stays.
                        guard store.pendingCount == 0, store.saveLine == nil, !store.saving else { return }
                        // Long enough to read «Guardado» in the button.
                        try? await Task.sleep(for: SaveMoment.hold)
                        if store.pendingCount == 0 { dismiss() }
                    }
                }
                Button("Descartar cambios", role: .destructive) {
                    store.discard()
                    dismiss()
                }
                Button("Seguir editando", role: .cancel) {}
            }
            .confirmationDialog("¿Descartar los cambios sin guardar?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Descartar cambios", role: .destructive) { store.discard() }
                Button("Seguir editando", role: .cancel) {}
            }
            .task {
                if typeSize.isAccessibilitySize { lens = .list }
                await store.loadIfNeeded()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await store.refreshIfStale() } }
            }
            .onChange(of: store.saving) { _, saving in
                // An undo of edits offered before a save would restore nothing after it (review LOW 5). A tap's own
                // save keeps its «Deshacer».
                if saving { editsUndo = nil }
            }
            .onChange(of: store.savedCount) { _, _ in
                if let removed, store.base[removed] == nil {
                    // No «Deshacer» on screen says it: a VoiceOver reader still hears that the day came off.
                    AccessibilityNotification.Announcement(MyAvailabilityCopy.taps([MyAvailabilityTap(date: removed, was: nil, marked: false)], saving: false)).post()
                    self.removed = nil
                } else if !store.tapUndo.isEmpty, !store.tapUndoWaits {
                    AccessibilityNotification.Announcement(MyAvailabilityCopy.taps(store.tapUndo, saving: false)).post()
                }
            }
            .task(id: editsUndo?.id) {
                guard let editsUndo else { return }
                AccessibilityNotification.Announcement(editsUndo.text).post()
                try? await Task.sleep(for: .seconds(AppToast.secondsWithAction))
                if !Task.isCancelled { self.editsUndo = nil }
            }
            // From the answer, not from the tap: a slow save must not spend the time to take it back.
            .task(id: TapUndoClock(taps: store.tapUndo, waits: store.tapUndoWaits)) {
                guard !store.tapUndo.isEmpty, !store.tapUndoWaits else { return }
                try? await Task.sleep(for: .seconds(AppToast.secondsWithAction))
                if !Task.isCancelled { store.dropTapUndo() }
            }
            .onDisappear { store.dropTapUndo() }
            // Success only once the server has it; the tap itself is the light impact below.
            .haptic(.done, trigger: store.savedCount)
            .haptic(.warn, trigger: store.failedCount)
            .haptic(.toggle, trigger: marks)
    }

    private var leavingTitle: String {
        let n = store.pendingCount
        return n == 1 ? "Tienes 1 cambio sin guardar" : "Tienes \(n) cambios sin guardar"
    }

    private func leave() {
        if store.pendingCount > 0 { leaving = true } else { dismiss() }
    }

    // MARK: Frame

    private var topBar: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button(action: leave) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel("Atrás")
                Spacer()
                Text(MyAvailabilityCopy.title.uppercased())
                    .font(.bsDisplay(20))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Menu {
                    Button { sheet = .range } label: { Label("Marcar fechas", systemImage: "calendar.badge.plus") }
                        .disabled(store.phase != .ready)
                    Button { sheet = .repeatSeries } label: { Label("Repetir…", systemImage: "repeat") }
                        .disabled(store.phase != .ready)
                    Button { sheet = .legend } label: { Label("Qué significa cada marca", systemImage: "questionmark.circle") }
                    Button(role: .destructive) { confirmDiscard = true } label: { Label("Descartar cambios", systemImage: "arrow.uturn.backward") }
                        .disabled(store.pendingCount == 0)
                    Button { Task { await store.reread() } } label: { Label("Volver a cargar", systemImage: "arrow.clockwise") }
                        .disabled(store.saving)
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.system(size: 19))
                        .foregroundStyle(BS.accent)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Más")
            }
            .padding(.horizontal, 8)
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
        }
        .background(BS.base.opacity(0.45).background(.ultraThinMaterial).ignoresSafeArea(edges: .top))
    }

    @ViewBuilder
    private var content: some View {
        switch store.phase {
        case .idle, .loading:
            loadingView
        case .failed:
            failedView
        case .ready:
            VStack(alignment: .leading, spacing: 0) {
                header
                switch lens {
                case .calendar: calendar
                case .list:
                    MyAvailabilityListLens(
                        store: store,
                        open: { sheet = .days($0, nil) },
                        remove: { remove($0) },
                        toCalendar: { lens = .calendar }
                    )
                }
            }
        }
    }

    private var loadingView: some View {
        VStack(alignment: .leading, spacing: 16) {
            SkeletonBlock(width: 220, height: 22)
            SkeletonBlock(width: 160, height: 16)
            SkeletonBlock(height: 260, radius: 16)
            SkeletonBlock(height: 260, radius: 16)
        }
        .padding(20)
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando tu disponibilidad")
    }

    private var failedView: some View {
        QuietState(MyAvailabilityCopy.readFailed, .failed) { Task { await store.reread() } }
            .frame(maxHeight: .infinity)
    }

    // MARK: Header (lede, segments, strips)

    private var header: some View {
        let count = store.upcomingMarked.count
        return VStack(alignment: .leading, spacing: 10) {
            ledeText(count: count)
                .font(.bsBody(17))
                .foregroundStyle(BS.inkMuted)
                .accessibilityAddTraits(.updatesFrequently)
            if store.jovenesNotice {
                Text(MyAvailabilityCopy.jovenesNotice)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkDim)
            }
            HStack(spacing: 10) {
                BrandSegments(
                    segments: [
                        .init(value: MyAvailabilityLens.calendar, label: "Calendario"),
                        .init(value: MyAvailabilityLens.list, label: "Lista", count: count),
                    ],
                    selection: $lens
                )
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                actionChip("Marcar fechas", systemImage: "calendar.badge.plus") { sheet = .range }
                actionChip("Repetir…", systemImage: "repeat") { sheet = .repeatSeries }
                Spacer(minLength: 0)
            }
            if lens == .calendar {
                Text(MyAvailabilityCopy.hint)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let notice = store.mergeNotice {
                strip(text: notice, tone: BS.accent, action: "Entendido") { store.dismissMerge() }
            }
            if store.stale {
                strip(text: MyAvailabilityCopy.staleLine(readTime), tone: BS.warning, action: "Reintentar") {
                    Task { await store.reread() }
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    private func ledeText(count: Int) -> Text {
        let lead = count > 0 ? Text(MyAvailabilityCopy.days(count)).foregroundColor(BS.availabilityInk).bold()
            : Text("Sin días marcados").bold()
        return store.rehearsal ? lead + Text(" · el viernes es ensayo") : lead
    }

    private var readTime: String {
        guard let readAt = store.readAt else { return "--:--" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "HH:mm"
        return f.string(from: readAt)
    }

    private func strip(text: String, tone: Color, action: String, perform: @escaping () -> Void) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text(text)
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button(action, action: perform)
                .buttonStyle(WordButtonStyle())
                .font(.bsBody(14, .semibold))
                .foregroundStyle(tone)
                .frame(minHeight: 32)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(tone.opacity(0.06))
        .overlay(alignment: .leading) { Rectangle().fill(tone).frame(width: 2) }
        .accessibilityElement(children: .combine)
    }

    private func actionChip(_ title: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.accent)
                .lineLimit(1)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(Capsule().fill(BS.accent.opacity(0.10)))
        }
        .buttonStyle(PressStyle())
        .disabled(store.phase != .ready)
    }

    // MARK: M1 — «Calendario»

    private var months: [String] { DayMath.months(from: store.today) }

    private var calendar: some View {
        ScrollViewReader { calendarProxy in
        VStack(spacing: 0) {
            monthStrip(calendarProxy)
            weekdayRow
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    ForEach(months, id: \.self) { month in
                        monthBlock(month)
                            .id(month)
                    }
                    MyAvailabilityLegend(showsJovenes: store.services.values.contains { $0.contains("jovenes") })
                        .padding(.top, 8)
                }
                .scrollTargetLayout()
                .padding(.horizontal, 8)
                .padding(.bottom, 24)
            }
            // The visible month comes from the scroll view itself (iOS 17), not from per-frame geometry.
            // The legend at the foot has no id: reaching it keeps the last month instead of going nil.
            .scrollPosition(id: Binding(get: { visibleMonth }, set: { if let month = $0 { visibleMonth = month } }), anchor: .top)
        }
        }
    }

    private func monthStrip(_ calendarProxy: ScrollViewProxy) -> some View {
        ScrollViewReader { strip in
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(months, id: \.self) { month in
                    let on = month == (visibleMonth ?? months.first)
                    let hasDays = store.markedDays.contains { $0.hasPrefix(month) && $0 >= store.today }
                    Button {
                        // Always scrolls, also back to the top of the month already on screen.
                        withAnimation(Motion.slide) { calendarProxy.scrollTo(month, anchor: .top) }
                        visibleMonth = month
                    } label: {
                        VStack(spacing: 3) {
                            Text(Self.monthShort(month))
                                .font(.bsLabel(12))
                                .foregroundStyle(on ? BS.ink : BS.inkDim)
                            Circle().fill(hasDays ? BS.availability : .clear).frame(width: 4, height: 4)
                        }
                        .padding(.horizontal, 8)
                        .frame(minWidth: 44, minHeight: 44)
                        .overlay(alignment: .bottom) {
                            if on { Rectangle().fill(BS.ink).frame(height: 1.5) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(Self.monthName(month))
                    .id(month)
                }
            }
            .padding(.horizontal, 16)
        }
        // The chip of the month on screen stays in view as the calendar scrolls.
        .onChange(of: visibleMonth) { _, month in
            guard let month else { return }
            withAnimation(Motion.slide) { strip.scrollTo(month, anchor: .center) }
        }
        .onAppear {
            // Back from «Lista»: the strip is rebuilt at its start, so bring the current chip into view.
            if let visibleMonth { strip.scrollTo(visibleMonth, anchor: .center) }
        }
        }
    }

    private var weekdayRow: some View {
        HStack(spacing: 0) {
            ForEach(Array(["L", "M", "M", "J", "V", "S", "D"].enumerated()), id: \.offset) { item in
                Text(item.element)
                    .font(.bsLabel(12))
                    .foregroundStyle(BS.inkDim)
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .accessibilityHidden(true)
    }

    static func monthShort(_ month: String) -> String {
        guard let m = Int(month.suffix(2)), (1...12).contains(m) else { return month }
        return String(DayMath.monthNames[m - 1].prefix(3)).uppercased()
    }

    static func monthName(_ month: String) -> String {
        guard let m = Int(month.suffix(2)), (1...12).contains(m) else { return month }
        return DayMath.monthNames[m - 1]
    }

    private func monthBlock(_ month: String) -> some View {
        let first = "\(month)-01"
        let offset = DayMath.weekday(first)
        var days: [String] = []
        var day = first
        while day.hasPrefix(month), days.count < 31 {
            days.append(day)
            day = DayMath.add(day, 1)
        }
        let count = days.filter { store.isMarked($0) }.count
        // The year from the first January on («ENERO 2027»).
        let firstYear = months.first.map { String($0.prefix(4)) } ?? ""
        let year = String(month.prefix(4))
        let title = Self.monthName(month).uppercased() + (year > firstYear ? " \(year)" : "")
        var cells: [String?] = Array(repeating: nil, count: offset) + days.map { Optional($0) }
        while cells.count % 7 != 0 { cells.append(nil) }
        let weeks: [[String?]] = stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0 ..< $0 + 7]) }
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.bsDisplay(22))
                    .foregroundStyle(BS.sheetTitle)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                if count > 0 {
                    Text(count == 1 ? "1 día" : "\(count) días")
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.availabilityInk)
                }
            }
            .padding(.horizontal, 8)
            // A plain grid of week rows, not a LazyVGrid: a lazy grid nested in the lazy month stack has
            // estimated heights that change as it scrolls in, which made the scroll jump.
            VStack(spacing: 0) {
                ForEach(0..<weeks.count, id: \.self) { row in
                    HStack(spacing: 0) {
                        ForEach(0..<7, id: \.self) { column in
                            if let iso = weeks[row][column] {
                                dayCell(iso)
                            } else {
                                Color.clear.frame(maxWidth: .infinity, minHeight: 52).accessibilityHidden(true)
                            }
                        }
                    }
                }
            }
        }
    }

    private func dayCell(_ iso: String) -> some View {
        let today = store.today
        let past = iso < today
        let editable = store.canEdit(iso)
        let shown = store.shown(iso)
        let pendingEnd = store.pending[iso]
        let unsaved = store.isUnsaved(iso)
        let tones = store.services[iso] ?? []
        return MyDayCell(
            day: DayMath.parts(iso)?.d ?? 0,
            marked: shown != nil,
            hasReason: !(shown ?? "").isEmpty,
            unsavedMark: unsaved && shown != nil,
            unsavedRemoval: unsaved && shown == nil && pendingEnd == .cleared,
            isToday: iso == today,
            past: past,
            lit: false,
            pulse: store.mergePulse.contains(iso),
            tones: tones
        )
        .contentShape(Rectangle())
        .onTapGesture { tap(iso) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.accessibilityLabel(iso, shown: shown, tones: tones, unsaved: unsaved, today: today))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(!editable ? "" : shown == nil && !asks(iso) ? "Lo marca como no disponible y lo guarda" : "Abre el día")
        .accessibilityActions {
            if editable {
                if shown == nil {
                    Button("Marcar como no disponible") { tap(iso) }
                } else {
                    Button("Quitar esta fecha") { remove([iso]) }
                    Button("Escribir la razón") { sheet = .days([iso], nil) }
                }
                Button("Marcar varios días") { sheet = .days([iso], nil) }
            }
        }
    }

    static func accessibilityLabel(_ iso: String, shown: String?, tones: [String], unsaved: Bool, today: String) -> String {
        var parts = [DayMath.dayLabel(iso).lowercased()]
        parts.append(shown == nil ? "disponible" : "no disponible")
        if tones.contains(where: { $0 != "jovenes" }) { parts.append("hay servicio") }
        if tones.contains("jovenes") { parts.append("hay reunión de Jóvenes") }
        if let shown, !shown.isEmpty { parts.append("con nota") }
        if unsaved { parts.append("sin guardar") }
        if iso == today { parts.append("hoy") }
        if iso < today { parts.append("ya pasó") }
        return parts.joined(separator: ", ")
    }

    /// An unmarked day is marked and saved at once, unless the person serves that day; a marked one opens its sheet (the
    /// reason, or taking it off).
    private func tap(_ iso: String) {
        if store.canEdit(iso), !store.isMarked(iso), !asks(iso) {
            mark(iso)
        } else if store.canEdit(iso) {
            sheet = .days([iso], nil)
        } else if iso < store.today, store.isMarked(iso) {
            sheet = .days([iso], nil)
        }
    }

    private func asks(_ iso: String) -> Bool {
        MyAvailabilityTapRule.asks(iso, tones: store.services[iso] ?? [], services: model.services.list)
    }

    /// Marked and saved at once. False when there is no signal: nothing changed.
    @discardableResult
    private func mark(_ iso: String) -> Bool {
        guard hasSignal() else { return false }
        marks += 1
        editsUndo = nil
        store.tapMark(iso)
        return true
    }

    /// «Quitar»: one saved day comes off on the server at once; several, or a day still waiting for «Guardar», here only.
    @discardableResult
    private func remove(_ dates: [String]) -> Bool {
        if dates.count == 1, store.base[dates[0]] != nil || store.taps.contains(dates[0]) {
            guard hasSignal() else { return false }
            marks += 1
            editsUndo = nil
            // A day that asked before marking: putting it back would tell the admins again.
            let offers = !asks(dates[0])
            if store.tapRemove(dates[0], offersUndo: offers), !offers { removed = dates[0] }
        } else {
            marks += 1
            offer(dates.count == 1 ? "1 día quitado" : "\(dates.count) días quitados", store.unmark(dates))
        }
        return true
    }

    /// The «Deshacer» of edits still on the phone takes the place of the taps'.
    private func offer(_ text: String, _ undo: MyAvailabilityUndo) {
        store.dropTapUndo()
        editsUndo = MyAvailabilityUndoToast(text: text, undo: undo)
    }

    /// With no signal a tap changes nothing and says so: it would look saved until its answer never came. It also looks for
    /// the signal again, so one answer that came late does not refuse every tap after it.
    private func hasSignal() -> Bool {
        guard case .offline = model.connection else { return true }
        model.toast = .bad(MyAvailabilityCopy.tapOffline)
        Task { await model.reconnect() }
        return false
    }

    // MARK: Sheets and toasts

    @ViewBuilder
    private func sheetView(_ which: MyAvailabilitySheet) -> some View {
        switch which {
        case .days(let dates, let undo):
            MyAvailabilityDaySheet(store: store, dates: dates, undo: undo, mark: { mark($0) }, remove: { remove($0) })
        case .repeatSeries:
            MyAvailabilityRepeatSheet(store: store) { offer($0, $1) }
        case .range:
            MyAvailabilityRangeSheet(store: store) { offer($0, $1) }
        case .legend:
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    MonthSheetHeading(eyebrow: nil, title: "Qué significa cada marca")
                    MyAvailabilityLegend(showsJovenes: true)
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
        }
    }

    /// The app's toast with its one action, over the save bar. It waits its turn while the app says something else there.
    private var undoLine: some View {
        let offer = undoOffer
        return ToastSlot(toast: offer?.toast, action: offer?.action)
    }

    private var undoOffer: (toast: AppToast, action: ToastAction)? {
        guard model.toast == nil else { return nil }
        if let editsUndo {
            return (AppToast.info(editsUndo.text), ToastAction(title: "Deshacer") {
                store.restore(editsUndo.undo)
                self.editsUndo = nil
            })
        }
        guard !store.tapUndo.isEmpty else { return nil }
        let waits = store.tapUndoWaits
        let text = MyAvailabilityCopy.taps(store.tapUndo, saving: waits)
        return (waits ? AppToast.info(text) : AppToast.good(text), ToastAction(title: "Deshacer") {
            if hasSignal() { store.undoTaps() }
        })
    }
}

/// Restarts the six seconds when a tap joins the others, and starts them when the last answer lands.
private struct TapUndoClock: Equatable {
    let taps: [MyAvailabilityTap]
    let waits: Bool
}

// MARK: A day cell

private struct MyDayCell: View {
    let day: Int
    let marked: Bool
    let hasReason: Bool
    let unsavedMark: Bool
    let unsavedRemoval: Bool
    let isToday: Bool
    let past: Bool
    let lit: Bool
    let pulse: Bool
    let tones: [String]

    var body: some View {
        let _ = Fluidez.hit("MyDayCell")
        VStack(spacing: 3) {
            ZStack(alignment: .topTrailing) {
                Circle()
                    .fill(marked || lit ? BS.availability.opacity(lit ? 0.40 : (past ? 0.08 : 0.18)) : Color.clear)
                    .overlay { ring }
                    .overlay {
                        if isToday { Circle().strokeBorder(BS.accent, lineWidth: 1.5) }
                    }
                    .overlay {
                        if pulse { Circle().strokeBorder(BS.accent.opacity(0.5), lineWidth: 2).padding(-3) }
                    }
                    .frame(width: 38, height: 38)
                    .animation(Motion.move, value: marked)
                Text("\(day)")
                    .font(.bsBody(16, isToday ? .semibold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(numberColor)
                    .frame(width: 38, height: 38)
                if marked && hasReason {
                    Circle().fill(BS.availability).frame(width: 6, height: 6).offset(x: 1, y: -1)
                }
            }
            HStack(spacing: 3) {
                ForEach(Array(tones.prefix(3).enumerated()), id: \.offset) { item in
                    Circle().fill(Self.toneColor(item.element)).frame(width: 5, height: 5)
                }
            }
            .frame(height: 5)
            .opacity(past ? 0.45 : 1)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
    }

    @ViewBuilder
    private var ring: some View {
        if unsavedMark {
            Circle().strokeBorder(BS.availability, style: StrokeStyle(lineWidth: lit ? 2 : 1.2, dash: [3, 2.5]))
        } else if unsavedRemoval {
            Circle().strokeBorder(BS.inkDim, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2.5]))
        } else if marked || lit {
            Circle().strokeBorder(BS.availability.opacity(past ? 0.25 : 0.6), lineWidth: lit ? 2 : 1)
        }
    }

    private var numberColor: Color {
        if past { return BS.inkDim.opacity(0.45) }
        return marked ? BS.availabilityInkOnFill : BS.ink
    }

    static func toneColor(_ tone: String) -> Color {
        switch tone {
        case "sun": BS.accent
        case "sat": BS.warning
        case "special": BS.info
        default: BS.inkMuted
        }
    }
}

// MARK: Legend

struct MyAvailabilityLegend: View {
    let showsJovenes: Bool

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityLegend")
        VStack(alignment: .leading, spacing: 10) {
            row("No puedo") { Circle().fill(BS.availability.opacity(0.18)).overlay(Circle().strokeBorder(BS.availability.opacity(0.6), lineWidth: 1)) }
            row("Con razón") {
                ZStack(alignment: .topTrailing) {
                    Circle().fill(BS.availability.opacity(0.18)).overlay(Circle().strokeBorder(BS.availability.opacity(0.6), lineWidth: 1))
                    Circle().fill(BS.availability).frame(width: 6, height: 6)
                }
            }
            row("Sin guardar") { Circle().strokeBorder(BS.availability, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2.5])) }
            row("Hoy") { Circle().strokeBorder(BS.accent, lineWidth: 1.5) }
            dot("Domingo", BS.accent)
            dot("Sábado", BS.warning)
            dot("Especial", BS.info)
            if showsJovenes { dot("Jóvenes", BS.inkMuted) }
        }
        .padding(.horizontal, 12)
    }

    private func row<Mark: View>(_ label: String, @ViewBuilder mark: () -> Mark) -> some View {
        HStack(spacing: 12) {
            mark().frame(width: 22, height: 22)
            Text(label).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
        }
        .accessibilityElement(children: .combine)
    }

    private func dot(_ label: String, _ colour: Color) -> some View {
        HStack(spacing: 12) {
            Circle().fill(colour).frame(width: 6, height: 6).frame(width: 22, height: 22)
            Text(label).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: The save bar (UX §9)

struct MyAvailabilitySaveBar: View {
    let store: MyAvailabilityStore
    let save: () -> Void
    let retry: () -> Void
    /// The save the button is saying «Guardado» for (`savedDrafts`), for a moment.
    @State private var said: Int?

    /// «Guardar»'s own save; a tap's shows on its day and its line instead.
    private var working: Bool { store.saving && !store.savingTaps }
    private var done: Bool { said != nil && store.pendingCount == 0 }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilitySaveBar")
        VStack(spacing: 6) {
            ForEach(store.notes, id: \.self) { line in
                Text(line)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkMuted)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            bar
        }
        .padding(.horizontal, 16)
        .padding(.vertical, hasContent ? 10 : 0)
        .background(hasContent ? AnyShapeStyle(BS.base.opacity(0.97)) : AnyShapeStyle(Color.clear))
        .animation(Motion.move, value: store.pendingCount)
        .animation(Motion.move, value: said)
        .onChange(of: store.savedDrafts) { _, now in
            said = now
            Task {
                try? await Task.sleep(for: SaveMoment.hold)
                if said == now { said = nil }
            }
        }
    }

    private var hasContent: Bool {
        working || done || store.saveLine != nil || store.pendingCount > 0 || holdsBack || !store.notes.isEmpty
    }

    /// An unconfirmed save keeps something waiting: an edit, or a day just tapped.
    private var holdsBack: Bool { store.locked && !store.saving && (store.pendingCount > 0 || !store.taps.isEmpty) }

    @ViewBuilder
    private var bar: some View {
        if let line = store.saveLine {
            HStack(spacing: 12) {
                Text(Self.text(line))
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                if line != .invalid {
                    Button("Reintentar", action: retry)
                        .buttonStyle(BrandButtonStyle())
                        .frame(maxWidth: 150)
                }
            }
        } else if holdsBack {
            HStack(spacing: 10) {
                ProgressView()
                Text(MyAvailabilityCopy.confirming).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                Spacer()
            }
            .frame(minHeight: 50)
        } else if let stage {
            changes(working ? store.sent.count : store.pendingCount, stage: stage)
        }
    }

    /// One row for the three moments, so the button stays the same one from the press to «Guardado».
    private var stage: SaveStage? {
        if working { return .working }
        if store.pendingCount > 0 { return .idle }
        return done ? .done : nil
    }

    private func changes(_ count: Int, stage: SaveStage) -> some View {
        HStack(spacing: 12) {
            if count > 0 {
                Text(MyAvailabilityCopy.changes(count))
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
            }
            Spacer(minLength: 4)
            Button(action: save) { SaveButtonLabel(title: "Guardar", stage: stage) }
                .buttonStyle(BrandButtonStyle())
                .frame(maxWidth: 170)
                .allowsHitTesting(stage == .idle)
                .disabled(stage == .idle && !store.canSave)
        }
    }

    static func text(_ line: MyAvailabilityStore.Line) -> String {
        switch line {
        case .notSaved: MyAvailabilityCopy.notSaved
        case .unconfirmed: MyAvailabilityCopy.unconfirmed
        case .invalid: MyAvailabilityCopy.invalid
        }
    }
}

// MARK: S1 — a day, or several

struct MyAvailabilityDaySheet: View {
    let store: MyAvailabilityStore
    let undo: MyAvailabilityUndo?
    /// The screen's own: one day marked, or taken off, saves at once with its «Deshacer» there. False with no signal.
    let mark: (String) -> Bool
    let remove: ([String]) -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var dates: [String]
    @State private var reason: String
    @State private var mixed: Bool
    /// The button found no signal: the toast is behind this sheet, so it is said here too.
    @State private var offline = false
    @State private var extending = false
    @State private var through: Date

    @MainActor
    init(
        store: MyAvailabilityStore, dates: [String], undo: MyAvailabilityUndo?,
        mark: @escaping (String) -> Bool, remove: @escaping ([String]) -> Bool
    ) {
        self.store = store
        self.undo = undo
        self.mark = mark
        self.remove = remove
        _dates = State(initialValue: dates)
        let reasons = Set(dates.compactMap { store.shown($0) })
        _reason = State(initialValue: reasons.count == 1 ? (reasons.first ?? "") : "")
        _mixed = State(initialValue: reasons.count > 1)
        _through = State(initialValue: DayMath.date(dates.last ?? store.today) ?? Date())
    }

    private var single: Bool { dates.count == 1 }
    private var allMarked: Bool { dates.allSatisfy { store.isMarked($0) } }
    private var readOnly: Bool { single && !store.canEdit(dates[0]) }
    private var tooLong: Bool { JSTrim.length(reason) > DayMath.maxNote }

    private var title: String {
        guard let first = dates.first, let last = dates.last else { return "" }
        return single ? DayMath.dayLabel(first) : DayMath.rangeLabel(first, last)
    }

    private var fact: String? {
        let tones = dates.map { store.services[$0] ?? [] }
        if single {
            let service = tones[0].contains { $0 != "jovenes" }
            let jovenes = tones[0].contains("jovenes")
            if service && jovenes { return "Hay servicio y reunión de Jóvenes." }
            if service { return "Hay servicio." }
            if jovenes { return "Hay reunión de Jóvenes." }
            return nil
        }
        let n = tones.filter { $0.contains { $0 != "jovenes" } }.count
        if n == 0 { return nil }
        return n == 1 ? "1 de estos días tiene servicio." : "\(n) de estos días tienen servicio."
    }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityDaySheet")
        // A reason past the limit is not written; the sheet cannot be swiped away over it (review LOW 6).
        sheetBody.interactiveDismissDisabled(tooLong)
    }

    private var sheetBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    TeamEyebrow(text: allMarked ? "No puedo" : "Disponible", tone: allMarked ? BS.availabilityInk : BS.sheetTitle)
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(title)
                            .font(.bsDisplay(24))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        if !single {
                            Text("\(dates.count) días").font(.bsBody(15, .semibold)).foregroundStyle(BS.availabilityInk)
                        }
                    }
                }
                if let fact {
                    Text(fact).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                }
                if offline {
                    Text(MyAvailabilityCopy.tapOffline).font(.bsBody(15, .semibold)).foregroundStyle(BS.negative)
                }
                if readOnly {
                    readOnlyBody
                } else if !allMarked {
                    unmarkedBody
                } else {
                    markedBody
                }
            }
            .padding(20)
        }
        .background(BS.base.ignoresSafeArea())
        .environment(\.timeZone, TimeZone(identifier: "UTC") ?? .current)
    }

    private var readOnlyBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Este día ya pasó; no se puede cambiar.")
                .font(.bsBody(15))
                .foregroundStyle(BS.inkDim)
            if let reason = store.shown(dates[0]), !reason.isEmpty {
                Text("«\(reason)»").font(.bsBody(16)).foregroundStyle(BS.inkMuted)
            }
        }
    }

    private var unmarkedBody: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button(single ? "No puedo este día" : "No puedo estos \(dates.count) días") {
                if single {
                    if mark(dates[0]) { dismiss() } else { offline = true }
                    return
                }
                store.mark(dates)
                let reasons = Set(dates.compactMap { store.shown($0) })
                if reasons.count == 1, let only = reasons.first, only != reason { reason = only }
                mixed = reasons.count > 1
            }
            .buttonStyle(BrandButtonStyle())
            if !single {
                Text("Nada se guarda hasta «Guardar».").font(.bsBody(13)).foregroundStyle(BS.inkDim)
            }
            if single || extending {
                Button {
                    withAnimation(Motion.slide) { extending.toggle() }
                } label: {
                    Label("Varios días seguidos", systemImage: "calendar.day.timeline.left")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(minHeight: 44)
                }
                .buttonStyle(PressStyle())
            }
            if extending, let start = dates.first, let first = DayMath.date(start), let last = DayMath.date(store.until.isEmpty ? start : store.until) {
                DatePicker("Hasta el", selection: $through, in: first...max(first, last), displayedComponents: .date)
                    .font(.bsBody(16))
                    .onChange(of: through) { _, value in
                        let end = DayMath.iso(value)
                        let run = DayMath.run(start, max(start, end)).filter { store.canEdit($0) }
                        if !run.isEmpty { dates = run }
                    }
            }
        }
    }

    private var reasonBinding: Binding<String> {
        Binding(
            get: { reason },
            set: { text in
                guard text != reason else { return }
                reason = text
                mixed = false
                // Only what the person typed is written, and only while it fits (the server's limit).
                if JSTrim.length(text) <= DayMath.maxNote { store.setReason(dates, text) }
            }
        )
    }

    private var markedBody: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Razón").font(.bsLabel(12)).foregroundStyle(BS.sheetTitle)
                TextField(mixed ? "Varias razones; escribe para reemplazarlas" : "Razón (opcional)…", text: reasonBinding, axis: .vertical)
                    .lineLimit(1...3)
                    .font(.bsBody(17))
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tooLong ? BS.negative : BS.ink.opacity(0.12), lineWidth: 1))
                if tooLong {
                    Text(MyAvailabilityCopy.tooLong).font(.bsBody(13)).foregroundStyle(BS.negative)
                }
            }
            Button {
                if remove(dates) { dismiss() } else { offline = true }
            } label: {
                Text(single ? "Quitar esta fecha" : "Quitar estas fechas")
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .overlay(Capsule().strokeBorder(BS.negative.opacity(0.4), lineWidth: 1))
            }
            .buttonStyle(PressStyle())
            if let undo, undo.count > 0 {
                Button {
                    store.restore(undo)
                    dismiss()
                } label: {
                    Text("Deshacer lo marcado")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(PressStyle())
            }
            Button("Listo") { dismiss() }
                .buttonStyle(BrandButtonStyle())
                .disabled(tooLong)
        }
    }
}

// MARK: S2 — «Repetir»

/// «Marcar fechas» (Frank 2026-12-08): one date, or a range from a start date to an end date, marked at once.
struct MyAvailabilityRangeSheet: View {
    let store: MyAvailabilityStore
    let done: (String, MyAvailabilityUndo) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var isRange = false
    @State private var from: Date
    @State private var through: Date
    @State private var reason = ""

    init(store: MyAvailabilityStore, done: @escaping (String, MyAvailabilityUndo) -> Void) {
        self.store = store
        self.done = done
        let start = DayMath.date(store.today) ?? Date()
        _from = State(initialValue: start)
        _through = State(initialValue: start)
    }

    private var bounds: ClosedRange<Date> {
        let first = DayMath.date(store.today) ?? Date()
        let last = DayMath.date(store.until.isEmpty ? DayMath.add(store.today, 365) : store.until) ?? first
        return first...max(first, last)
    }

    private var run: [String] {
        let a = DayMath.iso(from)
        let b = isRange ? DayMath.iso(through) : a
        return DayMath.run(min(a, b), max(a, b)).filter { store.canEdit($0) }
    }

    private var already: Int { run.filter { store.isMarked($0) }.count }
    private var adds: Int { run.count - already }
    private var tooLong: Bool { JSTrim.length(reason) > DayMath.maxNote }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityRangeSheet")
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MonthSheetHeading(eyebrow: nil, title: "Marcar fechas")
                Text("Elige un día, o un rango del día en que empieza al día en que termina (por ejemplo, un viaje).")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                BrandSegments(
                    segments: [.init(value: false, label: "Un día"), .init(value: true, label: "Rango de fechas")],
                    selection: $isRange
                )
                VStack(spacing: 4) {
                    DatePicker(isRange ? "Desde el" : "Fecha", selection: $from, in: bounds, displayedComponents: .date)
                        .font(.bsBody(16))
                        .onChange(of: from) { _, value in
                            if through < value { through = value }
                        }
                    if isRange {
                        DatePicker("Hasta el", selection: $through, in: min(max(from, bounds.lowerBound), bounds.upperBound)...bounds.upperBound, displayedComponents: .date)
                            .font(.bsBody(16))
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Razón").font(.bsLabel(12)).foregroundStyle(BS.sheetTitle)
                    TextField("Razón (opcional)…", text: $reason, axis: .vertical)
                        .lineLimit(1...3)
                        .font(.bsBody(17))
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tooLong ? BS.negative : BS.ink.opacity(0.12), lineWidth: 1))
                    if tooLong {
                        Text(MyAvailabilityCopy.tooLong).font(.bsBody(13)).foregroundStyle(BS.negative)
                    }
                }
                if let first = run.first, let last = run.last {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(run.count == 1 ? DayMath.dayLabel(first) : DayMath.rangeLabel(first, last))
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.ink)
                        if already > 0 {
                            Text(already == 1 ? "1 ya estaba marcado." : "\(already) ya estaban marcados.")
                                .font(.bsBody(14))
                                .foregroundStyle(BS.inkMuted)
                        }
                    }
                }
                Button(adds > 0 ? "Marcar \(adds) \(adds == 1 ? "día" : "días")" : "Ya están todos marcados") {
                    let undo = store.markSeries(run, reason: reason)
                    dismiss()
                    done(undo.count == 1 ? "1 día marcado" : "\(undo.count) días marcados", undo)
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(adds == 0 || tooLong)
                Text("Nada se guarda hasta «Guardar».")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(20)
        }
        .background(BS.base.ignoresSafeArea())
        // `DayMath` dates are UTC noon: the pickers must read them in UTC too (as the day sheet does).
        .environment(\.timeZone, TimeZone(identifier: "UTC") ?? .current)
        .interactiveDismissDisabled(tooLong)
    }
}

struct MyAvailabilityRepeatSheet: View {
    let store: MyAvailabilityStore
    let done: (String, MyAvailabilityUndo) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var weekday = 6
    @State private var every = 1
    @State private var startIndex = 0
    @State private var reason = ""

    private static let letters = ["L", "M", "M", "J", "V", "S", "D"]
    private static let plural = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos"]

    private var firsts: [String] { DayMath.firstDates(weekday: weekday, count: every, from: store.today) }

    private var series: [String] {
        let start = firsts[min(startIndex, max(0, firsts.count - 1))]
        let until = store.until.isEmpty ? DayMath.add(store.today, 365) : store.until
        return DayMath.series(start: start, every: every, until: until).filter { store.canEdit($0) }
    }

    private var already: Int { series.filter { store.isMarked($0) }.count }
    private var adds: Int { series.count - already }
    private var tooLong: Bool { JSTrim.length(reason) > DayMath.maxNote }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityRepeatSheet")
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MonthSheetHeading(eyebrow: nil, title: "Repetir")
                Text("Marca un día de la semana como no disponible durante los próximos 12 meses.")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                section("Día") {
                    HStack(spacing: 6) {
                        ForEach(0..<7, id: \.self) { i in
                            Button {
                                weekday = i
                                startIndex = 0
                            } label: {
                                Text(Self.letters[i])
                                    .font(.bsBody(15, .semibold))
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .chosen(weekday == i, in: Capsule())
                            }
                            .buttonStyle(PressStyle())
                            .accessibilityLabel(DayMath.weekdayNames[i])
                            .accessibilityAddTraits(weekday == i ? .isSelected : [])
                        }
                    }
                }
                section("Cada") {
                    BrandSegments(
                        segments: [.init(value: 1, label: "Semana"), .init(value: 2, label: "2 semanas"), .init(value: 4, label: "4 semanas")],
                        selection: Binding(get: { every }, set: { every = $0; startIndex = 0 })
                    )
                }
                if every > 1 {
                    section("A partir del") {
                        HStack(spacing: 6) {
                            ForEach(Array(firsts.enumerated()), id: \.offset) { item in
                                Button { startIndex = item.offset } label: {
                                    Text(DayMath.chipLabel(item.element))
                                        .font(.bsBody(14, .semibold))
                                        .padding(.horizontal, 12)
                                        .frame(minHeight: 36)
                                        .chosen(startIndex == item.offset, in: Capsule())
                                        .frame(minHeight: 44)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(PressStyle())
                            }
                        }
                    }
                }
                section("Razón") {
                    TextField("Razón (opcional)…", text: $reason, axis: .vertical)
                        .lineLimit(1...3)
                        .font(.bsBody(17))
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tooLong ? BS.negative : BS.ink.opacity(0.12), lineWidth: 1))
                    if tooLong {
                        Text(MyAvailabilityCopy.tooLong).font(.bsBody(13)).foregroundStyle(BS.negative)
                    }
                }
                preview
                Button(adds > 0 ? "Marcar \(adds) \(adds == 1 ? "día" : "días")" : "Ya están todos marcados") {
                    let undo = store.markSeries(series, reason: reason)
                    dismiss()
                    done(undo.count == 1 ? "1 día marcado" : "\(undo.count) días marcados", undo)
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(adds == 0 || tooLong)
                Button {
                    let undo = store.unmark(series)
                    dismiss()
                    done(undo.count == 1 ? "1 día quitado" : "\(undo.count) días quitados", undo)
                } label: {
                    Text("Quitar serie")
                        .font(.bsBody(17, .semibold))
                        .foregroundStyle(BS.negative)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .overlay(Capsule().strokeBorder(BS.negative.opacity(0.4), lineWidth: 1))
                }
                .buttonStyle(PressStyle())
                .disabled(already == 0)
                Text("Puedes ajustar días sueltos después. Nada se guarda hasta «Guardar».")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(20)
        }
        .background(BS.base.ignoresSafeArea())
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let first = series.first, let last = series.last {
                (Text("Marca ") + Text("\(series.count) \(Self.plural[weekday])").bold()
                    + Text(", del \(DayMath.shortLabel(first, withYear: true)) al \(DayMath.shortLabel(last, withYear: true))."))
                    .font(.bsBody(15))
                    .foregroundStyle(BS.ink)
                if already > 0 {
                    Text(already == 1 ? "1 ya estaba marcado." : "\(already) ya estaban marcados.")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
                if already > 0 {
                    (Text("Quitar serie quitaría ") + Text("\(already)").bold() + Text(already == 1 ? " que hoy está marcado." : " que hoy están marcados."))
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
            } else {
                Text("No hay días de este tipo en los próximos 12 meses.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: title)
            content()
        }
    }
}

// MARK: M2 — «Lista»

/// Consecutive marked days with the same reason: one row.
struct MyAvailabilityRun: Identifiable, Equatable {
    let dates: [String]
    let reason: String
    var id: String { dates.first ?? "" }

    static func runs(_ days: [String], reason: (String) -> String) -> [MyAvailabilityRun] {
        var out: [MyAvailabilityRun] = []
        for day in days.sorted() {
            let r = reason(day)
            if let last = out.last, let end = last.dates.last, DayMath.add(end, 1) == day, last.reason == r {
                out[out.count - 1] = MyAvailabilityRun(dates: last.dates + [day], reason: r)
            } else {
                out.append(MyAvailabilityRun(dates: [day], reason: r))
            }
        }
        return out
    }
}

struct MyAvailabilityListLens: View {
    let store: MyAvailabilityStore
    let open: ([String]) -> Void
    let remove: ([String]) -> Void
    let toCalendar: () -> Void

    private struct MonthGroup: Identifiable {
        let month: String
        let runs: [MyAvailabilityRun]
        var id: String { month }
    }

    private var groups: [MonthGroup] {
        let runs = MyAvailabilityRun.runs(store.upcomingMarked) { store.shown($0) ?? "" }
        var out: [MonthGroup] = []
        for run in runs {
            let month = String((run.dates.first ?? "").prefix(7))
            if let last = out.last, last.month == month {
                out[out.count - 1] = MonthGroup(month: month, runs: last.runs + [run])
            } else {
                out.append(MonthGroup(month: month, runs: [run]))
            }
        }
        return out
    }

    private var pastThisMonth: [String] {
        let today = store.today
        let month = String(today.prefix(7))
        return store.markedDays.filter { $0 < today && $0.hasPrefix(month) }
    }

    var body: some View {
        let _ = Fluidez.hit("MyAvailabilityListLens")
        if store.upcomingMarked.isEmpty {
            QuietState("No tienes días marcados.", .icon("calendar"), action: "Ir al calendario", run: toCalendar)
                .frame(maxHeight: .infinity, alignment: .top)
        } else {
            List {
                ForEach(groups) { group in
                    Section {
                        ForEach(group.runs) { run in
                            row(run)
                                .listRowBackground(Color.clear)
                                .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 20))
                                .listRowSeparator(.hidden)
                                .contentShape(Rectangle())
                                .onTapGesture { open(run.dates) }
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    Button(role: .destructive) {
                                        remove(run.dates)
                                    } label: {
                                        Label("Quitar", systemImage: "trash")
                                    }
                                }
                                .accessibilityAction(named: "Quitar") { remove(run.dates) }
                        }
                    } header: {
                        SheetTitle(text: MyAvailabilityScreen.monthName(group.month), hairline: true)
                    }
                }
                if !pastThisMonth.isEmpty {
                    Section {
                        DisclosureGroup("Días anteriores") {
                            ForEach(pastThisMonth, id: \.self) { day in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(DayMath.dayLabel(day)).font(.bsBody(15)).foregroundStyle(BS.inkDim)
                                    let r = store.shown(day) ?? ""
                                    Text(r.isEmpty ? "Sin razón" : r).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                                }
                            }
                        }
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.inkMuted)
                        .listRowBackground(Color.clear)
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }

    private func row(_ run: MyAvailabilityRun) -> some View {
        let first = run.dates.first ?? ""
        let last = run.dates.last ?? first
        let tones = Array(Set(run.dates.flatMap { store.services[$0] ?? [] })).sorted()
        let unsaved = run.dates.contains { store.isUnsaved($0) }
        return HStack(alignment: .top, spacing: 14) {
            Text("\(DayMath.parts(first)?.d ?? 0)")
                .font(.bsDisplay(22))
                .foregroundStyle(BS.availabilityInkOnFill)
                .frame(width: 44, height: 44)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.availability.opacity(0.12)))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(run.dates.count == 1 ? DayMath.dayLabel(first) : "\(DayMath.rangeLabel(first, last)) · \(run.dates.count) días")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if unsaved {
                        Text("sin guardar")
                            .font(.bsBody(11, .semibold))
                            .foregroundStyle(BS.warning)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .overlay(Capsule().strokeBorder(BS.warning.opacity(0.5), lineWidth: 1))
                    }
                }
                if !tones.isEmpty {
                    HStack(spacing: 4) {
                        ForEach(tones, id: \.self) { tone in
                            Circle().fill(MyDayCellColours.tone(tone)).frame(width: 5, height: 5)
                        }
                        Text(tones.map(Self.toneWord).joined(separator: ", "))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                }
                Text(run.reason.isEmpty ? "Sin razón" : "«\(run.reason)»")
                    .font(.bsBody(14))
                    .foregroundStyle(run.reason.isEmpty ? BS.inkDim : BS.inkMuted)
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: 56)
        .accessibilityElement(children: .combine)
    }

    static func toneWord(_ tone: String) -> String {
        switch tone {
        case "sun": "domingo"
        case "sat": "sábado"
        case "special": "especial"
        default: "Jóvenes"
        }
    }
}

/// The tone colours outside the private cell.
enum MyDayCellColours {
    static func tone(_ tone: String) -> Color {
        switch tone {
        case "sun": BS.accent
        case "sat": BS.warning
        case "special": BS.info
        default: BS.inkMuted
        }
    }
}
