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

    /// Words on the cyan at 4.5:1 or more, and the edge of what is filled at 3:1 or more against the page, in both themes.
    func testTheBrandsFillCanBeReadAndSeen() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            XCTAssertGreaterThanOrEqual(contrast(BS.onBrand, BS.brand, style), 4.5)
            XCTAssertGreaterThanOrEqual(contrast(BS.brandEdge, BS.base, style), 3)
            XCTAssertGreaterThanOrEqual(contrast(BS.brandEdge, BS.card, style), 3)
        }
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
