import Foundation
import Observation

/// The system's answer for this app's notifications (provisional and ephemeral count as allowed).
enum PushAuthorization: Equatable, Sendable {
    case notDetermined
    case denied
    case authorized
}

/// «Probar notificación» (D4): what the server said.
enum PushTestOutcome: Equatable, Sendable {
    /// Handed to FCM for this many of the person's devices.
    case sent(Int)
    /// Nothing went out: the server's reason (`no_device`, `not_configured`…), or the FCM codes.
    case notSent(problem: String?, codes: [String])
    /// No answer (no network, or the server failed).
    case failed

    /// The line the profile shows, and the small print for Frank (D8).
    var copy: (line: String, detail: String?) {
        switch self {
        case .sent(let n) where n > 0:
            return (PushCopy.sent, nil)
        case .sent:
            return (PushCopy.notSent, nil)
        case .notSent(let problem, let codes):
            switch problem {
            case "no_device": return (PushCopy.noDevice, nil)
            case "not_configured": return (PushCopy.notConfigured, nil)
            default:
                let detail = codes.isEmpty ? problem : codes.joined(separator: ", ")
                return (PushCopy.notSent, detail)
            }
        case .failed:
            return (PushCopy.notSent, nil)
        }
    }

    /// The server's answer to `POST /api/app/v1/me/push-test`.
    static func from(status: Int, data: Data) -> PushTestOutcome {
        guard (200..<300).contains(status),
              let answer = try? JSONDecoder().decode(PushTestAnswer.self, from: data)
        else { return .failed }
        if answer.ok {
            let sent = answer.sent ?? 0
            if sent > 0 { return .sent(sent) }
            return .notSent(problem: nil, codes: (answer.failures ?? [:]).keys.sorted())
        }
        return .notSent(problem: answer.problem, codes: [])
    }
}

private struct PushTestAnswer: Decodable {
    let ok: Bool
    let sent: Int?
    let failures: [String: Int]?
    let problem: String?
}

/// The words of the slice (spec D8).
enum PushCopy {
    static let inviteTitle = "Activa las notificaciones"
    static let inviteBody = "Te avisamos cuando te toque servir, cuando algo cambie y antes de cada servicio o reunión."
    static let enable = "Activar"
    static let notNow = "Ahora no"
    static let enableNotifications = "Activar notificaciones"
    static let offTitle = "Notificaciones apagadas"
    static let offBody = "Actívalas en Ajustes para enterarte de tus servicios."
    static let openSettings = "Abrir Ajustes"
    static let test = "Probar notificación"
    static let sent = "Enviada: revisa tu pantalla"
    static let noDevice = "Este iPhone aún no está registrado"
    static let notConfigured = "El servidor aún no tiene las notificaciones configuradas"
    static let notSent = "No se pudo enviar"
    /// Under the profile's push switches (N-N1 D2, D9): a switch stops the buzz, never the aviso.
    static let prefsFootnote = "Si apagas uno, tu celular no suena, pero el aviso queda en Avisos."
}

/// Everything the registrar asks of the system, Firebase and the server, as calls a test replaces.
struct PushCalls {
    var authorization: @MainActor () async -> PushAuthorization
    var requestAuthorization: @MainActor () async -> Bool
    /// `UIApplication.registerForRemoteNotifications()`: the APNs token arrives in the app delegate.
    var registerWithAPNs: @MainActor () -> Void
    /// `UIApplication.unregisterForRemoteNotifications()`: local, needs no network.
    var unregisterFromAPNs: @MainActor () -> Void
    /// Firebase's FCM token for this install (only once Firebase holds the APNs token).
    var fcmToken: @MainActor () async throws -> String
    var deleteFCMToken: @MainActor () async throws -> Void
    /// `POST /api/app/v1/me/push-device`: true when the server answered 2xx.
    var post: @MainActor (String) async -> Bool
    /// `DELETE /api/app/v1/me/push-device` with the still-usable session (5 s, result ignored).
    var delete: @MainActor (String) async -> Void
    var test: @MainActor () async -> PushTestOutcome
    var now: @MainActor () -> Date
    /// `removeAllDeliveredNotifications()`: the notices already in Notification Center (Fable review 2026-12-23).
    /// Defaulted, so a test that builds every call still compiles; last, so the memberwise order stays.
    var removeDelivered: @MainActor () -> Void = {}

    /// Calls that touch nothing: the default until the app model wires the real ones, and the
    /// tests' starting point.
    static let inert = PushCalls(
        authorization: { .notDetermined },
        requestAuthorization: { false },
        registerWithAPNs: {},
        unregisterFromAPNs: {},
        fcmToken: { throw PushUnavailable() },
        deleteFCMToken: {},
        post: { _ in false },
        delete: { _ in },
        test: { .failed },
        now: { Date() }
    )
}

/// Firebase is not set up in this process (no `GoogleService-Info.plist`, or a test host).
struct PushUnavailable: Error {}

/// One install's notification registration (N-P1 spec D7): asks permission only when the person
/// taps «Activar», registers with APNs only through `registerIfAllowed()` (signed in, allowed, no
/// pending token delete), tells the server this install's FCM token under the signed-in member, and
/// undoes all of it when the session ends so a signed-out phone shows nothing and the next person
/// never inherits the last one's token.
@MainActor
@Observable
final class PushRegistrar {
    /// nil until first read; the rows stay hidden until then.
    private(set) var authorization: PushAuthorization?
    /// The last «Probar notificación» answer, for the profile; nil while none or while sending.
    private(set) var testOutcome: PushTestOutcome?
    private(set) var testing = false

    var calls: PushCalls
    private let defaults: UserDefaults

    /// The member the session belongs to; nil when signed out.
    private var member: String?
    /// The FCM token this run learned (from Firebase or its delegate).
    private var token: String?
    /// Firebase holds this run's APNs token: asking for the FCM token can succeed.
    private var apnsReady = false
    /// The session-end steps ran since the last session started (so a second call is a no-op).
    private var cleaned = false
    /// One fetch-and-post at a time.
    private var posting = false
    /// «Ahora no»'s end, kept observed so Inicio's row goes at once (mirrors `snoozeKey`).
    private var snoozedUntil: Date?

    static let snoozeKey = "push.snoozedUntil"
    static let pendingDeleteKey = "push.pendingTokenDelete"
    static let lastPostMemberKey = "push.lastPost.member"
    static let lastPostTokenKey = "push.lastPost.token"
    static let lastPostAtKey = "push.lastPost.at"
    /// «Ahora no» hides Inicio's row this long.
    static let snooze: TimeInterval = 30 * 24 * 3600
    /// The app becoming active re-sends a token last sent longer ago than this.
    static let repost: TimeInterval = 24 * 3600
    /// The longest a forced post waits for one already in flight.
    static let forcedWait: TimeInterval = 15

    init(calls: PushCalls = .inert, defaults: UserDefaults = .standard) {
        self.calls = calls
        self.defaults = defaults
        snoozedUntil = defaults.object(forKey: Self.snoozeKey) as? Date
    }

    // MARK: Derived

    var pendingTokenDelete: Bool { defaults.bool(forKey: Self.pendingDeleteKey) }

    /// Inicio's «Activa las notificaciones» row: never asked yet, and not snoozed.
    var showsInvite: Bool {
        guard authorization == .notDetermined else { return false }
        guard let until = snoozedUntil else { return true }
        return calls.now() >= until
    }

    // MARK: Moments

    /// A session is in use for `memberId` (every reload after sign-in or at launch). `freshSignIn`
    /// posts the token whatever was posted before: the server's claim is what rebinds the phone.
    func sessionStarted(memberId: String, freshSignIn: Bool) async {
        member = memberId
        cleaned = false
        // Another member's record never counts as «posted» (`postDue` compares the member).
        if freshSignIn { forgetLastPost() }
        await retryPendingDelete()
        await refreshAuthorization()
        registerIfAllowed()
        await fetchAndPost(force: freshSignIn)
    }

    /// The app came to the foreground.
    func becameActive() async {
        await retryPendingDelete()
        await refreshAuthorization()
        guard member != nil else { return }
        registerIfAllowed()
        await fetchAndPost(force: false)
    }

    /// «Activar» (Inicio's row or the profile's): the system prompt, then register.
    func requestPermission() async {
        _ = await calls.requestAuthorization()
        await refreshAuthorization()
        registerIfAllowed()
    }

    /// «Ahora no»: Inicio's row goes for 30 days; the profile keeps its own way in.
    func snoozeInvite() {
        let until = calls.now().addingTimeInterval(Self.snooze)
        defaults.set(until, forKey: Self.snoozeKey)
        snoozedUntil = until
    }

    /// The one gate to `registerForRemoteNotifications()`.
    func registerIfAllowed() {
        guard member != nil, authorization == .authorized, !pendingTokenDelete else { return }
        calls.registerWithAPNs()
    }

    /// The app delegate handed Firebase the APNs token.
    func apnsRegistered() async {
        apnsReady = true
        await fetchAndPost(force: false)
    }

    /// Firebase's delegate: a token arrived or changed.
    func tokenRefreshed(_ fresh: String?) async {
        guard let fresh, !fresh.isEmpty, member != nil, !pendingTokenDelete else { return }
        guard fresh != token else { return }
        token = fresh
        await post(fresh)
    }

    /// «Probar notificación».
    func test() async {
        guard !testing else { return }
        testing = true
        testOutcome = nil
        let outcome = await calls.test()
        testOutcome = outcome
        testing = false
    }

    // MARK: Session end (D7)

    /// Every way the phone stops being signed in. `deleteWithSession`: only «Cerrar sesión», which
    /// still holds a usable session before its revoke. Steps in the spec's order.
    func sessionEnded(deleteWithSession: Bool) async {
        if deleteWithSession { await forgetOnServer() }
        await signedOut()
    }

    /// Step 1 alone: the server forgets this install's token, with the session that still works.
    /// «Cerrar sesión» awaits only this before its revoke; steps 2–4 follow the phase change.
    func forgetOnServer() async {
        guard let token else { return }
        await calls.delete(token)
    }

    /// The phase became signed out for any reason: steps 2–4 (unregister with APNs, delete the FCM
    /// token or remember to, forget). Idempotent until the next session starts.
    func signedOut() async {
        member = nil
        guard !cleaned else { return }
        cleaned = true
        calls.unregisterFromAPNs()
        // Fable review 2026-12-23: the last person's notices («Te toca el domingo», an aviso's text) must not stay
        // on the lock screen or in Notification Center for whoever holds the phone next.
        calls.removeDelivered()
        apnsReady = false
        // Forgotten BEFORE the await: a session started while Firebase answers keeps what it learns.
        token = nil
        testOutcome = nil
        forgetLastPost()
        do {
            try await calls.deleteFCMToken()
            defaults.set(false, forKey: Self.pendingDeleteKey)
        } catch {
            // Kept even if someone signed in meanwhile: the old token must still die before the
            // phone registers again.
            defaults.set(true, forKey: Self.pendingDeleteKey)
        }
    }

    // MARK: Internals

    private func refreshAuthorization() async {
        authorization = await calls.authorization()
    }

    /// A token delete that failed offline is retried BEFORE anything registers.
    private func retryPendingDelete() async {
        guard pendingTokenDelete else { return }
        do {
            try await calls.deleteFCMToken()
            defaults.set(false, forKey: Self.pendingDeleteKey)
        } catch {
            // Still offline: the phone stays unregistered with APNs until it succeeds.
        }
    }

    /// Ask Firebase for the token (never wait for the delegate) and send it when due.
    /// A FORCED post (a fresh sign-in, or the profile's re-entry, N-PF1 D3) never yields to one in flight:
    /// it waits for it (at most `forcedWait`), because the caller revokes the old grant right after and the
    /// device must be bound to the new one first. An unforced one still skips.
    private func fetchAndPost(force: Bool) async {
        if force {
            var waited: TimeInterval = 0
            while posting, waited < Self.forcedWait {
                try? await Task.sleep(nanoseconds: 50_000_000)
                waited += 0.05
            }
        }
        guard member != nil, authorization == .authorized, apnsReady, !pendingTokenDelete, !posting else { return }
        posting = true
        defer { posting = false }
        guard let fresh = try? await calls.fcmToken(), !fresh.isEmpty else { return }
        token = fresh
        if force || postDue(fresh) { await post(fresh) }
    }

    private func postDue(_ fresh: String) -> Bool {
        guard defaults.string(forKey: Self.lastPostMemberKey) == member,
              defaults.string(forKey: Self.lastPostTokenKey) == fresh,
              let at = defaults.object(forKey: Self.lastPostAtKey) as? Date
        else { return true }
        return calls.now().timeIntervalSince(at) > Self.repost
    }

    private func post(_ fresh: String) async {
        guard let sentFor = member else { return }
        let ok = await calls.post(fresh)
        // A session that ended meanwhile does not record a post for the next person.
        guard ok, member == sentFor else { return }
        defaults.set(sentFor, forKey: Self.lastPostMemberKey)
        defaults.set(fresh, forKey: Self.lastPostTokenKey)
        defaults.set(calls.now(), forKey: Self.lastPostAtKey)
    }

    private func forgetLastPost() {
        defaults.removeObject(forKey: Self.lastPostMemberKey)
        defaults.removeObject(forKey: Self.lastPostTokenKey)
        defaults.removeObject(forKey: Self.lastPostAtKey)
    }
}
