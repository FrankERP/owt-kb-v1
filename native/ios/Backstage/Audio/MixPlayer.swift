import AVFoundation
import MediaPlayer
import Observation
import UIKit

/// The app's one audio player: a rehearsal mix at a time, app-wide, so a mix keeps sounding
/// when its song's page closes, when another app comes forward and when the phone locks —
/// with the lock screen's own controls (the web cannot do any of the three).
///
/// It never holds an address of its own: each play asks `resolve` (the server, with the
/// person's session) where that mix lives, so someone who left Alabanza stops being answered.
@MainActor
@Observable
final class MixPlayer {
    /// What is loaded: which mix of which song, and the words the lock screen shows.
    struct Track: Equatable {
        /// The same mix of the same song, whatever words came with it.
        func isSameMix(as other: Track?) -> Bool {
            other.map { $0.slug == slug && $0.mixKey == mixKey } ?? false
        }

        let slug: String
        let mixKey: String
        /// The song's title.
        let title: String
        /// «Banda completa», «Bajo»…
        let label: String
        let artist: String?
        let cover: String?
        /// The mix's waveform (bar heights, 0–100), for the full player; empty when it has none.
        var bars: [Int] = []
    }

    enum Status: Equatable {
        /// Asking for the address, or buffering.
        case loading
        case playing
        case paused
        /// Could not play; the words say why.
        case failed(String)
    }

    /// `resolve`'s answer. An empty failure means the session ended: nothing to say here.
    enum Source: Equatable {
        case url(URL)
        case failed(String)
    }

    private(set) var track: Track?
    private(set) var status: Status = .paused
    /// Seconds played and the mix's length (0 until the player knows it).
    private(set) var elapsed: Double = 0
    private(set) var duration: Double = 0

    /// How fast it plays, keeping its pitch: kept from one mix to the next until the player closes.
    private(set) var speed: Double = 1
    /// «Repetir una parte»; nil when the mix plays straight through.
    private(set) var loop: MixLoop?

    var progress: Double { duration > 0 ? min(1, max(0, elapsed / duration)) : 0 }

    @ObservationIgnored var resolve: ((_ slug: String, _ mixKey: String) async -> Source)?

    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var rateObservation: NSKeyValueObservation?
    @ObservationIgnored private var itemObservation: NSKeyValueObservation?
    @ObservationIgnored private var endObserver: NSObjectProtocol?
    @ObservationIgnored private var failObserver: NSObjectProtocol?
    /// Bumped on every start and stop: a late answer for an earlier mix is dropped.
    @ObservationIgnored private var generation = 0
    /// True from the moment a mix's audio is handed to the player until the next start or stop:
    /// what the player reports in between belongs to the loaded mix.
    @ObservationIgnored private var hasItem = false
    @ObservationIgnored private var commandsReady = false
    /// The audio session's interruption and route observers (Fable review 2026-12-23), added once.
    @ObservationIgnored private var sessionObservers: [NSObjectProtocol] = []
    /// The person wants the mix sounding: set by a play, cleared by their pause, a stop or the mix's end. A call or
    /// an alarm pauses the player without clearing it, so its end may resume; it never starts a mix left paused.
    @ObservationIgnored private var wantsToPlay = false
    @ObservationIgnored private var artwork: MPMediaItemArtwork?

    init() {}

    /// A player frozen in a state, for a drawing test. It plays nothing.
    static func fixture(
        track: Track, status: Status, elapsed: Double, duration: Double, speed: Double = 1, loop: MixLoop? = nil
    ) -> MixPlayer {
        let player = MixPlayer()
        player.speed = speed
        player.loop = loop
        player.track = track
        player.status = status
        player.elapsed = elapsed
        player.duration = duration
        return player
    }

    // MARK: What a tap does

    /// The row's one control: play this mix, or pause and resume it when it is the loaded one.
    func toggle(_ wanted: Track) {
        guard wanted.isSameMix(as: track) else {
            start(wanted)
            return
        }
        switch status {
        case .playing: pause()
        case .paused: resume()
        // Still asking where the mix lives: the tap takes it back. Buffering mid-song on a weak
        // signal: the tap is a pause, and the place in the mix is kept.
        case .loading: if hasItem { pause() } else { stop() }
        case .failed: start(wanted)
        }
    }

    func pause() {
        wantsToPlay = false
        player?.pause()
    }

    func resume() {
        guard track != nil, hasItem, let player else { return }
        wantsToPlay = true
        activateSession()
        player.play()
    }

    /// Moves the playhead to a fraction of the mix.
    func seek(toFraction fraction: Double) {
        guard duration > 0 else { return }
        seek(toSeconds: min(1, max(0, fraction)) * duration)
    }

    /// The person's own move, which ends a part when it leaves it.
    func seek(toSeconds seconds: Double) {
        guard duration > 0, seconds.isFinite else { return }
        let target = min(max(0, seconds), duration)
        if let loop, !loop.survives(seekTo: target) { self.loop = nil }
        move(to: target)
    }

    private func move(to target: Double) {
        elapsed = target
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        publishNowPlaying()
    }

    // MARK: Practising: slower, and again

    func setSpeed(_ wanted: Double) {
        speed = wanted
        guard let player else { return }
        // What the next `play()` uses; the rate itself only while it sounds, because setting it starts a paused mix.
        player.defaultRate = Float(wanted)
        if player.timeControlStatus != .paused { player.rate = Float(wanted) }
        publishNowPlaying()
    }

    /// The first call marks where the part starts, the second where it ends, and starts repeating it.
    func markLoop() {
        guard track != nil else { return }
        // The player's own clock: `elapsed` is up to a quarter of a second behind the finger.
        let heard = hasItem ? player?.currentTime().seconds : nil
        let marked = MixLoop.marking(loop, at: heard.flatMap { $0.isFinite ? $0 : nil } ?? elapsed)
        loop = marked
        if marked.end != nil { move(to: marked.start) }
    }

    func clearLoop() { loop = nil }

    /// Ends the session: nothing loaded, nothing on the lock screen.
    func stop() {
        generation += 1
        hasItem = false
        wantsToPlay = false
        player?.pause()
        clearItem()
        player?.replaceCurrentItem(with: nil)
        track = nil
        status = .paused
        elapsed = 0
        duration = 0
        artwork = nil
        loop = nil
        speed = 1
        player?.defaultRate = 1
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        SoundSession.release(.mix)
    }

    // MARK: Loading a mix

    private func start(_ wanted: Track) {
        generation += 1
        let mine = generation
        hasItem = false
        player?.pause()
        clearItem()
        player?.replaceCurrentItem(with: nil)
        track = wanted
        status = .loading
        elapsed = 0
        duration = 0
        artwork = nil
        // A part belongs to the mix it was marked in.
        loop = nil
        publishNowPlaying()
        Task { [weak self] in
            guard let self else { return }
            let source = await self.resolve?(wanted.slug, wanted.mixKey) ?? .failed("No se pudo reproducir esta mezcla.")
            guard mine == self.generation else { return }
            switch source {
            case .url(let url):
                self.begin(url, generation: mine)
            case .failed(let message):
                if message.isEmpty {
                    self.stop()
                } else {
                    self.status = .failed(message)
                }
            }
        }
        loadArtwork(for: wanted, generation: mine)
    }

    private func begin(_ url: URL, generation mine: Int) {
        activateSession()
        registerCommands()
        observeSession()
        let player = self.player ?? makePlayer()
        let item = AVPlayerItem(url: url)
        // Slowed down in its own key, with the algorithm made for music.
        item.audioTimePitchAlgorithm = .spectral
        player.defaultRate = Float(speed)
        itemObservation = item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            let failed = item.status == .failed
            let seconds = item.status == .readyToPlay ? item.duration.seconds : 0
            Task { @MainActor [weak self] in
                self?.itemChanged(failed: failed, seconds: seconds, generation: mine)
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.finished(generation: mine)
            }
        }
        failObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.itemChanged(failed: true, seconds: 0, generation: mine)
            }
        }
        player.replaceCurrentItem(with: item)
        hasItem = true
        wantsToPlay = true
        player.play()
    }

    private func makePlayer() -> AVPlayer {
        let player = AVPlayer()
        self.player = player
        rateObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
            let value = player.timeControlStatus
            Task { @MainActor [weak self] in
                self?.playerChanged(value)
            }
        }
        timeObserver = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main
        ) { [weak self] time in
            let seconds = time.seconds
            Task { @MainActor [weak self] in
                self?.tick(seconds)
            }
        }
        return player
    }

    private func clearItem() {
        itemObservation?.invalidate()
        itemObservation = nil
        if let endObserver {
            NotificationCenter.default.removeObserver(endObserver)
        }
        endObserver = nil
        if let failObserver {
            NotificationCenter.default.removeObserver(failObserver)
        }
        failObserver = nil
    }

    // MARK: What the player reports

    private func playerChanged(_ value: AVPlayer.TimeControlStatus) {
        guard track != nil, hasItem else { return }
        if case .failed = status { return }
        switch value {
        case .playing: status = .playing
        case .paused: status = .paused
        case .waitingToPlayAtSpecifiedRate: status = .loading
        @unknown default: break
        }
        publishNowPlaying()
    }

    private func itemChanged(failed: Bool, seconds: Double, generation mine: Int) {
        guard mine == generation else { return }
        if failed {
            player?.pause()
            status = .failed("No se pudo reproducir esta mezcla. Revisa tu conexión.")
            return
        }
        if seconds.isFinite, seconds > 0 {
            duration = seconds
            publishNowPlaying()
        }
    }

    private func tick(_ seconds: Double) {
        guard track != nil, hasItem, seconds.isFinite, seconds >= 0 else { return }
        if case .failed = status { return }
        elapsed = duration > 0 ? min(seconds, duration) : seconds
        if duration == 0, let length = player?.currentItem?.duration.seconds, length.isFinite, length > 0 {
            duration = length
            publishNowPlaying()
        }
        // Four times a second: a phrase comes back within a beat or so, close enough to play along with.
        if let loop, status == .playing, loop.wraps(at: elapsed) { move(to: loop.start) }
    }

    /// The mix ran out: back to its start, paused, still loaded. A part marked up to the very end goes round again.
    private func finished(generation mine: Int) {
        guard mine == generation, let player else { return }
        if let loop, loop.end != nil {
            move(to: loop.start)
            player.play()
            return
        }
        wantsToPlay = false
        player.pause()
        player.seek(to: .zero)
        elapsed = 0
        status = .paused
        publishNowPlaying()
    }

    // MARK: The phone's side: the audio session, the lock screen

    private func activateSession() {
        SoundSession.mixSounds = { [weak self] in
            guard let self, let player = self.player else { return false }
            return player.timeControlStatus != .paused
        }
        SoundSession.hold(.mix)
    }

    // MARK: Interruptions and headphones (Fable review 2026-12-23)

    /// What an interruption's notification asks of the player.
    enum InterruptionAction: Equatable {
        /// It began: the system already stopped the sound, and the state must say so.
        case pause
        /// It ended with `.shouldResume`, and the person wanted the mix sounding.
        case resume
        /// It ended without leave to resume (or the mix was not playing): stay paused until the person plays.
        case stayPaused
        /// Nothing this build can read.
        case ignore
    }

    /// A call never starts a mix left paused: `.ended` resumes only with `.shouldResume` AND `wantedPlaying`.
    nonisolated static func interruptionAction(typeRaw: UInt?, optionsRaw: UInt?, wantedPlaying: Bool) -> InterruptionAction {
        guard let typeRaw, let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return .ignore }
        switch type {
        case .began:
            return .pause
        case .ended:
            let options = AVAudioSession.InterruptionOptions(rawValue: optionsRaw ?? 0)
            return options.contains(.shouldResume) && wantedPlaying ? .resume : .stayPaused
        @unknown default:
            return .ignore
        }
    }

    /// Headphones (wired, Bluetooth, AirPlay) went away: pause, so the mix does not start sounding from the phone's
    /// speaker in the middle of a service.
    nonisolated static func routeChangePauses(reasonRaw: UInt?, previousOutputs: [AVAudioSession.Port]) -> Bool {
        guard let reasonRaw, AVAudioSession.RouteChangeReason(rawValue: reasonRaw) == .oldDeviceUnavailable else { return false }
        let personal: Set<AVAudioSession.Port> = [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .airPlay, .usbAudio]
        return previousOutputs.contains { personal.contains($0) }
    }

    private func observeSession() {
        guard sessionObservers.isEmpty else { return }
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        let interruption = center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
            let typeRaw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let optionsRaw = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            Task { @MainActor [weak self] in self?.interrupted(typeRaw: typeRaw, optionsRaw: optionsRaw) }
        }
        let route = center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
            let reasonRaw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            let previous = note.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
            let outputs = previous?.outputs.map(\.portType) ?? []
            Task { @MainActor [weak self] in self?.routeChanged(reasonRaw: reasonRaw, previousOutputs: outputs) }
        }
        sessionObservers = [interruption, route]
    }

    private func interrupted(typeRaw: UInt?, optionsRaw: UInt?) {
        guard track != nil, hasItem else { return }
        switch Self.interruptionAction(typeRaw: typeRaw, optionsRaw: optionsRaw, wantedPlaying: wantsToPlay) {
        case .pause:
            // The player's pause alone: `wantsToPlay` stays, so the interruption's end can resume.
            player?.pause()
        case .resume:
            resume()
        case .stayPaused:
            wantsToPlay = false
        case .ignore:
            break
        }
    }

    private func routeChanged(reasonRaw: UInt?, previousOutputs: [AVAudioSession.Port]) {
        guard track != nil, hasItem, Self.routeChangePauses(reasonRaw: reasonRaw, previousOutputs: previousOutputs) else { return }
        pause()
    }

    private func registerCommands() {
        guard !commandsReady else { return }
        commandsReady = true
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.resume() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.pause() }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.status == .playing { self.pause() } else { self.resume() }
            }
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
            Task { @MainActor [weak self] in self?.seek(toSeconds: position) }
            return .success
        }
        center.skipBackwardCommand.preferredIntervals = [15]
        center.skipBackwardCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.seek(toSeconds: self.elapsed - 15)
            }
            return .success
        }
        center.skipForwardCommand.preferredIntervals = [15]
        center.skipForwardCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.seek(toSeconds: self.elapsed + 15)
            }
            return .success
        }
    }

    private func publishNowPlaying() {
        guard let track else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: track.title,
            MPMediaItemPropertyArtist: track.label,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: status == .playing ? speed : 0.0,
        ]
        if let artist = track.artist { info[MPMediaItemPropertyAlbumTitle] = artist }
        if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func loadArtwork(for wanted: Track, generation mine: Int) {
        guard let address = wanted.cover, let url = URL(string: address) else { return }
        Task { [weak self] in
            guard let image = await ImageStore.shared.image(for: url) else { return }
            guard let self, mine == self.generation else { return }
            self.artwork = Self.makeArtwork(image)
            self.publishNowPlaying()
        }
    }

    /// Apart from the main actor on purpose: the system asks for the picture on a queue of its own.
    private nonisolated static func makeArtwork(_ image: UIImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }
}
