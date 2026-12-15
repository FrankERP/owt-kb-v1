import SwiftUI

// «Actividad» (ADR-0091 N-A1; spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`): who has
// come in, and when. Every word and rule lives in `API/Activity.swift`; these views only draw them. Nothing
// here writes.

// MARK: The Admin entry

/// The seventh Admin entry, after «Datos de servicios».
struct ActivityEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            AdminEntryRow(
                icon: "clock.arrow.circlepath",
                tint: BS.accent,
                title: ActivityCopy.title,
                subtitle: ActivityCopy.entrySubtitle
            )
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The screen

/// A new screen (and a fresh read) per visit; pull to refresh reads again.
struct ActivityScreen: View {
    @Environment(AppModel.self) private var model
    /// nil while the first read is in flight.
    @State private var load: ActivityLoad?
    @State private var scope: ActivityScope = .all
    @State private var opened: ActivityPerson?
    @State private var clock = ActivityClock()
    @State private var refreshes = 0

    var body: some View {
        ScrollView {
            content
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(ActivityCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable {
            if await reload() { refreshes += 1 }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
        .task {
            if load == nil { _ = await reload() }
        }
        .sheet(item: $opened) { person in
            ActivityDetailSheet(person: person, clock: clock)
        }
    }

    @ViewBuilder
    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            header
            switch load {
            case .none:
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                quiet(ActivityCopy.forbidden)
            case .failed:
                VStack(spacing: 12) {
                    quiet(ActivityCopy.failed)
                    Button(ActivityCopy.retry) { Task { _ = await reload() } }
                        .buttonStyle(BrandButtonStyle())
                        .padding(.horizontal, 40)
                }
            case .loaded(let read):
                let summary = ActivitySummary(read.people, clock: clock)
                BrandSegments(
                    segments: ActivityScope.allCases.map {
                        BrandSegments<ActivityScope>.Segment(value: $0, label: ActivityCopy.scope($0), count: summary.count($0))
                    },
                    selection: $scope
                )
                let shown = ActivitySummary.filter(read.people, scope: scope, clock: clock)
                if shown.isEmpty {
                    quiet(ActivityCopy.empty)
                } else {
                    LazyVStack(spacing: 0) {
                        ForEach(Array(shown.enumerated()), id: \.element.id) { index, person in
                            if index > 0 {
                                Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 66)
                            }
                            ActivityRow(person: person, clock: clock) { opened = person }
                        }
                    }
                    .cardSurface()
                }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ADMIN")
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            Text(ActivityCopy.title.uppercased())
                .font(.bsDisplay(28))
                .tracking(0.56)
                .foregroundStyle(BS.ink)
            if case .loaded(let read) = load {
                let summary = ActivitySummary(read.people, clock: clock)
                Text(ActivityCopy.lede(summary))
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .monospacedDigit()
                    .contentTransition(.numericText())
                Text(ActivityCopy.of(summary.total))
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 8)
    }

    /// One read. A failure after a list was shown keeps that list and says so (the app's banner), never an
    /// empty list or «Sin actividad» for everyone (D5). True when a read landed.
    private func reload() async -> Bool {
        let answer = await model.activity()
        if case .loaded = answer {
            withAnimation(.snappy) {
                clock = ActivityClock()
                load = answer
            }
            return true
        }
        if case .loaded = load {
            model.banner = ActivityCopy.failed
            return false
        }
        load = answer
        return false
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
    }
}

// MARK: A row

struct ActivityRow: View {
    let person: ActivityPerson
    let clock: ActivityClock
    let open: () -> Void

    var body: some View {
        if person.hasDetail {
            Button(action: open) { line(chevron: true) }
                .buttonStyle(.plain)
                .accessibilityHint("Abre el detalle")
        } else {
            line(chevron: false)
        }
    }

    private func line(chevron: Bool) -> some View {
        HStack(spacing: 12) {
            FaceView(name: person.name, photo: person.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(person.name)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                Text(when)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                    .monospacedDigit()
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            ActivityStatusTag(status: clock.status(person))
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            } else {
                // Keeps the status words in one column whether or not the row opens.
                Color.clear.frame(width: 8, height: 1)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// «Hoy 9:14 · 42 accesos», or «Nunca ha entrado».
    private var when: String {
        guard let active = person.lastActive else { return ActivityCopy.neverIn }
        let day = clock.short(active)
        return person.loginCount > 0 ? "\(day) · \(ActivityCopy.accesses(person.loginCount))" : day
    }
}

/// The status as a dot and a WORD at every width (the web's), so colour is never the only signal.
struct ActivityStatusTag: View {
    let status: ActivityStatus

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(tint).frame(width: 8, height: 8)
            Text(ActivityCopy.status(status))
                .font(.bsBody(13, .semibold))
                .foregroundStyle(status == .never ? BS.inkDim : BS.inkMuted)
        }
        .fixedSize()
    }

    private var tint: Color {
        switch status {
        case .active: BS.positive
        case .recent: BS.accent
        case .inactive: BS.negative
        case .never: BS.inkDim.opacity(0.6)
        }
    }
}

// MARK: The detail sheet

struct ActivityDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let person: ActivityPerson
    let clock: ActivityClock
    @State private var showAll = false
    @State private var showAllMoves = false
    @State private var showAllNotices = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(spacing: 14) {
                        FaceView(name: person.name, photo: person.photoUrl, size: 56)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(person.name)
                                .font(.bsBody(20, .semibold))
                                .foregroundStyle(BS.ink)
                            if let full = person.fullName {
                                Text(full)
                                    .font(.bsBody(14))
                                    .foregroundStyle(BS.inkDim)
                            }
                            ActivityStatusTag(status: clock.status(person))
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.top, 8)

                    detailed

                    VStack(spacing: 0) {
                        field(ActivityCopy.lastSeen, person.lastSeen)
                        divider
                        field(ActivityCopy.lastLogin, person.lastLogin)
                        divider
                        field(ActivityCopy.lastAppUse, person.lastAppUse)
                    }
                    .cardSurface()

                    if person.loginCount > 0 {
                        SheetTitle(text: ActivityCopy.historyTitle, hairline: true, count: person.loginCount)
                        let events = showAll ? person.events : Array(person.events.prefix(ActivityCopy.preview))
                        VStack(spacing: 0) {
                            ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
                                if index > 0 { divider }
                                HStack {
                                    Text(clock.long(event.at))
                                        .font(.bsBody(15))
                                        .foregroundStyle(BS.ink)
                                        .monospacedDigit()
                                    Spacer(minLength: 8)
                                    Text(ActivityCopy.via(event.via))
                                        .font(.bsBody(14))
                                        .foregroundStyle(BS.inkDim)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 11)
                                .accessibilityElement(children: .combine)
                            }
                        }
                        .cardSurface()
                        if !showAll, person.events.count > ActivityCopy.preview {
                            Button(ActivityCopy.showAll(shown: person.events.count, total: person.loginCount)) {
                                withAnimation(.snappy) { showAll = true }
                            }
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.accent)
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(ActivityCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cerrar") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var divider: some View {
        Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 14)
    }

    // MARK: «Actividad detallada» (MA1 D5, D7): above the accesses; nothing for an older server's body.

    @ViewBuilder
    private var detailed: some View {
        let availability = ActivityCopy.availability(person, clock: clock)
        if person.hasDays || availability != nil {
            VStack(alignment: .leading, spacing: 0) {
                if person.hasDays {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(person.countingSince == nil
                            ? ActivityCopy.daysNotYet
                            : ActivityCopy.days(
                                active: person.activeDays30 ?? 0, web: person.webDays30 ?? 0, app: person.appDays30 ?? 0
                            ))
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.ink)
                        .monospacedDigit()
                        .fixedSize(horizontal: false, vertical: true)
                        if clock.countingIsRecent(person), let since = clock.day(person.countingSince) {
                            Text(ActivityCopy.countingSince(since))
                                .font(.bsBody(13))
                                .foregroundStyle(BS.inkDim)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 11)
                    .accessibilityElement(children: .combine)
                }
                if let availability {
                    if person.hasDays { divider }
                    Text(availability)
                        .font(.bsBody(15))
                        .foregroundStyle(person.availabilityChangedAt == nil ? BS.inkDim : BS.ink)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 11)
                }
            }
            .cardSurface()
        }

        notices

        let moves = person.history ?? []
        if !moves.isEmpty {
            SheetTitle(text: ActivityCopy.movesTitle, hairline: true, count: moves.count)
            if person.historyMissesNotices == true {
                Text(ActivityCopy.historyMissesNotices)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
            let shown = showAllMoves ? moves : Array(moves.prefix(ActivityCopy.movesPreview))
            VStack(spacing: 0) {
                ForEach(Array(shown.enumerated()), id: \.element.id) { index, move in
                    if index > 0 { divider }
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: move.symbol)
                            .font(.system(size: 13))
                            .foregroundStyle(BS.inkDim)
                            .frame(width: 18)
                        Text(move.text)
                            .font(.bsBody(15))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 8)
                        Text(clock.short(move.at))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                            .monospacedDigit()
                            .lineLimit(1)
                            .fixedSize()
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 11)
                    .accessibilityElement(children: .combine)
                }
            }
            .cardSurface()
            if !showAllMoves, moves.count > ActivityCopy.movesPreview {
                Button(ActivityCopy.movesShowAll) {
                    withAnimation(.snappy) { showAllMoves = true }
                }
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.accent)
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: «Avisos» (MA2 D6): between the days card and «Movimientos»; nothing outside Alabanza.

    @ViewBuilder
    private var notices: some View {
        switch person.noticesState {
        case .hidden:
            EmptyView()
        case .failed:
            SheetTitle(text: ActivityCopy.noticesTitle, hairline: true)
            quietCard("\(ActivityCopy.noticesFailed) \(ActivityCopy.historyMissesNotices)")
        case .noApp:
            SheetTitle(text: ActivityCopy.noticesTitle, hairline: true)
            quietCard(ActivityCopy.noticesNoApp)
        case .shown(let n):
            let items = n.items ?? []
            SheetTitle(text: ActivityCopy.noticesTitle, hairline: true)
            VStack(alignment: .leading, spacing: 3) {
                Text(ActivityCopy.noticeCount(read: n.read ?? 0, total: n.total ?? 0))
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                    .monospacedDigit()
                if let kinds = n.byKind, !kinds.isEmpty {
                    Text(ActivityCopy.noticeKinds(kinds))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .cardSurface()
            .accessibilityElement(children: .combine)
            if !items.isEmpty {
                let shown = showAllNotices ? items : Array(items.prefix(ActivityCopy.noticesPreview))
                VStack(spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { index, item in
                        if index > 0 { divider }
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text(item.title)
                                    .font(.bsBody(15))
                                    .foregroundStyle(BS.ink)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 8)
                                Text(ActivityCopy.noticeKind(item.kind))
                                    .font(.bsBody(13))
                                    .foregroundStyle(BS.inkDim)
                                    .lineLimit(1)
                                    .fixedSize()
                            }
                            Text("\(ActivityCopy.noticeArrived(item)) · \(ActivityCopy.noticeRead(item))")
                                .font(.bsBody(13))
                                .foregroundStyle(item.read ? BS.inkDim : BS.ink)
                                .monospacedDigit()
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 11)
                        .accessibilityElement(children: .combine)
                    }
                }
                .cardSurface()
                if !showAllNotices, items.count > ActivityCopy.noticesPreview {
                    Button(ActivityCopy.movesShowAll) {
                        withAnimation(.snappy) { showAllNotices = true }
                    }
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func quietCard(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkDim)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .cardSurface()
    }

    private func field(_ label: String, _ iso: String?) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label.uppercased())
                .font(.bsLabel(11))
                .tracking(11 * 0.16)
                .foregroundStyle(BS.inkDim)
            Text(clock.long(iso))
                .font(.bsBody(16))
                .foregroundStyle(iso == nil ? BS.inkDim : BS.ink)
                .monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }
}
