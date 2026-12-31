import SwiftUI

// What a screen does by itself as it arrives or scrolls, once: its cards come in one after another, the light goes round
// the next service, the big title leaves under the bar. None of it answers a tap, so all of it plays only inside the app
// (`entrancesPlay`): anything else that draws a screen, a test above all, gets it finished.

extension EnvironmentValues {
    /// Set by `MainTabs`. False everywhere else, so a forgotten place shows its cards instead of hiding them.
    @Entry var entrancesPlay: Bool = false
}

/// What already made its entrance since the app opened: coming back to a tab, a refresh or a filter does not repeat it.
struct SeenOnce {
    private var keys: Set<String> = []

    /// True the first time only.
    mutating func first(_ key: String) -> Bool { keys.insert(key).inserted }

    @MainActor static var arrived = SeenOnce()
    @MainActor static var lit = SeenOnce()
}

/// When each page first had a card to show. The cards of that moment come in one after another; one a wide screen's grid
/// builds later, as someone scrolls to it, does not wait its turn, or a quick scroll would run into empty places.
struct PageOpening {
    /// Longer than the last turn, shorter than a hand takes to get to the next row.
    static let lasts: TimeInterval = 0.4
    private var began: [String: Date] = [:]

    mutating func isOpening(_ page: String, now: Date = .now) -> Bool {
        let start = began[page] ?? now
        began[page] = start
        return now.timeIntervalSince(start) < Self.lasts
    }

    @MainActor static var shared = PageOpening()
}

extension View {
    /// A card of a page that opens: it rises into place after the ones before it, the first time it is there. For cards,
    /// never for the rows of a list.
    func arrives(_ index: Int, key: String, on page: String) -> some View { modifier(Arrives(index: index, key: key, page: page)) }

    /// One light around the edge of the card. It means «this is the next one», so it is for the next service of Inicio and
    /// the next meeting of Jóvenes and nothing else (`MotionTests`).
    func litOnce(key: String) -> some View { modifier(LitOnce(key: key)) }

    /// A tab's big title shrinks and fades as it goes under the bar, tied to the finger.
    func leavesUnderBar() -> some View { modifier(LeavesUnderBar()) }
}

/// A long page built a few cards at a time, from the top: what is on screen in the first frame, the rest in the ones that
/// follow, so the page is there when the tab is touched. Not lazy: once built, a card is there and scrolling costs nothing
/// (ADR-0114). `content` is given how many of its `total` cards to build. Outside the app it is all there at once.
struct Gradually<Content: View>: View {
    /// What fills the screen: a phone's, or a taller and wider one's.
    static var step: Int { UIDevice.current.userInterfaceIdiom == .phone ? 4 : 10 }
    @Environment(\.entrancesPlay) private var plays
    let total: Int
    @ViewBuilder let content: (Int) -> Content
    @State private var built = Self.step

    var body: some View {
        let _ = Fluidez.hit("Gradually")
        // One view, whatever it holds, so there is one task and not one for each card.
        VStack(alignment: .leading, spacing: 0) { content(plays ? built : .max) }
            .task(id: total) {
                while built < total {
                    // A frame or two between one piece and the next, for the finger and for what is moving.
                    try? await Task.sleep(for: .milliseconds(24))
                    if Task.isCancelled { return }
                    built += Self.step
                }
                // Whole from here on: a card that comes later is simply there.
                if total > 0 { built = .max }
            }
    }
}

private struct Arrives: ViewModifier {
    @Environment(\.entrancesPlay) private var plays
    let index: Int
    let key: String
    let page: String
    @State private var here = false

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("Arrives")
        let there = here || !plays
        content
            .opacity(there ? 1 : 0)
            .offset(y: there ? 0 : Motion.rise)
            .onAppear { arrive() }
    }

    private func arrive() {
        guard plays, !here else { return }
        let turn = PageOpening.shared.isOpening(page) ? index : 0
        let animation = SeenOnce.arrived.first(key) ? Motion.arriving(turn) : nil
        withAnimation(animation) { here = true }
    }
}

private struct LeavesUnderBar: ViewModifier {
    @Environment(\.entrancesPlay) private var plays

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("LeavesUnderBar")
        let still = !plays || Motion.reduced
        content.scrollTransition(.interactive, axis: .vertical) { title, phase in
            // Never all the way to nothing: VoiceOver skips what is at zero, and this is the page's heading.
            title
                .scaleEffect(!still && phase == .topLeading ? 0.9 : 1, anchor: .leading)
                .opacity(!still && phase == .topLeading ? 0.05 : 1)
        }
    }
}

private struct LitOnce: ViewModifier {
    @Environment(\.entrancesPlay) private var plays
    /// Another ministry's page stays built behind the one showing: its light waits until someone can see it.
    @Environment(\.ministryShowing) private var ministryShowing
    let key: String
    @State private var running = false
    @State private var turn: Double = -1
    @State private var light: Double = 0

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("LitOnce")
        content
            .overlay {
                if running {
                    LitEdge(turn: turn)
                        .opacity(light)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .task(id: plays && ministryShowing ? key : nil) { await pass() }
    }

    private func pass() async {
        guard plays, ministryShowing else { return }
        // After the card itself has arrived. Leaving before then costs nothing: it plays the next time.
        try? await Task.sleep(for: .seconds(Motion.reveal))
        guard !Task.isCancelled, !Motion.reduced, SeenOnce.lit.first(key) else { return }
        turn = -1
        light = 0
        running = true
        // One frame with the light at its start, so it goes round instead of appearing at the end.
        try? await Task.sleep(for: .milliseconds(30))
        withAnimation(Motion.pass(Motion.lit)) { turn = 0 }
        withAnimation(Motion.curve(Motion.litEdge)) { light = 1 }
        try? await Task.sleep(for: .seconds(Motion.lit - Motion.litEdge))
        withAnimation(Motion.leaving(Motion.litEdge)) { light = 0 }
        try? await Task.sleep(for: .seconds(Motion.litEdge))
        running = false
    }
}

/// The light at one point of its way round: `turn` from -1 to 0, clockwise from the top (the web's `conic-gradient`). It
/// draws only the card's own hairline, so nothing under it is covered.
struct LitEdge: View, Animatable {
    var turn: Double

    var animatableData: Double {
        get { turn }
        set { turn = newValue }
    }

    private static let stops: [Gradient.Stop] = [
        .init(color: BS.accent.opacity(0), location: 0),
        .init(color: BS.accent.opacity(0), location: 0.78),
        .init(color: BS.accent.opacity(0.9), location: 0.92),
        .init(color: BS.accent.opacity(0), location: 1),
    ]

    var body: some View {
        let _ = Fluidez.hit("LitEdge")
        RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
            .strokeBorder(
                AngularGradient(stops: Self.stops, center: .center, angle: .degrees(360 * turn - 90)),
                lineWidth: 1
            )
    }
}
