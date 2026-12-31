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

    /// On the screen itself: takes the arrival once, when it is about this service and one of the parts it shows now,
    /// then scrolls to it and outlines it.
    func landsOnArrival(_ parts: [ArrivalPart], serviceId: String, scroll: @escaping (ArrivalPart) -> Void) -> some View {
        modifier(ArrivalLanding(parts: parts, serviceId: serviceId, scroll: scroll))
    }
}

private struct ArrivalOutline: ViewModifier {
    @Environment(\.arrivalShown) private var shown
    let part: ArrivalPart

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ArrivalOutline")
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
    @Environment(\.ministryShowing) private var ministryShowing
    let parts: [ArrivalPart]
    let serviceId: String
    let scroll: (ArrivalPart) -> Void
    @State private var onScreen = false
    @State private var shown: ArrivalPart?

    private struct Turn: Hashable {
        let tick: Int
        let parts: [ArrivalPart]
        let showing: Bool
    }

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("ArrivalLanding")
        content
            .environment(\.arrivalShown, shown)
            .onAppear { onScreen = true }
            .onDisappear { onScreen = false }
            .task(id: Turn(tick: model.pushTargetTick, parts: parts, showing: onScreen && ministryShowing)) { await land() }
    }

    private func land() async {
        guard onScreen, ministryShowing else { return }
        // The page finishes coming in first, so the move and the outline are seen. It takes the arrival only after: the
        // same service left open on the tab being left goes off screen meanwhile, and does not take it.
        try? await Task.sleep(for: .milliseconds(450))
        guard !Task.isCancelled, let part = model.takeArrival(among: parts, serviceId: serviceId) else { return }
        // From here on it is this page's: a list read again meanwhile does not cut it short.
        Task { await mark(part) }
    }

    private func mark(_ part: ArrivalPart) async {
        withAnimation(Motion.slide) { scroll(part) }
        try? await Task.sleep(for: .milliseconds(300))
        // 200 ms in, 400 out; with reduced motion it appears, stays long enough to be seen, and goes.
        withAnimation(Motion.move) { shown = part }
        try? await Task.sleep(for: .milliseconds(reduceMotion ? 1200 : 200))
        withAnimation(reduceMotion ? nil : Motion.leaving(Motion.pulseOut)) { shown = nil }
    }
}
