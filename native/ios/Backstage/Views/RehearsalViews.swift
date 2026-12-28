import SafariServices
import SwiftUI

// «Ensayar el setlist», the web's `PracticePlaylistButton` and Android's RehearsalViews.kt: the set's mixes one after another,
// or its videos as a YouTube list. A sheet and not the web's little menu, because it also says, before anything sounds,
// which songs have no mix and which sound in another key.

/// The way in, over a service's songs. It owns the sheet, so every card that shows a set carries it whole.
struct RehearseButton: View {
    let service: AppService
    @State private var showing = false

    var body: some View {
        Button { showing = true } label: {
            Label(RehearsalCopy.title, systemImage: "headphones")
        }
        .buttonStyle(BrandButtonStyle())
        .rehearsal(of: service, showing: $showing)
    }
}

/// What «Ensayar el setlist» opens, apart from the button that asks for it: the button may be the card's own or the one
/// that rides on the tab bar (2.0, `RehearseAccessory`), and a sheet is raised from the page, never from inside the bar.
private struct RehearsalFlow: ViewModifier {
    /// Optional: a drawing test hosts the card with neither.
    @Environment(AppModel.self) private var model: AppModel?
    @Environment(MixPlayer.self) private var player: MixPlayer?
    @Environment(\.openURL) private var openURL
    let service: AppService?
    @Binding var showing: Bool
    @State private var video: VideoList?
    /// Chosen in the sheet, opened once it is gone: one page cannot rise while another still falls.
    @State private var chosen: VideoList?

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $showing, onDismiss: openChosen) {
                if let service {
                    RehearsalSheet(service: service, read: { await model?.rehearsal(for: service) }) { run in
                        player?.play(run.tracks.map(\.mix))
                        showing = false
                    } openList: { list in
                        chosen = URL(string: list.url).flatMap { $0.scheme == "https" ? VideoList(url: $0) : nil }
                        showing = false
                    }
                }
            }
            .fullScreenCover(item: $video) { list in
                SafariPage(url: list.url).ignoresSafeArea()
            }
    }

    /// The list opens in Safari's own page inside the app and not in the YouTube app: YouTube turns this kind of address
    /// into a list on its web page, and nothing says the app reads it. From that page the person can still go on in the app.
    private func openChosen() {
        guard let list = chosen else { return }
        chosen = nil
        // Two sounds at once is nobody's rehearsal.
        player?.pause()
        #if targetEnvironment(macCatalyst)
        openURL(list.url)
        #else
        video = list
        #endif
    }
}

extension View {
    /// «Ensayar el setlist» of this service, raised while `showing`.
    func rehearsal(of service: AppService?, showing: Binding<Bool>) -> some View {
        modifier(RehearsalFlow(service: service, showing: showing))
    }
}

/// The service whose page is open, for the bar that rides on the tabs: «Ensayar el setlist» there is that service's, and
/// Inicio's own (the person's next) with no page open.
@MainActor
@Observable
final class RehearsalFocus {
    var page: AppService?
    /// Song pages on screen: a song has its own console at the foot, and the bar leaves it the room.
    var songs = 0

    init() {}
}

extension EnvironmentValues {
    /// The id of the service whose «Ensayar el setlist» rides on the tab bar right now: that service's card draws no
    /// second button. Nil where the bar carries none (before iOS 26.1, an iPad, while a mix plays).
    @Entry var rehearsalInBar: String? = nil
}

private struct VideoList: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct SafariPage: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

struct RehearsalSheet: View {
    @Environment(\.dismiss) private var dismiss
    let service: AppService
    /// Nil when the session ended: the sign-in is already on its way.
    let read: () async -> RehearsalLoad?
    let play: (RehearsalRun) -> Void
    let openList: (RehearsalList) -> Void
    @State private var load = RehearsalLoad.loading
    @State private var attempt = 0
    @State private var height: CGFloat = 420

    var body: some View {
        ScrollView {
            RehearsalContent(service: service, load: load, play: play, openList: openList) { attempt += 1 }
                .padding(.horizontal, 20)
                .padding(.top, 28)
                .padding(.bottom, 20)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .task(id: attempt) {
            load = .loading
            let answer = await read()
            guard !Task.isCancelled else { return }
            if let answer { load = answer } else { dismiss() }
        }
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .presentationBackground(BS.card)
    }
}

/// What the sheet holds, apart from it so a test can draw it.
struct RehearsalContent: View {
    let service: AppService
    let load: RehearsalLoad
    let play: (RehearsalRun) -> Void
    let openList: (RehearsalList) -> Void
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 2) {
                Text(RehearsalCopy.title)
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(ServiceDay.longLabel(service.date).capitalizedFirst)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
            }
            switch load {
            case .loading:
                VStack(spacing: 10) {
                    ForEach(0..<4, id: \.self) { _ in SkeletonBlock(height: 58, radius: 16) }
                }
            case .failed(let message):
                QuietState(message, .failed, run: retry)
            case .loaded(let set):
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: RehearsalCopy.play)
                    if set.full.tracks.isEmpty {
                        note(RehearsalCopy.noMixes)
                    } else {
                        RehearsalChoice(symbol: "headphones", title: RehearsalCopy.full, line: RehearsalCopy.count(set.full.tracks.count, of: set.songs)) {
                            play(set.full)
                        }
                        if let mine = set.mine {
                            RehearsalChoice(symbol: "slider.vertical.3", title: mine.label ?? "", line: RehearsalCopy.mine) { play(mine) }
                        }
                        if let skipped = RehearsalCopy.skipped(set.full.skipped) { note(skipped) }
                        if let other = RehearsalCopy.otherKeys(set.full) { note(other) }
                    }
                }
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: RehearsalCopy.youtube)
                    if set.letras == nil, set.musica == nil { note(RehearsalCopy.noVideos) }
                    if let list = set.letras {
                        RehearsalChoice(symbol: "music.mic", title: RehearsalCopy.letras, line: RehearsalCopy.count(list.count, of: set.songs), leaves: true) {
                            openList(list)
                        }
                    }
                    if let list = set.musica {
                        RehearsalChoice(symbol: "play.rectangle", title: RehearsalCopy.musica, line: RehearsalCopy.count(list.count, of: set.songs), leaves: true) {
                            openList(list)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func note(_ words: String) -> some View {
        Text(words)
            .font(.bsBody(14))
            .foregroundStyle(BS.inkMuted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct RehearsalChoice: View {
    let symbol: String
    let title: String
    let line: String
    /// It opens outside the app's own player.
    var leaves = false
    let act: () -> Void

    var body: some View {
        Button(action: act) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(line)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                }
                Spacer(minLength: 4)
                Image(systemName: leaves ? "arrow.up.right" : "play.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(leaves ? BS.inkMuted : BS.accent)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
    }
}

/// The run in the full player: what sounds, what comes after it, and the way to any of them.
struct RunList: View {
    let run: MixPlayer.Run
    let player: MixPlayer
    @State private var taps = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            SheetTitle(text: "Setlist", hairline: true, count: run.tracks.count)
                .padding(.bottom, 4)
            ForEach(Array(run.tracks.enumerated()), id: \.offset) { index, track in
                Button {
                    taps += 1
                    if index == run.index { player.toggle(track) } else { player.jump(to: index) }
                } label: {
                    row(index, track)
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(index == run.index ? .isSelected : [])
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .haptic(.toggle, trigger: taps)
    }

    private func row(_ index: Int, _ track: MixPlayer.Track) -> some View {
        let current = index == run.index
        let missed = run.missed.contains(index)
        return HStack(spacing: 12) {
            Text("\(index + 1)")
                .font(.bsLabel(13))
                .monospacedDigit()
                .foregroundStyle(current ? BS.accent : BS.inkDim)
                .frame(minWidth: 20)
            VStack(alignment: .leading, spacing: 1) {
                Text(track.title)
                    .font(.bsBody(16, current ? .semibold : .regular))
                    // What was already heard steps back.
                    .foregroundStyle(current ? BS.accent : index < run.index ? BS.inkMuted : BS.ink)
                    .lineLimit(1)
                Text(missed ? RehearsalCopy.missed : track.label)
                    .font(.bsBody(13))
                    .foregroundStyle(missed ? BS.warning : BS.inkDim)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if let tone = track.tone {
                Text(Transpose.shown(tone))
                    .font(.bsLabel(14))
                    .foregroundStyle(BS.key)
                    .accessibilityLabel("Tono \(Transpose.spoken(tone))")
            }
        }
        .frame(minHeight: 48)
        .contentShape(Rectangle())
    }
}
