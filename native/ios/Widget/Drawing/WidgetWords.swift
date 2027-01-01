import Foundation
#if WIDGET_TESTS
@testable import Backstage
#endif

/// What the widgets say that depends on the room they have. Pure, so a test pins it.
enum WidgetWords {
    static let open = "Abre Backstage para ver tu próximo servicio"
    static let noMore = "No hay más fechas publicadas."
    static let noSetlist = "Aún no hay setlist"

    /// «Tú · Lead, Acústica»; a seat with no name still is theirs.
    static func seat(_ service: NextServicePlan.Service) -> String {
        service.seats.isEmpty ? "Te toca" : "Tú · " + service.seats.joined(separator: ", ")
    }

    /// The same in a narrow column, a line each: «Lead», «Acústica»; from three on, «Lead», «+2 más».
    static func seatLines(_ service: NextServicePlan.Service) -> [String] {
        let seats = service.seats
        switch seats.count {
        case 0: return ["Te toca"]
        case 1: return seats[0].components(separatedBy: ": ")
        case 2: return seats.map { $0.components(separatedBy: ": ").last ?? $0 }
        default: return [seats[0].components(separatedBy: ": ").last ?? seats[0], "+\(seats.count - 1) más"]
        }
    }

    /// Over a fader: «Hoy», «Mañana», «6 días».
    static func left(_ days: Int) -> String {
        switch days {
        case ...0: "Hoy"
        case 1: "Mañana"
        default: "\(days) días"
        }
    }

    /// Small, the words and the hour share a line while there is room for both.
    static func leavesRoomForTheHour(_ words: String) -> Bool { words.count <= 10 }

    /// «SÁB 9», on a tab.
    static func tab(_ service: NextServicePlan.Service) -> String { "\(service.weekday.uppercased()) \(service.day)" }

    /// «Coro Ladera · 72 bpm», with «Medley» first when it is part of one.
    static func under(_ song: NextServicePlan.Song) -> String {
        [song.medley == nil ? nil : "Medley", song.artist, song.bpm.map { "\($0) bpm" }].compactMap { $0 }.joined(separator: " · ")
    }

    /// «Bb», «F#m»: the app's «B♭» and «F♯m» in the letters of the poster's face, which has neither sign. The system would lend
    /// them from another one, thin and with a gap on each side.
    static func key(_ shown: String) -> String {
        shown.replacingOccurrences(of: "♭", with: "b").replacingOccurrences(of: "♯", with: "#")
    }

    /// How many songs are drawn on `rows` lines, and how many «y N más» stands for on the last one.
    static func songs(_ count: Int, rows: Int) -> (drawn: Int, left: Int) {
        count <= rows ? (count, 0) : (rows - 1, count - rows + 1)
    }

    // MARK: Out loud, a sentence each

    private static func day(_ service: NextServicePlan.Service) -> String {
        [service.title, service.spokenDay].compactMap { $0 }.joined(separator: ", ") + (service.time.map { " a las \($0)" } ?? "")
    }

    private static func theirs(_ service: NextServicePlan.Service) -> String {
        service.seats.isEmpty ? "Te toca" : "Te toca " + service.seats.joined(separator: ", ")
    }

    static func spokenNext(_ service: NextServicePlan.Service, words: String) -> String {
        "Tu próximo servicio: \(day(service)), \(words.prefix(1).lowercased() + words.dropFirst()). \(theirs(service))."
    }

    static func spokenAfter(_ service: NextServicePlan.Service) -> String { "Después, \(day(service)). \(theirs(service))." }

    static func spokenDate(_ service: NextServicePlan.Service, days: Int) -> String {
        let left = switch days {
        case ...0: "hoy"
        case 1: "mañana"
        default: "en \(days) días"
        }
        return "\(day(service).prefix(1).uppercased() + day(service).dropFirst()), \(left). \(theirs(service))."
    }

    static func spokenSetlist(_ service: NextServicePlan.Service) -> String {
        let count = service.setlist?.count ?? 0
        let songs = count == 0 ? noSetlist : count == 1 ? "1 canción" : "\(count) canciones"
        return "Setlist: \(day(service)). \(songs). \(theirs(service))."
    }

    static func spokenSong(_ song: NextServicePlan.Song, place: Int) -> String {
        let parts = [
            "\(place + 1), \(song.title)", song.artist, song.spokenKey.map { "tono \($0)" }, song.bpm.map { "\($0) bpm" },
            song.medley == .next ? "sigue sin parar" : nil,
        ]
        return parts.compactMap { $0 }.joined(separator: ", ")
    }
}

/// «Tus fechas»: the higher a fader, the nearer its day. The top line is today and each line under it a week, or more when
/// the dates are far.
struct FaderScale: Equatable {
    /// The days from the top line to the bottom one.
    let days: Int
    /// The weeks between two lines.
    let step: Int

    /// Three weeks at least, so a date alone does not fall to the floor.
    init(_ left: [Int]) {
        let weeks = (max(21, left.max() ?? 0) + 6) / 7
        step = weeks <= 4 ? 1 : weeks <= 8 ? 2 : weeks <= 12 ? 3 : 4
        days = (weeks + step - 1) / step * step * 7
    }

    /// 0 on the top line, 1 on the bottom one.
    func place(_ left: Int) -> Double { min(max(Double(left) / Double(days), 0), 1) }

    /// Each line's place and name: «Hoy», «1 sem».
    var lines: [(place: Double, name: String)] {
        stride(from: 0, through: days, by: step * 7).map { (place($0), $0 == 0 ? "Hoy" : "\($0 / 7) sem") }
    }

    /// A line from 0 to `width` without the pieces something else stands on, so it never runs through a word.
    static func pieces(width: CGFloat, without gaps: [ClosedRange<CGFloat>]) -> [ClosedRange<CGFloat>] {
        var pieces: [ClosedRange<CGFloat>] = []
        var x: CGFloat = 0
        for gap in gaps.sorted(by: { $0.lowerBound < $1.lowerBound }) where gap.upperBound > x {
            if gap.lowerBound > x { pieces.append(x...min(gap.lowerBound, width)) }
            x = max(x, gap.upperBound)
            if x >= width { return pieces }
        }
        pieces.append(x...width)
        return pieces
    }
}
