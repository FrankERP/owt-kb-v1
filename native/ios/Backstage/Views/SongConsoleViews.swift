import SwiftUI

// «La consola» of a song (2.0). What a player does to a song while reading it (move the key, see the capo, change the
// letter, open Atril, play) used to stand in two rows between the song's menu and its first chord, at the top of a tall
// phone, the far end from the thumb that holds it. Now the words start right under the menu and those controls are one
// bar of glass at the foot of the page, which stays there while the song scrolls. Nothing was taken away: «Aa» opens the
// same panel (letter size, the chords' switch, autoscroll) over the bar.

extension EnvironmentValues {
    /// The song's page has its console at the foot: the chart draws no stepper, the reading header no tools and the
    /// head no play button of their own. False where the page is drawn alone (a test), which keeps them in the page.
    @Entry var songConsoled = false
}

struct SongConsole: View {
    let detail: SongDetail
    let seed: SongSeed
    let keys: SongKeyMemory?
    let autoscroll: Autoscroll?
    @State private var open = false
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true

    /// The chart on screen and how far it is moved: the same answer the page and Atril get (`ChartOpening.shown`).
    private var shown: ChartChoice? {
        guard !detail.charts.isEmpty else { return nil }
        return ChartOpening.shown(
            charts: detail.charts, songKey: detail.song.key, playKey: seed.playKey,
            picked: keys?.choice(slug: seed.slug, playKey: seed.playKey)
        )
    }

    private var chart: SongChart? { shown.map { detail.charts[$0.chart] } }

    /// Only a key the transposer can read gets the stepper, and only while the chords show.
    private var movable: String? {
        guard let shown, let chart, chart.chordPro, showChords, let written = shown.written,
              Transpose.rootIndex(written) != nil else { return nil }
        return written
    }

    private var hidden: Bool {
        guard let chart else { return false }
        return !showChords && chart.chordPro && ChordPro.hasChords(chart.content)
    }

    private var stage: SetPlace { seed.place ?? SetPlace(run: SetRun(alone: seed), index: 0) }

    private var lines: Int? {
        if let chart { return Practice.lyricLines(ChordPro.lines(chart.content)) }
        if let lyrics = detail.lyrics { return Practice.lyricLines(LyricsView.lines(lyrics)) }
        return nil
    }

    /// The page has words to read: with none there is nothing for the console to do but play, which the head keeps.
    static func has(_ detail: SongDetail) -> Bool { !detail.charts.isEmpty || detail.lyrics != nil }

    private func pick(_ semitones: Int) {
        guard let shown else { return }
        keys?.move(
            ChartChoice(chart: shown.chart, written: shown.written, semitones: semitones),
            rising: Transpose.rises(from: shown.semitones, to: semitones),
            slug: seed.slug, playKey: seed.playKey
        )
    }

    var body: some View {
        VStack(spacing: 8) {
            if open {
                panel.transition(.opacity)
            }
            ViewThatFits(in: .horizontal) {
                bar(tight: false)
                bar(tight: true)
                stackedBar
            }
        }
        .frame(maxWidth: 520)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Controles de la canción")
    }

    private func bar(tight: Bool) -> some View {
        HStack(spacing: 6) {
            keyControl
            Spacer(minLength: 0)
            tools(tight: tight)
        }
        .padding(.leading, 8)
        .padding(.trailing, 8)
        .frame(minHeight: 62)
        .consoleGlass(in: RoundedRectangle(cornerRadius: 31, style: .continuous))
    }

    /// The biggest letters: the key on its own line, the rest under it.
    private var stackedBar: some View {
        VStack(spacing: 4) {
            keyControl
            HStack(spacing: 6) { tools(tight: true) }
        }
        .padding(10)
        .frame(maxWidth: .infinity)
        .consoleGlass(in: RoundedRectangle(cornerRadius: 28, style: .continuous))
    }

    @ViewBuilder
    private var keyControl: some View {
        if let movable, let shown {
            KeyStepper(
                written: movable,
                semitones: shown.semitones,
                playKey: seed.playKey,
                step: { pick(shown.semitones + $0) },
                reset: { pick($0) }
            )
        } else if hidden {
            HiddenChords().padding(.leading, 8)
        }
    }

    @ViewBuilder
    private func tools(tight: Bool) -> some View {
        Button {
            withAnimation(Motion.move) { open.toggle() }
        } label: {
            Text("Aa")
                .font(.bsBody(17, .semibold))
                .foregroundStyle(open ? BS.accent : BS.ink)
                .frame(minWidth: 44, minHeight: 44)
                .overlay(Circle().strokeBorder(open ? BS.accent.opacity(0.55) : BS.ink.opacity(0.16), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(chart?.chordPro == true ? "Tamaño de letra y acordes" : "Tamaño de letra")
        .accessibilityValue(open ? "Abierto" : "Cerrado")
        StageButton(place: stage, compact: tight) { autoscroll?.stop() }
        SongPlayButton(detail: detail, playKey: seed.playKey)
    }

    private var panel: some View {
        VStack(spacing: 8) {
            HStack(spacing: 16) {
                SongTextSizeControl()
                Spacer(minLength: 0)
                if chart?.chordPro == true {
                    Toggle("Acordes", isOn: $showChords.animation(Motion.move))
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.ink)
                        .toggleStyle(BrandToggleStyle())
                        .fixedSize()
                }
            }
            if let autoscroll, let lines {
                AutoscrollRow(autoscroll: autoscroll, lines: lines, bpm: detail.song.bpm)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .consoleGlass(in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}
