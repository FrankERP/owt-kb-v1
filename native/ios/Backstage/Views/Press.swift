import SwiftUI

/// The one press of the app: whatever is touched sinks a little, in fast and out slower, and never fades. A button by
/// 3 %, a card or a wide row by half of that, which moves its edges about the same. Under Reduce Motion it dims a little
/// instead. The styles below (and each button style of a screen) put it on; no call adds it by hand.
struct PressFeel: ViewModifier {
    enum Depth {
        case button, card
        /// A row as wide as a card sinks like one: for the styles used on both.
        case byWidth
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let pressed: Bool
    let depth: Depth

    func body(content: Content) -> some View {
        content
            .modifier(PressSink(amount: pressed && !reduceMotion ? 1 : 0, depth: depth))
            .opacity(pressed && reduceMotion ? 0.8 : 1)
            .animation(Motion.curve(pressed ? Motion.fast : Motion.base), value: pressed)
    }
}

private struct PressSink: GeometryEffect {
    /// 0 at rest, 1 all the way in.
    var amount: CGFloat
    let depth: PressFeel.Depth

    /// Wider than this is a row or a card: no small button of the app gets there.
    private static let wide: CGFloat = 240

    var animatableData: CGFloat {
        get { amount }
        set { amount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let card = switch depth {
        case .button: false
        case .card: true
        case .byWidth: size.width > Self.wide
        }
        let scale = 1 - (card ? 0.015 : 0.03) * amount
        return ProjectionTransform(
            CGAffineTransform(translationX: size.width / 2, y: size.height / 2)
                .scaledBy(x: scale, y: scale)
                .translatedBy(x: -size.width / 2, y: -size.height / 2)
        )
    }
}

extension View {
    /// Touched `by` points beyond what it draws on every side, moving nothing around it.
    func reach(_ by: CGFloat) -> some View {
        padding(by).contentShape(Rectangle()).padding(-by)
    }

    func pressFeel(_ pressed: Bool, _ depth: PressFeel.Depth = .button) -> some View {
        modifier(PressFeel(pressed: pressed, depth: depth))
    }
}

/// The label as it is, only sinking: what `.plain` was here. `dims`: a glyph with no other way to say it is off.
struct PressStyle: ButtonStyle {
    var dims = false

    func makeBody(configuration: Configuration) -> some View {
        PressLabel(dims: dims, configuration: configuration)
    }

    private struct PressLabel: View {
        @Environment(\.isEnabled) private var isEnabled
        let dims: Bool
        let configuration: ButtonStyleConfiguration

        var body: some View {
            configuration.label
                .opacity(dims && !isEnabled ? 0.35 : 1)
                .pressFeel(configuration.isPressed, .byWidth)
        }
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
        WordLabel(tone: tone, configuration: configuration)
    }

    private struct WordLabel: View {
        @Environment(\.isEnabled) private var isEnabled
        let tone: Color?
        let configuration: ButtonStyleConfiguration

        var body: some View {
            Group {
                if let tone { configuration.label.foregroundStyle(tone) } else { configuration.label }
            }
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(isEnabled ? 1 : 0.5)
            .pressFeel(configuration.isPressed)
        }
    }
}
