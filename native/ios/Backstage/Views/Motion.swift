import SwiftUI
import UIKit

/// The web's motion tokens (docs/MOTION.md): the same four times and the same curve on the three apps. Nothing here or
/// in a screen writes its own duration (`MotionTests`).
///
/// A colour, an opacity or a swap of content is a `fade` and stays under Reduce Motion: it does not make anyone dizzy.
/// Whatever changes place or size is a `move` (rows, small reveals) or a `slide` (panels, folds, tabs), and under Reduce
/// Motion it is simply already there.
enum Motion {
    /// A press going in, a focus ring.
    static let fast = 0.12
    /// A press coming out, small reveals.
    static let base = 0.20
    /// Panels, folds, a segment's highlight.
    static let slow = 0.32
    /// A screen arriving.
    static let reveal = 0.48
    /// One pass of the light over what is loading.
    static let shimmer = 1.6
    /// «Mantén para borrar»: how long the finger stays.
    static let hold = 1.0
    /// The light over «Aprobada», once.
    static let shine = 0.6
    /// The light around the next service's card, once (`litOnce`; the web's `brand-lit-pass`).
    static let lit = 0.9
    /// How long that light takes to come out of nowhere, and to go back: the web's first and last tenth.
    static let litEdge = 0.09
    /// What a notice was about, outlined once: in with `base`, out with this.
    static let pulseOut = 0.4
    /// Between one card and the next as a page arrives; from the seventh on they come together, so nobody waits.
    static let stagger = 0.04
    static let staggered = 6
    /// How far below its place a card starts (`--motion-rise`).
    static let rise: CGFloat = 8

    /// What is left of the way in when the finger lifts after `held`: a press is always seen going in.
    static func pressLeft(after held: Duration) -> Duration { max(.zero, Duration.seconds(fast) - held) }

    /// `--ease-out`: every enter.
    static func curve(_ seconds: Double) -> Animation { .timingCurve(0.22, 1, 0.36, 1, duration: seconds) }
    /// `--ease-in-out`: one pass of light, in and out of nowhere.
    static func pass(_ seconds: Double) -> Animation { .timingCurve(0.65, 0, 0.35, 1, duration: seconds) }
    /// `--ease-in`: every exit.
    static func leaving(_ seconds: Double) -> Animation { .timingCurve(0.4, 0, 1, 1, duration: seconds) }

    static let fadeFast = curve(fast)
    static let fade = curve(base)
    /// Back to the start once what faded in `fast` can no longer be seen.
    static let unseen = leaving(0.01).delay(fast)
    /// The web's `SPRINGS.pop` (stiffness 520, damping 30): a count that arrives. The only spring of the app's own.
    static let spring = Animation.spring(response: 0.28, dampingFraction: 0.66)

    /// How long the card at `index` waits for its turn.
    static func turn(_ index: Int) -> Double { Double(min(max(index, 0), staggered)) * stagger }

    /// The one decision about Reduce Motion: no animation, so what would move is already there.
    static func unless(_ still: Bool, _ animation: Animation) -> Animation? { still ? nil : animation }

    @MainActor static var reduced: Bool { UIAccessibility.isReduceMotionEnabled }
    @MainActor static var move: Animation? { unless(reduced, curve(base)) }
    @MainActor static var slide: Animation? { unless(reduced, curve(slow)) }
    @MainActor static var pop: Animation? { unless(reduced, spring) }
    @MainActor static func arriving(_ index: Int) -> Animation? { unless(reduced, curve(base).delay(turn(index))) }

    /// What may only show once something else is out of its place: a field's example, after its label.
    @MainActor static var afterMove: Animation? { unless(reduced, fadeFast.delay(base)) }
    /// A song of the list: one that goes is gone at once (as on Android), or the ones that stay would pass over it.
    static let row: AnyTransition = .asymmetric(insertion: .opacity, removal: .opacity.animation(leaving(0.01)))

    /// A count on a button: in with `pop`, out with no bounce.
    @MainActor static var counted: AnyTransition {
        guard !reduced else { return .identity }
        return .asymmetric(
            insertion: .scale(scale: 0.6).combined(with: .opacity),
            removal: .scale(scale: 0.8).combined(with: .opacity).animation(leaving(fast))
        )
    }
}
