import SwiftUI

// The button that saves carries what happens to the save: its own words, then progress, then «Guardado» with a check
// for a moment. The screens decide when: `done` only after the server's answer, never on the press.

enum SaveStage: Equatable {
    case idle, working, done
}

enum SaveMoment {
    /// How long «Guardado» stays before the button (or the screen) moves on.
    static let hold: Duration = .milliseconds(1500)
}

/// The label of a button that saves, inside whatever style the button wears.
struct SaveButtonLabel: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let title: String
    var systemImage: String?
    var working = "Guardando…"
    var done = "Guardado"
    /// The spinner's colour: the label's own, which each style picks.
    var tint: Color = BS.base
    let stage: SaveStage

    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                switch stage {
                case .idle:
                    if let systemImage { Image(systemName: systemImage) }
                case .working:
                    ProgressView().tint(tint)
                case .done:
                    Image(systemName: "checkmark")
                }
                Text(words)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            .id(stage)
            .transition(.opacity)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: stage)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(words)
        .onChange(of: stage) { _, now in
            if now == .done { AccessibilityNotification.Announcement(done).post() }
        }
    }

    private var words: String {
        switch stage {
        case .idle: title
        case .working: working
        case .done: done
        }
    }
}
