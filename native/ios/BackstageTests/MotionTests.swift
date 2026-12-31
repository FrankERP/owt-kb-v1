import SwiftUI
import XCTest
@testable import Backstage

/// The shared grammar of the three apps (native/ios/README.md, «How the app answers»): one place writes durations, one
/// writes haptics, one press. Read from the source tree, as the contract fixtures are, so a new screen cannot start its own.
final class MotionTests: XCTestCase {
    private struct Line {
        let file: String
        let number: Int
        let text: String
    }

    private func sourceLines() throws -> [Line] {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // BackstageTests
            .deletingLastPathComponent() // ios
            .appendingPathComponent("Backstage")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 50, "the sources were not found")
        return try files.flatMap { file in
            try String(contentsOf: file, encoding: .utf8)
                .components(separatedBy: "\n")
                .enumerated()
                .map { Line(file: file.lastPathComponent, number: $0.offset + 1, text: $0.element) }
                .filter { !$0.text.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
        }
    }

    private func assertNone(_ pattern: String, except allowed: Set<String>, _ why: String) throws {
        let found = try sourceLines().filter {
            !allowed.contains($0.file) && $0.text.range(of: pattern, options: .regularExpression) != nil
        }
        XCTAssertEqual(found.map { "\($0.file):\($0.number)" }, [], why)
    }

    func testTheTimesAreTheWebs() {
        // `app/brand.css` --motion-fast, --motion-base, --motion-slow, --motion-reveal, --motion-shimmer.
        XCTAssertEqual([Motion.fast, Motion.base, Motion.slow, Motion.reveal, Motion.shimmer], [0.12, 0.20, 0.32, 0.48, 1.6])
        XCTAssertEqual([AppToast.seconds, AppToast.secondsWithAction], [4, 6])
    }

    /// What the ten transitions added (2026-12-28): the web's `brand-lit-pass`, `--motion-rise` and `SPRINGS.pop`.
    func testTheEntrancesAreTheWebs() {
        XCTAssertEqual([Motion.lit, Motion.litEdge, Motion.stagger], [0.9, 0.09, 0.04])
        XCTAssertEqual(Motion.rise, 8)
        XCTAssertEqual(Motion.spring, .spring(response: 0.28, dampingFraction: 0.66))
    }

    /// Nobody waits for a card: the seventh and all after it come together, and even they are there in half a second.
    func testTheCardsTakeTurnsAndStopWaiting() {
        XCTAssertEqual(Motion.turn(0), 0)
        XCTAssertEqual(Motion.turn(-1), 0)
        XCTAssertEqual(Motion.turn(3), 0.12, accuracy: 0.0001)
        XCTAssertEqual(Motion.turn(6), Motion.turn(40))
        XCTAssertLessThan(Motion.turn(40) + Motion.base, 0.5)
    }

    /// Under Reduce Motion there is no animation at all, so what would move is already in its place.
    func testReduceMotionLeavesNothingToMove() {
        XCTAssertNil(Motion.unless(true, Motion.spring))
        XCTAssertEqual(Motion.unless(false, Motion.spring), Motion.spring)
    }

    func testAnEntranceIsMadeOnce() {
        var seen = SeenOnce()
        XCTAssertTrue(seen.first("r1"))
        XCTAssertFalse(seen.first("r1"))
        XCTAssertTrue(seen.first("r2"))
    }

    /// The cards of a page that opens take turns; one built later, as someone scrolls to it, does not wait.
    func testOnlyAPageThatOpensMakesItsCardsWait() {
        var pages = PageOpening()
        let start = Date(timeIntervalSince1970: 0)
        XCTAssertTrue(pages.isOpening("inicio", now: start))
        XCTAssertTrue(pages.isOpening("inicio", now: start.addingTimeInterval(0.1)))
        XCTAssertFalse(pages.isOpening("inicio", now: start.addingTimeInterval(3)))
        XCTAssertTrue(pages.isOpening("jovenes", now: start.addingTimeInterval(3)))
    }

    /// The arrow of something that opens turns; it is never swapped for another one.
    func testEveryArrowTurns() throws {
        try assertNone(#""chevron\.up" : "chevron\.down""#, except: [], "use rotationEffect")
    }

    /// A screen drawn outside the app (every snapshot) is drawn arrived: only `MainTabs` lets the entrances play.
    func testEntrancesPlayOnlyInTheApp() throws {
        XCTAssertFalse(EnvironmentValues().entrancesPlay)
        let turnedOn = try sourceLines().filter { $0.text.contains(#"environment(\.entrancesPlay, true)"#) }
        XCTAssertEqual(turnedOn.map(\.file), ["RootView.swift"])
    }

    /// The light means «this is the next one»: the same two cards as the web (`litCard.test.ts`), one on each screen.
    func testOnlyTheNextServiceAndTheNextMeetingAreLit() throws {
        let lit = try sourceLines().filter { $0.text.contains(".litOnce(") }
        XCTAssertEqual(lit.map(\.file).sorted(), ["JovenesViews.swift", "RootView.swift"])
    }

    /// Cards arrive; the rows of a long list never do.
    func testOnlyCardsArrive() throws {
        try assertNone(#"\.arrives\("#, except: ["RootView.swift", "JovenesViews.swift"], "a list's rows are simply there")
    }

    func testNoScreenWritesItsOwnMotion() throws {
        try assertNone(
            #"\.(easeOut|easeIn|easeInOut|snappy|spring|smooth|bouncy|interactiveSpring|timingCurve)\b|\banimation\(\.default|duration: [0-9.]"#,
            except: ["Motion.swift"],
            "use Motion"
        )
    }

    func testNoScreenWritesItsOwnHaptic() throws {
        try assertNone(
            #"sensoryFeedback|UI(Impact|Selection|Notification)FeedbackGenerator"#,
            except: ["Haptics.swift"],
            "use .haptic"
        )
    }

    func testEveryPressIsTheOne() throws {
        try assertNone(#"buttonStyle\(\.(plain|borderless|bordered|borderedProminent)\)"#, except: [], "use PressStyle, WordButtonStyle or BrandButtonStyle")
        try assertNone(#"configuration\.isPressed \?"#, except: ["Press.swift"], "use .pressFeel")
    }

    /// A quick tap lifts long before the sink is seen: the rest of its 120 ms is still owed.
    func testAQuickTapIsSeenGoingIn() {
        let left = Motion.pressLeft(after: .milliseconds(30))
        XCTAssertGreaterThan(left, .milliseconds(89))
        XCTAssertLessThan(left, .milliseconds(91))
        XCTAssertEqual(Motion.pressLeft(after: .milliseconds(400)), .zero)
    }

    func testAWideButtonSinksLikeACard() {
        XCTAssertEqual(PressFeel.Depth.button.sink(width: 90), 0.03)
        XCTAssertEqual(PressFeel.Depth.button.sink(width: 340), 0.015)
        XCTAssertEqual(PressFeel.Depth.byWidth.sink(width: 340), 0.015)
        XCTAssertEqual(PressFeel.Depth.card.sink(width: 90), 0.015)
        XCTAssertFalse(PressFeel.Depth.button.isCard(width: 340), "under a pointer it keeps its capsule")
    }

    /// The style already draws what is disabled at half: an opacity of the call's own would dim it twice.
    func testNoCallDimsWhatIsDisabled() throws {
        let lines = try sourceLines()
        let found = lines.indices.filter { i in
            func trimmed(_ at: Int) -> String { lines[at].text.trimmingCharacters(in: .whitespaces) }
            guard i >= 3, i + 1 < lines.count, trimmed(i).hasPrefix(".disabled("), trimmed(i + 1).hasPrefix(".opacity(") else { return false }
            return (i - 3..<i).contains { lines[$0].text.contains("buttonStyle(") }
        }
        XCTAssertEqual(found.map { "\(lines[$0].file):\(lines[$0].number)" }, [], "the button style dims it; use .staysBright where it must not")
    }

    /// The mix also stops at its end, for a call or from the lock screen: only a finger is answered.
    func testPlayAnswersTheTapAndNotTheMix() throws {
        try assertNone(#"haptic\(.*trigger: .*(playing|status)"#, except: [], "count the taps")
    }

    func testEveryToastIsDrawnInTheOnePlace() throws {
        try assertNone(#"\bToastView\("#, except: ["ToastViews.swift"], "use ToastSlot, or model.toast")
    }

    /// A toast sits over the page's bar and the mix's card, and comes down as each one goes.
    func testAToastSitsOverTheBarsOfItsPage() {
        let room = ToastRoom()
        let save = UUID(), mix = UUID()
        XCTAssertEqual(room.lift, 0)
        room.set(70, for: save)
        room.set(68, for: mix)
        XCTAssertEqual(room.lift, 138)
        room.set(96, for: save)
        XCTAssertEqual(room.lift, 164, "the same bar, taller")
        room.set(nil, for: save)
        XCTAssertEqual(room.lift, 68)
    }

    /// Words on the cyan at 4.5:1 or more, and the edge of what is filled at 3:1 or more against the page, in both themes.
    func testTheBrandsFillCanBeReadAndSeen() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            XCTAssertGreaterThanOrEqual(contrast(BS.onBrand, BS.brand, style), 4.5)
            XCTAssertGreaterThanOrEqual(contrast(BS.brandEdge, BS.base, style), 3)
            XCTAssertGreaterThanOrEqual(contrast(BS.brandEdge, BS.card, style), 3)
        }
    }

    /// ADR-0111: a day is a solid block with dark words on it, the same in both themes, at 4.5:1 or more on every part
    /// of it (its far end too), and so are a Jóvenes meeting's, an Oasis Kids Sunday's and the key's.
    func testTheWordsOnABlockCanBeRead() {
        let blocks = [
            BS.dayFillSaturday, BS.dayFillSunday, BS.dayFillSpecial, BS.dayFarSaturday, BS.dayFarSunday, BS.dayFarSpecial,
            BS.dayFillJovenes, BS.dayFillKids,
        ]
        for style in [UIUserInterfaceStyle.light, .dark] {
            for block in blocks { XCTAssertGreaterThanOrEqual(contrast(BS.onDay, block, style), 4.5) }
            XCTAssertGreaterThanOrEqual(contrast(BS.onKey, BS.keyFill, style), 4.5)
            // The words that name a ministry, on the page and on a card.
            for words in [BS.ministryKids, BS.ministryJovenes] {
                XCTAssertGreaterThanOrEqual(contrast(words, BS.base, style), 4.5)
                XCTAssertGreaterThanOrEqual(contrast(words, BS.card, style), 4.5)
            }
        }
    }

    /// ADR-0111: no card carries a rail on its edge, for a day, a warning or a state. A warning is `noticeWash`, a state
    /// the card's whole edge.
    func testNothingCarriesARail() throws {
        try assertNone(#"Rectangle\(\)\.fill\(.*\)\.frame\(width: [2-4]\)"#, except: [], "a rail on an edge: use noticeWash or the card's own edge")
    }

    /// ADR-0114: a shadow over a whole view makes the system draw the view apart on every frame a list moves. A card's is
    /// its shape's (`cardGround`); the ones left are single things that float: a bar, a toast, a cover.
    func testACardsShadowIsItsShapes() throws {
        try assertNone(
            #"^\s*\.shadow\("#,
            except: ["ToastViews.swift", "SongPracticeViews.swift", "MixViews.swift", "LibraryViews.swift", "Theme.swift", "SongTurnViews.swift"],
            "use cardGround, or a shadow in the shape's own fill"
        )
    }

    private func contrast(_ a: Color, _ b: Color, _ style: UIUserInterfaceStyle) -> Double {
        let x = luminance(a, style), y = luminance(b, style)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    private func luminance(_ color: Color, _ style: UIUserInterfaceStyle) -> Double {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, alpha: CGFloat = 0
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &alpha)
        let linear = [r, g, b].map { c -> Double in
            let v = Double(c)
            return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }
}
