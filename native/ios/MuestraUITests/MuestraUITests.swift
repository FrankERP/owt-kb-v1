import XCTest

/// Muestra only, never merged: walks the real app over invented data and keeps a picture of the whole screen (status
/// bar, tab bar, menus) at each stop. `SHOT_DIR` is where they go; `STOPS`, when set, names the ones to visit.
final class MuestraUITests: XCTestCase {
    private var app: XCUIApplication!
    private var dir = ""

    override func setUp() {
        continueAfterFailure = true
        dir = ProcessInfo.processInfo.environment["SHOT_DIR"] ?? NSTemporaryDirectory()
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    }

    private func wants(_ stop: String) -> Bool {
        guard let stops = ProcessInfo.processInfo.environment["STOPS"], !stops.isEmpty else { return true }
        return stops.split(separator: ",").contains(Substring(stop))
    }

    /// `ministry` in the argument domain: nothing a run before left behind decides which one opens.
    private func start(_ ministry: String? = "worship") {
        app = XCUIApplication()
        app.launchEnvironment["MUESTRA"] = "1"
        if let medir = ProcessInfo.processInfo.environment["MEDIR"] { app.launchEnvironment["MEDIR"] = medir }
        // nil: no ministry forced, so the menu can change it (launched straight into Jóvenes the run never ended).
        app.launchArguments = ["-AppleLanguages", "(es-MX)", "-AppleLocale", "es_MX"] + (ministry.map { ["-main.ministry.m0", $0] } ?? [])
        app.launch()
        _ = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Ministerio")).firstMatch.waitForExistence(timeout: 15)
        pause(4)
    }

    private func pause(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }

    private func keep(_ name: String) {
        pause(1.2)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }

    private func tree(_ name: String) { try? app.debugDescription.write(toFile: "\(dir)/\(name).txt", atomically: true, encoding: .utf8) }

    /// The first thing on screen whose label holds these words, brought into view by scrolling when it is below.
    @discardableResult
    private func tap(_ words: String, kind: XCUIElement.ElementType = .any, scrolls: Int = 4, wait: Double = 5) -> Bool {
        let all = app.descendants(matching: kind).matching(NSPredicate(format: "label CONTAINS[c] %@", words))
        let first = all.firstMatch
        _ = first.waitForExistence(timeout: wait)
        for _ in 0...scrolls {
            for i in 0..<min(all.count, 8) {
                let e = all.element(boundBy: i)
                if e.exists, e.isHittable { e.tap(); pause(1.4); return true }
            }
            app.swipeUp(velocity: .slow)
        }
        tree("no-\(words.replacingOccurrences(of: " ", with: "-"))")
        XCTFail("no encontré «\(words)»")
        return false
    }

    /// A short drag up: brings what is just under the fold into view without running past it.
    private func nudge() {
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.70))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55))
        from.press(forDuration: 0.05, thenDragTo: to)
        pause(0.8)
    }

    /// Drags up, a little at a time, until the button with this very label can be touched.
    private func reach(_ label: String, tries: Int = 8) -> XCUIElement? {
        let button = app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
        _ = button.waitForExistence(timeout: 5)
        for _ in 0..<tries {
            // Well inside the screen: over the tab bar and under the head.
            if button.exists, button.isHittable, button.frame.midY < app.frame.height * 0.78, button.frame.midY > 160 { return button }
            nudge()
        }
        return button.exists && button.isHittable ? button : nil
    }

    /// «Setlist propuesto» in Inicio's card: the Sunday with no setlist (the block in its place), the confirmation
    /// «Aprobar» opens (never confirmed), and the Saturday, whose setlist the proposal would replace.
    func testPropuestaEnInicio() {
        guard wants("propuesta") || wants("aprobar") || wants("inicio-sabado") else { return }
        start(); tree("arbol-propuesta")
        if tap("Domingo 3 de enero", kind: .button, scrolls: 0, wait: 3) { pause(0.6) }
        if let approve = reach("Aprobar") {
            if wants("propuesta") { keep("propuesta"); tree("arbol-propuesta-bloque") }
            if wants("aprobar"), approve.exists, approve.isHittable {
                approve.tap(); pause(2); keep("aprobar"); tree("arbol-aprobar")
                // Never confirmed: the sheet goes back down.
                tap("Cancelar", kind: .button, scrolls: 0)
            }
        } else {
            tree("no-bloque"); keep("propuesta-no-encontrada"); XCTFail("no encontré el bloque «Setlist propuesto»")
        }
        guard wants("inicio-sabado") else { return }
        app.swipeDown(); app.swipeDown(); pause(1)
        guard tap("Sábado 2 de enero", kind: .button, scrolls: 0) else { return }
        keep("inicio-sabado")
        if reach("Aprobar") != nil { keep("inicio-sabado-propuesta") }
    }

    func testInicioYServicio() {
        guard wants("inicio") || wants("servicio") else { return }
        // The weekend's two days take turns on the big card: the one it opens on, the other, and back.
        start(); tree("arbol-inicio"); keep("inicio")
        // The Saturday is `testPropuestaEnInicio`'s when it is asked for, so one run does not write over the other's.
        if !wants("propuesta"), tap("Sábado 2 de enero", kind: .button, scrolls: 0) { keep("inicio-sabado"); tap("Domingo 3 de enero", kind: .button, scrolls: 0) }
        app.swipeUp(velocity: .slow); keep("inicio-abajo")
        guard wants("servicio") else { return }
        if tap("sábado 9 de enero", kind: .button) { keep("servicio"); app.swipeUp(velocity: .slow); keep("servicio-abajo") }
    }

    func testCancion() {
        guard wants("cancion") || wants("biblioteca") else { return }
        start()
        guard tap("Biblioteca", kind: .button) else { return }
        pause(1.5); keep("biblioteca")
        guard tap("Luz de la mañana") else { return }
        pause(1.5); keep("cancion"); tree("arbol-cancion")
        if tap("Acordes, ", kind: .button, scrolls: 0) { keep("partes") }
    }

    func testCalendario() {
        guard wants("calendario") else { return }
        start()
        if tap("Calendario", kind: .button) { pause(1.5); keep("calendario")
            // The month as a grid, with its dots.
            let month = app.buttons.matching(NSPredicate(format: "label == %@", "Mes")).firstMatch
            if month.exists, month.isHittable { month.tap(); pause(1.4); keep("calendario-mes"); tap("Agenda", kind: .button, scrolls: 0) }
            app.swipeUp(velocity: .slow); keep("calendario-abajo") }
    }

    func testRoles() {
        guard wants("roles") else { return }
        start()
        guard tap("Admin", kind: .button) else { return }
        pause(1); keep("admin")
        guard tap("Roles del mes") else { return }
        pause(1.5)
        // Today is still December: the month with the services is the next one.
        if app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", "sábado 2 de enero")).count == 0 {
            tap("Mes siguiente", scrolls: 0)
        }
        pause(1); keep("roles"); tree("arbol-roles")
    }

    func testJovenes() {
        guard wants("jovenes") else { return }
        start(nil)
        guard tap("Ministerio", kind: .button, scrolls: 0) else { return }
        guard tap("Jóvenes", kind: .button, scrolls: 0) else { return }
        pause(2); keep("jovenes"); app.swipeUp(velocity: .slow); keep("jovenes-abajo")
    }

    func testKids() {
        guard wants("kids") else { return }
        start(nil)
        guard tap("Ministerio", kind: .button, scrolls: 0) else { return }
        guard tap("Kids", kind: .button, scrolls: 0) else { return }
        pause(2); keep("kids"); tree("arbol-kids")
    }

    func testEnsayo() {
        guard wants("ensayo") else { return }
        start()
        guard tap("sábado 9 de enero", kind: .button) else { return }
        if tap("Ensayar el setlist", kind: .button) { pause(2); keep("ensayo"); tree("arbol-ensayo") }
    }

    func testAtril() {
        guard wants("atril") else { return }
        start()
        guard tap("sábado 9 de enero", kind: .button) else { return }
        guard tap("Alto y claro") else { return }
        pause(1.5); keep("cancion-del-set")
        if tap("Atril", kind: .button) { pause(2); keep("atril"); tree("arbol-atril") }
    }

    /// «Canción 2 de 4», as the bar over the page says it; empty where there is none.
    private func place() -> String {
        let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", "Canción [0-9]+ de [0-9]+")).firstMatch
        return bar.waitForExistence(timeout: 2) ? bar.label : ""
    }

    /// A finger that goes sideways from one point of the screen to another.
    private func swipe(from: (CGFloat, CGFloat), to: (CGFloat, CGFloat), velocity: XCUIGestureVelocity = 700, hold: Double = 0) {
        app.coordinate(withNormalizedOffset: CGVector(dx: from.0, dy: from.1))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: to.0, dy: to.1)), withVelocity: velocity, thenHoldForDuration: hold)
        pause(1)
    }

    private func check(_ what: String, _ got: String, _ want: String) {
        print("== SWIPE \(got == want ? "bien" : "MAL"): \(what): \(got.isEmpty ? "sin barra" : got)")
        XCTAssertEqual(got, want, what)
    }

    private func mark(_ name: String) { try? Data().write(to: URL(fileURLWithPath: "/tmp/marca-\(name)")) }

    /// One slow drag, and then songs built one after another, for whoever samples the app from outside.
    func testPerfil() {
        start()
        guard tap("sábado 9 de enero", kind: .button) else { return }
        guard tap("Alto y claro") else { return }
        pause(4)
        mark("arrastre")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.6)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.6)), withVelocity: 40, thenHoldForDuration: 0)
        pause(45)
        mark("armar")
        for i in 0..<8 {
            let side = i % 4 < 2 ? "Canción anterior" : "Canción siguiente"
            let arrow = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", side)).firstMatch
            if arrow.exists, arrow.isEnabled { arrow.tap() }
            pause(1.2)
        }
        // Until whoever samples has read the app: it has to be alive for its names.
        pause(60)
    }

    /// How long the main thread works while the songs pass: the ones seen for the first time, and then again.
    func testMedir() {
        start()
        guard tap("sábado 9 de enero", kind: .button) else { return }
        guard tap("Alto y claro") else { return }
        pause(3)
        let of = place().split(separator: " ").compactMap { Int($0) }.last ?? 4
        for _ in 0..<3 {
            for _ in 1..<of { swipe(from: (0.85, 0.6), to: (0.25, 0.6), velocity: 500); pause(1.5) }
            for _ in 1..<of { swipe(from: (0.25, 0.6), to: (0.85, 0.6), velocity: 500); pause(1.5) }
        }
        for _ in 1..<of { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Canción siguiente")).firstMatch.tap(); pause(2) }
        for i in 0..<4 {
            let (a, z): (CGFloat, CGFloat) = i % 2 == 0 ? (0.8, 0.35) : (0.35, 0.8)
            swipe(from: (0.5, a), to: (0.5, z), velocity: 500, hold: 0.3); pause(1)
        }
        print("== MEDIR termina en \(place())")
    }

    func testSwipe() {
        guard wants("swipe") else { return }
        start()
        guard tap("sábado 9 de enero", kind: .button) else { return }
        guard tap("Alto y claro") else { return }
        pause(1.5); keep("swipe-1"); tree("arbol-swipe")
        let opened = place()
        print("== SWIPE abre en \(opened)")
        let parts = opened.split(separator: " ").compactMap { Int($0) }
        guard parts.count == 2 else { XCTFail("sin barra"); return }
        let (at, of) = (parts[0], parts[1])
        func n(_ i: Int) -> String { "Canción \(i) de \(of)" }
        var i = at
        swipe(from: (0.8, 0.6), to: (0.25, 0.6), velocity: 300); i += 1
        check("izquierda pasa a la siguiente", place(), n(i)); keep("swipe-2")
        swipe(from: (0.3, 0.6), to: (0.85, 0.6), velocity: 300); i -= 1
        check("derecha regresa a la anterior", place(), n(i))
        swipe(from: (0.7, 0.6), to: (0.5, 0.6), velocity: 100, hold: 0.4)
        check("un arrastre corto no cambia nada", place(), n(i))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Canción siguiente")).firstMatch.tap(); pause(1); i += 1
        check("la flecha pasa a la siguiente", place(), n(i))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Canción anterior")).firstMatch.tap(); pause(1); i -= 1
        check("la flecha regresa", place(), n(i))
        // Over a button: the song changes and the button does nothing.
        let letter = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Tamaño")).firstMatch
        let stage = app.buttons.matching(NSPredicate(format: "label == %@", "Atril")).firstMatch
        if stage.exists, stage.isHittable {
            // To the right and with the song before: from there to the other side there is room.
            swipe(from: (0.8, 0.6), to: (0.25, 0.6), velocity: 300); i += 1
            check("a la segunda", place(), n(i))
            let from = app.buttons.matching(NSPredicate(format: "label == %@", "Atril")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 230, dy: 0)), withVelocity: 500, thenHoldForDuration: 0)
            pause(1); i -= 1
            check("empezando sobre Atril", place(), n(i))
            let closes = app.buttons["Cerrar Atril"].exists
            print("== SWIPE \(closes ? "MAL" : "bien"): Atril no se abrió"); XCTAssertFalse(closes)
        } else { print("== SWIPE no vi Atril, letra \(letter.exists)") }
        // The same arrow while the song is still on its way out, and back and forth quickly.
        func arrow(_ side: String) { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", side)).firstMatch.tap() }
        arrow("Canción siguiente"); arrow("Canción anterior"); arrow("Canción siguiente"); pause(1); i += 1
        check("flechas rápidas", place(), n(i))
        arrow("Canción anterior"); pause(1); i -= 1
        // «Sigue»: a swipe that starts and ends on it is one song, not two. Then the tap.
        let next = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Sigue: ")).firstMatch
        for _ in 0..<8 where !(next.exists && next.isHittable && next.frame.midY < app.frame.height * 0.8) { nudge() }
        if next.exists, next.isHittable {
            keep("swipe-sigue")
            next.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)).press(forDuration: 0.05, thenDragTo: next.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)), withVelocity: 600, thenHoldForDuration: 0)
            pause(1); i += 1
            check("sobre Sigue es una sola canción", place(), n(i))
            arrow("Canción anterior"); pause(1); i -= 1
            for _ in 0..<8 where !(next.exists && next.isHittable && next.frame.midY < app.frame.height * 0.8) { nudge() }
            next.tap(); pause(1); i += 1
            check("tocar Sigue", place(), n(i))
            arrow("Canción anterior"); pause(1); i -= 1
        } else { print("== SWIPE MAL: no vi Sigue") }
        swipe(from: (0.8, 0.6), to: (0.25, 0.6), velocity: 300); i += 1
        // Down the page, with the menu held at the top.
        app.swipeUp(velocity: .slow); pause(0.8); keep("swipe-abajo")
        check("subir la página no cambia de canción", place(), n(i))
        swipe(from: (0.3, 0.5), to: (0.85, 0.52), velocity: 500); i -= 1
        check("a media letra también cambia", place(), n(i)); keep("swipe-3")
        // To the last one, and past it.
        for _ in 0..<(of - i) { swipe(from: (0.85, 0.6), to: (0.2, 0.6), velocity: 1500) }
        i = of
        check("de corrido hasta la última", place(), n(i))
        swipe(from: (0.85, 0.6), to: (0.2, 0.6), velocity: 1500)
        check("más allá de la última no pasa nada", place(), n(i)); keep("swipe-ultima")
        // From the left edge: back to the service.
        swipe(from: (0.004, 0.6), to: (0.8, 0.6), velocity: 900); pause(1)
        check("desde la orilla regresa al servicio", place(), ""); keep("swipe-regreso"); tree("arbol-regreso")
        // The set's first song: that way is the system's.
        let first = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@ AND label CONTAINS %@", "Luz de la mañana", "")).firstMatch
        print("== SWIPE la primera \(first.exists)")
        if tap("Alto y claro", scrolls: 2) {
            for _ in 1..<at { swipe(from: (0.3, 0.6), to: (0.85, 0.6), velocity: 1500) }
            check("la primera", place(), n(1)); keep("swipe-primera")
            swipe(from: (0.3, 0.6), to: (0.9, 0.6), velocity: 900); pause(1)
            print("== SWIPE en la primera, a la derecha desde el centro: \(place().isEmpty ? "regresa al servicio" : "no pasa nada")")
            keep("swipe-primera-derecha")
        }
    }

    /// From the Biblioteca there is no set.
    func testSwipeBiblioteca() {
        guard wants("swipe") else { return }
        start()
        guard tap("Biblioteca", kind: .button) else { return }
        pause(1.5)
        guard tap("Luz de la mañana") else { return }
        pause(1.5)
        check("desde Biblioteca no hay barra", place(), "")
        swipe(from: (0.8, 0.6), to: (0.25, 0.6), velocity: 300)
        check("ni cambia", place(), ""); keep("biblioteca-sin-swipe")
    }

    func testAdmin() {
        guard wants("admin") else { return }
        start()
        guard tap("Admin", kind: .button) else { return }
        pause(1.5); keep("admin"); tree("arbol-admin")
        app.swipeUp(velocity: .slow); keep("admin-abajo")
        app.swipeUp(velocity: .slow); keep("admin-abajo-2")
    }
}
