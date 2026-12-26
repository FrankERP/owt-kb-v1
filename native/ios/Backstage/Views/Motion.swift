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
    /// What a notice was about, outlined once: in with `base`, out with this.
    static let pulseOut = 0.4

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

    @MainActor static var reduced: Bool { UIAccessibility.isReduceMotionEnabled }
    @MainActor static var move: Animation? { reduced ? nil : curve(base) }
    @MainActor static var slide: Animation? { reduced ? nil : curve(slow) }
}
