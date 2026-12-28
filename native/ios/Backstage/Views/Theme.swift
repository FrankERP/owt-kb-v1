import SwiftUI
import UIKit

// Backstage's design system, ported from the web (app/brand.css, app/brandFonts.ts, ADR-0070,
// ADR-0071, ADR-0088) so the app and the web read as one product:
// - the navy surfaces and their light counterparts (the app follows the device, like the web);
// - three faces: Advent Pro for display, Urbanist for body, Jura for small-caps labels;
// - cyan for navigation and the Sunday, amber the Saturday, violet a special service — a DAY's
//   colour on its rail and its date leaf only; green is «tú» and nothing else; rose is the
//   musical key and nothing else (and inside a day card the key stays ink).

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
    static let inkDim = role(dark: (154, 163, 177), light: (82, 92, 108))
    static let accent = role(dark: (0, 191, 255), light: (0, 60, 112))
    static let warning = role(dark: (248, 176, 10), light: (116, 54, 0))
    static let info = role(dark: (150, 160, 255), light: (62, 58, 168))
    static let positive = role(dark: (55, 245, 138), light: (10, 98, 60))
    /// `--negative-fg`: what a tap takes away («Quitar de Coro»), never a state.
    static let negative = role(dark: (255, 104, 126), light: (172, 10, 66))
    static let key = role(dark: (241, 158, 196), light: (170, 52, 116))
    /// The key as a block: the same rose in both themes, with `onFill` over it.
    static let keyFill = role(dark: (241, 158, 196), light: (241, 158, 196))

    // «Fin de semana» (muestra 2.0): each day and each ministry has ONE colour. As words or a dot it takes the value of
    // its theme; as a block (`…Fill`) the vivid value in both, with `onFill` over it.
    /// It is a Saturday.
    static let daySaturday = role(dark: (255, 136, 104), light: (182, 58, 8))
    /// It is a Sunday.
    static let daySunday = role(dark: (88, 140, 255), light: (29, 85, 227))
    /// It is a special service.
    static let daySpecial = role(dark: (238, 150, 255), light: (151, 41, 177))
    static let daySaturdayFill = role(dark: (255, 136, 104), light: (255, 136, 104))
    static let daySundayFill = role(dark: (104, 152, 255), light: (104, 152, 255))
    static let daySpecialFill = role(dark: (238, 150, 255), light: (238, 150, 255))
    /// It belongs to all of Jóvenes.
    static let ministryJovenes = role(dark: (255, 214, 56), light: (116, 92, 0))
    static let ministryJovenesFill = role(dark: (255, 214, 56), light: (255, 214, 56))
    /// It belongs to Oasis Kids.
    static let ministryKids = role(dark: (73, 209, 188), light: (6, 107, 121))
    static let ministryKidsFill = role(dark: (73, 209, 188), light: (73, 209, 188))
    /// The words over any vivid block: 7:1 or more on every one of them.
    static let onFill = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// «Tú» on that dark ink, the same green in both themes.
    static let mineOnFill = role(dark: (55, 245, 138), light: (55, 245, 138))
    /// A song's tempo.
    static let tempo = role(dark: (199, 222, 120), light: (82, 100, 8))
    /// Whoever sings.
    static let voices = role(dark: (190, 176, 255), light: (104, 72, 195))
    /// Whoever plays.
    static let band = role(dark: (134, 220, 204), light: (0, 109, 89))
    /// Whoever is in the booth.
    static let booth = role(dark: (227, 193, 138), light: (126, 85, 23))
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
    static let sheetTitle = Color(uiColor: UIColor { traits in
        let light = traits.userInterfaceStyle == .light
        return rgb(light ? (45, 54, 68) : (204, 211, 221)).withAlphaComponent(light ? 0.78 : 0.62)
    })

    /// The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
    /// `accent` is a navy made for words, and filled with it nothing looked like Backstage. Its words are `onBrand` (9.5:1).
    static let brand = role(dark: (0, 191, 255), light: (0, 191, 255))
    static let onBrand = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1).
    static let brandEdge = role(dark: (0, 191, 255), light: (0, 110, 170))
    /// `--skeleton-base` and `--skeleton-sweep`: what is loading, and the light over it. In dark the base is a little
    /// stronger than the web's (0.18): here it sits on cards, where that one is lost.
    static let skeleton = tint(dark: (236, 240, 245), 0.08, light: (17, 21, 28), 0.08)
    static let skeletonLight = tint(dark: (236, 240, 245), 0.10, light: (17, 21, 28), 0.10)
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

    /// The day as words, a dot or a line.
    var color: Color {
        switch self {
        case .sunday: BS.daySunday
        case .saturday: BS.daySaturday
        case .special: BS.daySpecial
        }
    }

    /// The day as a block, with `BS.onFill` over it.
    var fill: Color {
        switch self {
        case .sunday: BS.daySundayFill
        case .saturday: BS.daySaturdayFill
        case .special: BS.daySpecialFill
        }
    }

    var wash: Color { color.opacity(0.16) }
}

/// The day's light on a dark surface: its colour falls from the top corner and goes out. A depth, never a picture.
struct DayLight: View {
    let color: Color
    var strength: Double = 0.22
    var reach: CGFloat = 260

    var body: some View {
        RadialGradient(colors: [color.opacity(strength), color.opacity(0)], center: .topLeading, startRadius: 0, endRadius: reach)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

extension View {
    /// What floats over a page: the system's glass from iOS 26, the thin material with a hairline before it. With «Reducir
    /// transparencia» the system makes either one solid.
    @ViewBuilder
    func floatingGlass(_ shape: some Shape, interactive: Bool = true) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            background(.ultraThinMaterial, in: shape)
                .overlay(shape.stroke(BS.ink.opacity(0.12), lineWidth: 1))
        }
    }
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

/// `.brand-surface`: the opaque card with a hairline edge, a soft shadow and the panel radius,
/// with the day's 3 pt rail on its leading edge when a tone is given.
struct CardSurface: ViewModifier {
    var tone: ServiceTone?

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                BS.card
                if let tone { DayLight(color: tone.fill) }
            }
            .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.08), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.10), radius: 1, y: 1)
            .shadow(color: .black.opacity(0.14), radius: 12, y: 8)
    }
}

extension View {
    func cardSurface(tone: ServiceTone? = nil) -> some View { modifier(CardSurface(tone: tone)) }
}

/// The house button: the brand's cyan with dark words, in both themes. `hugs`: only as wide as its words, beside others.
struct BrandButtonStyle: ButtonStyle {
    var hugs = false
    /// The same button where another one beside it is the one to press: ink on a quiet fill.
    var quiet = false
    /// In half a screen: smaller words on one line, still 44 pt to touch.
    var compact = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(compact ? 15 : 17, .semibold))
            .foregroundStyle(quiet ? BS.ink : BS.onBrand)
            .lineLimit(hugs || compact ? 1 : nil)
            .minimumScaleFactor(compact ? 0.8 : 1)
            .padding(.horizontal, compact ? 10 : hugs ? 24 : 20)
            .frame(minHeight: compact ? 44 : 50)
            .frame(maxWidth: hugs ? nil : .infinity)
            .background(Capsule().fill(quiet ? BS.ink.opacity(0.07) : BS.brand))
            .overlay(Capsule().strokeBorder(quiet ? BS.ink.opacity(0.16) : BS.brandEdge, lineWidth: 1))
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
