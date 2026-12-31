package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Downloading a whole playlist found online with one press: its songs are
// saved, and they become a playlist of yours with the same name. Songs join it
// as they arrive, in the online playlist's order, also when the app was closed
// meanwhile, because the playlist itself remembers which songs it's waiting
// for. The same rules as the desktop app's playlistDownload.ts.

@Serializable
data class OnlineList(
    val url: String,
    /** The server its songs are saved on (AppState.serverKey). */
    val server: String,
    /** Its songs, in order. */
    val songs: List<OnlineSong> = emptyList(),
    /** Finding its songs on YouTube was stopped for now. */
    val paused: Boolean = false,
)

/** A song of an online playlist: what to look for until it's in the library, then its track key. */
@Serializable
data class OnlineSong(val url: String, val title: String? = null, val artist: String? = null, val ms: Long? = null, val key: String? = null)

/** The same playlist however its address is written: a YouTube playlist's id, or the address without query. */
fun listKey(url: String): String? {
    val u = runCatching { java.net.URI(url.trim()) }.getOrNull() ?: return null
    val host = u.host?.lowercase() ?: return sourceKey(url)
    val youtube = listOf("youtube.com", "youtu.be").any { host == it || host.endsWith(".$it") }
    val id = if (youtube) u.rawQuery?.split('&')?.firstOrNull { it.startsWith("list=") }?.removePrefix("list=") else null
    return if (!id.isNullOrEmpty()) "youtube:list:$id" else sourceKey(url)
}

/** What to look for once the songs arrive: the pages being saved, with the names when they're known. */
fun songsToGet(urls: List<String>, hits: List<ExternalHit>): List<OnlineSong> {
    val named = hits.associateBy { sourceKey(it.url) }
    return urls.map { u -> named[sourceKey(u)]?.let { OnlineSong(u, it.title, it.artist, it.duration_ms) } ?: OnlineSong(u) }
}

/**
 * Puts the songs that have arrived into the playlist, each after the one
 * before it online. A song that was already put in isn't put back when you
 * take it out. The same playlist when nothing changed.
 */
fun fillPlaylist(p: Playlist, find: (OnlineSong) -> String?): Playlist {
    val online = p.online ?: return p
    val tracks = p.tracks.toMutableList()
    val songs = online.songs.toMutableList()
    var changed = false
    for (i in songs.indices) {
        if (songs[i].key != null) continue
        val key = find(songs[i]) ?: continue
        changed = true
        songs[i] = OnlineSong(songs[i].url, key = key)
        if (key in tracks) continue
        val before = (i - 1 downTo 0).firstNotNullOfOrNull { j -> songs[j].key?.let(tracks::indexOf)?.takeIf { it >= 0 } }
        tracks.add((before ?: -1) + 1, key)
    }
    return if (changed) p.copy(tracks = tracks, online = online.copy(songs = songs)) else p
}

/** Adds songs an online playlist got since it was first downloaded. */
fun moreSongs(old: List<OnlineSong>, now: List<OnlineSong>): List<OnlineSong> {
    val have = old.map { sourceKey(it.url) }.toSet()
    return old + now.filter { sourceKey(it.url) !in have }
}

/** How far a downloaded playlist is. [live]: songs of it are downloading or waiting their turn. */
data class ListProgress(val have: Int, val total: Int, val live: Boolean)

fun listProgress(p: Playlist, server: String, jobs: List<PhoneJob>): ListProgress? {
    val online = p.online?.takeIf { it.server == server } ?: return null
    val waiting = online.songs.filter { it.key == null }.map { sourceKey(it.url) }.toSet()
    // One that just finished shows up in the library in a moment.
    val live = jobs.any { it.state != "failed" && !it.video && !it.duplicate && sourceKey(it.url) in waiting }
    return ListProgress(online.songs.count { it.key != null }, online.songs.size, live)
}

/** What the message says when a playlist's download starts. */
fun startedLine(title: String?, count: Int, already: Int, total: Int?): String {
    val name = title?.let { "“$it”" } ?: "the playlist"
    val all = (total ?: 0) <= count
    val todo = count - already
    if (todo == 0) return "You already have ${if (all) "every song" else "the first $count songs"} in $name"
    return "Downloading $todo song${if (todo == 1) "" else "s"} from $name" + (if (all) "" else ", from its first $count") +
        (if (already > 0) " ($already you already have are skipped)" else "") + "…"
}
