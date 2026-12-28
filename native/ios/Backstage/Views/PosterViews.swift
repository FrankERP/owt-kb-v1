import SwiftUI
import UIKit

// «Cartelera» on the iPhone. A page that is about ONE thing opens with a poster: flat paint from edge to edge, up under the
// clock and the island, with the system's own bar floating on it. A service's is its day's colour; a song's, its cover's.
// The paint is content: it scrolls away with the words, and the bar goes back to the page's own colour once it is gone.

// MARK: What is written on paint

/// The ink of whatever stands on a poster, for the small pieces that are drawn on a card too.
struct PaintInk: Equatable {
    /// The words, all of them: on paint nothing is grey.
    var words: Color = BS.onPaint
    /// «Tú · EG» is a chip of that same ink; its words.
    var mine: Color = PaintInk.nightGreen

    /// On the bone chip of a black poster (Jóvenes by day).
    static let dayGreen = Color(red: 10 / 255, green: 100 / 255, blue: 48 / 255)
    static let nightGreen = Color(red: 55 / 255, green: 245 / 255, blue: 138 / 255)
}

extension EnvironmentValues {
    /// Set on a poster; nil on the page and on a card, whose pieces keep the page's inks.
    @Entry var paintInk: PaintInk? = nil
    /// Where a poster tells its page what the bar over it has to read on; nil where no bar floats over one.
    @Entry var posterScheme: Binding<ColorScheme?>? = nil
}

// MARK: The bar over a poster

extension View {
    /// On a page that may open with a poster: the clock, the bar's words and its glass take the ink that reads on the
    /// paint while it is under them, and the page's own once it has scrolled away.
    func posterBar() -> some View { modifier(PosterBar()) }

    /// Flat paint behind this, from side to side of the page and up past its top: a pull down shows more paint, never the
    /// page behind it. Under an iPad's tabs, whose white words would be lost on it, it is a sheet of `width` below them.
    func poster<Paint: View>(
        scheme: ColorScheme = .light, width: CGFloat = AdaptiveLayout.column, @ViewBuilder paint: () -> Paint
    ) -> some View {
        modifier(PosterPaint(scheme: scheme, width: width, paint: paint()))
    }
}

private struct PosterBar: ViewModifier {
    @Environment(\.colorScheme) private var own
    @State private var scheme: ColorScheme?

    func body(content: Content) -> some View {
        content
            // Always said, never nil: a bar that is told nothing keeps the last ink it was given.
            .toolbarColorScheme(scheme ?? own, for: .navigationBar)
            .softTopEdge()
            .environment(\.posterScheme, $scheme)
    }
}

extension View {
    /// What passes under the floating bar fades into it, with no line where the bar would end.
    @ViewBuilder
    fileprivate func softTopEdge() -> some View {
        if #available(iOS 26.0, *) {
            scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            self
        }
    }
}

private struct PosterPaint<Paint: View>: ViewModifier {
    @Environment(\.posterScheme) private var bar
    @Environment(\.pageTools) private var tabsOnTop
    /// The song chosen in the Biblioteca on an iPad: its side has a bar of its own, below the tabs.
    @Environment(\.closePage) private var closePage
    let scheme: ColorScheme
    let width: CGFloat
    let paint: Paint
    @State private var underBar = true

    @ViewBuilder
    func body(content: Content) -> some View {
        if tabsOnTop != nil, closePage == nil {
            content
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 14)
                .background(paint)
                .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .pageWide(width)
        } else {
            bleeding(content)
        }
    }

    private func bleeding(_ content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .bottom) { paint.padding(.top, -1_400) }
            // The bar is about a hundred points tall, the clock included.
            .onGeometryChange(for: Bool.self) { $0.frame(in: .global).maxY > 84 } action: { now in
                underBar = now
                tell(now ? scheme : nil)
            }
            .onChange(of: scheme) { _, now in tell(underBar ? now : nil) }
            .onAppear { tell(underBar ? scheme : nil) }
    }

    private func tell(_ scheme: ColorScheme?) {
        guard let bar, bar.wrappedValue != scheme else { return }
        bar.wrappedValue = scheme
    }
}

extension View {
    /// The display face stands its lines far apart, for labels of one: a title of two or three reads as one thing closer.
    @ViewBuilder
    func tightLines() -> some View {
        if #available(iOS 26.0, *) {
            // What it takes from between the lines it takes from under the last one too: given back.
            lineHeight(.multiple(factor: 0.95)).padding(.bottom, 9)
        } else {
            self
        }
    }
}

// MARK: The poster's layout

/// The words on the left and the day's number, huge, on the right; one under another at the accessibility sizes. The
/// number is a drawing: it never grows with the text, because the words beside it say the date too.
struct PosterLayout<Words: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let number: String
    let size: CGFloat
    @ViewBuilder let words: Words

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 14) {
                PosterNumber(text: number, size: min(size, 120))
                words
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(alignment: .center, spacing: 12) {
                words.frame(maxWidth: .infinity, alignment: .leading).layoutPriority(1)
                PosterNumber(text: number, size: size)
            }
        }
    }
}

struct PosterNumber: View {
    let text: String
    let size: CGFloat

    var body: some View {
        Text(text)
            .font(.custom("AdventPro-SemiBold", fixedSize: size))
            .monospacedDigit()
            .kerning(-size * 0.03)
            .lineLimit(1)
            .fixedSize()
            // The line is a third taller than its figures: only the figures take room.
            .frame(height: size * 0.72)
            .accessibilityHidden(true)
    }
}

// MARK: A service's poster

/// A service as its poster: the day's name, when it is, whether it is yours, and the number.
struct ServicePoster: View {
    enum Size {
        /// The top of the service's own page.
        case page
        /// The head of its card.
        case card
    }

    let service: AppService
    let today: String
    var size: Size = .page

    var body: some View {
        PosterLayout(number: ServiceDay.leaf(service.date).day, size: size == .page ? 168 : 128) {
            VStack(alignment: .leading, spacing: 6) {
                Text(service.title)
                    .font(.bsDisplay(size == .page ? 50 : 38, relativeTo: .largeTitle))
                    .tightLines()
                    .lineLimit(3)
                    .minimumScaleFactor(0.6)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                CountdownReader(
                    today: today, date: service.date, time: service.time,
                    other: ServiceDay.countdown(from: today, to: service.date)
                ) { words, look in
                    VStack(alignment: .leading, spacing: 10) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text([ServiceDay.monthName(service.date), service.time].compactMap { $0 }.joined(separator: " · "))
                                .font(.bsBody(17, .semibold))
                                .monospacedDigit()
                            if let words {
                                Text(words).font(.bsBody(17, look == .quiet ? .regular : .extrabold))
                            }
                            if service.worshipNight, !service.titleSaysWorshipNight {
                                Text("Noche de alabanza").font(.bsBody(17))
                            }
                        }
                        if service.isMine { MineChip(seats: service.mySeats) }
                    }
                }
            }
        }
        .foregroundStyle(BS.onPaint)
        .environment(\.paintInk, PaintInk())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(spoken)
    }

    private var spoken: String {
        var parts = [ServiceDay.longLabel(service.date), service.title]
        if let time = service.time { parts.append(time) }
        if let countdown = ServiceDay.countdown(from: today, to: service.date) { parts.append(countdown) }
        if service.worshipNight, !service.titleSaysWorshipNight { parts.append("Noche de alabanza") }
        if service.isMine { parts.append(service.mySeats.isEmpty ? "Te toca" : "Tú · \(service.mySeats.joined(separator: ", "))") }
        return parts.joined(separator: ", ")
    }
}

extension AppService {
    /// Said twice («Noche de alabanza» under «Noche de alabanza») it reads as a stutter.
    var titleSaysWorshipNight: Bool {
        title.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) == "noche de alabanza"
    }
}

extension ServiceDay {
    /// «enero», from the date's own long label («sábado 2 de enero»).
    static func monthName(_ date: String) -> String {
        longLabel(date).components(separatedBy: " de ").last ?? ""
    }
}

// MARK: The date of a card

/// A card's date: a block of its day's paint down the whole leading side. It is what the eye goes down a list by.
struct DateSide: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let date: String
    let paint: Color
    var ink: Color = BS.onPaint
    /// The groups it is for, drawn as a stripe.
    var stripe: [Color] = []
    var month = true
    var width: CGFloat = 72

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        // At the accessibility sizes it lies along the top of its card instead, with room for its words.
        let lying = typeSize.isAccessibilitySize
        let layout = lying ? AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10)) : AnyLayout(VStackLayout(spacing: 0))
        layout {
            Text(leaf.weekday.uppercased())
                .font(.bsLabel(12))
                .tracking(1)
            Text(leaf.day)
                .font(.bsDisplay(40, relativeTo: .title))
                .monospacedDigit()
                .padding(.vertical, lying ? 0 : -2)
            if month {
                Text(leaf.month.uppercased())
                    .font(.bsLabel(12))
                    .tracking(1)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .foregroundStyle(ink)
        .padding(.top, lying ? 10 : 15)
        .padding(.bottom, 10)
        .padding(.horizontal, lying ? 18 : 6)
        .frame(width: lying ? nil : width)
        .frame(maxWidth: lying ? .infinity : nil, maxHeight: lying ? nil : .infinity, alignment: lying ? .leading : .top)
        .background(paint)
        // Along the inner edge, where the card's round corners do not eat a group.
        .overlay(alignment: lying ? .bottom : .trailing) {
            if !stripe.isEmpty {
                GroupStripe(colors: stripe, down: !lying).frame(width: lying ? nil : 7, height: lying ? 7 : nil)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ServiceDay.longLabel(date))
    }
}

/// A card with its date down one side; over the top at the accessibility sizes.
struct DatedCard<Side: View, Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder let side: Side
    @ViewBuilder let content: Content

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .top, spacing: 0))
        layout {
            side
            content
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
        .cardSurface()
        .contentShape(Rectangle())
    }
}

/// The groups a meeting is for, side by side, in the order they always have.
struct GroupStripe: View {
    let colors: [Color]
    var down = false

    var body: some View {
        let layout = down ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
            ForEach(Array(colors.enumerated()), id: \.offset) { _, color in Rectangle().fill(color) }
        }
        .accessibilityHidden(true)
    }
}

// MARK: A song's paint

/// The colour a song's page opens in, read from its cover: the colour along the cover's own edge, so a flat cover melts
/// into the page and a photograph keeps its light. Its words are whichever of the two inks reads better on it.
struct CoverPaint: Equatable {
    let color: Color
    /// The words over it are the dark ink.
    let light: Bool
    /// The cover is one colour all along its edge: on this paint its square cannot be seen.
    let flat: Bool

    var ink: Color { light ? BS.onPaint : Color(red: 246 / 255, green: 243 / 255, blue: 236 / 255) }
    /// What the bar over it is drawn for.
    var scheme: ColorScheme { light ? .light : .dark }

    @MainActor private static var known: [String: CoverPaint] = [:]

    /// What this run already worked out, or can from a cover it holds.
    @MainActor static func kept(_ address: String?) -> CoverPaint? {
        guard let address else { return nil }
        if let known = known[address] { return known }
        guard let url = URL(string: address), let image = ImageStore.shared.cached(url) else { return nil }
        return keep(CoverPaint(image), for: address)
    }

    @MainActor static func read(_ address: String?) async -> CoverPaint? {
        if let kept = kept(address) { return kept }
        guard let address, let url = URL(string: address), let image = await ImageStore.shared.image(for: url) else { return nil }
        return keep(CoverPaint(image), for: address)
    }

    @MainActor private static func keep(_ paint: CoverPaint?, for address: String) -> CoverPaint? {
        if let paint { known[address] = paint }
        return paint
    }

    init?(_ image: UIImage) {
        let side = 12
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        guard let cover = image.cgImage, let context = CGContext(
            data: &pixels, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        context.interpolationQuality = .medium
        context.draw(cover, in: CGRect(x: 0, y: 0, width: side, height: side))
        var edge: [[Double]] = []
        for y in 0..<side {
            for x in 0..<side where x == 0 || y == 0 || x == side - 1 || y == side - 1 {
                let at = (y * side + x) * 4
                edge.append([Double(pixels[at]), Double(pixels[at + 1]), Double(pixels[at + 2])])
            }
        }
        // The middle value of each channel: a corner of another colour does not muddy the rest.
        var mixed = (0..<3).map { channel in edge.map { $0[channel] }.sorted()[edge.count / 2] }
        let spread = (0..<3).map { channel in edge.map { abs($0[channel] - mixed[channel]) }.max() ?? 255 }.max() ?? 255
        flat = spread < 14
        // Neither ink reads on a middle grey: it goes a step towards whichever side it is already on.
        let dark = [20.0, 18, 14], bone = [246.0, 243, 236]
        let light = Self.contrast(mixed, dark) >= Self.contrast(mixed, bone)
        var steps = 0
        while Self.contrast(mixed, light ? dark : bone) < 5.5, steps < 20 {
            mixed = mixed.map { light ? $0 + (255 - $0) * 0.08 : $0 * 0.92 }
            steps += 1
        }
        color = Color(red: mixed[0] / 255, green: mixed[1] / 255, blue: mixed[2] / 255)
        self.light = light
    }

    private static func contrast(_ a: [Double], _ b: [Double]) -> Double {
        func luminance(_ c: [Double]) -> Double {
            let l = c.map { v -> Double in
                let s = v / 255
                return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
        }
        let x = luminance(a), y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }
}
