package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch

/**
 * Mixes from your library, plus songs you don't have yet from free and
 * Creative Commons catalogues through your server (same rules as the desktop
 * app): only genre and artist names leave, every lookup is logged under
 * Privacy, and nothing is looked up in decoy mode.
 */
class Discovery(private val s: AppState) {
    var suggestions by mutableStateOf<List<Suggestion>>(emptyList())
        private set
    private var loadedAt = 0L
    private var busy = false

    val allowed: Boolean get() = s.settings.discover && !s.inDecoy && s.api != null && s.active != null

    fun log(lookups: List<Lookup>) {
        if (lookups.isEmpty()) return
        s.update { d ->
            d.copy(log = (lookups.map { LogEntry(it.at * 1000.0, "${it.to} (through your server)", it.what) } + (d.log ?: emptyList())).take(200))
        }
    }

    fun note(to: String, what: String) = s.update { d -> d.copy(log = (listOf(LogEntry(s.now(), to, what)) + (d.log ?: emptyList())).take(200)) }

    fun clearLog() = s.update { it.copy(log = emptyList()) }

    private fun plays(t: Track) = s.viewData.plays?.get(s.trackKey(t)) ?: 0

    fun recordPlay(t: Track) {
        if (t.external != null || s.active == null || s.active?.preview == true) return
        val k = s.trackKey(t)
        s.update { d -> d.copy(plays = (d.plays ?: emptyMap()) + (k to ((d.plays?.get(k) ?: 0) + 1))) }
    }

    private fun top(items: List<Track>, n: Int, key: (Track) -> String?): List<String> =
        items.mapNotNull { key(it)?.trim()?.takeIf(String::isNotEmpty) }.groupingBy { it }.eachCount()
            .entries.sortedByDescending { it.value }.take(n).map { it.key }

    private fun genreOf(t: Track) = t.genre?.split(',', ';', '/')?.firstOrNull()

    fun tastes(): Pair<List<String>, List<String>> {
        val weighted = s.visibleTracks.flatMap { t -> List(1 + minOf(20, plays(t))) { t } }
        return top(weighted, 3, ::genreOf) to top(weighted, 2) { it.artist }
    }

    data class Mix(val name: String, val sub: String, val tracks: List<Track>, val newToYou: Int)

    fun mixes(): List<Mix> {
        val list = s.visibleTracks
        if (list.isEmpty()) return emptyList()
        val extra = if (allowed) suggestions.map { it.toTrack() } else emptyList()
        fun artists(ts: List<Track>): String {
            val a = top(ts, 2) { it.artist }
            return if (a.isEmpty()) "Your library" else a.joinToString(", ") + if (ts.mapNotNull { it.artist }.toSet().size > 2) " and more" else ""
        }
        fun withNew(own: List<Track>, genre: String?): Pair<List<Track>, Int> {
            val fresh = extra.filter { genre == null || it.external!!.because.endsWith(genre) }.take(3)
            val out = own.toMutableList()
            fresh.forEachIndexed { i, f -> out.add(minOf(out.size, (i + 1) * 4), f) }
            return out to fresh.size
        }
        val out = mutableListOf<Mix>()
        for (g in top(list, 3, ::genreOf)) {
            val own = list.filter { genreOf(it) == g }.shuffled().take(40)
            val (ts, n) = withNew(own, g)
            out += Mix("$g mix", artists(own), ts, n)
        }
        val played = list.filter { plays(it) > 0 }.sortedByDescending { plays(it) }
        if (played.size >= 3) out += Mix("On repeat", "Songs you play the most", played.take(30), 0)
        val deep = list.filter { plays(it) == 0 }.shuffled().take(30)
        if (deep.size >= 3) {
            val (ts, n) = withNew(deep, null)
            out += Mix("Deep cuts", "Songs you rarely play", ts, n)
        }
        return out
    }

    fun load(force: Boolean = false) {
        val a = s.api ?: return
        if (!allowed || busy) return
        if (!force && System.currentTimeMillis() - loadedAt < 6 * 3600_000L && suggestions.isNotEmpty()) return
        val (genres, artists) = tastes()
        if (genres.isEmpty() && artists.isEmpty()) return
        busy = true
        s.scope.launch {
            try {
                val r = a.discover(genres, artists)
                suggestions = r.suggestions
                loadedAt = System.currentTimeMillis()
                log(r.lookups)
            } catch (e: Exception) {
                // Offline or turned off on the server: no suggestions.
            } finally {
                busy = false
            }
        }
    }

    suspend fun songMix(t: Track): List<Track> {
        val own = s.visibleTracks.filter { it.id != t.id && ((t.artist != null && it.artist == t.artist) || (t.genre != null && it.genre == t.genre)) }
        val local = listOf(t) + own.shuffled().take(24)
        val a = s.api
        if (a == null || !allowed || t.external != null) return local
        return try {
            val r = a.discover(listOfNotNull(genreOf(t)), listOfNotNull(t.artist), 6)
            note("your server", "Asked for songs like “${t.displayTitle}” (genres and artist names only)")
            log(r.lookups)
            val out = local.toMutableList()
            r.suggestions.map { it.toTrack() }.forEachIndexed { i, f -> out.add(minOf(out.size, 2 + i * 4), f) }
            out
        } catch (e: Exception) {
            local
        }
    }
}
