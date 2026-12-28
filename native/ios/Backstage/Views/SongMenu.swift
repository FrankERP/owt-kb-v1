import SwiftUI

// The sliding menu over a song's page (Frank, 2026-12-27: «Con saltos»), as on the web (`SectionStrip`) and Android: the
// sections this song has, the one being read marked, always at hand while the page moves. The first tab also says which
// part of the words that is, and opens the list to jump to another one.

/// Where the sections and the parts of the words stand in the page, and which ones are being read. One per song page.
@MainActor
@Observable
final class SongPlaces {
    /// The page's own coordinates, which its scroll does not move.
    nonisolated static let space = "songPage"
    /// What stands between the menu and what it went to.
    nonisolated static let air: CGFloat = 12
    /// How far down the screen a section, and a part of the words, count as being read.
    private static let sectionLine: CGFloat = 0.30
    private static let partLine: CGFloat = 0.22

    private(set) var section = 0
    private(set) var part = 0
    /// The page went past its menu: the one over the page takes its place.
    private(set) var stuck = false
    /// A heading the menu just went to: lit for a moment, since the page moved under the eye.
    private(set) var lit: Int?
    /// The way the last key change was heard: the chords step in from there.
    var rising = true

    /// The page's scroll, found from the page itself: a song with no words has nothing for `Autoscroll` to hold.
    @ObservationIgnored let handle = ScrollHandle()
    /// It would carry the page away from where the person asked to be: the menu stops it.
    @ObservationIgnored var autoscroll: Autoscroll?
    @ObservationIgnored private var sections: [Int: CGFloat] = [:]
    @ObservationIgnored private var parts: [Int: CGFloat] = [:]
    /// How many there are now: a shorter version of the chart leaves old ones behind.
    @ObservationIgnored private var counts = (sections: 0, parts: 0)
    @ObservationIgnored private var menu = CGRect.zero
    @ObservationIgnored private var offset: CGFloat = 0
    @ObservationIgnored private var dimming: Task<Void, Never>?

    /// What was tapped keeps the mark while the page travels, and until something else moves it from there.
    private struct Picked {
        var section: Int
        var part: Int?
        var target: CGFloat
        var arrived = false
    }
    @ObservationIgnored private var picked: Picked?

    init() {}

    func holds(_ outline: SongOutline) {
        // Another version of the chart: what was picked in the old one is not in it.
        if counts.parts != outline.parts.count { picked = nil }
        counts = (outline.sections.count, outline.parts.count)
        read()
    }

    func menuStands(_ frame: CGRect) {
        menu = frame
        read()
    }

    func sectionStands(_ index: Int, at top: CGFloat) {
        sections[index] = top
        read()
    }

    func partStands(_ index: Int, at top: CGFloat) {
        parts[index] = top
        read()
    }

    func moved(to offset: CGFloat) {
        self.offset = offset
        if var pick = picked {
            let there = abs(offset - pick.target) < 2
            let byHand = handle.scroll.map { $0.isTracking || $0.isDragging || $0.isDecelerating } ?? false
            if byHand || (pick.arrived && !there) {
                picked = nil
            } else if there {
                pick.arrived = true
                picked = pick
            }
        }
        read()
    }

    /// How far down the screen a jump leaves what it went to.
    private var landing: CGFloat { menu.height + Self.air }

    private func read() {
        let height = handle.visibleHeight
        let atEnd = height > 0 && offset > 0 && offset >= handle.farthest - 1
        let nowStuck = menu.height > 0 && offset > menu.minY
        if stuck != nowStuck { stuck = nowStuck }
        let section = picked?.section ?? index(sections, below: counts.sections, line: height * Self.sectionLine, atEnd: atEnd)
        if self.section != section { self.section = section }
        let part = picked?.part ?? index(parts, below: counts.parts, line: max(height * Self.partLine, landing + 1), atEnd: atEnd)
        if self.part != part { self.part = part }
    }

    private func index(_ tops: [Int: CGFloat], below count: Int, line: CGFloat, atEnd: Bool) -> Int {
        let order = tops.keys.filter { $0 < count }.sorted()
        return PageSections.at(order.map { tops[$0]! - offset }, line: line, atEnd: atEnd).map { order[$0] } ?? 0
    }

    func go(toSection index: Int, still: Bool) {
        guard let top = sections[index] else { return }
        go(Picked(section: index, part: nil, target: top), still: still)
    }

    func go(toPart index: Int, still: Bool) {
        guard let top = parts[index] else { return }
        go(Picked(section: 0, part: index, target: top), still: still)
        lit = index
        dimming?.cancel()
        dimming = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { self?.lit = nil }
        }
    }

    private func go(_ to: Picked, still: Bool) {
        autoscroll?.stop()
        var to = to
        to.target = min(max(0, to.target - landing), handle.farthest)
        to.arrived = abs(offset - to.target) < 2
        picked = to
        read()
        handle.move(to: to.target, animated: !still)
    }
}

extension EnvironmentValues {
    /// The page's own, for the headings of its words; nil in Atril and in the editor, which have no menu.
    @Entry var songPlaces: SongPlaces? = nil
}

// MARK: The menu

struct SongMenu: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let outline: SongOutline
    let places: SongPlaces?
    @Namespace private var marks
    /// The row goes on past the edge: it fades there instead of being cut.
    @State private var more = false
    @State private var tapped = 0

    private static let inset: CGFloat = 14

    var body: some View {
        let now = min(places?.section ?? 0, outline.sections.count - 1)
        ScrollViewReader { row in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(Array(outline.sections.enumerated()), id: \.offset) { index, name in
                        tab(index, name, on: index == now).id(index)
                    }
                }
                .padding(.horizontal, 6)
                .onGeometryChange(for: Bool.self) { proxy in
                    let space = NamedCoordinateSpace.scrollView(axis: .horizontal)
                    return proxy.frame(in: space).maxX > (proxy.bounds(of: space)?.width ?? .infinity) + 1
                } action: { more = $0 }
            }
            .mask {
                HStack(spacing: 0) {
                    Color.black
                    LinearGradient(colors: [.black, more ? .clear : .black], startPoint: .leading, endPoint: .trailing)
                        .frame(width: 32)
                }
            }
            // The tab being read is never left past the edge.
            .onAppear { row.scrollTo(now, anchor: .center) }
            .onChange(of: now) { _, now in
                withAnimation(reduceMotion ? nil : Motion.move) { row.scrollTo(now, anchor: .center) }
            }
        }
        .animation(reduceMotion ? nil : Motion.move, value: now)
        .haptic(.pick, trigger: tapped)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Partes de la canción")
    }

    /// The sections only: which part of the words is being read, and the way to another, are in the console.
    private func tab(_ index: Int, _ name: String, on: Bool) -> some View {
        Button { go(to: index) } label: { framed(title(name, on: on), on: on) }
            .buttonStyle(PressStyle())
            .accessibilityLabel(name)
            .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func go(to index: Int) {
        tapped += 1
        places?.go(toSection: index, still: reduceMotion)
    }

    /// As wide as in semibold whether it is or not: the section changes while the page moves, and the tabs after it stay still.
    private func title(_ name: String, on: Bool) -> some View {
        ZStack {
            Text(name).font(.bsBody(15, .semibold)).hidden()
            Text(name)
                .font(.bsBody(15, on ? .semibold : .regular))
                .foregroundStyle(on ? BS.accent : BS.inkMuted)
        }
        .lineLimit(1)
        .fixedSize()
    }

    private func framed(_ label: some View, on: Bool) -> some View {
        label
            .padding(.horizontal, Self.inset)
            .frame(minHeight: 46)
            .overlay(alignment: .bottom) {
                if on {
                    Rectangle()
                        .fill(BS.accent)
                        .frame(height: 2)
                        .padding(.horizontal, Self.inset)
                        .matchedGeometryEffect(id: "mark", in: marks)
                }
            }
            .contentShape(Rectangle())
    }
}

/// The menu where it stands in the page. Once the page goes past it, the one over the page (`PinnedSongMenu`) answers.
struct SongMenuInPage: View {
    let outline: SongOutline
    let places: SongPlaces?

    var body: some View {
        SongMenu(outline: outline, places: places)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(SongPlaces.space)) } action: { places?.menuStands($0) }
            .accessibilityHidden(places?.stuck ?? false)
            .onChange(of: outline, initial: true) { _, outline in places?.holds(outline) }
    }
}

/// The same menu held at the top of the screen, there only while the page is past its own. A second one, and not the
/// page's pushed down with the scroll: what is drawn away from its place may not take the finger there.
struct PinnedSongMenu: View {
    let outline: SongOutline
    let places: SongPlaces

    var body: some View {
        if places.stuck, outline.hasMenu {
            SongMenu(outline: outline, places: places)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .bottom) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
                // Up to the top edge: the words must not pass between the bar's buttons.
                .background(BS.base, ignoresSafeAreaEdges: .top)
        }
    }
}

extension View {
    /// A section of the song's page the menu goes to.
    func songSection(_ index: Int?, of places: SongPlaces?) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(SongPlaces.space)).minY } action: { top in
            if let index { places?.sectionStands(index, at: top) }
        }
    }

    /// The page's own scroll, for whoever has to know how far it went.
    @ViewBuilder
    func songScroll(_ places: SongPlaces?) -> some View {
        if let places {
            coordinateSpace(.named(SongPlaces.space))
                .background(ScrollAnchor(handle: places.handle))
                // It says that the page moved; how far is asked of the scroll itself, which is what the jumps move.
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView(axis: .vertical)).minY } action: { _ in places.moved(to: places.handle.offset) }
                .environment(\.songPlaces, places)
        } else {
            self
        }
    }

    /// The page fades under the bars at the foot of the screen: they are glass, and a song's large words read through them
    /// got mixed with the player's own (Frank's phone, 2026-12-27).
    func fadesUnderBars() -> some View {
        overlay(alignment: .bottom) {
            VStack(spacing: 0) {
                LinearGradient(colors: [BS.base.opacity(0), BS.base.opacity(0.9)], startPoint: .top, endPoint: .bottom)
                    .frame(height: 28)
                Color.clear
                    .frame(height: 1)
                    .background(BS.base.opacity(0.9), ignoresSafeAreaEdges: .bottom)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

/// The heading of one of the words' parts: where the menu jumps to. `part` nil: one with no name.
struct SongPartHeading: ViewModifier {
    @Environment(\.songPlaces) private var places
    /// VoiceOver goes where the page went.
    @AccessibilityFocusState private var focused: Bool
    let part: Int?

    func body(content: Content) -> some View {
        let lit = part != nil && places?.lit == part
        // Cyan is «where you are»: the part being read keeps it.
        let here = part != nil && places?.part == part
        content
            .foregroundStyle(lit || here ? BS.accent : BS.inkMuted)
            .animation(Motion.fade, value: here)
            .accessibilityFocused($focused)
            .onChange(of: lit) { _, lit in if lit { focused = true } }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(SongPlaces.space)).minY } action: { top in
                if let part { places?.partStands(part, at: top) }
            }
    }
}

// MARK: The light on the words

/// The part being read is in the light and the rest of the song waits in the half-dark: whoever looks up from the
/// instrument finds the place without reading. Nothing drops under 4.5:1, and with «Aumentar contraste» nothing dims.
private struct PartLight: ViewModifier {
    @Environment(\.songPlaces) private var places
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    let part: Int?
    let gap: CGFloat

    func body(content: Content) -> some View {
        if let places, let part {
            let here = places.part == part
            content
                .opacity(here || scheme == .light || contrast == .increased ? 1 : 0.62)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background {
                    // Line by line, each reaching the next: one light down the whole part.
                    LinearGradient(colors: [BS.accent.opacity(0.13), BS.accent.opacity(0)], startPoint: .leading, endPoint: UnitPoint(x: 0.8, y: 0.5))
                        .padding(.leading, -20)
                        .padding(.vertical, -gap / 2)
                        .opacity(here ? 1 : 0)
                }
                .animation(Motion.fade, value: here)
        } else {
            content
        }
    }
}

extension View {
    /// A line of the words, and the part of the song it belongs to. Nothing where the page keeps no places (Atril).
    func partLight(_ part: Int?, gap: CGFloat) -> some View { modifier(PartLight(part: part, gap: gap)) }
}

// MARK: The console

/// Everything a song's page is touched for while it is played, in one glass bar under the thumb: where you are and the way
/// to another part, the key with its two half steps, and the mix. The words above it have no buttons among them.
struct SongConsole: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let detail: SongDetail
    let seed: SongSeed
    let outline: SongOutline
    let places: SongPlaces
    let keys: SongKeyMemory
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true
    @State private var tapped = 0

    private var shown: ChartChoice {
        ChartOpening.shown(charts: detail.charts, songKey: detail.song.key, playKey: seed.playKey, picked: keys.choice(slug: seed.slug, playKey: seed.playKey))
    }

    private func pick(_ semitones: Int) {
        let now = shown
        places.rising = Transpose.rises(from: now.semitones, to: semitones)
        keys.remember(ChartChoice(chart: now.chart, written: now.written, semitones: semitones), slug: seed.slug, playKey: seed.playKey)
    }

    var body: some View {
        HStack(spacing: 2) {
            parts
                .frame(maxWidth: .infinity, alignment: .leading)
            key
            SongPlayButton(detail: detail, playKey: seed.playKey)
                .padding(.leading, 4)
        }
        .padding(.leading, 6)
        .padding(.trailing, 6)
        .padding(.vertical, 5)
        .frame(minHeight: 64)
        .floatingGlass(in: Capsule(), pressable: false)
        // One height, like the system's own bars; past this the words are on the page itself.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .haptic(.pick, trigger: tapped)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Controles de la canción")
    }

    @ViewBuilder
    private var parts: some View {
        if !outline.parts.isEmpty {
            let part = min(places.part, outline.parts.count - 1)
            let section = outline.sections.first ?? "Letra"
            Menu {
                ForEach(Array(outline.parts.enumerated()), id: \.offset) { index, item in
                    Toggle(isOn: Binding(get: { index == part }, set: { _ in jump(to: index) })) {
                        Text(item.name)
                        if !item.first.isEmpty { Text(item.first) }
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(outline.parts[part].name)
                            .font(.bsBody(17, .semibold))
                            .foregroundStyle(BS.ink)
                            .contentTransition(.opacity)
                        Text("\(part + 1) de \(outline.parts.count)")
                            .font(.bsBody(12))
                            .foregroundStyle(BS.inkMuted)
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    Image(systemName: "chevron.up")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(BS.accent)
                }
                .padding(.leading, 14)
                .frame(minHeight: 52)
                .contentShape(Rectangle())
                .animation(Motion.fade, value: part)
            }
            .menuOrder(.fixed)
            .menuStyle(.button)
            .buttonStyle(PressStyle())
            .accessibilityLabel("\(section), \(outline.parts[part].name)")
            .accessibilityHint("Abre las partes de la letra")
        }
    }

    private func jump(to index: Int) {
        tapped += 1
        places.go(toPart: index, still: reduceMotion)
    }

    /// The key that sounds. A stepper where the chart can move; else only the key.
    @ViewBuilder
    private var key: some View {
        let now = detail.charts.isEmpty ? nil : shown
        if let now, showChords, detail.charts[now.chart].chordPro, let written = now.written, Transpose.rootIndex(written) != nil {
            KeyStepper(
                written: written,
                semitones: now.semitones,
                playKey: seed.playKey,
                bare: true,
                step: { pick(now.semitones + $0) },
                reset: { pick($0) }
            )
        } else if let key = ChartOpening.head(detail, playKey: seed.playKey, picked: keys.choice(slug: seed.slug, playKey: seed.playKey)).key {
            Text(Transpose.shown(key))
                .font(.bsLabel(24, relativeTo: .title2))
                .foregroundStyle(BS.key)
                .padding(.horizontal, 14)
                .accessibilityLabel("Tono \(Transpose.spoken(key))")
        }
    }
}
