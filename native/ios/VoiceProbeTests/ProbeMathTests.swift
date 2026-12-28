import SwiftUI
import XCTest
@testable import Backstage

/// The same cases as Android's `VoiceProbeTest`, at 16 kHz so they are quick.
final class ProbeMathTests: XCTestCase {
    private let rate = 16_000

    /// The same noise every run.
    private struct Seeded: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    private func noise(_ count: Int, level: Double, seed: UInt64) -> [Float] {
        var random = Seeded(state: seed)
        return (0..<count).map { _ in Float(Double.random(in: -1...1, using: &random) * level * 1.732) }
    }

    /// `played` as a microphone would have it: `ms` late, `leak` dB under the room's noise.
    private func heard(_ played: [Float], ms: Double, leak: Double, seed: UInt64) -> [Float] {
        let late = Int(ms * Double(rate) / 1000)
        let loud = pow(10, ProbeMath.decibels(played) / 20)
        var out = noise(played.count + rate, level: loud * pow(10, -leak / 20), seed: seed)
        for i in out.indices where i - late >= 0 && i - late < played.count { out[i] += played[i - late] }
        return out
    }

    func testTheCountIsFoundUnderTheNoise() {
        let count = ProbeSound.count(rate)
        for (i, late) in [12.0, 187.0, 610.0].enumerated() {
            for leak in [20.0, -20.0, -30.0] {
                let lag = ProbeMath.lag(count, heard(count, ms: late, leak: leak, seed: UInt64(i)), rate: rate)
                XCTAssertTrue(lag.heard, "\(late) ms at \(leak) dB: \(lag)")
                XCTAssertEqual(lag.ms, late, accuracy: 0.2)
            }
        }
        XCTAssertEqual(ProbeMath.lag(count, heard(count, ms: -40, leak: 0, seed: 9), rate: rate).ms, -40, accuracy: 0.2)
    }

    /// With nothing to hear it must say so, never a number it is sure of.
    func testASilentHeadphoneIsNotHeard() {
        let count = ProbeSound.count(rate)
        for seed in 1...5 { XCTAssertFalse(ProbeMath.lag(count, noise(count.count, level: 0.01, seed: UInt64(seed)), rate: rate).heard) }
        XCTAssertFalse(ProbeMath.lag(count, [Float](repeating: 0, count: count.count), rate: rate).heard)
    }

    func testALagThatMovesDuringTheSongIsSeen() {
        let song = ProbeSound.count(rate) + ProbeSound.band(rate, beats: 13)
        let from = ProbeSound.beatFrames(rate) * 8
        let steady = heard(song, ms: 180, leak: 10, seed: 3)
        let jumped = heard(song, ms: 200, leak: 10, seed: 4)
        let mixed = steady.indices.map { $0 < from + rate * 5 ? steady[$0] : jumped[$0] }
        let along = ProbeMath.along(song, mixed, rate: rate, from: from)
        XCTAssertEqual(along.count, 2)
        XCTAssertEqual(along[0].ms, 180, accuracy: 0.2)
        XCTAssertEqual(along[1].ms, 200, accuracy: 0.2)
    }

    func testTwoLayersLandTogether() {
        func clap(_ late: Double) -> [Float] {
            var out = [Float](repeating: 0, count: rate * 5)
            out[rate + Int(late * Double(rate) / 1000)] = 0.4
            return out
        }
        let mix = ProbeMath.mix([Float](repeating: 0, count: rate * 4), voices: [(clap(180), 180), (clap(240), 240)], rate: rate)
        XCTAssertEqual(mix[rate], 0.8, accuracy: 0.001)
        XCTAssertEqual(mix.filter { $0 != 0 }.count, 1)
        XCTAssertTrue(ProbeSound.band(rate, beats: 16).allSatisfy { abs($0) < 0.95 })
        let quiet = heard(ProbeSound.count(rate), ms: 100, leak: 20, seed: 5)
        XCTAssertLessThan(ProbeMath.room(quiet, rate: rate), ProbeMath.decibels(quiet) - 10)
    }

    func testTheEarClosesIn() {
        for _ in 0..<200 {
            let truth = Double.random(in: 20...400)
            var test = ProbeEarTest.around(truth)
            XCTAssertTrue(test.low < truth && truth < test.high)
            while !test.done { test.answer(abs(test.pair.one - truth) < abs(test.pair.two - truth) ? .one : .two) }
            XCTAssertEqual(test.result, truth, accuracy: 25)
        }
    }

    static var tested: ProbeRun {
        func sure(_ ms: Double) -> ProbeLag { ProbeLag(ms: ms, quality: 9.04) }
        var run = ProbeRun(headphones: "Bluetooth, Prueba")
        run.first = ProbeTake(count: sure(187), after: [sure(187.5), sure(188.5), ProbeLag(ms: 3, quality: 1.1)])
        run.second = ProbeTake(count: sure(191), after: [sure(191.4), sure(191.6)])
        run.worn = ProbeLag(ms: 20, quality: 1.2)
        run.room = -61.24
        run.earStart = 100
        run.ear = 195
        return run
    }

    func testTheReportSaysWhatWasMeasuredAndWhatWasNot() {
        let run = Self.tested
        XCTAssertEqual(run.between ?? -1, 0.5, accuracy: 0.001)
        XCTAssertEqual(run.betweenSaved ?? -1, 3.5, accuracy: 0.001)
        XCTAssertEqual(ProbeCopy.report(phone: "iPhone", runs: [run, ProbeRun(headphones: "cable", system: "x")]), """
        Prueba de voces, iPhone

        Audífonos: Bluetooth, Prueba
        1. Junto al micrófono: 187.0 ms (9.0) y 191.0 ms (9.0)
           Entre las dos capas: 0.5 ms. Con el valor guardado: 3.5 ms
           Durante un minuto: de 187.5 a 188.5 ms, oído 2 de 3
        2. Puestos: no se oyó (1.2). Cuarto -61.2 dB
        4. De oído: 195.0 ms (±21), a 8.0 ms de lo medido (empezó a 87.0 ms)
        """)
    }

    /// The build that carries the screen must say why it asks for the microphone, or the phone closes the app.
    func testTheMicrophoneHasItsWords() {
        XCTAssertNotNil(Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription"))
    }

    @MainActor
    func testDrawsTheScreen() throws {
        guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"], !dir.isEmpty else { throw XCTSkip("SNAPSHOT_DIR is not set") }
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let store = try XCTUnwrap(UserDefaults(suiteName: "probe-tests"))
        store.removePersistentDomain(forName: "probe-tests")
        let empty = ProbeController(kept: store)
        store.set([Self.tested.lines.joined(separator: "\n")], forKey: "voiceProbe.earlier")
        for (name, probe) in [("vacia", empty), ("resultados", ProbeController(kept: store))] {
            for (style, suffix) in [(UIUserInterfaceStyle.dark, "dark"), (.light, "light")] {
                let host = UIHostingController(rootView: ProbeContent(probe: probe).padding(16).frame(width: 393).background(BS.base))
                host.overrideUserInterfaceStyle = style
                host.safeAreaRegions = []
                var size = host.sizeThatFits(in: CGSize(width: 393, height: 4_000))
                size.width = 393
                let window = UIWindow(frame: CGRect(origin: .zero, size: size))
                window.overrideUserInterfaceStyle = style
                window.rootViewController = host
                window.makeKeyAndVisible()
                host.view.frame = window.bounds
                host.view.layoutIfNeeded()
                RunLoop.main.run(until: Date().addingTimeInterval(0.5))
                let image = UIGraphicsImageRenderer(size: size).image { _ in host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true) }
                window.isHidden = true
                try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: "\(dir)/90-prueba-voces-\(name)-\(suffix).png"))
            }
        }
    }
}
