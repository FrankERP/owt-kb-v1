import SwiftUI
import UIKit

// A set's songs side by side (ADR-0113): the pages that follow the finger, the pan that takes them, and «‹ 2 de 5 ›» over them.

// MARK: The pages

/// What a page of the strip has to know from outside: the screen's own surroundings, and whether it is the one on screen.
@MainActor
@Observable
final class SongPageSurroundings {
    var front: Bool
    /// How much of it is there (`SongDrawn`).
    var drawn: Int
    var room: EdgeInsets
    var values: EnvironmentValues

    init(front: Bool, drawn: Int, room: EdgeInsets, values: EnvironmentValues) {
        self.front = front
        self.drawn = drawn
        self.room = room
        self.values = values
    }
}

extension EnvironmentValues {
    /// False on a song that waits beside the one on screen: it is drawn, and nothing of it runs or answers.
    @Entry var songInFront = true
    /// How much of a song's page is there: a page that waits is built a piece at a time (`SongDrawn`).
    @Entry var songDrawn = SongDrawn.whole
}

/// A long song built in one go holds the phone for longer than a finger forgives. Its page is born with what a screen
/// shows, and what is farther down joins it step by step.
enum SongDrawn {
    /// The page as it is born beside another.
    static let first = 0
    /// Everything: a page opened by itself starts there.
    static let whole = 4

    /// How many of the words' lines are there.
    static func lines(_ drawn: Int) -> Int {
        switch drawn {
        case ..<1: 16
        case 1: 40
        default: .max
        }
    }

    /// What comes after the words: the mixes first, then the links and the days it was sung.
    static func mixes(_ drawn: Int) -> Bool { drawn >= 3 }
    static func rest(_ drawn: Int) -> Bool { drawn >= whole }
}

private struct SongStripPage<Content: View>: View {
    let around: SongPageSurroundings
    let content: Content

    var body: some View {
        let _ = Fluidez.hit("SongStripPage")
        content
            .safeAreaPadding(around.room)
            .environment(\.songInFront, around.front)
            .environment(\.songDrawn, around.drawn)
            // The keyboard asks for a page by this: a waiting one is nobody's.
            .environment(\.pageID, around.front ? around.values.pageID : nil)
            .environment(\.self, around.values)
    }
}

/// A set's songs in a strip, each page in its place, and the strip is what moves (ADR-0113). It is Core Animation's: a
/// drag moves one layer and a slide runs outside the app, so neither waits for a page being built or for an answer that
/// arrives. The songs beside the one on screen are built before anybody asks for them, while nothing moves.
struct SongStrip<Content: View>: UIViewControllerRepresentable {
    let turn: SongTurn
    /// What the bars over the page take of it.
    let room: EdgeInsets
    /// Reads what the phone keeps of a song, so its page is born with its words.
    let read: (SongSeed) async -> Void
    @ViewBuilder let page: (SongSeed) -> Content

    func makeUIViewController(context: Context) -> SongStripController<Content> {
        SongStripController(turn: turn, room: room, values: context.environment, read: read, page: page)
    }

    func updateUIViewController(_ controller: SongStripController<Content>, context: Context) {
        controller.take(room: room, values: context.environment)
    }
}

/// Its pages stand outside its own bounds, and they answer there.
private final class StripView: UIView {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { true }
}

final class SongStripController<Content: View>: UIViewController, SongTurnStage {
    private struct Page {
        let song: SongSeed
        let host: UIHostingController<SongStripPage<Content>>
        let around: SongPageSurroundings

        @MainActor var isWhole: Bool { around.drawn >= SongDrawn.whole }
    }

    private let turn: SongTurn
    private let read: (SongSeed) async -> Void
    private let page: (SongSeed) -> Content
    private var room: EdgeInsets
    private var values: EnvironmentValues
    private let strip = StripView()
    private let swipe = SongSwipe()
    /// By their place in the set.
    private var pages: [Int: Page] = [:]
    private var preparing: Task<Void, Never>?
    /// Where the strip was left, or is sliding to.
    private var target: CGFloat = 0
    /// Where UIKit knows the strip to stand: its last place at rest.
    private var stand: CGFloat = 0
    /// The page has arrived: while it still opens nothing else is built.
    private var arrived = false

    init(turn: SongTurn, room: EdgeInsets, values: EnvironmentValues, read: @escaping (SongSeed) async -> Void, page: @escaping (SongSeed) -> Content) {
        self.turn = turn
        self.room = room
        self.values = values
        self.read = read
        self.page = page
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    deinit { preparing?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.clipsToBounds = true
        view.addSubview(strip)
        turn.stage = self
        swipe.begins = { [turn] in turn.begins(side: $0) }
        swipe.moves = { [turn] in turn.drag($0) }
        swipe.ends = { [turn] in turn.release($0, velocity: $1) }
        swipe.cancels = { [turn] in turn.cancel() }
        swipe.attach(to: view)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        arrived = true
        rested()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        arrived = false
        preparing?.cancel()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard view.bounds.width > 0, strip.bounds.size != view.bounds.size else { return }
        turn.width = view.bounds.width
        strip.bounds = CGRect(origin: .zero, size: view.bounds.size)
        strip.center = CGPoint(x: view.bounds.midX + stand, y: view.bounds.midY)
        // Its first size, or the screen turned: whatever was passing is there, and only the song on screen is laid out for
        // every size on the way.
        turn.finish()
        clear(but: [turn.front])
        for (place, page) in pages { page.host.view.frame = frame(at: place) }
    }

    func take(room: EdgeInsets, values: EnvironmentValues) {
        self.values = values
        let moved = self.room != room
        self.room = room
        for page in pages.values {
            page.around.values = values
            if moved { page.around.room = room }
        }
    }

    // MARK: The pages

    private func place(of song: SongSeed) -> Int { song.place?.index ?? 0 }

    private func frame(at place: Int) -> CGRect {
        CGRect(x: CGFloat(place) * turn.step, y: 0, width: view.bounds.width, height: view.bounds.height)
    }

    /// The page of a song, built if it was not. The same place in another set is another song.
    private func build(_ song: SongSeed, drawn: Int) {
        let place = place(of: song)
        if let page = pages[place] {
            if page.song == song { return }
            remove(place)
        }
        let around = SongPageSurroundings(front: song == turn.front, drawn: drawn, room: room, values: values)
        let host = UIHostingController(rootView: SongStripPage(around: around, content: page(song)))
        // The page's own bars and the screen's are `room`: UIKit's count would add them twice, and change as it moves.
        host.safeAreaRegions = []
        host.view.backgroundColor = .clear
        addChild(host)
        strip.addSubview(host.view)
        host.view.frame = frame(at: place)
        host.didMove(toParent: self)
        host.view.layoutIfNeeded()
        host.view.accessibilityElementsHidden = !around.front
        pages[place] = Page(song: song, host: host, around: around)
    }

    /// The next piece of a page that is still being built.
    private func grow(_ page: Page) {
        page.around.drawn += 1
        page.host.view.layoutIfNeeded()
    }

    private func remove(_ place: Int) {
        guard let page = pages.removeValue(forKey: place) else { return }
        page.host.willMove(toParent: nil)
        page.host.view.removeFromSuperview()
        page.host.removeFromParent()
    }

    /// The song in front says so; the others only wait.
    func turned() {
        for page in pages.values {
            let front = page.song == turn.front
            if page.around.front != front { page.around.front = front }
            page.host.view.accessibilityElementsHidden = !front
        }
    }

    func rested() {
        // Before it has a size there is nothing to lay out.
        guard isViewLoaded, turn.width > 0 else { return }
        build(turn.front, drawn: SongDrawn.whole)
        stop()
        turned()
        for page in pages.values {
            let front = page.song == turn.front
            let scroll = Self.scroll(in: page.host.view)
            // A tap on the clock is for the one on screen.
            scroll?.scrollsToTop = front
            if front, let scroll { lead(scroll) }
        }
        prepare(after: .milliseconds(120))
    }

    /// The page's own scroll, not one that slides inside it.
    private static func scroll(in view: UIView) -> UIScrollView? {
        var next = [view]
        while !next.isEmpty {
            let view = next.removeFirst()
            if let scroll = view as? UIScrollView { return scroll }
            next += view.subviews
        }
        return nil
    }

    /// The tab bar makes room as this one goes down.
    private func lead(_ scroll: UIScrollView) {
        var controller: UIViewController? = self
        while let current = controller, !(current is UINavigationController), !(current is UITabBarController) {
            current.setContentScrollView(scroll, for: [.top, .bottom])
            controller = current.parent
        }
    }

    /// Finishes the song on screen, then builds what stands beside it, a piece at a time and never under a finger;
    /// whatever is farther goes. So a swipe finds its page there.
    private func prepare(after wait: Duration) {
        preparing?.cancel()
        guard arrived else { return }
        preparing = Task { [weak self] in
            try? await Task.sleep(for: wait)
            while !Task.isCancelled {
                guard let self, self.view.window != nil else { return }
                let heading = self.turn.heading
                let wanted = [heading.neighbour(1), heading.neighbour(-1)].compactMap { $0 }
                if let page = self.page(of: heading), !page.isWhole {
                    // Somebody is about to read it: only a finger that passes songs goes first.
                    if !self.turn.held { self.grow(page) }
                } else if let song = wanted.first(where: { self.page(of: $0)?.isWhole != true }) {
                    let page = self.page(of: song)
                    if page == nil { await self.read(song) }
                    if Task.isCancelled { return }
                    if self.isQuiet, heading == self.turn.heading {
                        if let page { self.grow(page) } else { self.build(song, drawn: SongDrawn.first) }
                    }
                } else if self.turn.atRest {
                    self.clear(but: [heading] + wanted)
                    return
                }
                // A few frames for whoever touches the screen meanwhile.
                try? await Task.sleep(for: .milliseconds(50))
            }
        }
    }

    private func page(of song: SongSeed) -> Page? {
        pages[place(of: song)].flatMap { $0.song == song ? $0 : nil }
    }

    /// A slide goes on by itself while a page is built; a finger, or words still moving, would feel it.
    private var isQuiet: Bool {
        guard !turn.held, let page = page(of: turn.heading) else { return false }
        return Self.scroll(in: page.host.view).map { !($0.isTracking || $0.isDragging || $0.isDecelerating) } ?? true
    }

    private func clear(but songs: [SongSeed]) {
        let kept = Set(songs.map { place(of: $0) })
        for place in pages.keys where !kept.contains(place) { remove(place) }
    }

    // MARK: Moving

    private var rest: CGFloat { -CGFloat(place(of: turn.front)) * turn.step }

    var seen: CGFloat {
        guard strip.layer.animation(forKey: "slide") != nil, let now = strip.layer.presentation() else { return target - rest }
        let left = now.position.x - view.bounds.midX + now.affineTransform().tx - rest
        // What is left of a slide that nobody can see any more.
        return abs(left) < 0.5 ? 0 : left
    }

    /// Nobody had time to build it: what a screen shows is enough to start.
    func ready(_ song: SongSeed) { build(song, drawn: SongDrawn.first) }

    func place(_ offset: CGFloat) {
        let there = rest + offset
        // On its way to this very place: the last of the slide is left to end by itself.
        if strip.layer.animation(forKey: "slide") != nil, abs(there - target) < 0.01, turn.atRest { return }
        strip.layer.removeAnimation(forKey: "slide")
        move(to: there)
    }

    private func move(to there: CGFloat) {
        target = there
        // The layer's and not the view's: told that a view moved, UIKit works out the place of everything inside it, on
        // every step of the finger.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        strip.layer.transform = CATransform3DMakeTranslation(there - stand, 0, 0)
        CATransaction.commit()
    }

    /// The strip stays here: now UIKit is told, once. What a page holds has to know its place on the screen, for a finger,
    /// for a menu that opens from it and for VoiceOver.
    private func stop() {
        guard turn.atRest, stand != target else { return }
        stand = target
        UIView.performWithoutAnimation { strip.center.x = view.bounds.midX + stand }
        move(to: target)
    }

    func slide(to offset: CGFloat, velocity: CGFloat, seconds: Double, done: @escaping () -> Void) {
        let from = rest + seen
        let there = rest + offset
        strip.layer.removeAnimation(forKey: "slide")
        move(to: there)
        guard abs(there - from) > 0.5 else { return done() }
        // With no bounce, and at the finger's pace: a page thrown fast arrives fast.
        let spring = CASpringAnimation(perceptualDuration: seconds, bounce: 0)
        spring.keyPath = "transform.translation.x"
        // On top of where the strip already stands, so `stop` does not disturb the last of it.
        spring.isAdditive = true
        spring.fromValue = from - there
        spring.toValue = 0
        // Faster than this it would run past its place.
        spring.initialVelocity = max(0, min(velocity / (there - from), 2 * .pi / seconds * 0.95))
        spring.duration = spring.settlingDuration
        spring.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        strip.layer.add(spring, forKey: "slide")
        prepare(after: .milliseconds(30))
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: done)
    }

    func fade(_ change: @escaping () -> Void) {
        UIView.transition(with: view, duration: Motion.base, options: .transitionCrossDissolve, animations: change)
    }
}

// MARK: The finger

/// The sideways pan of a set's pages. UIKit's own and not a `DragGesture`: it has to say before it starts whether the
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

    func attach(to pages: UIView) { pages.addGestureRecognizer(pan) }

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
        guard let pages = pan.view, let window = pages.window else { return false }
        let speed = pan.velocity(in: window)
        guard abs(speed.x) > abs(speed.y) else { return false }
        let now = pan.location(in: window)
        let moved = pan.translation(in: window)
        let start = CGPoint(x: now.x - moved.x, y: now.y - moved.y)
        guard start.x > window.safeAreaInsets.left + Self.edge, !SwipeKeeper.keeps(start, in: window) else { return false }
        let side = SongTurnMath.side(of: speed.x)
        return !Self.slides(under: start, in: pages, side: side) && begins(side)
    }

    /// Whether something inside the page still has somewhere to go that way.
    private static func slides(under point: CGPoint, in pages: UIView, side: Int) -> Bool {
        var view = pages.hitTest(pages.convert(point, from: nil), with: nil)
        while let current = view, current !== pages {
            if let inner = current as? UIScrollView {
                let left = -inner.adjustedContentInset.left
                let right = inner.contentSize.width + inner.adjustedContentInset.right - inner.bounds.width
                if inner.contentSize.width > inner.bounds.width + 1, right > left + 1, side > 0 ? inner.contentOffset.x < right - 1 : inner.contentOffset.x > left + 1 { return true }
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
