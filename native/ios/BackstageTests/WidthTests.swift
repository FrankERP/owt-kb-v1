import Observation
import SwiftUI
import UIKit
import XCTest
@testable import Backstage

/// An iPad's window can change its width with something being written on it: nothing of that may be lost.
@MainActor
final class WidthTests: XCTestCase {
    @Observable
    final class Place {
        var size: UserInterfaceSizeClass = .regular
        @ObservationIgnored var unsaved = false
        @ObservationIgnored var made = 0
        @ObservationIgnored var moves: [Bool] = []
    }

    /// A screen in its column. It appears once for each time it is made.
    private struct Page: View {
        let place: Place

        var body: some View {
            Color.clear
                .onAppear { place.made += 1 }
                .columnWide()
                .readableColumn()
                .environment(\.horizontalSizeClass, place.size)
        }
    }

    private struct TwoWays: View {
        let place: Place
        @State private var wide: Bool?

        var body: some View {
            Color.clear
                .followsWidth($wide, unsaved: { place.unsaved }, move: { place.moves.append($0) })
                .environment(\.horizontalSizeClass, place.size)
        }
    }

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func show(_ view: some View) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 820, height: 1_180))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        self.window = window
    }

    private func settle(_ seconds: TimeInterval = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
        return done()
    }

    func testChangingTheWidthNeverMakesAScreenAgain() {
        let place = Place()
        show(Page(place: place))
        XCTAssertTrue(settle { place.made == 1 })
        place.size = .compact
        XCTAssertFalse(settle(0.5) { place.made > 1 }, "made again: what was being written on it is gone")
        place.size = .regular
        XCTAssertFalse(settle(0.5) { place.made > 1 })
    }

    func testTwoSidesWaitForUnsavedWorkBeforeTheyChange() {
        let place = Place()
        show(TwoWays(place: place))
        XCTAssertFalse(settle(0.3) { !place.moves.isEmpty }, "the first width moves nothing")
        place.size = .compact
        XCTAssertTrue(settle { place.moves == [false] })

        place.unsaved = true
        place.size = .regular
        XCTAssertFalse(settle(1.2) { place.moves.count > 1 }, "it waits")
        place.unsaved = false
        XCTAssertTrue(settle { place.moves == [false, true] }, "and changes once that closes")

        // There and back while it waited: nothing to change.
        place.unsaved = true
        place.size = .compact
        XCTAssertFalse(settle(0.5) { place.moves.count > 2 })
        place.size = .regular
        XCTAssertFalse(settle(0.3) { place.moves.count > 2 })
        place.unsaved = false
        XCTAssertFalse(settle(1.2) { place.moves.count > 2 })
    }
}
