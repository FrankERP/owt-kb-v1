import Foundation
import SwiftUI

// The Calendario tab (N-C1, Frank 2026-12-10: «¿Por qué no tenemos una sección de calendario?»): the web's
// `/schedule` on the iPhone. A three-month window that starts at any month (`?month=` on the services, Kids and
// Jóvenes doors, the page's `windowBounds`), Agenda and Mes, the «Ministerio» filter for someone in Kids or
// Jóvenes too, the count line and the legend. Everything here is pure: the controller fetches, the views draw.

/// One day's entry: a worship service, an Oasis Kids Sunday, or a Jóvenes meeting.
enum CalendarEntry: Identifiable, Equatable, Sendable {
    case service(AppService)
    case kids(KidsMemberSunday)
    case jovenes(JovenesMeeting)

    var id: String {
        switch self {
        case .service(let s): "s-\(s.id)"
        case .kids(let k): "k-\(k.date)"
        case .jovenes(let m): "j-\(m.token)"
        }
    }

    var date: String {
        switch self {
        case .service(let s): s.date
        case .kids(let k): k.date
        case .jovenes(let m): m.date
        }
    }

    /// `HH:mm` where the entry has one: a special's time, a meeting's.
    var time: String? {
        switch self {
        case .service(let s): s.time
        case .kids: nil
        case .jovenes(let m): m.time
        }
    }

    /// The reader serves there (decided on the server by member id).
    var isMine: Bool {
        switch self {
        case .service(let s): s.isMine
        case .kids(let k): !k.mine.isEmpty
        case .jovenes(let m): m.isMine
        }
    }

    var ministry: CalendarMinistry {
        switch self {
        case .service: .worship
        case .kids: .kids
        case .jovenes: .jovenes
        }
    }

    var tone: CalendarTone {
        switch self {
        case .service(let s):
            switch s.kind {
            case .sunday: .sunday
            case .saturday: .saturday
            case .special: .special
            }
        case .kids: .kids
        case .jovenes: .jovenes
        }
    }

    /// The entry's name in a day's spoken label.
    var spoken: String {
        switch self {
        case .service(let s): s.title
        case .kids: "Oasis Kids"
        case .jovenes(let m): m.heading
        }
    }
}

/// A day's colour on the calendar (the web's `TONE_RAIL`): the three worship colours, and a neutral for each other
/// ministry (another ministry's day is not a fourth kind of worship service). Green is «Te toca», never a tone.
enum CalendarTone: CaseIterable, Sendable {
    case saturday, sunday, special, kids, jovenes

    var color: Color {
        switch self {
        case .sunday: BS.daySunday
        case .saturday: BS.daySaturday
        case .special: BS.daySpecial
        case .kids: BS.ministryKids
        case .jovenes: BS.ministryJovenes
        }
    }

    var label: String {
        switch self {
        case .saturday: "Sábado"
        case .sunday: "Domingo"
        case .special: "Especial"
        case .kids: "Oasis Kids"
        case .jovenes: "Jóvenes"
        }
    }
}

/// The «Ministerio» filter (the web's `calendarViewOptions`), offered only to someone with another ministry's days.
enum CalendarMinistry: String, CaseIterable, Sendable {
    case all, worship, kids, jovenes

    var label: String {
        switch self {
        case .all: "Todos"
        case .worship: "Alabanza"
        case .kids: "Oasis Kids"
        case .jovenes: "Jóvenes"
        }
    }

    /// The options for the ministries this person has beside Alabanza; empty = no filter.
    static func options(kids: Bool, jovenes: Bool) -> [CalendarMinistry] {
        guard kids || jovenes else { return [] }
        return [.all, .worship] + (kids ? [.kids] : []) + (jovenes ? [.jovenes] : [])
    }

    /// A remembered value that is no longer offered reads as «Todos».
    static func valid(_ raw: String, in options: [CalendarMinistry]) -> CalendarMinistry {
        guard let value = CalendarMinistry(rawValue: raw), options.contains(value) else { return .all }
        return value
    }
}

/// One window's answer: the services always; Kids and Jóvenes only for their members (nil = not asked or none).
struct CalendarWindow: Equatable, Sendable {
    let month: String
    let today: String
    let services: [AppService]
    var kids: [KidsMemberSunday]? = nil
    var jovenes: [JovenesMeeting]? = nil
    /// A ministry asked for and not read (offline, 503): said under the calendar, never «no meetings» (web R4).
    var kidsFailed = false
    var jovenesFailed = false

    /// Every entry, filtered, in date order (a day's specials and meetings by time, untimed first).
    func entries(_ filter: CalendarMinistry) -> [CalendarEntry] {
        var out: [CalendarEntry] = services.map(CalendarEntry.service)
        out += (kids ?? []).map(CalendarEntry.kids)
        out += (jovenes ?? []).filter(\.published).map(CalendarEntry.jovenes)
        if filter != .all { out = out.filter { $0.ministry == filter } }
        return out.enumerated().sorted { a, b in
            if a.element.date != b.element.date { return a.element.date < b.element.date }
            // One day reads as the web's: Alabanza, then Oasis Kids (no time), then Jóvenes; by time within each.
            let ra = Self.dayRank(a.element), rb = Self.dayRank(b.element)
            if ra != rb { return ra < rb }
            let ta = a.element.time ?? "", tb = b.element.time ?? ""
            if ta != tb { return ta < tb }
            return a.offset < b.offset
        }.map(\.element)
    }

    private static func dayRank(_ entry: CalendarEntry) -> Int {
        switch entry {
        case .service: 0
        case .kids: 1
        case .jovenes: 2
        }
    }
}

/// What was chosen on a wide Calendario, to show beside its list.
enum CalendarPick: Equatable, Sendable {
    case day(String)
    /// One entry, by its id.
    case entry(String)
}

enum CalendarMath {
    static let windowMonths = 3

    /// The entries beside the list: the chosen one, the chosen day's, or, with nothing chosen (or nothing left of it in
    /// this window and filter), the next day that has any; past the last one, that one. Never what the list does not hold.
    static func beside(_ pick: CalendarPick?, in entries: [CalendarEntry], today: String) -> [CalendarEntry] {
        switch pick {
        case .entry(let id)?:
            if let one = entries.first(where: { $0.id == id }) { return [one] }
        case .day(let date)?:
            let day = entries.filter { $0.date == date }
            if !day.isEmpty { return day }
        case nil:
            break
        }
        guard let next = entries.first(where: { $0.date >= today }) ?? entries.last else { return [] }
        return entries.filter { $0.date == next.date }
    }

    /// Whether what `beside` answered counts as opened («Quién ya lo vio»): it was chosen, or it is what comes next from
    /// today. What another month shows by itself was opened by nobody.
    static func opened(_ pick: CalendarPick?, shown: [CalendarEntry], window: CalendarWindow) -> Bool {
        guard let first = shown.first else { return false }
        switch pick {
        case .entry(first.id)?, .day(first.date)?: return true
        default: return window.month == String(window.today.prefix(7)) && first.date >= window.today
        }
    }
    static let minYear = 2000
    static let maxYear = 2100

    static func addMonths(_ month: String, _ by: Int) -> String { JovenesCalendar.addMonth(month, by) }

    /// The window's three months, from the anchor.
    static func months(from anchor: String) -> [String] { (0..<windowMonths).map { addMonths(anchor, $0) } }

    static func monthName(_ month: String) -> String {
        let m = Int(month.suffix(2)) ?? 1
        return JovenesCalendar.monthNames[max(0, min(11, m - 1))]
    }

    /// A `YYYY-MM` the doors accept (the web's `parseMonthParam`).
    static func isValid(_ month: String) -> Bool {
        let parts = month.split(separator: "-")
        guard parts.count == 2, parts[0].count == 4, parts[1].count == 2,
              let y = Int(parts[0]), let m = Int(parts[1]) else { return false }
        return (minYear...maxYear).contains(y) && (1...12).contains(m)
    }

    /// The header's line (the web's `calendarCountLine`): in today's month the entries still ahead in the window
    /// («8 servicios por venir»), in a browsed month that month's («8 servicios»); and «te toca en N», or nil.
    static func countLine(_ entries: [CalendarEntry], anchor: String, today: String) -> (services: String, mine: String?) {
        let current = anchor == String(today.prefix(7))
        let counted = entries.filter { current ? $0.date >= today : $0.date.hasPrefix(anchor) }
        let n = counted.count
        let mine = counted.filter(\.isMine).count
        let services: String
        if n == 0 {
            services = current ? "Sin servicios por venir" : "Sin servicios"
        } else {
            services = (n == 1 ? "1 servicio" : "\(n) servicios") + (current ? " por venir" : "")
        }
        return (services, mine > 0 ? "te toca en \(mine)" : nil)
    }

    /// The agenda's rows by month, and how many of the anchor month's days are already past (folded in today's month).
    struct AgendaMonth: Identifiable, Equatable {
        let id: String
        let title: String
        let entries: [CalendarEntry]
        /// How many the month has when only its first ones are here (`first(_:of:)`).
        var whole: Int?
        var count: Int { whole ?? entries.count }
    }

    /// The agenda's first `limit` rows, each month still saying how many it has.
    static func first(_ limit: Int, of months: [AgendaMonth]) -> [AgendaMonth] {
        var left = limit
        return months.compactMap { month in
            guard left > 0 else { return nil }
            defer { left -= month.entries.count }
            guard month.entries.count > left else { return month }
            return AgendaMonth(id: month.id, title: month.title, entries: Array(month.entries.prefix(left)), whole: month.entries.count)
        }
    }

    static func agenda(_ entries: [CalendarEntry], today: String, showPast: Bool) -> (months: [AgendaMonth], past: Int) {
        let past = entries.filter { $0.date < today }.count
        let shown = showPast ? entries : entries.filter { $0.date >= today }
        var out: [AgendaMonth] = []
        for entry in shown {
            let key = String(entry.date.prefix(7))
            if let last = out.last, last.id == key {
                out[out.count - 1] = AgendaMonth(id: key, title: last.title, entries: last.entries + [entry])
            } else {
                out.append(AgendaMonth(id: key, title: ServiceDay.monthHeader(entry.date), entries: [entry]))
            }
        }
        return (out, past)
    }

    /// A day on the month grid: its dots (one per entry, by tone), and whether the reader serves.
    struct DayMark: Equatable {
        var tones: [CalendarTone] = []
        var mine = false
        var labels: [String] = []
    }

    static func dayMarks(_ entries: [CalendarEntry]) -> [String: DayMark] {
        var out: [String: DayMark] = [:]
        for e in entries {
            var mark = out[e.date] ?? DayMark()
            mark.tones.append(e.tone)
            mark.mine = mark.mine || e.isMine
            mark.labels.append(e.spoken)
            out[e.date] = mark
        }
        return out
    }

    /// The legend's dots: only the tones the window shows, in the week's order, then «Te toca» when the reader serves.
    static func legend(_ entries: [CalendarEntry]) -> (tones: [CalendarTone], mine: Bool) {
        let shown = Set(entries.map(\.tone))
        return (CalendarTone.allCases.filter { shown.contains($0) }, entries.contains(where: \.isMine))
    }
}
