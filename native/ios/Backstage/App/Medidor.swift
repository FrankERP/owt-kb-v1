import QuartzCore
import UIKit

/// Muestra only, never merged: how long the main thread works on each frame while two songs pass.
@MainActor
final class Medidor {
    static let shared = Medidor()
    private let file = ProcessInfo.processInfo.environment["MEDIR"]
    private var observers: [CFRunLoopObserver] = []
    private var link: CADisplayLink?
    private var label = ""
    private var on = false
    private var after = false
    private var wokeWall = 0.0, wokeCPU = 0.0
    private var wall: [Double] = [], cpu: [Double] = []
    private var ticks: [Double] = []
    private var startedAt = 0.0

    private static func cpuNow() -> Double { Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1e6 }
    private static func now() -> Double { CACurrentMediaTime() * 1000 }

    private init() {
        guard file != nil else { return }
        wokeWall = Self.now(); wokeCPU = Self.cpuNow()
        let woke = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.afterWaiting.rawValue, true, -10_000_000) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.wokeWall = Self.now(); self?.wokeCPU = Self.cpuNow() }
        }
        let sleeps = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 10_000_000) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.slept() }
        }
        for o in [woke, sleeps] { if let o { CFRunLoopAddObserver(CFRunLoopGetMain(), o, .commonModes); observers.append(o) } }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) { if on { ticks.append(link.timestamp * 1000) } }

    private func slept() {
        guard on else { return }
        wall.append(Self.now() - wokeWall); cpu.append(Self.cpuNow() - wokeCPU)
        wokeWall = Self.now(); wokeCPU = Self.cpuNow()
    }

    func begin(_ what: String) {
        guard file != nil else { return }
        if on { report() }
        label = what; on = true; after = false; wall = []; cpu = []; ticks = []; startedAt = Self.now()
    }

    /// The page scrolled down: the floor to compare with.
    func scrolled() {
        guard file != nil else { return }
        if !on { begin("vertical") }
        guard label == "vertical" else { return }
        lastScroll = Self.now()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let self, self.on, self.label == "vertical", Self.now() - self.lastScroll > 350 else { return }
            self.report()
        }
    }
    private var lastScroll = 0.0

    /// The slide ended: what is done right after it counts apart.
    func end() {
        guard on, !after else { return }
        report()
        label = "despues"; on = true; after = true; wall = []; cpu = []; ticks = []; startedAt = Self.now()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self] in
            guard let self, self.after, self.on else { return }
            self.report(); self.on = false
        }
    }

    private func report() {
        on = false
        guard let file, !cpu.isEmpty else { return }
        let gaps = zip(ticks.dropFirst(), ticks).map { $0 - $1 }
        let row: [String: Any] = [
            "que": label, "dura": Self.now() - startedAt,
            "cpu": cpu.map { ($0 * 100).rounded() / 100 }, "wall": wall.map { ($0 * 100).rounded() / 100 }, "gaps": gaps.map { ($0 * 10).rounded() / 10 },
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: row) else { return }
        if !FileManager.default.fileExists(atPath: file) { FileManager.default.createFile(atPath: file, contents: nil) }
        if let h = FileHandle(forWritingAtPath: file) { h.seekToEndOfFile(); h.write(data + Data("\n".utf8)); try? h.close() }
    }
}
