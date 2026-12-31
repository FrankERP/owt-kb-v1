import SwiftUI

// «Avisos» (N-N1 D8): the bell on the top bar and the sheet it opens. One list, newest first, every ministry
// together with a tag per row; a tap reads the aviso and opens it as a tapped push does.

/// The bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9).
struct NoticesBellButton: View {
    let bell: NoticesBell

    var body: some View {
        let _ = Fluidez.hit("NoticesBellButton")
        Button(action: bell.open) {
            Image(systemName: "bell")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 40, height: 40)
                .floatingGlass(in: Circle())
                .frame(width: 44, height: 44)
                .overlay(alignment: .topTrailing) { count }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(NoticesCopy.bell)
        .accessibilityValue(NoticesCopy.bellValue(bell.unread))
    }

    /// It pops when something comes, and only then: a tab that opens with it already there shows it still. No haptic: it
    /// comes by itself.
    private var count: some View {
        let badge = NoticesCopy.badge(bell.unread)
        return ZStack {
            if let badge {
                Text(badge)
                    .font(.system(size: 11, weight: .bold))
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .foregroundStyle(BS.onBrand)
                    .padding(.horizontal, 5)
                    .frame(minWidth: 18, minHeight: 18)
                    .brandFill(Capsule())
                    .transition(Motion.counted)
            }
        }
        .offset(x: -1, y: 3)
        .animation(Motion.pop, value: badge)
    }
}

/// The sheet: reads the list each time it opens and on pull to refresh; «Marcar todo como leído» in its toolbar. On an
/// iPad and the Mac a tap shows the aviso whole beside the list, and what it is about opens from there.
struct NoticesSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The window's width, not the sheet's own: a sheet on an iPad reads as compact.
    let wide: Bool
    let open: (MemberNotice) -> Void
    @State private var chosen: String?

    private var store: NoticesStore { model.notices }
    private var shown: MemberNotice? { store.items.first { $0.id == chosen } }

    /// The window got narrow with an aviso shown beside the list: it stays, as a page over it.
    private var carried: Binding<String?> {
        Binding(get: { wide ? nil : shown?.id }, set: { if $0 == nil, !wide { chosen = nil } })
    }

    var body: some View {
        let _ = Fluidez.hit("NoticesSheet")
        NavigationStack {
            Group {
                if wide {
                    HStack(spacing: 0) {
                        list.frame(maxWidth: 340)
                        Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                        Group {
                            if let shown {
                                detail(shown)
                            } else {
                                QuietState("Elige un aviso para leerlo aquí.", .icon("bell"))
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                } else {
                    list
                }
            }
            .background(BS.base.ignoresSafeArea())
            .navigationDestination(item: carried) { _ in
                if let shown {
                    detail(shown).background(BS.base.ignoresSafeArea())
                }
            }
            .navigationTitle(NoticesCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(BS.base, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
                ToolbarItem(placement: .bottomBar) {
                    Button(NoticesCopy.markAll) {
                        Task { await store.markAllRead() }
                    }
                    .font(.bsBody(16, .semibold))
                    .frame(minHeight: 44)
                    .disabled(!store.hasUnreadShown || store.markingAll)
                }
            }
        }
        .task { await store.load() }
        .modifier(WideSheet(on: wide))
    }

    private var list: some View {
        ScrollView {
            NoticesScreen(
                items: store.items,
                loaded: store.loaded,
                line: store.line,
                markLine: store.markLine,
                chosen: wide ? chosen : nil,
                open: { if wide { choose($0) } else { open($0) } },
                retry: { Task { await store.load() } }
            )
        }
        .refreshable { await store.load() }
    }

    private func detail(_ notice: MemberNotice) -> some View {
        ScrollView {
            NoticeDetail(notice: notice, service: service(notice), today: model.lastToday) { open(notice) }
        }
        .id(notice.id)
    }

    /// Reading it here is reading it, as opening it is on a phone.
    private func choose(_ notice: MemberNotice) {
        chosen = notice.id
        Task { await store.markRead(notice.id) }
    }

    /// The service it opens, when it is one this person's own list holds.
    private func service(_ notice: MemberNotice) -> AppService? {
        guard case .service(let id) = PushRoute.from(notice.path) else { return nil }
        return model.services.list.first { $0.id == id }
    }
}

/// Room for two sides: a page's size instead of a form's (iPadOS 18; before, a sheet already takes a page).
private struct WideSheet: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("WideSheet")
        if #available(iOS 18.0, *), on {
            content.presentationSizing(.page)
        } else {
            content
        }
    }
}

/// One aviso, whole, beside the list: its words and what it is about.
struct NoticeDetail: View {
    let notice: MemberNotice
    let service: AppService?
    let today: String
    var clock = NoticesClock()
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("NoticeDetail")
        let tint = NoticeTone.of(title: notice.title, body: notice.body).color
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                Image(systemName: NoticeKind(notice.kind).symbol)
                    .font(.system(size: 18))
                    .foregroundStyle(tint)
                    .frame(width: 44, height: 44)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tint.opacity(0.14)))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    if let ministry = notice.ministry {
                        Text(ministry.label)
                            .font(.bsLabel(12))
                            .foregroundStyle(BS.accent)
                    }
                    Text(clock.label(notice.createdAt))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            .accessibilityElement(children: .combine)
            VStack(alignment: .leading, spacing: 8) {
                Text(notice.title)
                    .font(.bsDisplay(28))
                    .foregroundStyle(BS.ink)
                    .accessibilityAddTraits(.isHeader)
                if !notice.body.isEmpty {
                    Text(notice.body)
                        .font(.bsBody(17))
                        .foregroundStyle(BS.inkMuted)
                        .textSelection(.enabled)
                }
            }
            .frame(maxWidth: AdaptiveLayout.reading, alignment: .leading)
            if let service {
                // Whole, as a day of the Calendario shows it: it was chosen, so it counts as opened.
                ServiceFullCard(service: service, today: today, proposes: false)
                    .recordsServiceOpen(service.id)
            }
            Button(NoticesCopy.open(notice.path), action: open)
                .buttonStyle(BrandButtonStyle(hugs: true))
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The sheet's content, apart from the model so a test can draw it.
struct NoticesScreen: View {
    let items: [MemberNotice]
    /// A list has been read: an empty one is «No tienes avisos».
    let loaded: Bool
    /// «No se pudieron cargar los avisos», over the last list.
    let line: String?
    var markLine: String?
    /// The aviso shown beside the list.
    var chosen: String?
    var clock = NoticesClock()
    let open: (MemberNotice) -> Void
    let retry: () -> Void

    var body: some View {
        let _ = Fluidez.hit("NoticesScreen")
        VStack(alignment: .leading, spacing: 12) {
            if let line {
                VStack(alignment: .leading, spacing: 6) {
                    ProfileLine(text: line, tone: BS.warning)
                    if !loaded {
                        Button(NoticesCopy.retry, action: retry)
                            .buttonStyle(WordButtonStyle())
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.accent)
                            .frame(minHeight: 44)
                    }
                }
            }
            if let markLine {
                ProfileLine(text: markLine, tone: BS.warning)
            }
            if loaded, items.isEmpty {
                empty
            } else if !loaded, line == nil {
                skeleton
            }
            let days = clock.days(items)
            ForEach(days) { day in
                SheetTitle(text: day.title, hairline: true)
                    .padding(.top, day.id == days.first?.id ? 0 : 14)
                ForEach(day.items) { notice in
                    Button { open(notice) } label: {
                        NoticeRow(notice: notice, time: clock.timeInDay(notice.createdAt))
                            .shownBeside(notice.id == chosen)
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityElement(children: .ignore)
                    // The day too: a row is also reached without passing its day's title.
                    .accessibilityLabel(NoticeRow.spoken(notice, time: clock.label(notice.createdAt)))
                    .accessibilityHint("Abrir")
                    .accessibilityAddTraits(notice.id == chosen ? [.isButton, .isSelected] : .isButton)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var empty: some View {
        QuietState(NoticesCopy.empty, .icon("bell"))
    }

    private var skeleton: some View {
        VStack(spacing: 12) {
            ForEach(0..<3, id: \.self) { index in
                VStack(alignment: .leading, spacing: 8) {
                    SkeletonBlock(width: 70, height: 10)
                    SkeletonBlock(width: index.isMultiple(of: 2) ? 220 : 170, height: 15)
                    SkeletonBlock(width: 250, height: 12)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardSurface()
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando avisos")
    }
}

/// One aviso: its kind's icon with a dot while unread, the ministry's tag, its time, title and body.
struct NoticeRow: View {
    let notice: MemberNotice
    let time: String

    var body: some View {
        let _ = Fluidez.hit("NoticeRow")
        HStack(alignment: .top, spacing: 12) {
            let tint = NoticeTone.of(title: notice.title, body: notice.body).color
            Image(systemName: NoticeKind(notice.kind).symbol)
                .font(.system(size: 15))
                .foregroundStyle(tint)
                .frame(width: 36, height: 36)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(tint.opacity(0.14)))
                .overlay(alignment: .topTrailing) {
                    if notice.unread {
                        Circle()
                            .fill(BS.accent)
                            .frame(width: 10, height: 10)
                            .overlay(Circle().strokeBorder(BS.card, lineWidth: 1.5))
                            .offset(x: 4, y: -4)
                    }
                }
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    if let ministry = notice.ministry {
                        Text(ministry.label)
                            .font(.bsLabel(12))
                            .foregroundStyle(BS.accent)
                    }
                    Spacer(minLength: 4)
                    Text(time)
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
                Text(notice.title)
                    .font(.bsBody(16, notice.unread ? .semibold : .regular))
                    .foregroundStyle(BS.ink)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                if !notice.body.isEmpty {
                    Text(notice.body)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .multilineTextAlignment(.leading)
                        .lineLimit(9)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .cardSurface()
        .contentShape(Rectangle())
    }

    /// What VoiceOver reads: «Sin leer. Alabanza. Title. Body. Hace 2 h».
    static func spoken(_ notice: MemberNotice, time: String) -> String {
        let parts: [String?] = [
            notice.unread ? NoticesCopy.unreadPrefix : nil,
            notice.ministry?.label,
            notice.title,
            notice.body.isEmpty ? nil : notice.body,
            time.isEmpty ? nil : time,
        ]
        return parts.compactMap { $0 }.joined(separator: ". ")
    }
}

extension NoticeTone {
    var color: Color {
        switch self {
        case .plain: BS.accent
        case .good: BS.positive
        case .attention: BS.warning
        }
    }
}
