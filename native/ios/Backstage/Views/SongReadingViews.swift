import SwiftUI

// How a song's words and chords are read on the page (2026-12-23): the person's own letter size on this device
// («A−», «A+»), whether the chords show, the key and its half steps, and two columns where the screen has room.

/// The letter size of a song, on top of the system's text setting. The same steps on the three platforms.
enum SongTextSize {
    static let storageKey = "song.textScale"
    static let steps: [Double] = [0.9, 1, 1.15, 1.3, 1.5, 1.75]

    /// The step a stored number stands for: the nearest, so one written by another build never leaves the ladder.
    /// `ladder` is Atril's own where it is Atril that asks (`StageTextSize`).
    static func scale(_ stored: Double, on ladder: [Double] = SongTextSize.steps) -> Double { ladder[position(stored, ladder)] }

    /// The step below or above; nil at the ends.
    static func smaller(than stored: Double, on ladder: [Double] = SongTextSize.steps) -> Double? {
        let at = position(stored, ladder)
        return at > 0 ? ladder[at - 1] : nil
    }

    static func larger(than stored: Double, on ladder: [Double] = SongTextSize.steps) -> Double? {
        let at = position(stored, ladder)
        return at < ladder.count - 1 ? ladder[at + 1] : nil
    }

    private static func position(_ stored: Double, _ ladder: [Double]) -> Int {
        ladder.indices.min { abs(ladder[$0] - stored) < abs(ladder[$1] - stored) } ?? 0
    }
}

/// «Acordes» on or off, remembered on this device.
enum SongChordsSwitch {
    static let storageKey = "song.showChords"
}

/// «A−» and «A+»: the letter of the lyric and its chords, on the song's page or in Atril, each with its own.
struct SongTextSizeControl: View {
    /// Nil until the person chooses.
    @AppStorage private var stored: Double?
    private let ladder: [Double]
    private let standard: Double

    init(ladder: [Double] = SongTextSize.steps, standard: Double = 1, key: String = SongTextSize.storageKey) {
        self.ladder = ladder
        self.standard = standard
        _stored = AppStorage(key)
    }

    var body: some View {
        let now = stored ?? standard
        HStack(spacing: 6) {
            step("A−", size: 14, label: "Letra más chica", to: SongTextSize.smaller(than: now, on: ladder))
            step("A+", size: 17, label: "Letra más grande", to: SongTextSize.larger(than: now, on: ladder))
        }
        .haptic(.pick, trigger: stored)
    }

    private func step(_ text: String, size: CGFloat, label: String, to next: Double?) -> some View {
        Button {
            if let next { stored = next }
        } label: {
            Text(text)
                .font(.bsBody(size, .semibold))
                .foregroundStyle(BS.ink)
                .frame(minWidth: 44, minHeight: 44)
                .overlay(Capsule().strokeBorder(BS.ink.opacity(0.16), lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .disabled(next == nil)
        .accessibilityLabel(label)
    }
}

/// The console over a song's words, one line: the key and its half steps (`lead`), what a player reaches for every time
/// (`tools`: «Atril»), and «Aa», which opens the rest: the letter's size, whether the chords show and what a few use now
/// and then (`folded`: the autoscroll). One line, so the first chord stands as high as it can.
struct SongReadingHeader<Lead: View, Tools: View, Folded: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    private let title: String
    private let symbol: String
    /// The song has a chart whose chords can be hidden.
    private let chords: Bool
    /// The page's menu right above already says the title.
    private let named: Bool
    private let lead: Lead
    private let tools: Tools
    private let folded: Folded
    @State private var open = false
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true

    init(
        title: String, symbol: String, chords: Bool = false, named: Bool = false,
        @ViewBuilder lead: () -> Lead, @ViewBuilder tools: () -> Tools, @ViewBuilder folded: () -> Folded
    ) {
        self.title = title
        self.symbol = symbol
        self.chords = chords
        self.named = named
        self.lead = lead()
        self.tools = tools()
        self.folded = folded()
    }

    var body: some View {
        // The biggest letters take two lines. A layout and not two views: Atril hangs from its button, and making the
        // button again would close it.
        let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 8))
        VStack(alignment: .leading, spacing: 10) {
            if !named { SongSectionTitle(text: title, symbol: symbol) }
            line {
                lead
                HStack(spacing: 8) {
                    Spacer(minLength: 0)
                    tools
                    Button {
                        withAnimation(Motion.move) { open.toggle() }
                    } label: {
                        Text("Aa")
                            .font(.bsBody(17, .semibold))
                            .foregroundStyle(open ? BS.onBrand : BS.ink)
                            .fixedSize()
                            .padding(.horizontal, 10)
                            .frame(minWidth: 44, minHeight: 44)
                            .background(Capsule().fill(open ? BS.brand : BS.ink.opacity(0.10)))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(chords ? "Tamaño de letra y acordes" : "Tamaño de letra")
                    .accessibilityValue(open ? "Abierto" : "Cerrado")
                }
            }
            if open {
                VStack(spacing: 8) {
                    HStack(spacing: 16) {
                        SongTextSizeControl()
                        Spacer(minLength: 0)
                        if chords {
                            Toggle("Acordes", isOn: $showChords.animation(Motion.move))
                                .font(.bsBody(15, .semibold))
                                .foregroundStyle(BS.ink)
                                .toggleStyle(BrandToggleStyle())
                                .fixedSize()
                        }
                    }
                    folded
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BS.ink.opacity(0.07)))
                .transition(.opacity)
            }
        }
    }
}

/// «Acordes ocultos · Mostrar», where the key stood: a switch left off weeks ago looks like a song with no chords.
struct HiddenChords: View {
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true

    init() {}

    var body: some View {
        Button {
            withAnimation(Motion.move) { showChords = true }
        } label: {
            HStack(spacing: 4) {
                Text("Acordes ocultos ·")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                Text("Mostrar")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("Acordes ocultos. Mostrar")
    }
}

/// The key a chart is read in and its two half steps: − B♭ +. Under the key, always the capo that plays it with open
/// chords; once moved, an arrow back beside its name, and a tap goes back: to the key the service plays the song in, or to
/// the one it was written in when it was not opened from a service. Nothing here changes size when the key does.
struct KeyStepper: View {
    let written: String
    let semitones: Int
    /// The service's key; nil from the Biblioteca.
    let playKey: String?
    let step: (Int) -> Void
    /// How far to move the chart to be back.
    let reset: (Int) -> Void

    private var home: Int { ChartOpening.home(written: written, playKey: playKey) }
    private var service: Bool { playKey.flatMap(Transpose.rootIndex) != nil }
    private var moved: Bool { (semitones - home) % 12 != 0 }
    private var sounding: String { Transpose.key(written, by: semitones) }

    private var capo: (fret: Int, shape: String)? {
        Transpose.rootIndex(written).flatMap { Transpose.capo(sounding: $0 + semitones) }
    }

    var body: some View {
        HStack(spacing: 0) {
            half("minus", label: "Bajar medio tono") { step(-1) }
            Button { reset(home) } label: {
                VStack(spacing: -1) {
                    ZStack {
                        // The widest it gets, at any text size: the + stays under the finger.
                        letter("G#m", back: true).hidden()
                        letter(sounding, back: moved)
                    }
                    Text(capo.map { $0.fret == 0 ? "sin capo" : "capo \($0.fret) · \(Transpose.shown($0.shape))" } ?? " ")
                        .font(.bsBody(12, .semibold))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
                .frame(minHeight: 50)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(!moved)
            .staysBright()
            .accessibilityLabel(["Tono \(Transpose.spoken(sounding))", spokenCapo].compactMap { $0 }.joined(separator: ", "))
            .accessibilityHint(moved ? "Toca para volver al tono \(service ? "del servicio" : "original"), \(Transpose.spoken(Transpose.key(written, by: home)))" : "")
            half("plus", label: "Subir medio tono") { step(1) }
        }
        .background(Capsule().fill(BS.ink.opacity(0.10)))
        .fixedSize()
        .haptic(.pick, trigger: semitones)
    }

    private func letter(_ key: String, back: Bool) -> some View {
        HStack(spacing: 3) {
            if back {
                Image(systemName: "arrow.counterclockwise")
                    .font(.system(size: 11, weight: .bold))
                    .accessibilityHidden(true)
            }
            KeyText(key: key, size: 24)
        }
        .foregroundStyle(BS.key)
        .lineLimit(1)
    }

    private var spokenCapo: String? {
        capo.map { $0.fret == 0 ? "sin capo" : "capo en el traste \($0.fret), con formas de \($0.shape)" }
    }

    private func half(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 50)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }
}

/// Where a song's lines are cut into two columns.
enum SongColumnRule {
    /// Shorter than this (about ten lines with chords) there is nothing to gain from a second column.
    static let minimum = 40

    /// The first line of the right column: the start of a section (a stanza, in a song with no headings) that leaves
    /// both sides closest in height. Nil keeps one column: a short song, or one long section with little beside it.
    static func split(_ lines: [ChartLine]) -> Int? {
        let total = lines.map(height).reduce(0, +)
        guard total >= minimum else { return nil }
        var starts = lines.indices.filter { $0 > 0 && isHeading(lines[$0]) }
        if starts.isEmpty { starts = lines.indices.filter { $0 > 0 && lines[$0 - 1] == .blank && lines[$0] != .blank } }
        var best: (index: Int, gap: Int)?
        var left = 0
        for index in lines.indices {
            if starts.contains(index) {
                let gap = abs(total - 2 * left)
                // A tie goes to the taller left side.
                if best == nil || gap <= best!.gap { best = (index, gap) }
            }
            left += height(lines[index])
        }
        // A gap over half the song means one side holds less than a quarter of it.
        guard let cut = best, cut.gap * 2 <= total else { return nil }
        return cut.index
    }

    private static func isHeading(_ line: ChartLine) -> Bool {
        if case .heading = line { return true }
        return false
    }

    /// How tall a line is drawn, roughly: words with chords over them are two lines of text.
    private static func height(_ line: ChartLine) -> Int {
        switch line {
        case .blank: 1
        case .text: 2
        case .heading: 3
        case .chords: 4
        }
    }
}

/// A song's lines in two columns on a screen with room for them (an iPad, the Mac), else in one. Each column keeps
/// at least a phone's width for the letter in use, so a bigger «A+» or system text falls back to one column.
struct SongColumns<Column: View>: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    @ScaledMetric(relativeTo: .body) private var phoneWidth: CGFloat = 330
    let lines: [ChartLine]
    let scale: Double
    /// A column's lines, and how many of the words' parts (named headings) stand before it.
    private let column: ([ChartLine], Int) -> Column

    init(lines: [ChartLine], scale: Double, @ViewBuilder column: @escaping ([ChartLine], Int) -> Column) {
        self.lines = lines
        self.scale = scale
        self.column = column
    }

    var body: some View {
        if sizeClass == .regular, let cut = SongColumnRule.split(lines) {
            let width = phoneWidth * CGFloat(scale)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 36) {
                    column(Array(lines[..<cut]), 0)
                        .frame(minWidth: width, idealWidth: width, maxWidth: .infinity, alignment: .leading)
                    column(Array(lines[cut...]), SongPartIndex.count(lines[..<cut]))
                        .frame(minWidth: width, idealWidth: width, maxWidth: .infinity, alignment: .leading)
                }
                .preference(key: SongInTwoColumns.self, value: true)
                column(lines, 0)
            }
        } else {
            column(lines, 0)
        }
    }
}

/// Which of the words' parts (`SongPart`) a line opens.
enum SongPartIndex {
    static func isPart(_ line: ChartLine) -> Bool {
        if case .heading(let name) = line { return !name.trimmingCharacters(in: .whitespaces).isEmpty }
        return false
    }

    static func count(_ lines: some Sequence<ChartLine>) -> Int { lines.reduce(0) { $0 + (isPart($1) ? 1 : 0) } }

    /// Nil for a line that opens none. `before`: the parts in an earlier column.
    static func at(_ index: Int, in lines: [ChartLine], before: Int) -> Int? {
        isPart(lines[index]) ? before + count(lines[..<index]) : nil
    }
}

/// The words are being drawn in two columns, for whoever moves them.
struct SongInTwoColumns: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

// MARK: The song on its own (the Biblioteca on an iPad)

/// The Biblioteca's list put away so the song has the whole screen, or brought back.
struct SongAlone {
    let on: Bool
    let toggle: () -> Void
}

extension EnvironmentValues {
    /// Set on the Biblioteca's right side only; nil everywhere else, where a song already has the screen.
    @Entry var songAlone: SongAlone? = nil
}
