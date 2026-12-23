package org.fluidmusic.android.data

import java.text.Normalizer
import kotlin.math.abs

// How well a search result matches what was typed, from 0 (nothing in
// common) to 1 (the title and artist are exactly the words typed); the same
// rules as the web app's matchScore.ts. Search puts the best match first
// across every source and folds away loose matches: free catalogues hold
// mostly Creative Commons music, so a search for a well-known song often
// returns songs that only share a word with it. Half-typed words, typos and
// words run together still match, as in the server's core/src/matching.rs.

/** Versions that usually aren't what you mean, unless you typed the word. */
private val VARIANTS = setOf("cover", "karaoke", "remix", "instrumental", "nightcore", "slowed", "reverb", "sped", "8d", "tribute", "acapella", "mashup", "parody", "reaction", "tutorial", "lesson")

/** Words that don't decide a match. */
private val FILLER = setOf("the", "a", "an", "and", "by", "feat", "ft", "official", "video", "audio", "lyrics", "lyric", "hd", "hq", "music", "mv", "version", "remastered", "remaster")

/** At or above this, a result is a close match; below, it's folded away. */
const val CLOSE_MATCH = 0.6

private val MARKS = Regex("[\\p{M}'’‘`ʼ]+")
private val SEPARATORS = Regex("[^\\p{L}\\p{N}]+")

/** Lower case, no accents, apostrophes or punctuation. */
fun matchWords(s: String?): List<String> {
    if (s.isNullOrBlank()) return emptyList()
    val plain = Normalizer.normalize(s, Normalizer.Form.NFKD).replace(MARKS, "").lowercase()
        .replace("ø", "o").replace("ł", "l").replace("đ", "d").replace("æ", "ae").replace("œ", "oe").replace("ß", "ss")
        .replace("&", " and ")
    return plain.split(SEPARATORS).filter { it.isNotEmpty() }
}

private fun typedWords(q: String) = matchWords(q).filter { it !in FILLER }

/** How many letters are wrong, missing, extra or swapped with their neighbour, or null when it's more than [max]. */
private fun typos(a: String, b: String, max: Int): Int? {
    if (abs(a.length - b.length) > max) return null
    var before = IntArray(0)
    var above = IntArray(b.length + 1) { it }
    for (i in 1..a.length) {
        val row = IntArray(b.length + 1)
        row[0] = i
        for (j in 1..b.length) {
            row[j] = minOf(above[j] + 1, row[j - 1] + 1, above[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) row[j] = minOf(row[j], before[j - 2] + 1)
        }
        if (row.min() > max) return null
        before = above
        above = row
    }
    return above[b.length].takeIf { it <= max }
}

/** How sure it is that the typed word [w] means [h], from 0 to 1. [last] is the word still being typed, so its beginning is enough. */
private fun near(w: String, h: String, last: Boolean): Double {
    if (w == h) return 1.0
    if (h.startsWith(w) && (last || w.length >= 4)) return if (w.length >= 2) 0.9 else 0.8
    if (h.length >= 4 && w.startsWith(h)) return 0.85
    // A different number is a different song: "1999" isn't a slip for "1989".
    if (w.length < 4 || h.length < 3 || w.any { it in '0'..'9' }) return 0.0
    val n = typos(w, h, if (w.length >= 8) 2 else 1)
    if (n == 1 && w.length > 4) return 0.85
    if (n != null) return 0.75
    if (last && w.length >= 5 && h.length > w.length && typos(w, h.take(w.length), 1) != null) return 0.75
    return 0.0
}

/** Words run together or split up: "daftpunk", "mid night". */
private fun nearJoined(w: String, h: String, last: Boolean): Double = when {
    w.length < 4 || h.length < 4 -> 0.0
    w == h -> 0.95
    w.length < 6 -> 0.0
    (last && h.startsWith(w)) || typos(w, h, 1) != null -> 0.8
    else -> 0.0
}

/** How well each typed word is found in [have], and each of [have] in what was typed. */
private fun coverage(q: List<String>, have: List<String>): Pair<DoubleArray, DoubleArray> {
    val found = DoubleArray(q.size)
    val covered = DoubleArray(have.size)
    q.forEachIndexed { i, w ->
        val last = i == q.lastIndex
        // One letter on its own says too little to be the start of a word.
        val open = last && (w.length > 1 || q.size > 1)
        have.forEachIndexed { j, h ->
            val s = near(w, h, open)
            found[i] = maxOf(found[i], s)
            covered[j] = maxOf(covered[j], s)
            if (j < have.lastIndex) {
                val two = nearJoined(w, h + have[j + 1], last)
                found[i] = maxOf(found[i], two)
                covered[j] = maxOf(covered[j], two)
                covered[j + 1] = maxOf(covered[j + 1], two)
            }
            if (!last) {
                val split = nearJoined(w + q[i + 1], h, i + 1 == q.lastIndex)
                found[i] = maxOf(found[i], split)
                found[i + 1] = maxOf(found[i + 1], split)
                covered[j] = maxOf(covered[j], split)
            }
        }
    }
    return found to covered
}

private fun List<Double>.mean(): Double? = if (isEmpty()) null else average()

fun matchScore(query: String, title: String?, artist: String? = null): Double {
    val q = typedWords(query)
    if (q.isEmpty()) return 0.0
    val tw = matchWords(title)
    val aw = matchWords(artist)
    val (inTitle, titleCovered) = coverage(q, tw)
    val (inArtist, artistCovered) = coverage(q, aw)
    // How much of what was typed is in the result.
    var score = q.indices.map { maxOf(inTitle[it], inArtist[it]) }.average()
    // How much of the title is what was typed: "Midnight City" beats "Midnight
    // City Lights Tour Vlog". The artist's name in the title ("Mira Vale -
    // Harbor Lights") doesn't count against it.
    fun core(skipArtist: Boolean) = titleCovered.filterIndexed { i, _ -> tw[i] !in FILLER && !(skipArtist && tw[i] in aw) }.mean()
    (core(true) ?: core(false))?.let { score = score * 0.75 + it * 0.25 }
    // Only an artist was typed: every song by them is what you mean.
    if (inArtist.all { it > 0 }) {
        val whole = artistCovered.filterIndexed { i, _ -> aw[i] !in FILLER }.mean() ?: 0.0
        score = maxOf(score, inArtist.average() * (0.6 + 0.3 * whole))
    }
    // A cover, remix or karaoke version you didn't ask for drops well down.
    if (VARIANTS.any { (it in tw || it in aw) && it !in q }) score *= 0.6
    return score.coerceIn(0.0, 1.0)
}

/** Whether what was typed is this whole name, give or take a typo ("mira vael" is Mira Vale, "mira" isn't). */
fun isName(query: String, name: String?): Boolean {
    val q = typedWords(query)
    val n = matchWords(name).filter { it !in FILLER }
    if (q.isEmpty() || n.isEmpty()) return false
    val (found, covered) = coverage(q, n)
    return found.all { it > 0 } && covered.all { it > 0 }
}

/** Whether every typed word is somewhere in [text], give or take a typo. */
fun hasWords(query: String, text: String?): Boolean {
    val q = typedWords(query)
    return q.isNotEmpty() && coverage(q, matchWords(text)).first.all { it > 0 }
}
