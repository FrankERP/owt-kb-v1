import SwiftUI

// «Últimas veces tocada» on a song's page. Frank, 2026-12-24: in the web's song sheet a tap on a play opens the whole
// set it was sung in, and the first version here was only text. So each play is now the service card the app draws
// everywhere else (`ServiceFoldedCard`): the calendar leaf and the rail in the day's colour, who led as faces, the set
// as covers. A chevron says it opens; a play with no set stored has none and is not a button.

/// The song's last plays as cards; one that kept its set opens it over the page.
struct SongHistorySection: View {
    @Environment(\.openSong) private var openSong
    let plays: [SongPlay]
    /// The song this page shows, marked inside the set it opens.
    let slug: String
    @State private var opened: SongPlay?
    /// A song picked in the open set: its page is pushed once the set is gone, never under it.
    @State private var picked: SongSeed?

    var body: some View {
        let _ = Fluidez.hit("SongHistorySection")
        VStack(alignment: .leading, spacing: 12) {
            SongSectionTitle(text: "Últimas veces tocada", symbol: "clock.arrow.circlepath")
            AdaptiveCardStack {
                ForEach(Array(plays.enumerated()), id: \.offset) { _, play in
                    if play.songs.isEmpty {
                        SongPlayCard(play: play)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(play.spoken)
                    } else {
                        Button { opened = play } label: { SongPlayCard(play: play) }
                            .buttonStyle(CardPressStyle())
                            .accessibilityElement(children: .ignore)
                            .accessibilityAddTraits(.isButton)
                            .accessibilityLabel(play.spoken)
                            .accessibilityHint("Abre el set completo")
                            .accessibilityAction { opened = play }
                    }
                }
            }
        }
        .sheet(item: $opened, onDismiss: {
            guard let seed = picked else { return }
            picked = nil
            openSong?(seed)
        }) { play in
            PlayedSetSheet(play: play, slug: slug, pick: pick)
        }
    }

    private var pick: ((SongSeed) -> Void)? {
        guard openSong != nil else { return nil }
        return { seed in
            picked = seed
            opened = nil
        }
    }
}

extension SongPlay {
    /// The card in one breath for VoiceOver.
    var spoken: String {
        [dayLine, leadersLine, key.map { "tono \(Transpose.spoken($0))" }, songs.isEmpty ? nil : countLine].compactMap { $0 }.joined(separator: ", ")
    }
}

/// One play, in `ServiceFoldedCard`'s own parts, with the key it was sung in where a service has its clock and chips.
struct SongPlayCard: View {
    let play: SongPlay

    var body: some View {
        let _ = Fluidez.hit("SongPlayCard")
        SongPlayHead(play: play, opens: !play.songs.isEmpty) {
            if !play.songs.isEmpty {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { covers; count }
                    VStack(alignment: .leading, spacing: 6) { covers; count }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .cardSurface(tone: ServiceTone(play.kind))
        .contentShape(Rectangle())
    }

    private var covers: some View {
        HStack(spacing: 4) {
            ForEach(Array(play.songs.prefix(5).enumerated()), id: \.offset) { _, song in
                CoverView(url: song.cover, size: 28)
            }
        }
    }

    private var count: some View {
        Text(play.countLine)
            .font(.bsBody(14))
            .foregroundStyle(BS.inkMuted)
            .fixedSize()
    }
}

/// The leaf and, beside it, the day in the display face, its date with the year, the key and who led; `more` goes under.
private struct SongPlayHead<More: View>: View {
    let play: SongPlay
    var opens = false
    @ViewBuilder var more: More

    var body: some View {
        let _ = Fluidez.hit("SongPlayHead")
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: play.date, tone: ServiceTone(play.kind))
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    Text(play.dayName.uppercased())
                        .font(.bsDisplay(22))
                        .tracking(0.44)
                        .foregroundStyle(BS.ink)
                        .bigTitle()
                        .padding(.top, 2)
                    Spacer(minLength: 8)
                    if opens {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(BS.inkMuted)
                            .frame(width: 34, height: 34)
                            .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
                            .offset(x: 4, y: -4)
                            .accessibilityHidden(true)
                    }
                }
                if let line = play.dateLine {
                    Text(line)
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let key = play.key {
                    // Named, as on the web's page: a bare pill said «G» without saying of what.
                    HStack(spacing: 6) {
                        Text("Tono")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                        KeyPill(key: key)
                    }
                    .padding(.top, 2)
                }
                SongPlayLeaders(play: play)
                    .padding(.top, 2)
                more
            }
        }
    }
}

/// «Dirigieron Gali y Hans» beside their faces; nothing when nobody knows who led.
private struct SongPlayLeaders: View {
    let play: SongPlay

    var body: some View {
        let _ = Fluidez.hit("SongPlayLeaders")
        if let line = play.leadersLine {
            HStack(spacing: 8) {
                FaceStack(people: play.faces, max: 3, size: 24)
                Text(line)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// «Set completo»: every song of that day in its order, each in the key it was played in, drawn by the service card's
/// own setlist. A tap opens that song in that key; the song the person came from is marked and opens nothing.
struct PlayedSetSheet: View {
    @Environment(\.dismiss) private var dismiss
    let play: SongPlay
    let slug: String
    /// Nil where no navigation can show a song: the rows then only read.
    let pick: ((SongSeed) -> Void)?

    var body: some View {
        let _ = Fluidez.hit("PlayedSetSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    SongPlayHead(play: play) { EmptyView() }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 16)
                        .padding(.leading, 20)
                        .padding(.trailing, 16)
                        .accessibilityElement(children: .combine)
                    Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
                    SetlistSection(songs: play.songs, live: false)
                        .padding(.vertical, 20)
                        .padding(.leading, 20)
                        .padding(.trailing, 16)
                }
                .cardSurface(tone: ServiceTone(play.kind))
                .padding(16)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("Set completo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .environment(\.openSong, pick)
        .environment(\.songZoom, nil)
        .environment(\.currentSongSlug, slug)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
