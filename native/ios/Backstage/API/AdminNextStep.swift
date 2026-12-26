import Foundation

/// The one sentence at the top of «Admin»: what this admin should do next, from what the tab has already read (the same
/// order and words on the web and Android). The first that applies wins; nothing is said until every fact is known, nor
/// from what was read more than ten minutes ago, so «Todo al día» is never a guess.
enum AdminNextStep: Equatable, Sendable {
    /// Something of the next two weeks is still unpublished: the months it falls in («enero»), in order, and how many
    /// services of those months are, however far into them.
    case publish(count: Int, months: [String])
    /// Proposals waiting for a review, and the one whose service comes first.
    case review(count: Int, first: String)
    /// Next month has no service yet, not even a draft («Enero»).
    case plan(month: String)
    case done

    /// What was read longer ago than this says nothing.
    static let trusted: TimeInterval = 600
    static let daysAhead = 14
    /// From this day of the month on, an empty next month is worth saying.
    static let planningDay = 15

    /// `drafts` and `services` are every unpublished and published service from today on (95 days, so all of next month).
    /// `services` is nil where they were not read (an admin outside Alabanza): then an empty month cannot be told from
    /// one nobody read, and past the first two steps nothing is said. `allClear`: nothing else on the same screen waits, and
    /// that was read too. With a later draft or something waiting there is no sentence at all.
    static func of(
        today: String, drafts: [DraftService], proposals: [AdminProposal], services: [AppService]?, allClear: Bool
    ) -> AdminNextStep? {
        let soon = drafts.map(\.date).filter { date in
            ServiceDay.daysBetween(today, date).map { (0...daysAhead).contains($0) } ?? false
        }
        if !soon.isEmpty {
            let months = Set(soon.map { String($0.prefix(7)) })
            return .publish(
                count: drafts.filter { months.contains(String($0.date.prefix(7))) }.count,
                months: months.sorted().map { JovenesCalendar.monthName($0).lowercased() }
            )
        }
        let waiting = proposals.filter { $0.proposalStatus == .pending }
        if let first = waiting.min(by: { $0.service.date < $1.service.date }) {
            return .review(count: waiting.count, first: first.id)
        }
        guard let services else { return nil }
        let next = JovenesCalendar.addMonth(String(today.prefix(7)), 1)
        let planned = (services.map(\.date) + drafts.map(\.date)).contains { $0.hasPrefix(next) }
        if !planned, let day = Int(today.suffix(2)), day >= planningDay {
            return .plan(month: JovenesCalendar.monthName(next))
        }
        return drafts.isEmpty && allClear ? .done : nil
    }

    static func isFresh(_ readAt: Date?, now: Date) -> Bool {
        readAt.map { now.timeIntervalSince($0) < trusted } ?? false
    }

    var sentence: String {
        switch self {
        case .publish(1, let months): "Falta por publicar 1 servicio de \(joinNames(months))"
        case .publish(let count, let months): "Faltan por publicar \(count) servicios de \(joinNames(months))"
        case .review(1, _): "1 propuesta espera tu revisión"
        case .review(let count, _): "\(count) propuestas esperan tu revisión"
        case .plan(let month): "\(month) todavía no tiene servicios"
        case .done: "Todo al día"
        }
    }

    var publishes: Bool { if case .publish = self { true } else { false } }

    /// Its one button; none when there is nothing to do.
    var action: String? {
        switch self {
        case .publish: "Ver y publicar"
        case .review: "Revisar"
        case .plan(let month): "Planear \(month.lowercased())"
        case .done: nil
        }
    }
}
