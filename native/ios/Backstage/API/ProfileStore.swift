import Foundation
import Observation
import SwiftUI
import UIKit

// «Tu perfil»'s state (N-PF1, docs/superpowers/specs/2026-12-10-native-profile-design.md): ONE store,
// owned by `AppModel`, so the sheet and the app's appearance read one truth. The theme and the text size
// live here because the app's root applies them; both are cleared on sign-out (A10).

/// The text size, device-local as on the web (`textZoom.ts` PRESETS), applied as Dynamic Type (D7).
enum TextSize: String, CaseIterable, Sendable, Equatable {
    case auto
    case normal = "1.0"
    case large = "1.2"
    case larger = "1.4"
    case largest = "1.6"

    var label: String {
        switch self {
        case .auto: "Automático"
        case .normal: "Normal"
        case .large: "Grande"
        case .larger: "Más grande"
        case .largest: "Máximo"
        }
    }

    /// `nil`: follow iOS.
    var dynamicTypeSize: DynamicTypeSize? {
        switch self {
        case .auto: nil
        case .normal: .large
        case .large: .xLarge
        case .larger: .xxLarge
        case .largest: .xxxLarge
        }
    }

    /// The biggest letter the screens are drawn for, almost twice the usual one. The three sizes above it (over twice)
    /// leave a phone with a word or two a line. A song's own «A+» goes on from here.
    static let cap = DynamicTypeSize.accessibility2

    /// The range the root clamps Dynamic Type to: one modifier for every choice, so switching never
    /// rebuilds the screen (an `if` around the modifier would). «Más grande» and «Máximo» are at least their size:
    /// someone whose phone already uses a bigger one keeps it, so neither ever makes the letter smaller.
    var range: ClosedRange<DynamicTypeSize> {
        guard let size = dynamicTypeSize else { return DynamicTypeSize.xSmall...Self.cap }
        switch self {
        case .larger, .largest: return size...Self.cap
        case .auto, .normal, .large: return size...size
        }
    }
}

extension ThemePref {
    /// `nil`: follow the device.
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .dark: .dark
        case .light: .light
        }
    }

    var interfaceStyle: UIUserInterfaceStyle {
        switch self {
        case .system: .unspecified
        case .dark: .dark
        case .light: .light
        }
    }
}

/// How «Descargar mis servicios (.ics)» ended: a file to share, a calendar with nothing in it, or no calendar.
enum ICSDownload: Equatable, Sendable {
    case file(URL)
    case empty
    case failed
}

enum ProfileCopy {
    static let title = "Tu perfil"
    static let loadFailed = "No se pudo cargar tu perfil."
    static let retry = "Intentar de nuevo"
    static let notSaved = "No se guardó. Intenta de nuevo."
    static let calendarUnavailable = "El calendario no está disponible en este momento."
    /// The calendar's first line when the server sent no `intro`.
    static let calendarIntro = "Suscríbete y tus servicios aparecen en el calendario de tu teléfono. Se actualiza solo; donde te toca servir lleva una ⭐."
    static let reauthNeeded = "Por seguridad, vuelve a entrar para hacer este cambio."
    static let reauthEmail = "Por seguridad, vuelve a entrar para cambiar tu correo."
    static let reauthPassword = "Por seguridad, vuelve a entrar para cambiar tu contraseña."
    static let reauthAction = "Volver a entrar"
    static let reauthDone = "Listo. Ya puedes guardar."
    static let reauthOtherAccount = "Entraste con otra cuenta. Para cambiar de cuenta, cierra sesión primero."
    static let reauthNotCompleted = "No se completó. Tu sesión sigue igual."
    static let themeFootnote = "También cambia en la web."
    static let textSizeFootnote = "«Automático» sigue el ajuste de tu iPhone. Solo en este dispositivo."
    static let photoFailed = "No se pudo subir la foto. Intenta de nuevo."
    static let feedRotated = "Listo. Suscríbete otra vez con el enlace nuevo."
    static let feedRotateFailed = "No se pudo generar el enlace nuevo. Intenta otra vez."
    static let feedCopied = "Enlace copiado"
    static let icsFailed = "No se pudo descargar. Intenta de nuevo."
    static let icsEmpty = "Por ahora no tienes servicios próximos."
    static let deviceClosed = "Sesión cerrada en ese dispositivo."
    static let deviceFailed = "No se pudo cerrar la sesión. Intenta de nuevo."
    static let devicesUnavailable = "No se pudo cargar la lista de dispositivos."
    static let passwordChanged = "Contraseña actualizada."
    static let passwordMismatch = "Las contraseñas no coinciden."
    static let passwordTooShort = "Mínimo 8 caracteres."
}

/// The store's calls, injected so the tests drive it without a network.
struct ProfileCalls {
    let settings: @MainActor () async -> ProfileLoad
    let saveProfile: @MainActor (_ alias: String?, _ email: String?) async -> ProfileWrite<ProfileAnswer>
    let changePassword: @MainActor (_ current: String?, _ next: String) async -> ProfileWrite<Done>
    let uploadPhoto: @MainActor (Data) async -> ProfileWrite<PhotoAnswer>
    let saveEmailPrefs: @MainActor ([String: Bool]) async -> ProfileWrite<[String: Bool]>
    /// One push switch (N-N1 D9), only the changed key; the answer is the four as stored.
    let savePushPrefs: @MainActor ([String: Bool]) async -> ProfileWrite<[String: Bool]>
    let saveTheme: @MainActor (ThemePref) async -> ProfileWrite<ThemePref>
    let rotateFeed: @MainActor () async -> ProfileWrite<CalendarFeed>
    let calendarICS: @MainActor () async -> Data?
    let revokeDevice: @MainActor (String) async -> ProfileWrite<Done>
    /// A new alias or photo landed: the signed-in `Me` follows (the face and name everywhere).
    let landed: @MainActor (_ alias: String??, _ photoUrl: String?) -> Void
    /// «Eliminar mi cuenta»'s one POST (AD1 D5), the mark set first. On `.deleted` the app has already signed out.
    var deleteAccount: @MainActor () async -> AccountDeletion = { .failed }

    /// Before `AppModel` hands the store its live calls: does nothing.
    static let inert = ProfileCalls(
        settings: { .failed(ProfileCopy.loadFailed) },
        saveProfile: { _, _ in .failed },
        changePassword: { _, _ in .failed },
        uploadPhoto: { _ in .failed },
        saveEmailPrefs: { _ in .failed },
        savePushPrefs: { _ in .failed },
        saveTheme: { _ in .failed },
        rotateFeed: { .failed },
        calendarICS: { nil },
        revokeDevice: { _ in .failed },
        landed: { _, _ in }
    )
}

enum ProfileLoad: Equatable, Sendable {
    case loaded(ProfileSettings)
    case failed(String)
}

@MainActor
@Observable
final class ProfileStore {
    enum Phase: Equatable {
        case idle
        case loading
        case failed(String)
        case ready
    }

    static let themeKey = "profile.themePref"
    static let textSizeKey = "profile.textSize"

    @ObservationIgnored var calls: ProfileCalls
    @ObservationIgnored private let defaults: UserDefaults

    private(set) var phase: Phase = .idle
    private(set) var settings: ProfileSettings?
    /// The theme the app shows: the cached copy at launch, then the server's (D7).
    private(set) var theme: ThemePref
    private(set) var textSize: TextSize
    /// Email and push switches waiting for their answer. The keys never collide (`setlist` vs `emailSetlist`).
    private(set) var savingPrefs: Set<String> = []
    /// «Correos»' failure line.
    private(set) var prefsLine: String?
    /// The «Push» block's own failure line (N-N1 D9), drawn under its switches.
    private(set) var pushPrefsLine: String?
    private(set) var themeLine: String?
    private(set) var photoBusy = false
    private(set) var photoLine: String?
    private(set) var feedBusy = false
    private(set) var feedLine: String?
    private(set) var closingDevice: String?
    private(set) var deviceLine: String?
    /// «Eliminar mi cuenta» (AD1 D5).
    private(set) var deletion = AccountDeletionState()
    /// Bumped by every read, so only the newest answer lands.
    private var readTicket = 0
    /// Bumped by every theme choice, so a slow answer never undoes a later choice.
    private var themeTicket = 0
    /// Bumped by `reset()`: an answer that lands after «Cerrar sesión» belongs to nobody here.
    private var session = 0

    init(calls: ProfileCalls = .inert, defaults: UserDefaults = .standard) {
        self.calls = calls
        self.defaults = defaults
        theme = ThemePref(raw: defaults.string(forKey: Self.themeKey))
        textSize = defaults.string(forKey: Self.textSizeKey).flatMap(TextSize.init(rawValue:)) ?? .auto
    }

    // MARK: Read

    /// `/settings`. A failure after a good read keeps what is on screen.
    func load() async {
        readTicket += 1
        let ticket = readTicket
        if settings == nil { phase = .loading }
        let answer = await calls.settings()
        guard ticket == readTicket else { return }
        switch answer {
        case .loaded(let fresh):
            settings = fresh
            phase = .ready
            // A theme choice still on its way wins over what this read saw.
            if !savingTheme { adoptTheme(fresh.themePref) }
        case .failed(let line):
            if settings == nil { phase = .failed(line) }
        }
    }

    /// Whether the last read said the person signed in within the last 10 minutes (D3). The server
    /// judges every save; this only decides whether the sheet offers «Volver a entrar» up front.
    func signedInRecently(at now: Date = Date()) -> Bool {
        guard let until = settings?.recentUntilDate else { return false }
        return until > now
    }

    // MARK: Perfil

    func saveAlias(_ alias: String) async -> ProfileWrite<ProfileAnswer> {
        let started = session
        let outcome = await calls.saveProfile(alias, nil)
        guard started == session else { return .failed }
        if case .saved(let answer) = outcome { profileLanded(answer, aliasChanged: true) }
        return outcome
    }

    func saveEmail(_ email: String) async -> ProfileWrite<ProfileAnswer> {
        let started = session
        let outcome = await calls.saveProfile(nil, email)
        guard started == session else { return .failed }
        if case .saved(let answer) = outcome { profileLanded(answer, aliasChanged: false) }
        return outcome
    }

    private func profileLanded(_ answer: ProfileAnswer, aliasChanged: Bool) {
        settings?.alias = answer.alias
        settings?.email = answer.email
        if aliasChanged { calls.landed(.some(answer.alias), nil) }
    }

    func changePassword(current: String?, next: String) async -> ProfileWrite<Done> {
        let started = session
        let outcome = await calls.changePassword(current, next)
        guard started == session else { return .failed }
        if case .saved = outcome { settings?.hasPassword = true }
        return outcome
    }

    func uploadPhoto(jpeg: Data) async {
        guard !photoBusy else { return }
        photoBusy = true
        photoLine = nil
        defer { photoBusy = false }
        let started = session
        let outcome = await calls.uploadPhoto(jpeg)
        guard started == session else { return }
        switch outcome {
        case .saved(let answer):
            settings?.photoUrl = answer.photoUrl
            calls.landed(nil, answer.photoUrl)
        case .refused(let line):
            photoLine = line
        case .reauthRequired, .failed:
            photoLine = ProfileCopy.photoFailed
        }
    }

    // MARK: Correos (D6)

    /// The switch as shown: what the server last said, with a save in flight already applied.
    func emailPref(_ field: String) -> Bool { settings?.emailPrefs[field] ?? true }

    /// Optimistic, as the web: the switch moves at once and goes back if the save fails.
    func setEmailPref(_ field: String, _ on: Bool) async {
        guard settings != nil, !savingPrefs.contains(field) else { return }
        let before = settings?.emailPrefs[field]
        settings?.emailPrefs[field] = on
        savingPrefs.insert(field)
        prefsLine = nil
        let started = session
        let outcome = await calls.saveEmailPrefs([field: on])
        guard started == session else { return }
        savingPrefs.remove(field)
        switch outcome {
        case .saved(let stored):
            // Only this switch: another one still on its way must not be put back by this answer.
            if let value = stored[field] { settings?.emailPrefs[field] = value }
        case .refused, .reauthRequired, .failed:
            settings?.emailPrefs[field] = before
            prefsLine = ProfileCopy.notSaved
        }
    }

    // MARK: Push (N-N1 D9)

    /// The push switch as shown: what the server last said (a missing key is on, as `optedIn` reads it), with a save
    /// in flight already applied. Whatever iOS allows: these are the server's choice, not the phone's.
    func pushPref(_ field: String) -> Bool { settings?.pushPrefs[field] ?? true }

    /// The email switches' behaviour: optimistic, back on failure with the block's own line, one save at a time per
    /// switch. Only the changed key is sent.
    func setPushPref(_ field: String, _ on: Bool) async {
        guard settings != nil, !savingPrefs.contains(field) else { return }
        let before = settings?.pushPrefs[field]
        settings?.pushPrefs[field] = on
        savingPrefs.insert(field)
        pushPrefsLine = nil
        let started = session
        let outcome = await calls.savePushPrefs([field: on])
        guard started == session else { return }
        savingPrefs.remove(field)
        switch outcome {
        case .saved(let stored):
            // Only this switch: another one still on its way must not be put back by this answer.
            if let value = stored[field] { settings?.pushPrefs[field] = value }
        case .refused, .reauthRequired, .failed:
            settings?.pushPrefs[field] = before
            pushPrefsLine = ProfileCopy.notSaved
        }
    }

    // MARK: Apariencia (D7)

    private var savingTheme = false

    func chooseTheme(_ choice: ThemePref) async {
        guard choice != theme else { return }
        // A failure goes back to what the server last confirmed, never to an earlier unconfirmed choice.
        let before = settings?.themePref ?? theme
        themeTicket += 1
        let ticket = themeTicket
        adoptTheme(choice)
        themeLine = nil
        savingTheme = true
        let outcome = await calls.saveTheme(choice)
        guard ticket == themeTicket else { return }
        savingTheme = false
        switch outcome {
        case .saved(let stored):
            adoptTheme(stored)
            settings?.themePref = stored
        case .refused, .reauthRequired, .failed:
            adoptTheme(before)
            themeLine = ProfileCopy.notSaved
        }
    }

    private func adoptTheme(_ value: ThemePref) {
        theme = value
        defaults.set(value.rawValue, forKey: Self.themeKey)
    }

    func chooseTextSize(_ size: TextSize) {
        textSize = size
        defaults.set(size.rawValue, forKey: Self.textSizeKey)
    }

    // MARK: Calendario (D6)

    func rotateFeed() async {
        guard !feedBusy else { return }
        feedBusy = true
        feedLine = nil
        defer { feedBusy = false }
        let started = session
        let outcome = await calls.rotateFeed()
        guard started == session else { return }
        switch outcome {
        case .saved(let feed):
            settings?.calendar = feed
            feedLine = ProfileCopy.feedRotated
        case .refused(let line):
            feedLine = line
        case .reauthRequired, .failed:
            feedLine = ProfileCopy.feedRotateFailed
        }
    }

    /// The .ics to share, written to a temporary file named as the web's download.
    static var icsFile: URL { FileManager.default.temporaryDirectory.appendingPathComponent("mis-servicios.ics") }

    func downloadICS() async -> ICSDownload {
        let started = session
        guard let data = await calls.calendarICS(), started == session else { return .failed }
        guard data.range(of: Data("BEGIN:VEVENT".utf8)) != nil else { return .empty }
        let url = Self.icsFile
        do {
            try data.write(to: url, options: .atomic)
            return .file(url)
        } catch {
            return .failed
        }
    }

    // MARK: Dispositivos (D8)

    func closeDevice(_ id: String) async -> Bool {
        guard closingDevice == nil, settings?.devices?.first(where: { $0.id == id })?.current == false else { return false }
        closingDevice = id
        deviceLine = nil
        defer { closingDevice = nil }
        let started = session
        let outcome = await calls.revokeDevice(id)
        guard started == session else { return false }
        switch outcome {
        case .saved:
            // Removed on success only (D8).
            settings?.devices?.removeAll { $0.id == id }
            return true
        case .refused(let line):
            deviceLine = line
        case .reauthRequired, .failed:
            deviceLine = ProfileCopy.deviceFailed
        }
        return false
    }

    // MARK: Eliminar mi cuenta (AD1 D5)

    /// The screen's «Eliminar mi cuenta» or «Reintentar»: the alert, nothing sent.
    func askToDelete() {
        guard !deletion.sending, !deletion.needsReauth else { return }
        deletion.confirming = true
    }

    /// The alert's «Cancelar», or the alert closing: nothing sent.
    func cancelDelete() {
        deletion.confirming = false
    }

    /// The alert's «Eliminar»: the one POST. Never repeated by itself.
    func confirmDelete() async {
        deletion.confirming = false
        guard !deletion.sending else { return }
        deletion.sending = true
        deletion.line = nil
        deletion.offersRetry = false
        let started = session
        let outcome = await calls.deleteAccount()
        // `.deleted`: the app signed out, and `reset()` already started this screen over.
        guard started == session else { return }
        deletion.sending = false
        switch outcome {
        case .deleted:
            break
        case .reauthRequired:
            deletion.needsReauth = true
        case .refused(let line):
            deletion.line = line
        case .unavailable(let line):
            deletion.line = line
            deletion.offersRetry = true
        case .failed:
            deletion.line = AccountDeletionCopy.noAnswer
            deletion.offersRetry = true
        }
    }

    /// «Volver a entrar» worked: the alert comes back, and only its «Eliminar» sends (D5 step 3).
    func deleteReauthRenewed() {
        deletion.needsReauth = false
        deletion.line = nil
        askToDelete()
    }

    /// The screen closed: it opens fresh next time. A POST on its way keeps its state until it lands.
    func deletionClosed() {
        guard !deletion.sending else { return }
        deletion = AccountDeletionState()
    }

    // MARK: Sign-out

    /// «Cerrar sesión» (A10): nothing of this person stays, and the next one starts from Dispositivo /
    /// Automático. The calendar addresses were only ever in memory.
    func reset() {
        session += 1
        readTicket += 1
        themeTicket += 1
        savingTheme = false
        phase = .idle
        settings = nil
        savingPrefs = []
        prefsLine = nil
        pushPrefsLine = nil
        themeLine = nil
        photoLine = nil
        feedLine = nil
        deviceLine = nil
        closingDevice = nil
        deletion = AccountDeletionState()
        theme = .system
        textSize = .auto
        defaults.removeObject(forKey: Self.themeKey)
        defaults.removeObject(forKey: Self.textSizeKey)
        // The last .ics shared is this person's schedule: it does not stay on the phone.
        try? FileManager.default.removeItem(at: Self.icsFile)
    }
}
