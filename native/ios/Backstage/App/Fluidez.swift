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
