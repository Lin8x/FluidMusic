package org.fluidmusic.android.data

// What plays when the queue runs out, and the play order while shuffled. Kept
// free of the player so it can be tested; the same rules as the desktop app's
// nextUp.ts and recommend.ts.

private fun genreKey(t: Track): String? = t.genre?.split(',', ';', '/')?.firstOrNull()?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }

/**
 * Songs you have to go on with after [t], best first: the same artist or genre
 * from a playlist [t] is in, then from the whole library, then the rest of
 * those playlists, then anything. Mixed within each group.
 */
fun goOnWith(t: Track, library: List<Track>, inPlaylist: (Track) -> Boolean, mix: (List<Track>) -> List<Track> = { it.shuffled() }): List<Track> {
    val by = t.artistNames.toSet()
    val genre = genreKey(t)
    val groups = List(4) { mutableListOf<Track>() }
    for (x in library) {
        if (x.id == t.id) continue
        val alike = x.artistNames.any { it in by } || (genre != null && genreKey(x) == genre)
        val listed = inPlaylist(x)
        groups[if (alike) (if (listed) 0 else 1) else if (listed) 2 else 3].add(x)
    }
    return groups.flatMap(mix)
}

private val NOT_SONG = Regex("\\b(full album|cover|reaction|reacts?|interview|podcast|tutorial|lesson|karaoke|1 hour|playlist|mix 20\\d\\d)\\b", RegexOption.IGNORE_CASE)

/** Whether a YouTube result looks like a song (not an hour-long mix, full album, cover or reaction video). */
fun songLike(h: ExternalHit): Boolean {
    val d = h.duration_ms
    if (d != null && (d < 60_000 || d > 600_000)) return false
    return !NOT_SONG.containsMatchIn(h.title)
}

/** The first result that's a song by [artist] and not [skip]ped (yours already, or tried before). */
fun firstNewSong(artist: String, hits: List<ExternalHit>, skip: (ExternalHit) -> Boolean): ExternalHit? =
    hits.firstOrNull { it.service == ServiceIds.YOUTUBE && isBy(artist, it.artist, it.title) && songLike(it) && !skip(it) }

/** The play order after a song is put in the list at [at], [pos]th to play. */
fun orderWith(order: List<Int>, at: Int, pos: Int): List<Int> =
    order.map { if (it >= at) it + 1 else it }.toMutableList().apply { add(pos.coerceIn(0, size), at) }
