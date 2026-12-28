import Foundation
import Observation
import UIKit

/// The hidden voice test, step by step (docs/VOICE_PROBE.md). The recordings live here, in memory, and go with the
/// screen; only the numbers are kept.
@MainActor
@Observable
final class ProbeController {
    enum Step: Int { case beside = 1, worn, sing, ear }

    /// A take in progress: what to do now changes with the seconds.
    struct Live: Equatable {
        let step: Step
        let since: Date
        let seconds: Double
        /// When the voice comes in, for the sung layers.
        var entersAt: Double?
    }

    enum Phase: Equatable {
        case idle
        case preparing(Step)
        case live(Live)
        case asking(ProbeEarTest)
        case failed(String)
    }

    private(set) var phase: Phase = .idle
    private(set) var headphones: ProbeHeadphones?
    private(set) var run = ProbeRun(headphones: "sin audífonos")
    /// Pairs tested before this one, already in words.
    private(set) var earlier: [String]
    /// 1 or 2: which one of the ear test sounds.
    private(set) var sounding: Int?
    /// Both of a question have been heard.
    private(set) var heardBoth = false
    private(set) var listening = false

    @ObservationIgnored private let audio = ProbeAudio()
    /// One more each time everything stops: what was waiting for something then finds it is late, and does nothing.
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var rate = 48_000
    @ObservationIgnored private var layers: [[Float]] = []
    @ObservationIgnored private var clip: (band: [Float], voice: [Float], from: Int)?
    @ObservationIgnored private var heard: Set<Int> = []
    @ObservationIgnored private let kept: UserDefaults
    private nonisolated static let key = "voiceProbe.earlier"

    init(kept: UserDefaults = .standard) {
        self.kept = kept
        earlier = kept.stringArray(forKey: Self.key) ?? []
        // A call, or headphones that go: the sound stops by itself, and its button with it.
        audio.onCut = { [weak self] in
            self?.sounding = nil
            self?.listening = false
        }
    }

    var busy: Bool {
        switch phase {
        case .preparing, .live: true
        default: false
        }
    }

    var layerCount: Int { layers.count }

    var report: String { ProbeCopy.report(phone: Self.phone, earlier: earlier, runs: [run]) }
    var hasResults: Bool { !earlier.isEmpty || run.tested }

    private static var phone: String {
        var info = utsname()
        uname(&info)
        let model = withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        let app = Bundle.main.infoDictionary
        let version = app?["CFBundleShortVersionString"] as? String ?? "?"
        let build = app?["CFBundleVersion"] as? String ?? "?"
        return "\(model), iOS \(UIDevice.current.systemVersion), Backstage \(version) (\(build))"
    }

    /// Looks at what is connected. Another pair closes the one before and starts its own.
    func look() {
        guard !busy else { return }
        headphones = ProbeHeadphones.current()
    }

    // MARK: The steps

    /// 1. One headphone against the microphone: a minute of band, then a second take, as two layers would be.
    func beside() async {
        await take(.beside) { _ in
            { rate in
                let first = ProbeSound.count(rate) + ProbeSound.band(rate, beats: 72)
                let second = ProbeSound.count(rate) + ProbeSound.band(rate, beats: 12)
                return [first, second]
            }
        } keep: { songs, tapes, rate in
            let from = ProbeSound.beatFrames(rate) * ProbeSound.countBeats
            let takes = zip(songs, tapes).map { song, tape in
                ProbeTake(count: ProbeMath.lag(song, tape, rate: rate, frames: from), after: ProbeMath.along(song, tape, rate: rate, from: from))
            }
            return { controller in
                controller.run.first = takes[0]
                controller.run.second = takes[1]
            }
        }
    }

    /// 2. The headphones worn as for singing: does the count reach the microphone by itself?
    func worn() async {
        await take(.worn) { _ in { rate in [ProbeSound.count(rate)] } } keep: { songs, tapes, rate in
            let lag = ProbeMath.lag(songs[0], tapes[0], rate: rate)
            let room = ProbeMath.room(tapes[0], rate: rate)
            return { controller in
                controller.run.worn = lag
                controller.run.room = room
            }
        }
    }

    private nonisolated static let sungBeats = 28

    /// 3. A sung layer over the band, and over the first layer if there is one.
    func sing() async {
        if layers.count >= 2 { forgetLayers() }
        await take(.sing) { controller in
            // Read once the headphones are known: another pair starts without the layers of the one before.
            let before = controller.layers
            let lates = controller.run.sung.map { controller.late($0) }
            return { rate in
                let band = ProbeSound.band(rate, beats: Self.sungBeats)
                let gain = before.first.map(ProbeMath.voiceGain) ?? 1
                let voices = zip(before, lates).map { (samples: $0, lateMs: $1) }
                return [ProbeSound.count(rate) + ProbeMath.mix(band, voices: voices, rate: rate, voiceGain: gain)]
            }
        } keep: { _, tapes, rate in
            // The count is what was played there, whatever sounded after it.
            let from = ProbeSound.beatFrames(rate) * ProbeSound.countBeats
            let lag = ProbeMath.lag(ProbeSound.count(rate), tapes[0], rate: rate)
            let voice = Array(tapes[0].dropFirst(from))
            return { controller in
                controller.layers.append(voice)
                controller.run.sung.append(lag)
                controller.run.inTime = nil
            }
        }
    }

    func forgetLayers() {
        hush()
        layers = []
        run.sung = []
        run.inTime = nil
    }

    /// The lag to take off a layer: its own count's if it was heard, else what the first step measured.
    private func late(_ lag: ProbeLag) -> Double { lag.heard ? lag.ms : run.measured ?? 0 }

    func listen() async {
        if listening { return hush() }
        guard !busy, !layers.isEmpty, await opened(), let first = layers.first else { return }
        let mine = turn
        let layers = layers
        let lates = run.sung.map { late($0) }
        let rate = rate
        let sound = await Task.detached {
            let band = ProbeSound.band(rate, beats: Self.sungBeats).map { $0 * 0.6 }
            return ProbeMath.mix(band, voices: zip(layers, lates).map { (samples: $0, lateMs: $1) }, rate: rate, voiceGain: ProbeMath.voiceGain(first))
        }.value
        guard mine == turn, !busy else { return }
        do {
            try audio.play(sound, rate: rate, looping: true)
            listening = true
        } catch {
            fail(error)
        }
    }

    func say(inTime: Bool) {
        hush()
        run.inTime = inTime
        save()
    }

    // MARK: 4. The ear

    func startEar() async {
        guard !busy, !layers.isEmpty else { return }
        hush()
        phase = .preparing(.ear)
        guard await opened() else { return }
        // Another pair of headphones has no layer yet.
        guard let voice = layers.first else {
            phase = .idle
            return
        }
        let mine = turn
        let rate = rate
        let cut: (band: [Float], voice: [Float], from: Int) = await Task.detached {
            let beat = ProbeSound.beatFrames(rate)
            let frames = beat * 4
            // From the bar where the voice comes in, on a beat, so it repeats in time.
            let loudest = ProbeMath.loudest(voice, frames: frames, from: beat * 4, rate: rate)
            let from = min(loudest / beat * beat, beat * (Self.sungBeats - 4))
            let band = ProbeSound.band(rate, beats: Self.sungBeats)
            return (Array(band[from..<from + frames]).map { $0 * 0.7 }, voice, from)
        }.value
        guard mine == turn else { return }
        clip = cut
        // With nothing measured, around what Bluetooth usually takes.
        let around = run.measured ?? (headphones?.bluetooth == true ? 180 : 20)
        let test = ProbeEarTest.around(around)
        run.earStart = test.result
        run.ear = nil
        heard = []
        heardBoth = false
        phase = .asking(test)
    }

    func hear(_ which: Int) {
        guard case .asking(let test) = phase, let clip else { return }
        if sounding == which { return hush() }
        let late = which == 1 ? test.pair.one : test.pair.two
        let shift = clip.from + Int((late * Double(rate) / 1000).rounded())
        let cut: [Float] = (0..<clip.band.count).map { i in
            let at = i + shift
            return at >= 0 && at < clip.voice.count ? clip.voice[at] : 0
        }
        let sound = ProbeMath.mix(clip.band, voices: [(samples: cut, lateMs: 0)], rate: rate, voiceGain: ProbeMath.voiceGain(clip.voice))
        do {
            try audio.play(sound, rate: rate, looping: true)
            sounding = which
            heard.insert(which)
            heardBoth = heard.count == 2
        } catch {
            fail(error)
        }
    }

    func answer(_ answer: ProbeEarTest.Answer) {
        guard case .asking(var test) = phase else { return }
        hush()
        test.answer(answer)
        heard = []
        heardBoth = false
        if test.done {
            run.ear = test.result
            save()
            phase = .idle
        } else {
            phase = .asking(test)
        }
    }

    // MARK: The rest

    /// Forgets every number, this phone's earlier pairs too.
    func clear() {
        stop()
        layers = []
        clip = nil
        earlier = []
        run = ProbeRun(headphones: headphones?.label ?? "sin audífonos")
        kept.removeObject(forKey: Self.key)
    }

    /// The screen goes: silence, no recordings, and the pair's numbers join the ones from before.
    func leave() {
        stop()
        close(for: run.headphones)
    }

    /// Whatever was going on ends here. The app going to the background too: the numbers so far are kept.
    func stop() {
        turn += 1
        audio.close()
        sounding = nil
        listening = false
        phase = .idle
        save()
    }

    /// This pair is over; the next one starts with nothing.
    private func close(for next: String) {
        if let block = ProbeCopy.block(run) { earlier.append(block) }
        layers = []
        clip = nil
        run = ProbeRun(headphones: next)
        save()
    }

    /// Writes down every pair, the one in hand too: the app may be closed at any moment.
    private func save() {
        let blocks = earlier + [ProbeCopy.block(run)].compactMap { $0 }
        if !blocks.isEmpty { kept.set(blocks, forKey: Self.key) }
    }

    private func hush() {
        audio.silence()
        sounding = nil
        listening = false
    }

    private func fail(_ error: Error) {
        hush()
        phase = .failed((error as? ProbeFailure ?? .noSound).words)
    }

    /// The microphone allowed, headphones on, and the run of the pair that is on.
    private func opened() async -> Bool {
        let mine = turn
        let allowed = await ProbeAudio.allowed()
        // Left or stopped while the phone asked.
        guard mine == turn else { return false }
        guard allowed else {
            phase = .failed(ProbeFailure.noMicrophone.words)
            return false
        }
        do {
            rate = try audio.open()
        } catch {
            fail(error)
            look()
            return false
        }
        headphones = ProbeHeadphones.current()
        let label = headphones?.label ?? "sin audífonos"
        if label != run.headphones { close(for: label) }
        run.system = audio.system
        return true
    }

    /// Plays and records each song `make` gives, then works out what `keep` writes down. The sums run off the main thread.
    private func take(
        _ step: Step,
        make: @MainActor (ProbeController) -> @Sendable (Int) -> [[Float]],
        keep: @escaping @Sendable ([[Float]], [[Float]], Int) -> @MainActor @Sendable (ProbeController) -> Void
    ) async {
        guard !busy else { return }
        hush()
        phase = .preparing(step)
        guard await opened() else { return }
        let mine = turn
        let rate = rate
        let compose = make(self)
        let songs = await Task.detached { compose(rate) }.value
        guard mine == turn else { return }
        // The phone must not sleep in the middle.
        UIApplication.shared.isIdleTimerDisabled = true
        defer { UIApplication.shared.isIdleTimerDisabled = false }
        do {
            var tapes: [[Float]] = []
            let whole = songs.reduce(0.0) { $0 + Double($1.count) / Double(rate) + ProbeAudio.around }
            let enters = step == .sing ? 0.6 + Double(ProbeSound.beatFrames(rate) * (ProbeSound.countBeats + 4)) / Double(rate) : nil
            phase = .live(Live(step: step, since: Date(), seconds: whole, entersAt: enters))
            for song in songs {
                tapes.append(try await audio.record(song, rate: rate))
                guard mine == turn else { return }
            }
            phase = .preparing(step)
            let recorded = tapes
            let write = await Task.detached { keep(songs, recorded, rate) }.value
            guard mine == turn else { return }
            write(self)
            save()
            phase = .idle
        } catch {
            // Stopped by the person: nothing to say.
            if mine == turn { fail(error) }
        }
    }
}
