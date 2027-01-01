import AppIntents
import Foundation
#if WIDGET_TESTS
@testable import Backstage
#endif

/// Which day of the weekend the Setlist shows when the person serves on both (SÁB / DOM), and the day they chose it, which is
/// as long as it lasts: Inicio's own rule (`HomePick`), so a look at Sunday's songs on Thursday does not hide Saturday's on
/// Saturday. Two day numbers, kept in the App Group's defaults.
enum SetlistDay {
    private static let key = "setlist-day"

    static var defaults: UserDefaults? { UserDefaults(suiteName: NextServiceStore.group) }

    struct Pick: Equatable {
        let day: Int
        let made: Int

        func day(on today: Int) -> Int? { today == made ? day : nil }
    }

    /// Mexico City's day, as `NextServicePlan.Service.dayNumber` counts them.
    static func today(_ now: Date = Date()) -> Int {
        let zone = TimeZone(identifier: "America/Mexico_City")?.secondsFromGMT(for: now) ?? 0
        return Int(((now.timeIntervalSince1970 + Double(zone)) / 86_400).rounded(.down))
    }

    static func chosen(_ defaults: UserDefaults? = SetlistDay.defaults) -> Pick? {
        guard let kept = defaults?.array(forKey: key) as? [Int], kept.count == 2 else { return nil }
        return Pick(day: kept[0], made: kept[1])
    }

    static func choose(_ dayNumber: Int, on today: Int = SetlistDay.today(), _ defaults: UserDefaults? = SetlistDay.defaults) {
        defaults?.set([dayNumber, today], forKey: key)
    }

    /// What is chosen now, taken away first when it was not today or there is nobody's plan any more (signed out).
    static func current(today: Int?, _ defaults: UserDefaults? = SetlistDay.defaults) -> Pick? {
        guard let pick = chosen(defaults) else { return nil }
        if let today, pick.made == today { return pick }
        defaults?.removeObject(forKey: key)
        return nil
    }
}

/// A touch on SÁB or DOM: the same widget shows the other day's songs, without opening the app.
struct ShowSetlistDay: AppIntent {
    static let title: LocalizedStringResource = "Ver el setlist de ese día"
    /// Only the widget's: nothing to offer in Atajos or to Siri.
    static let isDiscoverable = false

    @Parameter(title: "Día") var dayNumber: Int

    init() {}
    init(dayNumber: Int) { self.dayNumber = dayNumber }

    func perform() async throws -> some IntentResult {
        SetlistDay.choose(dayNumber)
        return .result()
    }
}
