import SwiftUI
import XCTest
@testable import Backstage

/// What the widgets decide for the room they have (native/ios/WIDGET.md): the words of a seat, the faders' scale, the chosen
/// day, and that their colours are the app's and can be read.
final class WidgetWordsTests: XCTestCase {
    private func service(_ seats: [String], title: String? = nil, time: String? = "11:00", setlist: [NextServicePlan.Song]? = nil) -> NextServicePlan.Service {
        .init(
            id: "a", kind: .sunday, dayNumber: 20_456, weekday: "Dom", day: "3", month: "ene", spokenDay: "domingo 3 de enero", title: title,
            time: time, seats: seats, setlist: setlist
        )
    }

    func testTheSeatInALineAndInANarrowColumn() {
        XCTAssertEqual(WidgetWords.seat(service(["EG"])), "Tú · EG")
        XCTAssertEqual(WidgetWords.seat(service(["Lead", "Acústica", "Coro"])), "Tú · Lead, Acústica, Coro")
        XCTAssertEqual(WidgetWords.seat(service([])), "Te toca")
        XCTAssertEqual(WidgetWords.seatLines(service(["EG"])), ["EG"])
        XCTAssertEqual(WidgetWords.seatLines(service(["FOH: Console"])), ["FOH", "Console"])
        XCTAssertEqual(WidgetWords.seatLines(service(["Lead", "Acústica"])), ["Lead", "Acústica"])
        XCTAssertEqual(WidgetWords.seatLines(service(["Lead", "Acústica", "Coro"])), ["Lead", "+2 más"])
        XCTAssertEqual(WidgetWords.seatLines(service([])), ["Te toca"])
    }

    func testHowLongUntilEach() {
        XCTAssertEqual([0, 1, 2, 27].map(WidgetWords.left), ["Hoy", "Mañana", "2 días", "27 días"])
        XCTAssertTrue(WidgetWords.leavesRoomForTheHour("En 12 días"))
        XCTAssertFalse(WidgetWords.leavesRoomForTheHour("Empieza en 2 h"))
    }

    func testTheSongsThatFit() {
        func shown(_ count: Int, _ rows: Int) -> [Int] { let s = WidgetWords.songs(count, rows: rows); return [s.drawn, s.left] }
        XCTAssertEqual(shown(0, 5), [0, 0])
        XCTAssertEqual(shown(5, 5), [5, 0])
        XCTAssertEqual(shown(6, 5), [4, 2])
        XCTAssertEqual(shown(9, 5), [4, 5])
        XCTAssertEqual(shown(9, 9), [9, 0])
        XCTAssertEqual(shown(10, 9), [8, 2])
    }

    func testWhatASongSays() {
        let song = NextServicePlan.Song(slug: "a", title: "Cerca", artist: "Norte Vivo", key: "F♯m", spokenKey: "F sostenido menor", bpm: 64, medley: .next)
        XCTAssertEqual(WidgetWords.under(song), "Medley · Norte Vivo · 64 bpm")
        XCTAssertEqual(WidgetWords.spokenSong(song, place: 3), "4, Cerca, Norte Vivo, tono F sostenido menor, 64 bpm, sigue sin parar")
        let bare = NextServicePlan.Song(slug: nil, title: "Sola", artist: nil, key: nil, spokenKey: nil, bpm: nil, medley: nil)
        XCTAssertEqual(WidgetWords.under(bare), "")
        XCTAssertEqual(WidgetWords.spokenSong(bare, place: 0), "1, Sola")
    }

    func testEachServiceIsOneSentenceOutLoud() {
        let plain = service(["EG"])
        XCTAssertEqual(WidgetWords.spokenNext(plain, words: "En 6 días"), "Tu próximo servicio: domingo 3 de enero a las 11:00, en 6 días. Te toca EG.")
        XCTAssertEqual(
            WidgetWords.spokenNext(service([], title: "Noche de alabanza", time: nil), words: "Hoy"),
            "Tu próximo servicio: Noche de alabanza, domingo 3 de enero, hoy. Te toca."
        )
        XCTAssertEqual(WidgetWords.spokenNext(plain, words: "Hoy", seat: false), "Tu próximo servicio: domingo 3 de enero a las 11:00, hoy. Te toca.")
        XCTAssertEqual(WidgetWords.spokenDate(plain, days: 1), "Domingo 3 de enero a las 11:00, mañana. Te toca EG.")
        XCTAssertEqual(WidgetWords.spokenSetlist(service(["EG"], setlist: [])), "Setlist: domingo 3 de enero a las 11:00. Aún no hay setlist. Te toca EG.")
    }
}

final class FaderScaleTests: XCTestCase {
    func testTheScaleStretchesWithTheDates() {
        func scale(_ days: Int...) -> [Int] { let s = FaderScale(days); return [s.days, s.step] }
        XCTAssertEqual(scale(), [21, 1])
        XCTAssertEqual(scale(6), [21, 1], "a date alone does not fall to the floor")
        XCTAssertEqual(scale(6, 13, 27), [28, 1])
        XCTAssertEqual(scale(28), [28, 1])
        XCTAssertEqual(scale(29), [42, 2])
        XCTAssertEqual(scale(6, 69), [84, 3])
        XCTAssertEqual(scale(95), [112, 4])
    }

    func testTheNearerTheHigher() {
        let scale = FaderScale([0, 6, 69])
        XCTAssertEqual(scale.place(0), 0)
        XCTAssertLessThan(scale.place(6), scale.place(47))
        XCTAssertEqual(scale.place(200), 1)
        XCTAssertEqual(scale.lines.map(\.name), ["Hoy", "3 sem", "6 sem", "9 sem", "12 sem"])
        XCTAssertEqual(scale.lines.last?.place, 1)
    }

    func testALineStopsAtWhatStandsOnIt() {
        XCTAssertEqual(FaderScale.pieces(width: 100, without: []), [0...100])
        XCTAssertEqual(FaderScale.pieces(width: 100, without: [60...70, 10...20]), [0...10, 20...60, 70...100])
        XCTAssertEqual(FaderScale.pieces(width: 100, without: [-5...20, 15...30, 90...120]), [30...90])
    }

    /// Every date and its hour stand on every iPhone and iPad; the narrowest shows one date less when a seat needs the room.
    func testTheDatesThatStandSideBySide() {
        func dates(_ width: CGFloat, _ seats: [String]) -> Int {
            let services = (0..<6).map {
                NextServicePlan.Service(
                    id: "\($0)", kind: .sunday, dayNumber: 7 * $0, weekday: "Dom", day: "3", month: "ene", spokenDay: "domingo 3 de enero",
                    title: nil, time: "11:00", seats: seats, setlist: nil
                )
            }
            let face = NextServiceFace(from: Date(), today: 0, words: "Hoy", services: services, more: false)
            let scale = width / WidgetDrawn.large.width
            let pen = WidgetPen(paint: WidgetPaint(), scale: scale, grow: 1, bare: false)
            return FaderDesk(face: face, large: true, pen: pen, width: width - 28 * scale).dates.count
        }
        for width in [305, 321, 329, 338, 342, 364, 378] as [CGFloat] { XCTAssertEqual(dates(width, ["EG"]), 6, "\(width)") }
        for width in [338, 364] as [CGFloat] { XCTAssertEqual(dates(width, ["Lead", "Acústica"]), 6, "\(width)") }
        XCTAssertEqual(dates(305, ["Lead", "Acústica"]), 5)
    }
}

final class SetlistDayTests: XCTestCase {
    /// Inicio's own rule (`HomePick`): a choice lasts the day it is made.
    func testTheChoiceLastsTheDayItIsMade() throws {
        let name = "widget-tests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        XCTAssertNil(SetlistDay.current(today: 10, defaults))
        SetlistDay.choose(12, on: 10, defaults)
        let pick = try XCTUnwrap(SetlistDay.current(today: 10, defaults))
        XCTAssertEqual([pick.day(on: 10), pick.day(on: 11)], [12, nil], "what is drawn ahead for tomorrow forgets it")
        XCTAssertNil(SetlistDay.current(today: 11, defaults))
        XCTAssertNil(SetlistDay.chosen(defaults), "and taken away")
        SetlistDay.choose(12, on: 10, defaults)
        XCTAssertNil(SetlistDay.current(today: nil, defaults), "signed out")
        XCTAssertNil(SetlistDay.chosen(defaults))
    }

    /// The widget counts the days by itself when it is touched: they must be the plan's.
    @MainActor
    func testItsDayIsThePlans() throws {
        for iso in ["2027-01-10T05:59:00Z", "2027-01-10T06:00:00Z", "2027-07-01T12:00:00Z"] {
            let now = try XCTUnwrap(ISO8601DateFormatter().date(from: iso))
            XCTAssertEqual(SetlistDay.today(now), NextServicePlan.make([], now: now).moments.first?.today, iso)
        }
    }
}

final class WidgetPaintTests: XCTestCase {
    private typealias RGB = WidgetPaint.RGB
    private let kinds: [(NextServicePlan.Service.Kind, ServiceTone)] = [(.saturday, .saturday), (.sunday, .sunday), (.special, .special)]

    private func rgb(_ color: Color, dark: Bool) -> [Int] {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: dark ? .dark : .light)).getRed(&r, green: &g, blue: &b, alpha: &a)
        return [r * 255, g * 255, b * 255, a * 100].map { Int($0.rounded()) }
    }

    private func same(_ mine: RGB, _ app: Color, _ dark: Bool, alpha: Double = 1, line: UInt = #line) {
        XCTAssertEqual([Int(mine.red), Int(mine.green), Int(mine.blue), Int((alpha * 100).rounded())], rgb(app, dark: dark), line: line)
    }

    /// The widget does not compile `Theme.swift`, so its colours are written twice: this is what keeps them one.
    func testTheColoursAreTheApps() {
        for dark in [true, false] {
            let paint = WidgetPaint(dark: dark)
            same(paint.cardRGB, BS.card, dark)
            same(paint.inkRGB, BS.ink, dark)
            same(paint.mutedRGB, BS.inkMuted, dark)
            same(paint.dimRGB, BS.inkDim, dark)
            same(paint.mineRGB, BS.positive, dark)
            same(paint.actionRGB, BS.accent, dark)
            same(WidgetPaint.onDayRGB, BS.onDay, dark)
            same(WidgetPaint.keyRGB, BS.keyFill, dark)
            same(WidgetPaint.onKeyRGB, BS.onKey, dark)
            for (kind, tone) in kinds {
                same(paint.fillRGB(kind), tone.fill, dark)
                same(paint.farRGB(kind), tone.far, dark)
                same(paint.wordRGB(kind), tone.color, dark)
                same(paint.fillRGB(kind), tone.glow, dark, alpha: paint.glowStrength(kind))
            }
        }
    }

    private func luminance(_ c: RGB) -> Double {
        func channel(_ v: Double) -> Double { let s = v / 255; return s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
        return 0.2126 * channel(c.red) + 0.7152 * channel(c.green) + 0.0722 * channel(c.blue)
    }

    private func contrast(_ a: RGB, _ b: RGB) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// 4.5:1 at the least, also where a day's light is strongest.
    func testEveryWordCanBeRead() {
        for dark in [true, false] {
            let paint = WidgetPaint(dark: dark)
            XCTAssertGreaterThan(contrast(paint.dimRGB, paint.cardRGB), 4.5)
            XCTAssertGreaterThan(contrast(WidgetPaint.onKeyRGB, WidgetPaint.keyRGB), 4.5)
            for (kind, _) in kinds {
                let (glow, card, much) = (paint.fillRGB(kind), paint.cardRGB, paint.glowStrength(kind))
                func mix(_ a: Double, _ b: Double) -> Double { a * much + b * (1 - much) }
                let lit = RGB(mix(glow.red, card.red), mix(glow.green, card.green), mix(glow.blue, card.blue))
                for words in [paint.inkRGB, paint.mutedRGB, paint.mineRGB] { XCTAssertGreaterThan(contrast(words, lit), 4.5, "\(kind) \(dark)") }
                XCTAssertGreaterThan(contrast(paint.wordRGB(kind), card), 4.5)
                XCTAssertGreaterThan(contrast(WidgetPaint.onDayRGB, paint.fillRGB(kind)), 4.5)
                XCTAssertGreaterThan(contrast(WidgetPaint.onDayRGB, paint.farRGB(kind)), 4.5)
            }
        }
    }

    func testWordsStayReadableAndStopGrowing() {
        let pen = WidgetPen(paint: WidgetPaint(), scale: 0.8, grow: 1, bare: false)
        XCTAssertEqual(pen.words(13), 11)
        XCTAssertEqual(pen.still(11), 11)
        XCTAssertEqual(WidgetPen.grow(.xSmall), 1)
        XCTAssertEqual(WidgetPen.grow(.xxLarge), WidgetPen.grow(.accessibility5))
        XCTAssertLessThanOrEqual(WidgetType.display.width("MIÉRCOLES", WidgetType.display.fitting("MIÉRCOLES", 22, in: 60)), 61)
    }
}
