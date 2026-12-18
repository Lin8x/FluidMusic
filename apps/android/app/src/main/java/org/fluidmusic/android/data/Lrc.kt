package org.fluidmusic.android.data

// LRC lyrics: "[mm:ss.xx]line". Same rules as apps/desktop/src/lib/lrc.ts.

data class LrcLine(
    /** Seconds from the start of the song. */
    val t: Double,
    val text: String,
)

private val OFFSET = Regex("""^\[offset:\s*([+-]?\d+)\s*]$""", RegexOption.IGNORE_CASE)
private val TIME = Regex("""^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?]""")
private val WORD_TIME = Regex("""<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>""")
private val SPACES = Regex("""\s+""")

/**
 * Parses LRC text into lines sorted by time. A line can carry several times
 * ("[00:12.00][01:30.00]chorus"). Tags like [ar:...] are skipped, word
 * timings (<00:12.34>) are dropped, and [offset:+250] (milliseconds, positive
 * means earlier) is applied.
 */
fun parseLrc(text: String): List<LrcLine> {
    val out = mutableListOf<LrcLine>()
    var offset = 0.0
    for (raw in text.split(Regex("\r?\n"))) {
        val line = raw.trim()
        OFFSET.find(line)?.let {
            offset = it.groupValues[1].toDouble() / 1000
            continue
        }
        val times = mutableListOf<Double>()
        var rest = line
        while (true) {
            val m = TIME.find(rest) ?: break
            val f = m.groupValues[3]
            val frac = if (f.isNotEmpty()) f.toDouble() / Math.pow(10.0, f.length.toDouble()) else 0.0
            times += m.groupValues[1].toDouble() * 60 + m.groupValues[2].toDouble() + frac
            rest = rest.substring(m.value.length)
        }
        if (times.isEmpty()) continue
        val words = rest.replace(WORD_TIME, "").replace(SPACES, " ").trim()
        for (t in times) out += LrcLine(t, words)
    }
    // sortedBy is stable: lines with the same time keep file order.
    return out.sortedBy { it.t }.map { LrcLine(maxOf(0.0, it.t - offset), it.text) }
}

/** Index of the line being sung at `pos` seconds, or -1 before the first one. Lines light up 50 ms early. */
fun activeLine(lines: List<LrcLine>, pos: Double): Int {
    var lo = 0
    var hi = lines.size - 1
    var found = -1
    while (lo <= hi) {
        val mid = (lo + hi) ushr 1
        if (lines[mid].t <= pos + 0.05) {
            found = mid
            lo = mid + 1
        } else hi = mid - 1
    }
    return found
}

/** Plain lyrics as lines (blank lines kept as stanza breaks). */
fun plainLines(text: String): List<String> = text.replace("\r", "").split("\n").map { it.trim() }

/** A line in the lyrics editor: its time in seconds, or null before it's timed. */
data class EditLine(val t: Double?, val text: String)

private val TAG = Regex("""^\[[a-zA-Z#]+:.*]$""")

/**
 * Lyrics text (plain or LRC) as editor lines: one per line of words, with its
 * first time if it has one. Blank lines and tags like [ar:...] are left out;
 * a timed line with no words (a break) is kept as "". Same as toEditLines in
 * apps/desktop/src/lib/lrc.ts.
 */
fun toEditLines(text: String): List<EditLine> {
    val out = mutableListOf<EditLine>()
    for (raw in text.split(Regex("\r?\n"))) {
        var line = raw.trim()
        if (line.isEmpty() || TAG.matches(line)) continue
        var t: Double? = null
        while (true) {
            val m = TIME.find(line) ?: break
            val f = m.groupValues[3]
            val frac = if (f.isNotEmpty()) f.toDouble() / Math.pow(10.0, f.length.toDouble()) else 0.0
            if (t == null) t = m.groupValues[1].toDouble() * 60 + m.groupValues[2].toDouble() + frac
            line = line.substring(m.value.length)
        }
        val words = line.replace(WORD_TIME, "").replace(SPACES, " ").trim()
        if (words.isEmpty() && t == null) continue
        out += EditLine(t, words)
    }
    return out
}

/** Seconds as an LRC time: "[01:02.35]". */
fun lrcTime(sec: Double): String {
    val cs = maxOf(0L, Math.round(sec * 100))
    return String.format(java.util.Locale.ROOT, "[%02d:%02d.%02d]", cs / 6000, (cs / 100) % 60, cs % 100)
}

/** Editor lines back to text: LRC when any line is timed, plain otherwise. */
fun fromEditLines(lines: List<EditLine>): String {
    val timed = lines.any { it.t != null }
    return lines.filter { it.text.isNotEmpty() || it.t != null }
        .joinToString("\n") { if (timed && it.t != null) lrcTime(it.t) + it.text else it.text }
}
