import SwiftUI
import UIKit

// «La Pista», Backstage 2.0's one idea. Everything here is a run of things in order: a month is services, a service is
// songs, a song is parts. One piece draws all of them the same way, a track of segments with the one on screen opened up to
// its name, and it always sits under the thumb: on the tab bar itself where the system has a place for it (iOS 26.1), as a
// glass capsule over the page's bottom edge anywhere else. A tap on a segment goes there; what it goes to is the page's.

// MARK: What it holds

/// One segment.
struct PistaStop: Identifiable, Equatable {
    let id: String
    /// Small caps over the short name: «DOM».
    var over: String?
    /// What a closed segment says: «3», «V1», «A».
    var short: String
    /// What the open one says: «Dom 3 ene», «Verso 1».
    var name: String
    /// A record in it instead of words (a song); `short` is then its key.
    var isSong = false
    var cover: String?
    /// The colour of what it stands for.
    var color: Color = BS.inkDim
    var onColor: Color = BS.onFill
    /// Fuller than the others while closed: what comes back (a chorus).
    var strong = false
    /// The reader serves there: the green dot, and the green word once open.
    var mine = false
    /// Places nobody has.
    var missing = 0
    /// After the run itself: the page's other sections. No colour of its own.
    var aside = false
    /// Closed, it is grey: a letter or a month is a place, and only being there gives it a colour.
    var plain = false
    /// What VoiceOver reads.
    var spoken: String
}

/// A line of the list the track opens: the same places by their whole names.
struct PistaPlace: Identifiable, Equatable {
    let id: String
    let name: String
    var detail: String?
    var symbol: String?
}

struct Pista: Equatable {
    /// What the run is: «Servicios», «Partes de la canción».
    let label: String
    var stops: [PistaStop]
    /// The one on screen, when the page knows it as it draws.
    var current: String?
    /// The one on screen, read as the track draws: for a page whose scroll moves it.
    var live: (@MainActor () -> String?)?
    /// The whole list, behind the button at the start. Empty: no button.
    var places: [PistaPlace] = []
    /// What VoiceOver reads on that button, before the current place.
    var placesLabel = ""
    let pick: @MainActor (String) -> Void

    static func == (a: Pista, b: Pista) -> Bool {
        a.label == b.label && a.stops == b.stops && a.current == b.current && a.places == b.places && a.placesLabel == b.placesLabel
    }
}

// MARK: The drawing

struct PistaTrack: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let pista: Pista
    /// Beside the shrunk tab bar: less room.
    var tight = false
    /// Only as wide as what it holds, on a screen with room to spare.
    var hugs = false
    @State private var width: CGFloat = 0
    @State private var taps = 0

    private static let gap: CGFloat = 3
    static let height: CGFloat = 40

    var body: some View {
        let current = pista.live?() ?? pista.current
        HStack(spacing: 2) {
            if !pista.places.isEmpty { list(current) }
            if hugs {
                ViewThatFits(in: .horizontal) {
                    segments(current)
                    scroller(current)
                }
            } else {
                scroller(current)
            }
        }
        .frame(height: 48)
        .animation(reduceMotion ? nil : Motion.slide, value: current)
        // The bar it rides on has one height: past this the words are read by holding the finger, as on the system's bars.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .haptic(.pick, trigger: taps)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(pista.label)
    }

    private func segments(_ current: String?) -> some View {
        HStack(spacing: Self.gap) {
            ForEach(pista.stops) { stop in
                segment(stop, open: stop.id == current).id(stop.id)
            }
        }
        .padding(.horizontal, 4)
    }

    private func scroller(_ current: String?) -> some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) { segments(current) }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .mask {
                HStack(spacing: 0) {
                    LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: 6)
                    Color.black
                    LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 10)
                }
            }
            .onAppear { if let current { reader.scrollTo(current, anchor: .center) } }
            .onChange(of: current) { _, now in
                guard let now else { return }
                withAnimation(reduceMotion ? nil : Motion.slide) { reader.scrollTo(now, anchor: .center) }
            }
            .onChange(of: tight) { _, _ in if let current { reader.scrollTo(current, anchor: .center) } }
        }
    }

    /// A closed segment is as wide as the room gives, between a finger's width and a comfortable one.
    private var closed: CGFloat {
        if hugs { return 54 }
        let count = CGFloat(max(1, pista.stops.count - 1))
        let open: CGFloat = pista.stops.contains(where: \.isSong) ? 0 : 118
        let room = (width - 8 - open - Self.gap * count) / count
        return min(62, max(41, room))
    }

    private func segment(_ stop: PistaStop, open: Bool) -> some View {
        Button {
            taps += 1
            pista.pick(stop.id)
        } label: {
            Group {
                if stop.isSong {
                    song(stop, open: open)
                } else if open {
                    opened(stop)
                } else {
                    folded(stop)
                }
            }
            .frame(height: Self.height)
            .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(fill(stop, open: open)))
            .overlay(alignment: .topTrailing) { count(stop, open: open) }
            .overlay(alignment: .bottom) { mine(stop, open: open) }
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(stop.spoken)
        .accessibilityAddTraits(open ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Text(stop.name) }
    }

    private func fill(_ stop: PistaStop, open: Bool) -> Color {
        if stop.aside { return open ? BS.ink.opacity(0.20) : .clear }
        if stop.plain, !open { return BS.ink.opacity(0.09) }
        return open ? stop.color : stop.color.opacity(stop.strong ? 0.46 : 0.24)
    }

    private func folded(_ stop: PistaStop) -> some View {
        VStack(spacing: 0) {
            if let over = stop.over {
                Text(over)
                    .font(.bsLabel(9))
                    .tracking(0.6)
                    .foregroundStyle(BS.inkMuted)
            }
            Text(stop.short)
                .font(stop.over == nil ? .bsBody(15, .semibold) : .bsDisplay(19, relativeTo: .body))
                .monospacedDigit()
                .foregroundStyle(stop.aside ? BS.inkMuted : BS.ink)
        }
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, stop.aside ? 10 : 6)
        .frame(minWidth: closed)
    }

    private func opened(_ stop: PistaStop) -> some View {
        HStack(spacing: 6) {
            Text(stop.name)
                .font(.bsBody(15, .semibold))
            if stop.missing > 0 {
                Text(stop.missing == 1 ? "falta 1" : "faltan \(stop.missing)")
                    .font(.bsBody(13, .semibold))
                    .opacity(0.85)
            } else if stop.mine {
                Text("Tú")
                    .font(.bsBody(12, .extrabold))
                    .foregroundStyle(BS.onPositive)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(BS.positive))
            }
        }
        .foregroundStyle(stop.aside ? BS.ink : stop.onColor)
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, 13)
        .frame(minWidth: 74)
    }

    private func song(_ stop: PistaStop, open: Bool) -> some View {
        HStack(spacing: 7) {
            CoverView(url: stop.cover, size: 30)
            if !stop.short.isEmpty {
                KeyText(key: stop.short, size: 19)
                    .foregroundStyle(BS.key)
                    .fixedSize()
            }
        }
        .padding(.leading, 5)
        .padding(.trailing, stop.short.isEmpty ? 5 : 9)
        .frame(minWidth: 44)
    }

    /// On a closed one, what it would say open: how many are missing, or the green bar of «te toca», the Calendario's own.
    @ViewBuilder
    private func count(_ stop: PistaStop, open: Bool) -> some View {
        if !open, stop.missing > 0 {
            Text("\(stop.missing)")
                .font(.bsBody(11, .extrabold))
                .monospacedDigit()
                .foregroundStyle(BS.onBrand)
                .frame(minWidth: 16, minHeight: 16)
                .background(Circle().fill(BS.missingFill))
                .fixedSize()
                .offset(x: 3, y: -3)
        }
    }

    @ViewBuilder
    private func mine(_ stop: PistaStop, open: Bool) -> some View {
        if !open, stop.mine { MineMark(edged: true).offset(y: 3) }
    }

    private func list(_ current: String?) -> some View {
        Menu {
            ForEach(pista.places) { place in
                Toggle(isOn: Binding(get: { place.id == current }, set: { _ in
                    taps += 1
                    pista.pick(place.id)
                })) {
                    if let symbol = place.symbol {
                        Label(place.name, systemImage: symbol)
                    } else {
                        Text(place.name)
                    }
                    if let detail = place.detail { Text(detail) }
                }
            }
        } label: {
            Image(systemName: "list.bullet")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(BS.accent)
                .frame(width: 42, height: 48)
                .contentShape(Rectangle())
        }
        .menuOrder(.fixed)
        .menuStyle(.button)
        .buttonStyle(PressStyle())
        .accessibilityLabel([pista.placesLabel, pista.places.first { $0.id == current }?.name].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint("Abre la lista completa")
    }
}

// MARK: Where it lives

/// The track of the page on screen, for the tab bar that carries it. The page that appeared last is the one drawn; the one
/// it covered is still here for when it goes.
@MainActor
@Observable
final class PistaBoard {
    private var pages: [(id: UUID, pista: Pista?)] = []

    init() {}

    var shown: Pista? { pages.last?.pista }

    /// The page is on screen: it goes on top.
    func arrive(_ id: UUID, _ pista: Pista?) {
        pages.removeAll { $0.id == id }
        pages.append((id, pista))
    }

    func change(_ id: UUID, _ pista: Pista?) {
        guard let at = pages.firstIndex(where: { $0.id == id }) else { return }
        pages[at].pista = pista
    }

    func leave(_ id: UUID) {
        pages.removeAll { $0.id == id }
    }
}

extension View {
    /// This page's track; nil while it has none to show.
    func pista(_ pista: Pista?) -> some View { modifier(PistaHost(pista: pista)) }
}

private struct PistaHost: ViewModifier {
    @Environment(PistaBoard.self) private var board: PistaBoard?
    @Environment(MixPlayer.self) private var player: MixPlayer?
    /// One side of a screen whose list is the other: the list has the track.
    @Environment(\.pageBesideList) private var besideList
    @Environment(\.horizontalSizeClass) private var sizeClass
    let pista: Pista?
    @State private var id = UUID()
    @State private var onScreen = false

    private var held: Pista? { pista.flatMap { $0.stops.count > 1 && !besideList ? $0 : nil } }
    /// A mix that sounds takes the tab bar's place, for its pause: the track goes on the page meanwhile.
    private var rides: Bool { board != nil && player?.track == nil }

    func body(content: Content) -> some View {
        content
            // The bars at the foot are glass: the page fades before it passes under them, or its words mix with theirs.
            .overlay { if held != nil { Color.clear.fadesUnderBars().allowsHitTesting(false) } }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !rides, let held {
                    PistaTrack(pista: held, hugs: sizeClass == .regular)
                        .padding(.horizontal, 6)
                        .glass(Capsule(), interactive: false)
                        .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
                        .frame(maxWidth: sizeClass == .regular ? 620 : .infinity)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 8)
                        .frame(maxWidth: .infinity)
                        .liftsToast()
                        .transition(.opacity)
                }
            }
            .onAppear {
                onScreen = true
                board?.arrive(id, held)
            }
            .onChange(of: held) { _, now in if onScreen { board?.change(id, now) } }
            .onDisappear {
                onScreen = false
                board?.leave(id)
            }
    }
}

/// The track inside the tab bar's accessory, which draws the glass.
@available(iOS 26.1, *)
struct PistaAccessory: View {
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement
    let pista: Pista

    var body: some View {
        PistaTrack(pista: pista, tight: placement == .inline)
            .padding(.horizontal, 6)
    }
}

// MARK: The runs

extension Pista {
    /// The services ahead, by their days.
    static func services(_ list: [AppService], current: String?, pick: @escaping @MainActor (String) -> Void) -> Pista {
        Pista(
            label: "Servicios",
            stops: list.map { service in
                let leaf = ServiceDay.leaf(service.date)
                return PistaStop(
                    id: service.id, over: leaf.weekday.uppercased(), short: leaf.day,
                    name: "\(leaf.weekday) \(leaf.day) \(leaf.month)", color: ServiceTone(service.kind).fill, mine: service.isMine,
                    spoken: ServiceDay.longLabel(service.date) + (service.isMine ? ", te toca" : "")
                )
            },
            current: current, pick: pick
        )
    }

    /// A service's songs, in the order they are played. A tap opens one.
    static func songs(_ songs: [AppSong], pick: @escaping @MainActor (Int) -> Void) -> Pista {
        Pista(
            label: "Setlist",
            stops: songs.enumerated().map { index, song in
                let key = song.key ?? song.songKey
                return PistaStop(
                    id: "\(index)", short: key ?? "", name: song.title, isSong: true, cover: song.cover,
                    color: BS.ink.opacity(0.35),
                    spoken: ["\(index + 1), \(song.title)", key.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", ")
                )
            },
            pick: { if let index = Int($0) { pick(index) } }
        )
    }
}

extension Pista {
    /// Letters, months: places with no colour of their own.
    static func places(
        _ label: String, _ stops: [(id: String, over: String?, short: String, name: String)], current: String? = nil,
        live: (@MainActor () -> String?)? = nil, pick: @escaping @MainActor (String) -> Void
    ) -> Pista {
        Pista(
            label: label,
            stops: stops.map {
                PistaStop(id: $0.id, over: $0.over, short: $0.short, name: $0.name, color: BS.brand, onColor: BS.onBrand, plain: true, spoken: $0.name)
            },
            current: current, live: live, pick: pick
        )
    }
}

/// Which block of a long page is being read, for its track: the blocks say where they stand, the last one that started
/// above the reading line is it.
@MainActor
@Observable
final class RunPlaces {
    private(set) var current: String?
    @ObservationIgnored private var tops: [String: CGFloat] = [:]
    /// What was tapped keeps the mark while the page travels to it.
    @ObservationIgnored private var held: (id: String, until: Date)?

    /// The run's own order: of two cards in one row (an iPad), the earlier one is being read.
    @ObservationIgnored var order: [String] = []

    init() {}

    private func earlier(_ a: (key: String, value: CGFloat), _ b: (key: String, value: CGFloat)) -> Bool {
        (order.firstIndex(of: a.key) ?? .max) < (order.firstIndex(of: b.key) ?? .max)
    }

    func stands(_ id: String, at top: CGFloat?, line: CGFloat = 170) {
        tops[id] = top
        if let held, held.until > .now {
            if current != held.id { current = held.id }
            return
        }
        let above = tops.filter { $0.value <= line }.max { abs($0.value - $1.value) < 1 ? earlier($1, $0) : $0.value < $1.value }
        let now = above?.key ?? tops.min { abs($0.value - $1.value) < 1 ? earlier($0, $1) : $0.value < $1.value }?.key
        if current != now { current = now }
    }

    func go(_ id: String) {
        held = (id, Date.now.addingTimeInterval(0.8))
        current = id
    }
}

extension View {
    /// A block of the page the track goes to, by this id.
    func runPlace(_ id: String, in places: RunPlaces?) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView(axis: .vertical)).minY } action: { places?.stands(id, at: $0) }
            .onDisappear { places?.stands(id, at: nil) }
            .id(id)
    }
}

/// «Verso 1» as «V1»: what fits in a closed segment.
enum PartInitials {
    private static let known: [(String, String)] = [
        ("pre-coro", "PC"), ("pre coro", "PC"), ("precoro", "PC"), ("post-coro", "PoC"), ("coro", "C"), ("verso", "V"), ("estrofa", "E"),
        ("puente", "Pu"), ("final", "F"), ("intro", "In"), ("inter", "It"), ("instrumental", "Is"), ("solo", "S"), ("tag", "T"),
        ("outro", "O"), ("vamp", "Va"), ("refr", "R"),
    ]

    static func of(_ name: String) -> String {
        let plain = name.lowercased().folding(options: .diacriticInsensitive, locale: nil)
        let digits = String(name.filter(\.isNumber).prefix(2))
        if plain.hasPrefix("instrumental") { return "Is" + digits }
        for (word, short) in known where plain.hasPrefix(word) { return short + digits }
        return String(name.trimmingCharacters(in: .whitespaces).prefix(2)) + digits
    }

    /// What the song comes back to.
    static func isChorus(_ name: String) -> Bool { name.lowercased().hasPrefix("coro") }
}
