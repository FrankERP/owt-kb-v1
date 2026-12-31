import SwiftUI

@main
struct BackstageApp: App {
    /// Owns the app model, so notification taps and the scene reach the same one (N-P1 D7).
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var shortcuts = AppShortcuts()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(delegate.model)
                .environment(delegate.model.player)
                .environment(shortcuts)
                .background(MacWindowFloor())
                .background(SearchSecondKey(shortcuts: shortcuts))
                .task { await delegate.model.start() }
                .task { await Fluidez.shared.walk(shortcuts, delegate.model) }
                // A tap on the widget: its service opens as a tapped push does. Any other address is nobody's here.
                .onOpenURL { url in
                    if let path = NextServiceLink.path(url) { delegate.model.pushTapped(path: path) }
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        Task { await delegate.model.refreshIfStale() }
                    }
                }
        }
        .commands { AppCommands(shortcuts: shortcuts, player: delegate.model.player) }
    }
}

/// On the Mac (Catalyst, IP2) a window can be dragged as narrow as a phone; below this floor the iPad layout
/// would give way to the phone's, which reads oddly in a Mac window. iPhone and iPad are untouched.
private struct MacWindowFloor: UIViewRepresentable {
    static let minimum = CGSize(width: 820, height: 600)

    func makeUIView(context: Context) -> FloorView {
        let view = FloorView()
        view.isUserInteractionEnabled = false
        return view
    }
    func updateUIView(_ view: FloorView, context: Context) {}

    final class FloorView: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard ProcessInfo.processInfo.isMacCatalystApp, let scene = window?.windowScene else { return }
            scene.sizeRestrictions?.minimumSize = MacWindowFloor.minimum
        }
    }
}
