package org.fluidmusic.android.data

// One search across your library, radio and free music, with filters for every
// factor the results have. Filters only offer values in the results (with
// counts), so the panel stays short however many sources there are. The same
// rules as the desktop app's lib/searchFilters.ts.

enum class Kind(val plural: String) { Song("Songs"), Album("Albums"), Artist("Artists"), Station("Stations") }

enum class Facet(val title: String, val order: List<String> = emptyList()) {
    Src("Where it comes from", listOf("Your library", "Radio")),
    Keep("Can I keep it", listOf("In your library", "Free download", "Stream only")),
    Quality("Quality", listOf("Lossless", "High", "Standard")),
    Decade("Year"),
    Genre("Genre"),
    License("License"),
}

val LENGTHS = listOf("Any length", "Under 3 min", "3 to 6 min", "Over 6 min")

data class Hit<T>(
    val ref: T,
    val kind: Kind,
    val src: String,
    val keep: String? = null,
    val quality: String? = null,
    val dur: Long? = null,
    val year: Int? = null,
    val genre: String? = null,
    val license: String? = null,
)

data class Filters(val kind: Kind? = null, val pick: Map<Facet, Set<String>> = emptyMap(), val length: String = LENGTHS[0])

fun decadeOf(y: Int?) = y?.takeIf { it > 0 }?.let { "${it / 10 * 10}s" }

private fun Hit<*>.value(f: Facet): String? = when (f) {
    Facet.Src -> src
    Facet.Keep -> keep
    Facet.Quality -> quality
    Facet.Decade -> decadeOf(year)
    Facet.Genre -> genre
    Facet.License -> license
}

private fun fitsLength(d: Long?, l: String): Boolean = when (l) {
    "Under 3 min" -> d != null && d in 1 until 180
    "3 to 6 min" -> d != null && d in 180..360
    "Over 6 min" -> d != null && d > 360
    else -> true
}

/** Whether a result passes, optionally ignoring one filter ("kind", "length" or a facet) to count that filter's options. */
fun Hit<*>.passes(f: Filters, skip: Any? = null): Boolean {
    for (k in Facet.entries) {
        if (k == skip) continue
        val sel = f.pick[k].orEmpty()
        if (sel.isNotEmpty() && value(k) !in sel) return false
    }
    if (skip != "length" && !fitsLength(dur, f.length)) return false
    if (skip != "kind" && f.kind != null && kind != f.kind) return false
    return true
}

fun <T> List<Hit<T>>.filtered(f: Filters) = filter { it.passes(f) }

fun List<Hit<*>>.kindCounts(f: Filters): List<Pair<Kind, Int>> {
    val base = filter { it.passes(f, "kind") }
    return Kind.entries.map { k -> k to base.count { it.kind == k } }.filter { it.second > 0 }
}

data class Option(val value: String, val count: Int, val on: Boolean)

fun List<Hit<*>>.options(f: Filters, k: Facet): List<Option> {
    val counts = linkedMapOf<String, Int>()
    for (h in this) if (h.passes(f, k)) h.value(k)?.let { counts[it] = (counts[it] ?: 0) + 1 }
    val sel = f.pick[k].orEmpty()
    for (v in sel) counts.putIfAbsent(v, 0)
    fun rank(v: String) = k.order.indexOf(v).let { if (it < 0) 99 else it }
    return counts.entries.sortedWith(compareBy<Map.Entry<String, Int>>({ rank(it.key) }, { it.key })).map { Option(it.key, it.value, it.key in sel) }
}

fun Filters.toggle(k: Facet, v: String): Filters {
    val cur = pick[k].orEmpty()
    return copy(pick = pick + (k to if (v in cur) cur - v else cur + v))
}

/** The filters in use, as labels with what clears each one. */
fun Filters.active(): List<Pair<String, (Filters) -> Filters>> {
    val out = mutableListOf<Pair<String, (Filters) -> Filters>>()
    for (k in Facet.entries) for (v in pick[k].orEmpty()) out += v to { f: Filters -> f.toggle(k, v) }
    if (length != LENGTHS[0]) out += length to { f: Filters -> f.copy(length = LENGTHS[0]) }
    return out
}

fun qualityOf(codec: String?): String? = when {
    codec.isNullOrBlank() -> null
    Regex("flac|alac|wav|aiff|ape|wv", RegexOption.IGNORE_CASE).containsMatchIn(codec) -> "Lossless"
    else -> "High"
}
