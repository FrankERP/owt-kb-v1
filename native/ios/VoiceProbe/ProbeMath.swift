import Foundation

// The numbers of the hidden voice test (docs/VOICE_PROBE.md): the sound it plays, how late the microphone hears it,
// the «which one is in time» questions and the text that is shared at the end. Pure, so it is tested without a phone.
// Android's `core/VoiceProbe.kt` is the same thing with the same constants; change both.

/// What the test plays. Made here, note by note: no bought track is ever in it.
enum ProbeSound {
    static let bpm = 72
    static let countBeats = 8

    static func beatFrames(_ rate: Int) -> Int { Int((Double(rate) * 60 / Double(bpm)).rounded()) }

    /// The count's own sound: 0.12 s rising from 1.5 to 6.5 kHz. A plain click is ten times harder to find under noise.
    static func sweep(_ rate: Int) -> [Float] {
        let n = Int(Double(rate) * 0.12)
        let edge = Double(rate) * 0.008
        return (0..<n).map { i in
            let t = Double(i) / Double(rate)
            let gain = min(1, min(Double(i) / edge, Double(n - 1 - i) / edge))
            let phase = 2 * Double.pi * (1500 * t + 5000 * t * t / 0.24)
            return Float(sin(phase) * gain * 0.55)
        }
    }

    /// Two bars of nothing but the count.
    static func count(_ rate: Int) -> [Float] {
        var out = [Float](repeating: 0, count: beatFrames(rate) * countBeats)
        mark(&out, rate, 1)
        return out
    }

    /// A small band in D: bass, chords and the same mark on every beat, softer.
    static func band(_ rate: Int, beats: Int) -> [Float] {
        let beat = beatFrames(rate)
        var out = [Float](repeating: 0, count: beat * beats)
        // D, A, Bm, G: root and chord, in semitones from D3.
        let roots = [0, -5, -3, -7]
        let chords = [[12, 16, 19], [7, 11, 16], [9, 14, 18], [7, 11, 17]]
        for b in 0..<beats {
            let bar = (b / 4) % 4
            note(&out, rate, at: b * beat, frames: beat, hz: hz(roots[bar]) / 2, gain: 0.16, partials: 3)
            if b % 2 == 0 {
                for tone in chords[bar] { note(&out, rate, at: b * beat, frames: beat * 2, hz: hz(tone), gain: 0.05, partials: 5) }
            }
        }
        mark(&out, rate, 0.35)
        return out
    }

    private static func hz(_ semitones: Int) -> Double { 146.832 * pow(2, Double(semitones) / 12) }

    private static func note(_ out: inout [Float], _ rate: Int, at: Int, frames: Int, hz: Double, gain: Double, partials: Int) {
        let end = min(frames, out.count - at)
        guard end > 0 else { return }
        out.withUnsafeMutableBufferPointer { samples in
            for i in 0..<end {
                let t = Double(i) / Double(rate)
                let rise = min(1, t / 0.01)
                let fall = min(1, Double(frames - i) / (Double(rate) * 0.05))
                let shape = rise * fall * (0.35 + 0.65 * pow(2, -t * 3))
                var v = 0.0
                for k in 1...partials { v += sin(2 * Double.pi * hz * Double(k) * t) / Double(k * k) }
                samples[at + i] += Float(v * shape * gain)
            }
        }
    }

    private static func mark(_ out: inout [Float], _ rate: Int, _ gain: Float) {
        let s = sweep(rate)
        for at in stride(from: 0, to: out.count, by: beatFrames(rate)) {
            for i in s.indices where at + i < out.count { out[at + i] += s[i] * gain }
        }
    }
}

/// How late something was heard. `quality` is how far its peak stands over the next one; under `ProbeMath.sure` it is a guess.
struct ProbeLag: Equatable, Sendable {
    var ms: Double
    var quality: Double
    var heard: Bool { quality >= ProbeMath.sure }
}

enum ProbeMath {
    static let sure = 1.35
    /// The lags looked at. Less than one beat apart (833 ms), or the beat before would answer for this one.
    static let earliestMs = -100.0
    static let latestMs = 700.0

    /// How late `heard` has what `played` sent between `from` and `from + frames`. Both count frames on one clock: the
    /// same index is the same moment.
    static func lag(_ played: [Float], _ heard: [Float], rate: Int, from: Int = 0, frames: Int? = nil) -> ProbeLag {
        let frames = frames ?? played.count - from
        let before = Int(-earliestMs / 1000 * Double(rate))
        let span = Int((latestMs - earliestMs) / 1000 * Double(rate))
        var n = 1
        while n < frames + span { n *= 2 }
        var pr = [Double](repeating: 0, count: n)
        var pi = pr
        var hr = pr
        var hi = pr
        for i in 0..<frames where from + i >= 0 && from + i < played.count { pr[i] = Double(played[from + i]) }
        for i in 0..<min(n, frames + span) {
            let at = from - before + i
            if at >= 0, at < heard.count { hr[i] = Double(heard[at]) }
        }
        fft(&pr, &pi, inverse: false)
        fft(&hr, &hi, inverse: false)
        var top = 0.0
        for k in 0..<n { top = max(top, (pr[k] * pr[k] + pi[k] * pi[k]).squareRoot()) }
        guard top > 0 else { return ProbeLag(ms: 0, quality: 0) }
        let low = Int(1500 * Double(n) / Double(rate))
        let high = Int(6500 * Double(n) / Double(rate))
        for k in 0..<n {
            let bin = k <= n / 2 ? k : n - k
            if bin < low || bin > high {
                hr[k] = 0
                hi[k] = 0
                continue
            }
            // The played sound's own colour is taken out, so a loud note never outweighs the mark.
            let flat = (pr[k] * pr[k] + pi[k] * pi[k]).squareRoot() + 0.01 * top
            let re = (hr[k] * pr[k] + hi[k] * pi[k]) / flat
            let im = (hi[k] * pr[k] - hr[k] * pi[k]) / flat
            hr[k] = re
            hi[k] = im
        }
        fft(&hr, &hi, inverse: true)
        var at = 0
        for i in 0..<span where abs(hr[i]) > abs(hr[at]) { at = i }
        let near = Int(0.00375 * Double(rate))
        var next = 0.0
        for i in 0..<span where abs(i - at) > near { next = max(next, abs(hr[i])) }
        guard next > 0 else { return ProbeLag(ms: 0, quality: 0) }
        return ProbeLag(ms: Double(at - before) * 1000 / Double(rate), quality: abs(hr[at]) / next)
    }

    /// The lag again every `seconds`, to see whether it moves during a song.
    static func along(_ played: [Float], _ heard: [Float], rate: Int, from: Int, seconds: Int = 5) -> [ProbeLag] {
        let step = seconds * rate
        return stride(from: from, through: played.count - step, by: step).map { lag(played, heard, rate: rate, from: $0, frames: step) }
    }

    static func median(_ values: [Double]) -> Double? {
        guard !values.isEmpty else { return nil }
        let s = values.sorted()
        return (s[(s.count - 1) / 2] + s[s.count / 2]) / 2
    }

    /// Loudness against the loudest a phone can record: 0 is full, a quiet room is around -60.
    static func decibels(_ samples: [Float], from: Int = 0, until: Int = .max) -> Double {
        let end = min(until, samples.count)
        guard end > from else { return -120 }
        var sum = 0.0
        for i in from..<end { sum += Double(samples[i]) * Double(samples[i]) }
        return sum == 0 ? -120 : max(-120, 10 * log10(sum / Double(end - from)))
    }

    /// The room between the count's sounds: its quietest quarter of a second.
    static func room(_ samples: [Float], rate: Int) -> Double {
        let piece = rate / 4
        let levels = stride(from: 0, through: samples.count - piece, by: piece).map { decibels(samples, from: $0, until: $0 + piece) }
        // Stretches the microphone never filled are not silence.
        return levels.filter { $0 > -120 }.min() ?? -120
    }

    /// Voices laid over `band`, each moved its own `lateMs` earlier; each sample kept inside what a speaker can play.
    static func mix(_ band: [Float], voices: [(samples: [Float], lateMs: Double)], rate: Int, voiceGain: Float = 1) -> [Float] {
        var out = band
        for voice in voices {
            let shift = Int((voice.lateMs * Double(rate) / 1000).rounded())
            for i in out.indices where i + shift >= 0 && i + shift < voice.samples.count { out[i] += voice.samples[i + shift] * voiceGain }
        }
        for i in out.indices { out[i] = min(1, max(-1, out[i])) }
        return out
    }

    /// What to multiply a voice by so it stands beside the band, never past eight times.
    static func voiceGain(_ voice: [Float]) -> Float {
        let db = decibels(voice)
        return db <= -100 ? 1 : Float(min(8, max(1, pow(10, (-20 - db) / 20))))
    }

    /// Where the loudest `frames` of `voice` start, looked for every quarter of a second.
    static func loudest(_ voice: [Float], frames: Int, from: Int, rate: Int) -> Int {
        var best = from
        var top = -200.0
        for at in stride(from: from, through: max(from, voice.count - frames), by: rate / 4) {
            let db = decibels(voice, from: at, until: at + frames)
            if db > top {
                top = db
                best = at
            }
        }
        return best
    }

    private static func fft(_ reals: inout [Double], _ imaginaries: inout [Double], inverse: Bool) {
        let n = reals.count
        let half = max(n / 2, 1)
        let sign = inverse ? 1.0 : -1.0
        let cosines = (0..<half).map { cos(2 * Double.pi * Double($0) / Double(n)) }
        let sines = (0..<half).map { sign * sin(2 * Double.pi * Double($0) / Double(n)) }
        reals.withUnsafeMutableBufferPointer { re in
            imaginaries.withUnsafeMutableBufferPointer { im in
                cosines.withUnsafeBufferPointer { cosine in
                    sines.withUnsafeBufferPointer { sine in
                        var j = 0
                        for i in 1..<max(n, 2) where n > 1 {
                            var bit = n >> 1
                            while j & bit != 0 {
                                j ^= bit
                                bit >>= 1
                            }
                            j ^= bit
                            if i < j {
                                re.swapAt(i, j)
                                im.swapAt(i, j)
                            }
                        }
                        var length = 2
                        while length <= n {
                            let step = n / length
                            let middle = length / 2
                            var start = 0
                            while start < n {
                                for k in 0..<middle {
                                    let a = start + k
                                    let b = a + middle
                                    let wr = cosine[k * step]
                                    let wi = sine[k * step]
                                    let tr = re[b] * wr - im[b] * wi
                                    let ti = re[b] * wi + im[b] * wr
                                    re[b] = re[a] - tr
                                    im[b] = im[a] - ti
                                    re[a] += tr
                                    im[a] += ti
                                }
                                start += length
                            }
                            length *= 2
                        }
                    }
                }
            }
        }
    }
}

/// «¿En cuál vas a tiempo?»: two takes of the same voice, moved by different amounts, and the ear says which one is
/// together with the band. Five answers close in on the lag without the microphone.
struct ProbeEarTest: Equatable {
    enum Answer { case one, two, same }

    static let questions = 5
    static let reach = 180.0
    /// What five answers leave open, to each side.
    static let margin = (reach * pow(0.65, Double(questions))).rounded()

    private(set) var low: Double
    private(set) var high: Double
    let swaps: [Bool]
    private(set) var asked = 0

    init(low: Double, high: Double, swaps: [Bool]) {
        self.low = low
        self.high = high
        self.swaps = swaps
    }

    /// Starts somewhere around `measured`, off by up to 120 ms, so the person cannot just agree with the machine.
    static func around(_ measured: Double) -> ProbeEarTest {
        let start = measured + Double.random(in: -120...120)
        return ProbeEarTest(low: start - reach, high: start + reach, swaps: (0..<questions).map { _ in Bool.random() })
    }

    var done: Bool { asked >= Self.questions }
    var result: Double { (low + high) / 2 }

    /// The lag taken off in 1 and in 2. Which of the two is the smaller changes from question to question.
    var pair: (one: Double, two: Double) {
        let quarter = (high - low) / 4
        return swaps[asked % swaps.count] ? (high - quarter, low + quarter) : (low + quarter, high - quarter)
    }

    mutating func answer(_ answer: Answer) {
        let width = high - low
        let pair = self.pair
        switch answer {
        case .same:
            low += width * 0.175
            high -= width * 0.175
        case .one, .two:
            let smaller = answer == .one ? pair.one < pair.two : pair.two < pair.one
            if smaller { high = low + width * 0.65 } else { low = high - width * 0.65 }
        }
        asked += 1
    }
}

/// What one take next to the microphone said: the count's lag and the lag every few seconds after it.
struct ProbeTake: Equatable, Sendable {
    var count: ProbeLag
    var after: [ProbeLag]

    var heard: [Double] { after.filter(\.heard).map(\.ms) }

    /// What is left out of place after taking the count's lag off.
    var residual: Double? {
        guard count.heard, let middle = ProbeMath.median(heard) else { return nil }
        return middle - count.ms
    }
}

/// One pair of headphones, tested. A step not done yet is nil.
struct ProbeRun: Equatable, Sendable {
    var headphones: String
    var system = ""
    var first: ProbeTake?
    var second: ProbeTake?
    var worn: ProbeLag?
    var room: Double?
    var sung: [ProbeLag] = []
    var earStart: Double?
    var ear: Double?
    var inTime: Bool?

    var tested: Bool { first != nil || worn != nil || !sung.isEmpty || ear != nil }

    /// The lag everything else is compared with: the first take's count, or the second's.
    var measured: Double? { [first?.count, second?.count, worn].compactMap { $0 }.first(where: \.heard)?.ms }

    /// How far apart two layers recorded one after the other end up.
    var between: Double? {
        guard let a = first?.residual, let b = second?.residual else { return nil }
        return abs(a - b)
    }

    /// The same if the second had used the first one's lag, as a saved value would.
    var betweenSaved: Double? {
        guard let first, let a = first.residual, let second, let b = ProbeMath.median(second.heard) else { return nil }
        return abs(b - first.count.ms - a)
    }

    var lines: [String] {
        var out = ["Audífonos: \(headphones)"]
        if let first {
            let again = second.map { " y \(ProbeCopy.lag($0.count))" } ?? ""
            out.append("1. Junto al micrófono: \(ProbeCopy.lag(first.count))\(again)")
            out.append("   Entre las dos capas: \(ProbeCopy.ms(between)). Con el valor guardado: \(ProbeCopy.ms(betweenSaved))")
            let moved = first.heard
            var range = "no se oyó"
            if let least = moved.min(), let most = moved.max() { range = "de \(ProbeCopy.n(least)) a \(ProbeCopy.n(most)) ms" }
            out.append("   Durante un minuto: \(range), oído \(moved.count) de \(first.after.count)")
        }
        if let worn {
            var off = ""
            if worn.heard, first?.count.heard == true, let measured { off = ", a \(ProbeCopy.ms(abs(worn.ms - measured))) del paso 1" }
            out.append("2. Puestos: \(ProbeCopy.lag(worn))\(off). Cuarto \(ProbeCopy.n(room ?? -120)) dB")
        }
        if !sung.isEmpty {
            let answer = inTime.map { $0 ? "Suenan juntas" : "Suenan corridas" } ?? "Sin contestar"
            out.append("3. Cantadas: \(sung.map(ProbeCopy.lag).joined(separator: " y ")). \(answer)")
        }
        if let ear {
            var off = ""
            if let measured {
                off = ", a \(ProbeCopy.ms(abs(ear - measured))) de lo medido (empezó a \(ProbeCopy.ms(earStart.map { abs($0 - measured) })))"
            }
            out.append("4. De oído: \(ProbeCopy.n(ear)) ms (±\(Int(ProbeEarTest.margin)))\(off)")
        }
        if !system.isEmpty { out.append("Teléfono: \(system)") }
        return out
    }
}

enum ProbeCopy {
    static let entry = "Prueba de voces"
    static let entrySubtitle = "Solo la ves tú"

    static func n(_ value: Double) -> String { String(describing: (value * 10).rounded() / 10) }
    static func ms(_ value: Double?) -> String { value.map { "\(n($0)) ms" } ?? "sin dato" }
    static func lag(_ lag: ProbeLag) -> String { lag.heard ? "\(n(lag.ms)) ms (\(n(lag.quality)))" : "no se oyó (\(n(lag.quality)))" }

    /// What «Compartir» sends: one block per pair of headphones.
    static func report(phone: String, earlier: [String] = [], runs: [ProbeRun]) -> String {
        (["Prueba de voces, \(phone)"] + earlier + runs.compactMap(block)).joined(separator: "\n\n")
    }

    /// One pair's lines, or nothing while none of its steps is done.
    static func block(_ run: ProbeRun) -> String? { run.tested ? run.lines.joined(separator: "\n") : nil }
}
