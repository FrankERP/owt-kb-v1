import SwiftUI
import UIKit
import XCTest
@testable import Backstage

/// The tap itself, not only the picture (Frank, 2026-12-24): a play on a song's page opens its set, and a song in the
/// set opens once the set is gone. Driven through the elements VoiceOver presses, in a real window.
@MainActor
final class SongHistoryTapTests: XCTestCase {
    private var window: UIWindow?

    /// SwiftUI builds the elements VoiceOver presses only while something reads them. UI automation is what asks for
    /// them in a simulator; this turns the same switch on for the test (KIF does it the same way).
    override func setUp() async throws {
        try await super.setUp()
        XCTAssertTrue(automation(true), "no accessibility switch in this simulator")
    }

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        _ = automation(false)
        try await super.tearDown()
    }

    private func automation(_ on: Bool) -> Bool {
        let root = ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? ""
        guard let library = dlopen(root + "/usr/lib/libAccessibility.dylib", RTLD_NOW),
              let symbol = dlsym(library, "_AXSSetAutomationEnabled") else { return false }
        unsafeBitCast(symbol, to: (@convention(c) (Int32) -> Void).self)(on ? 1 : 0)
        return true
    }

    private func song(_ title: String, key: String) -> AppSong {
        AppSong(
            id: title, slug: title.lowercased(), title: title, author: nil, key: key, songKey: "C",
            bpm: nil, timeSig: nil, cover: nil, coverLarge: nil, medley: nil, leads: []
        )
    }

    private func settle(_ seconds: TimeInterval = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
        return done()
    }

    /// Every accessibility element under `root`, in order.
    private func elements(_ root: NSObject, depth: Int = 0) -> [NSObject] {
        guard depth < 60 else { return [] }
        var found: [NSObject] = root.isAccessibilityElement ? [root] : []
        // `NSNotFound` where an object has no children of its own; a SwiftUI host answers by count, not by its array.
        let count = root.accessibilityElementCount()
        let children = (root.accessibilityElements as? [NSObject])
            ?? (count == NSNotFound ? [] : (0..<count).compactMap { root.accessibilityElement(at: $0) as? NSObject })
        if !children.isEmpty {
            found += children.flatMap { elements($0, depth: depth + 1) }
        } else if let view = root as? UIView {
            found += view.subviews.flatMap { elements($0, depth: depth + 1) }
        }
        return found
    }

    private func element(_ label: String, in root: UIView) -> NSObject? {
        elements(root).first { $0.accessibilityLabel?.contains(label) == true }
    }

    func testAPlayOpensItsSetAndASongInItOpensAfterIt() throws {
        var opened: [SongSeed] = []
        let plays = [
            SongPlay(date: "2026-12-20", key: "G", leaders: ["Gaby"], songs: [song("Digno", key: "D"), song("Gracia", key: "G")]),
            SongPlay(date: "2025-02-02", key: nil, leaders: []),
        ]
        let host = UIHostingController(
            rootView: SongHistorySection(plays: plays, slug: "gracia").padding().environment(\.openSong) { opened.append($0) }
        )
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.rootViewController = host
        window.makeKeyAndVisible()
        self.window = window

        XCTAssertTrue(settle { self.element("20 de diciembre", in: host.view) != nil }, "labels: \(elements(host.view).map { $0.accessibilityLabel ?? "-" })")
        let play = try XCTUnwrap(element("20 de diciembre", in: host.view))
        XCTAssertTrue(play.accessibilityTraits.contains(.button))
        let bare = try XCTUnwrap(element("2 de febrero", in: host.view))
        XCTAssertFalse(bare.accessibilityTraits.contains(.button), "a play with no set is not something to tap")

        XCTAssertTrue(play.accessibilityActivate())
        XCTAssertTrue(settle { host.presentedViewController?.view.window != nil }, "the set did not open")
        let sheet = try XCTUnwrap(host.presentedViewController?.view)
        XCTAssertTrue(settle { self.element("Digno", in: sheet) != nil }, "labels: \(elements(sheet).map { $0.accessibilityLabel ?? "-" })")
        XCTAssertFalse(try XCTUnwrap(element("Gracia", in: sheet)).accessibilityTraits.contains(.button), "the song it came from opens nothing")

        XCTAssertTrue(try XCTUnwrap(element("Digno", in: sheet)).accessibilityActivate())
        XCTAssertTrue(settle { !opened.isEmpty }, "the song did not open")
        XCTAssertNil(host.presentedViewController, "the set closes first")
        XCTAssertEqual(opened.map(\.slug), ["digno"])
        XCTAssertEqual(opened.first?.playKey, "D")
    }
}
