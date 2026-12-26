import SwiftUI

/// What the phone may say to the finger, and the only four things it says (the same on Android). Nothing for navigating,
/// scrolling or reading again. `sensoryFeedback` keeps the system's own switch, and an iPad or a Mac says nothing.
enum Haptic {
    /// One value picked among several: a segment, a key, a filter, a row passing over another.
    case pick
    /// Something switched on or off, or lifted.
    case toggle
    /// It is done, and the server said so. Never on the press.
    case done
    /// It was refused, it failed, or what comes next deletes.
    case warn

    fileprivate var feedback: SensoryFeedback {
        switch self {
        case .pick: .selection
        case .toggle: .impact(weight: .light)
        case .done: .success
        case .warn: .warning
        }
    }
}

extension View {
    func haptic<T: Equatable>(_ kind: Haptic, trigger: T) -> some View {
        sensoryFeedback(kind.feedback, trigger: trigger)
    }

    /// Only when `when` says so of the change: a value that may also go back.
    func haptic<T: Equatable>(_ kind: Haptic, trigger: T, when: @escaping (T, T) -> Bool) -> some View {
        sensoryFeedback(kind.feedback, trigger: trigger, condition: when)
    }
}
