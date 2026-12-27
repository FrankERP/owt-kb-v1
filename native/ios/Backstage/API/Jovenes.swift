import Foundation

// «Jóvenes» on the iPhone for the pastors (ADR-0091 J1; spec `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`):
// Inicio, the Calendario, a meeting's page and «Mi parte». Two doors: `GET /api/app/v1/jovenes` (every meeting the
// reader may see, in member mode, from 21 days back to a year ahead) and
// `PATCH /api/app/v1/jovenes/meetings/{token}/parts/{part}` (the web's «Mi parte» writer). Everything the screens
// decide (the Calendario's rules, the countdown words, the form's «changed», the three-way compare after an
// unknown outcome, the tabs) lives here so the tests pin it against the web's own cases
// (`native/contract/jovenes-calendar-cases.json`). The answer carries other people's names and photos, so it is
// held in memory only (D8).

// MARK: The wire (D2)

struct JovenesLede: Decodable, Equatable, Sendable {
    let count: String
    let mine: String?
}

struct JovenesGroup: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let monogram: String
}

struct JovenesMusicChoice: Decodable, Equatable, Hashable, Sendable {
    let value: String
    /// The segment's words («Track»).
    let short: String
    /// The full words, for VoiceOver («Con track»).
    let option: String
    /// What the program step shows once chosen («Pide alabanza»).
    let chip: String
}

/// One fixed part's form words, from the server's one table (D6).
struct JovenesPartWords: Decodable, Equatable, Sendable {
    let id: String
    let label: String
    let ask: String
    let noteLabel: String
    let notePlaceholder: String
    let noteLimit: Int
    let helpers: Bool
    let helpersLabel: String
    let helpersPlaceholder: String
    let helpersLimit: Int
    let musicLabel: String
    let music: [JovenesMusicChoice]?
}

struct JovenesFilter: Decodable, Equatable, Hashable, Sendable {
    let value: String
    let label: String
    let count: Int
}

/// Inicio's sections, by token, for the server's `today` (the web's `homeSections`).
struct JovenesHomeSections: Decodable, Equatable, Sendable {
    let next: String?
    let upcoming: [String]
    let later: Int
    let turns: [String]
    let turnsTotal: Int
    let previous: String?
}

/// Who a meeting is for: `ministry` (Todo Jóvenes), a group id, or `none`.
struct JovenesAudience: Decodable, Equatable, Hashable, Sendable {
    let key: String
    let label: String
    let monogram: String?
}

struct JovenesSeat: Decodable, Equatable, Sendable {
    let key: String
    let label: String
    let name: String?
    let photo: String?
    let mine: Bool
}

struct JovenesPerson: Decodable, Equatable, Sendable {
    let name: String?
    let photo: String?
    let mine: Bool
}

struct JovenesSong: Decodable, Equatable, Sendable {
    let title: String
    let key: String?
}

/// A program line: a fixed part (`part`) or a free line.
struct JovenesStep: Decodable, Equatable, Sendable {
    let key: String
    let label: String
    let name: String?
    let photo: String?
    let mine: Bool
    var note: String?
    let part: String?
    let people: [JovenesPerson]
    /// The music chip in words, or nil.
    var music: String?
    var helpers: String?
    /// Alabanza only: the Saturday's songs; nil when none are published.
    let songs: [JovenesSong]?
    /// A part of the reader's that still owes something: «Llenar mi parte» rather than «Editar mi parte».
    var pending: Bool

    /// The reader is one of this fixed part's people (the web's `people.some(mine)`).
    var isMyPart: Bool { part != nil && people.contains(where: \.mine) }

    /// Everyone the step names. The server fills `people` for a part or for several people; one person on a free line
    /// comes only as the step's own `name`.
    var everyone: [JovenesPerson] {
        if !people.isEmpty { return people }
        return part == nil && name != nil ? [JovenesPerson(name: name, photo: photo, mine: mine)] : []
    }
}

/// A part the reader may fill: their own, or (an editor of the program) anyone's.
struct JovenesForm: Decodable, Equatable, Sendable {
    let part: String
    let label: String
    let mine: Bool
    let who: String?
    var note: String?
    /// `track`, `alabanza`, or nil.
    var music: String?
    var helpers: String?
    /// It still lacks what the reminder emails ask for (`partGaps`, the server's one rule).
    var owes: Bool

    var values: JovenesPartValues {
        JovenesPartValues(note: note ?? "", music: music, helpers: helpers ?? "").trimmed
    }
}

struct JovenesMeeting: Decodable, Equatable, Sendable, Identifiable {
    let token: String
    /// The revision a form sends; nil when the meeting has no form for this reader (A4).
    var rev: String?
    let date: String
    let time: String?
    let arrival: String?
    let place: String?
    let heading: String
    let published: Bool
    let audience: [JovenesAudience]
    let seats: [JovenesSeat]
    var program: [JovenesStep]
    let notes: String?
    /// What the reader holds there («Encargado», «Oración»).
    let mine: [String]
    let editsProgram: Bool
    /// The program editor opens for this reader (the web's card rule, no date cut; J2a D3): the native editor.
    let programEditable: Bool
    var forms: [JovenesForm]

    var id: String { token }
    var isMine: Bool { !mine.isEmpty }
    /// «Tu parte» first, then the parts the reader fills for someone else (D7).
    var myForms: [JovenesForm] { forms.filter(\.mine) }
    var othersForms: [JovenesForm] { forms.filter { !$0.mine } }
}

struct JovenesBody: Decodable, Equatable, Sendable {
    let today: String
    let plans: Bool
    let lede: JovenesLede
    let groups: [JovenesGroup]
    let parts: [JovenesPartWords]
    let filters: [JovenesFilter]
    let home: JovenesHomeSections
    var meetings: [JovenesMeeting]

    func meeting(_ token: String) -> JovenesMeeting? { meetings.first { $0.token == token } }
    func words(_ part: String) -> JovenesPartWords? { parts.first { $0.id == part } }
    /// The Calendario lists only what is still to come (D8); the body also holds 21 days back.
    var coming: [JovenesMeeting] { meetings.filter { $0.date >= today } }

    /// After a 200 (A11): the SENT values and the answered revision, in memory, before the reload. `owes` and
    /// `pending` are the reload's to correct (the server's one rule).
    mutating func applySaved(token: String, part: String, values: JovenesPartValues, rev: String?) {
        guard let m = meetings.firstIndex(where: { $0.token == token }) else { return }
        if let rev { meetings[m].rev = rev }
        let note = values.note.isEmpty ? nil : values.note
        let helpers = values.helpers.isEmpty ? nil : values.helpers
        let words = words(part)
        if let f = meetings[m].forms.firstIndex(where: { $0.part == part }) {
            meetings[m].forms[f].note = note
            if words?.music != nil { meetings[m].forms[f].music = values.music }
            if words?.helpers == true { meetings[m].forms[f].helpers = helpers }
        }
        if let s = meetings[m].program.firstIndex(where: { $0.part == part }) {
            meetings[m].program[s].note = note
            if let choices = words?.music { meetings[m].program[s].music = choices.first { $0.value == values.music }?.chip }
            if words?.helpers == true { meetings[m].program[s].helpers = helpers }
        }
    }
}

// MARK: Outcomes

enum JovenesLoad: Equatable, Sendable {
    case loaded(JovenesBody)
    /// 403 (no longer in Jóvenes) or 404 (the rollout): `me` is read again (D5).
    case unavailable
    /// 503, offline, or an answer the app cannot read: its own state, never an empty list.
    case failed
    /// One meeting read by token (J2a D3b) answered 404 `gone`: not there for this reader on that date.
    case gone

    /// The by-token read (J2a D3b) in J1's terms: its body is J1's, its `gone` is the meeting's.
    static func from(_ read: PlannerRead<JovenesBody>) -> JovenesLoad {
        switch read {
        case .loaded(let body): .loaded(body)
        case .gone: .gone
        case .notAllowed, .unavailable: .unavailable
        case .failed: .failed
        }
    }

    static func from(status: Int, data: Data) -> JovenesLoad {
        switch status {
        case 200:
            guard let body = try? JSONDecoder().decode(JovenesBody.self, from: data) else { return .failed }
            return .loaded(body)
        case 403, 404: return .unavailable
        default: return .failed
        }
    }
}

enum JovenesPartSave: Equatable, Sendable {
    /// Stored; the answered revision (nil: saved, revision unknown — the reload decides).
    case saved(rev: String?)
    /// 409: the meeting changed since the form opened.
    case stale
    /// 404 `gone`: the meeting is not there for this reader (A13: reload before saying so).
    case gone
    /// 403 `part_forbidden`: the writer's own words.
    case partForbidden(String)
    /// The guard's 403 or the rollout's 404: Jóvenes is no longer this account's (D5).
    case noAccess
    /// 400: the door's Spanish.
    case refused(String)
    /// The answer was lost or the writer threw (503): it may have landed (D4). Never repeated.
    case unknown

    private struct ErrorBody: Decodable {
        let error: String?
        let message: String?
    }

    static func from(status: Int, data: Data) -> JovenesPartSave {
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        if (200..<300).contains(status) {
            struct Answer: Decodable { let ok: Bool?; let rev: String? }
            guard let answer = try? JSONDecoder().decode(Answer.self, from: data), answer.ok == true else { return .unknown }
            return .saved(rev: answer.rev)
        }
        let message = body?.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch status {
        case 409: return .stale
        case 404: return body?.error == "gone" ? .gone : .noAccess
        case 403: return body?.error == "part_forbidden" ? .partForbidden(message.isEmpty ? JovenesCopy.notSaved : message) : .noAccess
        case 400..<500: return .refused(message.isEmpty ? JovenesCopy.notSaved : message)
        default: return .unknown
        }
    }
}

/// What the part door's body carries: the four keys the writer reads, `null` to clear (E5).
struct JovenesPartBody: Encodable, Equatable {
    let rev: String
    let note: String?
    /// Sent only for a part with music (`includesMusic`), as the web's form.
    let music: String?
    let includesMusic: Bool
    let helpers: String?
    let includesHelpers: Bool

    private enum CodingKeys: String, CodingKey {
        case rev = "_rev", note, music, helpers
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(rev, forKey: .rev)
        try c.encode(note, forKey: .note)
        if includesMusic { try c.encode(music, forKey: .music) }
        if includesHelpers { try c.encode(helpers, forKey: .helpers) }
    }
}

// MARK: The form (D4, D7)

/// A part's values. «Changed» and «Guardado» compare them TRIMMED (the body sends trimmed text or null).
struct JovenesPartValues: Equatable, Sendable {
    var note: String
    var music: String?
    var helpers: String

    var trimmed: JovenesPartValues {
        JovenesPartValues(note: JovenesText.trim(note), music: music, helpers: JovenesText.trim(helpers))
    }

    func body(rev: String, words: JovenesPartWords) -> JovenesPartBody {
        let t = trimmed
        return JovenesPartBody(
            rev: rev,
            note: t.note.isEmpty ? nil : t.note,
            music: music,
            includesMusic: words.music != nil,
            helpers: t.helpers.isEmpty ? nil : t.helpers,
            includesHelpers: words.helpers
        )
    }
}

/// After an unknown outcome or a 409, the reloaded part against what the form opened with and what was typed.
enum JovenesReconcile: Equatable {
    /// reloaded == typed: the write landed — «Guardado».
    case landed
    /// reloaded == base: nothing changed that part; the form stays dirty and a second «Guardar» sends again.
    case untouched
    /// Someone else saved that part meanwhile: the stale path (look, then save again).
    case other

    static func compare(reloaded: JovenesPartValues, base: JovenesPartValues, typed: JovenesPartValues) -> JovenesReconcile {
        let r = reloaded.trimmed
        if r == typed.trimmed { return .landed }
        if r == base.trimmed { return .untouched }
        return .other
    }
}

/// JavaScript's `trim()` and `length`, so a count and a limit mean what the writer means (D7).
enum JovenesText {
    /// ECMAScript WhiteSpace + LineTerminator: the Zs category, TAB, VT, FF, ZWNBSP (U+FEFF), LF, CR, LS, PS.
    /// Not U+0085, which Swift's `whitespacesAndNewlines` would strip.
    static func isJSSpace(_ s: Unicode.Scalar) -> Bool {
        switch s.value {
        case 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029: return true
        default: return s.properties.generalCategory == .spaceSeparator
        }
    }

    static func trim(_ text: String) -> String {
        let scalars = text.unicodeScalars
        guard let first = scalars.firstIndex(where: { !isJSSpace($0) }),
              let last = scalars.lastIndex(where: { !isJSSpace($0) })
        else { return "" }
        return String(scalars[first...last])
    }

    /// The writer's length: UTF-16 code units of the trimmed text.
    static func length(_ text: String) -> Int { trim(text).utf16.count }

    /// Input past the limit stops: whole characters come off the end until it fits.
    static func clip(_ text: String, limit: Int) -> String {
        guard length(text) > limit else { return text }
        // A huge paste is cut near the limit first (leading spaces count for nothing, so keep some slack),
        // then whole characters come off one at a time.
        let leading = text.unicodeScalars.prefix { isJSSpace($0) }.count
        var out = String(text.prefix(leading + limit + 8))
        while length(out) > limit, !out.isEmpty { out.removeLast() }
        return out
    }

    /// One line (the helpers field): a pasted line break becomes a space (the writer refuses one).
    static func oneLine(_ text: String) -> String {
        String(text.unicodeScalars.map { s -> Character in
            switch s.value {
            case 0x0A, 0x0D, 0x2028, 0x2029, 0x85: return " "
            default: return Character(s)
            }
        })
    }
}

// MARK: Words

enum JovenesCopy {
    static let notSaved = "No se pudo guardar."
    static let stale = "La reunión cambió mientras escribías. Revisa lo que dice arriba y guarda de nuevo."
    static let unknown = "No sabemos si se guardó. Revisa la reunión e intenta de nuevo."
    static let reloadToFill = "Vuelve a cargar la reunión para llenar esta parte."
    static let partLost = "Ya no puedes editar esta parte."
    static let gone = "Esa reunión ya no está disponible."
    static let unavailable = "Jóvenes no está disponible para tu cuenta."
    static let failed = "No pudimos leer las reuniones en este momento. Intenta de nuevo más tarde."
    static let noneYet = "Aún no hay reuniones publicadas."
    static let noneThisMonth = "Sin reuniones este mes."
    static let othersLede = "Cada responsable llena su parte desde su correo; tú también puedes hacerlo por ellos."
    static let alabanzaNotice = "Al guardar se le avisa a quien organiza al equipo de alabanza. Tú no eliges quién toca."
    static let discard = "¿Descartar los cambios?"

    static func savedToast(mine: Bool, label: String) -> String { mine ? "Tu parte quedó guardada" : "\(label) guardada" }

    /// «Ver el calendario · 3 reuniones más» only when there are more (A6).
    static func calendarButton(later: Int) -> String {
        guard later > 0 else { return "Ver el calendario" }
        return "Ver el calendario · \(later) \(later == 1 ? "reunión más" : "reuniones más")"
    }

    static func programCount(_ n: Int) -> String { n == 1 ? "Programa · 1 parte" : "Programa · \(n) partes" }

    /// «Parte de Pau y Mau» / «Sin asignar» over a part filled for someone else.
    static func owner(_ form: JovenesForm) -> String {
        if form.mine { return "Tu parte" }
        if let who = form.who, !who.isEmpty { return "Parte de \(who)" }
        return "Sin asignar"
    }
}

// MARK: Dates (A15) and the Calendario (D7: the web's `jovenesMeetingList.ts`, `jovenesCalendarModel.ts`)

enum JovenesCalendar {
    static let monthNames = [
        "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
        "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
    ]

    /// «Hoy», «Mañana», «En N días», «Hace 1 día», «Hace N días» (the web's `formatCountdown(daysUntil)`).
    static func countdown(today: String, date: String) -> String? {
        guard let days = ServiceDay.daysBetween(today, date) else { return nil }
        switch days {
        case 0: return "Hoy"
        case 1: return "Mañana"
        case -1: return "Hace 1 día"
        case ..<0: return "Hace \(-days) días"
        default: return "En \(days) días"
        }
    }

    /// The meetings a filter keeps, in order. An unknown filter, or one that keeps nothing, keeps everything.
    static func applyFilter(_ meetings: [JovenesMeeting], _ filter: String) -> [JovenesMeeting] {
        if filter == "all" { return meetings }
        if filter == "mine" { return meetings.filter(\.isMine) }
        let kept = meetings.filter { $0.audience.contains { $0.key == filter } }
        return kept.isEmpty ? meetings : kept
    }

    /// A filter the data no longer offers falls back to «Todas» (D7).
    static func validFilter(_ filter: String, in offered: [JovenesFilter]) -> String {
        offered.contains { $0.value == filter } ? filter : "all"
    }

    enum Row: Equatable, Identifiable {
        case label(month: String, title: String, count: Int)
        case meeting(JovenesMeeting)

        var id: String {
            switch self {
            case .label(let month, _, _): "label-\(month)"
            case .meeting(let m): m.token
            }
        }
    }

    /// Every meeting under its month: «Diciembre», or «Enero 2027» once the list crosses into another year.
    static func listRows(_ meetings: [JovenesMeeting]) -> [Row] {
        guard let first = meetings.first else { return [] }
        let firstYear = String(first.date.prefix(4))
        var rows: [Row] = []
        var month = ""
        for m in meetings {
            let ym = String(m.date.prefix(7))
            if ym != month {
                month = ym
                let name = monthName(ym)
                let title = ym.prefix(4) == firstYear ? name : "\(name) \(ym.prefix(4))"
                rows.append(.label(month: ym, title: title, count: meetings.filter { $0.date.hasPrefix(ym) }.count))
            }
            rows.append(.meeting(m))
        }
        return rows
    }

    static func monthName(_ month: String) -> String {
        guard let m = Int(month.dropFirst(5).prefix(2)), (1...12).contains(m) else { return month }
        return monthNames[m - 1]
    }

    /// «Diciembre 2026».
    static func monthTitle(_ month: String) -> String { "\(monthName(month)) \(month.prefix(4))" }

    /// `YYYY-MM` plus whole months.
    static func addMonth(_ month: String, _ by: Int) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return month }
        let index = parts[0] * 12 + (parts[1] - 1) + by
        let y = index / 12, m = index % 12 + 1
        return String(format: "%04d-%02d", y, m)
    }

    /// From today's month to the last meeting's, every one between; at least today's; never past 36.
    static func months(_ meetings: [JovenesMeeting], today: String) -> [String] {
        let first = String(today.prefix(7))
        let last = meetings.map { String($0.date.prefix(7)) }.reduce(first) { max($0, $1) }
        var out: [String] = []
        var month = first
        while month <= last, out.count < 36 {
            out.append(month)
            month = addMonth(month, 1)
        }
        return out
    }

    struct Cell: Equatable, Identifiable {
        let date: String
        let day: Int
        var id: String { date }
    }

    /// A month's cells, Monday first: nil for the blanks before day 1.
    static func cells(_ month: String) -> [Cell?] {
        guard let first = ServiceDay.parse("\(month)-01") else { return [] }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let days = utc.range(of: .day, in: .month, for: first)?.count ?? 0
        let offset = (utc.component(.weekday, from: first) + 5) % 7
        let filled: [Cell?] = (0..<days).map { i in Cell(date: "\(month)-" + String(format: "%02d", i + 1), day: i + 1) }
        return Array(repeating: nil, count: offset) + filled
    }

    struct DayMark: Equatable {
        var count = 0
        /// One dot per audience of each meeting: `<token>-<key>`, with its audience key for the colour.
        var dots: [(id: String, key: String)] = []
        var labels: [String] = []
        var mine = false

        static func == (a: DayMark, b: DayMark) -> Bool {
            a.count == b.count && a.dots.map { $0.id } == b.dots.map { $0.id } && a.labels == b.labels && a.mine == b.mine
        }
    }

    static func dayMarks(_ meetings: [JovenesMeeting]) -> [String: DayMark] {
        var out: [String: DayMark] = [:]
        for m in meetings {
            var mark = out[m.date] ?? DayMark()
            mark.count += 1
            mark.mine = mark.mine || m.isMine
            for a in m.audience {
                mark.dots.append((id: "\(m.token)-\(a.key)", key: a.key))
                if !mark.labels.contains(a.label) { mark.labels.append(a.label) }
            }
            out[m.date] = mark
        }
        return out
    }

    /// The audiences a month's meetings are for, once each, for the legend under the grid.
    static func legend(_ meetings: [JovenesMeeting], month: String) -> [JovenesAudience] {
        var out: [JovenesAudience] = []
        for m in meetings where m.date.hasPrefix(month) {
            for a in m.audience where !out.contains(where: { $0.key == a.key }) { out.append(a) }
        }
        return out
    }
}

// MARK: Ministries (Frank 2026-12-11)

/// A ministry the top bar can switch to. The raw values are the server's ministry ids.
enum AppMinistry: String, CaseIterable, Hashable, Sendable {
    case worship, jovenes, kids

    /// The web's section names (`SECTION_LABEL`).
    var label: String {
        switch self {
        case .worship: "Alabanza"
        case .jovenes: "Jóvenes"
        case .kids: "Oasis Kids"
        }
    }

    var systemImage: String {
        switch self {
        case .worship: "music.mic"
        case .jovenes: "person.3"
        case .kids: "figure.and.child.holdinghands"
        }
    }
}

// MARK: Tabs (D5)

/// The destinations the signed-in person has, in the tab bar's order. Cosmetic: every door decides on live access.
enum MainDestinations {
    static func of(_ me: Me) -> [MainTab] {
        let superAdmin = me.role == "super-admin"
        let worship = superAdmin || me.ministries.contains("worship")
        let jovenes = superAdmin || me.ministries.contains("jovenes")
        // A Kids member, or a Kids manager who is not one (K D0, A1): the web shows the section to both.
        let kids = superAdmin || me.ministries.contains("kids") || me.managesMinistries.contains("kids")
        var out: [MainTab] = []
        // Inicio is Alabanza's; someone in neither Jóvenes nor Kids keeps it too (K D6).
        if worship || (!jovenes && !kids) { out.append(.home) }
        // The web's phone bar (N-C1): Inicio · Calendario · Biblioteca · Admin, the other ministries after them. This
        // whole set shows only to someone in one ministry; someone in more sees one at a time (`of(_:showing:)`,
        // Frank 2026-12-11), so no one passes five tabs.
        // Without Alabanza the ministry is the first tab, as before (no Calendario, no Biblioteca).
        if worship { out += [.calendar, .library] + (me.reviewsProposals ? [.admin] : []) }
        if jovenes { out.append(.jovenes) }
        if kids { out.append(.kids) }
        if !worship, me.reviewsProposals { out.append(.admin) }
        return out
    }

    /// The ministries this person can switch between in the top bar (Frank 2026-12-11), in the web's order
    /// (`availableSections`): Alabanza, Kids, Jóvenes. One or none: no switch, and the tabs stay as `of(me)` draws them.
    static func ministries(_ me: Me) -> [AppMinistry] {
        let superAdmin = me.role == "super-admin"
        var out: [AppMinistry] = []
        if superAdmin || me.ministries.contains("worship") { out.append(.worship) }
        if superAdmin || me.ministries.contains("kids") || me.managesMinistries.contains("kids") { out.append(.kids) }
        if superAdmin || me.ministries.contains("jovenes") { out.append(.jovenes) }
        return out
    }

    /// The tabs while one ministry is showing (Frank 2026-12-11: «el botón de jóvenes te cambie el layout a solo las
    /// cosas de jóvenes»). Each ministry shows what someone in only that ministry sees today: Alabanza its four tabs,
    /// Jóvenes and Kids their one screen. Admin is Alabanza's; an admin outside Alabanza keeps it in every ministry,
    /// as `of(me)` gives it to them. Someone with one ministry or none gets exactly `of(me)`.
    static func of(_ me: Me, showing ministry: AppMinistry) -> [MainTab] {
        let all = of(me)
        let options = ministries(me)
        guard options.count > 1 else { return all }
        let shown = options.contains(ministry) ? ministry : options[0]
        let mine: Set<MainTab>
        switch shown {
        case .worship: mine = [.home, .calendar, .library, .admin]
        case .jovenes: mine = options.contains(.worship) ? [.jovenes] : [.jovenes, .admin]
        case .kids: mine = options.contains(.worship) ? [.kids] : [.kids, .admin]
        }
        return all.filter { mine.contains($0) }
    }

    /// The ministry a stored choice names, if the person still has it; else their first (the web's `currentSection`).
    static func showing(_ raw: String, in options: [AppMinistry]) -> AppMinistry {
        if let stored = AppMinistry(rawValue: raw), options.contains(stored) { return stored }
        return options.first ?? .worship
    }

    /// A Kids MEMBER (or super-admin) lands on the Sundays; a manager who is not a member on the planner (K D0).
    static func kidsOpensPlanner(_ me: Me) -> Bool {
        me.role != "super-admin" && !me.ministries.contains("kids")
    }

    /// A destination not in the set falls back to the first one the set has.
    static func resolve(_ wanted: MainTab, in set: [MainTab]) -> MainTab {
        set.contains(wanted) ? wanted : (set.first ?? .home)
    }

    /// Where «Mi disponibilidad» lives and opens: the Calendario, else Inicio, else Jóvenes, else Kids (K D6).
    /// The Calendario first (Frank 2026-12-10): the days you can't serve belong with the dates, not as the
    /// first thing on Inicio. Inicio keeps it only for someone without the Calendario (outside Alabanza).
    static func availabilityTab(in set: [MainTab]) -> MainTab {
        if set.contains(.calendar) { return .calendar }
        if set.contains(.home) { return .home }
        if set.contains(.jovenes) { return .jovenes }
        return resolve(.kids, in: set)
    }
}

// MARK: The doors

extension APIClient {
    private static let jovenesRoot = "/api/app/v1/jovenes"

    /// Inicio's window; with `month`, the Calendario's three months from it (N-C1).
    func jovenes(month: String? = nil) async throws -> JovenesLoad {
        let path = month.map { "\(Self.jovenesRoot)?month=\(Self.segment($0))" } ?? Self.jovenesRoot
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(path, method: "GET", body: nil, timeout: 60)
        } catch APIError.session(.network) {
            return .failed
        }
        return JovenesLoad.from(status: status, data: data)
    }

    /// `send` repeats a request only after a `401`, which the guard answers before the writer runs. A lost answer
    /// may have landed: `.unknown`, never repeated (D4).
    func saveJovenesPart(token: String, part: String, body: JovenesPartBody) async throws -> JovenesPartSave {
        guard let data = try? JSONEncoder().encode(body) else { return .refused(JovenesCopy.notSaved) }
        let path = "\(Self.jovenesRoot)/meetings/\(Self.segment(token))/parts/\(Self.segment(part))"
        let (answer, status): (Data, Int)
        do {
            (answer, status) = try await send(path, method: "PATCH", body: data, timeout: 60)
        } catch APIError.session(.network) {
            return .unknown
        }
        return JovenesPartSave.from(status: status, data: answer)
    }
}
