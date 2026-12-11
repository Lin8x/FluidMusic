package org.fluidmusic.android.data

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

// Themes and colour maths, ported from the approved mockup (and identical to
// apps/desktop/src/lib/theme.ts) so every device looks the same.

data class ThemeDef(val id: String, val name: String, val c: Map<String, String>)

val THEMES = listOf(
    ThemeDef("fluid", "Fluid", mapOf("accent" to "#7A5CFF", "bg" to "#141416", "side" to "#1B1B1F", "card" to "#1F1F23", "bar" to "#1C1C20", "ink" to "#F5F5F7", "muted" to "#98989F")),
    ThemeDef("midnight", "Midnight", mapOf("accent" to "#1F8BFF", "bg" to "#050507", "side" to "#0D0D11", "card" to "#15151B", "bar" to "#0F0F14", "ink" to "#F5F5F7", "muted" to "#9A9AA6")),
    ThemeDef("aurora", "Aurora", mapOf("accent" to "#14C8A2", "bg" to "#0E1715", "side" to "#13201D", "card" to "#182824", "bar" to "#14211E", "ink" to "#F1F7F5", "muted" to "#93A8A2")),
    ThemeDef("ember", "Ember", mapOf("accent" to "#FF5722", "bg" to "#17120F", "side" to "#1F1814", "card" to "#251D18", "bar" to "#1E1713", "ink" to "#F8F3EF", "muted" to "#A89A90")),
    ThemeDef("rose", "Rose", mapOf("accent" to "#FF2D72", "bg" to "#170F13", "side" to "#1F141A", "card" to "#26181F", "bar" to "#1E1419", "ink" to "#F8F1F4", "muted" to "#AB959F")),
    ThemeDef("graphite", "Graphite", mapOf("accent" to "#A3A3B4", "bg" to "#121212", "side" to "#181818", "card" to "#1E1E1E", "bar" to "#191919", "ink" to "#F2F2F2", "muted" to "#A0A0A0")),
)

val THEME_PARTS = listOf(
    "accent" to "Accent", "bg" to "Background", "side" to "Sidebar and menus", "card" to "Cards",
    "bar" to "Player bar", "ink" to "Text", "muted" to "Secondary text",
)

val PROFILE_COLORS = listOf("#5E5CE6", "#C2385A", "#1FA88F", "#E0582B", "#0A84FF", "#BF5AF2", "#D4A62A", "#3A3A44")

fun isHex(s: String) = Regex("^#[0-9a-fA-F]{6}$").matches(s)

fun hexToRgb(hex: String): Int = hex.removePrefix("#").toInt(16)

fun rgbToHex(rgb: Int) = "#" + (rgb and 0xFFFFFF).toString(16).padStart(6, '0').uppercase()

/** Linear mix of two colours; t=0 gives `a`, t=1 gives `b`. */
fun mix(a: String, b: String, t: Double): String {
    val x = hexToRgb(a)
    val y = hexToRgb(b)
    fun ch(s: Int) = (((x shr s) and 255) * (1 - t) + ((y shr s) and 255) * t).roundToInt()
    return rgbToHex((ch(16) shl 16) or (ch(8) shl 8) or ch(0))
}

fun themeColors(themeId: String, custom: Map<String, String>): Map<String, String> {
    val base = (THEMES.firstOrNull { it.id == themeId } ?: THEMES[0]).c
    return base + custom.filter { (k, v) -> k in base && isHex(v) }
}

/** The resolved palette the UI draws with (same names as the CSS variables). */
data class Palette(
    val accent: String, val accentInk: String, val bg: String, val side: String, val panel: String,
    val card: String, val ctl: String, val bar: String, val line: String, val line2: String,
    val ink: String, val ink2: String, val muted: String, val light: Boolean,
)

fun palette(themeId: String, custom: Map<String, String>, light: Boolean): Palette {
    val c = themeColors(themeId, custom)
    if (light) {
        return Palette(
            c["accent"]!!, mix(c["accent"]!!, "#000000", .18), "#F2F2F7", "#FFFFFF", "#F7F7FA", "#FFFFFF",
            "#E8E8ED", "#FFFFFF", "#E3E3E8", "#D1D1D6", "#1C1C1E", "#3A3A3C", "#6E6E73", true,
        )
    }
    return Palette(
        accent = c["accent"]!!, accentInk = mix(c["accent"]!!, "#FFFFFF", .22), bg = c["bg"]!!, side = c["side"]!!,
        panel = mix(c["bg"]!!, c["side"]!!, .5), card = c["card"]!!, ctl = mix(c["card"]!!, "#FFFFFF", .05),
        bar = c["bar"]!!, line = mix(c["card"]!!, "#FFFFFF", .06), line2 = mix(c["card"]!!, "#FFFFFF", .13),
        ink = c["ink"]!!, ink2 = mix(c["ink"]!!, c["muted"]!!, .45), muted = c["muted"]!!, light = false,
    )
}

fun hexToHsl(hex: String): Triple<Int, Int, Int> {
    val n = hexToRgb(hex)
    val r = ((n shr 16) and 255) / 255.0
    val g = ((n shr 8) and 255) / 255.0
    val b = (n and 255) / 255.0
    val mx = max(r, max(g, b))
    val mn = min(r, min(g, b))
    val l = (mx + mn) / 2
    if (mx == mn) return Triple(0, 0, (l * 100).roundToInt())
    val d = mx - mn
    val s = if (l > .5) d / (2 - mx - mn) else d / (mx + mn)
    var h = when (mx) {
        r -> (g - b) / d + (if (g < b) 6 else 0)
        g -> (b - r) / d + 2
        else -> (r - g) / d + 4
    }
    h *= 60
    return Triple(h.roundToInt(), (s * 100).roundToInt(), (l * 100).roundToInt())
}

fun hslToHex(h: Int, s: Int, l: Int): String {
    val sat = s.coerceIn(0, 100) / 100.0
    val lig = l.coerceIn(0, 100) / 100.0
    val hh = ((h % 360) + 360) % 360
    fun k(n: Int) = (n + hh / 30.0) % 12
    val a = sat * min(lig, 1 - lig)
    fun f(n: Int) = lig - a * max(-1.0, min(k(n) - 3, min(9 - k(n), 1.0)))
    fun to(x: Double) = (x * 255).roundToInt().coerceIn(0, 255)
    return rgbToHex((to(f(0)) shl 16) or (to(f(8)) shl 8) or to(f(4)))
}

/** WCAG contrast ratio. */
fun contrast(a: String, b: String): Double {
    fun lum(hex: String): Double {
        val n = hexToRgb(hex)
        val c = listOf(16, 8, 0).map {
            val v = ((n shr it) and 255) / 255.0
            if (v <= 0.03928) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }
    val (x, y) = listOf(lum(a), lum(b)).sortedDescending()
    return (x + 0.05) / (y + 0.05)
}

@Suppress("unused")
private fun near(a: Double, b: Double) = abs(a - b) < 1e-9
