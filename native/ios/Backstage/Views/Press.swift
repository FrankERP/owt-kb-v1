import SwiftUI

/// The one press of the app: whatever is touched sinks a little, in fast and out slower, and never fades. A button by
/// 3 %, a card or anything as wide as one by half of that, which moves its edges about the same. Under Reduce Motion it
/// dims a little instead. What is disabled is at half, all of it. The styles below (and each button style of a screen) put
/// it on; no call adds either by hand.
struct PressFeel: ViewModifier {
    enum Depth {
        case button, card
        /// For the styles used on both: the outline under a pointer is a card's when it is as wide as one.
        case byWidth

        /// Wider than 240 is a row, a card or a main button: no small button of the app gets there.
        private static let wide: CGFloat = 240

        /// How much it sinks.
        func sink(width: CGFloat) -> CGFloat {
            self == .card || width > Self.wide ? 0.015 : 0.03
        }

        /// The outline under a pointer: a card's corners, or a capsule.
        func isCard(width: CGFloat) -> Bool {
            switch self {
            case .button: false
            case .card: true
            case .byWidth: width > Self.wide
            }
        }
    }

    /// What is disabled, the same on the three apps.
    static let off = 0.5

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.staysBright) private var staysBright
    let pressed: Bool
    let depth: Depth
    /// A quick tap lifts before the sink is seen: it stays in until its 120 ms have passed.
    @State private var held = false
    @State private var pressedAt = ContinuousClock.now
    @State private var release: Task<Void, Never>?

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("PressFeel")
        let sunk = pressed || held
        content
            .modifier(HoverFeel(depth: depth))
            .modifier(PressSink(amount: sunk && !reduceMotion ? 1 : 0, depth: depth))
            .opacity(sunk && reduceMotion ? 0.8 : 1)
            .animation(Motion.curve(sunk ? Motion.fast : Motion.base), value: sunk)
            .opacity(isEnabled || staysBright ? 1 : Self.off)
            .onChange(of: pressed) { _, now in
                release?.cancel()
                if now {
                    held = true
                    pressedAt = .now
                } else {
                    letGo(after: Motion.pressLeft(after: pressedAt.duration(to: .now)))
                }
            }
    }

    private func letGo(after left: Duration) {
        guard left > .zero else {
            held = false
            return
        }
        release = Task { @MainActor in
            try? await Task.sleep(for: left)
            if !Task.isCancelled { held = false }
        }
    }
}

private struct PressSink: GeometryEffect {
    /// 0 at rest, 1 all the way in.
    var amount: CGFloat
    let depth: PressFeel.Depth

    var animatableData: CGFloat {
        get { amount }
        set { amount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let scale = 1 - depth.sink(width: size.width) * amount
        return ProjectionTransform(
            CGAffineTransform(translationX: size.width / 2, y: size.height / 2)
                .scaledBy(x: scale, y: scale)
                .translatedBy(x: -size.width / 2, y: -size.height / 2)
        )
    }
}

/// A pointer over something that can be pressed (an iPad with a trackpad, the Mac): the system's own highlight on the
/// iPad, a light wash on the Mac, where that one does nothing. Never on what is disabled. An iPhone has no pointer, and
/// there the highlight is left out: it cost every row of a list its share of work while scrolling.
private struct HoverFeel: ViewModifier {
    @Environment(\.isEnabled) private var isEnabled
    let depth: PressFeel.Depth
    #if targetEnvironment(macCatalyst)
    @State private var over = false
    #else
    private static let pointer = UIDevice.current.userInterfaceIdiom != .phone
    #endif

    @ViewBuilder
    func body(content: Content) -> some View {
        let _ = Fluidez.hit("HoverFeel")
        #if targetEnvironment(macCatalyst)
        content
            .overlay {
                HoverShape(depth: depth)
                    .fill(BS.ink.opacity(over && isEnabled ? 0.07 : 0))
                    .animation(Motion.fadeFast, value: over)
                    .allowsHitTesting(false)
            }
            .onHover { over = $0 }
        #else
        if Self.pointer {
            content
                .contentShape(.hoverEffect, HoverShape(depth: depth))
                .hoverEffect(.highlight, isEnabled: isEnabled)
        } else {
            content
        }
        #endif
    }
}

/// The outline of what is under the pointer: a card's corners, or a capsule (a circle, on a round glyph).
private struct HoverShape: Shape {
    let depth: PressFeel.Depth

    func path(in rect: CGRect) -> Path {
        depth.isCard(width: rect.width)
            ? RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).path(in: rect)
            : Capsule().path(in: rect)
    }
}

extension EnvironmentValues {
    @Entry var staysBright = false
}

extension View {
    /// After `.disabled`: it cannot be pressed and does not look it, because it is working (its own progress is in it), or
    /// because it is something to read that only sometimes opens.
    func staysBright(_ on: Bool = true) -> some View { environment(\.staysBright, on) }

    /// Touched `by` points beyond what it draws on every side, moving nothing around it. `sides`: less to the left and
    /// right, where another one is close.
    func reach(_ by: CGFloat, sides: CGFloat? = nil) -> some View {
        padding(.vertical, by)
            .padding(.horizontal, sides ?? by)
            .contentShape(Rectangle())
            .padding(.vertical, -by)
            .padding(.horizontal, -(sides ?? by))
    }

    func pressFeel(_ pressed: Bool, _ depth: PressFeel.Depth = .button) -> some View {
        modifier(PressFeel(pressed: pressed, depth: depth))
    }
}

/// The label as it is, only sinking: what `.plain` was here.
struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.pressFeel(configuration.isPressed, .byWidth)
    }
}

/// A card or a row that opens something.
struct CardPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.pressFeel(configuration.isPressed, .card)
    }
}

/// A button that is only words («Intentar de nuevo», «Cancelar»): 44 pt to touch, whatever the words measure. With no
/// tone it takes the colour around it.
struct WordButtonStyle: ButtonStyle {
    var tone: Color?

    func makeBody(configuration: Configuration) -> some View {
        Group {
            if let tone { configuration.label.foregroundStyle(tone) } else { configuration.label }
        }
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .pressFeel(configuration.isPressed)
    }
}
