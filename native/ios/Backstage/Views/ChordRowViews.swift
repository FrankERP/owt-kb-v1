import CoreText
import SwiftUI
import UIKit

// A chart's line drawn in one piece. A long song has some three hundred words with their chords: as a stack of texts for
// each word, building the page held the phone for a long moment, just as the finger asked for it.

/// A line's words, each with the chord that falls on it, measured once and set in rows for whatever width there is.
final class ChordPieces: @unchecked Sendable {
    struct Piece {
        let chord: CTLine?
        let words: CTLine?
        let width: CGFloat
    }

    /// Between a chord and the next one.
    private static let air: CGFloat = 6
    /// Between a chord and its word.
    private static let lead: CGFloat = 1
    /// Between two rows of a line that wraps.
    private static let between: CGFloat = 4

    let pieces: [Piece]
    private let chordFont: UIFont
    private let wordFont: UIFont
    private let chordHeight: CGFloat
    private let rowHeight: CGFloat
    private let pixel: CGFloat

    init(_ units: [ChartLines.Unit], chordFont: UIFont, wordFont: UIFont, displayScale: CGFloat) {
        let pixel = 1 / max(displayScale, 1)
        self.pixel = pixel
        self.chordFont = chordFont
        self.wordFont = wordFont
        // An instrumental line has only its chords.
        let wordless = units.allSatisfy { $0.words.trimmingCharacters(in: .whitespaces).isEmpty }
        chordHeight = Self.up(chordFont.lineHeight, pixel)
        rowHeight = wordless ? chordHeight : chordHeight + Self.lead + Self.up(wordFont.lineHeight, pixel)
        pieces = units.map { unit in
            let chord = unit.chord.map { Self.line($0, chordFont) }
            // A plain space at a word's edge would close the gap between two words.
            let words = wordless ? nil : Self.line(unit.words.replacingOccurrences(of: " ", with: "\u{00A0}"), wordFont)
            // A word with no chord takes no more room than its own: a short one («a», «y») stays by the next.
            let width = max(chord.map { Self.width($0, pixel) + Self.air } ?? 0, words.map { Self.width($0, pixel) } ?? 0)
            return Piece(chord: chord, words: words, width: width)
        }
    }

    private static func up(_ length: CGFloat, _ pixel: CGFloat) -> CGFloat { (length / pixel).rounded(.up) * pixel }

    private static func line(_ text: String, _ font: UIFont) -> CTLine {
        CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
            .font: font, NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
        ]))
    }

    private static func width(_ line: CTLine, _ pixel: CGFloat) -> CGFloat {
        up(CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)), pixel)
    }

    /// Left to right, a new row when the next word does not fit.
    func rows(in width: CGFloat) -> (size: CGSize, spots: [CGPoint]) {
        var spots: [CGPoint] = []
        spots.reserveCapacity(pieces.count)
        var x: CGFloat = 0
        var y: CGFloat = 0
        var widest: CGFloat = 0
        for piece in pieces {
            if x > 0, x + piece.width > width + 0.01 {
                x = 0
                y += rowHeight + Self.between
            }
            spots.append(CGPoint(x: x, y: y))
            x += piece.width
            widest = max(widest, x)
        }
        return (CGSize(width: widest, height: y + rowHeight), spots)
    }

    enum Part { case chords, words }

    /// A letter may lean a little out of its own box: what is drawn on leaves it this much on every side.
    static let slack: CGFloat = 4

    func draw(_ part: Part, in context: CGContext, width: CGFloat) {
        context.translateBy(x: Self.slack, y: Self.slack)
        let spots = rows(in: width).spots
        context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        let down = part == .chords ? chordFont.ascender : chordHeight + Self.lead + wordFont.ascender
        for (piece, spot) in zip(pieces, spots) {
            guard let line = part == .chords ? piece.chord : piece.words else { continue }
            context.textPosition = CGPoint(x: spot.x, y: ((spot.y + down) / pixel).rounded() * pixel)
            CTLineDraw(line, context)
        }
    }
}

/// One line of a chart: its words, and its chords over them. When the key changes only the chords move: each new name
/// steps in from below when the key went up, from above when it went down.
struct ChordRow: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.displayScale) private var displayScale
    /// The words, each with its chord as it is shown now.
    let units: [ChartLines.Unit]
    /// Points of the letter before the system's own text setting.
    let size: CGFloat
    let rising: Bool

    var body: some View {
        let _ = Fluidez.hit("ChordRow")
        // `Font.bsBody`'s two faces, as UIKit names them.
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
        let pieces = ChordPieces(
            units,
            chordFont: Self.face("Urbanist-SemiBold", size, traits),
            wordFont: Self.face("Urbanist-Regular", size, traits),
            displayScale: displayScale
        )
        Drawn(pieces: pieces, names: units.map(\.chord), step: reduceMotion ? 0 : rising ? 6 : -6)
    }

    private static func face(_ name: String, _ size: CGFloat, _ traits: UITraitCollection) -> UIFont {
        let font = UIFont(name: name, size: size) ?? .systemFont(ofSize: size)
        return UIFontMetrics(forTextStyle: .body).scaledFont(for: font, compatibleWith: traits)
    }

    private struct Drawn: UIViewRepresentable {
        let pieces: ChordPieces
        let names: [String?]
        /// How far from its place a new chord starts; 0 for one that is simply there.
        let step: CGFloat

        func makeUIView(context: Context) -> RowView { RowView() }

        func updateUIView(_ view: RowView, context: Context) { view.show(pieces, names: names, step: step) }

        func sizeThatFits(_ proposal: ProposedViewSize, uiView: RowView, context: Context) -> CGSize? {
            let room = proposal.width ?? .infinity
            // The rows are drawn as they were measured, also while the view itself is still growing to them.
            if room.isFinite { uiView.measured(for: room) }
            return pieces.rows(in: room).size
        }
    }

    final class RowView: UIView {
        private let line = PartView([.words, .chords])
        /// The chords apart, only while they move.
        private var moving: PartView?
        private var names: [String?]?

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            addSubview(line)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        override func layoutSubviews() {
            super.layoutSubviews()
            let frame = bounds.insetBy(dx: -ChordPieces.slack, dy: -ChordPieces.slack)
            for view in [line, moving].compactMap({ $0 }) where view.frame != frame { view.frame = frame }
        }

        func measured(for room: CGFloat) {
            line.room = room
            moving?.room = room
        }

        func show(_ pieces: ChordPieces, names: [String?], step: CGFloat) {
            let moved = self.names.map { $0 != names } ?? false
            self.names = names
            line.pieces = pieces
            settle()
            guard moved, step != 0 else { return }
            let chords = PartView([.chords])
            chords.pieces = pieces
            chords.room = line.room
            chords.frame = line.frame
            addSubview(chords)
            moving = chords
            line.parts = [.words]
            CATransaction.begin()
            CATransaction.setCompletionBlock { [weak self, weak chords] in
                // A newer change has its own.
                if let self, let chords, self.moving === chords { self.settle() }
            }
            let lift = CABasicAnimation(keyPath: "transform.translation.y")
            lift.fromValue = step
            lift.toValue = 0
            lift.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
            let ink = CABasicAnimation(keyPath: "opacity")
            ink.fromValue = 0
            ink.toValue = 1
            for (key, animation) in [("lift", lift), ("ink", ink)] {
                animation.duration = Motion.base
                chords.layer.add(animation, forKey: key)
            }
            CATransaction.commit()
        }

        /// Back to one drawing.
        private func settle() {
            moving?.removeFromSuperview()
            moving = nil
            line.parts = [.words, .chords]
        }
    }

    private final class PartView: UIView {
        var parts: [ChordPieces.Part] { didSet { if parts != oldValue { setNeedsDisplay() } } }
        var pieces: ChordPieces? { didSet { if pieces !== oldValue { setNeedsDisplay() } } }
        /// The width its rows were measured in.
        var room: CGFloat? { didSet { if room != oldValue { setNeedsDisplay() } } }

        init(_ parts: [ChordPieces.Part]) {
            self.parts = parts
            super.init(frame: .zero)
            isOpaque = false
            backgroundColor = .clear
            contentMode = .redraw
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        override func traitCollectionDidChange(_ previous: UITraitCollection?) {
            super.traitCollectionDidChange(previous)
            if traitCollection.hasDifferentColorAppearance(comparedTo: previous) { setNeedsDisplay() }
        }

        override func draw(_ rect: CGRect) {
            guard let pieces, let context = UIGraphicsGetCurrentContext() else { return }
            let width = room ?? bounds.width - 2 * ChordPieces.slack
            for part in parts {
                context.saveGState()
                context.setFillColor(UIColor(part == .chords ? BS.chord : BS.ink).resolvedColor(with: traitCollection).cgColor)
                pieces.draw(part, in: context, width: width)
                context.restoreGState()
            }
        }
    }
}
