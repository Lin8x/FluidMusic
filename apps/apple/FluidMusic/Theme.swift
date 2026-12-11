import SwiftUI

// Themes and colour maths, ported from the approved mockup (identical to the
// desktop and Android apps).

struct ThemeDef: Identifiable { let id: String; let name: String; let c: [String: String] }

let THEMES: [ThemeDef] = [
    ThemeDef(id: "fluid", name: "Fluid", c: ["accent": "#6A4DFF", "bg": "#141416", "side": "#1B1B1F", "card": "#1F1F23", "bar": "#1C1C20", "ink": "#F5F5F7", "muted": "#98989F"]),
    ThemeDef(id: "midnight", name: "Midnight", c: ["accent": "#1477FF", "bg": "#050507", "side": "#0D0D11", "card": "#15151B", "bar": "#0F0F14", "ink": "#F5F5F7", "muted": "#9A9AA6"]),
    ThemeDef(id: "aurora", name: "Aurora", c: ["accent": "#00A884", "bg": "#0E1715", "side": "#13201D", "card": "#182824", "bar": "#14211E", "ink": "#F1F7F5", "muted": "#93A8A2"]),
    ThemeDef(id: "ember", name: "Ember", c: ["accent": "#FF5418", "bg": "#17120F", "side": "#1F1814", "card": "#251D18", "bar": "#1E1713", "ink": "#F8F3EF", "muted": "#A89A90"]),
    ThemeDef(id: "rose", name: "Rose", c: ["accent": "#F5216A", "bg": "#170F13", "side": "#1F141A", "card": "#26181F", "bar": "#1E1419", "ink": "#F8F1F4", "muted": "#AB959F"]),
    ThemeDef(id: "graphite", name: "Graphite", c: ["accent": "#8A8AA0", "bg": "#121212", "side": "#181818", "card": "#1E1E1E", "bar": "#191919", "ink": "#F2F2F2", "muted": "#A0A0A0"]),
]

let THEME_PARTS: [(String, String)] = [
    ("accent", "Accent"), ("bg", "Background"), ("side", "Sidebar and menus"), ("card", "Cards"),
    ("bar", "Player bar"), ("ink", "Text"), ("muted", "Secondary text"),
]

let PROFILE_COLORS = ["#5E5CE6", "#C2385A", "#1FA88F", "#E0582B", "#0A84FF", "#BF5AF2", "#D4A62A", "#3A3A44"]

func isHex(_ s: String) -> Bool {
    s.count == 7 && s.hasPrefix("#") && s.dropFirst().allSatisfy { $0.isHexDigit }
}

func rgb(_ hex: String) -> Int { Int(hex.dropFirst(), radix: 16) ?? 0 }

func hexString(_ v: Int) -> String { String(format: "#%06X", v & 0xFFFFFF) }

/// Linear mix: t=0 gives `a`, t=1 gives `b`.
func mix(_ a: String, _ b: String, _ t: Double) -> String {
    let x = rgb(a), y = rgb(b)
    func ch(_ s: Int) -> Int { Int((Double((x >> s) & 255) * (1 - t) + Double((y >> s) & 255) * t).rounded()) }
    return hexString((ch(16) << 16) | (ch(8) << 8) | ch(0))
}

func themeColors(_ id: String, _ custom: [String: String]) -> [String: String] {
    var c = (THEMES.first { $0.id == id } ?? THEMES[0]).c
    for (k, v) in custom where c[k] != nil && isHex(v) { c[k] = v }
    return c
}

struct Palette {
    var accent, accentInk, bg, side, panel, card, ctl, bar, line, line2, ink, ink2, muted: String
    var light: Bool
}

func palette(_ id: String, _ custom: [String: String], light: Bool) -> Palette {
    let c = themeColors(id, custom)
    let accent = c["accent"]!
    if light {
        return Palette(accent: accent, accentInk: mix(accent, "#000000", 0.18), bg: "#F2F2F7", side: "#FFFFFF", panel: "#F7F7FA",
                       card: "#FFFFFF", ctl: "#E8E8ED", bar: "#FFFFFF", line: "#E3E3E8", line2: "#D1D1D6", ink: "#1C1C1E",
                       ink2: "#3A3A3C", muted: "#6E6E73", light: true)
    }
    return Palette(accent: accent, accentInk: mix(accent, "#FFFFFF", 0.25), bg: c["bg"]!, side: c["side"]!,
                   panel: mix(c["bg"]!, c["side"]!, 0.5), card: c["card"]!, ctl: mix(c["card"]!, "#FFFFFF", 0.05), bar: c["bar"]!,
                   line: mix(c["card"]!, "#FFFFFF", 0.06), line2: mix(c["card"]!, "#FFFFFF", 0.13), ink: c["ink"]!,
                   ink2: mix(c["ink"]!, c["muted"]!, 0.45), muted: c["muted"]!, light: false)
}

func hexToHsl(_ hex: String) -> (Int, Int, Int) {
    let n = rgb(hex)
    let r = Double((n >> 16) & 255) / 255, g = Double((n >> 8) & 255) / 255, b = Double(n & 255) / 255
    let mx = max(r, g, b), mn = min(r, g, b), l = (mx + mn) / 2
    if mx == mn { return (0, 0, Int((l * 100).rounded())) }
    let d = mx - mn
    let s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
    var h: Double
    if mx == r { h = (g - b) / d + (g < b ? 6 : 0) } else if mx == g { h = (b - r) / d + 2 } else { h = (r - g) / d + 4 }
    h *= 60
    return (Int(h.rounded()), Int((s * 100).rounded()), Int((l * 100).rounded()))
}

func hslToHex(_ h: Int, _ s: Int, _ l: Int) -> String {
    let sat = Double(min(100, max(0, s))) / 100, lig = Double(min(100, max(0, l))) / 100
    let hh = Double(((h % 360) + 360) % 360)
    func k(_ n: Double) -> Double { (n + hh / 30).truncatingRemainder(dividingBy: 12) }
    let a = sat * min(lig, 1 - lig)
    func f(_ n: Double) -> Double { lig - a * max(-1, min(k(n) - 3, min(9 - k(n), 1))) }
    func to(_ x: Double) -> Int { min(255, max(0, Int((x * 255).rounded()))) }
    return hexString((to(f(0)) << 16) | (to(f(8)) << 8) | to(f(4)))
}

func contrast(_ a: String, _ b: String) -> Double {
    func lum(_ hex: String) -> Double {
        let n = rgb(hex)
        let c = [16, 8, 0].map { s -> Double in
            let v = Double((n >> s) & 255) / 255
            return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }
    let x = max(lum(a), lum(b)), y = min(lum(a), lum(b))
    return (x + 0.05) / (y + 0.05)
}

extension Color {
    init(hex: String) {
        let n = rgb(hex)
        self.init(red: Double((n >> 16) & 255) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255)
    }
}
