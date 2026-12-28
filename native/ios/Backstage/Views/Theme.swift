import SwiftUI
import UIKit

// Backstage's design system, ported from the web (app/brand.css, app/brandFonts.ts, ADR-0070,
// ADR-0071, ADR-0088) so the app and the web read as one product:
// - near-black neutral surfaces and their light counterparts (the app follows the device): the page carries no hue of
//   its own, so every colour on it is a role («Luz y consola», the 2.0 study): what a page is ABOUT lights it from the
//   top edge (`StageLight`), what a finger does lives in glass at the foot (`ConsoleGlass`);
// - three faces: Advent Pro for display, Urbanist for body, Jura for small-caps labels;
// - cyan is what a finger touches and nothing else; a DAY has its own colour (coral the Saturday, blue the Sunday,
//   plum a special service) as a SOLID block with its name written on it; green is «tú» and nothing else; rose is
//   the musical key and nothing else, a solid block too; a chord is sky.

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

    static let base = role(dark: (11, 11, 14), light: (245, 244, 240))
    /// `--surface-card`: the raised-alt navy in dark, white in light.
    static let card = role(dark: (22, 23, 28), light: (255, 255, 255))
    static let raised = role(dark: (34, 35, 42), light: (255, 255, 255))
    static let ink = role(dark: (240, 241, 244), light: (17, 18, 22))
    static let inkMuted = role(dark: (204, 207, 214), light: (48, 51, 58))
    static let inkDim = role(dark: (150, 154, 164), light: (88, 92, 102))

    // A day's colour, never a state and never something to touch. Two values each: the one for the few WORDS and dots
    // that name it (`daySaturday`…), and the one for the solid BLOCK that says which day it is (`dayFill…`: the date
    // leaf's head, a service's band). In dark the block is deep with white words on it, in light bright with dark ones
    // (`onDay`), so the status bar reads over a band that runs to the top of the screen: white in dark, black in light.
    /// It is a Saturday.
    static let daySaturday = role(dark: (255, 134, 122), light: (176, 50, 30))
    /// It is a Sunday.
    static let daySunday = role(dark: (124, 170, 255), light: (28, 84, 204))
    /// It is a special service.
    static let daySpecial = role(dark: (216, 146, 234), light: (132, 38, 156))
    /// It belongs to Oasis Kids.
    static let ministryKids = role(dark: (118, 226, 196), light: (0, 106, 88))
    /// It belongs to all of Jóvenes (a group has its own colour, `JovenesTone`).
    static let ministryJovenes = role(dark: (250, 212, 76), light: (116, 84, 0))
    static let dayFillSaturday = role(dark: (255, 134, 122), light: (244, 124, 96))
    static let dayFillSunday = role(dark: (124, 170, 255), light: (104, 150, 255))
    static let dayFillSpecial = role(dark: (216, 146, 234), light: (204, 128, 224))
    /// Words on a block: 4.6:1 or more on each of them, in both themes; each block 3:1 or more from the page and a card.
    static let onDay = role(dark: (16, 17, 22), light: (16, 17, 22))
    /// The key as a block: rose behind, `onKey` on it (8.4:1 in dark, 5.9:1 in light).
    static let keyFill = role(dark: (244, 156, 204), light: (168, 52, 116))
    static let onKey = role(dark: (40, 12, 30), light: (255, 255, 255))
    static let accent = role(dark: (0, 191, 255), light: (0, 53, 114))
    static let warning = role(dark: (245, 158, 11), light: (120, 53, 15))
    static let info = role(dark: (167, 139, 250), light: (76, 29, 149))
    static let positive = role(dark: (55, 245, 138), light: (15, 107, 52))
    /// `--negative-fg`: what a tap takes away («Quitar de Coro»), never a state.
    static let negative = role(dark: (248, 113, 113), light: (161, 27, 27))
    static let key = role(dark: (244, 156, 204), light: (168, 52, 116))
    /// The tempo and its click, and nothing else: lime.
    static let tempo = role(dark: (198, 232, 96), light: (78, 104, 0))
    /// Who sings (the «Voces» of a team), and nothing else: lilac.
    static let voices = role(dark: (198, 176, 255), light: (98, 62, 190))
    /// A chord over its word, and nothing else: in light the accent is a navy an eye takes for the words' own ink. At
    /// least 5.1:1 on the page and on a card. The same value on the web and Android.
    static let chord = role(dark: (146, 214, 255), light: (0, 104, 164))
    /// The web's `--availability-fg`: the one meaning «no puedo» (M-D1 D8). Never Saturday's `warning`.
    /// For fills, dots, borders and icons; WORDS in this colour take `availabilityInk`.
    static let availability = role(dark: (249, 115, 22), light: (234, 88, 12))
    /// «No puedo» as text on the page or a card: in light the orange above reads at 3.3:1, this at 4.8:1.
    /// Also the solid cell of a marked day whose number is the page's colour (Kids).
    static let availabilityInk = role(dark: (249, 115, 22), light: (194, 65, 12))
    /// The same, on its own orange wash (a marked day's number).
    static let availabilityInkOnFill = role(dark: (249, 115, 22), light: (154, 52, 18))

    /// `SHEET_TITLE`'s ink: ink-muted at 50 % in dark, 70 % in light.
    static let sheetTitle = Color(uiColor: UIColor { traits in
        let light = traits.userInterfaceStyle == .light
        return rgb(light ? (48, 51, 58) : (204, 207, 214)).withAlphaComponent(light ? 0.78 : 0.62)
    })

    /// The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
    /// `accent` is a navy made for words, and filled with it nothing looked like Backstage. Its words are `onBrand` (9.5:1).
    static let brand = role(dark: (0, 191, 255), light: (0, 191, 255))
    static let onBrand = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1).
    static let brandEdge = role(dark: (0, 191, 255), light: (0, 110, 170))
    /// `--skeleton-base` and `--skeleton-sweep`: what is loading, and the light over it. In dark the base is a little
    /// stronger than the web's (0.18): here it sits on cards, where that one is lost.
    static let skeleton = tint(dark: (240, 241, 244), 0.10, light: (17, 18, 22), 0.10)
    static let skeletonLight = tint(dark: (240, 241, 244), 0.10, light: (255, 255, 255), 0.55)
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

    var wash: Color { color.opacity(self == .special ? 0.16 : 0.14) }
}

/// The section title of a sheet («SETLIST», «EQUIPO», «PRÓXIMO SERVICIO»): Jura, uppercase,
/// tracked 0.22 em, with an optional hairline to the edge and a count after it.
struct SheetTitle: View {
    let text: String
    var hairline = false
    var count: Int?

    var body: some View {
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

/// `.brand-surface`: the opaque card with a hairline edge, a soft shadow and the panel radius. A day's card is lit from
/// its top by the day's colour, a light that falls on the dark card and goes out before the middle (`StageLight`); the
/// day's name is written on it, so the light is never the only thing that says which day it is.
struct CardSurface: ViewModifier {
    var tone: ServiceTone?

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .top) {
                if let tone {
                    StageLight(color: tone.fill, strength: 0.8).frame(height: 170)
                }
            }
            .background(BS.card)
            .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.08), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.10), radius: 2, y: 1)
            .shadow(color: .black.opacity(0.14), radius: 14, y: 8)
    }
}

// MARK: Luz (what a page is about lights it from above)

/// The light of a stage, falling from the top edge: the colour of what the page is about (the day of a service, a
/// song's cover, a group of Jóvenes), brightest where the page's name stands and gone before the content starts. A
/// wash and never a block: words on it are the page's own ink, and it never says anything by itself.
struct StageLight: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.horizontalSizeClass) private var sizeClass
    let color: Color
    var strength: Double = 1
    /// On a wide screen the page is a column: the light fades before its sides instead of ending on them.
    var softSides = false

    var body: some View {
        // «Aumentar contraste»: half the light, so the words on it keep their full contrast.
        let a = strength * (scheme == .light ? 0.50 : 0.46) * (contrast == .increased ? 0.5 : 1)
        ZStack {
            LinearGradient(
                stops: [
                    .init(color: color.opacity(a * 0.62), location: 0),
                    .init(color: color.opacity(a * 0.34), location: 0.45),
                    .init(color: color.opacity(a * 0.10), location: 0.8),
                    .init(color: color.opacity(0), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            // The lamp itself, above the leading corner: where a page's number or title stands.
            EllipticalGradient(
                stops: [.init(color: color.opacity(a * 0.55), location: 0), .init(color: color.opacity(0), location: 1)],
                center: UnitPoint(x: 0.18, y: 0), startRadiusFraction: 0, endRadiusFraction: 0.85
            )
        }
        .mask {
            if softSides, sizeClass == .regular {
                LinearGradient(
                    stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.2), .init(color: .black, location: 0.8), .init(color: .clear, location: 1)],
                    startPoint: .leading, endPoint: .trailing
                )
            } else {
                Color.black
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// A page's own colour with the light of what it is about fixed at its top, under the status bar and the island. It
/// does not scroll: what scrolls passes over it. On a wide screen it fades before the column's sides.
struct PageBackdrop: View {
    static let lightHeight: CGFloat = 380
    var light: Color?

    var body: some View {
        BS.base
            .overlay(alignment: .top) {
                if let light {
                    StageLight(color: light, softSides: true).frame(height: Self.lightHeight)
                }
            }
            .animation(Motion.fade, value: light)
            .ignoresSafeArea()
    }
}

extension EnvironmentValues {
    /// The light of the page, which its floating top bar repeats behind itself so that what scrolls under the bar
    /// fades into the very same colours.
    @Entry var pageLight: Color? = nil
}

/// Behind a page's floating buttons: the page's own backdrop again (its colour and, where it has one, the very same
/// light, both fixed to the top of the screen), fading out at its foot. Nothing shows at rest, no seam; what scrolls
/// under the buttons and the status bar fades into it instead of crossing the clock.
struct LightVeil: View {
    @Environment(\.pageLight) private var pageLight
    /// How far past the bar's foot the fade runs.
    var overhang: CGFloat = 18

    var body: some View {
        BS.base
            .overlay(alignment: .top) {
                if let pageLight {
                    StageLight(color: pageLight, softSides: true).frame(height: PageBackdrop.lightHeight)
                }
            }
            .clipped()
            .mask(
                LinearGradient(
                    stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.66), .init(color: .black.opacity(0.8), location: 0.84), .init(color: .clear, location: 1)],
                    startPoint: .top, endPoint: .bottom
                )
            )
            .padding(.bottom, -overhang)
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
    }
}

// MARK: Consola (what a finger does lives at the foot, in glass)

/// The console: one bar of glass at the foot of a page, within a thumb's reach, holding what is done on that page (a
/// song's key, its letter, Atril and play). Liquid Glass from iOS 26, the regular material before.
struct ConsoleGlass<S: Shape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: shape)
        } else {
            content
                .background(.regularMaterial, in: shape)
                .overlay(shape.stroke(BS.ink.opacity(0.12), lineWidth: 1))
                .shadow(color: .black.opacity(0.18), radius: 16, y: 6)
        }
    }
}

extension View {
    func consoleGlass<S: Shape>(in shape: S) -> some View { modifier(ConsoleGlass(shape: shape)) }
}

/// What floats over a page (the way back, the bell, the ministry's name): the system's Liquid Glass from iOS 26, which
/// takes the colour of whatever passes beneath it; before that, the thin material with a hairline. With «Reducir
/// transparencia» the system itself draws both solid.
struct FloatingGlass<S: Shape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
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
    func cardSurface(tone: ServiceTone? = nil) -> some View { modifier(CardSurface(tone: tone)) }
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
