import SwiftUI
import UIKit

// Backstage's design system, ported from the web (app/brand.css, app/brandFonts.ts, ADR-0070,
// ADR-0071, ADR-0088) so the app and the web read as one product:
// - the navy surfaces and their light counterparts (the app follows the device, like the web);
// - three faces: Advent Pro for display, Urbanist for body, Jura for small-caps labels;
// - cyan is what can be touched; each kind of day and each ministry has a light of its own, which falls on the page
//   that is about it (`DayLight`) and on its card's corner; green is «tú» and nothing else; rose is the musical key and
//   nothing else.
//
// 2.0, «La Pista»: everything in Backstage is a run of things in order (a month of services, a service of songs, a song of
// parts), so one piece draws them all and stays under the thumb: `PistaViews.swift`.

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

    /// A grey of the text, which goes one step towards the ink with «Aumentar contraste».
    private static func grey(
        dark: (Double, Double, Double), light: (Double, Double, Double), strongDark: (Double, Double, Double), strongLight: (Double, Double, Double)
    ) -> Color {
        Color(uiColor: UIColor { traits in
            let strong = traits.accessibilityContrast == .high
            return traits.userInterfaceStyle == .light ? rgb(strong ? strongLight : light) : rgb(strong ? strongDark : dark)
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
    static let inkMuted = grey(dark: (204, 211, 221), light: (45, 54, 68), strongDark: (226, 231, 238), strongLight: (28, 34, 44))
    static let inkDim = grey(dark: (154, 163, 177), light: (82, 92, 108), strongDark: (198, 205, 215), strongLight: (52, 60, 74))
    static let accent = role(dark: (0, 191, 255), light: (0, 60, 112))
    static let warning = role(dark: (248, 176, 10), light: (116, 54, 0))
    static let info = role(dark: (150, 160, 255), light: (62, 58, 168))
    static let positive = role(dark: (55, 245, 138), light: (10, 98, 60))
    /// `--negative-fg`: what a tap takes away («Quitar de Coro»), never a state.
    static let negative = role(dark: (255, 104, 126), light: (172, 10, 66))
    static let key = role(dark: (241, 158, 196), light: (170, 52, 116))
    /// A chord over its word, and nothing else: in light the accent is a navy an eye takes for the words' own ink. At
    /// least 5.1:1 on the page and on a card. The same value on the web and Android.
    static let chord = role(dark: (110, 203, 255), light: (0, 110, 170))
    /// The web's `--availability-fg`: the one meaning «no puedo» (M-D1 D8). Never Saturday's `warning`.
    /// For fills, dots, borders and icons; WORDS in this colour take `availabilityInk`.
    static let availability = role(dark: (249, 115, 22), light: (234, 88, 12))
    /// «No puedo» as text on the page or a card: in light the orange above reads at 3.3:1, this at 4.8:1.
    /// Also the solid cell of a marked day whose number is the page's colour (Kids).
    static let availabilityInk = role(dark: (249, 115, 22), light: (194, 65, 12))
    /// The same, on its own orange wash (a marked day's number).
    static let availabilityInkOnFill = role(dark: (249, 115, 22), light: (154, 52, 18))

    /// `SHEET_TITLE`'s ink: ink-muted at 50 % in dark, 70 % in light.
    static let sheetTitle = tint(dark: (204, 211, 221), 0.66, light: (45, 54, 68), 0.76)

    // «Cada quien su luz»: the day and the ministry have hues of their own; the fill is one value in both themes.
    static let daySat = role(dark: (255, 136, 104), light: (182, 58, 8))
    static let daySun = role(dark: (88, 140, 255), light: (29, 85, 227))
    static let daySpecial = role(dark: (238, 150, 255), light: (151, 41, 177))
    static let jovenes = role(dark: (255, 214, 56), light: (116, 92, 0))
    static let kids = role(dark: (73, 209, 188), light: (6, 107, 121))
    static let tempo = role(dark: (199, 222, 120), light: (82, 100, 8))
    static let voces = role(dark: (190, 176, 255), light: (104, 72, 195))
    static let onVoces = role(dark: (20, 14, 44), light: (255, 255, 255))
    static let daySatFill = role(dark: (255, 136, 104), light: (255, 136, 104))
    static let daySunFill = role(dark: (88, 140, 255), light: (88, 140, 255))
    static let daySpecialFill = role(dark: (238, 150, 255), light: (238, 150, 255))
    static let jovenesFill = role(dark: (255, 214, 56), light: (255, 214, 56))
    static let kidsFill = role(dark: (73, 209, 188), light: (73, 209, 188))
    static let onFill = onBrand
    /// «Falta» as a solid mark, one value in both themes.
    static let missingFill = role(dark: (248, 176, 10), light: (248, 176, 10))
    /// What is written on the green of «tú» when it is a solid shape.
    static let onPositive = role(dark: (4, 28, 16), light: (255, 255, 255))

    // The light of a page: its day's colour, deep in dark and pale in light, so the page's own ink reads on it (`DayLight`).
    static let glowSat = role(dark: (166, 60, 36), light: (255, 198, 180))
    static let glowSun = role(dark: (38, 78, 200), light: (184, 206, 255))
    static let glowSpecial = role(dark: (134, 52, 162), light: (240, 200, 252))
    static let glowJovenes = role(dark: (124, 94, 0), light: (255, 230, 138))
    static let glowKids = role(dark: (0, 108, 98), light: (170, 236, 224))

    /// A glow for a hue with none of its own (a group of Jóvenes): the hue itself, taken down in dark and up in light.
    static func glow(_ hue: Color) -> Color {
        Color(uiColor: UIColor { traits in
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            UIColor(hue).resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)).getRed(&r, green: &g, blue: &b, alpha: &a)
            let up = traits.userInterfaceStyle == .light
            let mix = { (v: CGFloat) -> CGFloat in up ? v + (1 - v) * 0.62 : v * 0.52 }
            return UIColor(red: mix(r), green: mix(g), blue: mix(b), alpha: 1)
        })
    }

    /// The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
    /// `accent` is a navy made for words, and filled with it nothing looked like Backstage. Its words are `onBrand` (9.5:1).
    static let brand = role(dark: (0, 191, 255), light: (0, 191, 255))
    static let onBrand = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1).
    static let brandEdge = role(dark: (0, 191, 255), light: (0, 110, 170))
    /// `--skeleton-base` and `--skeleton-sweep`: what is loading, and the light over it. In dark the base is a little
    /// stronger than the web's (0.18): here it sits on cards, where that one is lost.
    static let skeleton = tint(dark: (0, 53, 114), 0.35, light: (0, 31, 63), 0.10)
    static let skeletonLight = tint(dark: (0, 191, 255), 0.14, light: (0, 53, 114), 0.18)
    /// `--brand-radius-panel`.
    static let panelRadius: CGFloat = 16
    /// A whole card's.
    static let cardRadius: CGFloat = 24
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

/// A day's colour (`SERVICE_TONE`): the rail and the date leaf's band, never anything else.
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
        case .sunday: BS.daySun
        case .saturday: BS.daySat
        case .special: BS.daySpecial
        }
    }

    var fill: Color {
        switch self {
        case .sunday: BS.daySunFill
        case .saturday: BS.daySatFill
        case .special: BS.daySpecialFill
        }
    }

    /// The light of a page about this day.
    var glow: Color {
        switch self {
        case .sunday: BS.glowSun
        case .saturday: BS.glowSat
        case .special: BS.glowSpecial
        }
    }

    var wash: Color { color.opacity(self == .special ? 0.16 : 0.14) }
}

/// The title of a section («Setlist», «Equipo», «Enero 2027»): the display face, big enough to be found while the page
/// moves, with an optional count after it. `hairline` is what older callers asked for; the size does that work now.
struct SheetTitle: View {
    let text: String
    var hairline = false
    var count: Int?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(text)
                .foregroundStyle(BS.ink)
                .bigTitle()
                // Shrinks only for want of width, never because a parent is short of height.
                .fixedSize(horizontal: false, vertical: true)
                .layoutPriority(1)
            if let count {
                Text("\(count)")
                    .monospacedDigit()
                    .foregroundStyle(BS.inkDim)
            }
            Spacer(minLength: 0)
        }
        .font(.bsDisplay(24, relativeTo: .title3))
        .accessibilityElement(children: .combine)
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

/// The day's light on a card's top corner.
struct CornerLight: View {
    let color: Color
    var body: some View {
        GeometryReader { box in
            RadialGradient(colors: [color.opacity(0.32), color.opacity(0)], center: .topLeading, startRadius: 0, endRadius: min(box.size.width, 460) * 0.85)
                .frame(height: min(box.size.height, 260), alignment: .top)
                .clipped()
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The light of the page itself: the colour of what it is about, whole behind the clock and the island and gone a little
/// under half way down. It is the page's content, so it leaves with it as the page scrolls, and pulling down shows more.
struct DayLight: View {
    let color: Color
    var height: CGFloat = 520

    /// Enough to fill what a pull can uncover.
    private static let above: CGFloat = 900

    var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(color).frame(height: Self.above)
            LinearGradient(
                stops: [
                    .init(color: color, location: 0),
                    .init(color: color.opacity(0.74), location: 0.26),
                    .init(color: color.opacity(0.30), location: 0.60),
                    .init(color: color.opacity(0), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .frame(height: height)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, -Self.above)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// `.brand-surface`: the opaque card, lifted by its shadow and lit from its top corner in its day's colour. No rail and no
/// frame: on a dark page only a hairline of light along its top says where it begins.
struct CardSurface: ViewModifier {
    @Environment(\.colorSchemeContrast) private var contrast
    var tone: ServiceTone?
    var light: Color?

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: BS.cardRadius, style: .continuous)
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background { if let lit = light ?? tone?.fill { CornerLight(color: lit) } }
            .background(BS.card)
            .clipShape(shape)
            .overlay(
                shape.strokeBorder(
                    LinearGradient(
                        colors: [BS.ink.opacity(contrast == .increased ? 0.5 : 0.14), BS.ink.opacity(contrast == .increased ? 0.5 : 0.04)],
                        startPoint: .top, endPoint: .bottom
                    ),
                    lineWidth: 1
                )
            )
            .shadow(color: .black.opacity(0.10), radius: 2, y: 1)
            .shadow(color: .black.opacity(0.14), radius: 14, y: 8)
    }
}

/// The bar that floats, on the system's soft edge. Once the page has moved, a veil of its own colour comes behind the bar:
/// the mark and the hour are read on it and not on a cover that passes. At rest there is none, so the light reaches the island.
@available(iOS 26.0, *)
private struct FloatingTop<Bar: View>: ViewModifier {
    let bar: Bar
    @State private var moved = false

    func body(content: Content) -> some View {
        content
            .safeAreaBar(edge: .top, spacing: 0) {
                bar.background(alignment: .bottom) {
                    LinearGradient(
                        stops: [.init(color: BS.base.opacity(0.94), location: 0), .init(color: BS.base.opacity(0.80), location: 0.62), .init(color: BS.base.opacity(0), location: 1)],
                        startPoint: .top, endPoint: .bottom
                    )
                    .padding(.bottom, -18)
                    .ignoresSafeArea(edges: .top)
                    .opacity(moved ? 1 : 0)
                    .animation(Motion.fade, value: moved)
                    .allowsHitTesting(false)
                }
            }
            .scrollEdgeEffectStyle(.soft, for: .top)
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 90 } action: { _, now in moved = now }
    }
}

extension View {
    func cardSurface(tone: ServiceTone? = nil, light: Color? = nil) -> some View { modifier(CardSurface(tone: tone, light: light)) }

    /// The page this light is behind.
    func dayLight(_ color: Color?, height: CGFloat = 520) -> some View {
        background(alignment: .top) {
            if let color {
                DayLight(color: color, height: height)
                    .animation(Motion.fade, value: color)
            }
        }
    }

    /// A control that floats over the page: the system's glass from iOS 26, the material it always had before.
    @ViewBuilder
    func glass<S: Shape>(_ shape: S, interactive: Bool = true) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(interactive), in: shape)
        } else {
            background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(BS.ink.opacity(0.12), lineWidth: 1))
        }
    }

    /// What floats at the top of a page. From iOS 26 the page dissolves softly behind it; before, behind a veil that
    /// fades. Neither draws a strip.
    @ViewBuilder
    func floatingTop<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            modifier(FloatingTop(bar: bar()))
        } else {
            safeAreaInset(edge: .top, spacing: 0) {
                bar().background {
                    Rectangle()
                        .fill(.ultraThinMaterial)
                        .mask(LinearGradient(stops: [.init(color: .black, location: 0.55), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
                        .padding(.bottom, -10)
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                }
            }
        }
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
