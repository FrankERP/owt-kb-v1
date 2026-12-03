import Foundation

// «Editar setlist» (A-W5, spec `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`): an
// admin changes ONE service's live setlist, through `/admin`'s own writer (`saveSetlist`) and its
// notices. This file holds the app's side of the contract:
//
//  - the editor read (`GET /api/app/v1/admin/setlists/{roleId}`, app/utils/appSetlistEdit.ts): the web
//    editor's read under the web editor's own gate, so a target the web refuses is read-only here too;
//  - the save body, key for key as `native/contract/setlist-edit-bodies.json` says;
//  - `SetlistEditState`, the one place that decides what an answer does (D8). Its rules: every edit
//    is local until «Guardar»; a body that may have landed is never rebuilt, only sent again as it
//    was; and nothing is called «guardado» that a read has not shown stored.

// MARK: The wire

/// `GET /api/app/v1/admin/setlists/{roleId}`.
struct SetlistEditorRead: Decodable, Equatable, Sendable {
    struct Role: Decodable, Equatable, Sendable {
        let id: String
        let kind: AppService.Kind
        let date: String
        let title: String
        let published: Bool
        let worshipNight: Bool
    }

    struct Lead: Decodable, Equatable, Hashable, Sendable {
        let id: String
        /// `nil` when no read names them (they left the team).
        let name: String?
        /// In the worship night's Lead now. A leader who is not blocks «Guardar» until cleared.
        let inLead: Bool
    }

    struct Song: Decodable, Equatable, Sendable {
        let songId: String
        let title: String
        let author: String?
        let originalKey: String?
        let playKey: String
        let medleyTag: String?
        let leads: [Lead]
    }

    struct Member: Decodable, Equatable, Hashable, Sendable {
        let id: String
        let name: String
    }

    let role: Role
    /// The web editor's own gate (`canEditSetlistResponse`): false means read-only, with `issue`.
    let editable: Bool
    let issue: String?
    /// Only when editable: what the save sends back, so a save over a changed setlist is refused.
    let observed: ObservedTarget?
    let songs: [Song]
    /// A worship night's Lead: the only people a song may name as its leaders.
    let leadRoster: [Member]
    /// Song id → the last day it was played (8 weeks), for the «Se tocó hace poco» line.
    let recentSongs: [String: String]
    let previousKeys: [String: [String]]
}

/// One row of the save body: the server's spelling. `medley_tag` is always present (`null` = none)
/// and `leadIds` always an array, as the contract fixture pins them.
struct SetlistSaveSong: Encodable, Equatable, Sendable {
    let songId: String
    let playKey: String
    let medleyTag: String?
    let leadIds: [String]

    private enum CodingKeys: String, CodingKey {
        case songId
        case playKey = "play_key"
        case medleyTag = "medley_tag"
        case leadIds
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(songId, forKey: .songId)
        try c.encode(playKey, forKey: .playKey)
        try c.encode(medleyTag, forKey: .medleyTag)
        try c.encode(leadIds, forKey: .leadIds)
    }
}

/// `PUT /api/app/v1/admin/setlists/{roleId}`. `date` is the service's date as read: the server
/// refuses the save if the service moved since (D4).
struct SetlistSaveBody: Encodable, Equatable, Sendable {
    let date: String
    let observed: ObservedTarget
    let songs: [SetlistSaveSong]
}

/// What became of one save (D7, D8).
enum SetlistSaveOutcome: Equatable, Sendable {
    /// `200`: the writer committed.
    case saved
    /// The server answered, and nothing was written: the code picks the line (D10).
    case refused(status: Int, code: String, position: Int?)
    /// `503 unavailable`: a gate could not read; nothing was written, the same body may go again.
    case retry
    /// It may have landed: a writer throw, a lost or unreadable answer. Only a read settles it.
    case unknown

    private struct Answer: Decodable {
        let ok: Bool?
        let refused: Bool?
        let code: String?
        let position: Int?
    }

    /// The door's answer read as an outcome. Pure, so each mapping has its own XCTest.
    static func from(status: Int, data: Data) -> SetlistSaveOutcome {
        let answer = try? JSONDecoder().decode(Answer.self, from: data)
        switch status {
        case 200..<300:
            return answer?.ok == true ? .saved : .unknown
        case 503:
            return answer?.code == "unavailable" ? .retry : .unknown
        case 400, 403, 404, 409:
            // A 403 or 404 from the guard has no `code`; it is still an answer, and nothing was written.
            let code = answer?.code ?? (status == 403 ? "forbidden" : status == 404 ? "not_found" : "invalid_request")
            // The writer's «legacy state could not be verified»: as unknown as a lost answer.
            if code == "bootstrap_outcome_unknown" { return .unknown }
            return .refused(status: status, code: code, position: answer?.position)
        default:
            return .unknown
        }
    }
}

// MARK: The rules the writer applies, ported

enum SetlistKeys {
    /// The writer's `play_key` limit, in UTF-16 units as JavaScript counts.
    static let maxLength = 24

    /// The writer's normalization (`normalizeShortText`): NFC, trimmed, inner whitespace collapsed
    /// to one space. The phone sends keys already normalized, so what is stored is what was sent.
    static func normalize(_ raw: String) -> String {
        let nfc = raw.precomposedStringWithCanonicalMapping
        let collapsed = nfc.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        return collapsed.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func tooLong(_ key: String) -> Bool { key.utf16.count > maxLength }
}

// MARK: The editor's state

/// One song of the admin's working list: W1's `DraftSong` (so the proposal editor's row draws it)
/// plus a worship night's leaders.
struct SetlistRow: Equatable, Identifiable, Sendable {
    var song: DraftSong
    var leads: [SetlistEditorRead.Lead]

    var id: UUID { song.id }
    /// A leader who is no longer in the worship night's Lead (the web's «Ya no está en Lead»).
    var hasStaleLeader: Bool { leads.contains { !$0.inLead } }
    var keyTooLong: Bool { SetlistKeys.tooLong(song.playKey) }
}

/// The «Editar setlist» sheet's state and every transition an answer causes (D8). Pure: no network,
/// no clock, so each rule has its own XCTest.
struct SetlistEditState: Equatable, Sendable {
    enum Notice: Equatable, Sendable {
        /// Someone else changed the service or its setlist: the admin's list was not saved.
        case stale
        case dateChanged
        /// The row (0-based) whose song left the catalogue.
        case unknownSong(row: Int?)
        case leadChanged
        /// A target the web must fix (`invalid_content`, `integrity_conflict`, `ambiguous_target`).
        case needsWeb
        /// `400`: the app sent something the server does not accept.
        case invalid
        case forbidden
        case notFound
        /// A gate could not read: nothing was written, «Intentar de nuevo» sends the same body.
        case retry
        /// Any other refusal.
        case notSaved
        /// It may have landed; a read is on its way (or about to be).
        case checking
        /// The read after an unknown answer shows nothing landed YET: «Revisar de nuevo» or «Guardar de nuevo».
        case notYet
        /// The read after an unknown answer failed: «Revisar de nuevo» or «Descartar y volver a cargar».
        case unknownUnread
    }

    let roleId: String
    private(set) var landed: SetlistEditorRead
    var rows: [SetlistRow]
    /// The body that may have landed (in flight, or unsettled). Every resend is THIS body (D8).
    private(set) var pending: SetlistSaveBody?
    private(set) var saving = false
    private(set) var notice: Notice?
    /// The answer to the last unknown was a resend: a `stale_revision` then needs a read first.
    private(set) var resent = false
    /// Bumped when a save is known stored: the sheet re-reads, toasts and closes.
    private(set) var saves = 0
    /// A save is known stored and the sheet is closing: nothing is editable or unsaved any more,
    /// so the page re-read in between can't take a second tap or a «¿Salir sin guardar?».
    private(set) var done = false

    init(loaded: SetlistEditorRead) {
        roleId = loaded.role.id
        landed = loaded
        rows = Self.rows(of: loaded)
    }

    private static func rows(of read: SetlistEditorRead) -> [SetlistRow] {
        guard read.editable else { return [] }
        return read.songs.map { song in
            SetlistRow(
                song: DraftSong(
                    songId: song.songId, title: song.title, author: song.author, key: song.originalKey,
                    // Normalized on load, and the landed fingerprint is normalized too, so this alone
                    // never marks the list changed (D6).
                    playKey: SetlistKeys.normalize(song.playKey),
                    medleyTag: song.medleyTag,
                    previousKeys: read.previousKeys[song.songId] ?? []
                ),
                leads: read.role.worshipNight ? song.leads : []
            )
        }
    }

    // MARK: What the screen asks

    var editable: Bool { landed.editable && landed.observed != nil }
    var worshipNight: Bool { landed.role.worshipNight }
    var published: Bool { landed.role.published }

    /// Edits are local; none while a body is unsettled (a resend must stay the same body).
    var canEdit: Bool { !done && editable && pending == nil && !saving && notice != .forbidden && notice != .notFound }

    var isDirty: Bool { !done && Self.fingerprint(rows) != Self.fingerprint(Self.rows(of: landed)) }

    var staleLeaderRows: [Int] { rows.indices.filter { rows[$0].hasStaleLeader } }
    var longKeyRows: [Int] { rows.indices.filter { rows[$0].keyTooLong } }

    /// What keeps «Guardar» off, in the admin's words; nil when nothing does.
    var blocker: String? {
        if !staleLeaderRows.isEmpty { return SetlistEditCopy.staleLeaderBlocks }
        if !longKeyRows.isEmpty { return SetlistEditCopy.longKeyBlocks }
        if rows.count > ProposalLimits.songsMax { return "Un setlist puede tener hasta \(ProposalLimits.songsMax) canciones." }
        return nil
    }

    /// A refusal only «Volver a cargar» clears: saving the same list again would be refused again.
    var reloadNeeded: Bool {
        switch notice {
        case .stale, .dateChanged, .leadChanged, .needsWeb, .invalid, .notSaved: true
        default: false
        }
    }

    /// «Guardar»: the list differs from what landed, nothing blocks it, nothing is unsettled (D8).
    var canSave: Bool { canEdit && isDirty && blocker == nil && !reloadNeeded }

    /// What the confirmation says changes, in plain words (D8).
    var changes: SetlistChanges { SetlistChanges(from: Self.rows(of: landed), to: rows) }

    // MARK: Editing

    mutating func add(songId: String, title: String, author: String?, key: String?, previousKeys: [String]) {
        guard canEdit, rows.count < ProposalLimits.songsMax, !rows.contains(where: { $0.song.songId == songId }) else { return }
        rows.append(SetlistRow(
            song: DraftSong(songId: songId, title: title, author: author, key: key, playKey: SetlistKeys.normalize(key ?? ""), medleyTag: nil, previousKeys: previousKeys),
            leads: []
        ))
        clearSettledNotice()
    }

    mutating func setPreviousKeys(_ byId: [String: [String]]) {
        for i in rows.indices { if let keys = byId[rows[i].song.songId] { rows[i].song.previousKeys = keys } }
    }

    mutating func remove(at offsets: IndexSet, newTag: () -> String = MedleyTags.random) {
        guard canEdit else { return }
        for i in offsets.sorted(by: >) where rows.indices.contains(i) { rows.remove(at: i) }
        renormalize(newTag: newTag)
        clearSettledNotice()
    }

    mutating func move(from source: IndexSet, to destination: Int, newTag: () -> String = MedleyTags.random) {
        guard canEdit else { return }
        let moving = source.sorted().filter { rows.indices.contains($0) }
        let items = moving.map { rows[$0] }
        var rest = rows.enumerated().filter { !moving.contains($0.offset) }.map(\.element)
        let before = moving.filter { $0 < destination }.count
        let at = min(max(destination - before, 0), rest.count)
        rest.insert(contentsOf: items, at: at)
        rows = rest
        renormalize(newTag: newTag)
        clearSettledNotice()
    }

    mutating func setPlayKey(_ key: String, at index: Int) {
        guard canEdit, rows.indices.contains(index) else { return }
        rows[index].song.playKey = SetlistKeys.normalize(key)
        clearSettledNotice()
    }

    mutating func toggleMedley(at index: Int, newTag: () -> String = MedleyTags.random) {
        guard canEdit else { return }
        apply(MedleyTags.toggle(rows.map(\.song.medleyTag), at: index, newTag: newTag))
        clearSettledNotice()
    }

    /// A worship night's song names one or two leaders from Lead; a stale one may only be removed.
    mutating func setLeads(_ ids: [String], at index: Int) {
        guard canEdit, worshipNight, rows.indices.contains(index) else { return }
        let current = rows[index].leads
        var next: [SetlistEditorRead.Lead] = []
        for id in ids where !next.contains(where: { $0.id == id }) {
            if let member = landed.leadRoster.first(where: { $0.id == id }) {
                next.append(.init(id: member.id, name: member.name, inLead: true))
            } else if let kept = current.first(where: { $0.id == id }) {
                // Kept only as it was: never added anew, so it can only be cleared.
                next.append(kept)
            }
        }
        rows[index].leads = Array(next.prefix(2))
        clearSettledNotice()
    }

    private mutating func renormalize(newTag: () -> String) {
        apply(MedleyTags.normalize(rows.map(\.song.medleyTag), newTag: newTag))
    }

    private mutating func apply(_ tags: [String?]) {
        for i in rows.indices where i < tags.count { rows[i].song.medleyTag = tags[i] }
    }

    /// A refusal the admin can act on in place (a removed song, an «unknown song» marked) closes with
    /// the next edit.
    private mutating func clearSettledNotice() {
        if case .unknownSong = notice { notice = nil }
    }

    // MARK: Saving

    /// The exact body for the list on screen: built ONCE per save (D8).
    func body() -> SetlistSaveBody? {
        guard let observed = landed.observed else { return nil }
        return SetlistSaveBody(
            date: landed.role.date,
            observed: observed,
            songs: rows.map {
                SetlistSaveSong(
                    songId: $0.song.songId,
                    playKey: SetlistKeys.normalize($0.song.playKey),
                    medleyTag: $0.song.medleyTag,
                    leadIds: $0.leads.map(\.id)
                )
            }
        )
    }

    /// The body for «Guardar», and the sheet now saving; nil when it may not save now.
    mutating func beginSave() -> SetlistSaveBody? {
        guard canSave, let body = body() else { return nil }
        pending = body
        saving = true
        resent = false
        notice = nil
        return body
    }

    /// «Guardar de nuevo» / «Intentar de nuevo»: the SAME body, never rebuilt from the list.
    mutating func beginResend() -> SetlistSaveBody? {
        guard let pending, !saving, notice == .notYet || notice == .retry else { return nil }
        saving = true
        resent = true
        notice = nil
        return pending
    }

    /// What one save's answer does. True when the sheet must read the setlist again to settle it.
    @discardableResult
    mutating func finishSave(_ outcome: SetlistSaveOutcome) -> Bool {
        saving = false
        switch outcome {
        case .saved:
            pending = nil
            done = true
            saves += 1
            return false
        case .retry:
            notice = .retry
            return false
        case .unknown:
            notice = .checking
            return true
        case .refused(let status, let code, let position):
            // A resend answered «stale» may be a first attempt that landed meanwhile: a read decides.
            if resent, code == "stale_revision" || code == "bootstrap_completed_reload" {
                notice = .checking
                return true
            }
            pending = nil
            notice = Self.notice(status: status, code: code, position: position)
            return false
        }
    }

    static func notice(status: Int, code: String, position: Int?) -> Notice {
        switch code {
        case "stale_revision", "bootstrap_completed_reload": return .stale
        case "date_changed": return .dateChanged
        case "unknown_song": return .unknownSong(row: position.map { $0 - 1 })
        case "lead_changed": return .leadChanged
        case "invalid_content", "integrity_conflict", "ambiguous_target": return .needsWeb
        case "forbidden": return .forbidden
        case "not_found": return .notFound
        default: return status == 400 ? .invalid : .notSaved
        }
    }

    /// The read after an unknown answer (or a resend answered «stale»), D8's protocol:
    /// - the stored list equals the sent one → saved;
    /// - the setlist is exactly as the phone read it → nothing landed YET (`notYet`);
    /// - the setlist can't be compared any more (not editable from the phone) → still «maybe»;
    /// - otherwise someone else wrote → `stale`.
    mutating func settle(with read: SetlistEditorRead) {
        guard let sent = pending, notice == .checking || notice == .notYet || notice == .unknownUnread else { return }
        if read.editable, Self.stored(read) == Self.sent(sent) {
            pending = nil
            notice = nil
            done = true
            saves += 1
        } else if !read.editable {
            // A draft overlay or a duplicate hides the stored list: saying «no se guardaron» would
            // be a guess. The admin can look again or discard and reload.
            notice = .unknownUnread
        } else if read.editable, read.observed == sent.observed, read.role.date == sent.date {
            notice = .notYet
        } else {
            pending = nil
            notice = .stale
        }
    }

    /// The read after an unknown answer failed: still «maybe».
    mutating func settleFailed() {
        guard pending != nil else { return }
        notice = .unknownUnread
    }

    /// «Revisar de nuevo»: the sheet reads again; the notice says so meanwhile.
    mutating func beginCheck() -> Bool {
        guard pending != nil, !saving, notice == .notYet || notice == .unknownUnread else { return false }
        notice = .checking
        return true
    }

    /// «Volver a cargar» / «Descartar y volver a cargar»: the ONE path that adopts what the server
    /// holds, the admin's list replaced. Never while a body is in flight.
    mutating func reload(from fresh: SetlistEditorRead) {
        guard !saving else { return }
        self = SetlistEditState(loaded: fresh)
    }

    /// Closes a notice the admin has read, when nothing hangs on it.
    mutating func dismissNotice() {
        switch notice {
        case .unknownSong: notice = nil
        default: break
        }
    }

    // MARK: «Stored equals sent»

    /// One row as the writer stores it: song, normalized key, its medley GROUP (tags are text the
    /// server keeps, but only who is linked with whom is compared) and its leaders.
    struct Fingerprint: Equatable, Sendable {
        let songId: String
        let playKey: String
        let group: Int?
        let leadIds: [String]
    }

    private static func groups(_ tags: [String?]) -> [Int?] {
        var next = 0
        var out: [Int?] = []
        for (i, tag) in tags.enumerated() {
            guard let tag, !tag.isEmpty else { out.append(nil); continue }
            if i > 0, let previous = out[i - 1], tags[i - 1] == tag {
                out.append(previous)
            } else {
                out.append(next)
                next += 1
            }
        }
        return out
    }

    static func fingerprint(_ rows: [SetlistRow]) -> [Fingerprint] {
        let g = groups(rows.map(\.song.medleyTag))
        return rows.enumerated().map { i, row in
            Fingerprint(songId: row.song.songId, playKey: SetlistKeys.normalize(row.song.playKey), group: g[i], leadIds: row.leads.map(\.id))
        }
    }

    static func stored(_ read: SetlistEditorRead) -> [Fingerprint] {
        let g = groups(read.songs.map(\.medleyTag))
        return read.songs.enumerated().map { i, song in
            Fingerprint(songId: song.songId, playKey: SetlistKeys.normalize(song.playKey), group: g[i], leadIds: song.leads.map(\.id))
        }
    }

    static func sent(_ body: SetlistSaveBody) -> [Fingerprint] {
        let g = groups(body.songs.map(\.medleyTag))
        return body.songs.enumerated().map { i, song in
            Fingerprint(songId: song.songId, playKey: song.playKey, group: g[i], leadIds: song.leadIds)
        }
    }
}

/// What a save changes, for the confirmation (D8): added, removed, moved, keys.
struct SetlistChanges: Equatable, Sendable {
    var added: [String] = []
    var removed: [String] = []
    var moved = false
    var keys: [String] = []
    var medleys = false
    var leaders = false
    var clears = false

    init(from before: [SetlistRow], to after: [SetlistRow]) {
        let beforeIds = before.map(\.song.songId)
        let afterIds = after.map(\.song.songId)
        added = after.filter { !beforeIds.contains($0.song.songId) }.map(\.song.title)
        removed = before.filter { !afterIds.contains($0.song.songId) }.map(\.song.title)
        let common = afterIds.filter { beforeIds.contains($0) }
        moved = beforeIds.filter { afterIds.contains($0) } != common
        for row in after {
            guard let old = before.first(where: { $0.song.songId == row.song.songId }) else { continue }
            if SetlistKeys.normalize(old.song.playKey) != SetlistKeys.normalize(row.song.playKey) {
                keys.append(row.song.playKey.isEmpty ? "\(row.song.title): sin tono" : "\(row.song.title): \(row.song.playKey)")
            }
            if old.leads.map(\.id) != row.leads.map(\.id) { leaders = true }
        }
        medleys = Self.links(before) != Self.links(after)
        clears = !before.isEmpty && after.isEmpty
    }

    /// Who is linked with whom in a medley, by song: what «Cambian los medleys» compares.
    private static func links(_ rows: [SetlistRow]) -> Set<String> {
        var out = Set<String>()
        for i in rows.indices.dropLast() where MedleyTags.linked(rows.map(\.song.medleyTag), at: i) {
            out.insert(rows[i].song.songId + "|" + rows[i + 1].song.songId)
        }
        return out
    }

    /// The lines the confirmation lists.
    var lines: [String] {
        var out: [String] = []
        if !added.isEmpty { out.append("Agregas: \(added.joined(separator: ", "))") }
        if !removed.isEmpty { out.append("Quitas: \(removed.joined(separator: ", "))") }
        if moved { out.append("Cambia el orden") }
        if !keys.isEmpty { out.append("Tonos: \(keys.joined(separator: ", "))") }
        if medleys { out.append("Cambian los medleys") }
        if leaders { out.append("Cambia quién dirige") }
        return out
    }
}

// MARK: The words (D10)

/// Every line the sheet shows. The server's codes are data: no server text reaches the screen.
enum SetlistEditCopy {
    static let title = "Editar setlist"
    static let subtitle = "Canciones, tonos y medleys"
    static let saved = "Setlist guardado"
    static let confirmTitle = "¿Guardar el setlist?"
    static let noticePublished = "Se avisará al equipo."
    static let noticeDraft = "Es un borrador: no se avisa a nadie todavía."
    static let clears = "El setlist quedará vacío."
    static let staleLeaderBlocks = "Quita a quien ya no está en Lead para poder guardar."
    static let longKeyBlocks = "Un tono es demasiado largo (máximo 24). Elige otro para poder guardar."
    static let staleLeader = "Ya no está en Lead"
    static let unnamedLeader = "Alguien que ya no está en Lead"
    static let longKey = "Tono demasiado largo (máximo 24)"
    static let readOnlyWeb = "Este setlist no se puede editar aquí; revísalo en la web."
    static let checking = "Revisando si se guardó…"
    static let unknown = "No sabemos si se guardó."

    /// The read-only line for each issue the web gate answers.
    static func issue(_ issue: String?) -> String {
        switch issue {
        case "duplicate": "Este servicio tiene más de un setlist guardado. Resuélvelo en la web antes de editar."
        case "draft_conflict": "Hay un borrador sin publicar de este setlist en Studio. Publícalo o descártalo en la web antes de editar."
        case "invalid_target": "El setlist de este servicio tiene datos inconsistentes. Revísalo en la web."
        case "invalid_content": "El setlist guardado tiene canciones inválidas. Revísalo en la web antes de editar."
        default: readOnlyWeb
        }
    }

    static func line(for notice: SetlistEditState.Notice) -> String {
        switch notice {
        case .stale: "Alguien cambió este servicio o su setlist mientras editabas. Tus cambios no se guardaron."
        case .dateChanged: "La fecha del servicio cambió. Tus cambios no se guardaron."
        case .unknownSong: "Una de las canciones ya no está en el catálogo. Quítala y guarda de nuevo."
        case .leadChanged: "Cambió quién está en Lead mientras editabas. Tus cambios no se guardaron."
        case .needsWeb: "Este setlist tiene un problema; arréglalo en la web."
        case .invalid: "No se pudo guardar (la app envió algo que el servidor no acepta)."
        case .forbidden: "Ya no tienes permiso para editar setlists."
        case .notFound: "Este servicio ya no existe."
        case .retry: "No se pudo guardar; intenta de nuevo."
        case .notSaved: "No se pudo guardar."
        case .checking: checking
        case .notYet: "Todavía no aparece guardado."
        case .unknownUnread: unknown
        }
    }

    /// Every code a save can answer, and the notice it becomes. The XCTest pins this list against
    /// the contract fixture's `codes`, so a code the server can answer always has words here.
    static let codes: [String: SetlistEditState.Notice?] = [
        "idempotency_mismatch": .notSaved,
        "idempotency_key_retired": .notSaved,
        "bootstrap_completed_reload": .stale,
        "bootstrap_outcome_unknown": nil, // unknown: a read settles it
        "target_has_orphaned_dependencies": .notSaved,
        "role_date_has_dependencies": .notSaved,
        "role_has_dependencies": .notSaved,
        "legacy_approval_unverified": .notSaved,
        "stale_revision": .stale,
        "ambiguous_target": .needsWeb,
        "integrity_conflict": .needsWeb,
        "invalid_request": .invalid,
        "forbidden": .forbidden,
        "not_found": .notFound,
        "date_changed": .dateChanged,
        "invalid_content": .needsWeb,
        "unknown_song": .unknownSong(row: nil),
        "key_too_long": .invalid,
        "leads_not_allowed": .invalid,
        "lead_changed": .leadChanged,
        "outcome_unknown": nil, // unknown: a read settles it
        "unavailable": .retry,
    ]
}
