import SwiftUI

/// The one toast (the same on the three apps): what happened, just over the bar at the bottom, with what it means as its
/// icon and its edge (`AppToast.Tone`), and sometimes one thing to press. Never in capitals: it is a sentence.
struct ToastView: View {
    let toast: AppToast
    var action: ToastAction?

    private var tint: Color {
        switch toast.tone {
        case .good: BS.positive
        case .info: BS.accent
        case .bad: BS.warning
        }
    }

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: toast.symbol)
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(toast.text)
                .foregroundStyle(BS.ink)
                .fixedSize(horizontal: false, vertical: true)
            if let action {
                Spacer(minLength: 4)
                Button(action.title, action: action.run)
                    .buttonStyle(WordButtonStyle(tone: BS.accent))
                    .fixedSize()
            }
        }
        .font(.bsBody(15, .semibold))
        .padding(.horizontal, 16)
        .padding(.vertical, action == nil ? 12 : 2)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tint.opacity(0.4), lineWidth: 1))
        .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        .padding(.horizontal, 16)
        .accessibilityElement(children: action == nil ? .combine : .contain)
    }
}

struct ToastAction {
    let title: String
    let run: () -> Void
}

extension View {
    /// On a tab's whole content: the app's toast over its bar. Only the tab showing is seen.
    func toastLine() -> some View { modifier(ToastLine()) }
}

private struct ToastLine: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(MixPlayer.self) private var player: MixPlayer?
    @Environment(\.miniPlayerInTabBar) private var inTabBar

    /// The mix's card, where it floats over the page instead of riding on the tab bar.
    private var overCard: CGFloat { !inTabBar && player?.track != nil ? 72 : 0 }

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let toast = model.toast {
                    ToastView(toast: toast)
                        .frame(maxWidth: 520)
                        .padding(.bottom, 16 + overCard)
                        // What is under it can still be pressed.
                        .allowsHitTesting(false)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(Motion.move, value: model.toast)
    }
}
