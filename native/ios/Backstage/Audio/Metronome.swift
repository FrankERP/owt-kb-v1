import AVFoundation
// Named for the Mac: there `AVFoundation` does not bring `UnsafeMutableAudioBufferListPointer` along.
import CoreAudio
import Observation

/// Who is using the phone's one audio session: a rehearsal mix, the click, or both at once (they sound together). The
/// session closes, and gives other apps their sound back, only when the last one leaves.
@MainActor
enum SoundSession {
    enum Holder { case mix, click }

    private(set) static var holders: Set<Holder> = []

    /// Whether a mix is being heard, answered by the player itself.
    static var mixSounds: @MainActor () -> Bool = { false }

    /// The click sounds over whatever the phone was playing (a song from another app to practise to); a mix takes the
    /// phone for itself, as it always has. A mix left paused has no say: it would cut the other app for nothing.
    nonisolated static func options(for holder: Holder, mixSounds: Bool) -> AVAudioSession.CategoryOptions {
        holder == .mix || mixSounds ? [] : .mixWithOthers
    }

    static func hold(_ holder: Holder) {
        holders.insert(holder)
        let session = AVAudioSession.sharedInstance()
        // `.playback`: sounds with the ring switch on silent and with the screen locked.
        try? session.setCategory(.playback, mode: .default, options: options(for: holder, mixSounds: mixSounds()))
        try? session.setActive(true)
    }

    static func release(_ holder: Holder) {
        guard holders.remove(holder) != nil, holders.isEmpty else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// The click under a song's tempo pill. One for the whole app: a pill that starts takes it from whichever had it, so
/// two tempos never sound together. The beat is worked out sample by sample from the audio hardware's own count
/// (`ClickTrack`): there is no timer to drift and nothing booked ahead to silence.
@MainActor
@Observable
final class Metronome {
    static let shared = Metronome()

    struct Beat: Equatable {
        /// The pill that started it.
        let owner: UUID
        let bpm: Int
        /// When the first beat is heard: what the pill's ring is drawn from.
        let since: Date
    }

    private(set) var beat: Beat?

    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    init() {}

    func start(owner: UUID, bpm: Int, beatsPerBar: Int) {
        stop()
        SoundSession.hold(.click)
        guard let engine = Self.engine(bpm: bpm, beatsPerBar: beatsPerBar), (try? engine.start()) != nil else {
            SoundSession.release(.click)
            return
        }
        self.engine = engine
        beat = Beat(
            owner: owner,
            bpm: bpm,
            since: Date().addingTimeInterval(ClickTrack.lead + AVAudioSession.sharedInstance().outputLatency)
        )
        observe(engine)
    }

    /// The pill's own stop: one that already lost the click to another never silences the new one.
    func stop(owner: UUID) {
        if beat?.owner == owner { stop() }
    }

    func stop() {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        engine?.stop()
        engine = nil
        beat = nil
        SoundSession.release(.click)
    }

    /// A call, an alarm, or the sound moving to another output (headphones pulled out in a service): the sound is
    /// gone, and the pill must say so. Nothing starts it again by itself.
    private func observe(_ engine: AVAudioEngine) {
        let center = NotificationCenter.default
        let interruption = center.addObserver(
            forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: .main
        ) { [weak self] note in
            let typeRaw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard typeRaw == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor [weak self] in self?.stop() }
        }
        let output = center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                // A change the engine lived through is not a stop, nor one that belonged to an engine already replaced.
                if let self, let engine = self.engine, !engine.isRunning { self.stop() }
            }
        }
        observers = [interruption, output]
    }

    // MARK: The audio thread's half, apart from the main actor

    private nonisolated static func engine(bpm: Int, beatsPerBar: Int) -> AVAudioEngine? {
        let engine = AVAudioEngine()
        let sampleRate = engine.outputNode.outputFormat(forBus: 0).sampleRate
        guard sampleRate > 0, let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1) else { return nil }
        let click = ClickTrack(bpm: bpm, beatsPerBar: beatsPerBar, sampleRate: sampleRate)
        let played = PlayedFrames()
        let node = AVAudioSourceNode(format: format) { _, _, frameCount, bufferList in
            let frames = Int(frameCount)
            for buffer in UnsafeMutableAudioBufferListPointer(bufferList) {
                guard let out = buffer.mData?.assumingMemoryBound(to: Float.self) else { continue }
                for frame in 0..<frames { out[frame] = click.sample(at: played.count + frame) }
            }
            played.count += frames
            return noErr
        }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        return engine
    }

    /// The samples already handed over. Only the audio thread touches it once the engine runs.
    private final class PlayedFrames: @unchecked Sendable {
        var count = 0
    }
}
