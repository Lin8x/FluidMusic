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

    /** Free music is on in Settings › Sources, and lookups may happen. */
    val allowed: Boolean get() = s.settings.usable(ServiceIds.FREE) && !s.inDecoy && s.api != null && s.active != null

    /** Suggestions on Home (New to you, the new songs in mixes). */
    val homeAllowed: Boolean get() = allowed && s.settings.onHome(ServiceIds.FREE)

    /** Free songs in Search. */
    val searchAllowed: Boolean get() = allowed && s.settings.inSearch(ServiceIds.FREE)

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
        if (!t.isLibrary || s.active == null || s.active?.preview == true) return
        val k = s.trackKey(t)
        s.update { d -> d.copy(plays = (d.plays ?: emptyMap()) + (k to ((d.plays?.get(k) ?: 0) + 1))) }
    }

    private fun top(items: List<Track>, n: Int, key: (Track) -> String?): List<String> =
        topNames(items.mapNotNull(key), n)

    private fun topNames(names: List<String>, n: Int): List<String> =
        names.mapNotNull { it.trim().takeIf(String::isNotEmpty) }.groupingBy { it }.eachCount()
            .entries.sortedByDescending { it.value }.take(n).map { it.key }

    private fun genreOf(t: Track) = t.genre?.split(',', ';', '/')?.firstOrNull()

    fun tastes(): Pair<List<String>, List<String>> {
        val weighted = s.visibleTracks.flatMap { t -> List(1 + minOf(20, plays(t))) { t } }
        return top(weighted, 3, ::genreOf) to topNames(weighted.flatMap { it.artistNames }, 2)
    }

    data class Mix(val name: String, val sub: String, val tracks: List<Track>, val newToYou: Int)

    fun mixes(): List<Mix> {
        val list = s.visibleTracks
        if (list.isEmpty()) return emptyList()
        val extra = if (homeAllowed) suggestions.map { it.toTrack() } else emptyList()
        fun artists(ts: List<Track>): String {
            val names = ts.flatMap { it.artistNames }
            val a = topNames(names, 2)
            return if (a.isEmpty()) "Your library" else a.joinToString(", ") + if (names.toSet().size > 2) " and more" else ""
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
        // Too few songs for genre mixes yet: a mix per artist, from the very first song.
        if (out.isEmpty()) {
            for (a in topNames(list.flatMap { it.artistNames }, 3)) {
                val own = list.filter { a in it.artistNames }
                val fresh = extra.filter { it.external!!.because.contains(a) }.take(4)
                val sub = if (fresh.isNotEmpty()) "${own.size} of yours + ${fresh.size} new" else "${if (own.size == 1) "1 song" else "${own.size} songs"} · grows as you add music"
                out += Mix("$a mix", sub, own + fresh, fresh.size)
            }
        }
        return out
    }

    fun load(force: Boolean = false) {
        val a = s.api ?: return
        if (!homeAllowed || busy) return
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

    /** Songs found on free music sites for what you typed, or null when searching isn't allowed. */
    suspend fun searchFree(q: String): List<Suggestion>? {
        val a = s.api ?: return null
        if (!searchAllowed) return null
        val r = a.searchFree(q.trim())
        log(r.lookups)
        return r.suggestions
    }

    /** Ids of found songs being saved right now, and those already saved. */
    var saving by mutableStateOf(setOf<String>())
        private set
    var saved by mutableStateOf(setOf<String>())
        private set

    /** Only whoever manages the library can add songs to its folders. */
    val canSave: Boolean get() = s.api != null && !s.inDecoy && (s.conn?.local == true || s.me?.role == "admin")

    /** Downloads a found or suggested song into your music folder. */
    fun save(t: Track) {
        val e = t.external ?: return
        val a = s.api ?: return
        if (e.id in saving || e.id in saved) return
        saving = saving + e.id
        s.scope.launch {
            try {
                val r = a.saveFound(e.id)
                saved = saved + e.id
                note(e.source, "Downloaded “${t.displayTitle}” (${e.license})")
                s.showToast(if (r.duplicate) "“${t.displayTitle}” is already in your library" else "Saved “${t.displayTitle}” to your music folder")
                s.refreshLibrary()
            } catch (x: ApiException) {
                s.showToast(
                    when (x.status) {
                        404 -> "That search has expired. Search again to download it."
                        409 -> "Add a music folder first, in Settings › Library."
                        403 -> "Only whoever manages this library can add songs."
                        else -> "Couldn't download “${t.displayTitle}”: ${x.message}"
                    },
                )
            } finally {
                saving = saving - e.id
            }
        }
    }

    suspend fun songMix(t: Track): List<Track> {
        val own = s.visibleTracks.filter { it.id != t.id && (it.artistNames.any { a -> a in t.artistNames } || (t.genre != null && it.genre == t.genre)) }
        val local = listOf(t) + own.shuffled().take(24)
        val a = s.api
        if (a == null || !allowed || t.external != null) return local
        return try {
            val r = a.discover(listOfNotNull(genreOf(t)), t.artistNames.take(2), 6)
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
