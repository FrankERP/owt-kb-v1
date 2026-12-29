import XCTest
@testable import Backstage

/// Inicio's big card on a weekend with two services (Frank, 2026-12-29): one service at a time, which two take turns,
/// which one opens, what is left for «Después», and when the other day counts as seen.
final class HomeHeadTests: XCTestCase {
    private func service(_ id: String, _ kind: AppService.Kind, _ date: String, _ time: String? = "11:00", mine: Bool = false) -> AppService {
        AppService(
            id: id, kind: kind, date: date, time: time, title: kind == .saturday ? "Sábado" : kind == .sunday ? "Domingo" : "Vigilia",
            worshipNight: false, seated: mine, mySeats: mine ? ["EG"] : [], sections: [], songs: [], teamNotes: nil, pastorMessage: nil
        )
    }

    private let today = "2026-12-29"

    private func weekend(saturdayMine: Bool = false, sundayMine: Bool = false) -> [AppService] {
        [
            service("sat", .saturday, "2027-01-02", "18:00", mine: saturdayMine),
            service("sun", .sunday, "2027-01-03", mine: sundayMine),
            service("sat-9", .saturday, "2027-01-09", "18:00"),
            service("sun-10", .sunday, "2027-01-10", mine: true),
        ]
    }

    func testASaturdayAndItsSundayTakeTurns() {
        let list = weekend()
        let head = HomeHead.make(list)
        XCTAssertEqual(head.days.map(\.id), ["sat", "sun"], "Saturday first, wherever the card opens")
        XCTAssertEqual(head.after(list).map(\.id), ["sat-9", "sun-10"], "the other day is not said again in «Después»")
    }

    func testItOpensOnThePersonsDayAndOnTheNearestWhenBothOrNeither() {
        XCTAssertEqual(HomeHead.make(weekend(sundayMine: true)).opens?.id, "sun", "the card is the greeting's service")
        XCTAssertEqual(HomeHead.make(weekend(saturdayMine: true)).opens?.id, "sat")
        XCTAssertEqual(HomeHead.make(weekend(saturdayMine: true, sundayMine: true)).opens?.id, "sat")
        XCTAssertEqual(HomeHead.make(weekend()).opens?.id, "sat")
    }

    func testTheGreetingSpeaksOfTheCardItOpensOn() {
        for (saturday, sunday) in [(true, false), (false, true), (true, true)] {
            let list = weekend(saturdayMine: saturday, sundayMine: sunday)
            let greeting = HomeGreeting.make(name: "Frank", today: today, services: list)
            XCTAssertEqual(greeting.serviceID, HomeHead.make(list).opens?.id, "\(saturday) \(sunday)")
        }
    }

    func testOneServiceLeavesInicioAsItWas() {
        // Only a Sunday this week, then a whole weekend.
        let list = [service("sun", .sunday, "2027-01-03")] + weekend().dropFirst(2)
        let head = HomeHead.make(list)
        XCTAssertEqual(head.days, [])
        XCTAssertEqual(head.opens?.id, "sun")
        XCTAssertEqual(head.after(list).map(\.id), ["sat-9", "sun-10"])
        XCTAssertTrue(head.holds("sun"))
        XCTAssertFalse(head.holds("sat-9"))
        // A Saturday whose Sunday is not the day after.
        let apart = [service("sat", .saturday, "2027-01-02"), service("sun-10", .sunday, "2027-01-10")]
        XCTAssertEqual(HomeHead.make(apart).days, [])
        // Sunday is today and Saturday is gone from the list.
        XCTAssertEqual(HomeHead.make(Array(weekend().dropFirst())).days, [])
    }

    func testNothingPublished() {
        let head = HomeHead.make([])
        XCTAssertNil(head.opens)
        XCTAssertNil(head.shown(nil, today: today))
        XCTAssertEqual(head.after([]), [])
        XCTAssertFalse(head.holds(nil))
    }

    func testASpecialBeforeTheWeekendIsTheNextOneAlone() {
        let list = [service("thu", .special, "2026-12-31", "20:00")] + weekend(sundayMine: true)
        let head = HomeHead.make(list)
        XCTAssertEqual(head.days, [])
        XCTAssertEqual(head.opens?.id, "thu")
        XCTAssertEqual(head.after(list).map(\.id), ["sat", "sun", "sat-9", "sun-10"])
    }

    func testTheCardNeverHoldsMoreThanTwo() {
        // A special on the Saturday night and a second Sunday service.
        var list = weekend()
        list.insert(service("night", .special, "2027-01-02", "21:00"), at: 1)
        list.insert(service("sun-b", .sunday, "2027-01-03", "13:00"), at: 3)
        let head = HomeHead.make(list)
        XCTAssertEqual(head.days.map(\.id), ["sat", "sun"])
        XCTAssertEqual(head.after(list).map(\.id), ["night", "sun-b", "sat-9", "sun-10"])
        // The special comes first on the Saturday: it is the next one, alone.
        let early = [service("morning", .special, "2027-01-02", "09:00")] + weekend()
        XCTAssertEqual(HomeHead.make(early).days, [])
    }

    func testTheChoiceStaysForTheDayAndOnlyAmongTheTwo() {
        let head = HomeHead.make(weekend(sundayMine: true))
        XCTAssertEqual(head.shown(nil, today: today)?.id, "sun")
        XCTAssertEqual(head.shown(HomePick(today: today, id: "sat"), today: today)?.id, "sat")
        XCTAssertEqual(head.shown(HomePick(today: today, id: "sat"), today: "2026-12-30")?.id, "sun", "not kept from one day to the next")
        XCTAssertEqual(head.shown(HomePick(today: today, id: "sat-9"), today: today)?.id, "sun", "a service that is not one of the two")
        // The weekend passed with the app open: the old choice says nothing of the next one, which
        // opens on its Sunday, the person's day.
        let later = HomeHead.make(Array(weekend().dropFirst(2)))
        XCTAssertEqual(later.shown(HomePick(today: today, id: "sat"), today: today)?.id, "sun-10")
    }

    func testOnlyTheDayItOpensOnIsSeenAtOnce() {
        let head = HomeHead.make(weekend(sundayMine: true))
        XCTAssertEqual(head.seenAfter("sun"), 0)
        XCTAssertEqual(head.seenAfter("sat"), HomeHead.stay, "changing day to look is not having seen it")
        XCTAssertEqual(HomeHead.stay, 4)
        let alone = HomeHead.make([service("sun", .sunday, "2027-01-03")])
        XCTAssertEqual(alone.seenAfter("sun"), 0, "as it always was")
    }

    func testVoiceOverSaysTheWholeDayFirstAndWhetherItIsYours() {
        let list = weekend(sundayMine: true)
        XCTAssertEqual(HomeHead.spoken(list[0]), "Sábado 2 de enero, 18:00")
        XCTAssertEqual(HomeHead.spoken(list[1]), "Domingo 3 de enero, 11:00, te toca")
        XCTAssertEqual(HomeHead.spoken(service("x", .sunday, "2027-01-03", nil)), "Domingo 3 de enero")
    }
}
