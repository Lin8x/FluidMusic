package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Recent searches: what you typed in Search, newest first. They're saved
// encrypted with the profile on this device only: they don't sync, and nothing
// is kept in decoy mode. Same rules as the desktop app
// (apps/desktop/src/lib/searchHistory.ts).

@Serializable
data class SearchEntry(
    val q: String,
    /** When it was last searched, in milliseconds since 1970. */
    val at: Long,
)

const val SEARCHES_MAX = 200

/** How many Search lists. */
const val RECENT_SHOWN = 5

/** A search counts once you stop typing for this long, press Done or leave the screen. */
const val SEARCH_SETTLE_MS = 2000L

/** Typing more of the newest search within this time replaces it ("daft", then "daft punk"). */
private const val SAME_SEARCH_MS = 60_000L

private val SPACES = Regex("\\s+")

private fun clean(s: String) = s.trim().replace(SPACES, " ").take(200)

private fun key(s: String) = clean(s).lowercase()

/** Puts a search first. The same words again move up instead of being listed twice. */
fun addSearch(list: List<SearchEntry>, typed: String, at: Long): List<SearchEntry> {
    val q = clean(typed)
    if (q.length < 2) return list
    val k = key(q)
    val newest = list.firstOrNull()
    val rest = if (newest != null && at - newest.at < SAME_SEARCH_MS && k.startsWith(key(newest.q))) list.drop(1) else list
    return (listOf(SearchEntry(q, at)) + rest.filter { key(it.q) != k }).take(SEARCHES_MAX)
}

/** The newest searches, or while you type, those with a word that starts that way. */
fun recentFor(list: List<SearchEntry>, typed: String, n: Int = RECENT_SHOWN): List<SearchEntry> {
    val k = key(typed)
    return list.filter { k.isEmpty() || (key(it.q) != k && " $k" in " ${key(it.q)}") }.take(n)
}

/** The searches the app shows (none in decoy mode). */
val AppState.searches: List<SearchEntry> get() = if (inDecoy) emptyList() else data.searches ?: emptyList()

fun AppState.rememberSearch(q: String, at: Long = System.currentTimeMillis()) {
    if (active == null || inDecoy) return
    val was = data.searches ?: emptyList()
    val now = addSearch(was, q, at)
    if (now != was) replace(data.copy(searches = now))
}

fun AppState.forgetSearch(q: String) {
    if (!inDecoy) replace(data.copy(searches = data.searches?.filter { it.q != q }))
}

fun AppState.clearSearches() {
    if (!inDecoy) replace(data.copy(searches = null))
}
