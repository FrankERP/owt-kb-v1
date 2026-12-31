import Observation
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
        let _ = Fluidez.hit("ToastView")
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

/// Where a toast is drawn, there being one or not: the same entrance and the same distance everywhere, 16 over whatever
/// holds it.
struct ToastSlot: View {
    let toast: AppToast?
    var action: ToastAction?

    var body: some View {
        let _ = Fluidez.hit("ToastSlot")
        ZStack(alignment: .bottom) {
            if let toast {
                ToastView(toast: toast, action: action)
                    .frame(maxWidth: 520)
                    .padding(.bottom, 16)
                    .transition(AnyTransition.toast)
            }
        }
        .animation(Motion.fade, value: toast)
    }
}

extension AnyTransition {
    /// It rises 8 as it appears and only fades as it goes. Under Reduce Motion it does not rise.
    @MainActor static var toast: AnyTransition {
        let rise = Motion.reduced ? AnyTransition.opacity : AnyTransition.offset(y: 8).combined(with: .opacity)
        return .asymmetric(
            insertion: rise.animation(Motion.fade),
            removal: AnyTransition.opacity.animation(Motion.leaving(Motion.fast))
        )
    }
}

/// How much of a tab's bottom edge its bars take: what the page showing has there («Guardar»), and the mix's card. Each
/// says its own height (`liftsToast`), so a toast sits over their buttons and never on them.
@Observable
final class ToastRoom {
    private var bars: [UUID: CGFloat] = [:]

    var lift: CGFloat { bars.values.reduce(0, +) }

    /// Nil when the bar goes, or its page does.
    func set(_ height: CGFloat?, for bar: UUID) {
        if bars[bar] != height { bars[bar] = height }
    }
}

extension View {
    /// On a tab's whole content: the app's toast over its bar. Only the tab showing is seen.
    func toastLine() -> some View { modifier(ToastLine()) }

    /// On whatever a page of a tab fixes to its bottom edge (`safeAreaInset`). Not in a sheet: the toast is behind it.
    func liftsToast() -> some View { modifier(ToastLift()) }
}

private struct ToastLine: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var room = ToastRoom()

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ToastLine")
        content
            .environment(room)
            .overlay(alignment: .bottom) {
                ToastSlot(toast: model.toast)
                    .padding(.bottom, room.lift)
                    .animation(Motion.move, value: room.lift)
                    // What is under it can still be pressed.
                    .allowsHitTesting(false)
            }
    }
}

private struct ToastLift: ViewModifier {
    @Environment(ToastRoom.self) private var room: ToastRoom?
    @State private var bar = UUID()
    @State private var height: CGFloat = 0
    /// A page under another keeps its bar, which is not at this edge meanwhile.
    @State private var showing = false

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ToastLift")
        // One view whatever the bar changes into, so it appears once and goes once.
        VStack(spacing: 0) { content }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { now in
                height = now
                if showing { room?.set(now, for: bar) }
            }
            .onAppear {
                showing = true
                room?.set(height, for: bar)
            }
            .onDisappear {
                showing = false
                room?.set(nil, for: bar)
            }
    }
}
