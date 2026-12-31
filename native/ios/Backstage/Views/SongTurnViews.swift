import SwiftUI
import UIKit

// A set's songs side by side (ADR-0113): the page that follows the finger, the pan that takes it, and «‹ 2 de 5 ›» over it.

// MARK: The page

/// Where one song's page stands while two of them pass. Only this reads how far the finger went: the page itself, with all
/// its words, is not drawn again on every step.
struct TurningPage: ViewModifier {
    let turn: SongTurn
    let song: SongSeed

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("TurningPage")
        content
            .offset(x: turn.x(of: song))
            .accessibilityHidden(turn.front != song)
            .onAppear { turn.stands(song) }
    }
}

/// Cuts the pages at the sides of the screen they are in, and not above or below: a song's colours reach the top edge.
struct SidesOnly: Shape {
    var insets = EdgeInsets()

    func path(in rect: CGRect) -> Path {
        Path(CGRect(
            x: rect.minX - insets.leading, y: rect.minY - 2_000,
            width: rect.width + insets.leading + insets.trailing, height: rect.height + 4_000
        ))
    }
}

// MARK: The finger

/// The sideways pan of one song's page. UIKit's own and not a `DragGesture`: it has to say before it starts whether the
/// finger is its own, or it would hold the page's scroll and the system's way back.
///
/// - From the screen's left edge it never starts: that is the way back to the service.
/// - What slides sideways inside the page (the menu, a chart in plain text) keeps the finger until it reaches its end.
/// - A mix's timeline always keeps it (`keepsSwipes`).
@MainActor
final class SongSwipe: NSObject, UIGestureRecognizerDelegate {
    /// The system's way back starts here.
    private static let edge: CGFloat = 24

    var begins: (Int) -> Bool = { _ in false }
    var moves: (CGFloat) -> Void = { _ in }
    var ends: (_ travel: CGFloat, _ velocity: CGFloat) -> Void = { _, _ in }
    var cancels: () -> Void = {}

    private lazy var pan: UIPanGestureRecognizer = {
        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        return pan
    }()
    private weak var scroll: UIScrollView?

    func attach(to found: UIScrollView?) {
        guard found !== scroll else { return }
        scroll?.removeGestureRecognizer(pan)
        scroll = found
        found?.addGestureRecognizer(pan)
    }

    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        let travel = pan.translation(in: nil).x
        switch pan.state {
        case .began: pan.setTranslation(.zero, in: nil)
        case .changed: moves(travel)
        case .ended: ends(travel, pan.velocity(in: nil).x)
        case .cancelled, .failed: cancels()
        default: break
        }
    }

    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        guard let scroll, let window = scroll.window else { return false }
        let speed = pan.velocity(in: window)
        guard abs(speed.x) > abs(speed.y) else { return false }
        let now = pan.location(in: window)
        let moved = pan.translation(in: window)
        let start = CGPoint(x: now.x - moved.x, y: now.y - moved.y)
        guard start.x > window.safeAreaInsets.left + Self.edge, !SwipeKeeper.keeps(start, in: window) else { return false }
        let side = SongTurnMath.side(of: speed.x)
        return !Self.slides(under: start, in: scroll, side: side) && begins(side)
    }

    /// Whether something inside the page still has somewhere to go that way.
    private static func slides(under point: CGPoint, in scroll: UIScrollView, side: Int) -> Bool {
        var view = scroll.hitTest(scroll.convert(point, from: nil), with: nil)
        while let current = view, current !== scroll {
            if let inner = current as? UIScrollView {
                let left = -inner.adjustedContentInset.left
                let right = inner.contentSize.width + inner.adjustedContentInset.right - inner.bounds.width
                if right > left + 1, side > 0 ? inner.contentOffset.x < right - 1 : inner.contentOffset.x > left + 1 { return true }
            }
            view = current.superview
        }
        return false
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        other is UIScreenEdgePanGestureRecognizer
    }

    /// The page's scroll, and the system's pull that takes the whole page back, wait for this one to say no. It says it as
    /// soon as the finger moves.
    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        other is UIPanGestureRecognizer && !(other is UIScreenEdgePanGestureRecognizer)
    }
}

/// Placed inside the page's scroll: finds it and gives it the pan.
struct SongSwipeCatcher: UIViewRepresentable {
    let turn: SongTurn
    let song: SongSeed

    func makeCoordinator() -> SongSwipe { SongSwipe() }

    func makeUIView(context: Context) -> Anchor { Anchor(swipe: context.coordinator) }

    func updateUIView(_ view: Anchor, context: Context) {
        let swipe = context.coordinator
        swipe.begins = { [turn, song] in turn.begins(on: song, side: $0) }
        swipe.moves = { [turn] in turn.drag($0) }
        swipe.ends = { [turn] in turn.release($0, velocity: $1) }
        swipe.cancels = { [turn] in turn.cancel() }
    }

    final class Anchor: UIView {
        private let swipe: SongSwipe

        init(swipe: SongSwipe) {
            self.swipe = swipe
            super.init(frame: .zero)
            isUserInteractionEnabled = false
            backgroundColor = .clear
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            var view = window == nil ? nil : superview
            while let current = view, !(current is UIScrollView) { view = current.superview }
            swipe.attach(to: view as? UIScrollView)
        }
    }
}

/// Behind a control that is dragged sideways itself: a swipe that starts on it is never the page's.
private struct SwipeKeeper: UIViewRepresentable {
    private static let all = NSHashTable<UIView>.weakObjects()

    static func keeps(_ point: CGPoint, in window: UIWindow) -> Bool {
        all.allObjects.contains { $0.window === window && $0.convert($0.bounds, to: nil).contains(point) }
    }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        Self.all.add(view)
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {}
}

extension View {
    /// This control is dragged sideways: the song under the finger does not change.
    func keepsSwipes() -> some View { background(SwipeKeeper()) }
}

// MARK: The way without a swipe

/// Where a song stands in its set, and the way to the ones beside it.
struct SetSteps {
    let index: Int
    let songs: [SongSeed]
    let go: (Int) -> Void

    init?(_ song: SongSeed, go: @escaping (Int) -> Void) {
        guard let place = song.place, place.run.songs.count > 1 else { return nil }
        index = place.index
        songs = place.run.songs
        self.go = go
    }

    func beside(_ side: Int) -> SongSeed? { songs.indices.contains(index + side) ? songs[index + side] : nil }

    /// «Casa de luz, canción 3 de 5», as Atril says it.
    static func said(_ song: SongSeed) -> String {
        guard let place = song.place else { return song.shortTitle }
        return "\(song.shortTitle), canción \(place.index + 1) de \(place.run.songs.count)"
    }
}

/// «‹ 2 de 5 ›» between the page's buttons. It says that there are songs at the sides, and it stays still while they pass.
struct SetStepper: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let steps: SetSteps

    var body: some View {
        let _ = Fluidez.hit("SetStepper")
        HStack(spacing: 0) {
            arrow(-1, "chevron.left")
            Text(typeSize.isAccessibilitySize ? "\(steps.index + 1)/\(steps.songs.count)" : "\(steps.index + 1) de \(steps.songs.count)")
                .font(.bsBody(13, .semibold))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .lineLimit(1)
                .contentTransition(.opacity)
                .animation(Motion.fadeFast, value: steps.index)
                // Beyond this it would push «Editar» off a phone; it is said whole.
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                .fixedSize()
                .accessibilityLabel("Canción \(steps.index + 1) de \(steps.songs.count)")
                .accessibilityValue(steps.songs[steps.index].shortTitle)
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: steps.go(1)
                    case .decrement: steps.go(-1)
                    @unknown default: break
                    }
                }
            arrow(1, "chevron.right")
        }
        .frame(height: 40)
        .floatingGlass(in: Capsule())
        .frame(minHeight: 44)
    }

    private func arrow(_ side: Int, _ symbol: String) -> some View {
        let song = steps.beside(side)
        return Button { steps.go(side) } label: {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(song == nil)
        .accessibilityLabel(label(side, song))
    }

    private func label(_ side: Int, _ song: SongSeed?) -> String {
        guard let song else { return side > 0 ? "Es la última canción" : "Es la primera canción" }
        let key = song.playKey.map { ", tono \(Transpose.spoken($0))" } ?? ""
        return "\(side > 0 ? "Canción siguiente" : "Canción anterior"): \(song.shortTitle)\(key)"
    }
}

/// A page's buttons at both ends and something between them: in the middle of the screen, or as near it as they let it.
struct BarWithMiddle: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let least = sizes.map(\.width).reduce(0, +) + spacing * CGFloat(max(0, sizes.count - 1))
        return CGSize(width: proposal.width.map { $0.isFinite ? max($0, least) : least } ?? least, height: sizes.map(\.height).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count == 3 else { return }
        let widths = subviews.map { $0.sizeThatFits(.unspecified).width }
        let x = Self.middle(room: bounds.width, start: widths[0], middle: widths[1], end: widths[2], spacing: spacing)
        for (view, x) in zip(subviews, [0, x, bounds.width - widths[2]]) {
            view.place(at: CGPoint(x: bounds.minX + x, y: bounds.midY), anchor: .leading, proposal: .unspecified)
        }
    }

    static func middle(room: CGFloat, start: CGFloat, middle: CGFloat, end: CGFloat, spacing: CGFloat) -> CGFloat {
        max(start + spacing, min((room - middle) / 2, room - end - spacing - middle))
    }
}
