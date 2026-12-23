import Foundation

/// What the phone keeps so the songs of the next services open with no signal (2026-12-23): each song exactly as the
/// server sent it, decoded with the decoder a live answer goes through. `LaunchCache`'s rules: one person at a time,
/// cleared by every way out of a session, never in a backup, readable after the first unlock. Covers and mixes are
/// not kept.
struct KeptSong: Equatable, Sendable {
    let slug: String
    let savedAt: Date
    /// When the person last opened it; nil for one only downloaded ahead.
    let openedAt: Date?
}

protocol SongCaching: Sendable {
    /// The songs kept for this person.
    func kept(memberId: String) -> [KeptSong]
    func load(slug: String, memberId: String) -> SongDetail?
    /// `opened`: the person opened it, so it may outlast the services it came from.
    func save(_ bytes: Data, slug: String, memberId: String, at: Date, opened: Bool)
    /// A kept song was opened from its copy.
    func markOpened(slug: String, memberId: String, at: Date)
    func remove(slug: String, memberId: String)
    func clear()
}

/// Which songs the phone keeps.
enum SongKeeping {
    static let services = 3
    /// Songs the person opened that no upcoming service has.
    static let recentlyOpened = 30
    /// A copy younger than this is not read again ahead of time (opening the song always reads it).
    static let freshFor: TimeInterval = 12 * 60 * 60

    struct Plan: Equatable {
        /// To read now, one after another.
        let download: [String]
        /// To let go of.
        let remove: [String]
    }

    /// The songs of three upcoming services with a setlist, the ones the person serves in first and then the next
    /// ones, each song once.
    static func wanted(_ list: [AppService]) -> [String] {
        func slugs(_ service: AppService) -> [String] {
            service.songs.compactMap(\.slug).filter { !$0.isEmpty }
        }
        let withSetlist = list.filter { !slugs($0).isEmpty }
        let chosen = (withSetlist.filter(\.isMine) + withSetlist.filter { !$0.isMine }).prefix(services)
        var seen: Set<String> = []
        return chosen.flatMap(slugs).filter { seen.insert($0).inserted }
    }

    static func plan(_ list: [AppService], kept: [KeptSong], now: Date) -> Plan {
        let upcoming = wanted(list)
        let fresh = Set(kept.filter { copy in
            let age = now.timeIntervalSince(copy.savedAt)
            // A copy «from the future» (the phone's clock moved back) is read again.
            return age >= 0 && age < freshFor
        }.map(\.slug))
        let stays = Set(upcoming)
        let others = kept
            .filter { !stays.contains($0.slug) }
            .sorted { ($0.openedAt ?? .distantPast) > ($1.openedAt ?? .distantPast) }
        let recent = Set(others.filter { $0.openedAt != nil }.prefix(recentlyOpened).map(\.slug))
        return Plan(
            download: upcoming.filter { !fresh.contains($0) },
            remove: others.map(\.slug).filter { !recent.contains($0) }
        )
    }
}

/// The list of what is kept, versioned, so a later build that changes it reads an older one as nothing kept.
private struct SongCacheIndex: Codable {
    static let currentVersion = 1

    struct Entry: Codable {
        /// The song's file: a made-up name, because a slug is not always one.
        var file: String
        var savedAt: Date
        var openedAt: Date?
    }

    var version = Self.currentVersion
    var memberId: String
    var songs: [String: Entry] = [:]
}

/// The phone's copy: a folder in Application Support with one small file per song and the list of them.
final class FileSongCache: SongCaching, @unchecked Sendable {
    private let folder: URL
    private let lock = NSLock()

    init(directory: URL? = nil) {
        let base = directory
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        folder = base.appendingPathComponent("SongCache", isDirectory: true)
    }

    private var indexURL: URL { folder.appendingPathComponent("index.json") }

    func kept(memberId: String) -> [KeptSong] {
        lock.withLock {
            guard let index = read(memberId) else { return [] }
            return index.songs.map { KeptSong(slug: $0.key, savedAt: $0.value.savedAt, openedAt: $0.value.openedAt) }
        }
    }

    func load(slug: String, memberId: String) -> SongDetail? {
        lock.withLock {
            guard let entry = read(memberId)?.songs[slug],
                  let data = try? Data(contentsOf: folder.appendingPathComponent(entry.file))
            else { return nil }
            return (try? JSONDecoder().decode(SongResponse.self, from: data))?.song
        }
    }

    func save(_ bytes: Data, slug: String, memberId: String, at: Date, opened: Bool) {
        lock.withLock {
            var index: SongCacheIndex
            if let mine = read(memberId) {
                index = mine
            } else {
                // Nothing kept, or another person's: theirs goes before anything of this one's is written.
                try? FileManager.default.removeItem(at: folder)
                index = SongCacheIndex(memberId: memberId)
            }
            let before = index.songs[slug]
            let entry = SongCacheIndex.Entry(
                file: before?.file ?? "\(UUID().uuidString).json",
                savedAt: at,
                openedAt: opened ? at : before?.openedAt
            )
            // Best effort: a song that cannot be written keeps the copy it had, if any.
            do {
                try prepareFolder()
                try write(bytes, to: folder.appendingPathComponent(entry.file))
                index.songs[slug] = entry
                try write(JSONEncoder().encode(index), to: indexURL)
            } catch {}
        }
    }

    func markOpened(slug: String, memberId: String, at: Date) {
        lock.withLock {
            guard var index = read(memberId), index.songs[slug] != nil else { return }
            index.songs[slug]?.openedAt = at
            if let data = try? JSONEncoder().encode(index) { try? write(data, to: indexURL) }
        }
    }

    func remove(slug: String, memberId: String) {
        lock.withLock {
            guard var index = read(memberId), let entry = index.songs.removeValue(forKey: slug) else { return }
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(entry.file))
            if let data = try? JSONEncoder().encode(index) { try? write(data, to: indexURL) }
        }
    }

    func clear() {
        lock.withLock { try? FileManager.default.removeItem(at: folder) }
    }

    /// The list, only when it is this person's.
    private func read(_ memberId: String) -> SongCacheIndex? {
        guard let data = try? Data(contentsOf: indexURL),
              let index = try? JSONDecoder().decode(SongCacheIndex.self, from: data),
              index.version == SongCacheIndex.currentVersion, index.memberId == memberId
        else { return nil }
        return index
    }

    private func prepareFolder() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = folder
        try? excluded.setResourceValues(values)
    }

    private func write(_ data: Data, to url: URL) throws {
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: .atomic)
        #endif
    }
}
