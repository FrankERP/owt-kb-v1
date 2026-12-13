import Foundation
import Network

/// Whether the phone has a network path at all (Frank 2026-12-13). Only a hint: «connected» with poor signal can
/// still time out, so the app trusts a read that landed or failed, and uses this for two things only: show «Sin
/// conexión» at once when there is no path (airplane mode, no signal), and read again the moment a path comes back.
protocol ConnectivityWatching: Sendable {
    /// Every path update, starting with the current one: true when there is a usable path.
    func updates() -> AsyncStream<Bool>
}

/// `NWPathMonitor`, one per stream.
struct NetworkConnectivity: ConnectivityWatching {
    func updates() -> AsyncStream<Bool> {
        AsyncStream { continuation in
            let monitor = NWPathMonitor()
            // Every change is passed on, a change between two working paths (Wi-Fi to cellular) too: the model
            // only acts on «no path» while signed in and on «a path» while offline.
            monitor.pathUpdateHandler = { path in
                continuation.yield(path.status == .satisfied)
            }
            continuation.onTermination = { _ in monitor.cancel() }
            monitor.start(queue: DispatchQueue(label: "backstage.connectivity"))
        }
    }
}

/// Never says anything: the tests' default, so a test's reads decide alone.
struct SilentConnectivity: ConnectivityWatching {
    func updates() -> AsyncStream<Bool> { AsyncStream { _ in } }
}
