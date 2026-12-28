import AVFoundation
import UIKit

/// What is on the person's ears right now.
struct ProbeHeadphones: Equatable {
    var name: String
    var bluetooth: Bool
    /// The phone's own speaker or something that is not worn: the test cannot run on it.
    var worn: Bool

    static func current() -> ProbeHeadphones? {
        guard let output = AVAudioSession.sharedInstance().currentRoute.outputs.first else { return nil }
        let bluetooth = [.bluetoothA2DP, .bluetoothLE, .bluetoothHFP].contains(output.portType)
        let wired = [.headphones, .usbAudio].contains(output.portType)
        return ProbeHeadphones(name: output.portName, bluetooth: bluetooth, worn: bluetooth || wired)
    }

    var label: String { "\(bluetooth ? "Bluetooth" : "cable"), \(name)" }
}

enum ProbeFailure: Error {
    case noMicrophone, noHeadphones, cut, noSound

    var words: String {
        switch self {
        case .noMicrophone: "Backstage no tiene permiso para usar el micrófono. Actívalo en Ajustes."
        case .noHeadphones: "Conecta unos audífonos, con cable o Bluetooth."
        case .cut: "Se cortó el sonido a la mitad. Repite el paso."
        case .noSound: "El teléfono no dejó abrir el audio. Cierra otras apps que lo usen y repite."
        }
    }
}

/// The hidden test's sound: plays a made track in the headphones while the phone's own microphone records, and hands back
/// the recording on the track's clock (the same index is the same moment). Nothing is written to disk.
@MainActor
final class ProbeAudio {
    private var engine: AVAudioEngine?
    private var observers: [NSObjectProtocol] = []
    private var finish: ((Result<Void, ProbeFailure>) -> Void)?
    /// Told when the phone, and not the person, ends the sound.
    var onCut: (() -> Void)?

    /// What a take lasts beyond its song: the silence before it, what is heard after it, and the last buffers.
    nonisolated static let around = lead + tail + 0.3
    private nonisolated static let lead = 0.6
    private nonisolated static let tail = 0.9

    /// How the phone describes itself, for the shared text.
    private(set) var system = ""

    static func allowed() async -> Bool { await AVAudioApplication.requestRecordPermission() }

    /// Takes the phone's sound for the test. The microphone is always the phone's: a headphone's own drops Bluetooth to
    /// the quality of a call.
    func open() throws -> Int {
        let session = AVAudioSession.sharedInstance()
        // `.measurement` turns off what the phone does to a voice in a call. If a headphone refuses it, the plain mode.
        var last: ProbeFailure = .noSound
        for mode in [AVAudioSession.Mode.measurement, .default] {
            do {
                try session.setCategory(.playAndRecord, mode: mode, options: [.allowBluetoothA2DP])
                try? session.setPreferredSampleRate(48_000)
                try? session.setPreferredIOBufferDuration(0.01)
                try session.setActive(true)
            } catch {
                last = .noSound
                continue
            }
            if let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }) { try? session.setPreferredInput(mic) }
            guard ProbeHeadphones.current()?.worn == true else {
                last = .noHeadphones
                continue
            }
            let input = session.currentRoute.inputs.first?.portType == .builtInMic ? "micrófono del teléfono" : "otro micrófono"
            system = "salida \(Self.ms(session.outputLatency)), entrada \(Self.ms(session.inputLatency)), "
                + "bloque \(Self.ms(session.ioBufferDuration)), \(Int(session.sampleRate)) Hz, \(input), modo \(mode == .measurement ? "medición" : "normal")"
            return Int(session.sampleRate)
        }
        close()
        throw last
    }

    private static func ms(_ seconds: TimeInterval) -> String { ProbeCopy.ms(seconds * 1000) }

    /// Plays `song` once and answers with what the microphone heard from its first sample to 0.9 s after its last.
    func record(_ song: [Float], rate: Int) async throws -> [Float] {
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let heardFormat = input.outputFormat(forBus: 0)
        guard heardFormat.sampleRate > 0, heardFormat.channelCount > 0 else { throw ProbeFailure.noSound }
        let tape = ProbeTape()
        Self.listen(on: input, heardFormat, into: tape)
        defer { input.removeTap(onBus: 0) }
        let start = try begin(song, rate: rate, on: engine, looping: false)
        let seconds = Double(song.count) / Double(rate) + Self.tail
        try await wait(Double(song.count) / Double(rate) + Self.around)
        return tape.aligned(to: start, rate: rate, frames: Int(seconds * Double(rate)))
    }

    /// Apart from the main actor: the audio's own queue calls it.
    private nonisolated static func listen(on input: AVAudioInputNode, _ format: AVAudioFormat, into tape: ProbeTape) {
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, when in tape.add(buffer, when) }
    }

    /// Plays `sound`, over and over if `looping`, until `silence()` or its end.
    func play(_ sound: [Float], rate: Int, looping: Bool) throws {
        silence()
        _ = try begin(sound, rate: rate, on: AVAudioEngine(), looping: looping)
    }

    func silence() {
        end(.failure(.cut))
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        engine?.stop()
        engine = nil
    }

    func close() {
        silence()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Starts `sound` at a known instant and answers with it, in the clock's seconds.
    private func begin(_ sound: [Float], rate: Int, on engine: AVAudioEngine, looping: Bool) throws -> Double {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sound.count)),
              let samples = buffer.floatChannelData?[0]
        else { throw ProbeFailure.noSound }
        buffer.frameLength = AVAudioFrameCount(sound.count)
        sound.withUnsafeBufferPointer { from in
            if let base = from.baseAddress { samples.update(from: base, count: from.count) }
        }
        let player = AVAudioPlayerNode()
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        engine.prepare()
        do { try engine.start() } catch { throw ProbeFailure.noSound }
        self.engine = engine
        watch(engine)
        player.scheduleBuffer(buffer, at: nil, options: looping ? .loops : [])
        // A little ahead, so the headphones are already awake when the first sound leaves.
        let start = mach_absolute_time() + AVAudioTime.hostTime(forSeconds: looping ? 0.1 : Self.lead)
        player.play(at: AVAudioTime(hostTime: start))
        return AVAudioTime.seconds(forHostTime: start)
    }

    /// A call, or headphones that come and go: the take is no good.
    private func watch(_ engine: AVAudioEngine) {
        let center = NotificationCenter.default
        let interruption = center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor [weak self] in self?.cut() }
        }
        let output = center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                // A change the engine lived through is not a cut.
                if let self, let engine = self.engine, !engine.isRunning { self.cut() }
            }
        }
        // Headphones that go leave the sound on the phone's own speaker, with the engine still running.
        let before = Self.outputs()
        let route = center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                if let self, self.engine != nil, Self.outputs() != before { self.cut() }
            }
        }
        observers = [interruption, output, route]
    }

    private static func outputs() -> [String] { AVAudioSession.sharedInstance().currentRoute.outputs.map(\.uid) }

    private func cut() {
        silence()
        onCut?()
    }

    /// Waits for the take, or for whatever cuts it.
    private func wait(_ seconds: Double) async throws {
        let mine = engine
        let result: Result<Void, ProbeFailure> = await withCheckedContinuation { done in
            finish = { done.resume(returning: $0) }
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(seconds))
                guard let self, self.engine === mine else { return }
                self.end(.success(()))
            }
        }
        if case .success = result { silence() }
        try result.get()
    }

    private func end(_ result: Result<Void, ProbeFailure>) {
        let done = finish
        finish = nil
        done?(result)
    }
}

/// The microphone's buffers with the instant of each, written from the audio's own queue.
private final class ProbeTape: @unchecked Sendable {
    private struct Piece {
        let at: Double
        let rate: Double
        let samples: [Float]
    }

    private let lock = NSLock()
    private var pieces: [Piece] = []

    func add(_ buffer: AVAudioPCMBuffer, _ when: AVAudioTime) {
        guard when.isHostTimeValid, let data = buffer.floatChannelData?[0] else { return }
        let samples = Array(UnsafeBufferPointer(start: data, count: Int(buffer.frameLength)))
        lock.withLock {
            pieces.append(Piece(at: AVAudioTime.seconds(forHostTime: when.hostTime), rate: buffer.format.sampleRate, samples: samples))
        }
    }

    /// One recording that starts at `start`. Only the first piece's clock counts: the rest follow it sample by sample, so
    /// a clock that wobbles never cuts the sound.
    func aligned(to start: Double, rate: Int, frames: Int) -> [Float] {
        lock.withLock {
            guard let first = pieces.first else { return [] }
            let tape = pieces.flatMap(\.samples)
            var out = [Float](repeating: 0, count: frames)
            let step = first.rate / Double(rate)
            let offset = (start - first.at) * first.rate
            for i in 0..<frames {
                let at = offset + Double(i) * step
                let whole = Int(at.rounded(.down))
                guard whole >= 0, whole + 1 < tape.count else { continue }
                let part = Float(at - Double(whole))
                out[i] = tape[whole] * (1 - part) + tape[whole + 1] * part
            }
            return out
        }
    }
}
