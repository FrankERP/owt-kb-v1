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
        let _ = Fluidez.hit("SongMenu")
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

    @ViewBuilder
    private func tab(_ index: Int, _ name: String, on: Bool) -> some View {
        if index == 0, !outline.parts.isEmpty {
            let part = min(places?.part ?? 0, outline.parts.count - 1)
            let label = partsLabel(name, part: part, on: on)
            // From another section the first tap comes back to the words; there, it opens the list. One control and not a
            // second row, which would take a line of the words on a phone.
            if on {
                Menu {
                    ForEach(Array(outline.parts.enumerated()), id: \.offset) { index, item in
                        Toggle(isOn: Binding(get: { index == part }, set: { _ in jump(to: index) })) {
                            Text(item.name)
                            if !item.first.isEmpty { Text(item.first) }
                        }
                    }
                } label: {
                    label
                }
                .menuOrder(.fixed)
                .menuStyle(.button)
                .buttonStyle(PressStyle())
                .accessibilityLabel("\(name), \(outline.parts[part].name)")
                .accessibilityHint("Abre las partes de la letra")
                .accessibilityAddTraits(.isSelected)
            } else {
                Button { go(to: index) } label: { label }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("\(name), \(outline.parts[part].name)")
            }
        } else {
            Button { go(to: index) } label: { framed(title(name, on: on), on: on) }
                .buttonStyle(PressStyle())
                .accessibilityLabel(name)
                .accessibilityAddTraits(on ? .isSelected : [])
        }
    }

    private func go(to index: Int) {
        tapped += 1
        places?.go(toSection: index, still: reduceMotion)
    }

    private func jump(to index: Int) {
        tapped += 1
        places?.go(toPart: index, still: reduceMotion)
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

    /// A heading is free text: a long one must not push «Letra» or the arrow off a small phone. The list says it whole.
    private static func short(_ name: String) -> String { name.count > 18 ? name.prefix(17) + "…" : name }

    /// «Letra | Coro (2)».
    private func partsLabel(_ name: String, part: Int, on: Bool) -> some View {
        framed(
            HStack(spacing: 9) {
                title(name, on: on)
                Rectangle().fill(BS.ink.opacity(0.20)).frame(width: 1, height: 16)
                // Every name in the same place: as wide as the longest.
                ZStack(alignment: .leading) {
                    ForEach(Array(Set(outline.parts.map { Self.short($0.name) })).sorted(), id: \.self) { Text($0).hidden() }
                    Text(Self.short(outline.parts[part].name))
                }
                .font(.bsBody(15, .semibold))
                .foregroundStyle(on ? BS.ink : BS.inkMuted)
                .lineLimit(1)
                .fixedSize()
                .animation(nil, value: part)
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(on ? BS.accent : BS.inkMuted)
            },
            on: on
        )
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
        let _ = Fluidez.hit("SongMenuInPage")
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
        let _ = Fluidez.hit("PinnedSongMenu")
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
        let _ = Fluidez.hit("SongPartHeading")
        let lit = part != nil && places?.lit == part
        content
            .foregroundStyle(lit ? BS.accent : BS.inkMuted)
            .animation(Motion.fade, value: lit)
            .accessibilityFocused($focused)
            .onChange(of: lit) { _, lit in if lit { focused = true } }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(SongPlaces.space)).minY } action: { top in
                if let part { places?.partStands(part, at: top) }
            }
    }
}
