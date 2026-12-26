import Foundation
import WidgetKit

extension NextServicePlan {
    /// Enough to go on after the next one without opening the app.
    static let kept = 3
    /// Past this without the app reading again, the widget stops saying what may no longer be true.
    static let trusted: TimeInterval = 14 * 24 * 60 * 60

    /// The person's own services among the published ones, and what to say from each moment on: a new count every
    /// midnight in Mexico City and, on the day, every hour and then every five minutes down to the start; «En curso»
    /// until it ends; then the next one, or that there is none.
    static func make(_ services: [AppService], now: Date) -> NextServicePlan {
        let last = now.addingTimeInterval(trusted)
        var shared: [Service] = []
        var moments: [Moment] = []
        var from = now
        var more = false
        for service in services where service.isMine {
            guard let end = finish(of: service), end > from else { continue }
            if shared.count == kept {
                more = true
                break
            }
            for at in turns(of: service, from: from, to: min(end, last)) {
                let words = ServiceCountdown.words(today: DayMath.cdmxToday(at), date: service.date, time: service.time, now: at)
                moments.append(Moment(from: at, service: shared.count, words: words ?? ""))
            }
            let leaf = ServiceDay.leaf(service.date)
            shared.append(Service(
                id: service.id, weekday: leaf.weekday, day: leaf.day, month: leaf.month,
                spokenDay: ServiceDay.longLabel(service.date), title: service.title, time: service.time,
                seat: service.mySeats.joined(separator: ", ")
            ))
            from = end
            if from >= last { break }
        }
        if !more, from < last { moments.append(Moment(from: from, service: nil, words: noServices)) }
        moments.append(Moment(from: more ? min(from, last) : last, service: nil, words: ""))
        return NextServicePlan(services: shared, moments: moments)
    }

    private static let clock: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = ServiceEvent.zone
        return calendar
    }()

    /// Two hours after it starts; without an hour of its own, when its day is over.
    private static func finish(of service: AppService) -> Date? {
        guard let start = ServiceEvent.start(date: service.date, time: service.time) else { return nil }
        return start.timed ? start.date.addingTimeInterval(ServiceEvent.length) : clock.date(byAdding: .day, value: 1, to: start.date)
    }

    /// When its words change, from `from` until it ends.
    private static func turns(of service: AppService, from: Date, to: Date) -> [Date] {
        guard let start = ServiceEvent.start(date: service.date, time: service.time), from < to else { return [] }
        var turns: Set<Date> = [from]
        var midnight = clock.startOfDay(for: from)
        while let next = clock.date(byAdding: .day, value: 1, to: midnight), next < to {
            turns.insert(next)
            midnight = next
        }
        if start.timed {
            // The hours are said floored («Empieza en 2 h» from 2:59 on), so each starts a minute into it.
            let hours = (2...23).map { $0 * 60 + 59 }
            let fives = stride(from: 0, to: 120, by: 5)
            let today = clock.startOfDay(for: start.date)
            for minutes in hours + Array(fives) {
                let at = start.date.addingTimeInterval(-Double(minutes) * 60)
                if at >= today, at > from, at < to { turns.insert(at) }
            }
        }
        return turns.sorted()
    }
}

/// How the model hands its services to the widget, and takes them back when the person leaves.
struct NextServiceShare {
    let show: @MainActor (NextServicePlan?) -> Void

    /// The tests' and every model's but the app's own.
    static let none = NextServiceShare { _ in }

    static let live = NextServiceShare { plan in
        // No App Group, no widget: nothing to write and nobody to tell.
        guard NextServiceStore.file != nil else { return }
        NextServiceStore.write(plan)
        WidgetCenter.shared.reloadTimelines(ofKind: NextServiceStore.kind)
    }
}
