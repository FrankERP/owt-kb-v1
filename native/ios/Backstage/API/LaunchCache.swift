import Foundation

/// What the phone keeps so the app opens with no signal (Frank 2026-12-13): the last `me` and «Próximos servicios»
/// exactly as the server sent them. Bytes, not re-encoded values, so a launch with no signal decodes what the
/// server said with the same decoder a live answer goes through, and the model types stay Decodable only.
///
/// One person at a time: saving another person's `me` drops the services kept for the last one, and every way the
/// app signs out clears it all (`AppModel.enterSignedOut`). The server still judges every call on live access:
/// what is kept only decides what the screen shows until a read lands.
struct LaunchSnapshot: Equatable, Sendable {
    let me: Me
    /// The services as last read; nil when none were read yet, or this person is not in Alabanza.
    let services: ServicesResponse?
    /// The services read was a `403` (a Jóvenes or Kids member): the list is «not in worship», not missing.
    let notInWorship: Bool
    /// When `services` was read (the offline line's «hace 2 h»).
    let servicesSavedAt: Date?

    /// The services to show from what was kept, on the phone's CDMX `today`: a list kept on an earlier day starts
    /// from today, never from the day it was read, and drops the services that have passed since.
    func shownServices(today phoneToday: String) -> (today: String, services: [AppService])? {
        guard let services else { return nil }
        let today = max(services.today, phoneToday)
        return (today, services.services.filter { $0.date.prefix(10) >= today.prefix(10) })
    }
}

protocol LaunchCaching: Sendable {
    func load() -> LaunchSnapshot?
    func saveMe(_ bytes: Data, memberId: String)
    func saveServices(_ bytes: Data, memberId: String, at: Date)
    func saveNotInWorship(memberId: String, at: Date)
    func clear()
}

/// The envelope on disk: versioned, so a later build that changes it reads an older one as nothing kept.
private struct LaunchEnvelope: Codable {
    static let currentVersion = 1
    var version = Self.currentVersion
    var memberId: String
    var me: Data
    var services: Data?
    var notInWorship = false
    var servicesSavedAt: Date?

    func snapshot() -> LaunchSnapshot? {
        guard version == Self.currentVersion,
              let me = try? JSONDecoder().decode(Me.self, from: me),
              me.id == memberId
        else { return nil }
        let services = self.services.flatMap { try? JSONDecoder().decode(ServicesResponse.self, from: $0) }
        return LaunchSnapshot(
            me: me,
            services: services,
            notInWorship: services == nil && notInWorship,
            servicesSavedAt: services != nil || notInWorship ? servicesSavedAt : nil
        )
    }

    mutating func keepMe(_ bytes: Data, memberId id: String) {
        if id != memberId { services = nil; notInWorship = false; servicesSavedAt = nil }
        memberId = id
        me = bytes
    }
}

/// The phone's copy: one small file in Application Support, readable after the first unlock (as the Keychain's
/// tokens are), never in a backup.
final class FileLaunchCache: LaunchCaching, @unchecked Sendable {
    private let url: URL
    private let lock = NSLock()

    init(directory: URL? = nil) {
        let base = directory
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        url = base.appendingPathComponent("LaunchCache", isDirectory: true).appendingPathComponent("snapshot.json")
    }

    func load() -> LaunchSnapshot? {
        lock.withLock { read()?.snapshot() }
    }

    func saveMe(_ bytes: Data, memberId: String) {
        lock.withLock {
            var envelope = read() ?? LaunchEnvelope(memberId: memberId, me: bytes)
            envelope.keepMe(bytes, memberId: memberId)
            write(envelope)
        }
    }

    func saveServices(_ bytes: Data, memberId: String, at: Date) {
        lock.withLock {
            // Services with no `me` kept for the same person are never written: the launch could not show them.
            guard var envelope = read(), envelope.memberId == memberId else { return }
            envelope.services = bytes
            envelope.notInWorship = false
            envelope.servicesSavedAt = at
            write(envelope)
        }
    }

    func saveNotInWorship(memberId: String, at: Date) {
        lock.withLock {
            guard var envelope = read(), envelope.memberId == memberId else { return }
            envelope.services = nil
            envelope.notInWorship = true
            envelope.servicesSavedAt = at
            write(envelope)
        }
    }

    func clear() {
        lock.withLock { try? FileManager.default.removeItem(at: url) }
    }

    private func read() -> LaunchEnvelope? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(LaunchEnvelope.self, from: data)
    }

    /// Best effort: a copy that cannot be written only means the next launch with no signal shows less.
    private func write(_ envelope: LaunchEnvelope) {
        do {
            let folder = url.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var excluded = folder
            try? excluded.setResourceValues(values)
            let data = try JSONEncoder().encode(envelope)
            #if os(iOS)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try data.write(to: url, options: .atomic)
            #endif
        } catch {
            try? FileManager.default.removeItem(at: url)
        }
    }
}

/// In memory, one per model: the tests' default, so a test never reads a copy another test left.
final class MemoryLaunchCache: LaunchCaching, @unchecked Sendable {
    private let lock = NSLock()
    private var envelope: LaunchEnvelope?

    init() {}

    func load() -> LaunchSnapshot? { lock.withLock { envelope?.snapshot() } }

    func saveMe(_ bytes: Data, memberId: String) {
        lock.withLock {
            var next = envelope ?? LaunchEnvelope(memberId: memberId, me: bytes)
            next.keepMe(bytes, memberId: memberId)
            envelope = next
        }
    }

    func saveServices(_ bytes: Data, memberId: String, at: Date) {
        lock.withLock {
            guard var next = envelope, next.memberId == memberId else { return }
            next.services = bytes
            next.notInWorship = false
            next.servicesSavedAt = at
            envelope = next
        }
    }

    func saveNotInWorship(memberId: String, at: Date) {
        lock.withLock {
            guard var next = envelope, next.memberId == memberId else { return }
            next.services = nil
            next.notInWorship = true
            next.servicesSavedAt = at
            envelope = next
        }
    }

    func clear() { lock.withLock { envelope = nil } }
}
