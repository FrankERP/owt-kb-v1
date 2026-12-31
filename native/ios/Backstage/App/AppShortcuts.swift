import Observation
import SwiftUI
import UIKit

// The keyboard on an iPad and the Mac (2026-12-23): the menu's commands, and how each reaches the screen that
// answers it. A command says what was asked; the screen showing does it, so a page that is open behind another tab
// or ministry never moves.

/// What the menu asks for, and what the screens tell it.
@MainActor
@Observable
final class AppShortcuts {
    enum Request: Equatable {
        /// The tab at this place in the tab bar, from 0.
        case tab(Int)
        /// The Biblioteca with the cursor in its search.
        case search
        case reload
    }

    private(set) var request: Request?
    /// Bumped by every request: the tabs watch it.
    private(set) var requests = 0
    /// The tabs of the ministry showing, for the menu's names.
    var tabs: [MainTab] = []
    /// The Biblioteca was asked for its search and has not taken it yet (its tab may not exist until then).
    private(set) var searchPending = false
    /// Bumped with `searchPending`.
    private(set) var searches = 0
    /// Bumped by «Volver» for the page on top (`topPage`), and by «Enviar mensaje» for the composer being written in.
    private(set) var closes = 0
    private(set) var sends = 0
    /// Bumped by «Subir medio tono» and «Bajar medio tono» for the song on top, and which of the two it was (1 or -1).
    private(set) var keyMoves = 0
    private(set) var keyMove = 0
    /// The pages on screen that draw their own way back, the last one on top.
    @ObservationIgnored private var pages: [UUID] = []
    /// A sheet is up: only what sounds and what is being written answer, never the screen behind it.
    private let sheetIsUp: @MainActor () -> Bool

    init(sheetIsUp: @escaping @MainActor () -> Bool = AppShortcuts.somethingPresented) {
        self.sheetIsUp = sheetIsUp
    }

    func ask(_ wanted: Request) {
        guard !sheetIsUp() else { return }
        request = wanted
        requests += 1
    }

    func close() {
        guard !sheetIsUp(), !pages.isEmpty else { return }
        closes += 1
    }

    func send() { sends += 1 }

    /// Not under Atril, which covers the page: there the arrows turn it.
    func moveKey(by step: Int) {
        guard !sheetIsUp(), !pages.isEmpty else { return }
        keyMove = step
        keyMoves += 1
    }

    var topPage: UUID? { pages.last }

    func pageShown(_ id: UUID) {
        pages.removeAll { $0 == id }
        pages.append(id)
    }

    func pageGone(_ id: UUID) { pages.removeAll { $0 == id } }

    func openSearch() {
        searchPending = true
        searches += 1
    }

    /// The Biblioteca takes the search once.
    func consumeSearch() -> Bool {
        defer { searchPending = false }
        return searchPending
    }

    static func somethingPresented() -> Bool {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .contains { $0.isKeyWindow && $0.rootViewController?.presentedViewController != nil }
    }
}

/// ⌘K searches the Biblioteca too, as on the web. A menu's item takes one key, so the other is a button nobody sees.
struct SearchSecondKey: View {
    let shortcuts: AppShortcuts

    var body: some View {
        let _ = Fluidez.hit("SearchSecondKey")
        Button("Buscar en la Biblioteca") { shortcuts.ask(.search) }
            .buttonStyle(PressStyle())
            .keyboardShortcut("k", modifiers: .command)
            .opacity(0)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// The menu bar on the Mac, and what holding ⌘ lists on an iPad.
struct AppCommands: Commands {
    let shortcuts: AppShortcuts
    let player: MixPlayer

    var body: some Commands {
        // In «Edición», in place of the system's Find: no screen has text to find in, and ⌘F would do nothing.
        CommandGroup(replacing: .textEditing) {
            Button("Buscar en la Biblioteca") { shortcuts.ask(.search) }
                .keyboardShortcut("f", modifiers: .command)
        }
        CommandMenu("Ir") {
            ForEach(0..<4, id: \.self) { place in
                Button(tabName(place)) { shortcuts.ask(.tab(place)) }
                    .keyboardShortcut(KeyEquivalent(Character("\(place + 1)")), modifiers: .command)
            }
            Divider()
            Button("Volver") { shortcuts.close() }
                .keyboardShortcut("[", modifiers: .command)
            Button("Recargar") { shortcuts.ask(.reload) }
                .keyboardShortcut("r", modifiers: .command)
        }
        CommandMenu("Canción y mensajes") {
            // The song on screen, in its chart. With ⌥⌘ as the mix's: the arrows alone scroll the page.
            Button("Subir medio tono") { shortcuts.moveKey(by: 1) }
                .keyboardShortcut(.upArrow, modifiers: [.command, .option])
            Button("Bajar medio tono") { shortcuts.moveKey(by: -1) }
                .keyboardShortcut(.downArrow, modifiers: [.command, .option])
            Divider()
            // Not the space bar alone: with the cursor in a message or the search it has to write a space, and a
            // button focused from the keyboard already answers to it.
            Button("Reproducir o pausar la mezcla") {
                if let track = player.track { player.toggle(track) }
            }
            .keyboardShortcut("p", modifiers: [.command, .option])
            // While a setlist is being rehearsed.
            Button("Siguiente canción") { player.next() }
                .keyboardShortcut(.rightArrow, modifiers: [.command, .option])
                .disabled(player.run?.hasNext != true)
            Button("Canción anterior") { player.previous() }
                .keyboardShortcut(.leftArrow, modifiers: [.command, .option])
                .disabled(player.run == nil)
            Button("Enviar mensaje") { shortcuts.send() }
                .keyboardShortcut(.return, modifiers: .command)
        }
    }

    private func tabName(_ place: Int) -> String {
        shortcuts.tabs.indices.contains(place) ? shortcuts.tabs[place].title : "Pestaña \(place + 1)"
    }
}
