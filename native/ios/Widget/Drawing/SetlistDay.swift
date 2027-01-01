import AppIntents
import Foundation
#if WIDGET_TESTS
@testable import Backstage
#endif

/// Which day of the weekend the Setlist shows when the person serves on both (SÁB / DOM). Only the chosen day's number is
/// kept, in the App Group's defaults: no other weekend has that day, so once it passes the choice means nothing.
enum SetlistDay {
    private static let key = "setlist-day"

    static var defaults: UserDefaults? { UserDefaults(suiteName: NextServiceStore.group) }

    static func chosen(_ defaults: UserDefaults? = SetlistDay.defaults) -> Int? { defaults?.object(forKey: key) as? Int }

    static func choose(_ dayNumber: Int, _ defaults: UserDefaults? = SetlistDay.defaults) { defaults?.set(dayNumber, forKey: key) }

    /// What is chosen now, taken away first when its day has passed or there is nobody's plan any more (signed out).
    static func current(today: Int?, _ defaults: UserDefaults? = SetlistDay.defaults) -> Int? {
        guard let day = chosen(defaults) else { return nil }
        if let today, day >= today { return day }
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
