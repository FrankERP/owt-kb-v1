import SwiftUI

// Opening a screen from a push or an aviso: it goes to the part that changed and outlines it once.

extension ArrivalPart {
    /// Near the top, with room for the outline.
    static let anchor = UnitPoint(x: 0.5, y: 0.08)
}

extension EnvironmentValues {
    /// The part outlined right now.
    @Entry var arrivalShown: ArrivalPart? = nil
}

extension View {
    /// Names this view as the part an arrival can land on: it scrolls here by this id and outlines it.
    func arrivalPart(_ part: ArrivalPart) -> some View {
        modifier(ArrivalOutline(part: part)).id(part)
    }

    /// On the screen itself: takes the arrival once, when it is about this service and the screen has something to
    /// show (`ready`), then scrolls and outlines the part.
    func landsOnArrival(_ part: ArrivalPart, serviceId: String, ready: Bool = true, scroll: @escaping () -> Void) -> some View {
        modifier(ArrivalLanding(part: part, serviceId: serviceId, ready: ready, scroll: scroll))
    }
}

private struct ArrivalOutline: ViewModifier {
    @Environment(\.arrivalShown) private var shown
    let part: ArrivalPart

    func body(content: Content) -> some View {
        content.overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(BS.accent, lineWidth: 2)
                .padding(-8)
                .opacity(shown == part ? 1 : 0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

private struct ArrivalLanding: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let part: ArrivalPart
    let serviceId: String
    let ready: Bool
    let scroll: () -> Void
    @State private var shown: ArrivalPart?

    func body(content: Content) -> some View {
        content
            .environment(\.arrivalShown, shown)
            .task(id: ready ? model.pushTargetTick : -1) { await land() }
    }

    private func land() async {
        guard ready, model.takeArrival(part, serviceId: serviceId) else { return }
        // The page finishes coming in first, so the move and the outline are seen.
        try? await Task.sleep(for: .milliseconds(450))
        guard !Task.isCancelled else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) { scroll() }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        // In and out in 600 ms; with reduced motion it appears, stays long enough to be seen, and goes.
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { shown = part }
        try? await Task.sleep(for: .milliseconds(reduceMotion ? 1200 : 300))
        withAnimation(reduceMotion ? nil : .easeIn(duration: 0.3)) { shown = nil }
    }
}
