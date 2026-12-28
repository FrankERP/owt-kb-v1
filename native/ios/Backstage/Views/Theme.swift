import SwiftUI
import UIKit

// Backstage's design system («Cartelera», iOS): a stage black or a paper page where colour comes in few, large, flat
// blocks, each with one job.
// - A DAY is a poster: lilac Saturday, lime Sunday, papaya special (`ServiceTone.paint`), up to the top edge of the phone,
//   under the glass of the bar. A song is a poster in its own cover's colour (`CoverPaint`).
// - Cyan is what is touched, green is «tú», amber is «falta», rose is the musical key, sky is a chord.
// - Dates are blocks, songs are squares, people are circles: a screen reads without its colours.
// - Three faces: Advent Pro for display, Urbanist for body, Jura for small labels. The system's own controls (menus,
//   alerts, the tab bar) keep the system's.

enum BS {
    private static func rgb(_ c: (Double, Double, Double)) -> UIColor {
        UIColor(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255, alpha: 1)
    }

    /// One role with its dark and light values (brand.css `:root` and its light branch).
    private static func role(
        dark: (Double, Double, Double), light: (Double, Double, Double),
        strong: (dark: (Double, Double, Double), light: (Double, Double, Double))? = nil
    ) -> Color {
        Color(uiColor: UIColor { traits in
            let day = traits.userInterfaceStyle == .light
            if let strong, traits.accessibilityContrast == .high { return rgb(day ? strong.light : strong.dark) }
            return rgb(day ? light : dark)
        })
    }

    /// The same with its own transparency on each side.
    private static func tint(dark: (Double, Double, Double), _ onDark: Double, light: (Double, Double, Double), _ onLight: Double) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .light ? rgb(light).withAlphaComponent(onLight) : rgb(dark).withAlphaComponent(onDark)
        })
    }

    // Neutrals: a stage black and a paper white, neither of them blue, so the only colours on a screen are the ones that
    // say something. `strong` is what each one becomes under «Aumentar contraste».
    static let base = role(dark: (14, 14, 15), light: (243, 240, 233))
    static let card = role(dark: (28, 28, 30), light: (255, 255, 255))
    static let raised = role(dark: (44, 44, 47), light: (232, 228, 219))
    static let ink = role(dark: (246, 243, 236), light: (22, 20, 17))
    static let inkMuted = role(dark: (206, 202, 193), light: (62, 58, 50), strong: ((236, 233, 226), (36, 33, 28)))
    static let inkDim = role(dark: (166, 162, 153), light: (95, 90, 79), strong: ((206, 202, 193), (62, 58, 50)))
    /// Cyan: what a finger touches and where you are. Filled (`brand`) it is the one thing to do on the screen; as words
    /// or a glyph it is a way to go or the place you are in.
    static let accent = role(dark: (0, 191, 255), light: (0, 84, 138))
    /// Amber: something is missing or waits. Never a day.
    static let warning = role(dark: (255, 178, 40), light: (128, 60, 0))
    static let info = role(dark: (150, 190, 240), light: (36, 78, 138))
    /// Green: you, and nothing else but «ya está».
    static let positive = role(dark: (55, 245, 138), light: (10, 100, 48))
    /// `--negative-fg`: what a tap takes away («Quitar de Coro»), never a state.
    static let negative = role(dark: (255, 120, 112), light: (166, 24, 24))
    /// Rose: the musical key.
    static let key = role(dark: (246, 164, 208), light: (160, 40, 104))
    /// A chord over its word, and nothing else: sky, a step away from the cyan that is touched.
    static let chord = role(dark: (134, 214, 255), light: (0, 98, 150))
    /// The web's `--availability-fg`: the one meaning «no puedo» (M-D1 D8). Never Saturday's.
    /// For fills, dots, borders and icons; WORDS in this colour take `availabilityInk`.
    static let availability = role(dark: (249, 115, 22), light: (214, 78, 8))
    static let availabilityInk = role(dark: (255, 134, 54), light: (170, 56, 10))
    /// The same, on its own orange wash (a marked day's number).
    static let availabilityInkOnFill = role(dark: (255, 134, 54), light: (150, 48, 10))

    // MARK: Paint

    // Flat fills, the same in both themes, always under `onPaint`. A poster, the date of a card, a key's block: few and
    // large, never a glow, an edge or a tint.

    /// The words over any paint: 6.4:1 at the least.
    static let onPaint = role(dark: (20, 18, 14), light: (20, 18, 14))
    static let paintSaturday = role(dark: (184, 167, 248), light: (184, 167, 248))
    static let paintSunday = role(dark: (214, 226, 96), light: (214, 226, 96))
    static let paintSpecial = role(dark: (252, 148, 114), light: (252, 148, 114))
    /// The same three days as a mark or a word on the page: the paint itself at night, a darker one by day.
    static let daySaturday = role(dark: (184, 167, 248), light: (104, 78, 196))
    static let daySunday = role(dark: (214, 226, 96), light: (92, 102, 0))
    static let daySpecial = role(dark: (252, 148, 114), light: (178, 62, 24))
    static let dayKids = role(dark: (124, 216, 202), light: (0, 108, 98))
    static let paintKids = role(dark: (124, 216, 202), light: (124, 216, 202))
    static let paintKey = role(dark: (246, 164, 208), light: (246, 164, 208))
    static let paintWarning = role(dark: (255, 190, 66), light: (255, 190, 66))
    /// Jóvenes as a whole: bone at night, black by day, with the groups' stripe under it.
    static let paintJovenes = role(dark: (238, 234, 224), light: (22, 20, 17))
    /// The same beside another paint, where one number is written over both.
    static let paintJovenesShared = role(dark: (238, 234, 224), light: (214, 208, 194))
    static let onPaintJovenes = role(dark: (20, 18, 14), light: (246, 243, 236))

    /// A small label over something else («RAZÓN»): the quietest ink that still reads.
    static let sheetTitle = inkDim

    /// The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
    /// `accent` is a navy made for words, and filled with it nothing looked like Backstage. Its words are `onBrand` (9.5:1).
    static let brand = role(dark: (0, 191, 255), light: (0, 191, 255))
    static let onBrand = role(dark: (1, 6, 24), light: (1, 6, 24))
    /// Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1).
    static let brandEdge = role(dark: (0, 191, 255), light: (0, 116, 176))
    /// The thumb of a segmented control.
    static let thumb = role(dark: (66, 66, 70), light: (255, 255, 255))
    /// `--skeleton-base` and `--skeleton-sweep`: what is loading, and the light over it. In dark the base is a little
    /// stronger than the web's (0.18): here it sits on cards, where that one is lost.
    static let skeleton = tint(dark: (246, 243, 236), 0.09, light: (22, 20, 17), 0.08)
    static let skeletonLight = tint(dark: (246, 243, 236), 0.10, light: (255, 255, 255), 0.60)
    /// A card's corners: continuous and wide, the family of the phone's own.
    static let panelRadius: CGFloat = 22
    /// A block inside a card or a page (a note, the key, a date on its own).
    static let blockRadius: CGFloat = 14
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

/// A day's colour: Saturday lilac, Sunday lime, a special papaya. `paint` is the fill of a poster or a date, under
/// `BS.onPaint`; `color` is the same day as a small mark or a word on the page.
enum ServiceTone {
    case sunday, saturday, special

    init(_ kind: AppService.Kind) {
        switch kind {
        case .sunday: self = .sunday
        case .saturday: self = .saturday
        case .special: self = .special
        }
    }

    var paint: Color {
        switch self {
        case .sunday: BS.paintSunday
        case .saturday: BS.paintSaturday
        case .special: BS.paintSpecial
        }
    }

    var color: Color {
        switch self {
        case .sunday: BS.daySunday
        case .saturday: BS.daySaturday
        case .special: BS.daySpecial
        }
    }

    var wash: Color { paint.opacity(0.22) }
}

/// A section's title («Setlist», «Equipo», «Próximo servicio»): the display face in the page's own ink, as large as a
/// system section header, with how many there are after it. It is what tells one section from the next, so there is no line.
struct SheetTitle: View {
    let text: String
    /// Takes the whole width of its page.
    var hairline = false
    var count: Int?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(text)
                .font(.bsDisplay(25, relativeTo: .title2))
                .foregroundStyle(BS.ink)
                .bigTitle()
                // Shrinks only for want of width, never because a parent is short of height.
                .fixedSize(horizontal: false, vertical: true)
                .layoutPriority(1)
            if let count {
                Text("\(count)")
                    .font(.bsDisplay(25, relativeTo: .title2))
                    .monospacedDigit()
                    .foregroundStyle(BS.inkDim)
            }
            if hairline { Spacer(minLength: 0) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The app's one segmented control, for one value among a few: the system's own shape (one track, a thumb that slides) with
/// the app's face, because the system's does not grow with the text size. The chosen one is in the cyan of «here you are»,
/// as in the tab bar; the filled cyan stays for what a button does. It scrolls sideways when it does not fit.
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
                HStack(spacing: 0) {
                    ForEach(segments) { segment in
                        chip(segment).id(segment.value)
                    }
                }
                .background(Capsule().fill(BS.ink.opacity(0.08)).padding(.vertical, 1))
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
                        .background(Capsule().fill(BS.accent.opacity(0.16)))
                }
            }
            .foregroundStyle(on ? BS.accent : BS.inkMuted)
            .padding(.horizontal, 15)
            .frame(minHeight: 36)
            .background {
                if on {
                    Capsule().fill(BS.thumb)
                        .shadow(color: .black.opacity(0.12), radius: 3, y: 1)
                        .matchedGeometryEffect(id: "on", in: indicator)
                }
            }
            .padding(.horizontal, 3)
            // Drawn at 36, touched at 44.
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityLabel(segment.spoken ?? segment.count.map { $0 > 0 ? "\(segment.label), \($0)" : segment.label } ?? segment.label)
    }
}

/// A card: one step up from the page, with no edge, shadow or rail. Its day is said by the date it carries (`DateLeaf`,
/// `DateSide`), so `tone` draws nothing; an edge shows only under «Aumentar contraste».
struct CardSurface: ViewModifier {
    @Environment(\.colorSchemeContrast) private var contrast
    var tone: ServiceTone?

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BS.card)
            .clipShape(shape)
            .overlay { if contrast == .increased { shape.strokeBorder(BS.ink.opacity(0.5), lineWidth: 1) } }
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
        foregroundStyle(on ? BS.accent : BS.inkMuted)
            .background(shape.fill(on ? BS.thumb : BS.ink.opacity(0.07)))
            .overlay(shape.strokeBorder(on ? BS.accent.opacity(0.7) : .clear, lineWidth: 1))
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
