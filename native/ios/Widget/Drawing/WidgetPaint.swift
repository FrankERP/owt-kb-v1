import SwiftUI
import UIKit
import WidgetKit
#if WIDGET_TESTS
@testable import Backstage
#endif

// What the three widgets are painted with (native/ios/WIDGET.md). This folder is compiled into the widget and, so that CI
// can draw it, into the unit tests; never into the app. It names nothing of the app but `NextServicePlan`.

/// How the system asks for it: in colour, in the one tint of a tinted or clear Home Screen, or in the Lock Screen's white.
enum WidgetLook: Equatable { case full, tinted, vibrant }

extension EnvironmentValues {
    @Entry var widgetLook: WidgetLook = .full
    /// Drawn with no card behind (StandBy, an iPad's Lock Screen): on black, whose own edge the blocks no longer reach.
    @Entry var widgetBare: Bool = false
}

/// The colours, `BS`'s own (`Theme.swift`, which draws the whole app and is not compiled here); `WidgetPaintTests` keeps the
/// two equal. They are picked by hand for each appearance, since the system keeps a widget's drawing and not its code.
struct WidgetPaint: Equatable {
    var dark = true
    var look = WidgetLook.full

    struct RGB: Equatable {
        let red, green, blue: Double
        init(_ red: Double, _ green: Double, _ blue: Double) { (self.red, self.green, self.blue) = (red, green, blue) }
        var color: Color { Color(.sRGB, red: red / 255, green: green / 255, blue: blue / 255) }
    }

    private var full: Bool { look == .full }
    private func pick(_ onDark: RGB, _ onLight: RGB) -> RGB { dark ? onDark : onLight }

    var cardRGB: RGB { pick(.init(20, 24, 31), .init(255, 255, 255)) }
    var inkRGB: RGB { pick(.init(236, 240, 245), .init(17, 21, 28)) }
    var mutedRGB: RGB { pick(.init(204, 211, 221), .init(45, 54, 68)) }
    var dimRGB: RGB { pick(.init(160, 169, 183), .init(82, 92, 108)) }
    var mineRGB: RGB { pick(.init(55, 245, 138), .init(10, 98, 60)) }
    var actionRGB: RGB { pick(.init(0, 191, 255), .init(0, 60, 112)) }
    static let onDayRGB = RGB(1, 6, 24)
    static let keyRGB = RGB(241, 158, 196)
    static let onKeyRGB = RGB(40, 12, 30)

    func fillRGB(_ kind: NextServicePlan.Service.Kind) -> RGB {
        switch kind {
        case .saturday: .init(255, 136, 104)
        case .sunday: .init(88, 140, 255)
        case .special: .init(238, 150, 255)
        }
    }

    /// The block where its light is weakest.
    func farRGB(_ kind: NextServicePlan.Service.Kind) -> RGB {
        switch kind {
        case .saturday: pick(.init(232, 102, 70), .init(244, 116, 84))
        case .sunday: pick(.init(74, 122, 240), .init(76, 126, 246))
        case .special: pick(.init(214, 120, 236), .init(224, 132, 244))
        }
    }

    /// The day's name as a word, off its block.
    func wordRGB(_ kind: NextServicePlan.Service.Kind) -> RGB {
        switch kind {
        case .saturday: pick(.init(255, 136, 104), .init(182, 58, 8))
        case .sunday: pick(.init(88, 140, 255), .init(29, 85, 227))
        case .special: pick(.init(238, 150, 255), .init(151, 41, 177))
        }
    }

    /// How strong the light is that the block throws on what is beside it: the block's own colour.
    func glowStrength(_ kind: NextServicePlan.Service.Kind) -> Double {
        switch kind {
        case .saturday: 0.30
        case .sunday: dark ? 0.32 : 0.26
        case .special: dark ? 0.26 : 0.30
        }
    }

    // Out of full colour every hue is lost and only how solid a thing is counts: all is white, and a block is a veil.
    var card: Color { cardRGB.color }
    var ink: Color { full ? inkRGB.color : .white }
    /// The quietest words allowed where a day's light falls: `dim` reads at 4.2:1 there.
    var muted: Color { full ? mutedRGB.color : .white }
    var dim: Color { full ? dimRGB.color : .white.opacity(0.78) }
    var mine: Color { full ? mineRGB.color : .white }
    var action: Color { full ? actionRGB.color : .white }
    var hair: Color { full ? inkRGB.color.opacity(0.11) : .white.opacity(0.2) }
    var onDay: Color { full ? Self.onDayRGB.color : .white }
    var keyFill: Color { full ? Self.keyRGB.color : .white.opacity(0.2) }
    var onKey: Color { full ? Self.onKeyRGB.color : .white }

    func word(_ kind: NextServicePlan.Service.Kind) -> Color { full ? wordRGB(kind).color : .white }
    func glow(_ kind: NextServicePlan.Service.Kind) -> Color { full ? fillRGB(kind).color.opacity(glowStrength(kind)) : .clear }

    /// From where its light comes, to where it is weakest.
    func block(_ kind: NextServicePlan.Service.Kind, from: UnitPoint, to: UnitPoint) -> LinearGradient {
        let ends = full ? [fillRGB(kind).color, farRGB(kind).color] : [.white.opacity(0.26), .white.opacity(0.26)]
        return LinearGradient(colors: ends, startPoint: from, endPoint: to)
    }
}

/// The app's faces, by what each is for.
enum WidgetType: String {
    case display = "AdventPro-SemiBold"
    case label = "Jura-SemiBold"
    case regular = "Urbanist-Regular"
    case semibold = "Urbanist-SemiBold"
    case extrabold = "Urbanist-ExtraBold"

    /// Over the baseline, under it, and of a capital, for a size of 1 (the files' own tables).
    fileprivate var shape: (ascent: CGFloat, descent: CGFloat, capital: CGFloat) {
        switch self {
        case .display: (0.964, 0.232, 0.700)
        case .label: (0.965, 0.218, 0.633)
        case .regular, .semibold, .extrabold: (0.950, 0.250, 0.700)
        }
    }

    func width(_ words: String, _ size: CGFloat) -> CGFloat {
        let font = UIFont(name: rawValue, size: size) ?? .systemFont(ofSize: size)
        return (words as NSString).size(withAttributes: [.font: font]).width
    }

    /// The size, `size` at most, at which these words take no more than `room`.
    func fitting(_ words: String, _ size: CGFloat, in room: CGFloat, atLeast: CGFloat = 11) -> CGFloat {
        let wide = width(words, size)
        guard wide > room, wide > 0 else { return size }
        return max(atLeast, (size * room / wide * 2).rounded(.down) / 2)
    }
}

/// One widget's measures: the drawing was made for an iPhone Pro Max, and every other size is that one brought down.
struct WidgetPen {
    let paint: WidgetPaint
    /// This widget against the drawn one.
    let scale: CGFloat
    /// The person's text size, which moves the words and never the poster's own figures.
    let grow: CGFloat
    let bare: Bool

    /// A figure of the poster: a day, a block, a margin.
    func poster(_ size: CGFloat) -> CGFloat { size * scale }
    /// Words: never under 11 points.
    func words(_ size: CGFloat) -> CGFloat { max(11, size * scale * grow) }
    /// The same pen with its words growing no more than this, where there are too many lines for more.
    func growing(atMost most: CGFloat) -> WidgetPen { WidgetPen(paint: paint, scale: scale, grow: min(grow, most), bare: bare) }
    /// Words in a space that cannot give any more.
    func still(_ size: CGFloat) -> CGFloat { max(11, size * scale) }

    /// A bigger text stops growing at «xxLarge»: past it a setlist loses its titles and a poster its day.
    static func grow(_ size: DynamicTypeSize) -> CGFloat {
        switch size {
        case ...DynamicTypeSize.large: 1
        case .xLarge: 1.1
        default: 1.2
        }
    }
}

/// Every widget's outside: it measures the room and hands its pen down.
struct WidgetSheet<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetLook) private var look
    @Environment(\.widgetBare) private var bare
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The size it was drawn at.
    let drawn: CGSize
    @ViewBuilder let content: (WidgetPen, CGSize) -> Content

    var body: some View {
        GeometryReader { box in
            let scale = min(box.size.width / drawn.width, box.size.height / drawn.height, 1.15)
            content(
                WidgetPen(paint: WidgetPaint(dark: scheme == .dark, look: look), scale: scale, grow: WidgetPen.grow(typeSize), bare: bare),
                box.size
            )
            .frame(width: box.size.width, height: box.size.height)
            .clipped()
        }
    }
}

/// The sizes of the drawing, an iPhone Pro Max's and the iPad's.
enum WidgetDrawn {
    static let small = CGSize(width: 170, height: 170)
    static let medium = CGSize(width: 364, height: 170)
    static let large = CGSize(width: 364, height: 382)
    static let extraLarge = CGSize(width: 715, height: 337)
}

extension Text {
    /// One line in one of the app's faces. The size is already the final one (`WidgetPen`).
    func face(_ type: WidgetType, _ size: CGFloat, _ color: Color, tracking: CGFloat = 0) -> Text {
        font(.custom(type.rawValue, fixedSize: size)).tracking(size * tracking).foregroundStyle(color)
    }
}

extension View {
    /// As tall as its capitals, so a big figure stands exactly where the drawing puts it.
    func capHigh(_ type: WidgetType, _ size: CGFloat) -> some View {
        fixedSize()
            .padding(.top, -(type.shape.ascent - type.shape.capital) * size)
            .padding(.bottom, -type.shape.descent * size)
    }

    /// The light a day's block throws on what is beside or under it, strongest at the corner where they meet.
    /// With no card there is nothing for it to fall on.
    func lit(_ kind: NextServicePlan.Service.Kind, _ pen: WidgetPen) -> some View {
        background(alignment: .topLeading) {
            if !pen.bare {
                RadialGradient(
                    colors: [pen.paint.glow(kind), pen.paint.glow(kind).opacity(0)], center: .topLeading, startRadius: 0, endRadius: pen.poster(209)
                )
                .frame(width: pen.poster(209), height: pen.poster(209))
                .scaleEffect(x: 1, y: 0.69, anchor: .topLeading)
            }
        }
    }

    /// The day's solid block behind this view.
    func dayBlock(_ kind: NextServicePlan.Service.Kind, _ pen: WidgetPen, from: UnitPoint, to: UnitPoint) -> some View {
        background { Rectangle().fill(pen.paint.block(kind, from: from, to: to)).widgetAccentable() }
    }

    /// The poster's own corners, for when no card gives it its: the block, with its tabs when it has them.
    func posterCorners(_ pen: WidgetPen) -> some View {
        clipShape(RoundedRectangle(cornerRadius: pen.bare ? 16 : 0, style: .continuous))
    }
}

/// A song's key: rose, and never cut. A long one («D/F♯») makes its block wider.
struct WidgetKey: View {
    let key: String
    let pen: WidgetPen
    let width: CGFloat
    let height: CGFloat
    let size: CGFloat

    var body: some View {
        Text(letters)
            .foregroundStyle(pen.paint.onKey)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 3)
            .frame(minWidth: width, minHeight: height, maxHeight: height)
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(pen.paint.keyFill))
    }

    /// «B♭», as the app writes it (Frank, 2026-10-22). The poster's face has neither «♭» nor «♯», and the one the system would
    /// lend is thin and stands apart, so the sign is set here: a little smaller, heavier and close to its letter.
    private var letters: AttributedString {
        key.reduce(into: AttributedString()) { all, letter in
            var piece = AttributedString(String(letter))
            if letter == "♭" || letter == "♯" {
                piece.swiftUI.font = .system(size: size * 0.8, weight: .semibold)
                piece.swiftUI.kern = -size * 0.04
            } else {
                piece.swiftUI.font = .custom(WidgetType.display.rawValue, fixedSize: size)
            }
            all += piece
        }
    }
}

/// No service to draw: that they serve in none, or that the app has to be opened.
struct WidgetNothing: View {
    let closed: Bool
    let wide: Bool

    var body: some View {
        WidgetSheet(drawn: wide ? WidgetDrawn.medium : WidgetDrawn.small) { pen, _ in
            VStack(alignment: .leading, spacing: 6) {
                Text(closed ? WidgetWords.open : NextServicePlan.noServices)
                    .face(.display, pen.words(closed && !wide ? 21 : 24), pen.paint.ink)
                    .minimumScaleFactor(0.7)
                if closed {
                    Text("Abrir").face(.semibold, pen.words(13), pen.paint.action)
                } else if wide {
                    Text("Cuando te toque, aparece aquí.").face(.regular, pen.words(13), pen.paint.dim)
                }
            }
            .padding(pen.poster(closed && !wide ? 14 : 16))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(closed ? WidgetWords.open : NextServicePlan.noServices)
        }
    }
}
