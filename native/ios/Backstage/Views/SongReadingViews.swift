import SwiftUI

// How a song's words and chords are read on the page (2026-12-23): the person's own letter size on this device
// («A−», «A+»), whether the chords show, and two columns where the screen has room for them.

/// The letter size of a song, on top of the system's text setting. The same steps on the three platforms.
enum SongTextSize {
    static let storageKey = "song.textScale"
    static let steps: [Double] = [0.9, 1, 1.15, 1.3, 1.5, 1.75]

    /// The step a stored number stands for: the nearest, so one written by another build never leaves the ladder.
    static func scale(_ stored: Double) -> Double { steps[position(stored)] }

    /// The step below or above; nil at the ends.
    static func smaller(than stored: Double) -> Double? {
        let at = position(stored)
        return at > 0 ? steps[at - 1] : nil
    }

    static func larger(than stored: Double) -> Double? {
        let at = position(stored)
        return at < steps.count - 1 ? steps[at + 1] : nil
    }

    private static func position(_ stored: Double) -> Int {
        steps.indices.min { abs(steps[$0] - stored) < abs(steps[$1] - stored) } ?? 1
    }
}

/// «Acordes» on or off, remembered on this device.
enum SongChordsSwitch {
    static let storageKey = "song.showChords"
}

/// «A−» and «A+» beside the section's title: the letter of the lyric and its chords.
struct SongTextSizeControl: View {
    @AppStorage(SongTextSize.storageKey) private var stored = 1.0

    var body: some View {
        HStack(spacing: 6) {
            step("A−", size: 14, label: "Letra más chica", to: SongTextSize.smaller(than: stored))
            step("A+", size: 17, label: "Letra más grande", to: SongTextSize.larger(than: stored))
        }
        .sensoryFeedback(.selection, trigger: stored)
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
        .buttonStyle(.plain)
        .disabled(next == nil)
        .opacity(next == nil ? 0.4 : 1)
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
    private let column: ([ChartLine]) -> Column

    init(lines: [ChartLine], scale: Double, @ViewBuilder column: @escaping ([ChartLine]) -> Column) {
        self.lines = lines
        self.scale = scale
        self.column = column
    }

    var body: some View {
        if sizeClass == .regular, let cut = SongColumnRule.split(lines) {
            let width = phoneWidth * CGFloat(scale)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 36) {
                    column(Array(lines[..<cut]))
                        .frame(minWidth: width, idealWidth: width, maxWidth: .infinity, alignment: .leading)
                    column(Array(lines[cut...]))
                        .frame(minWidth: width, idealWidth: width, maxWidth: .infinity, alignment: .leading)
                }
                column(lines)
            }
        } else {
            column(lines)
        }
    }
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
