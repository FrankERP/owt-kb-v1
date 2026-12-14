import XCTest
@testable import Backstage

/// MA1 D4 and D8 on the iPhone: the throttle (once per CDMX day, once per service every 30 minutes, nothing after a
/// 403), the outcomes, the body, who it is about, and the words.
final class MemberActivityTests: XCTestCase {
    private func instant(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    func testTheDayIsMexicoCitys() {
        // 23:30 and 00:30 in Mexico City (UTC−6).
        XCTAssertEqual(MemberActivityThrottle.day(instant("2026-12-14T05:30:00Z")), "2026-12-13")
        XCTAssertEqual(MemberActivityThrottle.day(instant("2026-12-14T06:30:00Z")), "2026-12-14")
    }

    func testTheDayPingGoesOncePerDayAndAgainAfterAFailure() {
        var throttle = MemberActivityThrottle()
        XCTAssertTrue(throttle.takeDay("2026-12-13"))
        XCTAssertFalse(throttle.takeDay("2026-12-13"))
        throttle.giveBackDay("2026-12-13")
        XCTAssertTrue(throttle.takeDay("2026-12-13"))
        XCTAssertTrue(throttle.takeDay("2026-12-14"))
        // Giving back an older day leaves today's mark.
        throttle.giveBackDay("2026-12-13")
        XCTAssertFalse(throttle.takeDay("2026-12-14"))
    }

    func testOpenedGoesOncePerServiceEveryThirtyMinutes() {
        var throttle = MemberActivityThrottle()
        let start = instant("2026-12-13T18:00:00Z")
        XCTAssertTrue(throttle.takeOpened("role-a", now: start))
        XCTAssertFalse(throttle.takeOpened("role-a", now: start.addingTimeInterval(29 * 60)))
        XCTAssertTrue(throttle.takeOpened("role-b", now: start.addingTimeInterval(60)))
        XCTAssertTrue(throttle.takeOpened("role-a", now: start.addingTimeInterval(30 * 60)))
        XCTAssertFalse(throttle.takeOpened("", now: start))
    }

    func testAForbiddenStopsEverythingThisLaunch() {
        var throttle = MemberActivityThrottle()
        throttle.stop()
        XCTAssertFalse(throttle.takeDay("2026-12-13"))
        XCTAssertFalse(throttle.takeOpened("role-a", now: Date()))
    }

    func testOutcomes() {
        XCTAssertEqual(MemberActivityOutcome.from(status: 204), .recorded)
        XCTAssertEqual(MemberActivityOutcome.from(status: 403), .notInWorship)
        XCTAssertEqual(MemberActivityOutcome.from(status: 400), .failed)
        XCTAssertEqual(MemberActivityOutcome.from(status: 503), .failed)
    }

    func testBodies() throws {
        XCTAssertEqual(String(decoding: try JSONEncoder().encode(MemberActivityBody(opened: nil)), as: UTF8.self), "{}")
        XCTAssertEqual(
            String(decoding: try JSONEncoder().encode(MemberActivityBody(opened: "abc")), as: UTF8.self), #"{"opened":"abc"}"#
        )
        XCTAssertEqual(try JSONDecoder().decode(ActivityNoticeAnswer.self, from: Data(#"{"show":true}"#.utf8)).show, true)
        XCTAssertEqual(try JSONDecoder().decode(ActivityNoticeDismissAnswer.self, from: Data(#"{"ok":true}"#.utf8)).ok, true)
    }

    func testOnlyWorshipMembersShare() {
        func me(_ role: String, _ ministries: [String]) -> Me {
            Me(id: "m", name: nil, alias: nil, photoUrl: nil, role: role, ministries: ministries)
        }
        XCTAssertTrue(me("member", ["worship"]).sharesActivity)
        XCTAssertTrue(me("member", ["kids", "worship"]).sharesActivity)
        XCTAssertFalse(me("member", ["jovenes"]).sharesActivity)
        XCTAssertFalse(me("admin", ["kids"]).sharesActivity)
        XCTAssertTrue(me("super-admin", []).sharesActivity)
    }

    func testWordsHaveNoLongDashes() {
        let all = [
            MemberActivityCopy.noticeTitle, MemberActivityCopy.noticeBody, MemberActivityCopy.noticeAction,
            MemberActivityCopy.noticeFailed, MemberActivityCopy.profileLine,
        ]
        XCTAssertFalse(all.contains { $0.contains("\u{2014}") })
        XCTAssertEqual(MemberActivityCopy.noticeTitle, "Tu actividad en Backstage")
        // MA2 D4: the second version's words, and the calls that say so.
        XCTAssertTrue(MemberActivityCopy.noticeBody.contains("qué avisos lees y cuándo"))
        XCTAssertTrue(MemberActivityCopy.profileLine.contains("qué avisos lees y cuándo"))
        XCTAssertEqual(APIClient.activityNoticeReadPath, "/api/app/v1/me/activity-notice?version=2")
        XCTAssertEqual(String(decoding: APIClient.activityNoticeDismissBody, as: UTF8.self), #"{"version":2}"#)
    }
}
