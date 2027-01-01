import Foundation
import WidgetKit

extension NextServicePlan {
    /// As many as «Tus fechas» shows.
    static let kept = 6
    /// Past this without the app reading again, the widgets stop saying what may no longer be true.
    static let trusted: TimeInterval = 14 * 24 * 60 * 60

    /// The person's own services among the published ones, and what to say from each moment on: a new count every
    /// midnight in Mexico City and, on the day, every hour and then every five minutes down to the start; «En curso»
    /// until it ends; then the next one, or that there is none.
    static func make(_ services: [AppService], now: Date) -> NextServicePlan {
        let last = now.addingTimeInterval(trusted)
        let ahead = services.filter(\.isMine).compactMap { service in
            finish(of: service).flatMap { $0 > now ? (service: service, end: $0) : nil }
        }
        // One with no hour lasts its whole day, so it follows the ones of that day that have theirs: first, as the list may
        // bring it, it would hide them until midnight.
        .enumerated().sorted { one, two in
            let (a, b) = (one.element.service, two.element.service)
            if a.date != b.date { return a.date < b.date }
            return (a.time == nil) == (b.time == nil) ? one.offset < two.offset : b.time == nil
        }.map(\.element)
        let held = ahead.prefix(kept)
        let more = ahead.count > held.count
        var moments: [Moment] = []
        var from = now
        for (index, item) in held.enumerated() where item.end > from {
            guard from < last else { break }
            for at in turns(of: item.service, from: from, to: min(item.end, last)) {
                let today = day(at)
                let words = ServiceCountdown.words(today: today, date: item.service.date, time: item.service.time, now: at)
                moments.append(Moment(from: at, today: dayNumber(today), service: index, words: words ?? ""))
            }
            from = item.end
        }
        if !more, from < last { moments.append(Moment(from: from, today: dayNumber(from), service: nil, words: noServices)) }
        let end = more ? min(from, last) : last
        moments.append(Moment(from: end, today: dayNumber(end), service: nil, words: ""))

        // The songs go only with the services the Setlist shows within that time: each one while it is the next, and the
        // Sunday of a weekend beside its Saturday.
        var shared = held.map { leaf($0.service) }
        let shown = Set(moments.compactMap(\.service).flatMap { index in
            [shared[index].id] + weekend(of: Array(shared[index...])).map(\.id)
        })
        for (index, item) in held.enumerated() where shown.contains(item.service.id) {
            shared[index].setlist = songs(of: item.service)
        }
        return NextServicePlan(services: shared, more: more, moments: moments)
    }

    private static func leaf(_ service: AppService) -> Service {
        let leaf = ServiceDay.leaf(service.date)
        let kind: Service.Kind = switch service.kind {
        case .saturday: .saturday
        case .sunday: .sunday
        case .special: .special
        }
        return Service(
            id: service.id, kind: kind, dayNumber: dayNumber(service.date),
            weekday: leaf.weekday, day: leaf.day, month: leaf.month, spokenDay: ServiceDay.longLabel(service.date),
            title: service.kind == .special ? service.title : nil, time: service.time, seats: service.mySeats, setlist: nil
        )
    }

    /// What the Setlist draws of each song: never who leads it.
    private static func songs(of service: AppService) -> [Song] {
        SongRun.runs(service.songs).flatMap { run in
            run.songs.enumerated().map { place, entry in
                let key = (entry.song.key ?? entry.song.songKey).flatMap { $0.isEmpty ? nil : $0 }
                return Song(
                    slug: entry.song.slug.flatMap { $0.isEmpty ? nil : $0 }, title: entry.song.title, artist: entry.song.author,
                    key: key.map(Transpose.shown), spokenKey: key.map(Transpose.spoken), bpm: entry.song.bpm,
                    medley: run.songs.count < 2 ? nil : place == 0 ? .first : .next
                )
            }
        }
    }

    private static func dayNumber(_ date: String) -> Int { ServiceDay.daysBetween("1970-01-01", date) ?? 0 }
    private static func dayNumber(_ now: Date) -> Int { dayNumber(day(now)) }

    /// `DayMath.cdmxToday` with the one calendar: it is asked for every moment, on the main thread.
    private static func day(_ now: Date) -> String {
        let parts = clock.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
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

/// How the model hands its services to the widgets, and takes them back when the person leaves.
struct NextServiceShare {
    let show: @MainActor (NextServicePlan?) -> Void
    /// False while there is nowhere to leave a plan (no App Group, no widget), so it is not even worked out.
    var wanted: @MainActor () -> Bool = { true }

    /// The tests' and every model's but the app's own.
    static let none = NextServiceShare { _ in }

    static let live = NextServiceShare(
        show: { plan in
            guard NextServiceStore.file != nil else { return }
            NextServiceStore.write(plan)
            WidgetCenter.shared.reloadAllTimelines()
        },
        wanted: { NextServiceStore.file != nil }
    )
}
