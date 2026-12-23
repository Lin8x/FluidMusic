package org.fluidmusic.android.data

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

// Colours from a song's cover, for Now playing and its visuals (as Spotify
// does). Same as the desktop app's lib/coverColors.ts. Without a cover, or
// when it can't be read, everything keeps the theme's own colours.

/** What the screen uses from a cover, fitted to light or dark mode. */
data class CoverLook(
    /** Instead of the theme's accent. */
    val accent: String,
    val accentInk: String,
    /** Rich and dark enough for white text on it. */
    val card: String,
    /** Behind the page: the theme's text reads on it. */
    val wash: String,
    /** For the visuals, bright (or deep, in light mode) enough to see. Always four. */
    val vis: List<String>,
)

private class CoverColor(val hex: String, val chroma: Double, val score: Double) {
    val hsl = hexToHsl(hex)
}

/**
 * The main colours of an image (one to four, most striking first), from its
 * ARGB pixels; null when there are none. Similar pixels are counted together;
 * vivid colours count for more than their size, so a small red title on a grey
 * photo still gives red.
 */
fun mainColors(px: IntArray): List<String>? {
    val boxes = LinkedHashMap<Int, IntArray>()
    var seen = 0
    for (p in px) {
        if (p ushr 24 < 128) continue
        seen++
        val r = (p shr 16) and 255
        val g = (p shr 8) and 255
        val b = p and 255
        val box = boxes.getOrPut(((r shr 5) shl 6) or ((g shr 5) shl 3) or (b shr 5)) { IntArray(4) }
        box[0]++
        box[1] += r
        box[2] += g
        box[3] += b
    }
    if (seen == 0) return null
    val found = boxes.values.filter { it[0].toDouble() / seen >= .004 }.map { b ->
        val rgb = (1..3).map { (b[it].toDouble() / b[0]).roundToInt() }
        val chroma = (rgb.max() - rgb.min()) / 255.0
        CoverColor(rgbToHex((rgb[0] shl 16) or (rgb[1] shl 8) or rgb[2]), chroma, sqrt(b[0].toDouble() / seen) * (.04 + chroma))
    }.sortedByDescending { it.score }
    val best = found.firstOrNull() ?: return null
    val picked = arrayListOf(best)
    for (c in found.drop(1)) {
        if (picked.size == 4 || c.score < best.score * .12) break
        // Greys and faint tints only come along when the cover has little else.
        if (best.chroma > .15 && c.chroma < .12) continue
        val apart = picked.all { p ->
            val turn = abs(p.hsl.first - c.hsl.first)
            min(turn, 360 - turn) >= 24 || abs(p.hsl.third - c.hsl.third) >= 28
        }
        if (apart) picked += c
    }
    return picked.map { it.hex }
}

/** [h], [s], [l] made darker (or lighter) until [ink] reads on it. */
private fun until(h: Int, s: Int, l: Int, step: Int, ink: String, ratio: Double): String {
    var at = l
    while (at in 1..99 && contrast(hslToHex(h, s, at), ink) < ratio) at += step
    return hslToHex(h, s, at)
}

fun coverLook(main: List<String>, light: Boolean, ink: String): CoverLook {
    // A black and white cover gets light greys, not a made-up colour.
    val shown = main.map(::hexToHsl).map { (h, s, l) ->
        val grey = s < 12
        if (light) Triple(h, if (grey) s else s.coerceIn(45, 90), l.coerceIn(32, 46))
        else Triple(h, if (grey) s else s.coerceIn(50, 95), if (grey) l.coerceIn(72, 88) else l.coerceIn(58, 72))
    }
    val vis = shown.map { (h, s, l) -> hslToHex(h, s, l) }.toMutableList()
    // Covers with one or two colours: shades of them make up the rest.
    var i = 0
    while (vis.size < 4) {
        val (h, s, l) = shown[i % shown.size]
        val sign = if (i % 2 == 1) -1 else 1
        vis += hslToHex((h + (if (s < 12) 0 else 22 * sign) + 360) % 360, s, (l + (if (light) -8 else 12) * sign).coerceIn(25, 88))
        i++
    }
    val (h, s, l) = hexToHsl(main.first())
    val rich = if (s < 12) s else s.coerceIn(35, 80)
    val (ah, sat, al) = shown.first()
    return CoverLook(
        accent = vis[0],
        accentInk = hslToHex(ah, sat, (al + if (light) -12 else 10).coerceIn(20, 90)),
        card = until(h, rich, l.coerceIn(26, 46), -1, "#FFFFFF", 4.6),
        wash = if (light) until(h, rich, 82, 1, ink, 7.0) else until(h, rich, l.coerceIn(18, 34), -1, ink, 7.0),
        vis = vis,
    )
}

/** The theme's palette in a cover's colours, for a page washed in them. */
fun Palette.inCover(c: CoverLook) = copy(
    accent = c.accent, accentInk = c.accentInk,
    // The theme's greys are made for its own background; on the cover's colour they're mixed from it instead.
    ink2 = mix(ink, c.wash, .14), muted = mix(ink, c.wash, .26),
    ctl = mix(c.wash, ink, .14), line = mix(c.wash, ink, .12), line2 = mix(c.wash, ink, .24),
)
