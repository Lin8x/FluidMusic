package org.fluidmusic.android.data

import java.time.LocalDate

// What to bring from an import file: which playlists and songs, from when, in
// what order and how many. Leaving it all alone brings everything. The same
// rules as the desktop app's choose.ts.

enum class Period { Any, Month, Year, Years5, Between }

enum class ImportOrder { Same, Newest, Oldest }

/** The most songs from each playlist; 0 is all of them. */
val MOST_SONGS = listOf(0, 25, 50, 100, 250, 500, 1000)

/** The most all songs take together once they're downloaded, in MB; 0 is no limit. */
val SIZE_LIMITS = listOf(0, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000)

/** About what songs take: sound from YouTube is around 128 kbit a second. One you already have takes nothing. */
fun sizeOf(items: List<ImportItem>): Long = items.sumOf { if (it.track_id != null) 0L else (it.ms?.takeIf { ms -> ms > 0 } ?: 210_000L) * 16 }

/** A size for people: "850 MB", "3.4 GB". */
fun sizeLine(bytes: Long): String = if (bytes >= 1_000_000_000) {
    String.format(java.util.Locale.US, "%.1f", bytes / 1e9).removeSuffix(".0") + " GB"
} else {
    "${Math.round(bytes / 1e6)} MB"
}

/**
 * [from] and [to] are the years of [Period.Between], both included. [off] is
 * what's left out: lists by their key ("2"), and songs in them ("2:15").
 */
data class Choice(
    val period: Period = Period.Any,
    val from: Int = 0,
    val to: Int = 0,
    val order: ImportOrder = ImportOrder.Same,
    val most: Int = 0,
    /** One of [SIZE_LIMITS]. */
    val size: Int = 0,
    val off: Set<String> = emptySet(),
)

class ChoiceList(val key: String, val name: String, val items: List<ImportItem>)

/** Every list in the file, liked songs first. */
fun listsOf(r: ImportResult, likesName: String): List<ChoiceList> =
    (if (r.likes.isEmpty()) emptyList() else listOf(ChoiceList("likes", likesName, r.likes))) +
        r.playlists.mapIndexed { i, p -> ChoiceList("$i", p.name, p.items) }

/** The first and last year songs were added, or null when the file doesn't say. */
fun yearsOf(r: ImportResult): IntRange? {
    val years = (r.likes.asSequence() + r.playlists.asSequence().flatMap { it.items }).mapNotNull { it.added?.take(4)?.toIntOrNull() }
    val from = years.minOrNull() ?: return null
    return from..years.max()
}

fun everything(r: ImportResult): Choice = yearsOf(r).let { Choice(from = it?.first ?: 0, to = it?.last ?: 0) }

/** The first and last day of the period, or null for any time. */
fun daysOf(c: Choice, today: LocalDate = LocalDate.now()): Pair<String, String>? {
    val from = when (c.period) {
        Period.Any -> return null
        Period.Between -> return "${minOf(c.from, c.to)}-01-01" to "${maxOf(c.from, c.to)}-12-31"
        Period.Month -> today.minusDays(30)
        Period.Year -> today.minusYears(1)
        Period.Years5 -> today.minusYears(5)
    }
    return "$from" to "9999-12-31"
}

/** The songs of one list that come along. */
fun chosen(l: ChoiceList, c: Choice, today: LocalDate = LocalDate.now()): List<ImportItem> {
    if (l.key in c.off) return emptyList()
    val days = daysOf(c, today)
    val some = l.items.filterIndexed { i, s -> "${l.key}:$i" !in c.off && (days == null || (s.added != null && s.added >= days.first && s.added <= days.second)) }
    // Songs without a date go last, and songs from the same day keep their order.
    val sorted = when (c.order) {
        ImportOrder.Same -> some
        ImportOrder.Newest -> some.sortedWith(compareBy<ImportItem> { it.added == null }.thenByDescending { it.added ?: "" })
        ImportOrder.Oldest -> some.sortedWith(compareBy<ImportItem> { it.added == null }.thenBy { it.added ?: "" })
    }
    return if (c.most > 0) sorted.take(c.most) else sorted
}

/** The songs of every list that come along, by list, up to the size limit. */
fun chosenAll(lists: List<ChoiceList>, c: Choice, today: LocalDate = LocalDate.now()): List<List<ImportItem>> {
    var left = if (c.size > 0) c.size * 1_000_000L else Long.MAX_VALUE
    return lists.map { l ->
        // The first that doesn't fit ends it.
        chosen(l, c, today).takeWhile { s ->
            if (left >= 0) left -= sizeOf(listOf(s))
            left >= 0
        }
    }
}

/** The file with only what was chosen. */
fun choose(r: ImportResult, c: Choice, today: LocalDate = LocalDate.now()): ImportResult {
    val lists = listsOf(r, "")
    val got = lists.map { it.key }.zip(chosenAll(lists, c, today)).toMap()
    return r.copy(
        likes = got["likes"].orEmpty(),
        playlists = r.playlists.mapIndexed { i, p -> p.copy(items = got["$i"].orEmpty()) }.filter { it.items.isNotEmpty() },
    )
}

fun countOf(r: ImportResult): Int = r.likes.size + r.playlists.sumOf { it.items.size }

/** The places in a list of songs with these words in their name or artist. */
fun searchItems(items: List<ImportItem>, words: String): List<Int> {
    val want = wordsOf(words)
    return items.indices.filter { i -> want.isEmpty() || foldText("${items[i].title.orEmpty()} ${items[i].artist.orEmpty()}").let { hay -> want.all { it in hay } } }
}

internal fun wordsOf(s: String): List<String> = foldText(s).split(Regex("\\s+")).filter { it.isNotEmpty() }
