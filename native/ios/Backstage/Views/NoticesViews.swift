import SwiftUI

// «Avisos» (N-N1 D8): the bell on the top bar and the sheet it opens. One list, newest first, every ministry
// together with a tag per row; a tap reads the aviso and opens it as a tapped push does.

/// The bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9).
struct NoticesBellButton: View {
    let bell: NoticesBell

    var body: some View {
        Button(action: bell.open) {
            Image(systemName: "bell")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .overlay(alignment: .topTrailing) {
                    if let badge = NoticesCopy.badge(bell.unread) {
                        Text(badge)
                            .font(.system(size: 11, weight: .bold))
                            .monospacedDigit()
                            .foregroundStyle(BS.base)
                            .padding(.horizontal, 5)
                            .frame(minWidth: 18, minHeight: 18)
                            .background(Capsule().fill(BS.accent))
                            .offset(x: -1, y: 3)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(NoticesCopy.bell)
        .accessibilityValue(NoticesCopy.bellValue(bell.unread))
    }
}

/// The sheet: reads the list each time it opens and on pull to refresh; «Marcar todo como leído» in its toolbar.
struct NoticesSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let open: (MemberNotice) -> Void

    private var store: NoticesStore { model.notices }

    var body: some View {
        NavigationStack {
            ScrollView {
                NoticesScreen(
                    items: store.items,
                    loaded: store.loaded,
                    line: store.line,
                    markLine: store.markLine,
                    open: open,
                    retry: { Task { await store.load() } }
                )
            }
            .refreshable { await store.load() }
            .background(BS.base.ignoresSafeArea())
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
    var clock = NoticesClock()
    let open: (MemberNotice) -> Void
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let line {
                VStack(alignment: .leading, spacing: 6) {
                    ProfileLine(text: line, tone: BS.warning)
                    if !loaded {
                        Button(NoticesCopy.retry, action: retry)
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
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityElement(children: .ignore)
                    // The day too: a row is also reached without passing its day's title.
                    .accessibilityLabel(NoticeRow.spoken(notice, time: clock.label(notice.createdAt)))
                    .accessibilityHint("Abrir")
                    .accessibilityAddTraits(.isButton)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: "bell")
                .font(.system(size: 28))
                .foregroundStyle(BS.inkDim)
                .accessibilityHidden(true)
            Text(NoticesCopy.empty)
                .font(.bsBody(16))
                .foregroundStyle(BS.inkMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 48)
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
        HStack(alignment: .top, spacing: 12) {
            let kind = NoticeKind(notice.kind)
            Image(systemName: kind.symbol)
                .font(.system(size: 15))
                .foregroundStyle(kind.color)
                .frame(width: 36, height: 36)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(kind.color.opacity(0.14)))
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
                        Text(ministry.label.uppercased())
                            .font(.bsLabel(10))
                            .tracking(1)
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
                        .lineLimit(3)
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

extension NoticeKind {
    /// Never green (it is «tú») nor rose (the key): the house colours that already name these things. Amber is for a
    /// proposal, the one kind that may be waiting on the reader.
    var color: Color {
        switch self {
        case .assignment, .dates: BS.accent
        case .setlist: BS.info
        case .proposal: BS.warning
        case .reminder, .classes, .other: BS.inkMuted
        }
    }
}
