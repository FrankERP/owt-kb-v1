import FirebaseCore
import FirebaseMessaging
import UIKit
import UserNotifications

/// The UIKit half the push needs (N-P1 spec D7 «Setup»): Firebase starts here, the APNs token is
/// handed to Firebase by hand (swizzling is off: `FirebaseAppDelegateProxyEnabled = NO`), and a
/// tapped notice goes to the app model. It owns the one `AppModel`, so the delegate and the
/// SwiftUI scene talk to the same object.
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// Made on first use (the scene's body), on the main actor.
    @MainActor lazy var model = AppModel.live()

    @MainActor
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        if PushPlatform.configureFirebase() {
            Messaging.messaging().delegate = self
        }
        UNUserNotificationCenter.current().delegate = self
        model.push.calls = .live(model)
        return true
    }

    @MainActor
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        guard PushPlatform.firebaseReady else { return }
        Messaging.messaging().apnsToken = deviceToken
        Task { await model.push.apnsRegistered() }
    }

    @MainActor
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // Nothing to undo: the next moment (sign-in, becoming active) asks again.
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    /// Foreground: shown as when the app is closed, and the bell asks again for its aviso (N-N1 D6).
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
        Task { @MainActor in self.model.pushArrived() }
    }

    /// A tap: the notice's `path` (the web's) and, since N-N2, its `ministry`, held by the model until it can
    /// open. A push without a ministry (an older server) is Alabanza's. `kind` (the aviso's category) and
    /// `title` say which part changed (`ArrivalPart`); an older server sends neither, and the notice's own title stands in.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let path = info["path"] as? String
        let kind = info["kind"] as? String
        let title = info["title"] as? String ?? response.notification.request.content.title
        let ministry = (info["ministry"] as? String).flatMap(AppMinistry.init(rawValue:)) ?? .worship
        completionHandler()
        Task { @MainActor in
            self.model.pushArrived()
            self.model.pushTapped(path: path, ministry: ministry, kind: kind, title: title)
        }
    }
}

extension AppDelegate: MessagingDelegate {
    /// A token arrived or changed: the registrar sends it while someone is signed in.
    nonisolated func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        Task { @MainActor in await self.model.push.tokenRefreshed(fcmToken) }
    }
}

/// Firebase and the notification centre, behind `PushCalls`.
enum PushPlatform {
    /// Starts Firebase once, only when its plist is in the bundle and no XCTest run hosts the app.
    @MainActor
    static func configureFirebase() -> Bool {
        if FirebaseApp.app() != nil { return true }
        guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil,
              Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil
        else { return false }
        FirebaseApp.configure()
        return FirebaseApp.app() != nil
    }

    /// Firebase was started: `Messaging.messaging()` may be called.
    @MainActor
    static var firebaseReady: Bool { FirebaseApp.app() != nil }

    static func authorization(_ status: UNAuthorizationStatus) -> PushAuthorization {
        switch status {
        case .authorized, .provisional, .ephemeral: return .authorized
        case .notDetermined: return .notDetermined
        case .denied: return .denied
        @unknown default: return .denied
        }
    }
}

extension PushCalls {
    @MainActor
    static func live(_ model: AppModel) -> PushCalls {
        PushCalls(
            authorization: {
                let settings = await UNUserNotificationCenter.current().notificationSettings()
                return PushPlatform.authorization(settings.authorizationStatus)
            },
            requestAuthorization: {
                (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            },
            registerWithAPNs: { UIApplication.shared.registerForRemoteNotifications() },
            unregisterFromAPNs: { UIApplication.shared.unregisterForRemoteNotifications() },
            fcmToken: {
                guard PushPlatform.firebaseReady else { throw PushUnavailable() }
                return try await Messaging.messaging().token()
            },
            deleteFCMToken: {
                // Nothing to delete without Firebase, or before this install ever had a token: a
                // signed-out launch must not leave a delete pending that can never succeed.
                guard PushPlatform.firebaseReady, Messaging.messaging().fcmToken != nil else { return }
                try await Messaging.messaging().deleteToken()
            },
            post: { [weak model] token in await model?.registerPushDevice(token: token) ?? false },
            delete: { [weak model] token in await model?.unregisterPushDevice(token: token) },
            test: { [weak model] in await model?.pushTest() ?? .failed },
            now: { Date() },
            // Fable review 2026-12-23: a signed-out phone keeps no one's notices in Notification Center.
            removeDelivered: { UNUserNotificationCenter.current().removeAllDeliveredNotifications() }
        )
    }
}

// MARK: Background time for token POSTs (Fable review 2026-12-23)

/// One `beginBackgroundTask`, ended exactly once: by the caller, or by the system's expiration handler if the time
/// runs out first (an unended task gets the app killed).
@MainActor
private final class HeldBackgroundTask {
    private var id: UIBackgroundTaskIdentifier = .invalid

    func begin() {
        id = UIApplication.shared.beginBackgroundTask(withName: "Backstage token") { [weak self] in
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}

extension BackgroundGrace {
    /// UIKit's background task, asked for on the main actor as UIApplication requires.
    static let live = BackgroundGrace {
        let task = await MainActor.run { () -> HeldBackgroundTask in
            let task = HeldBackgroundTask()
            task.begin()
            return task
        }
        return Held { await task.end() }
    }
}
