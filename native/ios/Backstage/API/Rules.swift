import Foundation

// «Reglas del planeador» on the iPhone (ADR-0091 A-M4, spec `2026-12-08-native-rules-design.md`).
// The phone is the second client of the chat's edit-by-parts check and save (ADR-0084): it reads the
// rules as the server draws them, keeps a map of what the admin wants for each clause it touched
// (D6b), derives the ops from that map against the rules as read (D6c), and shows the server's own
// words for every line. It composes no rule sentence: `ruleCopy.ts` is the one wording.

// MARK: The read (D4)

/// A place on the wire: `{ day, seat }` in the ops' words.
struct RulePattern: Codable, Hashable, Sendable {
    let day: String
    let seat: String
}

/// The rules as the server draws them. People are `pkey`s (stable, opaque) and `send` strings (what an
/// op names); never a member id.
struct RulesView: Decodable, Equatable, Sendable {
    struct Vocabulary: Decodable, Equatable, Sendable {
        struct Pattern: Decodable, Equatable, Sendable, Identifiable {
            let day: String
            let seat: String
            let code: String
            let label: String
            let pill: String
            var wire: RulePattern { RulePattern(day: day, seat: seat) }
            var id: String { code }
        }

        struct Limit: Decodable, Equatable, Sendable, Identifiable {
            let limit: String
            let op: String
            let word: String
            var id: String { limit }
        }

        let patterns: [Pattern]
        let limits: [Limit]
    }

    struct Person: Decodable, Equatable, Sendable, Identifiable {
        let pkey: String
        let send: String
        let name: String
        let photo: String?
        var id: String { pkey }
    }

    /// `true`, or `{ why }`: whether a `pool` op can name this member.
    enum Toggle: Decodable, Equatable, Sendable {
        case ok
        case no(String)

        private struct Why: Decodable { let why: String }

        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let flag = try? c.decode(Bool.self) {
                self = flag ? .ok : .no("")
            } else {
                self = .no(try c.decode(Why.self).why)
            }
        }

        var why: String? {
            if case .no(let why) = self { return why }
            return nil
        }
    }

    struct ListMember: Decodable, Equatable, Sendable, Identifiable {
        let pkey: String
        let send: String
        let name: String
        let photo: String?
        let fits: Bool
        let toggle: Toggle
        var id: String { pkey }
    }

    struct Candidate: Decodable, Equatable, Sendable, Identifiable {
        let pkey: String
        let send: String
        let name: String
        let photo: String?
        let isIn: Bool
        let toggle: Toggle
        var id: String { pkey }

        enum CodingKeys: String, CodingKey {
            case pkey, send, name, photo, toggle
            case isIn = "in"
        }
    }

    struct RuleList: Decodable, Equatable, Sendable, Identifiable {
        let list: String
        let title: String
        let members: [ListMember]
        let candidates: [Candidate]
        let outside: Int
        var id: String { list }
    }

    struct Voice: Decodable, Equatable, Sendable, Identifiable {
        let pkey: String
        let send: String
        let name: String
        let photo: String?
        let card: Bool
        let addable: Bool
        let why: String?
        var id: String { pkey }
    }

    struct Chip: Decodable, Equatable, Sendable {
        let key: String
        let tone: String
        let text: String
        let notation: String
        let note: String?
    }

    struct Week: Decodable, Equatable, Hashable, Sendable {
        let week: Int
        let pattern: RulePattern
    }

    struct Count: Decodable, Equatable, Sendable {
        let pattern: RulePattern
        let limit: String
        let value: Int?
        let minus: Int?

        var amount: RuleAmount { minus.map(RuleAmount.minus) ?? .value(value ?? 0) }
    }

    struct Clauses: Decodable, Equatable, Sendable {
        let never: [RulePattern]
        let weeks: [Week]
        let counts: [Count]
        let cadence: Bool
        let exempt: Bool
        let slack: Double?

        var balance: RuleBalance { exempt ? .exempt : (slack.map(RuleBalance.slack) ?? .plain) }
    }

    struct Member: Decodable, Equatable, Sendable {
        let name: String
        let photo: String?
    }

    struct Flags: Decodable, Equatable, Sendable {
        let overlap: String?
        let nameIssue: String?
    }

    struct Card: Decodable, Equatable, Sendable, Identifiable {
        let id: String
        let pkey: String
        let person: String
        let member: Member?
        let canAdd: Bool
        let whyNot: String?
        let chips: [Chip]
        let clauses: Clauses
        let keyless: Bool
        let locked: String?
        let countsLocked: String?
        let flags: Flags

        var name: String { member?.name ?? person }
    }

    struct SentencePart: Decodable, Equatable, Sendable {
        let text: String
        let dim: Bool?
    }

    struct Pair: Decodable, Equatable, Sendable, Identifiable {
        let id: String
        let a: Person
        let b: Person
        let pattern: RulePattern?
        let sentence: [SentencePart]
        let notation: String
        let locked: String?

        var key: RuleKey? { pattern.map { RuleKey.pair(a.pkey, b.pkey, $0) } }
    }

    struct Group: Decodable, Equatable, Sendable, Identifiable {
        let id: String
        let persons: [Person]
        let pattern: RulePattern?
        let sentence: [SentencePart]
        let notation: String
        let locked: String?

        var key: RuleKey? { pattern.map { RuleKey.group(persons.map(\.pkey), $0) } }
    }

    /// How many people an instrument takes one weekend day, who goes first and who never plays it there
    /// (ADR-0103). Shown here; changed on the web or from the chat.
    struct Instrument: Decodable, Equatable, Sendable, Identifiable {
        let id: String
        let sentence: [SentencePart]
        let notation: String
        let warnings: [String]
    }

    struct Warning: Decodable, Equatable, Sendable {
        let kind: String
        let text: String
        let target: String?
    }

    let vocabulary: Vocabulary
    let lists: [RuleList]
    let voices: [Voice]
    let cards: [Card]
    let pairs: [Pair]
    let groups: [Group]
    /// Missing from a server older than ADR-0103.
    let instruments: [Instrument]?
    let warnings: [Warning]

    func card(_ pkey: String) -> Card? { cards.first { $0.pkey == pkey } }
    func voice(_ pkey: String) -> Voice? { voices.first { $0.pkey == pkey } }
    func list(_ list: String) -> RuleList? { lists.first { $0.list == list } }

    /// A pattern's place in the vocabulary (D6c's sort key), or 99 for one it does not hold.
    func place(_ pattern: RulePattern) -> Int {
        vocabulary.patterns.firstIndex { $0.wire == pattern } ?? 99
    }

    func label(_ pattern: RulePattern) -> String {
        vocabulary.patterns.first { $0.wire == pattern }?.label ?? "\(pattern.seat) \(pattern.day)"
    }

    func code(_ pattern: RulePattern) -> String {
        vocabulary.patterns.first { $0.wire == pattern }?.code ?? ""
    }

    /// Who a key names, for a line on the phone: the voice, a list row, a card, or a rule's person.
    func name(_ pkey: String) -> String {
        if let v = voice(pkey) { return v.name }
        if let c = card(pkey) { return c.name }
        for l in lists {
            if let m = l.members.first(where: { $0.pkey == pkey }) { return m.name }
            if let m = l.candidates.first(where: { $0.pkey == pkey }) { return m.name }
        }
        for p in pairs {
            if p.a.pkey == pkey { return p.a.name }
            if p.b.pkey == pkey { return p.b.name }
        }
        for g in groups {
            if let p = g.persons.first(where: { $0.pkey == pkey }) { return p.name }
        }
        return RulesCopy.someone
    }

    func photo(_ pkey: String) -> String? {
        if let v = voice(pkey) { return v.photo }
        if let c = card(pkey) { return c.member?.photo }
        for l in lists {
            if let m = l.members.first(where: { $0.pkey == pkey }) { return m.photo }
        }
        return nil
    }
}

/// The GET's answer (D4).
enum RulesRead: Equatable, Sendable {
    /// No rules document yet (A13).
    case absent
    /// `editable: false` comes with the server's reason; the view is shown, nothing can change.
    case present(editable: Bool, message: String?, rev: String?, view: RulesView)

    private struct Body: Decodable {
        let present: Bool
        let editable: Bool?
        let message: String?
        let rev: String?
        let view: RulesView?
    }

    static func decode(_ data: Data) -> RulesRead? {
        guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return nil }
        if !body.present { return .absent }
        guard let view = body.view else { return nil }
        return .present(editable: body.editable ?? false, message: body.message, rev: body.rev, view: view)
    }
}

enum RulesReadOutcome: Equatable, Sendable {
    case loaded(RulesRead)
    case forbidden
    case failed
}

// MARK: The ops (the chat's wire, `CHECK_RULE_EDITS_INPUT`)

/// One edit by parts. Encodes only the fields its `op` carries.
struct RuleOp: Encodable, Equatable, Sendable {
    struct Relative: Encodable, Equatable, Sendable { let minus: Int }

    var op: String
    var person: String?
    var pool: String?
    var add: [String]?
    var remove: [String]?
    var week: Int?
    var limit: String?
    var value: Int?
    var relative: Relative?
    var alternate: Bool?
    var exempt: Bool?
    var a: String?
    var b: String?
    var persons: [String]?
    var pattern: RulePattern?

    static func named(_ op: String, _ person: String, pattern: RulePattern? = nil) -> RuleOp {
        RuleOp(op: op, person: person, pattern: pattern)
    }
}

/// The body of a check (`{ edits }`) or a save (`{ edits, token }`), keys sorted so the same ops are
/// the same bytes.
enum RulesBody {
    private struct Check: Encodable { let edits: [RuleOp] }
    private struct Save: Encodable { let edits: [RuleOp]; let token: String }

    static func check(_ ops: [RuleOp]) -> Data { encode(Check(edits: ops)) }
    static func save(_ ops: [RuleOp], token: String) -> Data { encode(Save(edits: ops, token: token)) }

    private static func encode<T: Encodable>(_ value: T) -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return (try? encoder.encode(value)) ?? Data()
    }
}

// MARK: The draft (D6b, D6c)

/// A count's number: fixed, or «los domingos del mes menos N».
enum RuleAmount: Hashable, Sendable {
    case value(Int)
    case minus(Int)
}

/// «Fuera del balance total», nothing, or a stored «Holgura» (a base value only: the phone never sets one).
enum RuleBalance: Hashable, Sendable {
    case plain
    case exempt
    case slack(Double)
}

/// One clause the admin can want: the draft's key.
enum RuleKey: Hashable, Sendable {
    case pool(list: String, pkey: String)
    case never(pkey: String, pattern: RulePattern)
    case week(pkey: String, week: Int, pattern: RulePattern)
    case count(pkey: String, pattern: RulePattern, limit: String)
    case cadence(pkey: String)
    case balance(pkey: String)
    /// The two keys sorted.
    case pairKey(a: String, b: String, pattern: RulePattern)
    /// The keys sorted.
    case groupKey(pkeys: [String], pattern: RulePattern)

    static func pair(_ x: String, _ y: String, _ pattern: RulePattern) -> RuleKey {
        x <= y ? .pairKey(a: x, b: y, pattern: pattern) : .pairKey(a: y, b: x, pattern: pattern)
    }

    static func group(_ keys: [String], _ pattern: RulePattern) -> RuleKey {
        .groupKey(pkeys: keys.sorted(), pattern: pattern)
    }

    /// The card a clause key belongs to.
    var cardPkey: String? {
        switch self {
        case .never(let p, _), .week(let p, _, _), .count(let p, _, _), .cadence(let p), .balance(let p): p
        default: nil
        }
    }

    /// Every person the key names.
    var people: [String] {
        switch self {
        case .pool(_, let p), .never(let p, _), .week(let p, _, _), .count(let p, _, _), .cadence(let p), .balance(let p): [p]
        case .pairKey(let a, let b, _): [a, b]
        case .groupKey(let keys, _): keys
        }
    }
}

/// What the admin wants for one key.
enum RuleValue: Hashable, Sendable {
    /// A list membership, a «nunca», a week, «Mes por medio», a pair or a group: on or off.
    case flag(Bool)
    /// A count's number, or none.
    case amount(RuleAmount?)
    case balance(RuleBalance)
}

/// A key the draft holds but cannot send on the current rules (D6c): who, and the server's reason.
struct RuleBlocked: Equatable, Sendable {
    let key: RuleKey
    let name: String
    let why: String
}

/// The ops a draft derives against a base, and the keys it cannot send.
struct RulesDerivation: Equatable, Sendable {
    var ops: [RuleOp] = []
    var blocked: [RuleBlocked] = []
    /// Cards the draft removes whole (`removePerson`), by `pkey`.
    var removedCards: Set<String> = []
}

/// The draft: a map of intents keyed per clause (D6b), and one snapshot per «Listo» for undo.
struct RulesDraft: Equatable, Sendable {
    static let maxOps = 30

    private(set) var values: [RuleKey: RuleValue] = [:]
    private(set) var history: [[RuleKey: RuleValue]] = []

    var isEmpty: Bool { values.isEmpty }
    var canUndo: Bool { !history.isEmpty }

    /// A sheet's «Listo»: each key takes its value, or leaves the map when the value is the base's.
    /// Returns whether the map moved (a snapshot is kept only then).
    @discardableResult
    mutating func apply(_ changes: [RuleKey: RuleValue], base: RulesView) -> Bool {
        var next = values
        for (key, value) in changes {
            if value == Self.baseValue(key, in: base) {
                next.removeValue(forKey: key)
            } else {
                next[key] = value
            }
        }
        guard next != values else { return false }
        history.append(values)
        values = next
        return true
    }

    /// Drops these keys (a row's «Deshacer», a blocked key's «Quitar») as one step.
    mutating func drop(_ keys: [RuleKey]) {
        let next = values.filter { !keys.contains($0.key) }
        guard next != values else { return }
        history.append(values)
        values = next
    }

    mutating func undo() {
        guard let last = history.popLast() else { return }
        values = last
    }

    mutating func clear() {
        values = [:]
        history = []
    }

    /// The value a key has on the rules as read: the table's «absent» column for what is not there.
    static func baseValue(_ key: RuleKey, in v: RulesView) -> RuleValue {
        switch key {
        case .pool(let list, let pkey):
            return .flag(v.list(list)?.members.contains { $0.pkey == pkey } ?? false)
        case .never(let pkey, let pattern):
            return .flag(v.card(pkey)?.clauses.never.contains(pattern) ?? false)
        case .week(let pkey, let week, let pattern):
            return .flag(v.card(pkey)?.clauses.weeks.contains(RulesView.Week(week: week, pattern: pattern)) ?? false)
        case .count(let pkey, let pattern, let limit):
            let count = v.card(pkey)?.clauses.counts.first { $0.pattern == pattern && $0.limit == limit }
            return .amount(count?.amount)
        case .cadence(let pkey):
            return .flag(v.card(pkey)?.clauses.cadence ?? false)
        case .balance(let pkey):
            return .balance(v.card(pkey)?.clauses.balance ?? .plain)
        case .pairKey:
            return .flag(v.pairs.contains { $0.key == key })
        case .groupKey:
            return .flag(v.groups.contains { $0.key == key })
        }
    }

    /// The value a key has with the draft over the base.
    func value(_ key: RuleKey, in base: RulesView) -> RuleValue {
        values[key] ?? Self.baseValue(key, in: base)
    }

    /// The keys whose value still differs from this base.
    func live(on base: RulesView) -> [RuleKey: RuleValue] {
        values.filter { $0.value != Self.baseValue($0.key, in: base) }
    }

    /// The keys that touch a person.
    func keys(naming pkey: String) -> [RuleKey] {
        values.keys.filter { $0.people.contains(pkey) }
    }

    // MARK: Ops (D6c)

    private enum Bucket: Int {
        case removeNotTogether, removeTogether, allowAgain, weekOn, removeCount, removePerson
        case pool
        case never, weekOff, count, cadence, balance, notTogether, together
    }

    /// The ops this map means on `base`: removals, one `pool` op per list, additions; inside a kind,
    /// by key. Keys equal to the base emit nothing; strings come from the base.
    func ops(base v: RulesView) -> RulesDerivation {
        var out = RulesDerivation()
        var made: [(bucket: Bucket, sort: String, op: RuleOp)] = []
        func add(_ bucket: Bucket, _ sort: String, _ op: RuleOp) { made.append((bucket: bucket, sort: sort, op: op)) }
        let wanted = self.live(on: v)
        let pad = { (n: Int) in n < 10 ? "0\(n)" : "\(n)" }
        let limitPlace = { (limit: String) in v.vocabulary.limits.firstIndex { $0.limit == limit } ?? 9 }

        func block(_ key: RuleKey, _ why: String) {
            out.blocked.append(RuleBlocked(key: key, name: key.people.map { v.name($0) }.joined(separator: ", "), why: why))
        }
        /// The text an ADD names this person by, or why it cannot.
        func addSend(_ pkey: String) -> (send: String?, why: String) {
            if let voice = v.voice(pkey) {
                if voice.addable { return (voice.send, "") }
                return (nil, voice.why ?? RulesCopy.noVoice)
            }
            return (nil, v.card(pkey)?.whyNot ?? RulesCopy.noVoice)
        }

        // Pools: one op per list, in the view's order.
        for list in v.lists {
            var adds: [String] = []
            var removes: [String] = []
            for (key, value) in wanted {
                guard case .pool(let name, let pkey) = key, name == list.list, case .flag(let on) = value else { continue }
                if on {
                    if let row = list.candidates.first(where: { $0.pkey == pkey }), row.toggle == .ok {
                        adds.append(row.send)
                    } else {
                        block(key, list.candidates.first { $0.pkey == pkey }?.toggle.why ?? RulesCopy.notThisList)
                    }
                } else if let row = list.members.first(where: { $0.pkey == pkey }), row.toggle == .ok {
                    removes.append(row.send)
                } else {
                    block(key, list.members.first { $0.pkey == pkey }?.toggle.why ?? RulesCopy.notThisList)
                }
            }
            if !adds.isEmpty || !removes.isEmpty {
                var op = RuleOp(op: "pool", pool: list.list)
                if !adds.isEmpty { op.add = adds.sorted() }
                if !removes.isEmpty { op.remove = removes.sorted() }
                add(.pool, pad(v.lists.firstIndex { $0.list == list.list } ?? 0), op)
            }
        }

        // Cards: per person, so an emptied card becomes one `removePerson`.
        var byCard: [String: [(RuleKey, RuleValue)]] = [:]
        for (key, value) in wanted {
            if let pkey = key.cardPkey { byCard[pkey, default: []].append((key, value)) }
        }
        for (pkey, entries) in byCard {
            let card = v.card(pkey)
            if let card, let locked = card.locked {
                for (key, _) in entries { block(key, locked) }
                continue
            }
            if let card, !card.keyless, Self.emptied(card, by: entries) {
                add(.removePerson, pkey, .named("removePerson", card.person))
                out.removedCards.insert(pkey)
                continue
            }
            for (key, value) in entries {
                switch (key, value) {
                case (.never(_, let pattern), .flag(let on)):
                    let sort = "\(pkey)|\(pad(v.place(pattern)))"
                    if on {
                        let a = addSend(pkey)
                        if let send = a.send { add(.never, sort, .named("never", send, pattern: pattern)) } else { block(key, a.why) }
                    } else if let card {
                        add(.allowAgain, sort, .named("allowAgain", card.person, pattern: pattern))
                    }
                case (.week(_, let week, let pattern), .flag(let on)):
                    let sort = "\(pkey)|\(week)|\(pad(v.place(pattern)))"
                    if on {
                        let a = addSend(pkey)
                        if let send = a.send {
                            add(.weekOff, sort, RuleOp(op: "weekOff", person: send, week: week, pattern: pattern))
                        } else { block(key, a.why) }
                    } else if let card {
                        add(.weekOn, sort, RuleOp(op: "weekOn", person: card.person, week: week, pattern: pattern))
                    }
                case (.count(_, let pattern, let limit), .amount(let amount)):
                    let sort = "\(pkey)|\(pad(v.place(pattern)))|\(limitPlace(limit))"
                    if let countsLocked = card?.countsLocked {
                        block(key, countsLocked)
                    } else if let amount {
                        let a = addSend(pkey)
                        guard let send = a.send else { block(key, a.why); continue }
                        var op = RuleOp(op: "count", person: send, limit: limit, pattern: pattern)
                        switch amount {
                        case .value(let n): op.value = n
                        case .minus(let n): op.relative = RuleOp.Relative(minus: n)
                        }
                        add(.count, sort, op)
                    } else if let card {
                        add(.removeCount, sort, RuleOp(op: "removeCount", person: card.person, limit: limit, pattern: pattern))
                    }
                case (.cadence, .flag(let on)):
                    if on {
                        let a = addSend(pkey)
                        if let send = a.send { add(.cadence, pkey, RuleOp(op: "cadence", person: send, alternate: true)) } else { block(key, a.why) }
                    } else if let card {
                        add(.cadence, pkey, RuleOp(op: "cadence", person: card.person, alternate: false))
                    }
                case (.balance, .balance(let balance)):
                    if balance == .exempt {
                        let a = addSend(pkey)
                        if let send = a.send { add(.balance, pkey, RuleOp(op: "balance", person: send, exempt: true)) } else { block(key, a.why) }
                    } else if let card {
                        add(.balance, pkey, RuleOp(op: "balance", person: card.person, exempt: false))
                    }
                default:
                    break
                }
            }
        }

        // Pairs and groups.
        for (key, value) in wanted {
            guard case .flag(let on) = value else { continue }
            switch key {
            case .pairKey(let a, let b, let pattern):
                let sort = "\(a)|\(b)|\(pad(v.place(pattern)))"
                if on {
                    let x = addSend(a), y = addSend(b)
                    if let sa = x.send, let sb = y.send {
                        add(.notTogether, sort, RuleOp(op: "notTogether", a: sa, b: sb, pattern: pattern))
                    } else {
                        block(key, x.send == nil ? x.why : y.why)
                    }
                } else if let pair = v.pairs.first(where: { $0.key == key }) {
                    add(.removeNotTogether, sort, RuleOp(op: "removeNotTogether", a: pair.a.send, b: pair.b.send, pattern: pattern))
                }
            case .groupKey(let keys, let pattern):
                let sort = "\(keys.joined(separator: ","))|\(pad(v.place(pattern)))"
                if on {
                    let sends = keys.map(addSend)
                    if let failed = sends.first(where: { $0.send == nil }) {
                        block(key, failed.why)
                    } else {
                        add(.together, sort, RuleOp(op: "together", persons: sends.compactMap(\.send), pattern: pattern))
                    }
                } else if let group = v.groups.first(where: { $0.key == key }) {
                    add(.removeTogether, sort, RuleOp(op: "removeTogether", persons: group.persons.map(\.send), pattern: pattern))
                }
            default:
                break
            }
        }

        out.ops = made.sorted { ($0.bucket.rawValue, $0.sort) < ($1.bucket.rawValue, $1.sort) }.map(\.op)
        out.blocked.sort { ($0.name, String(describing: $0.key)) < ($1.name, String(describing: $1.key)) }
        return out
    }

    /// `applyRuleEdits`' emptiness test, on the card as these keys leave it.
    private static func emptied(_ card: RulesView.Card, by entries: [(RuleKey, RuleValue)]) -> Bool {
        var never = Set(card.clauses.never)
        var weeks = Set(card.clauses.weeks)
        var counts = Set(card.clauses.counts.map { "\($0.pattern.day)|\($0.pattern.seat)|\($0.limit)" })
        var cadence = card.clauses.cadence
        var balance = card.clauses.balance
        for (key, value) in entries {
            switch (key, value) {
            case (.never(_, let p), .flag(let on)):
                if on { never.insert(p) } else { never.remove(p) }
            case (.week(_, let w, let p), .flag(let on)):
                let week = RulesView.Week(week: w, pattern: p)
                if on { weeks.insert(week) } else { weeks.remove(week) }
            case (.count(_, let p, let limit), .amount(let amount)):
                let id = "\(p.day)|\(p.seat)|\(limit)"
                if amount != nil { counts.insert(id) } else { counts.remove(id) }
            case (.cadence, .flag(let on)):
                cadence = on
            case (.balance, .balance(let b)):
                balance = b
            default:
                break
            }
        }
        return never.isEmpty && weeks.isEmpty && counts.isEmpty && !cadence && balance == .plain
    }
}

// MARK: The answers (D5)

/// A line of a check or a save, typed (D5a). Labels come from `kind`; texts are the server's.
struct RuleLineItem: Decodable, Equatable, Hashable, Sendable {
    let kind: String
    let list: String?
    let sign: String?
    let person: String?
    let effect: String?
    let text: String?
    let before: String?
    let after: String?

    /// The line as the chat words it (`lineText`).
    var line: String {
        switch kind {
        case "pool": "\(list ?? ""): \(sign ?? "") \(person ?? "") (\(effect ?? ""))"
        case "removed": "Se quita: «\(text ?? "")»"
        case "changed": "Regla: «\(before ?? "")» → «\(after ?? "")»"
        default: "Nueva regla: «\(text ?? "")»"
        }
    }

    /// The bar's short form.
    var short: String {
        switch kind {
        case "pool": "\(list ?? ""): \(sign ?? "") \(person ?? "")"
        case "removed": "Se quita: \(text ?? "")"
        case "changed": after ?? ""
        default: text ?? ""
        }
    }
}

/// A check that would change something: everything S4 shows, and the token that saves exactly it.
struct RulesCheckResult: Equatable, Sendable {
    let rev: String
    let items: [RuleLineItem]
    let noops: [String]
    let notes: [String]
    let existing: [String]
    let token: String
    let after: RulesView
}

enum RulesCheckOutcome: Equatable, Sendable {
    case changed(RulesCheckResult)
    case unchanged(rev: String, noops: [String], notes: [String], existing: [String])
    /// The plan's refusal: `edit`, `changed`, `absent`, `lossy`. The message is shown verbatim (never `changed`'s).
    case refused(code: String, message: String)
    /// `400`: a body the door refused (a phone bug).
    case invalid
    case forbidden
    /// A lost answer, `503`, or anything unreadable: nothing was judged.
    case failed

    private struct Body: Decodable {
        let ok: Bool
        let unchanged: Bool?
        let rev: String?
        let items: [RuleLineItem]?
        let noops: [String]?
        let notes: [String]?
        let existing: [String]?
        let token: String?
        let after: RulesView?
        let code: String?
        let message: String?
    }

    static func from(status: Int, data: Data) -> RulesCheckOutcome {
        switch status {
        case 400: return .invalid
        case 403: return .forbidden
        case 200..<300, 404, 409, 422:
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .failed }
            if !body.ok {
                guard let code = body.code else { return .failed }
                return .refused(code: code, message: body.message ?? "")
            }
            guard let rev = body.rev else { return .failed }
            if body.unchanged == true {
                return .unchanged(rev: rev, noops: body.noops ?? [], notes: body.notes ?? [], existing: body.existing ?? [])
            }
            guard let items = body.items, let token = body.token, let after = body.after else { return .failed }
            return .changed(RulesCheckResult(
                rev: rev, items: items, noops: body.noops ?? [], notes: body.notes ?? [], existing: body.existing ?? [], token: token, after: after
            ))
        default:
            return .failed
        }
    }
}

enum RulesSaveOutcome: Equatable, Sendable {
    case saved(items: [RuleLineItem])
    case unchanged
    /// `edit`, `changed`, `not_the_checked`, `expired`, `absent`, `lossy`: nothing was written.
    case refused(code: String, message: String)
    case invalid
    case forbidden
    /// `503`: refused before any read (nothing written).
    case failed
    /// A lost answer or a `500`: only a reread can tell (D6h).
    case unknown

    private struct Body: Decodable {
        let ok: Bool
        let saved: Bool?
        let items: [RuleLineItem]?
        let code: String?
        let message: String?
    }

    static func from(status: Int, data: Data) -> RulesSaveOutcome {
        switch status {
        case 400: return .invalid
        case 403: return .forbidden
        case 503: return .failed
        case 200..<300, 404, 409, 422:
            guard let body = try? JSONDecoder().decode(Body.self, from: data) else { return .unknown }
            if !body.ok {
                guard let code = body.code else { return .unknown }
                return .refused(code: code, message: body.message ?? "")
            }
            return body.saved == true ? .saved(items: body.items ?? []) : .unchanged
        default:
            return .unknown
        }
    }
}

// MARK: Copy

enum RulesCopy {
    static let title = "Reglas del planeador"
    static let entrySubtitle = "Quién puede dirigir y qué respeta Auto"
    static let loading = "Cargando las reglas"
    static let loadFailed = "No se pudieron cargar las reglas."
    static let retry = "Intentar de nuevo"
    static let absent = "Todavía no hay reglas guardadas. Se crean en la web, en Admin → Generar mes."
    static let forbidden = "Ya no tienes permiso para cambiar las reglas."
    static let someone = "alguien"
    static let noVoice = "Ya no está entre quienes cantan en Alabanza."
    static let notThisList = "Su Tipo ya no corresponde a esta lista."
    static let checking = "Revisando…"
    static let checkFailed = "No se pudo revisar."
    static let invalid = "No se pudo revisar este cambio."
    static let nothing = "Nada que guardar"
    static let rebased = "Las reglas cambiaron mientras editabas. Repetimos tus cambios sobre las nuevas: revísalos otra vez."
    static let churning = "Las reglas están cambiando ahora mismo; intenta en un momento."
    static let tooMany = "Llegaste a 30 cambios: guarda estos antes de seguir."
    static let poolLimit = "Como máximo 40 a la vez en una lista."
    static let undoLast = "Deshacer el último cambio"
    static let undoThat = "Deshacer ese cambio"
    static let discardAll = "Descartar todos mis cambios"
    static let review = "Revisar y guardar"
    static let save = "Guardar reglas"
    static let saving = "Guardando…"
    static let keepEditing = "Seguir editando"
    static let saved = "Reglas guardadas"
    static let alreadySo = "Ya estaba así"
    static let savedStale = "Reglas guardadas. No se pudieron volver a cargar: desliza hacia abajo para verlas."
    static let unknown = "No sabemos si se guardó."
    static let verify = "Comprobar"
    static let verified = "Sí se guardó."
    static let expiredChanged = "La revisión venció y algo cambió."
    static let saveFailed = "No se pudo guardar. No se escribió nada; intenta de nuevo."
    static let whoHears = "A nadie se le avisa. Valen desde el próximo Auto. Si hay una propuesta de mes sin crear, hay que generarla de nuevo: se hizo con las reglas de antes."
    static let noNotes = "Ninguno. Auto puede correr con estas reglas."
    static let existingLede = "No los causan estos cambios, y guardar no los arregla."
    static let listsFootnote = "Un mes que ya tiene guardado su registro de equidad conserva sus listas como estaban."
    static let instruments = "Instrumentos"
    static let instrumentsLede = "Cuántas personas pone Auto en un instrumento, quién va primero y quién no lo toca ese día. Se cambian en la web, en Admin → Generar mes → Reglas."
    static let rulesFootnote = "Las reglas son las mismas para todos los administradores. «Nunca…», las semanas libres y «no coinciden» también se revisan cuando editas un servicio a mano; los números al mes y «cada semana» solo los sigue Auto."
    static let saveFootnote = "Se revisa otra vez al guardar; si alguien más cambió las reglas mientras tanto, te lo decimos."
    static let draftFootnote = "Nada se guarda todavía: después falta «Revisar y guardar»."

    static func changes(_ n: Int) -> String { n == 1 ? "1 cambio sin guardar" : "\(n) cambios sin guardar" }
    static func remaining(_ n: Int) -> String { "Te quedan \(n) cambios antes de guardar." }
    static func overCap(_ n: Int) -> String { "Sobre las reglas nuevas tus cambios suman \(n); el máximo es 30. Deshaz algunos." }
    static func discard(_ n: Int) -> String { n == 1 ? "¿Descartar el cambio?" : "¿Descartar los \(n) cambios?" }
    static func cannotApply(_ name: String, _ why: String) -> String { "No se puede aplicar: \(name). \(why)" }
    static func emptied(_ name: String) -> String { "\(name) queda sin reglas: se quita de la lista." }

    /// What each list means (UX §4; the facts of `noEffectWhy`).
    static func listMeaning(_ list: String) -> String {
        switch list {
        case "líder domingo": "Dirigen domingo. También pueden dirigir sábado y cantar BGV y coro."
        case "líder sábado": "Dirigen sábado y cantan BGV y coro. Quien está en Líder Domingo ya puede dirigir sábados: no hace falta marcarlo aquí."
        default: "Cantan BGV y coro. Quien está en una lista de líderes ya puede hacerlo."
        }
    }
}

// MARK: One person's sheet (S1)

/// A count's key on a card: its place and its limit.
struct RulesCountID: Hashable, Sendable {
    let pattern: RulePattern
    let limit: String
}

/// What S1 shows and edits: the card as read with the draft laid over it (A2). «Listo» turns it back
/// into per-clause keys; `RulesDraft.apply` drops the ones equal to the base.
struct RulesPersonDraft: Equatable, Sendable {
    var never: Set<RulePattern> = []
    var weeks: Set<RulesView.Week> = []
    var counts: [RulesCountID: RuleAmount] = [:]
    var cadence = false
    var balance: RuleBalance = .plain

    var isEmpty: Bool { never.isEmpty && weeks.isEmpty && counts.isEmpty && !cadence && balance == .plain }

    static func shown(_ pkey: String, base: RulesView, draft: RulesDraft) -> RulesPersonDraft {
        var out = RulesPersonDraft()
        if let card = base.card(pkey) {
            out.never = Set(card.clauses.never)
            out.weeks = Set(card.clauses.weeks)
            for count in card.clauses.counts {
                out.counts[RulesCountID(pattern: count.pattern, limit: count.limit)] = count.amount
            }
            out.cadence = card.clauses.cadence
            out.balance = card.clauses.balance
        }
        for (key, value) in draft.values where key.cardPkey == pkey {
            switch (key, value) {
            case (.never(_, let p), .flag(let on)):
                if on { out.never.insert(p) } else { out.never.remove(p) }
            case (.week(_, let w, let p), .flag(let on)):
                let week = RulesView.Week(week: w, pattern: p)
                if on { out.weeks.insert(week) } else { out.weeks.remove(week) }
            case (.count(_, let p, let limit), .amount(let amount)):
                out.counts[RulesCountID(pattern: p, limit: limit)] = amount
            case (.cadence, .flag(let on)):
                out.cadence = on
            case (.balance, .balance(let b)):
                out.balance = b
            default:
                break
            }
        }
        return out
    }

    /// Every clause this sheet showed or now shows, as keys with the value the sheet wants.
    func changes(_ pkey: String, from initial: RulesPersonDraft) -> [RuleKey: RuleValue] {
        var out: [RuleKey: RuleValue] = [:]
        for p in initial.never.union(never) { out[.never(pkey: pkey, pattern: p)] = .flag(never.contains(p)) }
        for w in initial.weeks.union(weeks) { out[.week(pkey: pkey, week: w.week, pattern: w.pattern)] = .flag(weeks.contains(w)) }
        for id in Set(initial.counts.keys).union(counts.keys) {
            out[.count(pkey: pkey, pattern: id.pattern, limit: id.limit)] = .amount(counts[id])
        }
        out[.cadence(pkey: pkey)] = .flag(cadence)
        out[.balance(pkey: pkey)] = .balance(balance)
        return out
    }

    /// «Quitar todas las reglas»: every clause the sheet showed, off.
    func cleared() -> RulesPersonDraft { RulesPersonDraft() }
}
