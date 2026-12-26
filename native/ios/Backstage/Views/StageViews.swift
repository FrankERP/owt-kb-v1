import SwiftUI
import UIKit

// «Atril» and «Sigue» (ADR-0102). Atril is a set on a music stand: one song at a time over the whole screen, in large
// letters; a tap or a pedal turns the page, and after the last page comes the next song.
//
// - A page starts on a whole line (`StagePages`), measured from the lines as they were laid out.
// - The whole set is read when Atril opens, the phone's copies first: a church's Wi-Fi fails during the service, not
//   before it.
// - Every pedal is a keyboard, so the keys are caught by a view of Atril's own (`KeyCatcher`), not by a focused button.
// - The key moved here is the one the song's page remembers, and the other way round (`SongKeyMemory`).

// MARK: The ways in

/// «Atril»: this song, and the rest of its set behind it, on the whole screen.
struct StageButton: View {
    let place: SetPlace
    /// Beside a setlist's title: words alone, no pill.
    var quiet = false
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.left.and.arrow.down.right")
                    .font(.system(size: 11, weight: .semibold))
                    .accessibilityHidden(true)
                Text("Atril")
                    .font(.bsBody(15, .semibold))
            }
            .foregroundStyle(quiet ? BS.accent : BS.ink)
            .padding(.horizontal, quiet ? 0 : 14)
            .frame(minWidth: 44, minHeight: 44)
            .overlay { if !quiet { Capsule().strokeBorder(BS.ink.opacity(0.16), lineWidth: 1) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Letra y acordes en grande, a pantalla completa")
        .fullScreenCover(isPresented: $open) { StageView(place: place) }
    }
}

/// «Sigue: Casa de luz · G», at the end of a song opened from a set.
struct NextInSet: View {
    let song: SongSeed
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Text("Sigue:")
                    .font(.bsBody(17))
                    .foregroundStyle(BS.inkMuted)
                Text(song.shortTitle)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                if let key = song.playKey {
                    KeyPill(key: key)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.accent)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .frame(minHeight: 60)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.30), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(["Sigue: \(song.shortTitle)", song.playKey.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAction(.default, open)
    }
}

// MARK: Reading the set

struct StageView: View {
    @Environment(AppModel.self) private var model
    let place: SetPlace
    /// Each song once, by its address: a set may sing one twice.
    @State private var loads: [String: AppModel.SongLoad] = [:]

    var body: some View {
        StageScreen(place: place, loads: loads, keys: model.songKeys) { slug in
            loads[slug] = nil
            Task { await read(slug) }
        }
        .onAppear { ScreenAwake.hold() }
        .onDisappear { ScreenAwake.release() }
        .task { readAll() }
    }

    /// The copies the phone has at once, then what the server says now of each, the song on screen first.
    private func readAll() {
        var slugs: [String] = []
        for song in place.run.songs[place.index...] + place.run.songs[..<place.index] where !slugs.contains(song.slug) {
            slugs.append(song.slug)
        }
        for slug in slugs where loads[slug] == nil {
            if let kept = model.keptSong(slug: slug) { loads[slug] = .loaded(kept) }
        }
        for slug in slugs { Task { await read(slug) } }
    }

    private func read(_ slug: String) async {
        let answer = await model.loadSong(slug: slug)
        if case .loaded = loads[slug] {
            // What is being read never turns into a message, and the same words are not laid out twice.
            guard case .loaded = answer, answer != loads[slug] else { return }
        }
        loads[slug] = answer
    }
}

// MARK: The stand

/// Atril itself, apart from the model so a test can draw it.
struct StageScreen: View {
    @Environment(\.dismiss) private var dismiss
    private let run: SetRun
    private let loads: [String: AppModel.SongLoad]
    private let keys: SongKeyMemory
    private let retry: (String) -> Void
    @State private var index: Int
    /// The song was reached backwards: it opens on its last page.
    @State private var fromItsEnd = false

    init(place: SetPlace, loads: [String: AppModel.SongLoad], keys: SongKeyMemory, retry: @escaping (String) -> Void) {
        run = place.run
        self.loads = loads
        self.keys = keys
        self.retry = retry
        _index = State(initialValue: place.index)
    }

    var body: some View {
        let song = run.songs[index]
        let load = loads[song.slug]
        VStack(spacing: 0) {
            head(song, load)
            edge
            StagePage(
                startsAtEnd: fromItsEnd,
                leave: { by in go(to: index + by, itsEnd: by < 0) },
                close: { dismiss() }
            ) {
                StageSong(song: song, load: load, keys: keys) { retry(song.slug) }
            }
            // Each song is a page of its own: its lines, its scroll and where it stands start over.
            .id(index)
            if run.songs.count > 1 {
                edge
                foot
            }
        }
        .background(BS.base.ignoresSafeArea())
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
    }

    private var edge: some View { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }

    private func go(to place: Int, itsEnd: Bool = false) {
        guard run.songs.indices.contains(place) else { return }
        fromItsEnd = itsEnd
        index = place
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    private func head(_ song: SongSeed, _ load: AppModel.SongLoad?) -> some View {
        HStack(spacing: 8) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(BS.ink)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(BS.ink.opacity(0.07)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cerrar Atril")
            VStack(alignment: .leading, spacing: 1) {
                Text(song.shortTitle)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: 6) {
                    if run.songs.count > 1 {
                        Text("\(index + 1) de \(run.songs.count)")
                            .foregroundStyle(BS.inkMuted)
                            .accessibilityLabel("Canción \(index + 1) de \(run.songs.count)")
                    }
                    if let key = StageSong.soundingKey(song, load, keys) {
                        Text(Transpose.shown(key))
                            .foregroundStyle(BS.key)
                            .accessibilityLabel("Tono \(Transpose.spoken(key))")
                    }
                }
                .font(.bsBody(13, .semibold))
            }
            Spacer(minLength: 4)
            SongTextSizeControl(stage: true)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private var foot: some View {
        let before = index > 0 ? run.songs[index - 1] : nil
        let after = index + 1 < run.songs.count ? run.songs[index + 1] : nil
        return HStack(spacing: 8) {
            Button { go(to: index - 1) } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(BS.ink)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(before == nil)
            .opacity(before == nil ? 0.3 : 1)
            .accessibilityLabel(before.map { "Canción anterior: \($0.shortTitle)" } ?? "Canción anterior")
            Spacer(minLength: 0)
            if let after {
                Button { go(to: index + 1) } label: {
                    HStack(spacing: 6) {
                        Text("Sigue:")
                            .font(.bsBody(15))
                            .foregroundStyle(BS.inkMuted)
                        Text(after.shortTitle)
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                        if let key = after.playKey {
                            Text(Transpose.shown(key))
                                .font(.bsBody(15, .semibold))
                                .foregroundStyle(BS.key)
                        }
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(BS.ink)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(["Sigue: \(after.shortTitle)", after.playKey.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", "))
            } else {
                Text("Última canción")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
    }
}

/// What stands on it: the song's chart in the key it opens in, its lyric, or why there is neither.
private struct StageSong: View {
    let song: SongSeed
    let load: AppModel.SongLoad?
    let keys: SongKeyMemory
    let retry: () -> Void
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true
    @AppStorage(StageTextSize.storageKey) private var textScale = StageTextSize.standard
    @ScaledMetric(relativeTo: .body) private var plainSize: CGFloat = 14
    @State private var rising = true

    /// The chart and key shown: what was picked on this song in this set's key, else what it opens on.
    private static func choice(_ detail: SongDetail, _ song: SongSeed, _ keys: SongKeyMemory) -> ChartChoice {
        if let picked = keys.choice(slug: song.slug, playKey: song.playKey),
           ChartOpening.fits(picked, charts: detail.charts, songKey: detail.song.key) { return picked }
        return ChartOpening.choice(charts: detail.charts, songKey: detail.song.key, playKey: song.playKey)
    }

    /// The key a player reads in: the chart's, once it is here.
    static func soundingKey(_ song: SongSeed, _ load: AppModel.SongLoad?, _ keys: SongKeyMemory) -> String? {
        if case .loaded(let detail) = load, !detail.charts.isEmpty {
            let shown = choice(detail, song, keys)
            if let written = shown.written { return Transpose.key(written, by: shown.semitones) }
        }
        return song.playKey ?? song.key
    }

    private var scale: Double { SongTextSize.scale(textScale, on: StageTextSize.steps) }

    var body: some View {
        switch load {
        case nil:
            quiet("Cargando la canción…")
        case .missing:
            trouble("Esta canción ya no está en la Biblioteca.")
        case .failed(let message):
            trouble(message.isEmpty ? "No se pudo cargar la canción." : message)
        case .loaded(let detail):
            if !detail.charts.isEmpty {
                chart(detail)
            } else if let lyrics = detail.lyrics {
                LyricLines(lines: LyricsView.lines(lyrics), scale: scale)
            } else {
                quiet("Esta canción todavía no tiene letra ni acordes.")
            }
        }
    }

    private func chart(_ detail: SongDetail) -> some View {
        let shown = Self.choice(detail, song, keys)
        let chart = detail.charts[shown.chart]
        return VStack(alignment: .leading, spacing: 14) {
            if chart.chordPro {
                if showChords, let written = shown.written, Transpose.rootIndex(written) != nil {
                    KeyStepper(
                        written: written,
                        semitones: shown.semitones,
                        songKey: song.playKey == nil ? nil : detail.song.key,
                        step: { move(shown, to: shown.semitones + $0) },
                        reset: { move(shown, to: 0) }
                    )
                    // A tap between its buttons is a missed button, not a page turned.
                    .contentShape(Rectangle())
                    .onTapGesture {}
                }
                ChartLines(
                    lines: ChordPro.lines(chart.content, chords: showChords),
                    semitones: shown.semitones,
                    sounding: shown.written.map { Transpose.key($0, by: shown.semitones) },
                    scale: scale,
                    rising: rising
                )
            } else {
                // Plain text places its chords with spaces: a long line scrolls sideways, it never wraps.
                ScrollView(.horizontal, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(chart.content.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                            Text(line.isEmpty ? " " : line)
                                .font(.system(size: plainSize * CGFloat(scale), design: .monospaced))
                                .foregroundStyle(BS.ink)
                                .fixedSize()
                                .stageLine()
                        }
                    }
                }
            }
        }
    }

    private func move(_ shown: ChartChoice, to semitones: Int) {
        rising = Transpose.rises(from: shown.semitones, to: semitones)
        keys.remember(
            ChartChoice(chart: shown.chart, written: shown.written, semitones: semitones),
            slug: song.slug,
            playKey: song.playKey
        )
    }

    private func quiet(_ words: String) -> some View {
        Text(words)
            .font(.bsBody(17))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
    }

    /// It never holds the set back: a tap or a pedal still goes on to the next song.
    private func trouble(_ words: String) -> some View {
        VStack(spacing: 0) {
            quiet(words)
            Button("Intentar de nuevo", action: retry)
                .buttonStyle(BrandButtonStyle())
                .frame(maxWidth: 260)
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: Pages

/// The room over a song's first line, and at least that much under its last.
private let stageMargin: CGFloat = 18

/// A page turn still sliding: a second press counts from where it is going, not from where it is.
private struct PageTurn {
    let top: CGFloat
    let until: Date
}

private struct PageLayout: Equatable {
    let lines: [StageLine]
    let height: CGFloat
}

/// One song, read a screen at a time.
private struct StagePage<Content: View>: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let startsAtEnd: Bool
    /// Past the last page (1) or before the first (-1).
    let leave: (Int) -> Void
    let close: () -> Void
    @ViewBuilder let content: Content
    @State private var lines: [StageLine] = []
    @State private var size: CGSize = .zero
    @State private var scroller = ScrollHandle()
    @State private var turning: PageTurn?
    /// It has gone to the page it opens on.
    @State private var landed = false

    var body: some View {
        ScrollView {
            content
                .frame(maxWidth: 900, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 20)
                .padding(.top, stageMargin)
                .coordinateSpace(.named(StageLinesKey.space))
                .padding(.bottom, StagePages.blank(lines, height: size.height, atLeast: stageMargin))
                .background(ScrollAnchor(handle: scroller))
        }
        .environment(\.measuresLines, true)
        .onPreferenceChange(StageLinesKey.self) { [measured = $lines] value in measured.wrappedValue = value }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        // A song opened on its last page is not seen on its first one before.
        .opacity(startsAtEnd && !landed && !lines.isEmpty ? 0 : 1)
        .contentShape(Rectangle())
        .onTapGesture { point in turn(point.x < size.width / 3 ? -1 : 1) }
        .background(KeyCatcher { key in
            switch key {
            case .forward: turn(1)
            case .back: turn(-1)
            case .close: close()
            }
        })
        .accessibilityAction(named: "Página siguiente") { turn(1) }
        .accessibilityAction(named: "Página anterior") { turn(-1) }
        .task(id: PageLayout(lines: lines, height: size.height)) { await land() }
    }

    private func land() async {
        // The arrows and the space bar are page turns here, never the scroll view's own small steps.
        scroller.scroll?.allowsKeyboardScrolling = false
        guard startsAtEnd, !landed, !lines.isEmpty, size.height > 0 else { return }
        // The blank under the last line is laid out first: until then the scroll cannot reach the last page.
        try? await Task.sleep(for: .milliseconds(30))
        if Task.isCancelled { return }
        scroller.move(to: StagePages.last(lines, height: size.height), animated: false)
        landed = true
    }

    private func turn(_ by: Int) {
        let now = Date()
        let top = turning.flatMap { $0.until > now ? $0.top : nil } ?? scroller.offset
        let wanted = by > 0
            ? StagePages.next(lines, from: top, height: size.height)
            : StagePages.previous(lines, from: top, height: size.height)
        guard let wanted else {
            leave(by)
            return
        }
        turning = PageTurn(top: wanted, until: now.addingTimeInterval(0.45))
        scroller.move(to: wanted, animated: !reduceMotion)
    }
}

// MARK: Lines, measured

/// Every line of the song on the stand, in the order it is drawn.
private struct StageLinesKey: PreferenceKey {
    static let space = "atril"
    static let defaultValue: [StageLine] = []

    static func reduce(value: inout [StageLine], nextValue: () -> [StageLine]) { value += nextValue() }
}

extension EnvironmentValues {
    /// Set by Atril alone: a song's page draws the same lines and has no use for where they are.
    @Entry var measuresLines = false
}

private struct StageLineMark: ViewModifier {
    @Environment(\.measuresLines) private var measured
    let heading: Bool

    func body(content: Content) -> some View {
        content.background {
            if measured {
                GeometryReader { geometry in
                    let frame = geometry.frame(in: .named(StageLinesKey.space))
                    Color.clear.preference(
                        key: StageLinesKey.self,
                        value: [StageLine(top: frame.minY, bottom: frame.maxY, heading: heading)]
                    )
                }
            }
        }
    }
}

extension View {
    /// A line of the song, as Atril's pages cut it.
    func stageLine(heading: Bool = false) -> some View { modifier(StageLineMark(heading: heading)) }
}

// MARK: Pedals

/// The keyboard while Atril is up. A press counts once however long it is held (`pressesBegan` never repeats): a foot
/// resting on a pedal is one page, not ten.
private struct KeyCatcher: UIViewRepresentable {
    let pressed: (StageKey) -> Void

    func makeUIView(context: Context) -> KeyView { KeyView() }

    func updateUIView(_ view: KeyView, context: Context) {
        view.pressed = pressed
        view.claim()
    }

    final class KeyView: UIView {
        var pressed: ((StageKey) -> Void)?

        override var canBecomeFirstResponder: Bool { true }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            claim()
        }

        /// After the update under way: a view cannot take the keyboard while it is still being placed.
        func claim() {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window != nil, !self.isFirstResponder else { return }
                self.becomeFirstResponder()
            }
        }

        override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            let keys = presses.compactMap { press -> StageKey? in
                guard let key = press.key, key.modifierFlags.isDisjoint(with: [.command, .control, .alternate]) else { return nil }
                return StageKey(key.keyCode)
            }
            guard !keys.isEmpty else {
                super.pressesBegan(presses, with: event)
                return
            }
            for key in keys { pressed?(key) }
        }
    }
}
