package org.fluidmusic.android.data

import java.text.Normalizer

// How well a search result matches what was typed, from 0 (nothing in
// common) to 1 (the title and artist are exactly the words typed); the same
// rules as the web app's matchScore.ts. Search puts the best match first
// across every source and folds away loose matches: free catalogues hold
// mostly Creative Commons music, so a search for a well-known song often
// returns songs that only share a word with it.

/** Versions that usually aren't what you mean, unless you typed the word. */
private val VARIANTS = setOf("cover", "karaoke", "remix", "instrumental", "nightcore", "slowed", "reverb", "sped", "8d", "tribute", "acapella", "mashup", "parody", "reaction", "tutorial", "lesson")

/** Words that don't decide a match. */
private val FILLER = setOf("the", "a", "an", "and", "by", "feat", "ft", "official", "video", "audio", "lyrics", "lyric", "hd", "hq", "music", "mv", "version", "remastered", "remaster")

/** At or above this, a result is a close match; below, it's folded away. */
const val CLOSE_MATCH = 0.6

/** Lower case, no accents or punctuation. */
fun matchWords(s: String?): List<String> {
    if (s.isNullOrBlank()) return emptyList()
    val plain = Normalizer.normalize(s, Normalizer.Form.NFKD).replace(Regex("\\p{M}+"), "").lowercase().replace("&", " and ")
    return plain.split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
}

fun matchScore(query: String, title: String?, artist: String? = null): Double {
    val q = matchWords(query).filter { it !in FILLER }
    if (q.isEmpty()) return 0.0
    val tw = matchWords(title)
    val have = (tw + matchWords(artist)).toSet()
    val found = q.count { w -> w in have || have.any { h -> h.length > 3 && w.length > 3 && (h.startsWith(w) || w.startsWith(h)) } }
    var score = found.toDouble() / q.size
    // How much of the title is what was typed: "Midnight City" beats "Midnight City Lights Tour Vlog".
    val core = tw.filter { it !in FILLER }
    if (core.isNotEmpty()) {
        val qs = q.toSet()
        score = score * 0.75 + core.count { it in qs }.toDouble() / core.size * 0.25
    }
    // A cover, remix or karaoke version you didn't ask for drops well down.
    if (VARIANTS.any { it in have && it !in q }) score *= 0.6
    return score.coerceIn(0.0, 1.0)
}
