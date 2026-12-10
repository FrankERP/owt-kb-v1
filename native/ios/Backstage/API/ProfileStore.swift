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

    /// The range the root clamps Dynamic Type to: one modifier for every choice, so switching never
    /// rebuilds the screen (an `if` around the modifier would).
    var range: ClosedRange<DynamicTypeSize> {
        guard let size = dynamicTypeSize else { return DynamicTypeSize.xSmall...DynamicTypeSize.accessibility5 }
        return size...size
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

enum ProfileCopy {
    static let title = "Tu perfil"
    static let loadFailed = "No se pudo cargar tu perfil."
    static let retry = "Intentar de nuevo"
    static let notSaved = "No se guardó. Intenta de nuevo."
    static let calendarUnavailable = "El calendario no está disponible en este momento."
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
    let saveTheme: @MainActor (ThemePref) async -> ProfileWrite<ThemePref>
    let rotateFeed: @MainActor () async -> ProfileWrite<CalendarFeed>
    let calendarICS: @MainActor () async -> Data?
    let revokeDevice: @MainActor (String) async -> ProfileWrite<Done>
    /// A new alias or photo landed: the signed-in `Me` follows (the face and name everywhere).
    let landed: @MainActor (_ alias: String??, _ photoUrl: String?) -> Void

    /// Before `AppModel` hands the store its live calls: does nothing.
    static let inert = ProfileCalls(
        settings: { .failed(ProfileCopy.loadFailed) },
        saveProfile: { _, _ in .failed },
        changePassword: { _, _ in .failed },
        uploadPhoto: { _ in .failed },
        saveEmailPrefs: { _ in .failed },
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
    /// Email switches waiting for their answer.
    private(set) var savingPrefs: Set<String> = []
    private(set) var prefsLine: String?
    private(set) var themeLine: String?
    private(set) var photoBusy = false
    private(set) var photoLine: String?
    private(set) var feedBusy = false
    private(set) var feedLine: String?
    private(set) var closingDevice: String?
    private(set) var deviceLine: String?
    /// Bumped by every read, so only the newest answer lands.
    private var readTicket = 0
    /// Bumped by every theme choice, so a slow answer never undoes a later choice.
    private var themeTicket = 0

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
        let outcome = await calls.saveProfile(alias, nil)
        if case .saved(let answer) = outcome { profileLanded(answer, aliasChanged: true) }
        return outcome
    }

    func saveEmail(_ email: String) async -> ProfileWrite<ProfileAnswer> {
        let outcome = await calls.saveProfile(nil, email)
        if case .saved(let answer) = outcome { profileLanded(answer, aliasChanged: false) }
        return outcome
    }

    private func profileLanded(_ answer: ProfileAnswer, aliasChanged: Bool) {
        settings?.alias = answer.alias
        settings?.email = answer.email
        if aliasChanged { calls.landed(.some(answer.alias), nil) }
    }

    func changePassword(current: String?, next: String) async -> ProfileWrite<Done> {
        let outcome = await calls.changePassword(current, next)
        if case .saved = outcome { settings?.hasPassword = true }
        return outcome
    }

    func uploadPhoto(jpeg: Data) async {
        guard !photoBusy else { return }
        photoBusy = true
        photoLine = nil
        defer { photoBusy = false }
        switch await calls.uploadPhoto(jpeg) {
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
        let outcome = await calls.saveEmailPrefs([field: on])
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

    // MARK: Apariencia (D7)

    private var savingTheme = false

    func chooseTheme(_ choice: ThemePref) async {
        guard choice != theme else { return }
        let before = theme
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
        switch await calls.rotateFeed() {
        case .saved(let feed):
            settings?.calendar = feed
            feedLine = ProfileCopy.feedRotated
        case .refused(let line):
            feedLine = line
        case .reauthRequired, .failed:
            feedLine = ProfileCopy.feedRotateFailed
        }
    }

    /// The .ics to share, written to a temporary file named as the web's download. `nil`: say so.
    func downloadICS() async -> URL? {
        guard let data = await calls.calendarICS() else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("mis-servicios.ics")
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }

    // MARK: Dispositivos (D8)

    func closeDevice(_ id: String) async -> Bool {
        guard closingDevice == nil, settings?.devices?.first(where: { $0.id == id })?.current == false else { return false }
        closingDevice = id
        deviceLine = nil
        defer { closingDevice = nil }
        switch await calls.revokeDevice(id) {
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

    // MARK: Sign-out

    /// «Cerrar sesión» (A10): nothing of this person stays, and the next one starts from Dispositivo /
    /// Automático. The calendar addresses were only ever in memory.
    func reset() {
        readTicket += 1
        themeTicket += 1
        savingTheme = false
        phase = .idle
        settings = nil
        savingPrefs = []
        prefsLine = nil
        themeLine = nil
        photoLine = nil
        feedLine = nil
        deviceLine = nil
        closingDevice = nil
        theme = .system
        textSize = .auto
        defaults.removeObject(forKey: Self.themeKey)
        defaults.removeObject(forKey: Self.textSizeKey)
    }
}
