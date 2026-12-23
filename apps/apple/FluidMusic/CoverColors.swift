import SwiftUI
import UIKit

// Colours from a song's cover, for Now playing and its visual (as Spotify
// does). Same as the desktop app's lib/coverColors.ts. Without a cover, or
// when it can't be read, everything keeps the theme's own colours.

/// What the screen uses from a cover, fitted to light or dark mode.
struct CoverLook: Equatable {
    /// Instead of the theme's accent.
    let accent: String
    let accentInk: String
    /// Rich and dark enough for white text on it.
    let card: String
    /// Behind the page: the theme's text reads on it.
    let wash: String
}

/// The main colours of an image (one to four, most striking first), from its
/// RGBA pixels; nil when there are none. Similar pixels are counted together;
/// vivid colours count for more than their size, so a small red title on a
/// grey photo still gives red.
func mainColors(_ px: [UInt8]) -> [String]? {
    var boxes: [Int: (n: Int, r: Int, g: Int, b: Int)] = [:]
    var seen = 0
    for i in stride(from: 0, to: px.count - 3, by: 4) where px[i + 3] >= 128 {
        seen += 1
        let r = Int(px[i]), g = Int(px[i + 1]), b = Int(px[i + 2])
        let key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
        let box = boxes[key] ?? (0, 0, 0, 0)
        boxes[key] = (box.n + 1, box.r + r, box.g + g, box.b + b)
    }
    guard seen > 0 else { return nil }
    struct Found { let hex: String; let chroma: Double; let score: Double; let hsl: (Int, Int, Int) }
    var found: [Found] = []
    for b in boxes.values where Double(b.n) / Double(seen) >= 0.004 {
        let c = [b.r, b.g, b.b].map { Int((Double($0) / Double(b.n)).rounded()) }
        let chroma = Double(c.max()! - c.min()!) / 255
        let hex = hexString((c[0] << 16) | (c[1] << 8) | c[2])
        found.append(Found(hex: hex, chroma: chroma, score: (Double(b.n) / Double(seen)).squareRoot() * (0.04 + chroma), hsl: hexToHsl(hex)))
    }
    found.sort { $0.score == $1.score ? $0.hex < $1.hex : $0.score > $1.score }
    guard let best = found.first else { return nil }
    var picked = [best]
    for c in found.dropFirst() {
        if picked.count == 4 || c.score < best.score * 0.12 { break }
        // Greys and faint tints only come along when the cover has little else.
        if best.chroma > 0.15 && c.chroma < 0.12 { continue }
        let apart = picked.allSatisfy { p in
            let turn = abs(p.hsl.0 - c.hsl.0)
            return min(turn, 360 - turn) >= 24 || abs(p.hsl.2 - c.hsl.2) >= 28
        }
        if apart { picked.append(c) }
    }
    return picked.map(\.hex)
}

func coverLook(_ main: [String], light: Bool, ink: String) -> CoverLook? {
    guard let first = main.first else { return nil }
    func between(_ x: Int, _ lo: Int, _ hi: Int) -> Int { min(hi, max(lo, x)) }
    /// Darker (or lighter) until `on` reads on it.
    func until(_ h: Int, _ s: Int, _ l: Int, _ step: Int, _ on: String, _ ratio: Double) -> String {
        var at = l
        while at > 0 && at < 100 && contrast(hslToHex(h, s, at), on) < ratio { at += step }
        return hslToHex(h, s, at)
    }
    let (h, s, l) = hexToHsl(first)
    // A black and white cover gets light greys, not a made-up colour.
    let grey = s < 12
    let vivid = grey ? s : light ? between(s, 45, 90) : between(s, 50, 95)
    let bright = light ? between(l, 32, 46) : grey ? between(l, 72, 88) : between(l, 58, 72)
    let rich = grey ? s : between(s, 35, 80)
    return CoverLook(
        accent: hslToHex(h, vivid, bright),
        accentInk: hslToHex(h, vivid, between(bright + (light ? -12 : 10), 20, 90)),
        card: until(h, rich, between(l, 26, 46), -1, "#FFFFFF", 4.6),
        wash: light ? until(h, rich, 82, 1, ink, 7) : until(h, rich, between(l, 18, 34), -1, ink, 7)
    )
}

/// Reads covers' colours, each once.
@MainActor
enum CoverColors {
    /// Pixels on each side covers are shrunk to before looking at them.
    private static let side = 48
    private static var known: [URL: [String]] = [:]

    static func of(_ url: URL) async -> [String]? {
        if let c = known[url] { return c }
        guard let (data, _) = try? await URLSession.shared.data(from: url) else { return nil }
        let side = side
        let colors = await Task.detached(priority: .utility) { () -> [String]? in
            guard let image = UIImage(data: data)?.cgImage else { return nil }
            var px = [UInt8](repeating: 0, count: side * side * 4)
            let drawn = px.withUnsafeMutableBytes { buf -> Bool in
                guard let ctx = CGContext(data: buf.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
                ctx.interpolationQuality = .medium
                ctx.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
                return true
            }
            return drawn ? mainColors(px) : nil
        }.value
        if known.count > 100 { known.removeAll() }
        known[url] = colors
        return colors
    }
}
