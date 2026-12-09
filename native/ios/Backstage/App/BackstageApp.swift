import SwiftUI

@main
struct BackstageApp: App {
    /// Owns the app model, so notification taps and the scene reach the same one (N-P1 D7).
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(delegate.model)
                .environment(delegate.model.player)
                .task { await delegate.model.start() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        Task { await delegate.model.refreshIfStale() }
                    }
                }
        }
    }
}
