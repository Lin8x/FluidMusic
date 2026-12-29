package org.fluidmusic.android.data

// One search across your library, radio and free music, with filters for every
// factor the results have. Filters only offer values in the results (with
// counts), so the panel stays short however many sources there are. The same
// rules as the desktop app's lib/searchFilters.ts.

enum class Kind(val plural: String) { Song("Songs"), Album("Albums"), Artist("Artists"), Playlist("Playlists"), Station("Stations") }

enum class Facet(val title: String, val order: List<String> = emptyList()) {
    Instrumentals("Instrumentals", Vocals.entries.map { it.label }),
    Src("Where it comes from", listOf("Your library", "Radio")),
    Keep("Can I keep it", listOf("In your library", "Free download", "Stream only")),
    Artist("Artist"),
    Album("Album"),
    Quality("Quality", listOf("Lossless", "High", "Standard")),
    Format("File type"),
    Decade("Year"),
    Genre("Genre"),
    License("License"),
}

val LENGTHS = listOf("Any length", "Under 3 min", "3 to 6 min", "Over 6 min")

/** Which part of a result the search words must be in. */
enum class Within(val label: String) { Everything("Everything"), Titles("Song names"), Artists("Artists"), Albums("Albums"), Playlists("Playlists") }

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
    /** What "Search in" looks at: the song, album or artist name. */
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    /** File type, such as FLAC or MP3 (songs in your library). */
    val format: String? = null,
    /** Whether a song is an instrumental (see Instrumental.kt). */
    val instrumental: Boolean = false,
)

data class Filters(
    val kind: Kind? = null,
    val pick: Map<Facet, Set<String>> = emptyMap(),
    val length: String = LENGTHS[0],
    val within: Within = Within.Everything,
    /** The search words, for [within]. */
    val q: String = "",
)

fun decadeOf(y: Int?) = y?.takeIf { it > 0 }?.let { "${it / 10 * 10}s" }

private fun Hit<*>.value(f: Facet): String? = when (f) {
    Facet.Instrumentals -> if (kind == Kind.Song) (if (instrumental) Vocals.Only else Vocals.None).label else null
    Facet.Src -> src
    Facet.Keep -> keep
    // An album or artist result doesn't narrow by artist unless it has one.
    Facet.Artist -> artist?.trim()?.ifEmpty { null }
    Facet.Album -> if (kind == Kind.Song) album?.trim()?.ifEmpty { null } else null
    Facet.Quality -> quality
    Facet.Format -> format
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

/** Lower case, without accents, for matching typed words. */
fun foldText(s: String): String =
    java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "").lowercase()

/** Whether every word of [q] is in the part of the result [within] names. [typos] also takes misspelled words. */
fun matchesWithin(title: String?, artist: String?, album: String?, within: Within, q: String, typos: Boolean = true, kind: Kind? = null): Boolean {
    if (within == Within.Everything) return true
    // Playlists were already found by name, yours here and the others by their service.
    if (within == Within.Playlists) return kind == Kind.Playlist
    val words = foldText(q).split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return true
    val field = foldText(
        when (within) {
            Within.Titles -> title
            Within.Artists -> artist
            else -> album
        } ?: "",
    )
    return words.all { it in field } || (typos && hasWords(q, field))
}

/** Whether a result passes, optionally ignoring one filter ("kind", "length", "within" or a facet) to count that filter's options. */
fun Hit<*>.passes(f: Filters, skip: Any? = null): Boolean {
    for (k in Facet.entries) {
        if (k == skip) continue
        val sel = f.pick[k].orEmpty()
        // Leaving instrumentals out keeps the albums, artists and playlists.
        if (k == Facet.Instrumentals && kind != Kind.Song && Vocals.Only.label !in sel) continue
        if (sel.isNotEmpty() && value(k) !in sel) return false
    }
    if (skip != "length" && !fitsLength(dur, f.length)) return false
    if (skip != "within" && !matchesWithin(title, artist, album, f.within, f.q, kind = kind)) return false
    if (skip != "kind" && f.kind != null && kind != f.kind) return false
    return true
}

fun <T> List<Hit<T>>.filtered(f: Filters) = filter { it.passes(f) }

/** How many results each "Search in" choice leaves, with the other filters as they are. */
fun List<Hit<*>>.withinCounts(f: Filters): List<Pair<Within, Int>> {
    val base = filter { it.passes(f, "within") }
    return Within.entries.map { w -> w to base.count { matchesWithin(it.title, it.artist, it.album, w, f.q, kind = it.kind) } }
}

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
    // Without an instrumental in the results there is nothing to tell apart.
    if (k == Facet.Instrumentals && sel.isEmpty() && Vocals.Only.label !in counts) return emptyList()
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

/** Whether every typed word is in a name (any case, accents ignored). */
fun nameMatches(name: String, q: String): Boolean {
    val words = foldText(q).split(Regex("\\s+")).filter { it.isNotEmpty() }
    val n = foldText(name)
    return words.isNotEmpty() && words.all { it in n }
}

fun qualityOf(codec: String?): String? = when {
    codec.isNullOrBlank() -> null
    Regex("flac|alac|wav|aiff|ape|wv", RegexOption.IGNORE_CASE).containsMatchIn(codec) -> "Lossless"
    else -> "High"
}

/** File type from a codec name: FLAC, MP3, AAC… (PCM reads as WAV). */
fun formatOf(codec: String?): String? {
    val c = codec?.trim()?.uppercase()?.ifEmpty { null } ?: return null
    return if (c == "PCM") "WAV" else c
}
