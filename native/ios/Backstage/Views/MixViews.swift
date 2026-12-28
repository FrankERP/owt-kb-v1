import SwiftUI
import UIKit

// The rehearsal mixes on a song's page (the web's `RehearsalPlayer`): the whole band and each
// instrument on its own, in the server's order. What the phone adds: the person's own
// instrument first and the rest folded away, a mix that keeps sounding once the page closes,
// and the bar that follows it around the app.

// MARK: The section

struct MixSection: View {
    let detail: SongDetail
    /// The service's key, when the song was opened from a setlist: its mixes come first when there are any in it.
    var playKey: String?
    /// Optional: a drawing test hosts the page with no player, and the rows draw at rest.
    @Environment(MixPlayer.self) private var player: MixPlayer?
    /// The key the person picked; nil = the service's, or the song's own.
    @State private var pickedTone: String?
    @State private var showingAll = false

    var body: some View {
        let tones = Mixes.tones(detail.mixes)
        let wantedKey = pickedTone ?? Mixes.openingKey(detail.mixes, playKey: playKey, songKey: detail.song.key)
        let selection = Mixes.forKey(detail.mixes, key: wantedKey)
        let groups = Mixes.groups(selection.mixes)
        let highlighted = Mixes.preselected(selection.mixes, family: detail.preferredFamily)
        // What shows before «Ver todas»: the whole band and the person's own instrument.
        let featured = groups.filter { $0.family == "full" || $0.family == detail.preferredFamily }
        let folded = featured.isEmpty ? [] : groups.filter { group in !featured.contains(group) }
        let foldedCount = folded.reduce(0) { $0 + $1.mixes.count }
        // A mix playing from the folded part opens it: its row must be on screen.
        let playingFolded = folded.contains { group in group.mixes.contains { isLoaded($0) } }
        let open = showingAll || playingFolded
        let shown = featured.isEmpty || open ? groups : featured

        VStack(alignment: .leading, spacing: 16) {
            SongSectionTitle(text: "Ensayo", symbol: "waveform")
            if tones.count > 1, let tone = selection.tone {
                TonePicker(tones: tones, tone: tone, missing: selection.exact ? nil : wantedKey) { picked in
                    withAnimation(Motion.slide) { pickedTone = picked }
                }
            } else if !selection.exact, let tone = selection.tone, let wanted = detail.song.key {
                // One key only, and not the song's: say so, there is nothing to pick.
                Text("No hay mezcla en \(Transpose.shown(wanted)). Se muestra \(Transpose.shown(tone)).")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            ForEach(shown) { group in
                VStack(alignment: .leading, spacing: 2) {
                    // «Banda completa» is its own row's name: a title over it would say it twice.
                    if groups.count > 1, group.family != "full" {
                        Text(group.label)
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                            .padding(.bottom, 4)
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(Array(group.mixes.enumerated()), id: \.element.id) { index, mix in
                        if index > 0 {
                            Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1)
                        }
                        MixRow(mix: mix, track: detail.track(for: mix), mine: mix == highlighted, player: player)
                    }
                }
            }
            if !folded.isEmpty, !playingFolded {
                Button {
                    withAnimation(Motion.slide) { showingAll.toggle() }
                } label: {
                    HStack(spacing: 8) {
                        Text(showingAll ? "Ver menos" : "Ver todas las pistas (\(foldedCount) más)")
                            .font(.bsBody(15, .semibold))
                        Image(systemName: "chevron.down")
                            .font(.system(size: 12, weight: .semibold))
                            .rotationEffect(.degrees(showingAll ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(BS.accent)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
            }
        }
    }

    private func isLoaded(_ mix: SongMix) -> Bool {
        guard let loaded = player?.track else { return false }
        return loaded.slug == detail.song.slug && loaded.mixKey == mix.key
    }
}

extension SongDetail {
    func track(for mix: SongMix) -> MixPlayer.Track {
        MixPlayer.Track(
            slug: song.slug,
            mixKey: mix.key,
            title: song.title,
            label: mix.label,
            artist: song.artist,
            cover: song.coverLarge ?? song.cover,
            bars: mix.bars,
            tone: mix.tone
        )
    }

    /// The mix a song plays with one tap: the person's instrument, else the whole band, in the key it is opened in.
    func offeredMix(playKey: String?) -> SongMix? {
        let key = Mixes.openingKey(mixes, playKey: playKey, songKey: song.key)
        return Mixes.preselected(Mixes.forKey(mixes, key: key).mixes, family: preferredFamily)
    }
}

/// Play at the end of the page's head: the sound is one tap away, because the words now come before the mixes. While
/// any mix of this song is loaded, whichever row it came from, this is its pause.
struct SongPlayButton: View {
    @Environment(MixPlayer.self) private var player: MixPlayer?
    let detail: SongDetail
    let playKey: String?
    /// The finger's: the mix also stops at its end, for a call or from the lock screen, and none of those is a tap.
    @State private var taps = 0

    var body: some View {
        let loaded = player?.track?.slug == detail.song.slug ? player?.track : nil
        if let track = loaded ?? detail.offeredMix(playKey: playKey).map({ detail.track(for: $0) }) {
            let status = loaded == nil ? nil : player?.status
            Button {
                taps += 1
                player?.toggle(track)
            } label: {
                PlayGlyph(status: status ?? .paused)
                    .contentShape(Circle())
            }
            .buttonStyle(CardPressStyle())
            .accessibilityLabel("\(status == .playing || status == .loading ? "Pausar" : "Reproducir") \(track.label)")
            .haptic(.toggle, trigger: taps)
        }
    }
}

/// The keys the song has mixes in. Rose, because it is a musical key (ADR-0071).
private struct TonePicker: View {
    let tones: [String]
    let tone: String
    /// The key that has no mix, when another one stands in for it.
    let missing: String?
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(missing.map { "No hay mezcla en \(Transpose.shown($0)). Se muestra \(Transpose.shown(tone))." } ?? "Mezclas en")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
            HStack(spacing: 8) {
                ForEach(tones, id: \.self) { option in
                    let on = option == tone
                    Button {
                        pick(option)
                    } label: {
                        Text(Transpose.shown(option))
                            .font(.bsLabel(15))
                            .foregroundStyle(on ? BS.key : BS.inkMuted)
                            .padding(.horizontal, 14)
                            .frame(minWidth: 48, minHeight: 36)
                            .background(Capsule().fill(on ? BS.key.opacity(0.14) : Color.clear))
                            .overlay(Capsule().strokeBorder(on ? BS.key.opacity(0.45) : BS.ink.opacity(0.16), lineWidth: 1))
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("Tono \(Transpose.spoken(option))")
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }
}

// MARK: A mix

struct MixRow: View {
    let mix: SongMix
    let track: MixPlayer.Track
    /// The mix the page offers first: the person's instrument, named in the accent.
    let mine: Bool
    let player: MixPlayer?
    @State private var taps = 0

    var body: some View {
        let status: MixPlayer.Status? = track.isSameMix(as: player?.track) ? player?.status : nil
        let playing = status == .playing
        VStack(alignment: .leading, spacing: 10) {
            Button {
                taps += 1
                player?.toggle(track)
            } label: {
                HStack(spacing: 14) {
                    PlayGlyph(status: status)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(mix.label)
                            .font(.bsBody(17, .semibold))
                            .foregroundStyle(mine ? BS.accent : BS.ink)
                            .lineLimit(1)
                        caption(status)
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel("\(playing || status == .loading ? "Pausar" : "Reproducir") \(mix.label)")
            .haptic(.toggle, trigger: taps)
            if let player, let status, !isFailure(status) {
                VStack(alignment: .leading, spacing: 4) {
                    MixScrubber(bars: mix.bars, player: player)
                    MixPractice(player: player)
                }
                .transition(.opacity)
            }
        }
        .padding(.vertical, 6)
        .animation(Motion.move, value: status)
    }

    @ViewBuilder
    private func caption(_ status: MixPlayer.Status?) -> some View {
        if case .failed(let message) = status {
            Text(message)
                .font(.bsBody(14))
                .foregroundStyle(BS.warning)
                .fixedSize(horizontal: false, vertical: true)
        } else if let player, status != nil {
            MixClock(tone: mix.tone, player: player)
        } else if let tone = mix.tone {
            Text(Transpose.shown(tone))
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
        }
    }

    private func isFailure(_ status: MixPlayer.Status) -> Bool {
        if case .failed = status { return true }
        return false
    }
}

/// «G · 0:42 / 4:10». Its own view, so only these words redraw as the mix plays.
private struct MixClock: View {
    let tone: String?
    let player: MixPlayer

    var body: some View {
        let clock = player.duration > 0
            ? "\(Mixes.clock(player.elapsed)) / \(Mixes.clock(player.duration))"
            : Mixes.clock(player.elapsed)
        Text([tone.map { Transpose.shown($0) }, clock].compactMap { $0 }.joined(separator: " · "))
            .font(.bsBody(14))
            .monospacedDigit()
            .foregroundStyle(BS.inkMuted)
    }
}

/// The row's control: an open circle at rest, filled for the mix that is loaded. The triangle turns into the two bars with
/// the system's own change of symbol, which Reduce Motion stills.
private struct PlayGlyph: View {
    let status: MixPlayer.Status?
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            Circle().fill(status == nil ? BS.ink.opacity(0.08) : BS.brand)
                .overlay(Circle().strokeBorder(status == nil ? .clear : BS.brandEdge, lineWidth: 1))
            if case .loading? = status {
                ProgressView().tint(BS.onBrand)
            } else {
                let playing = status == .playing
                Image(systemName: playing ? "pause.fill" : "play.fill")
                    .font(.system(size: size * 0.36, weight: .semibold))
                    .foregroundStyle(status == nil ? BS.ink : BS.onBrand)
                    .contentTransition(.symbolEffect(.replace))
                    .animation(Motion.fade, value: playing)
                    .offset(x: playing ? 0 : size * 0.03)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// How a part is learned: slower, in its own key, and again. «Repetir una parte» is two taps on the music itself, one
/// where the part starts and one where it ends: on a phone a part is found by ear, not by dragging two handles.
struct MixPractice: View {
    let player: MixPlayer

    var body: some View {
        let speed = player.speed
        let loop = player.loop
        let repeating = loop?.end != nil
        FlowLayout(spacing: 8, lineSpacing: 0) {
            Button {
                player.setSpeed(Practice.nextMixSpeed(after: speed))
            } label: {
                pill(Practice.times(speed), on: speed != 1)
                    .monospacedDigit()
            }
            .accessibilityLabel("Velocidad \(Practice.times(speed))")
            .accessibilityHint("Toca para cambiarla")
            Button {
                if repeating { player.clearLoop() } else { player.markLoop() }
            } label: {
                pill(words(loop), symbol: repeating ? nil : "repeat", closes: repeating, on: loop != nil)
            }
            .accessibilityHint(repeating ? "Toca para dejar de repetir" : "")
            if loop != nil, !repeating {
                Button { player.clearLoop() } label: { pill("Cancelar", on: false) }
            }
        }
        .buttonStyle(PressStyle())
        .haptic(.pick, trigger: speed)
        .haptic(.toggle, trigger: loop)
    }

    private func words(_ loop: MixLoop?) -> String {
        guard let loop else { return "Repetir una parte" }
        guard let end = loop.end else { return "Inicio \(Mixes.clock(loop.start)) · marca el final" }
        return "Repite \(Mixes.clock(loop.start)) a \(Mixes.clock(end))"
    }

    /// `closes`: a tap takes it away, said by the × at its end.
    private func pill(_ words: String, symbol: String? = nil, closes: Bool = false, on: Bool) -> some View {
        HStack(spacing: 6) {
            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: 11, weight: .semibold))
                    .accessibilityHidden(true)
            }
            Text(words)
                .font(.bsBody(14, .semibold))
            if closes {
                Image(systemName: "xmark")
                    .font(.system(size: 11, weight: .semibold))
                    .accessibilityHidden(true)
            }
        }
        .foregroundStyle(on ? BS.accent : BS.ink)
        .padding(.horizontal, 14)
        .frame(minWidth: 52, minHeight: 34)
        .background(Capsule().fill(on ? BS.accent.opacity(0.12) : Color.clear))
        .overlay(Capsule().strokeBorder(on ? BS.accent.opacity(0.45) : BS.ink.opacity(0.16), lineWidth: 1))
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// The mix's waveform, filled up to the playhead; a touch or a drag moves it. A mix with no
/// waveform draws a plain line. The part being repeated is marked under it.
struct MixScrubber: View {
    let bars: [Int]
    let player: MixPlayer
    var height: CGFloat = 40
    /// Where the finger is, while it is down: the playhead follows it, the audio moves on release.
    @State private var dragging: Double?

    var body: some View {
        let progress = dragging ?? player.progress
        let loop = player.loop
        let duration = player.duration
        GeometryReader { geometry in
            Canvas { context, size in
                if let loop, duration > 0 {
                    let from = size.width * CGFloat(min(1, loop.start / duration))
                    let to = size.width * CGFloat(min(1, (loop.end ?? loop.start) / duration))
                    context.fill(Path(CGRect(x: from, y: 0, width: to - from, height: size.height)), with: .color(BS.accent.opacity(0.14)))
                    for edge in loop.end == nil ? [from] : [from, to - 2] {
                        context.fill(Path(CGRect(x: edge, y: 0, width: 2, height: size.height)), with: .color(BS.accent))
                    }
                }
                let played = GraphicsContext.Shading.color(BS.accent)
                let rest = GraphicsContext.Shading.color(BS.ink.opacity(0.22))
                if bars.isEmpty {
                    let line = CGRect(x: 0, y: size.height / 2 - 2, width: size.width, height: 4)
                    context.fill(Path(roundedRect: line, cornerRadius: 2), with: rest)
                    let done = CGRect(x: 0, y: size.height / 2 - 2, width: size.width * CGFloat(progress), height: 4)
                    context.fill(Path(roundedRect: done, cornerRadius: 2), with: played)
                    return
                }
                let step = size.width / CGFloat(bars.count)
                let width = max(1.5, step * 0.58)
                for (index, value) in bars.enumerated() {
                    let height = max(3, size.height * CGFloat(min(100, max(0, value))) / 100)
                    let rect = CGRect(x: CGFloat(index) * step + (step - width) / 2, y: (size.height - height) / 2, width: width, height: height)
                    let before = (Double(index) + 0.5) / Double(bars.count) <= progress
                    context.fill(Path(roundedRect: rect, cornerRadius: width / 2), with: before ? played : rest)
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        guard geometry.size.width > 0 else { return }
                        dragging = min(1, max(0, Double(value.location.x / geometry.size.width)))
                    }
                    .onEnded { value in
                        // A pull down that happened to start here closes a sheet: it is not a seek.
                        let pull = value.translation
                        let vertical = abs(pull.height) > 24 && abs(pull.height) > abs(pull.width)
                        if let dragging, !vertical { player.seek(toFraction: dragging) }
                        dragging = nil
                    }
            )
        }
        .frame(height: height)
        .accessibilityElement()
        .accessibilityLabel("Posición")
        .accessibilityValue("\(Mixes.clock(player.elapsed)) de \(Mixes.clock(player.duration))")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: player.seek(toFraction: player.progress + 0.05)
            case .decrement: player.seek(toFraction: player.progress - 0.05)
            @unknown default: break
            }
        }
    }
}

// MARK: The bar that follows the mix around the app

/// What is loaded, within reach on every page: the mix keeps sounding after its song's page
/// closes, so its pause and its stop have to stay close.
///
/// Three drawings of one bar. Where the system has a place for it (iOS 26.1 and later: the tab
/// bar's own accessory, the glass capsule Music uses) the bar draws no surface of its own;
/// anywhere else it is a card floating over the page's bottom edge.
struct MiniPlayerBar: View {
    enum Style {
        /// A floating card with its own surface.
        case card
        /// Inside the tab bar's accessory, at full width: the system draws the glass.
        case accessory
        /// Inside the accessory once the tab bar has shrunk beside it: the title, pause and stop.
        case inline
    }

    let player: MixPlayer
    let track: MixPlayer.Track
    var style: Style = .card
    /// Opens the full player; nil where nothing opens (a drawing test).
    var expand: (() -> Void)?

    var body: some View {
        HStack(spacing: style == .card ? 12 : 10) {
            // The cover and the words open the full player, where the mix moves to any moment.
            Button {
                expand?()
            } label: {
                HStack(spacing: style == .card ? 12 : 10) {
                    // Shrunk beside the tab bar there is room for the cover or for the stop, and
                    // the stop is the one the person cannot do without.
                    if style != .inline {
                        CoverView(url: track.cover, size: coverSize)
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(track.title)
                            .font(.bsBody(style == .card ? 15 : 14, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                        if style != .inline || isFailure {
                            Text(subtitle)
                                .font(.bsBody(style == .card ? 13 : 12))
                                .foregroundStyle(isFailure ? BS.warning : BS.inkMuted)
                                .lineLimit(1)
                                .minimumScaleFactor(0.85)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(expand == nil)
            .staysBright()
            .accessibilityLabel("\(track.title), \(subtitle)")
            .accessibilityHint("Abre el reproductor")
            Button {
                player.toggle(track)
            } label: {
                MiniToggle(player: player)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(player.status == .playing || player.status == .loading ? "Pausar" : "Reproducir")
            // Shrunk beside the tab bar there is no room for it: the full player has it.
            if style != .inline, player.run?.hasNext == true {
                Button {
                    player.next()
                } label: {
                    Image(systemName: "forward.end.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(BS.ink)
                        .frame(width: 40, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel("Siguiente canción")
            }
            Button {
                player.stop()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkMuted)
                    .frame(width: style == .inline ? 36 : 40, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel("Cerrar el reproductor")
        }
        .padding(.leading, style == .card ? 10 : 12)
        .padding(.trailing, style == .card ? 4 : 6)
        .padding(.vertical, style == .card ? 8 : 0)
        .background {
            if style == .card {
                ZStack {
                    RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.ultraThinMaterial)
                    RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BS.card.opacity(0.82))
                    RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Reproductor")
    }

    private var coverSize: CGFloat {
        switch style {
        case .card: 40
        case .accessory: 30
        case .inline: 0
        }
    }

    private var isFailure: Bool {
        if case .failed = player.status { return true }
        return false
    }

    private var subtitle: String {
        if case .failed(let message) = player.status { return message }
        return RehearsalCopy.caption(track, in: player.run)
    }
}

/// The bar's pause and play, inside a ring that fills as the mix plays: the bar's only sign of
/// progress, so it needs no line of its own across the page.
private struct MiniToggle: View {
    let player: MixPlayer

    var body: some View {
        ZStack {
            Circle().stroke(BS.ink.opacity(0.14), lineWidth: 2)
            MiniRing(player: player)
            if case .loading = player.status {
                ProgressView().controlSize(.small).tint(BS.ink)
            } else {
                let playing = player.status == .playing
                Image(systemName: playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(BS.ink)
                    .contentTransition(.symbolEffect(.replace))
                    .animation(Motion.fade, value: playing)
                    .offset(x: playing ? 0 : 1)
            }
        }
        .frame(width: 30, height: 30)
        .accessibilityHidden(true)
    }
}

/// Its own view: it redraws four times a second.
private struct MiniRing: View {
    let player: MixPlayer

    var body: some View {
        Circle()
            .trim(from: 0, to: CGFloat(player.progress))
            .stroke(BS.accent, style: StrokeStyle(lineWidth: 2, lineCap: .round))
            .rotationEffect(.degrees(-90))
    }
}

// MARK: The full player

/// The loaded mix with room to move in it: its waveform to drag to any moment, fifteen seconds
/// back or forward. Opened from the bar, which has no room for that; the stop stays on the bar,
/// and the sheet closes like any other, by pulling it down or touching outside it.
struct MixPlayerSheet: View {
    let player: MixPlayer
    @Environment(\.dismiss) private var dismiss
    @State private var height: CGFloat = 300
    @State private var taps = 0

    var body: some View {
        Group {
            // A run lists its songs under the controls, and a long set is taller than the phone.
            if player.run == nil {
                content
            } else {
                ScrollView { content }
                    .scrollBounceBehavior(.basedOnSize)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .presentationBackground(BS.card)
        // Stopped from here, from the lock screen or by a session that ended: nothing left to show.
        .onChange(of: player.track == nil, initial: true) { _, gone in
            if gone { dismiss() }
        }
    }

    private var content: some View {
        VStack(spacing: 22) {
            if let track = player.track {
                HStack(spacing: 14) {
                    CoverView(url: track.cover, size: 64)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(track.title)
                            .font(.bsBody(19, .semibold))
                            .foregroundStyle(BS.ink)
                            .lineLimit(2)
                        Text(caption(track))
                            .font(.bsBody(15))
                            .foregroundStyle(isFailure ? BS.warning : BS.inkMuted)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                VStack(spacing: 6) {
                    MixScrubber(bars: track.bars, player: player, height: 56)
                    SheetClock(player: player)
                    MixPractice(player: player)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                // A mix that failed has nothing to move through: the three dim as one.
                .disabled(isFailure)
                .staysBright(isFailure)
                .opacity(isFailure ? 0.5 : 1)
                HStack(spacing: player.run == nil ? 36 : 8) {
                    if player.run != nil { skip("backward.end.fill", label: "Canción anterior") { player.previous() } }
                    jump(-15, symbol: "gobackward.15", label: "Regresar 15 segundos")
                    Button {
                        taps += 1
                        player.toggle(track)
                    } label: {
                        PlayGlyph(status: player.status, size: 64)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(player.status == .playing || player.status == .loading ? "Pausar" : "Reproducir")
                    .haptic(.toggle, trigger: taps)
                    jump(15, symbol: "goforward.15", label: "Adelantar 15 segundos")
                    if let run = player.run {
                        skip("forward.end.fill", label: "Siguiente canción") { player.next() }
                            .disabled(!run.hasNext)
                    }
                }
                if let run = player.run { RunList(run: run, player: player) }
            }
        }
        .padding(.horizontal, 22)
        .padding(.top, 30)
        .padding(.bottom, 14)
        .frame(maxWidth: .infinity)
        // The sheet is as tall as what it holds, measured: the words grow with the person's
        // text size, and a fixed height would either clip them or leave the sheet half empty.
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }

    /// To the song before or after, in a run.
    private func skip(_ symbol: String, label: String, act: @escaping () -> Void) -> some View {
        Button(action: act) {
            Image(systemName: symbol)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 52, height: 52)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }

    private var isFailure: Bool {
        if case .failed = player.status { return true }
        return false
    }

    private func caption(_ track: MixPlayer.Track) -> String {
        if case .failed(let message) = player.status { return message }
        // In a run the place takes the artist's room.
        return [RehearsalCopy.caption(track, in: player.run), player.run == nil ? track.artist : nil].compactMap { $0 }.joined(separator: " · ")
    }

    private func jump(_ seconds: Double, symbol: String, label: String) -> some View {
        Button {
            player.seek(toSeconds: player.elapsed + seconds)
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 28, weight: .regular))
                .foregroundStyle(BS.ink)
                .frame(width: 52, height: 52)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(player.duration <= 0 || isFailure)
        .accessibilityLabel(label)
    }
}

/// «0:42» at one end and «4:10» at the other. Its own view: it redraws as the mix plays.
private struct SheetClock: View {
    let player: MixPlayer

    var body: some View {
        HStack {
            Text(Mixes.clock(player.elapsed))
            Spacer()
            Text(player.duration > 0 ? Mixes.clock(player.duration) : "–:––")
        }
        .font(.bsBody(13))
        .monospacedDigit()
        .foregroundStyle(BS.inkMuted)
        .accessibilityHidden(true)
    }
}

// MARK: Where the bar lives

extension EnvironmentValues {
    /// True under a tab bar that carries the bar itself, so a tab's stack does not draw a second.
    @Entry var miniPlayerInTabBar = false
}

/// The bar inside the tab bar's accessory. It reads how much room the system gives it.
@available(iOS 26.1, *)
private struct MiniPlayerAccessory: View {
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement
    let player: MixPlayer
    let expand: () -> Void

    var body: some View {
        if let track = player.track {
            MiniPlayerBar(player: player, track: track, style: placement == .inline ? .inline : .accessory, expand: expand)
        }
    }
}

/// «Ensayar el setlist» riding on the tab bar (2.0): the next thing to do for the service in sight, under the thumb on
/// every tab. Once something plays, the player takes this same place.
@available(iOS 26.1, *)
private struct RehearseAccessory: View {
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement
    let service: AppService
    let start: () -> Void

    private var sub: String {
        let leaf = ServiceDay.leaf(service.date)
        let songs = service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones"
        return "\(service.title) \(leaf.day) · \(songs)"
    }

    var body: some View {
        let inline = placement == .inline
        Button(action: start) {
            HStack(spacing: 10) {
                Image(systemName: "headphones")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(BS.onBrand)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(BS.brand))
                    .overlay(Circle().strokeBorder(BS.brandEdge, lineWidth: 1))
                VStack(alignment: .leading, spacing: 1) {
                    Text(inline ? "Ensayar" : RehearsalCopy.title)
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.ink)
                        .lineLimit(1)
                    if !inline {
                        Text(sub)
                            .font(.bsBody(12))
                            .foregroundStyle(BS.inkMuted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                }
                Spacer(minLength: 0)
                if !inline {
                    Image(systemName: "chevron.up")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(BS.inkMuted)
                }
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("\(RehearsalCopy.title), \(sub)")
    }
}

/// What rides on the tab bar: the player while a mix is loaded, else «Ensayar el setlist».
@available(iOS 26.1, *)
private struct TabBarAccessory: View {
    let player: MixPlayer
    let service: AppService?
    let expand: () -> Void
    let rehearse: () -> Void

    var body: some View {
        if player.track != nil {
            MiniPlayerAccessory(player: player, expand: expand)
        } else if let service {
            RehearseAccessory(service: service, start: rehearse)
        }
    }
}

private struct MiniPlayerTabAccessory: ViewModifier {
    @Environment(MixPlayer.self) private var player: MixPlayer?
    @Environment(AppModel.self) private var model: AppModel?
    @Environment(RehearsalFocus.self) private var focus: RehearsalFocus?
    /// Alabanza's tabs: the only ones with a set to rehearse.
    var rehearses = false
    /// Inicio is the tab showing: with no service's page open, the bar rehearses the one Inicio shows whole.
    var home = false
    @State private var showingPlayer = false
    @State private var rehearsing = false
    /// The service the sheet was raised for: the bar may change under it.
    @State private var rehearsed: AppService?

    /// The service to rehearse from the bar: the one whose page is open, else the one Inicio shows whole.
    private var service: AppService? {
        guard rehearses, let model, (focus?.songs ?? 0) == 0 else { return nil }
        if let page = focus?.page { return page.songs.isEmpty ? nil : page }
        guard home, case .signedIn(let me) = model.phase, case .loaded(let today, let list) = model.services else { return nil }
        return HomeScreen.hero(me: me, today: today, list: list).flatMap { $0.songs.isEmpty ? nil : $0 }
    }

    func body(content: Content) -> some View {
        // 26.1, not 26.0: only there can the accessory be absent while nothing is loaded.
        // A phone only: there the tab bar sits at the bottom with the accessory on it. An iPad
        // keeps the card until the accessory has been seen on one.
        if #available(iOS 26.1, *), let player, UIDevice.current.userInterfaceIdiom == .phone {
            let service = self.service
            content
                .tabBarMinimizeBehavior(.onScrollDown)
                .tabViewBottomAccessory(isEnabled: player.track != nil || service != nil) {
                    TabBarAccessory(player: player, service: service, expand: { showingPlayer = true }) {
                        rehearsed = service
                        rehearsing = true
                    }
                }
                .environment(\.miniPlayerInTabBar, true)
                .environment(\.rehearsalInBar, player.track == nil ? service?.id : nil)
                .sheet(isPresented: $showingPlayer) {
                    MixPlayerSheet(player: player)
                }
                .rehearsal(of: rehearsed, showing: $rehearsing)
        } else {
            content
        }
    }
}

private struct MiniPlayerInset: ViewModifier {
    @Environment(MixPlayer.self) private var player: MixPlayer?
    @Environment(\.miniPlayerInTabBar) private var inTabBar
    @State private var showingPlayer = false

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !inTabBar, let player, let track = player.track {
                    MiniPlayerBar(player: player, track: track) { showingPlayer = true }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                        .liftsToast()
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(Motion.move, value: player?.track)
            .sheet(isPresented: $showingPlayer) {
                if let player {
                    MixPlayerSheet(player: player)
                }
            }
    }
}

extension View {
    /// On the tab view: the loaded mix's bar rides on the tab bar itself where the system can
    /// carry it, and the tab bar shrinks while the page scrolls down.
    func miniPlayerAccessory(rehearses: Bool = false, home: Bool = false) -> some View {
        modifier(MiniPlayerTabAccessory(rehearses: rehearses, home: home))
    }

    /// On a tab's stack: the loaded mix's bar as a card over the bottom edge, wherever the tab
    /// bar does not already carry it.
    func miniPlayer() -> some View { modifier(MiniPlayerInset()) }
}
