import XCTest
@testable import Backstage

/// N-N2: who is asked for push, where the invite shows, and which switches a person sees.
final class PushAskTests: XCTestCase {
    private func me(_ ministries: [String], role: String = "member") -> Me {
        Me(id: "m", name: nil, alias: nil, photoUrl: nil, role: role, ministries: ministries)
    }

    func testEveryMinistryIsAskedForPush() {
        XCTAssertTrue(me(["worship"]).asksForNotifications)
        XCTAssertTrue(me(["jovenes"]).asksForNotifications, "Jóvenes-only people were never asked before N-N2")
        XCTAssertTrue(me(["kids"]).asksForNotifications)
        XCTAssertTrue(me([], role: "super-admin").asksForNotifications)
        XCTAssertFalse(me([]).asksForNotifications)
    }

    func testTheInviteShowsOnOnePageOnly() {
        XCTAssertFalse(me(["worship", "jovenes"]).invitesPush(on: .jovenes), "Alabanza's Inicio already has it")
        XCTAssertTrue(me(["jovenes", "kids"]).invitesPush(on: .jovenes))
        XCTAssertFalse(me(["jovenes", "kids"]).invitesPush(on: .kids))
        XCTAssertTrue(me(["kids"]).invitesPush(on: .kids))
    }

    func testSwitchSections() {
        let worship = PushPrefRow.sections(role: "member", ministries: ["worship"])
        XCTAssertEqual(worship.count, 1)
        XCTAssertNil(worship[0].title)
        let jovenes = PushPrefRow.sections(role: "member", ministries: ["jovenes"])
        XCTAssertEqual(jovenes.flatMap { $0.rows }.map(\.field), ["jovenesAssigned", "jovenesDates", "jovenesClasses", "jovenesReminders"])
        let both = PushPrefRow.sections(role: "super-admin", ministries: ["worship", "jovenes"])
        XCTAssertEqual(both.map { $0.title }, ["Alabanza", "Jóvenes"])
        XCTAssertTrue(both[1].rows.contains(PushPrefRow.jovenesMusic), "the music request reaches super-admins")
        let kids = PushPrefRow.sections(role: "member", ministries: ["kids"])
        XCTAssertEqual(kids.flatMap { $0.rows }.map(\.field), ["kidsAssigned"])
        XCTAssertNil(kids[0].title)
        XCTAssertEqual(PushPrefRow.sections(role: "member", ministries: ["worship", "kids"]).map { $0.title }, [nil, "Oasis Kids"])
    }

    func testATapCarriesItsMinistry() {
        XCTAssertEqual(AppMinistry(rawValue: "jovenes"), .jovenes)
        XCTAssertNil(AppMinistry(rawValue: "otro"))
    }
}
