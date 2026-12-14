package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Import from other services: the server reads the export (POST /api/import)
// and matches each song to this library; nothing is stored there. The app
// shows the matches, then makes the playlists and likes here.

@Serializable
data class ImportItem(
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    /** The matching song in this library, or null when there's none. */
    val track_id: Long? = null,
    /** "exact", "good" or "title". */
    val how: String? = null,
)

@Serializable
data class ImportPlaylist(val name: String, val items: List<ImportItem> = emptyList())

@Serializable
data class ImportResult(
    val format: String = "",
    val playlists: List<ImportPlaylist> = emptyList(),
    val likes: List<ImportItem> = emptyList(),
    /** Sites a playlist link plugin reached. */
    val lookups: List<Lookup> = emptyList(),
)

/** How many items found a song in this library. */
fun matched(items: List<ImportItem>) = items.count { it.track_id != null }

data class ImportOutcome(val data: ProfileData, val playlists: Int, val songs: Int, val likes: Int)

/**
 * Same rules as apps/desktop/src/lib/importer.ts. Makes the chosen playlists
 * (matched songs only, in their order, without repeats; a playlist
 * with no matches is skipped) and adds the matched likes that aren't liked yet,
 * in the export's order, ahead of your existing likes.
 */
fun applyImport(
    d: ProfileData,
    r: ImportResult,
    serverKey: String,
    playlists: Set<Int>,
    likes: Boolean,
    newId: () -> String,
): ImportOutcome {
    var made = 0
    var songs = 0
    val newPls = mutableListOf<Playlist>()
    r.playlists.forEachIndexed { i, p ->
        if (i !in playlists) return@forEachIndexed
        val keys = p.items.mapNotNull { it.track_id?.let { id -> "$serverKey|$id" } }.distinct()
        if (keys.isEmpty()) return@forEachIndexed
        newPls += Playlist(newId(), p.name.trim().ifEmpty { "Imported playlist" }, keys)
        made++
        songs += keys.size
    }
    var liked = d.likes
    var added = 0
    if (likes) {
        val have = d.likes.toMutableSet()
        val fresh = mutableListOf<String>()
        for (it in r.likes) {
            val k = it.track_id?.let { id -> "$serverKey|$id" } ?: continue
            if (have.add(k)) fresh += k
        }
        added = fresh.size
        liked = fresh + d.likes
    }
    return ImportOutcome(d.copy(playlists = d.playlists + newPls, likes = liked), made, songs, added)
}
