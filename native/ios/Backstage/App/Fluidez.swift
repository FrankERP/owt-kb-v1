import QuartzCore
import SwiftUI
import UIKit

/// Muestra only, never merged: writes down what the main thread does, turn by turn, with every touch, the screen's
/// frames, how many times each view's body ran and (CAPAS) what the layer tree asks of the GPU. Times are epoch ms.
@MainActor
final class Fluidez {
    static let shared = Fluidez()
    nonisolated(unsafe) static var hits: [String: Int] = [:]
    private let file = ProcessInfo.processInfo.environment["FLUIDEZ"]
    private let layers = ProcessInfo.processInfo.environment["CAPAS"] == "1"
    private var link: CADisplayLink?
    private var wokeWall = 0.0, wokeCPU = 0.0
    private var turns: [[Double]] = [], gaps: [[Double]] = [], touches: [[Double]] = []
    private var last = 0.0
    private let queue = DispatchQueue(label: "fluidez", qos: .utility)
    private static let offset = Date().timeIntervalSince1970 * 1000 - CACurrentMediaTime() * 1000

    private static func cpuNow() -> Double { Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1e6 }
    private static func now() -> Double { CACurrentMediaTime() * 1000 + offset }

    @inline(__always) nonisolated static func hit(_ name: String) { hits[name, default: 0] += 1 }

    func start() {
        guard file != nil, link == nil else { return }
        wokeWall = Self.now(); wokeCPU = Self.cpuNow()
        let woke = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.afterWaiting.rawValue, true, -10_000_000) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.wokeWall = Self.now(); self?.wokeCPU = Self.cpuNow() }
        }
        let sleeps = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 10_000_000) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.slept() }
        }
        for o in [woke, sleeps] { CFRunLoopAddObserver(CFRunLoopGetMain(), o, .commonModes) }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        write(["inicio": Self.now(), "proceso": processStart()])
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.flush() } }
        if layers { Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.count() } } }
        NotificationCenter.default.addObserver(forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated {
                guard let self, let window = note.object as? UIWindow, !(window.gestureRecognizers ?? []).contains(where: { $0 is Dedo }) else { return }
                let finger = Dedo(target: nil, action: nil)
                finger.cancelsTouchesInView = false; finger.delaysTouchesBegan = false; finger.delaysTouchesEnded = false
                finger.seen = { [weak self] kind in self?.touches.append([Self.now(), kind]) }
                window.addGestureRecognizer(finger)
            }
        }
    }

    private func processStart() -> Double {
        var info = kinfo_proc(); var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        sysctl(&mib, 4, &info, &size, nil, 0)
        let t = info.kp_proc.p_un.__p_starttime
        return Double(t.tv_sec) * 1000 + Double(t.tv_usec) / 1000
    }

    @objc private func tick(_ link: CADisplayLink) {
        let t = link.timestamp * 1000
        if last > 0, t - last > 1.5 * link.duration * 1000 { gaps.append([t + Self.offset, t - last]) }
        last = t
    }

    private func slept() {
        let cpu = Self.cpuNow() - wokeCPU
        if cpu > 0.25 { turns.append([wokeWall, Self.now() - wokeWall, cpu]) }
        wokeWall = Self.now(); wokeCPU = Self.cpuNow()
    }

    private func flush() {
        guard !turns.isEmpty || !touches.isEmpty || !Self.hits.isEmpty else { return }
        let row: [String: Any] = ["t": Self.now(), "vueltas": turns, "huecos": gaps, "dedo": touches, "cuerpos": Self.hits]
        turns = []; gaps = []; touches = []; Self.hits = [:]
        write(row)
    }

    private func write(_ row: [String: Any]) {
        guard let file else { return }
        nonisolated(unsafe) let row = row
        queue.async {
            guard let data = try? JSONSerialization.data(withJSONObject: row) else { return }
            if !FileManager.default.fileExists(atPath: file) { FileManager.default.createFile(atPath: file, contents: nil) }
            if let h = FileHandle(forWritingAtPath: file) { h.seekToEndOfFile(); h.write(data + Data("\n".utf8)); try? h.close() }
        }
    }

    // MARK: The walk, from inside: nothing of XCTest or of accessibility running beside it

    private var glide: Glide?

    private func mark(_ name: String) { write(["t": Self.now(), "marca": name]) }
    private func rest(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }

    private func scroll(_ label: String, by points: CGFloat, times: Int) async {
        for _ in 0..<times {
            guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }
            var view = window.hitTest(CGPoint(x: window.bounds.midX, y: window.bounds.height * 0.55), with: nil)
            while let v = view, (v as? UIScrollView).map({ $0.contentSize.height > $0.bounds.height + 40 }) != true { view = v.superview }
            guard let list = view as? UIScrollView else { print("== SIN LISTA \(label)"); return }
            mark(label)
            glide = Glide(list, by: points)
            await rest(1.5)
        }
    }

    /// What the layers that keep their own picture draw again, by size.
    nonisolated(unsafe) static var drawn: [String: Int] = [:]
    static func watchDrawing() {
        guard ProcessInfo.processInfo.environment["DIBUJA"] == "1" else { return }
        func find(_ layer: CALayer) -> AnyClass? {
            if String(describing: type(of: layer)) == "CGDrawingLayer" { return type(of: layer) }
            for s in layer.sublayers ?? [] { if let c = find(s) { return c } }
            return nil
        }
        guard let w = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first, let c = find(w.layer) else { return }
        let sel = #selector(CALayer.draw(in:)); guard let m = class_getInstanceMethod(c, sel) else { return }
        typealias F = @convention(c) (CALayer, Selector, CGContext) -> Void
        let old = unsafeBitCast(method_getImplementation(m), to: F.self)
        let new: @convention(block) (CALayer, CGContext) -> Void = { l, x in
            let k = "\(Int(l.bounds.width))x\(Int(l.bounds.height))"; drawn[k, default: 0] += 1; old(l, sel, x)
        }
        class_replaceMethod(c, sel, imp_implementationWithBlock(new), method_getTypeEncoding(m))
    }
    func told(_ label: String) { write(["t": Self.now(), "dibujos": Self.drawn, "de": label]); Self.drawn = [:] }

    func walk(_ shortcuts: AppShortcuts, _ model: AppModel) async {
        guard let parts = ProcessInfo.processInfo.environment["AUTO"], !parts.isEmpty else { return }
        await rest(5)
        Self.watchDrawing()
        func tab(_ i: Int, _ label: String, _ wait: Double = 1.6) async { mark(label); shortcuts.ask(.tab(i)); await rest(wait) }
        if parts.contains("dibuja") {
            for _ in 0..<3 { mark("sab-dom"); NotificationCenter.default.post(name: .init("fluidez.dia"), object: nil); await rest(1.4); told("sab-dom") }
            for by in [1700.0, 1700, -1700, -1700] { await scroll("scroll-inicio", by: by, times: 1); told("scroll-inicio") }
            for id in model.services.list.prefix(4).dropFirst(2).map(\.id) { model.pushTapped(path: "/?service=" + (id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id)); await rest(1.8); told("abrir"); shortcuts.close(); await rest(1.8); told("cerrar") }
        }
        if parts.contains("bucle") {
            if parts.contains("dia") { for _ in 0..<20 { mark("sab-dom"); NotificationCenter.default.post(name: .init("fluidez.dia"), object: nil); await rest(1.2) } }
            if parts.contains("arriba") { for _ in 0..<8 { await scroll("s", by: 1700, times: 1); await scroll("s", by: -1700, times: 1) } }
            if parts.contains("biblio") { await tab(2, "x"); for _ in 0..<4 { await scroll("s", by: 2200, times: 3); await scroll("s", by: -2200, times: 3) } }
        }
        if parts.contains("bucle-abrir") {
            let ids = model.services.list.prefix(6).dropFirst(2).map(\.id)
            for id in ids + ids + ids { mark("abrir"); model.pushTapped(path: "/?service=" + (id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id)); await rest(1.2); mark("cerrar"); shortcuts.close(); await rest(1.2) }
        }
        if parts.contains("corto") {
            for _ in 0..<4 { mark("sab-dom"); NotificationCenter.default.post(name: .init("fluidez.dia"), object: nil); await rest(1.4) }
            await scroll("scroll-inicio", by: 1700, times: 4); await scroll("scroll-inicio", by: -1700, times: 4)
        }
        if parts.contains("inicio") {
            for _ in 0..<6 { mark("sab-dom"); NotificationCenter.default.post(name: .init("fluidez.dia"), object: nil); await rest(1.4) }
            await scroll("scroll-inicio", by: 1700, times: 4); await scroll("scroll-inicio", by: -1700, times: 4)
            for id in model.services.list.prefix(6).dropFirst(2).map(\.id) {
                mark("abrir-servicio"); model.pushTapped(path: "/?service=" + (id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id)); await rest(1.8)
                await scroll("scroll-servicio", by: 900, times: 1); await scroll("scroll-servicio", by: -900, times: 1)
                mark("cerrar-servicio"); shortcuts.close(); await rest(1.8)
            }
        }
        if parts.contains("pestanas") {
            for round in 0..<4 {
                let n = round == 0 ? "1a" : "despues"
                await tab(1, "calendario-\(n)"); await tab(2, "biblioteca-\(n)"); await tab(3, "admin-\(n)"); await tab(0, "inicio-\(n)")
            }
            await tab(1, "x"); await scroll("scroll-calendario", by: 1700, times: 4); await scroll("scroll-calendario", by: -1700, times: 4)
            await tab(2, "x"); await scroll("scroll-biblioteca", by: 2200, times: 6); await scroll("scroll-biblioteca", by: -2200, times: 6)
            await tab(3, "x"); await scroll("scroll-admin", by: 900, times: 3); await scroll("scroll-admin", by: -900, times: 3)
            await tab(0, "x")
        }
        mark("fin"); await rest(2); flush(); await rest(1)
        queue.sync {}
        exit(0)
    }

    // MARK: Layers

    /// On screen: how many layers there are and how many need a pass of their own (a shadow with no path, a mask, a
    /// clip with round corners and children, a filter, a live backdrop).
    private func count() {
        guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }
        var n: [String: Int] = [:]
        var shadowArea = 0.0
        let screen = window.layer.bounds
        func walk(_ layer: CALayer) {
            guard !layer.isHidden, layer.opacity > 0.001 else { return }
            let frame = layer.convert(layer.bounds, to: window.layer)
            n["todas", default: 0] += 1
            if frame.intersects(screen), !frame.isEmpty {
                n["visibles", default: 0] += 1
                if layer.shadowOpacity > 0 {
                    n[layer.shadowPath == nil ? "sombra-sin-forma" : "sombra-con-forma", default: 0] += 1
                    if layer.shadowPath == nil { shadowArea += frame.intersection(screen).width * frame.intersection(screen).height }
                }
                if layer.mask != nil { n["mascara", default: 0] += 1 }
                if layer.masksToBounds, layer.cornerRadius > 0, !(layer.sublayers ?? []).isEmpty { n["recorte-redondo", default: 0] += 1 }
                if let f = layer.filters, !f.isEmpty { n["filtros", default: 0] += 1 }
                if layer.compositingFilter != nil { n["mezcla", default: 0] += 1 }
                if layer.shouldRasterize { n["rasterizada", default: 0] += 1 }
                if layer.opacity < 1, !(layer.sublayers ?? []).isEmpty { n["opacidad-grupo", default: 0] += 1 }
                let kind = String(describing: type(of: layer))
                if kind != "CALayer" { n["clase " + kind, default: 0] += 1 }
            }
            for s in layer.sublayers ?? [] { walk(s) }
        }
        walk(window.layer)
        n["area-sombra-%"] = Int(100 * shadowArea / (screen.width * screen.height))
        write(["t": Self.now(), "capas": n])
    }
}

private final class Dedo: UIGestureRecognizer {
    var seen: ((Double) -> Void)?
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { seen?(1) }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { seen?(0); state = .failed }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { seen?(-1); state = .failed }
    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
}

/// A list moved as a fling does: fast, then slower, a frame at a time.
@MainActor
private final class Glide: NSObject {
    private weak var list: UIScrollView?
    private let from: CGFloat, by: CGFloat
    private var link: CADisplayLink?
    private var began = 0.0
    init(_ list: UIScrollView, by: CGFloat) {
        self.list = list; from = list.contentOffset.y
        let top = -list.adjustedContentInset.top, end = max(top, list.contentSize.height + list.adjustedContentInset.bottom - list.bounds.height)
        self.by = min(max(from + by, top), end) - from
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(step(_:))); link.add(to: .main, forMode: .common); self.link = link
    }
    @objc private func step(_ link: CADisplayLink) {
        if began == 0 { began = link.timestamp }
        let t = min(1, (link.timestamp - began) / 1.1), k = 1 - pow(1 - t, 3)
        list?.contentOffset.y = from + by * k
        if t >= 1 { link.invalidate() }
    }
}

/// Muestra: what is taken out of the app in this walk.
enum Sin {
    static let todo = Set((ProcessInfo.processInfo.environment["SIN"] ?? "").split(separator: ",").map(String.init))
    static func de(_ k: String) -> Bool { todo.contains(k) }
}
