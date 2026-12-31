import XCTest

/// Muestra only, never merged: the same walk in every version, one label per move, over invented data.
final class FluidezUITests: XCTestCase {
    private var app: XCUIApplication!
    private let env = ProcessInfo.processInfo.environment

    override func setUp() { continueAfterFailure = true }

    private func pause(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }

    private func mark(_ label: String) {
        guard let path = env["MARCAS"] else { return }
        if !FileManager.default.fileExists(atPath: path) { FileManager.default.createFile(atPath: path, contents: nil) }
        if let h = FileHandle(forWritingAtPath: path) { h.seekToEndOfFile(); h.write(Data("\(Date().timeIntervalSince1970 * 1000)\t\(label)\n".utf8)); try? h.close() }
    }

    private func launch(_ label: String) {
        app = XCUIApplication()
        app.launchEnvironment = ["MUESTRA": "1", "FLUIDEZ": env["FLUIDEZ"] ?? "", "CAPAS": env["CAPAS"] ?? ""]
        app.launchArguments = ["-AppleLanguages", "(es-MX)", "-AppleLocale", "es_MX", "-main.ministry.m0", "worship"]
        mark(label)
        app.launch()
        _ = app.tabBars.buttons["Biblioteca"].waitForExistence(timeout: 20)
        pause(5)
    }

    private func at(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }

    private func fling(_ label: String, up: Bool, times: Int) {
        for _ in 0..<times {
            mark(label)
            at(0.5, up ? 0.72 : 0.32).press(forDuration: 0.03, thenDragTo: at(0.5, up ? 0.30 : 0.74), withVelocity: 2200, thenHoldForDuration: 0)
            pause(1.6)
        }
    }

    @discardableResult
    private func touch(_ label: String, _ e: XCUIElement, wait: Double = 1.8) -> Bool {
        guard e.waitForExistence(timeout: 4), e.isHittable else { print("== NO VI \(label)"); return false }
        let f = e.frame, s = app.frame
        mark(label)
        at(f.midX / s.width, f.midY / s.height).tap()
        pause(wait)
        return true
    }

    private func button(_ words: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", words)).firstMatch }
    private func tab(_ label: String, _ name: String, wait: Double = 2.2) { touch(label, app.tabBars.buttons[name], wait: wait) }

    func testInicio() {
        // The first with nothing kept, the second as every day.
        launch("abrir-1"); app.terminate(); pause(1); launch("abrir-2")
        shot("inicio")
        let weekend = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Sábado 2 de enero", "18:00")).firstMatch
        if weekend.exists, weekend.isHittable {
            for i in 0..<6 { touch("sab-dom", app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", i.isMultiple(of: 2) ? "Domingo 3 de enero" : "Sábado 2 de enero")).firstMatch, wait: 1.4) }
        }
        fling("scroll-inicio", up: true, times: 6); fling("scroll-inicio", up: false, times: 6)
        fling("scroll-inicio", up: true, times: 2)
        shot("inicio-abajo")
        for _ in 0..<4 {
            // The card near the middle of the screen.
            let cards = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@ AND label CONTAINS[c] %@", "enero", "canci"))
            let card = (0..<min(cards.count, 12)).map { cards.element(boundBy: $0) }.first { $0.exists && $0.isHittable && $0.frame.midY > 200 && $0.frame.midY < app.frame.height * 0.75 }
            guard let card, touch("abrir-servicio", card, wait: 2) else { break }
            shot("servicio")
            touch("cerrar-servicio", app.buttons["Atrás"].firstMatch, wait: 2)
        }
    }

    func testPestanas() {
        launch("abrir-2")
        for round in 1...3 {
            let n = round == 1 ? "1a" : "despues"
            tab("pestana-calendario-\(n)", "Calendario"); tab("pestana-biblioteca-\(n)", "Biblioteca")
            tab("pestana-admin-\(n)", "Admin"); tab("pestana-inicio-\(n)", "Inicio")
        }
        tab("x", "Calendario"); shot("calendario")
        fling("scroll-calendario", up: true, times: 4); fling("scroll-calendario", up: false, times: 4)
        admin()
    }

    func testBiblioteca() {
        launch("abrir-2")
        tab("x", "Biblioteca"); shot("biblioteca")
        fling("scroll-biblioteca", up: true, times: 7); fling("scroll-biblioteca", up: false, times: 7)
        for _ in 0..<2 { at(0.5, 0.3).press(forDuration: 0.03, thenDragTo: at(0.5, 0.9), withVelocity: 3000, thenHoldForDuration: 0); pause(1) }
        let field = app.textFields.firstMatch
        if touch("buscar-abrir", field, wait: 1.6) {
            for c in "canto" { mark("buscar-letra"); app.typeText(String(c)); pause(0.9) }
            let clear = app.buttons["Borrar la búsqueda"].firstMatch
            touch("buscar-borrar", clear, wait: 1.4)
            at(0.5, 0.35).press(forDuration: 0.03, thenDragTo: at(0.5, 0.55), withVelocity: 800, thenHoldForDuration: 0); pause(1)
        }
    }

    private func admin() {
        tab("x", "Admin"); shot("admin")
        fling("scroll-admin", up: true, times: 3); fling("scroll-admin", up: false, times: 4)
        let roles = button("Roles del mes")
        for _ in 0..<5 where !(roles.exists && roles.isHittable) { app.swipeUp(velocity: .slow) }
        if touch("abrir-roles", roles, wait: 2.4) {
            touch("mes-siguiente", app.buttons["Mes siguiente"].firstMatch, wait: 2); shot("roles")
            fling("scroll-roles", up: true, times: 4); fling("scroll-roles", up: false, times: 4)
        }
    }

    private func shot(_ name: String) {
        guard let dir = env["FOTOS"], !dir.isEmpty else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }
}
