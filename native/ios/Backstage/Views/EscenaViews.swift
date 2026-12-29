import SwiftUI
import UIKit

// «En escena», Backstage 2.0's one idea. A service is not a list of names: it is people standing on a stage. The band at
// the back, the voices in the middle, whoever leads at the front and bigger, each always in the same place, so who is
// missing is an empty spot and not a line to read. The day's colour is the light over them. One piece in three sizes:
// whole on a service, small in a list, a thumbnail in the month's map.

// MARK: Who stands where

/// One spot on the stage. `name` nil: nobody has it.
struct EscenaPlace: Identifiable, Equatable {
    let id: String
    let name: String?
    let seat: String
    var photo: String?
    var mine = false
    /// Marked that day as one they cannot serve (admins only).
    var away = false
    /// A voice: its seat is said in lilac.
    var sings = false
    var glyph: String?

    var spoken: String {
        guard let name else { return "\(seat), falta" }
        return name + (mine ? ", tú" : "") + (seat.isEmpty ? "" : ", \(seat)") + (away ? ", marcó que no puede" : "")
    }
}

struct Escena: Equatable {
    /// From the back of the stage to its middle.
    var rows: [[EscenaPlace]] = []
    /// Who leads, at the edge.
    var front: [EscenaPlace] = []
    /// Not on the stage: they work it from the room.
    var booth: [EscenaPlace] = []

    var everyone: [EscenaPlace] { rows.flatMap { $0 } + front }
    var isEmpty: Bool { everyone.isEmpty && booth.isEmpty }
    var missing: Int { everyone.filter { $0.name == nil }.count }

    /// More than this side by side and the names no longer fit a phone.
    private static let across = 6
    /// The band as it stands: the drums in the middle, always.
    private static let band = ["eg", "bass", "drums", "keys", "ag"]

    private static func place(_ seat: String) -> Int { band.firstIndex(of: seat.lowercased()) ?? band.count }

    private static func cut(_ people: [EscenaPlace]) -> [[EscenaPlace]] {
        guard people.count > across else { return people.isEmpty ? [] : [people] }
        let half = (people.count + 1) / 2
        return cut(Array(people.prefix(half))) + cut(Array(people.dropFirst(half)))
    }

    init(_ service: AppService) {
        func spots(_ people: [AppPerson], _ kind: String, sings: Bool = false, section: String? = nil) -> [EscenaPlace] {
            people.enumerated().map { index, person in
                EscenaPlace(
                    id: "\(kind)-\(index)", name: person.name, seat: person.seat, photo: person.photo, mine: person.mine,
                    sings: sings, glyph: sings ? nil : SeatGlyph.asset(for: person.seat, section: section)
                )
            }
        }
        var backing: [AppPerson] = []
        var band: [AppPerson] = []
        for section in service.sections {
            switch section.id {
            case "voces":
                front = spots(section.people.filter { $0.seat == "Lead" }, "lead", sings: true)
                backing = section.people.filter { $0.seat != "Lead" }
            case "cabina":
                booth = spots(section.people, "booth", section: "cabina")
            default:
                band += section.people
            }
        }
        // Stable: two electric guitars keep the order the server gave them.
        let ordered = band.enumerated().sorted { a, b in
            let (x, y) = (Self.place(a.element.seat), Self.place(b.element.seat))
            return x == y ? a.offset < b.offset : x < y
        }.map(\.element)
        rows = Self.cut(spots(ordered, "band", section: "banda")) + Self.cut(spots(backing, "voice", sings: true))
    }

    /// An admin's month: the five of the band and who leads are always drawn, somebody in them or not.
    init(_ service: MonthRolesService) {
        func spots(_ place: MonthRolesPlace, _ seat: String, sings: Bool) -> [EscenaPlace] {
            guard !place.people.isEmpty else { return [EscenaPlace(id: "\(place.label)-0", name: nil, seat: seat, sings: sings)] }
            return place.people.enumerated().map { index, person in
                EscenaPlace(id: "\(place.label)-\(index)", name: person.name, seat: seat, mine: person.mine, away: person.away, sings: sings)
            }
        }
        for place in service.singers where place.kind == .lead { front = spots(place, "Lead", sings: true) }
        let voices = service.singers.filter { $0.kind != .lead }.flatMap { spots($0, $0.kind == .bgv ? "BGV" : "Coro", sings: true) }
        let onStage = ["Eléctrica", "Bajo", "Batería", "Keys", "Acústica"]
        let boothSeats = Set(service.booth.map(\.seat))
        let known = onStage.compactMap { name in service.players.first { $0.label == name } }
        let others = service.players.filter { !onStage.contains($0.label) && !boothSeats.contains($0.label) }
        rows = Self.cut((known + others).flatMap { spots($0, $0.label, sings: false) }) + Self.cut(voices)
        booth = service.players.filter { boothSeats.contains($0.label) }.flatMap { spots($0, $0.label, sings: false) }
    }

    /// A Jóvenes meeting: whoever is in charge at the front, the ones who help behind.
    init(_ meeting: JovenesMeeting) {
        let spots = meeting.seats.map { seat in
            EscenaPlace(id: seat.key, name: seat.name, seat: seat.label, photo: seat.photo, mine: seat.mine)
        }
        front = Array(spots.prefix(1))
        rows = Self.cut(Array(spots.dropFirst()))
    }
}

// MARK: The light

/// Everything the light reaches: straight at the top, curved where the stage ends.
struct EscenaFloor: Shape {
    var curve: CGFloat = 22

    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - curve))
        p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - curve), control: CGPoint(x: r.midX, y: r.maxY + curve))
        p.closeSubpath()
        return p
    }
}

/// The stage's edge alone.
private struct EscenaEdge: Shape {
    var curve: CGFloat = 22

    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.maxY - curve))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.maxY - curve), control: CGPoint(x: r.midX, y: r.maxY + curve))
        return p
    }
}

/// The day's light over a stage: it falls from above, thins out on its way down and gathers again at the front, where
/// whoever leads stands. Behind what it lights, never over it. It comes on once, the first time that stage is seen.
struct EscenaLight: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.entrancesPlay) private var plays
    let color: Color
    /// Remembered so it comes on only once; nil: always on.
    var key: String?
    var curve: CGFloat = 22
    @State private var on = false

    var body: some View {
        let dark = scheme == .dark
        // A yellow or an orchid is far brighter than a blue: in dark each gets what keeps the names on it over 4.5:1.
        let power = color == BS.jovenesFill ? 0.55 : color == BS.kidsFill ? 0.75 : color == BS.daySpecialFill ? 0.80 : 1
        let shape = EscenaFloor(curve: curve)
        ZStack {
            shape.fill(LinearGradient(
                stops: [
                    .init(color: color.opacity(dark ? 0.46 * power : 0.50), location: 0),
                    .init(color: color.opacity(dark ? 0.27 * power : 0.30), location: 0.45),
                    .init(color: color.opacity(dark ? 0.08 * power : 0.12), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            ))
            shape.fill(EllipticalGradient(
                colors: [color.opacity(dark ? 0.16 * power : 0.18), color.opacity(0)],
                center: UnitPoint(x: 0.5, y: 0.90), startRadiusFraction: 0, endRadiusFraction: 0.42
            ))
            EscenaEdge(curve: curve)
                .stroke(
                    LinearGradient(colors: [color.opacity(0.15), color.opacity(0.95), color.opacity(0.15)], startPoint: .leading, endPoint: .trailing),
                    lineWidth: 1.5
                )
        }
        .opacity(on || !plays || key == nil ? 1 : 0.25)
        // Also when the page learns whose stage it is only after its data arrives.
        .onChange(of: key, initial: true) {
            guard let key, plays, !on else { return }
            withAnimation(SeenOnce.lit.first("escena-\(key)") ? Motion.curve(Motion.reveal) : nil) { on = true }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// This block is a stage: the light starts `rise` above it (under the status bar and the glass buttons), reaches the
    /// screen's sides past the page's own margin, and ends in the curve. On a wide screen it is a sheet of its own.
    func escenario(_ color: Color, key: String? = nil, rise: CGFloat = 170, margin: CGFloat = 0, sheet: Bool = false) -> some View {
        background {
            if sheet {
                EscenaLight(color: color, key: key, curve: 26)
                    .background(BS.card)
                    .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            } else {
                EscenaLight(color: color, key: key)
                    .padding(.top, -rise)
                    .padding(.horizontal, -margin)
            }
        }
    }
}

// MARK: The people

/// The stage with everyone on it. With accessibility sizes it is not drawn: the page says the same as a list.
struct EscenaView: View {
    let escena: Escena
    /// Remembered with the light: people come on once.
    var key: String?
    var scale: CGFloat = 1

    var body: some View {
        VStack(spacing: 12 * scale) {
            ForEach(Array(escena.rows.enumerated()), id: \.offset) { index, row in
                line(row, face: (index == 0 ? 42 : 46) * scale)
                    .arrives(index, key: "escena-\(key ?? "")-\(index)", on: "escena-\(key ?? "")")
            }
            if !escena.front.isEmpty {
                line(escena.front, face: 68 * scale, front: true)
                    .arrives(escena.rows.count, key: "escena-\(key ?? "")-front", on: "escena-\(key ?? "")")
            }
        }
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Equipo")
    }

    /// The ends of a row stand a little further back than its middle, as on a round stage.
    private func line(_ people: [EscenaPlace], face: CGFloat, front: Bool = false) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
                EscenaPerson(place: person, face: face, front: front)
                    .frame(maxWidth: front ? 128 : 92)
                    .offset(y: Self.back(index, of: people.count, by: front ? 0 : 7 * scale))
            }
        }
    }

    static func back(_ index: Int, of count: Int, by depth: CGFloat) -> CGFloat {
        guard count > 2 else { return 0 }
        let middle = CGFloat(count - 1) / 2
        let away = (CGFloat(index) - middle) / middle
        return -away * away * depth
    }
}

private struct EscenaPerson: View {
    @Environment(\.colorScheme) private var scheme
    let place: EscenaPlace
    let face: CGFloat
    let front: Bool

    var body: some View {
        VStack(spacing: 0) {
            Group {
                if let name = place.name {
                    FaceView(name: name, photo: place.photo, mine: place.mine, size: face, badge: place.glyph)
                        .background { if place.mine { Circle().fill(BS.positive).blur(radius: 12).opacity(scheme == .dark ? 0.55 : 0.18) } }
                        .shadow(color: .black.opacity(scheme == .dark ? 0.35 : 0.16), radius: 7, y: 5)
                } else {
                    EmptySpot(size: face)
                }
            }
            .padding(.bottom, front ? 7 : 5)
            HStack(spacing: 3) {
                Text(place.mine ? "Tú" : place.name ?? "Falta")
                    .font(.bsBody(front ? 18 : 14, .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                if place.away {
                    Image(systemName: MonthRolesCard.awaySymbol).font(.system(size: 11)).foregroundStyle(BS.availabilityInk)
                }
            }
            .foregroundStyle(place.name == nil ? BS.warning : place.mine ? BS.positive : BS.ink)
            if !place.seat.isEmpty {
                Text(place.seat)
                    .font(.bsLabel(front ? 12 : 11))
                    .foregroundStyle(place.sings ? BS.voces : BS.inkMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
        }
        .padding(.horizontal, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(place.spoken)
    }
}

/// Nobody there: a dashed ring in the colour of what is missing.
private struct EmptySpot: View {
    let size: CGFloat

    var body: some View {
        Circle()
            .strokeBorder(BS.warning, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            .frame(width: size, height: size)
    }
}

// MARK: The small one

/// The same stage as a thumbnail: one dot per person, in the places they stand in the big one. One's own is green and
/// larger, a missing one is a dashed amber ring. It repeats what the words beside it say, so VoiceOver skips it.
struct EscenaMini: View {
    let escena: Escena
    let color: Color
    var width: CGFloat = 92
    var height: CGFloat = 62
    /// Inside something already lit: only the people, no second light.
    var bare = false

    var body: some View {
        Canvas { context, size in
            let rows = escena.rows + (escena.front.isEmpty ? [] : [escena.front])
            guard !rows.isEmpty else { return }
            let unit = size.width / 92
            let top = 11 * unit, bottom = size.height - 19 * unit
            for (index, row) in rows.enumerated() {
                let front = index == rows.count - 1 && !escena.front.isEmpty
                let depth = rows.count == 1 ? 1 : CGFloat(index) / CGFloat(rows.count - 1)
                let y = rows.count == 1 ? (top + bottom) / 2 : top + (bottom - top) * depth
                // Six in a row still fit; two do not stand at the ends.
                let step = min((front ? 19 : 14) * unit, (size.width - 14 * unit) / CGFloat(max(row.count, 1)))
                let start = size.width / 2 - step * CGFloat(row.count - 1) / 2
                for (at, place) in row.enumerated() {
                    let radius = (front ? 5.4 : 3.6) * unit * (place.mine ? 1.2 : 1)
                    let center = CGPoint(x: start + step * CGFloat(at), y: y + EscenaView.back(at, of: row.count, by: front ? 0 : 4 * unit))
                    let dot = Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
                    if place.name == nil {
                        context.stroke(dot, with: .color(BS.warning), style: StrokeStyle(lineWidth: 1.5, dash: [2.4, 1.6]))
                    } else {
                        context.fill(dot, with: .color(place.mine ? BS.positive : BS.ink.opacity(front ? 0.95 : 0.66)))
                    }
                }
            }
        }
        .frame(width: width, height: height)
        .background { if !bare { EscenaLight(color: color, curve: height * 0.12) } }
        .clipShape(RoundedRectangle(cornerRadius: bare ? 0 : 10, style: .continuous))
        .accessibilityHidden(true)
    }
}

// MARK: What floats

/// What floats over a page: the system's Liquid Glass from iOS 26, which takes the colour of the light beneath it; before
/// that, the thin material with a hairline. «Reducir transparencia» draws both solid.
struct FloatingGlass<S: Shape>: ViewModifier {
    let shape: S
    var pressable = true

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(pressable ? .regular.interactive() : .regular, in: shape)
        } else {
            content
                .background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(BS.ink.opacity(0.12), lineWidth: 1))
        }
    }
}

extension View {
    func floatingGlass<S: Shape>(in shape: S, pressable: Bool = true) -> some View {
        modifier(FloatingGlass(shape: shape, pressable: pressable))
    }

    /// The bar over a page: it has no slab of its own. From iOS 26 the system blurs what passes under it, and only then,
    /// so a stage's light reaches the top of the screen; before, a veil does.
    @ViewBuilder
    func floatingTop<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0, content: bar)
                .scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { bar().background(FloatingTopVeil()) }
        }
    }

    /// What is touched on a page that is read (a song, a service): under the thumb, over the page.
    @ViewBuilder
    func console<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            bar()
                .padding(.horizontal, 12)
                .padding(.bottom, 4)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
                .liftsToast()
        }
    }
}

private struct FloatingTopVeil: View {
    var body: some View {
        Rectangle()
            .fill(.ultraThinMaterial)
            .mask(LinearGradient(colors: [.black, .black, .clear], startPoint: .top, endPoint: .bottom))
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
    }
}
