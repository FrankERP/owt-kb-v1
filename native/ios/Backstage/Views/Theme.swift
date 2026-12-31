import SwiftUI
import UIKit

// Backstage's design system, ported from the web (app/brand.css, app/brandFonts.ts, ADR-0070,
// ADR-0071, ADR-0088) so the app and the web read as one product:
// - near-black surfaces, barely cool, and their light counterparts (the app follows the device): the page carries no hue
//   of its own, so every colour on it is a role;
// - three faces: Advent Pro for display, Urbanist for body, Jura for small-caps labels;
// - cyan is what a finger touches and nothing else; a DAY has its own colour (coral the Saturday, blue the Sunday,
//   orchid a special service): a block with its name written on it, and the light that block throws on what is under
//   it, which dies out into the dark; green is «tú» and nothing else; rose is the musical key and nothing else, a block
//   too; a chord is sky, a tempo lime, the voices lilac.

enum BS {
    private static func rgb(_ c: (Double, Double, Double)) -> UIColor {
        UIColor(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255, alpha: 1)
    }

    /// One role with its dark and light values (brand.css `:root` and its light branch).
    private static func role(dark: (Double, Double, Double), light: (Double, Double, Double)) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .light ? rgb(light) : rgb(dark)
        })
    }

    /// The same with its own transparency on each side.
    private static func tint(dark: (Double, Double, Double), _ onDark: Double, light: (Double, Double, Double), _ onLight: Double) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .light ? rgb(light).withAlphaComponent(onLight) : rgb(dark).withAlphaComponent(onDark)
        })
    }

    static let base = role(dark: (9, 11, 15), light: (245, 246, 248))
    /// `--surface-card`: the raised-alt navy in dark, white in light.
    static let card = role(dark: (20, 24, 31), light: (255, 255, 255))
    static let raised = role(dark: (30, 35, 44), light: (255, 255, 255))
    static let ink = role(dark: (236, 240, 245), light: (17, 21, 28))
    static let inkMuted = role(dark: (204, 211, 221), light: (45, 54, 68))
    static let inkDim = role(dark: (160, 169, 183), light: (82, 92, 108))

    // A day's colour, never a state and never something to touch. `daySaturday`… is for the few WORDS and dots that name
    // it. `dayFill…` is the BLOCK that says which day it is (a date leaf's head, a service's band): one lively value in
    // both themes, always with the dark `onDay` on it. `dayFar…` is the same block where its light is weakest (the far
    // end of a band), `dayShade…` the band under the status bar on a service's page, deep enough in dark for the
    // system's white clock, and `dayGlow…` the light it throws on the card or the page, weaker where the hue is brighter
    // so the small words on it keep 4.5:1.
    /// It is a Saturday.
    static let daySaturday = role(dark: (255, 136, 104), light: (182, 58, 8))
    /// It is a Sunday.
    static let daySunday = role(dark: (88, 140, 255), light: (29, 85, 227))
    /// It is a special service.
    static let daySpecial = role(dark: (238, 150, 255), light: (151, 41, 177))
    /// It belongs to Oasis Kids.
    static let ministryKids = role(dark: (73, 209, 188), light: (6, 107, 121))
    /// It belongs to all of Jóvenes (a group has its own colour, `JovenesTone`).
    static let ministryJovenes = role(dark: (255, 214, 56), light: (116, 92, 0))
    static let dayFillSaturday = role(dark: (255, 136, 104), light: (255, 136, 104))
    static let dayFillSunday = role(dark: (88, 140, 255), light: (88, 140, 255))
    static let dayFillSpecial = role(dark: (238, 150, 255), light: (238, 150, 255))
    /// The same kind of block for a Jóvenes meeting.
    static let dayFillJovenes = role(dark: (255, 214, 56), light: (255, 214, 56))
    /// The same kind of block for an Oasis Kids Sunday: mint, never the services' blue.
    static let dayFillKids = role(dark: (73, 209, 188), light: (73, 209, 188))
    static let dayFarSaturday = role(dark: (232, 102, 70), light: (244, 116, 84))
    static let dayFarSunday = role(dark: (74, 122, 240), light: (76, 126, 246))
    static let dayFarSpecial = role(dark: (214, 120, 236), light: (224, 132, 244))
    static let dayShadeSaturday = role(dark: (161, 50, 17), light: (255, 136, 104))
    static let dayShadeSunday = role(dark: (27, 77, 206), light: (88, 140, 255))
    static let dayShadeSpecial = role(dark: (142, 41, 161), light: (238, 150, 255))
    static let dayGlowSaturday = tint(dark: (255, 136, 104), 0.30, light: (255, 136, 104), 0.30)
    static let dayGlowSunday = tint(dark: (88, 140, 255), 0.32, light: (88, 140, 255), 0.26)
    static let dayGlowSpecial = tint(dark: (238, 150, 255), 0.26, light: (238, 150, 255), 0.30)
    static let dayGlowKids = tint(dark: (73, 209, 188), 0.24, light: (73, 209, 188), 0.26)
    /// Words on a block: 5.1:1 or more on every part of it.
    static let onDay = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// The key as a block: rose behind, `onKey` on it (9:1), the same in both themes like a day's.
    static let keyFill = role(dark: (241, 158, 196), light: (241, 158, 196))
    static let onKey = role(dark: (40, 12, 30), light: (40, 12, 30))
    /// A song's tempo.
    static let tempo = role(dark: (199, 222, 120), light: (82, 100, 8))
    /// The team by section: who sings (and, in the month, who leads the singing), who plays, who is in the booth.
    static let voces = role(dark: (190, 176, 255), light: (104, 72, 195))
    static let banda = role(dark: (134, 220, 204), light: (0, 109, 89))
    static let cabina = role(dark: (227, 193, 138), light: (126, 85, 23))
    static let accent = role(dark: (0, 191, 255), light: (0, 60, 112))
    static let warning = role(dark: (248, 176, 10), light: (116, 54, 0))
    static let info = role(dark: (150, 160, 255), light: (62, 58, 168))
    static let positive = role(dark: (55, 245, 138), light: (10, 98, 60))
    /// `--negative-fg`: what a tap takes away («Quitar de Coro»), never a state.
    static let negative = role(dark: (255, 104, 126), light: (172, 10, 66))
    static let key = role(dark: (241, 158, 196), light: (170, 52, 116))
    /// A chord over its word, and nothing else: in light the accent is a navy an eye takes for the words' own ink. At
    /// least 5.1:1 on the page and on a card. The same value on the web and Android.
    static let chord = role(dark: (150, 216, 255), light: (0, 110, 170))
    /// The web's `--availability-fg`: the one meaning «no puedo» (M-D1 D8). Never `warning`, which says something is missing.
    /// For fills, dots, borders and icons; WORDS in this colour take `availabilityInk`.
    static let availability = role(dark: (249, 115, 22), light: (234, 88, 12))
    /// «No puedo» as text on the page or a card: in light the orange above reads at 3.3:1, this at 4.8:1.
    /// Also the solid cell of a marked day whose number is the page's colour (Kids).
    static let availabilityInk = role(dark: (249, 115, 22), light: (194, 65, 12))
    /// The same, on its own orange wash (a marked day's number).
    static let availabilityInkOnFill = role(dark: (249, 115, 22), light: (154, 52, 18))

    /// `SHEET_TITLE`'s ink: ink-muted at 50 % in dark, 70 % in light.
    static let sheetTitle = tint(dark: (204, 211, 221), 0.74, light: (45, 54, 68), 0.78)

    /// The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
    /// `accent` is a navy made for words, and filled with it nothing looked like Backstage. Its words are `onBrand` (9.5:1).
    static let brand = role(dark: (0, 191, 255), light: (0, 191, 255))
    static let onBrand = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1).
    static let brandEdge = role(dark: (0, 191, 255), light: (0, 110, 170))
    /// `--skeleton-base` and `--skeleton-sweep`: what is loading, and the light over it. In dark the base is a little
    /// stronger than the web's (0.18): here it sits on cards, where that one is lost.
    static let skeleton = tint(dark: (236, 240, 245), 0.10, light: (17, 21, 28), 0.10)
    static let skeletonLight = tint(dark: (236, 240, 245), 0.10, light: (255, 255, 255), 0.55)
    /// `--brand-radius-panel`.
    static let panelRadius: CGFloat = 16
}

extension Font {
    /// Advent Pro 600, the display face: page titles, the day on a card, the date's number.
    static func bsDisplay(_ size: CGFloat, relativeTo style: Font.TextStyle = .title) -> Font {
        .custom("AdventPro-SemiBold", size: size, relativeTo: style)
    }

    enum BodyWeight { case regular, semibold, extrabold }

    /// Urbanist, the body face.
    static func bsBody(_ size: CGFloat, _ weight: BodyWeight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        let name: String
        switch weight {
        case .regular: name = "Urbanist-Regular"
        case .semibold: name = "Urbanist-SemiBold"
        case .extrabold: name = "Urbanist-ExtraBold"
        }
        return .custom(name, size: size, relativeTo: style)
    }

    /// Jura 600, the label face: small caps, widely tracked.
    static func bsLabel(_ size: CGFloat, relativeTo style: Font.TextStyle = .caption) -> Font {
        .custom("Jura-SemiBold", size: size, relativeTo: style)
    }
}

extension View {
    /// A screen's name in the display face at 44 pt or more: one line, shrunk to fit, so at the biggest text sizes a
    /// single word («Biblioteca», «Septiembre») is never cut or broken in two.
    func bigTitle() -> some View { lineLimit(1).minimumScaleFactor(0.5) }
}

/// A day's colour (`SERVICE_TONE`): the solid head of its date leaf and the band of its card, never anything else.
enum ServiceTone {
    case sunday, saturday, special

    init(_ kind: AppService.Kind) {
        switch kind {
        case .sunday: self = .sunday
        case .saturday: self = .saturday
        case .special: self = .special
        }
    }

    var color: Color {
        switch self {
        case .sunday: BS.daySunday
        case .saturday: BS.daySaturday
        case .special: BS.daySpecial
        }
    }

    /// The day's solid block; its words are `BS.onDay`.
    var fill: Color {
        switch self {
        case .sunday: BS.dayFillSunday
        case .saturday: BS.dayFillSaturday
        case .special: BS.dayFillSpecial
        }
    }

    /// The block at the end its light reaches least.
    var far: Color {
        switch self {
        case .sunday: BS.dayFarSunday
        case .saturday: BS.dayFarSaturday
        case .special: BS.dayFarSpecial
        }
    }

    /// The block under the status bar and the glass buttons.
    var shade: Color {
        switch self {
        case .sunday: BS.dayShadeSunday
        case .saturday: BS.dayShadeSaturday
        case .special: BS.dayShadeSpecial
        }
    }

    /// The light the block throws on what is around it (its strength is in the colour).
    var glow: Color {
        switch self {
        case .sunday: BS.dayGlowSunday
        case .saturday: BS.dayGlowSaturday
        case .special: BS.dayGlowSpecial
        }
    }

    var wash: Color { color.opacity(self == .special ? 0.16 : 0.14) }
}

/// The section title of a sheet («SETLIST», «EQUIPO», «PRÓXIMO SERVICIO»): Jura, uppercase,
/// tracked 0.22 em, with an optional hairline to the edge and a count after it.
struct SheetTitle: View {
    let text: String
    var hairline = false
    var count: Int?

    var body: some View {
        let _ = Fluidez.hit("SheetTitle")
        HStack(spacing: 12) {
            Text(text.uppercased())
                .font(.bsLabel(12))
                .tracking(12 * 0.22)
                .foregroundStyle(BS.sheetTitle)
                .bigTitle()
                // Shrinks only for want of width, never because a parent is short of height.
                .fixedSize(horizontal: false, vertical: true)
                .layoutPriority(1)
            if hairline {
                Rectangle()
                    .fill(BS.ink.opacity(0.10))
                    .frame(height: 1)
            }
            if let count {
                Text("\(count)")
                    .font(.bsLabel(12))
                    .monospacedDigit()
                    .foregroundStyle(BS.sheetTitle)
            }
        }
        .accessibilityAddTraits(.isHeader)
    }
}

/// The app's one segmented control (the web's `SegmentedControl` + `SlidingIndicator`), for one value among a few: capsules
/// on one line that scrolls sideways when it does not fit, the chosen one in the brand's cyan, whose highlight slides
/// between them, with an optional dot before a label and a count after it. Replaces the system `.segmented` picker, which
/// does not take the app's fonts or colours.
struct BrandSegments<Value: Hashable>: View {
    struct Segment: Identifiable {
        let value: Value
        let label: String
        var count: Int?
        var dot: Color?
        /// What VoiceOver reads, when it is not the label and the count.
        var spoken: String?
        var id: Value { value }
    }

    let segments: [Segment]
    @Binding var selection: Value
    @Namespace private var indicator

    var body: some View {
        let _ = Fluidez.hit("BrandSegments")
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(segments) { segment in
                        chip(segment).id(segment.value)
                    }
                }
            }
            .scrollClipDisabled()
            .onChange(of: selection) { _, value in
                withAnimation(Motion.slide) { proxy.scrollTo(value, anchor: .center) }
            }
        }
        .haptic(.pick, trigger: selection)
        .accessibilityElement(children: .contain)
    }

    private func chip(_ segment: Segment) -> some View {
        let on = segment.value == selection
        return Button {
            withAnimation(Motion.slide) { selection = segment.value }
        } label: {
            HStack(spacing: 6) {
                if let dot = segment.dot {
                    Circle().fill(dot).frame(width: 8, height: 8)
                }
                Text(segment.label)
                    .font(.bsBody(14, on ? .semibold : .regular))
                if let count = segment.count, count > 0 {
                    Text("\(count)")
                        .font(.bsBody(12, .semibold))
                        .monospacedDigit()
                        .padding(.horizontal, 6)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(Capsule().fill(on ? BS.onBrand.opacity(0.14) : BS.accent.opacity(0.14)))
                }
            }
            .foregroundStyle(on ? BS.onBrand : BS.inkMuted)
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .background {
                if on {
                    Capsule().fill(BS.brand)
                        .overlay(Capsule().strokeBorder(BS.brandEdge, lineWidth: 1))
                        .matchedGeometryEffect(id: "on", in: indicator)
                } else {
                    Capsule().fill(BS.ink.opacity(0.05))
                        .overlay(Capsule().strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                }
            }
            // Drawn at 36, touched at 44.
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityLabel(segment.spoken ?? segment.count.map { $0 > 0 ? "\(segment.label), \($0)" : segment.label } ?? segment.label)
    }
}

/// A day's light on a dark surface: strongest where the block that throws it is, gone 290 pt away, with no edge of its
/// own. `lead`: how far before this view's leading edge the light still shows (a band that runs off the screen's side).
struct DayLight: View {
    static let reach: CGFloat = 290
    let color: Color
    var strength: Double = 1
    var lead: CGFloat = 0

    var body: some View {
        let _ = Fluidez.hit("DayLight")
        GeometryReader { box in
            let width = max(box.size.width + lead, 1)
            RadialGradient(
                stops: [
                    .init(color: color.opacity(strength), location: 0),
                    .init(color: color.opacity(strength * 0.44), location: 0.5),
                    .init(color: color.opacity(strength * 0.12), location: 0.8),
                    .init(color: color.opacity(0), location: 1),
                ],
                center: UnitPoint(x: lead / width, y: 0),
                startRadius: 0,
                endRadius: Self.reach
            )
            .frame(width: width, height: Self.reach)
            .offset(x: -lead)
        }
        .frame(height: Self.reach)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// `.brand-surface`: the opaque card with a hairline edge, a soft shadow and the panel radius. A day's card says its
/// day on the head of its date leaf, and with a `tone` that head lights the card's corner: no rail on the edge, no hard
/// line, only the day falling on the card. `light`: how much of it (a month of cards takes less).
struct CardSurface: ViewModifier {
    var tone: ServiceTone?
    var light: Double = 1
    /// The light of a block that is not a service's day (a Kids Sunday); a `tone` comes first.
    var glow: Color?

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("CardSurface")
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .top) { if let lit = tone?.glow ?? glow { DayLight(color: lit, strength: light) } }
            .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.08), lineWidth: 1).opacity(Sin.de("borde") ? 0 : 1)
            )
            .cardGround()
    }
}

extension View {
    /// The card itself, under what is on it: the opaque shape with the panel's corners, and its soft shadow. Thrown by the
    /// shape and never by the whole view: a `.shadow` there made the system draw every card apart to find its outline,
    /// twice, on every frame a list moves, and a shape already knows its outline (ADR-0114). The only fill of the card, so
    /// one that is dimmed whole shows through as much as it did.
    @ViewBuilder
    func cardGround() -> some View {
        let shape = RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
        if Sin.de("grupo") { compositingGroup().background { shape.fill(BS.card.shadow(.drop(color: .black.opacity(0.06), radius: 1, y: 1)).shadow(.drop(color: .black.opacity(0.05), radius: 6, y: 4))) } }
        else if Sin.de("sombra") { background { shape.fill(BS.card) } }
        else if Sin.de("sombraM") { background { shape.fill(BS.card).shadow(color: .black.opacity(0.06), radius: 1, y: 1).shadow(color: .black.opacity(0.05), radius: 6, y: 4) } }
        else if Sin.de("sombraV") { background { shape.fill(BS.card) }.shadow(color: .black.opacity(0.06), radius: 1, y: 1).shadow(color: .black.opacity(0.05), radius: 6, y: 4) }
        else { background { shape.fill(BS.card.shadow(.drop(color: .black.opacity(0.06), radius: 1, y: 1)).shadow(.drop(color: .black.opacity(0.05), radius: 6, y: 4))) } }
    }
}

/// What floats over a page (the way back, the bell, the ministry's name): the system's Liquid Glass from iOS 26, which
/// takes the colour of whatever passes beneath it; before that, the thin material with a hairline. With «Reducir
/// transparencia» the system itself draws both solid.
struct FloatingGlass<S: Shape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("FloatingGlass")
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular.interactive(), in: shape)
        } else {
            content
                .background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(BS.ink.opacity(0.10), lineWidth: 1))
        }
    }
}

extension View {
    func floatingGlass<S: Shape>(in shape: S) -> some View { modifier(FloatingGlass(shape: shape)) }
}

/// A date leaf's head: the weekday on the day's solid colour.
struct LeafHead: View {
    let weekday: String
    let color: Color
    var size: CGFloat = 10
    var pad: CGFloat = 3

    var body: some View {
        let _ = Fluidez.hit("LeafHead")
        Text(weekday.uppercased())
            .font(.bsLabel(size))
            .tracking(size * 0.16)
            .foregroundStyle(BS.onDay)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(maxWidth: .infinity)
            .padding(.vertical, pad)
            .background(color)
    }
}

extension View {
    func cardSurface(tone: ServiceTone? = nil, light: Double = 1, glow: Color? = nil) -> some View {
        modifier(CardSurface(tone: tone, light: light, glow: glow))
    }

    /// A line that warns or reports (no connection, a clash, an outcome): its own colour as a soft rounded wash behind
    /// it. It replaced the 2 pt rail on the leading edge, which the new cards no longer carry anywhere.
    func noticeWash(_ tone: Color) -> some View {
        background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(tone.opacity(0.10)))
    }
}

/// The house button: the brand's cyan with dark words, in both themes. `hugs`: only as wide as its words, beside others.
struct BrandButtonStyle: ButtonStyle {
    var hugs = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.onBrand)
            .lineLimit(hugs ? 1 : nil)
            .padding(.horizontal, hugs ? 24 : 20)
            .frame(minHeight: 50)
            .frame(maxWidth: hugs ? nil : .infinity)
            .brandFill(Capsule())
            .pressFeel(configuration.isPressed)
    }
}

extension View {
    /// The brand's cyan behind this, with the edge that keeps it apart from a light page.
    func brandFill<S: InsettableShape>(_ shape: S) -> some View {
        background(shape.fill(BS.brand)).overlay(shape.strokeBorder(BS.brandEdge, lineWidth: 1))
    }

    /// One value among several, chosen or not: the same look for every chip, segment and pill of the app. It sets the
    /// colour of the words too.
    func chosen<S: InsettableShape>(_ on: Bool, in shape: S) -> some View {
        foregroundStyle(on ? BS.onBrand : BS.inkMuted)
            .background(shape.fill(on ? BS.brand : BS.ink.opacity(0.05)))
            .overlay(shape.strokeBorder(on ? BS.brandEdge : BS.ink.opacity(0.10), lineWidth: 1))
    }
}

/// The house switch: the system's own, on in the brand's cyan with the same edge. The row says its words; VoiceOver reads
/// one switch with them.
struct BrandToggleStyle: ToggleStyle {
    var tint: Color = BS.brand
    var edge: Color = BS.brandEdge

    func makeBody(configuration: Configuration) -> some View {
        BrandToggle(tint: tint, edge: edge, configuration: configuration)
    }

    private struct BrandToggle: View {
        @Environment(\.isEnabled) private var isEnabled
        @Environment(\.staysBright) private var staysBright
        let tint: Color
        let edge: Color
        let configuration: ToggleStyleConfiguration

        /// The system dims its switch by itself: this is for what goes with it.
        private var ink: Double { isEnabled || staysBright ? 1 : PressFeel.off }

        var body: some View {
        let _ = Fluidez.hit("BrandToggle")
            HStack(spacing: 12) {
                configuration.label.opacity(ink)
                Spacer(minLength: 0)
                Toggle(isOn: configuration.$isOn) { configuration.label }
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .tint(tint)
                    .overlay {
                        Capsule()
                            .strokeBorder(edge, lineWidth: 1)
                            .opacity(configuration.isOn ? ink : 0)
                            .allowsHitTesting(false)
                    }
            }
            .accessibilityRepresentation {
                Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.switch)
            }
        }
    }
}
