import Foundation

// Practising a song: the click's tempo, the words that scroll by themselves and the part of a mix that repeats. The
// numbers are the web's (app/utils/practice.ts, app/components/song/metronome.ts, app/context/PlayerContext.tsx).

enum Practice {
    /// For a song nobody wrote a tempo on.
    static let standardBpm = 80
    static let beatsPerLine = 8
    /// Points a second: slower does not look like moving, faster cannot be read.
    static let slowest = 8.0
    static let fastest = 160.0

    static func secondsPerBeat(_ bpm: Int?) -> Double {
        60 / Double(bpm.flatMap { $0 > 0 ? $0 : nil } ?? standardBpm)
    }

    /// How far a beat is, 0 on it and 1 just before the next, `seconds` after the first one. 1 before it.
    static func beatProgress(at seconds: Double, bpm: Int?) -> Double {
        guard seconds >= 0 else { return 1 }
        let beats = seconds / secondsPerBeat(bpm)
        return beats - beats.rounded(.down)
    }

    /// The upper number of «4/4», «6/8» or «3/4»; 4 for anything else.
    static func beatsPerBar(_ timeSig: String?) -> Int {
        let upper = (timeSig ?? "").components(separatedBy: "/")[0].trimmingCharacters(in: .whitespaces)
        guard let beats = Int(upper), beats > 0 else { return 4 }
        return beats
    }

    /// Lines somebody sings: no headings, no blanks.
    static func lyricLines(_ lines: [ChartLine]) -> Int {
        lines.filter { line in
            switch line {
            case .text, .chords: true
            case .heading, .blank: false
            }
        }.count
    }

    /// How fast words `height` tall go by, at eight beats a line.
    static func autoscrollSpeed(height: Double, lines: Int, bpm: Int?) -> Double {
        let seconds = Double(lines * beatsPerLine) * secondsPerBeat(bpm)
        return min(fastest, max(slowest, seconds > 0 ? height / seconds : 0))
    }

    /// The autoscroll bar's speeds, as multiples of the song's own tempo.
    static let autoscrollRates: [Double] = [0.5, 0.75, 1, 1.25, 1.5, 2]

    /// One step faster (1) or slower (-1); nil at the ends.
    static func autoscrollRate(from current: Double, by step: Int) -> Double? {
        let at = (autoscrollRates.firstIndex(of: current) ?? 2) + step
        return autoscrollRates.indices.contains(at) ? autoscrollRates[at] : nil
    }

    /// A mix's speeds. Below half, a stretched voice stops being one.
    static let mixSpeeds: [Double] = [1, 0.75, 0.5]

    static func nextMixSpeed(after current: Double) -> Double {
        mixSpeeds[((mixSpeeds.firstIndex(of: current) ?? -1) + 1) % mixSpeeds.count]
    }

    /// «0.75×», the same on a phone in any language.
    static func times(_ rate: Double) -> String { String(format: "%g", rate) + "×" }
}

/// The metronome's sound, as a function of the sample being played: the audio hardware's own count is the clock, so a
/// beat cannot drift, arrive late or pile up on another.
struct ClickTrack: Equatable, Sendable {
    let bpm: Int
    let beatsPerBar: Int
    let sampleRate: Double

    /// The first beat waits this long, so its attack is never lost while the audio starts.
    static let lead = 0.05
    static let accentHz = 1_000.0
    static let beatHz = 800.0
    static let length = 0.03
    private static let gain = 0.5
    private static let silence = 0.0001

    private var framesPerBeat: Double { Practice.secondsPerBeat(bpm) * sampleRate }

    /// The sample a beat starts on, counted from the first beat of all so nothing adds up.
    func onset(ofBeat beat: Int) -> Int {
        Int((Self.lead * sampleRate).rounded()) + Int((Double(beat) * framesPerBeat).rounded(.up))
    }

    /// The beat sounding (or fading) at a sample; nil before the first.
    func beat(at frame: Int) -> Int? {
        let since = frame - onset(ofBeat: 0)
        return since < 0 ? nil : Int(Double(since) / framesPerBeat)
    }

    func isAccent(beat: Int) -> Bool { beat % beatsPerBar == 0 }

    /// A short sine, higher on the first beat of the bar, that fades to nothing.
    func sample(at frame: Int) -> Float {
        guard let beat = beat(at: frame) else { return 0 }
        let time = Double(frame - onset(ofBeat: beat)) / sampleRate
        guard time >= 0, time < Self.length else { return 0 }
        let level = Self.gain * pow(Self.silence / Self.gain, time / Self.length)
        let pitch = isAccent(beat: beat) ? Self.accentHz : Self.beatHz
        return Float(level * sin(2 * .pi * pitch * time))
    }
}

/// A part of a mix played over and over, in seconds. `end` is nil while only its start is marked.
struct MixLoop: Equatable, Sendable {
    let start: Double
    var end: Double?

    /// Shorter than this a part is a double tap, not a phrase.
    static let shortest = 1.0

    /// «Repetir una parte» tapped at `now`: the first tap marks where the part starts, the second where it ends. Marked
    /// backwards the two ends change places; a part too short leaves the first mark waiting.
    static func marking(_ loop: MixLoop?, at now: Double) -> MixLoop {
        guard let loop, loop.end == nil else { return MixLoop(start: now) }
        let (start, end) = (min(loop.start, now), max(loop.start, now))
        return end - start < shortest ? loop : MixLoop(start: start, end: end)
    }

    /// Going somewhere else on purpose ends a whole part; staying inside it does not. With one end marked every move is
    /// the search for the other, and it may well be earlier.
    func survives(seekTo seconds: Double) -> Bool {
        guard let end else { return true }
        return seconds >= start - 0.5 && seconds < end
    }

    /// The mix reached the part's end and goes back to where it starts.
    func wraps(at seconds: Double) -> Bool { end.map { seconds >= $0 } ?? false }
}
