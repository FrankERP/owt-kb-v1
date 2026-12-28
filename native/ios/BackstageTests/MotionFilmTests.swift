import SwiftUI
import UIKit
import XCTest
@testable import Backstage

/// Plays the transitions on the Simulator's own screen, over invented data, while the workflow records it. Only on the
/// throwaway branch: never merged.
@MainActor
final class MotionFilmTests: XCTestCase {
    func testPlaysTheTransitions() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let state = FilmState()
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .dark
        window.windowLevel = .normal + 1
        window.rootViewController = UIHostingController(rootView: FilmView(state: state))
        window.makeKeyAndVisible()
        // The keyboard's first time stops the main thread: it is over before anything plays.
        let warm = UITextField(frame: CGRect(x: 0, y: -80, width: 10, height: 10))
        window.addSubview(warm)
        warm.becomeFirstResponder()
        try await Task.sleep(for: .seconds(4))
        warm.resignFirstResponder()
        warm.removeFromSuperview()
        try await Task.sleep(for: .seconds(1.5))
        // Inicio arrives, its light goes round, the bell counts, the page scrolls under the bar and back.
        state.page = .home
        try await Task.sleep(for: .seconds(2.6))
        state.unread = 3
        try await Task.sleep(for: .seconds(1.2))
        await scroll(window, by: 300, frames: 80)
        try await Task.sleep(for: .seconds(0.4))
        await scroll(window, by: -300, frames: 50)
        try await Task.sleep(for: .seconds(0.6))
        // The Biblioteca: the line is drawn, the rows make room.
        state.page = .library
        try await Task.sleep(for: .seconds(1))
        state.focus += 1
        try await Task.sleep(for: .seconds(1.4))
        for text in ["a", "al", "a", "ar", ""] {
            state.query = text
            try await Task.sleep(for: .seconds(1.1))
        }
        window.endEditing(true)
        // The fields.
        state.page = .fields
        try await Task.sleep(for: .seconds(1))
        let fields = Self.all(UITextField.self, in: window)
        fields.first?.becomeFirstResponder()
        try await Task.sleep(for: .seconds(1))
        state.alias = "Anel"
        try await Task.sleep(for: .seconds(0.6))
        if fields.count > 1 { fields[1].becomeFirstResponder() }
        try await Task.sleep(for: .seconds(1.4))
        window.isHidden = true
    }

    private func scroll(_ window: UIWindow, by distance: CGFloat, frames: Int) async {
        guard let view = Self.all(UIScrollView.self, in: window).max(by: { $0.contentSize.height < $1.contentSize.height }) else { return }
        let start = view.contentOffset.y
        for i in 1...frames {
            let k = Double(i) / Double(frames)
            let eased = k < 0.5 ? 2 * k * k : 1 - pow(-2 * k + 2, 2) / 2
            view.contentOffset.y = start + distance * eased
            try? await Task.sleep(for: .milliseconds(16))
        }
    }

    private static func all<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(type, in: $0) }
    }
}

@MainActor
@Observable
final class FilmState {
    enum Page { case blank, home, library, fields }
    var page = Page.blank
    var unread = 0
    var query = ""
    var focus = 0
    var alias = ""
    var mail = ""
}

private struct FilmView: View {
    @Bindable var state: FilmState

    var body: some View {
        ZStack {
            BS.base.ignoresSafeArea()
            switch state.page {
            case .blank: Color.clear
            case .home:
                page {
                    HomeScreen(
                        me: StoreFixture.me, banner: nil,
                        services: .loaded(today: StoreFixture.today, services: StoreFixture.services),
                        onlyMine: .constant(false), open: { _ in }, retry: {}
                    )
                }
            case .library:
                page {
                    LibraryScreen(
                        catalogue: .loaded(StoreFixture.catalogue), query: $state.query, open: { _ in }, retry: {},
                        editFilters: {}, searchFocus: state.focus
                    )
                }
            case .fields:
                VStack(alignment: .leading, spacing: 22) {
                    Text("Tu perfil").font(.bsDisplay(40, relativeTo: .largeTitle)).foregroundStyle(BS.ink)
                    FloatingField("Alias", hint: "Cómo te ve el equipo.", example: "Tu alias", text: state.alias) { prompt in
                        TextField("Tu alias", text: $state.alias, prompt: prompt)
                    }
                    FloatingField("Correo", example: "tu@correo.com", text: state.mail) { prompt in
                        TextField("tu@correo.com", text: $state.mail, prompt: prompt)
                    }
                    Spacer()
                }
                .padding(20)
                .padding(.top, 20)
            }
        }
        .environment(\.noticesBell, NoticesBell(unread: state.unread) {})
        .environment(\.entrancesPlay, true)
    }

    /// As `HomeView` and `LibraryView` build theirs: the bar is an inset over the scroll.
    private func page<V: View>(@ViewBuilder _ content: () -> V) -> some View {
        NavigationStack {
            ScrollView { content() }
                .background(BS.base.ignoresSafeArea())
                .safeAreaInset(edge: .top, spacing: 0) { TopBar(me: StoreFixture.me) {} }
                .toolbar(.hidden, for: .navigationBar)
        }
    }
}
