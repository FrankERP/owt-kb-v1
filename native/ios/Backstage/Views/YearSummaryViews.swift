import SwiftUI

// «Resumen del año» for admins (2026-12-15): the team's year, the iPhone twin of `/admin/resumen`. Every count
// and sentence comes from the server (`API/YearSummary.swift`); these views only draw them. Nothing here writes.
// Each member's own year stays hidden (Frank, 2026-12-15), so this screen has no «Ver a cada persona».

// MARK: The Admin entry

/// The Admin entry after «Actividad», for admins and the super-admin.
struct YearSummaryEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            AdminEntryRow(
                icon: "sparkles",
                tint: BS.accent,
                title: YearSummaryCopy.title,
                subtitle: YearSummaryCopy.entrySubtitle
            )
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: The screen

/// A new screen (and a fresh read) per visit; pull to refresh reads again.
struct YearSummaryScreen: View {
    @Environment(AppModel.self) private var model
    /// nil while the first read is in flight.
    @State private var load: YearSummaryLoad?
    @State private var refreshes = 0

    var body: some View {
        ScrollView {
            content
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(YearSummaryCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable {
            if await reload() { refreshes += 1 }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
        .task {
            if load == nil { _ = await reload() }
        }
    }

    @ViewBuilder
    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            switch load {
            case .none:
                header(nil)
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                header(nil)
                quiet(YearSummaryCopy.forbidden)
            case .notOpen:
                header(nil)
                quiet(YearSummaryCopy.notOpen)
            case .failed:
                header(nil)
                VStack(spacing: 12) {
                    quiet(YearSummaryCopy.failed)
                    Button(YearSummaryCopy.retry) { Task { _ = await reload() } }
                        .buttonStyle(BrandButtonStyle())
                        .padding(.horizontal, 40)
                }
            case .loaded(let year):
                header(year)
                YearStats(year: year)
                YearSongsCard(songs: year.songs, year: year.year)
                YearSeatsCard(seats: year.seats)
                YearMonthsCard(months: year.servicesByMonth)
                YearAppCard(app: year.app)
            }
        }
    }

    private func header(_ year: YearSummary?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(YearSummaryCopy.eyebrow.uppercased())
                .font(.bsLabel(11))
                .tracking(11 * 0.22)
                .foregroundStyle(BS.sheetTitle)
            Text((year.map { YearSummaryCopy.heading($0.year) } ?? YearSummaryCopy.title).uppercased())
                .font(.bsDisplay(28))
                .tracking(0.56)
                .foregroundStyle(BS.ink)
        }
        .padding(.top, 8)
    }

    /// One read. A failure after a summary was shown keeps it and says so (the app's banner). True when a read
    /// landed.
    private func reload() async -> Bool {
        let answer = await model.yearSummary()
        if case .loaded = answer {
            withAnimation(.snappy) { load = answer }
            return true
        }
        // Only a failed read keeps the summary on screen; a refusal (no longer admin, closed) replaces it.
        if case .loaded = load, answer == .failed {
            model.banner = YearSummaryCopy.failed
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

// MARK: The parts

/// A card's small title, as on every Admin sheet.
private struct YearCardTitle: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(.bsLabel(11))
            .tracking(11 * 0.22)
            .foregroundStyle(BS.sheetTitle)
    }
}

private struct YearStats: View {
    let year: YearSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 8) {
                stat(year.services, YearSummaryCopy.services(year.services))
                stat(year.distinctSongs, YearSummaryCopy.songs(year.distinctSongs))
                stat(year.peopleServed, YearSummaryCopy.people(year.peopleServed))
            }
            if let breakdown = year.breakdown {
                Text(breakdown + ".")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let note = year.countingNote {
                Text(note)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func stat(_ n: Int, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(n)")
                .font(.bsDisplay(34))
                .foregroundStyle(BS.ink)
                .monospacedDigit()
                .contentTransition(.numericText())
            Text(label)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct YearSongsCard: View {
    let songs: [YearSong]
    let year: Int
    @State private var all = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            YearCardTitle(text: YearSummaryCopy.songsTitle)
            if songs.isEmpty {
                Text(YearSummaryCopy.noSongs(year))
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
            } else {
                ForEach(Array((all ? songs : Array(songs.prefix(5))).enumerated()), id: \.element.id) { index, song in
                    HStack(spacing: 12) {
                        CoverView(url: song.coverUrl, size: 44, number: index + 1)
                        Text(song.title)
                            .font(.bsBody(16, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(2)
                        Spacer(minLength: 8)
                        Text(YearSummaryCopy.times(song.count))
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkDim)
                            .monospacedDigit()
                    }
                    .accessibilityElement(children: .combine)
                }
                if songs.count > 5 {
                    Button(all ? YearSummaryCopy.showLess : YearSummaryCopy.showAll(songs.count)) {
                        withAnimation(.snappy) { all.toggle() }
                    }
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}

private struct YearSeatsCard: View {
    let seats: [YearSeatGroup]
    @State private var opened: String?

    var body: some View {
        let most = max(seats.map(\.people.count).max() ?? 0, 1)
        VStack(alignment: .leading, spacing: 12) {
            YearCardTitle(text: YearSummaryCopy.seatsTitle)
            ForEach(seats) { group in
                VStack(alignment: .leading, spacing: 8) {
                    Button {
                        withAnimation(.snappy) { opened = opened == group.seat ? nil : group.seat }
                    } label: {
                        seatLine(group, most: most)
                    }
                    .buttonStyle(.plain)
                    .disabled(group.people.isEmpty)
                    .accessibilityHint(group.people.isEmpty ? "" : "Muestra a cada quien")
                    if opened == group.seat {
                        VStack(spacing: 8) {
                            ForEach(group.people) { person in
                                HStack(spacing: 10) {
                                    FaceView(name: person.name, photo: person.photoUrl, size: 32)
                                    Text(person.name)
                                        .font(.bsBody(15))
                                        .foregroundStyle(BS.ink)
                                        .lineLimit(1)
                                    Spacer(minLength: 8)
                                    Text(YearSummaryCopy.serviceCount(person.count))
                                        .font(.bsBody(14))
                                        .foregroundStyle(BS.inkDim)
                                        .monospacedDigit()
                                }
                                .accessibilityElement(children: .combine)
                            }
                        }
                        .padding(.leading, 4)
                        .transition(.opacity)
                    }
                }
            }
            Text(YearSummaryCopy.seatsNote)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func seatLine(_ group: YearSeatGroup, most: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(group.label)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                Spacer(minLength: 8)
                Text(group.people.isEmpty ? YearSummaryCopy.nobody : "\(group.people.count)")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                    .monospacedDigit()
                if !group.people.isEmpty {
                    Image(systemName: opened == group.seat ? "chevron.up" : "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(BS.ink.opacity(0.08))
                    Capsule()
                        .fill(BS.accent.opacity(0.7))
                        .frame(width: geo.size.width * CGFloat(group.people.count) / CGFloat(most))
                }
            }
            .frame(height: 6)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct YearMonthsCard: View {
    let months: [Int]

    var body: some View {
        let most = max(months.max() ?? 0, 1)
        VStack(alignment: .leading, spacing: 12) {
            YearCardTitle(text: YearSummaryCopy.monthsTitle)
            HStack(alignment: .bottom, spacing: 6) {
                ForEach(Array(months.enumerated()), id: \.offset) { index, n in
                    VStack(spacing: 4) {
                        Spacer(minLength: 0)
                        if n > 0 {
                            Text("\(n)")
                                .font(.bsLabel(10))
                                .foregroundStyle(BS.inkMuted)
                                .monospacedDigit()
                        }
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(BS.accent.opacity(0.7))
                            .frame(height: n > 0 ? max(4, 96 * CGFloat(n) / CGFloat(most)) : 0)
                        Text(index < YearSummaryCopy.monthInitials.count ? YearSummaryCopy.monthInitials[index] : "")
                            .font(.bsLabel(10))
                            .foregroundStyle(BS.inkMuted)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 130)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(months.enumerated().map { "\(YearSummaryCopy.monthNames[safe: $0.offset] ?? ""): \($0.element)" }.joined(separator: ", "))
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}

private struct YearAppCard: View {
    let app: YearAppUse?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            YearCardTitle(text: YearSummaryCopy.appTitle)
            if let app {
                line(YearSummaryCopy.entered(app))
                if let avisos = YearSummaryCopy.avisosRead(app.avisos) { line(avisos) }
                if let wait = YearSummaryCopy.medianWait(app.medianReadWords) { line(wait) }
            } else {
                Text(YearSummaryCopy.appFailed)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(YearSummaryCopy.appSince)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(16))
            .foregroundStyle(BS.ink)
            .monospacedDigit()
            .fixedSize(horizontal: false, vertical: true)
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
