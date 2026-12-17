import Foundation
import Security

/// Where the tokens live between launches: the Keychain, this device only, readable after the
/// first unlock (so a background refresh can run). Never `UserDefaults`, never iCloud.
protocol TokenStoring: Sendable {
    /// nil when there is no session; throws when the Keychain cannot answer right now.
    func load() throws -> TokenSet?
    func save(_ tokens: TokenSet) throws
    func clear()
}

struct KeychainTokenStore: TokenStoring {
    var service = "com.owtBackstage.app.session"
    var account = "app-auth"

    struct KeychainError: Error { let status: OSStatus }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func load() throws -> TokenSet? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        // errSecInteractionNotAllowed (before the first unlock) and the like: not «no session».
        guard status == errSecSuccess, let data = item as? Data else { throw KeychainError(status: status) }
        // An unreadable item is no usable session; it is replaced at the next sign-in.
        return try? JSONDecoder().decode(TokenSet.self, from: data)
    }

    func save(_ tokens: TokenSet) throws {
        let data = try JSONEncoder().encode(tokens)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let add = query.merging(attributes) { _, new in new }
            let added = SecItemAdd(add as CFDictionary, nil)
            guard added == errSecSuccess else { throw KeychainError(status: added) }
        } else if status != errSecSuccess {
            throw KeychainError(status: status)
        }
    }

    func clear() {
        SecItemDelete(query as CFDictionary)
    }
}

/// In-memory store for tests and SwiftUI previews.
final class MemoryTokenStore: TokenStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: TokenSet?
    /// Test hooks: make the next loads or saves fail like a locked Keychain.
    var failLoads = false
    var failSaves = false

    init(_ tokens: TokenSet? = nil) { self.tokens = tokens }

    func load() throws -> TokenSet? {
        try lock.withLock {
            if failLoads { throw KeychainTokenStore.KeychainError(status: errSecInteractionNotAllowed) }
            return tokens
        }
    }

    func save(_ tokens: TokenSet) throws {
        try lock.withLock {
            if failSaves { throw KeychainTokenStore.KeychainError(status: errSecInteractionNotAllowed) }
            self.tokens = tokens
        }
    }
    func clear() { lock.withLock { tokens = nil } }
}

/// The «delete sent» mark (AD1 D5 step 4): set just before «Eliminar mi cuenta»'s POST, kept beside the tokens, so
/// whatever ends the session next (on a background call or a relaunch) reads as the deletion. A server that already
/// erased the account may only say `invalid_token` or `invalid_grant`, which on their own mean «sign in again».
protocol DeleteMarkStoring: Sendable {
    func isSet() -> Bool
    func set()
    func clear()
}

/// The mark in the Keychain, next to the tokens' item, this device only. Read once, then known in memory.
final class KeychainDeleteMark: DeleteMarkStoring, @unchecked Sendable {
    private let service: String
    private let account: String
    private let lock = NSLock()
    /// What the Keychain last said; nil until read. A Keychain that cannot answer yet is asked again next time.
    private var known: Bool?

    init(service: String = "com.owtBackstage.app.session", account: String = "delete-sent") {
        self.service = service
        self.account = account
    }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func isSet() -> Bool {
        lock.withLock {
            if let cached = known { return cached }
            var q = query
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            switch SecItemCopyMatching(q as CFDictionary, nil) {
            case errSecSuccess:
                known = true
                return true
            case errSecItemNotFound:
                known = false
                return false
            default:
                // errSecInteractionNotAllowed and the like: not known yet.
                return false
            }
        }
    }

    func set() {
        lock.withLock {
            let attributes: [String: Any] = [
                kSecValueData as String: Data("1".utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            ]
            if SecItemUpdate(query as CFDictionary, attributes as CFDictionary) == errSecItemNotFound {
                let add = query.merging(attributes) { _, new in new }
                SecItemAdd(add as CFDictionary, nil)
            }
            // Even if the Keychain refused it, this launch still reads the deletion as one.
            known = true
        }
    }

    func clear() {
        lock.withLock {
            SecItemDelete(query as CFDictionary)
            known = false
        }
    }
}

/// In-memory mark for tests and SwiftUI previews.
final class MemoryDeleteMark: DeleteMarkStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var marked: Bool

    init(_ marked: Bool = false) { self.marked = marked }

    func isSet() -> Bool { lock.withLock { marked } }
    func set() { lock.withLock { marked = true } }
    func clear() { lock.withLock { marked = false } }
}
