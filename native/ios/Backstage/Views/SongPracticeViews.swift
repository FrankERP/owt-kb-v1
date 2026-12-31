import SwiftUI
import UIKit

// Practising alone with a song's page: the click on its tempo, and the words that scroll by themselves. The numbers are
// `Practice`'s, the sound is `Metronome`'s.

// MARK: The tempo

/// The song's tempo. A tap starts the click, with a ring that beats with it; another stops it. It also stops when the
/// page goes, when the app goes to the background, and when another song's pill takes the click.
struct TempoPill: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.songInFront) private var inFront
    let bpm: Int
    let timeSig: String?
    @State private var id = UUID()

    var body: some View {
        let _ = Fluidez.hit("TempoPill")
        let beat = Metronome.shared.beat.flatMap { $0.owner == id ? $0 : nil }
        Button {
            if beat == nil {
                Metronome.shared.start(owner: id, bpm: bpm, beatsPerBar: Practice.beatsPerBar(timeSig))
            } else {
                Metronome.shared.stop(owner: id)
            }
        } label: {
            FactPill(symbol: "metronome", text: "\(bpm) BPM", on: beat != nil, tint: BS.tempo)
                .overlay {
                    if let beat, !reduceMotion { BeatRing(beat: beat) }
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(beat == nil ? "Marcar el tempo con clic, \(bpm) BPM" : "Detener el clic, \(bpm) BPM")
        .accessibilityAddTraits(beat == nil ? [] : .isSelected)
        .onDisappear { Metronome.shared.stop(owner: id) }
        .onChange(of: inFront) { _, inFront in if !inFront { Metronome.shared.stop(owner: id) } }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { Metronome.shared.stop(owner: id) }
        }
        // The song's fresh read may correct what the row knew: the click never beats a tempo the pill no longer shows.
        .onChange(of: bpm) { _, _ in Metronome.shared.stop(owner: id) }
        .onChange(of: timeSig) { _, _ in Metronome.shared.stop(owner: id) }
    }
}

/// A ring that leaves the pill on every beat.
private struct BeatRing: View {
    let beat: Metronome.Beat

    var body: some View {
        let _ = Fluidez.hit("BeatRing")
        TimelineView(.animation) { context in
            let gone = Practice.beatProgress(at: context.date.timeIntervalSince(beat.since), bpm: beat.bpm)
            Capsule()
                .strokeBorder(BS.accent, lineWidth: 2)
                .opacity(1 - gone)
                .scaleEffect(1 + 0.12 * gone)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

// MARK: The scroll underneath

/// The UIKit scroll view a SwiftUI `ScrollView` draws with, found from a view placed inside it. iOS 17 has no other way
/// to read and move a scroll by the point, which the autoscroll and Atril's pages both need.
@MainActor
final class ScrollHandle {
    /// The block it was placed behind (`ScrollAnchor`), as tall as it.
    fileprivate(set) weak var anchor: UIView?

    var scroll: UIScrollView? {
        var view = anchor?.superview
        while let current = view {
            if let found = current as? UIScrollView { return found }
            view = current.superview
        }
        return nil
    }

    /// How much of the content is above the screen.
    var offset: CGFloat {
        guard let scroll else { return 0 }
        return scroll.contentOffset.y + scroll.adjustedContentInset.top
    }

    /// The part of the screen nothing covers.
    var visibleHeight: CGFloat {
        guard let scroll else { return 0 }
        return scroll.bounds.height - scroll.adjustedContentInset.top - scroll.adjustedContentInset.bottom
    }

    var farthest: CGFloat { max(0, (scroll?.contentSize.height ?? 0) - visibleHeight) }

    /// Where the anchored block ends, in the content.
    var anchorBottom: CGFloat {
        guard let scroll, let anchor else { return 0 }
        return anchor.convert(anchor.bounds, to: scroll).maxY
    }

    func move(to top: CGFloat, animated: Bool) {
        guard let scroll else { return }
        let y = min(max(0, top), farthest) - scroll.adjustedContentInset.top
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: animated)
    }
}

/// Placed behind a block of a `ScrollView`: tells its handle where that block is.
struct ScrollAnchor: UIViewRepresentable {
    let handle: ScrollHandle

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        handle.anchor = view
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { handle.anchor = view }
}

// MARK: The words that scroll by themselves

/// One page's autoscroll: the words go by at the song's tempo, wait under a finger, and stop at their last line.
@MainActor
@Observable
final class Autoscroll {
    enum Mode { case off, running, paused }

    private(set) var mode: Mode = .off
    /// Times the song's own tempo.
    private(set) var rate: Double = 1
    /// The words' height and the room they are read in, measured by the page.
    var wordsHeight: CGFloat = 0
    var roomHeight: CGFloat = 0
    /// The words stand in two columns: scrolling down one would leave the other behind.
    private(set) var inTwoColumns = false

    @ObservationIgnored let handle = ScrollHandle()
    @ObservationIgnored private var link: CADisplayLink?
    @ObservationIgnored private var lines = 0
    @ObservationIgnored private var bpm: Int?
    /// Where the page should be: kept here, because the screen rounds each step to a pixel and slow words would stall.
    @ObservationIgnored private var position: CGFloat = 0
    @ObservationIgnored private var lastFrame: CFTimeInterval?

    /// The longest a single frame may count for: a page that froze must not leap.
    private static let longestFrame: CFTimeInterval = 0.05

    init() {}

    /// Words that already fit have nothing to scroll.
    var isOffered: Bool { !inTwoColumns && (mode != .off || (roomHeight > 0 && wordsHeight > roomHeight)) }

    func drawn(inTwoColumns two: Bool) {
        inTwoColumns = two
        if two { stop() }
    }

    var slower: Double? { Practice.autoscrollRate(from: rate, by: -1) }
    var faster: Double? { Practice.autoscrollRate(from: rate, by: 1) }

    func start(lines: Int, bpm: Int?) {
        self.lines = lines
        self.bpm = bpm
        run()
    }

    func togglePause() {
        if mode == .running {
            halt()
            mode = .paused
        } else {
            run()
        }
    }

    func setRate(_ wanted: Double) { rate = wanted }

    func stop() {
        halt()
        mode = .off
    }

    private func run() {
        halt()
        mode = .running
        position = handle.offset
        let link = CADisplayLink(target: FrameTicker { [weak self] now in self?.step(now) }, selector: #selector(FrameTicker.fire(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    private func halt() {
        link?.invalidate()
        link = nil
        lastFrame = nil
    }

    private func step(_ now: CFTimeInterval) {
        guard let scroll = handle.scroll else {
            stop()
            return
        }
        let passed = min(Self.longestFrame, lastFrame.map { now - $0 } ?? 0)
        lastFrame = now
        // Under a finger (and until its flick settles) the page is the person's, and so is any other move: a mouse's
        // wheel, a tap on the clock. It goes on from wherever they left it.
        if scroll.isTracking || scroll.isDragging || scroll.isDecelerating {
            position = handle.offset
            return
        }
        if abs(handle.offset - position) > 2 { position = handle.offset }
        position += CGFloat(Practice.autoscrollSpeed(height: Double(wordsHeight), lines: lines, bpm: bpm) * rate * passed)
        handle.move(to: position, animated: false)
        if position >= handle.farthest || handle.anchorBottom <= handle.offset + handle.visibleHeight { stop() }
    }
}

/// `CADisplayLink` keeps its target alive: this one holds nothing else.
private final class FrameTicker: NSObject {
    private let action: @MainActor (CFTimeInterval) -> Void

    init(_ action: @escaping @MainActor (CFTimeInterval) -> Void) { self.action = action }

    @MainActor
    @objc func fire(_ link: CADisplayLink) { action(link.timestamp) }
}

/// «Autoscroll», a row of «Aa»'s panel (Frank, 2026-12-27: «puede ser una opción secundaria»): it says what it is, and its
/// button what it does. Not there when the words already fit on the screen, or stand in two columns.
struct AutoscrollRow: View {
    let autoscroll: Autoscroll
    let lines: Int
    let bpm: Int?

    var body: some View {
        let _ = Fluidez.hit("AutoscrollRow")
        if autoscroll.isOffered {
            let on = autoscroll.mode != .off
            HStack(spacing: 16) {
                Text("Autoscroll")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
                Button {
                    if on { autoscroll.stop() } else { autoscroll.start(lines: lines, bpm: bpm) }
                } label: {
                    Text(on ? "Detener" : "Empezar")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(on ? BS.accent : BS.ink)
                        .lineLimit(1)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .overlay(Capsule().strokeBorder(on ? BS.accent.opacity(0.45) : BS.ink.opacity(0.16), lineWidth: 1))
                        .contentShape(Capsule())
                        .fixedSize()
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel(on ? "Detener el autoscroll" : "Empezar el autoscroll")
                .accessibilityHint(on ? "" : "La letra avanza sola al tempo de la canción")
            }
        }
    }
}

/// Its controls while it is on, over the page's bottom edge: the row that started it scrolls away.
struct AutoscrollBar: View {
    let autoscroll: Autoscroll

    var body: some View {
        let _ = Fluidez.hit("AutoscrollBar")
        let running = autoscroll.mode == .running
        HStack(spacing: 0) {
            button("minus", label: "Más lento", to: autoscroll.slower)
            tap(running ? "pause.fill" : "play.fill", label: running ? "Pausar" : "Seguir") { autoscroll.togglePause() }
            button("plus", label: "Más rápido", to: autoscroll.faster)
            Text(Practice.times(autoscroll.rate))
                .font(.bsLabel(13))
                .monospacedDigit()
                .foregroundStyle(BS.inkMuted)
                .frame(minWidth: 48)
                .accessibilityLabel("Velocidad \(Practice.times(autoscroll.rate))")
            tap("xmark", label: "Detener el autoscroll") { autoscroll.stop() }
        }
        .padding(.horizontal, 6)
        .background(.ultraThinMaterial, in: Capsule())
        .background(Capsule().fill(BS.card.opacity(0.82)))
        .overlay(Capsule().strokeBorder(BS.accent.opacity(0.30), lineWidth: 1))
        .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Autoscroll")
    }

    private func button(_ symbol: String, label: String, to rate: Double?) -> some View {
        tap(symbol, label: label) { if let rate { autoscroll.setRate(rate) } }
            .disabled(rate == nil)
    }

    private func tap(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }
}

extension View {
    /// The words the autoscroll moves through. Nothing changes where there is none (a drawing test).
    @ViewBuilder
    func scrolled(by autoscroll: Autoscroll?) -> some View {
        if let autoscroll {
            modifier(ScrolledWords(autoscroll: autoscroll))
        } else {
            self
        }
    }
}

private struct ScrolledWords: ViewModifier {
    let autoscroll: Autoscroll
    @State private var twoColumns = false

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ScrolledWords")
        content
            .background(ScrollAnchor(handle: autoscroll.handle))
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { autoscroll.wordsHeight = $0 }
            .onPreferenceChange(SongInTwoColumns.self) { [drawn = $twoColumns] value in drawn.wrappedValue = value }
            .onChange(of: twoColumns, initial: true) { _, two in autoscroll.drawn(inTwoColumns: two) }
    }
}
