import SwiftUI
import UIKit

/// The colour a song lends to its page, read from the edge of its cover: a light for the page (deep in dark, pale in
/// light, so the page's ink reads on it) and a fill for its track. A song with no cover has none and keeps the greys.
struct CoverTone: Equatable {
    /// The page's light.
    let glow: Color
    /// Its segments on the track and the tags of its parts.
    let fill: Color
    /// What is written on that fill.
    let onFill: Color

    @MainActor private static var known: [String: CoverTone] = [:]

    /// What this run already worked out, or can from a cover it holds.
    @MainActor static func kept(_ address: String?) -> CoverTone? {
        guard let address else { return nil }
        if let tone = known[address] { return tone }
        guard let url = URL(string: address), let image = ImageStore.shared.cached(url) else { return nil }
        return keep(CoverTone(image), for: address)
    }

    @MainActor static func read(_ address: String?) async -> CoverTone? {
        if let tone = kept(address) { return tone }
        guard let address, let url = URL(string: address), let image = await ImageStore.shared.image(for: url) else { return nil }
        return keep(CoverTone(image), for: address)
    }

    @MainActor private static func keep(_ tone: CoverTone?, for address: String) -> CoverTone? {
        if let tone { known[address] = tone }
        return tone
    }

    private static let night: [Double] = [1, 6, 24], day: [Double] = [255, 255, 255]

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
        let hue = (0..<3).map { channel in edge.map { $0[channel] }.sorted()[edge.count / 2] }
        // The page's own inks (`BS.ink`): the light goes down or up until they read on it.
        let dark = Self.until(Self.warmed(hue), reads: [236, 240, 245], at: 5.6, towards: 0)
        let light = Self.until(hue.map { $0 + (255 - $0) * 0.45 }, reads: [17, 21, 28], at: 11, towards: 255)
        glow = Color(uiColor: UIColor { $0.userInterfaceStyle == .light ? Self.color(light) : Self.color(dark) })
        // A fill as dark as the page would not be seen on it.
        let seen = Self.until(Self.fuller(hue), reads: [20, 24, 31], at: 3.4, towards: 255)
        let onNight = Self.contrast(seen, Self.night) >= Self.contrast(seen, Self.day)
        let filled = Self.until(seen, reads: onNight ? Self.night : Self.day, at: 5, towards: onNight ? 255 : 0)
        fill = Color(uiColor: Self.color(filled))
        onFill = Color(uiColor: Self.color(onNight ? Self.night : Self.day))
    }

    /// A greyish cover still lends a colour that can be told from grey.
    private static func fuller(_ c: [Double]) -> [Double] {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color(c).getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        guard s > 0.2, s < 0.6 else { return c }
        var r: CGFloat = 0, g: CGFloat = 0, bl: CGFloat = 0
        UIColor(hue: h, saturation: min(1, s * 1.35), brightness: min(1, b * 1.25), alpha: 1).getRed(&r, green: &g, blue: &bl, alpha: &a)
        return [Double(r) * 255, Double(g) * 255, Double(bl) * 255]
    }

    /// A yellow taken down turns olive: it goes towards amber first, and fuller, as a light that is lowered does.
    private static func warmed(_ c: [Double]) -> [Double] {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color(c).getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        guard s > 0.2 else { return c }
        if h > 0.07, h < 0.19 { h = 0.07 + (h - 0.07) * 0.35 }
        let out = UIColor(hue: h, saturation: min(1, s * 1.2), brightness: b, alpha: 1)
        var r: CGFloat = 0, g: CGFloat = 0, bl: CGFloat = 0
        out.getRed(&r, green: &g, blue: &bl, alpha: &a)
        return [Double(r) * 255, Double(g) * 255, Double(bl) * 255]
    }

    private static func color(_ c: [Double]) -> UIColor { UIColor(red: c[0] / 255, green: c[1] / 255, blue: c[2] / 255, alpha: 1) }

    /// Steps towards black or white until `ink` has that contrast on it.
    private static func until(_ colour: [Double], reads ink: [Double], at least: Double, towards end: Double) -> [Double] {
        var out = colour
        var steps = 0
        while contrast(out, ink) < least, steps < 40 {
            out = out.map { $0 + (end - $0) * 0.07 }
            steps += 1
        }
        return out
    }

    private static func contrast(_ a: [Double], _ b: [Double]) -> Double {
        let x = luminance(a), y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    private static func luminance(_ c: [Double]) -> Double {
        let l = c.map { v -> Double in
            let s = v / 255
            return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
    }
}

extension EnvironmentValues {
    /// The song's own colour, for the tags of its parts; nil in Atril and the editor, which draw them plain.
    @Entry var songTone: CoverTone? = nil
    /// How much bigger the words stand on a song's page than in Atril's own steps and the editor: read at arm's length.
    @Entry var wordsLift: CGFloat = 0
}
