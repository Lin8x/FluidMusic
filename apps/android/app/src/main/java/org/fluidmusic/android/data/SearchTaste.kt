package org.fluidmusic.android.data

import kotlinx.coroutines.CancellationException

// Your taste, for ranking searches: the artists you play most and follow, and
// artists that sound like them. At most once a day while the app is open, your
// server asks Deezer who sounds like your top artists; only those names are
// sent, and the lookups are in the Privacy log. The same rules as the desktop
// app's recommend.ts.

private const val TASTE = 100
private const val SEEDS = 5
private const val EVERY_MS = 24 * 3_600_000L

/** Your artists, most first: each song counts once, plus how often you play it, and an artist you follow counts as much as a well played song. */
fun tasteArtists(tracks: List<Track>, plays: (Track) -> Int, follow: List<String>, n: Int = TASTE): List<String> {
    val score = linkedMapOf<String, Pair<String, Int>>()
    fun count(name: String, w: Int) {
        val k = artistKey(name)
        if (k.isNotEmpty()) score[k] = (score[k]?.first ?: name) to (score[k]?.second ?: 0) + w
    }
    for (t in tracks) for (a in t.artistNames) count(a, 1 + minOf(20, plays(t)))
    for (a in follow) count(a, 10)
    return score.values.sortedByDescending { it.second }.take(n).map { it.first }
}

class SearchTaste(private val s: AppState) {
    private var alike = emptyList<String>()
    private var seeds = emptyList<String>()
    private var checked = 0L

    private fun mine() = tasteArtists(s.visibleTracks, { s.viewData.plays?.get(s.trackKey(it)) ?: 0 }, s.settings.follow.artists)

    /** The search, with your taste to rank it by. */
    fun with(req: ExternalRequest): ExternalRequest {
        val taste = mine()
        return req.copy(taste = taste, alike = if (taste.take(SEEDS) == seeds) alike else emptyList())
    }

    /** Looks for artists like yours when that's due, for the next searches. */
    suspend fun refresh(log: (List<Lookup>) -> Unit) {
        val api = s.api ?: return
        if (s.inDecoy || !s.settings.inSearch(ServiceIds.YOUTUBE)) return
        val top = mine().take(SEEDS)
        val now = System.currentTimeMillis()
        if (top.isEmpty() || (now - checked < EVERY_MS && top == seeds)) return
        checked = now
        seeds = top
        alike = emptyList()
        try {
            val r = api.externalSimilar(SimilarRequest(top))
            log(r.lookups)
            if (seeds == top) alike = r.artists.map { it.name }
        } catch (e: CancellationException) {
            // Typing on stops it: the next search looks again.
            checked = 0
            throw e
        } catch (_: Exception) {
            // An older server can't say: only your own artists count then.
        }
    }
}
