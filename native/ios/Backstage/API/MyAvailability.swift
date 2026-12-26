import Foundation

// «Mi disponibilidad» on the iPhone (ADR-0091 M-D1, spec `2026-12-08-native-my-availability-design.md`): the
// days the signed-in person cannot serve, read whole and saved as CHANGES (each change a day's end state) to
// `/api/app/v1/me/availability`. The server applies them to a fresh read, so a repeat writes nothing and a
// change made elsewhere to another day is kept. This file is the wire and the pure rules; the state machine
// is `MyAvailabilityStore`.

// MARK: The read (D3)

struct MyAvailabilityDay: Codable, Equatable, Sendable {
    let date: String
    let note: String?
}

struct MyAvailabilityServiceDay: Decodable, Equatable, Sendable {
    let date: String
    /// `sun`, `sat`, `special`, `jovenes`, in the order the dots are drawn.
    let tones: [String]
}

struct MyAvailabilityRead: Decodable, Equatable, Sendable {
    let readAt: String
    /// CDMX today and today + 365: the window a day can be marked in.
    let today: String
    let until: String
    /// Every stored day, past included, sorted; `note` nil = no reason.
    let days: [MyAvailabilityDay]
    let services: [MyAvailabilityServiceDay]
    /// «el viernes es ensayo» (an Alabanza member).
    let rehearsal: Bool
    /// «Quien planea en Jóvenes ve estos días, sin tu nota.»
    let jovenesNotice: Bool
    let upcoming: Int
}

enum MyAvailabilityReadOutcome: Equatable, Sendable {
    case loaded(MyAvailabilityRead)
    case failed

    static func from(status: Int, data: Data) -> MyAvailabilityReadOutcome {
        guard (200..<300).contains(status), let read = try? JSONDecoder().decode(MyAvailabilityRead.self, from: data) else {
            return .failed
        }
        return .loaded(read)
    }
}

// MARK: The save (D4)

/// A pending day: removed, or marked with its reason untouched (`keep`) or set (D5 «Values»).
enum DayEnd: Equatable, Sendable {
    case cleared
    case marked(NoteValue)
}

enum NoteValue: Equatable, Sendable {
    /// A mark the person did not annotate: sent with `note` absent, so a reason written elsewhere survives.
    case keep
    /// The reason field as shown (`""` removes a stored reason).
    case set(String)
}

struct MyAvailabilityChange: Encodable, Equatable, Sendable {
    let date: String
    let marked: Bool
    /// Absent for a removal and for a `keep` mark.
    let note: String?

    private enum CodingKeys: String, CodingKey { case date, marked, note }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(date, forKey: .date)
        try c.encode(marked, forKey: .marked)
        if let note { try c.encode(note, forKey: .note) }
    }

    init(date: String, end: DayEnd) {
        self.date = date
        switch end {
        case .cleared:
            marked = false
            note = nil
        case .marked(.keep):
            marked = true
            note = nil
        case .marked(.set(let text)):
            marked = true
            note = JSTrim.trim(text)
        }
    }
}

struct MyAvailabilityBody: Encodable, Equatable, Sendable {
    let changes: [MyAvailabilityChange]

    /// The changes in date order (the same pending set always makes the same bytes).
    static func of(_ ends: [String: DayEnd]) -> MyAvailabilityBody {
        MyAvailabilityBody(changes: ends.keys.sorted().map { MyAvailabilityChange(date: $0, end: ends[$0]!) })
    }

    func encoded() -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return (try? encoder.encode(self)) ?? Data("{}".utf8)
    }
}

struct MyAvailabilitySaved: Decodable, Equatable, Sendable {
    let ok: Bool
    let days: [MyAvailabilityDay]
    let upcoming: Int
    let droppedPast: [String]
    let droppedOutside: [String]
}

/// What a save's answer means (D5 «Outcomes», A2). Only the door's own JSON is KNOWN; anything else may
/// still commit.
enum MyAvailabilitySaveOutcome: Equatable, Sendable {
    case saved(MyAvailabilitySaved)
    /// 400 `invalid_request`: a bug, not the person's input (the phone validates every note).
    case invalid
    /// 409 `busy`: two conflicts in a row; nothing was written.
    case busy
    /// 503 `temporarily_unavailable`: nothing was written.
    case unavailable
    /// The guard's own 403/404 JSON: answered before any write.
    case refused
    /// The request never left (no token), or was answered 401 and not re-sent: nothing was written.
    case notSent
    /// No answer, a timeout, a 500, a 502/504, or any body that is not the door's: it may have landed.
    case unknown

    private struct Body: Decodable {
        let ok: Bool?
        let code: String?
        let error: String?
    }

    static func from(status: Int, data: Data) -> MyAvailabilitySaveOutcome {
        let body = try? JSONDecoder().decode(Body.self, from: data)
        switch status {
        case 200:
            guard let saved = try? JSONDecoder().decode(MyAvailabilitySaved.self, from: data), saved.ok else { return .unknown }
            return .saved(saved)
        case 400:
            return body?.error == "invalid_request" ? .invalid : .unknown
        case 409:
            return body?.ok == false && body?.code == "busy" ? .busy : .unknown
        case 503:
            return body?.error == "temporarily_unavailable" ? .unavailable : .unknown
        case 403:
            return body?.error == "forbidden" ? .refused : .unknown
        case 404:
            return body?.error == "not_found" ? .refused : .unknown
        default:
            return .unknown
        }
    }
}

// MARK: Pure rules

/// JavaScript's `String.prototype.trim` set (Unicode `White_Space` plus U+FEFF, not U+0085), so the phone's
/// length check and equality match the server's (D5 «Trim»).
enum JSTrim {
    static func isTrimmed(_ s: Unicode.Scalar) -> Bool {
        switch s.value {
        case 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
            return true
        case 0x2000...0x200A:
            return true
        default:
            return false
        }
    }

    static func trim(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        var start = 0
        var end = scalars.count
        while start < end, isTrimmed(scalars[start]) { start += 1 }
        while end > start, isTrimmed(scalars[end - 1]) { end -= 1 }
        var out = String.UnicodeScalarView()
        out.append(contentsOf: scalars[start..<end])
        return String(out)
    }

    /// The server's length rule: UTF-16 units after trimming.
    static func length(_ text: String) -> Int { trim(text).utf16.count }
}

/// Calendar arithmetic on `YYYY-MM-DD` strings (UTC, no time to shift: the dates are already CDMX days).
enum DayMath {
    static let maxNote = 2000

    private static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    struct YMD: Equatable {
        let y: Int
        let m: Int
        let d: Int
    }

    static func parts(_ iso: String) -> YMD? {
        let p = iso.split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3, p[0].count == 4, p[1].count == 2, p[2].count == 2,
              let y = Int(p[0]), let m = Int(p[1]), let d = Int(p[2]) else { return nil }
        return YMD(y: y, m: m, d: d)
    }

    static func date(_ iso: String) -> Date? {
        guard let p = parts(iso), (1...12).contains(p.m), (1...31).contains(p.d) else { return nil }
        return calendar.date(from: DateComponents(year: p.y, month: p.m, day: p.d, hour: 12))
    }

    static func iso(_ date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// A real calendar day (2026-02-30 is not).
    static func isRealDay(_ iso: String) -> Bool {
        guard let p = parts(iso), let date = date(iso) else { return false }
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return c.year == p.y && c.month == p.m && c.day == p.d
    }

    static func add(_ iso: String, _ days: Int) -> String {
        guard let date = date(iso), let moved = calendar.date(byAdding: .day, value: days, to: date) else { return iso }
        return Self.iso(moved)
    }

    /// Monday = 0 … Sunday = 6.
    static func weekday(_ iso: String) -> Int {
        guard let date = date(iso) else { return 0 }
        return (calendar.component(.weekday, from: date) + 5) % 7
    }

    /// Every day from `from` to `to` inclusive (empty when reversed; at most 400).
    static func run(_ from: String, _ to: String) -> [String] {
        guard from <= to else { return [] }
        var out: [String] = []
        var day = from
        while day <= to, out.count < 400 {
            out.append(day)
            day = add(day, 1)
        }
        return out
    }

    /// Today in Mexico City from the phone's clock.
    static func cdmxToday(_ now: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: now)
    }

    /// The first `count` dates of a weekday on or after `today` (the «A partir del» chips).
    static func firstDates(weekday: Int, count: Int, from today: String) -> [String] {
        var day = today
        while Self.weekday(day) != weekday { day = add(day, 1) }
        return (0..<count).map { add(day, 7 * $0) }
    }

    /// «Repetir»: from `start`, every `every` weeks, through `until` inclusive (the web's `applyRecurring`).
    static func series(start: String, every weeks: Int, until: String) -> [String] {
        var out: [String] = []
        var day = start
        while day <= until, out.count < 400 {
            out.append(day)
            day = add(day, 7 * max(1, weeks))
        }
        return out
    }

    /// The twelve months shown, from today's: `YYYY-MM`.
    static func months(from today: String, count: Int = 12) -> [String] {
        guard let p = parts(today) else { return [] }
        return (0..<count).map { i in
            let total = (p.m - 1) + i
            return String(format: "%04d-%02d", p.y + total / 12, total % 12 + 1)
        }
    }

    static let monthNames = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    static let weekdayNames = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]

    /// «Sábado 12 de diciembre».
    static func dayLabel(_ iso: String) -> String {
        guard let p = parts(iso), (1...12).contains(p.m) else { return iso }
        return "\(weekdayNames[weekday(iso)].capitalizedFirst) \(p.d) de \(monthNames[p.m - 1])"
    }

    /// «12 de diciembre», with the year when `withYear`.
    static func shortLabel(_ iso: String, withYear: Bool = false) -> String {
        guard let p = parts(iso), (1...12).contains(p.m) else { return iso }
        return withYear ? "\(p.d) de \(monthNames[p.m - 1]) de \(p.y)" : "\(p.d) de \(monthNames[p.m - 1])"
    }

    /// «13 dic».
    static func chipLabel(_ iso: String) -> String {
        guard let p = parts(iso), (1...12).contains(p.m) else { return iso }
        return "\(p.d) \(monthNames[p.m - 1].prefix(3))"
    }

    /// The web's `rangeLabel`: «Del 12 al 15 de diciembre» / «Del 30 de octubre al 1 de noviembre».
    static func rangeLabel(_ from: String, _ to: String) -> String {
        guard from != to, let a = parts(from), let b = parts(to), (1...12).contains(a.m), (1...12).contains(b.m) else { return dayLabel(from) }
        if a.y == b.y, a.m == b.m { return "Del \(a.d) al \(b.d) de \(monthNames[b.m - 1])" }
        if a.y == b.y { return "Del \(a.d) de \(monthNames[a.m - 1]) al \(b.d) de \(monthNames[b.m - 1])" }
        return "Del \(a.d) de \(monthNames[a.m - 1]) de \(a.y) al \(b.d) de \(monthNames[b.m - 1]) de \(b.y)"
    }

    /// «14 y 21 de diciembre» / «14 de diciembre, 3 y 5 de enero» — at most `limit`, then «y N más».
    static func listLabel(_ dates: [String], limit: Int = 5) -> String {
        let shown = Array(dates.sorted().prefix(limit))
        var months: [Int] = []
        var daysByMonth: [[Int]] = []
        for iso in shown {
            guard let p = parts(iso), (1...12).contains(p.m) else { continue }
            if let last = months.last, last == p.m {
                daysByMonth[daysByMonth.count - 1].append(p.d)
            } else {
                months.append(p.m)
                daysByMonth.append([p.d])
            }
        }
        var pieces: [String] = []
        for (i, m) in months.enumerated() {
            let nums = daysByMonth[i].map { String($0) }
            let joined = nums.count > 1 ? nums.dropLast().joined(separator: ", ") + " y " + (nums.last ?? "") : (nums.first ?? "")
            pieces.append("\(joined) de \(monthNames[m - 1])")
        }
        let text = pieces.joined(separator: ", ")
        let extra = dates.count - shown.count
        return extra > 0 ? "\(text) y \(extra) más" : text
    }
}

/// Whether a tap may save a day by itself.
enum MyAvailabilityTapRule {
    /// The server tells the admins (mail and push) the moment someone marks a day they are seated on, and undoing cannot
    /// call that back: such a day asks first, in its sheet. `services` is Inicio's list: where it knows the day, only the
    /// days with a seat of the person's own ask; a day it does not reach asks whenever there is a service.
    static func asks(_ date: String, tones: [String], services: [AppService]) -> Bool {
        guard tones.contains(where: { $0 != "jovenes" }) else { return false }
        let known = services.filter { $0.date == date }
        return known.isEmpty || known.contains(where: \.seated)
    }
}

// MARK: Copy (the phone's own words)

enum MyAvailabilityCopy {
    static let title = "Mi disponibilidad"
    static let entrySubtitle = "Los días que no puedes servir"
    static let teamTitle = "Disponibilidad del equipo"
    static let notSaved = "No se pudo guardar."
    static let unconfirmed = "No pudimos confirmar el guardado."
    static let invalid = "No se pudo enviar. Actualiza la app o avísale a un administrador."
    static let confirming = "Confirmando el guardado anterior…"
    static let saved = "Guardado"
    static let readFailed = "No se pudo cargar tu disponibilidad. No sabemos qué días tienes marcados."
    static let jovenesNotice = "Quien planea en Jóvenes ve estos días, sin tu nota."
    static let hint = "Toca un día para marcar que no puedes; se guarda solo. Tócalo otra vez para escribir la razón o quitarlo."
    static let tapOffline = "No hay conexión. El día quedó como estaba."
    static let tooLong = "Máximo 2 000 caracteres"

    static func tapFailed(_ n: Int) -> String {
        n == 1 ? "No se pudo guardar. El día quedó como estaba." : "No se pudo guardar. Los días quedaron como estaban."
    }

    /// The line beside «Deshacer»: «Guardando el 13 de diciembre…», then «Marcaste el 13 de diciembre»; several,
    /// «3 días marcados». It says so only once the server has them (`saving`).
    static func taps(_ taps: [MyAvailabilityTap], saving: Bool) -> String {
        guard taps.count != 1 else {
            let day = DayMath.shortLabel(taps[0].date)
            if saving { return "Guardando el \(day)…" }
            return taps[0].was == nil ? "Marcaste el \(day)" : "Quitaste el \(day)"
        }
        if saving { return "Guardando \(taps.count) días…" }
        if taps.allSatisfy({ $0.was == nil }) { return "\(taps.count) días marcados" }
        return taps.allSatisfy { $0.was != nil } ? "\(taps.count) días quitados" : "\(taps.count) días cambiados"
    }

    static func days(_ n: Int) -> String { n == 1 ? "1 día marcado" : "\(n) días marcados" }
    static func changes(_ n: Int) -> String { n == 1 ? "1 cambio sin guardar" : "\(n) cambios sin guardar" }
    static func pastDropped(_ n: Int) -> String { n == 1 ? "1 cambio era de un día que ya pasó." : "\(n) cambios eran de días que ya pasaron." }
    static func droppedPast(_ n: Int) -> String {
        n == 1 ? "1 cambio no se aplicó porque ese día ya pasó." : "\(n) cambios no se aplicaron porque esos días ya pasaron."
    }

    static func droppedOutside(_ n: Int) -> String {
        n == 1 ? "1 cambio no se aplicó porque está fuera de los próximos 12 meses." : "\(n) cambios no se aplicaron porque están fuera de los próximos 12 meses."
    }

    /// «Guardado. Además cambiaron 2 días desde otro lugar: 14 y 21 de diciembre.»
    static func merged(_ dates: [String], afterSave: Bool) -> String {
        let n = dates.count
        let lead = n == 1 ? "cambió 1 día desde otro lugar" : "cambiaron \(n) días desde otro lugar"
        let body = "\(lead): \(DayMath.listLabel(dates))."
        return afterSave ? "Guardado. Además \(body)" : "\(body.capitalizedFirst)"
    }

    static func staleLine(_ time: String) -> String { "No se pudo actualizar. Lo que ves es de las \(time)." }
}
