package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import java.net.URI
import java.net.URLEncoder

// Bringing playlists over from other apps: a link or an export file becomes
// playlists of yours straight away. Songs you own play from your library, and
// the rest are found on YouTube a few at a time while the playlist is open.
// Nothing is downloaded or saved by importing. The same rules as the desktop
// app's bring.ts.

@Serializable
data class ImportItem(
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    /** The song's own page, when the export or the playlist has it. */
    val url: String? = null,
    val ms: Long? = null,
    /** The matching song in this library, or null when there's none. */
    val track_id: Long? = null,
    /** "exact", "good" or "title". */
    val how: String? = null,
    /** The day it was added to the playlist (2024-05-31), when the file says. */
    val added: String? = null,
)

/** [player] is the service's own player, for a playlist that only plays there. */
@Serializable
data class ImportPlaylist(val name: String, val items: List<ImportItem> = emptyList(), val player: String? = null)

@Serializable
data class ImportResult(
    val format: String = "",
    val playlists: List<ImportPlaylist> = emptyList(),
    val likes: List<ImportItem> = emptyList(),
    /** Sites a playlist link plugin reached. */
    val lookups: List<Lookup> = emptyList(),
)

/** Songs to find on YouTube (at most 10 at once), and what was found: null when nothing fits. */
@Serializable
data class WantedSong(val title: String, val artist: String? = null, val ms: Long? = null, val url: String? = null)

@Serializable
data class WantedSongs(val songs: List<WantedSong>)

@Serializable
data class FoundSongs(val songs: List<ExternalHit?> = emptyList(), val lookups: List<Lookup> = emptyList())

// ---------- the risks people accept once ----------

/** Goes up when the text changes in a way people need to see again. */
const val RISKS_VERSION = 1

/** The text accepted ([v]) and when ([at], in milliseconds). */
@Serializable
data class RisksAccepted(val v: Int = 0, val at: Long = 0)

val Settings.risksAccepted: Boolean get() = (importAccepted?.v ?: 0) >= RISKS_VERSION

// ---------- songs that aren't found yet ----------

/** Written the way the other apps do (JavaScript's encodeURIComponent), so synced playlists match. */
internal fun encodePart(s: String): String =
    URLEncoder.encode(s, "UTF-8").replace("+", "%20").replace("%21", "!").replace("%27", "'").replace("%28", "(").replace("%29", ")").replace("%7E", "~")

private fun nameOf(title: String?, artist: String?) = encodePart(listOf(artist, title).filter { !it.isNullOrEmpty() }.joinToString(" - "))

/** The YouTube video a song plays from. */
fun videoId(url: String): String? = sourceKey(url)?.takeIf { it.startsWith("youtube:") }?.removePrefix("youtube:")

/** A song that only has a name so far (or only a video). */
val OnlineSong.waiting: Boolean get() = key == null && (url.startsWith("find:") || (title.isNullOrEmpty() && videoId(url) != null))

/** One YouTube doesn't have. */
val OnlineSong.missing: Boolean get() = key == null && url.startsWith("none:")

fun onlineSong(i: ImportItem, server: String): OnlineSong {
    val url = i.url ?: "find:${nameOf(i.title, i.artist)}"
    if (i.track_id != null) return OnlineSong(url, key = "$server|${i.track_id}")
    return OnlineSong(url, i.title?.ifEmpty { null }, i.artist, i.ms)
}

// ---------- the services' own players ----------

/** Where a playlist's own page is, from the player the server gave for it. */
fun pageOf(player: String): String {
    val u = runCatching { URI(player) }.getOrNull() ?: return player
    if (u.host == "w.soundcloud.com") {
        val at = u.rawQuery?.split('&')?.firstOrNull { it.startsWith("url=") }?.removePrefix("url=") ?: return player
        return java.net.URLDecoder.decode(at, "UTF-8")
    }
    return "https://open.spotify.com" + (u.rawPath ?: "").replaceFirst("/embed", "")
}

data class OwnPlayer(val service: String, val src: String)

/** The service's own player for a playlist that only plays there, or null. */
fun playerOf(p: Playlist): OwnPlayer? {
    val o = p.online?.takeIf { it.songs.isEmpty() } ?: return null
    val u = runCatching { URI(o.url) }.getOrNull()?.takeIf { it.scheme == "https" } ?: return null
    return when {
        u.host == "open.spotify.com" && Regex("^/(playlist|album)/[A-Za-z0-9]+$").matches(u.rawPath ?: "") ->
            OwnPlayer(ServiceIds.SPOTIFY, "https://open.spotify.com/embed${u.rawPath}")
        u.host == "soundcloud.com" -> OwnPlayer(ServiceIds.SOUNDCLOUD, "https://w.soundcloud.com/player/?url=${encodePart(o.url)}&show_comments=false")
        else -> null
    }
}

// ---------- adding what was read ----------

/** [open] is the playlist to open, when there's just one. */
data class Brought(val data: ProfileData, val playlists: Int, val songs: Int, val open: String?)

/**
 * Puts what was read into the profile. A playlist brought over before gets its
 * new songs instead of a second copy.
 */
fun addImport(d: ProfileData, r: ImportResult, server: String, from: String?, likesName: String, newId: () -> String): Brought {
    val playlists = d.playlists.toMutableList()
    val lists = (if (r.likes.isEmpty()) emptyList() else listOf(ImportPlaylist(likesName, r.likes))) + r.playlists
    val touched = mutableListOf<String>()
    var count = 0
    for (l in lists) {
        if (l.items.isEmpty() && l.player == null) continue
        val url = l.player?.let(::pageOf) ?: from ?: "import:${encodePart(l.name.trim().lowercase())}"
        val songs = l.items.map { onlineSong(it, server) }
        count += songs.size
        val at = playlists.indexOfFirst { p -> p.online?.let { it.server == server && listKey(it.url) == listKey(url) } == true }
        val old = playlists.getOrNull(at)
        if (old?.online != null) {
            val known = old.online.songs.mapNotNull(::nameKey).toSet()
            val now = moreSongs(old.online.songs, songs.filter { nameKey(it) !in known })
            val add = now.drop(old.online.songs.size).mapNotNull { it.key }
            playlists[at] = old.copy(tracks = (old.tracks + add).distinct(), online = old.online.copy(songs = now))
            touched += old.id
        } else {
            val id = newId()
            playlists += Playlist(id, l.name.trim().ifEmpty { "Imported playlist" }.take(80), songs.mapNotNull { it.key }.distinct(), OnlineList(url, server, songs))
            touched += id
        }
    }
    val likes = r.likes.mapNotNull { i -> i.track_id?.let { "$server|$it" } }
    return Brought(d.copy(playlists = playlists, likes = (likes + d.likes).distinct()), touched.size, count, touched.singleOrNull())
}

private fun nameKey(s: OnlineSong): String? = if (s.title.isNullOrEmpty()) null else nameOf(s.title, s.artist)

/** Takes an import back out: [before] is the profile as it was. */
fun undoImport(d: ProfileData, before: ProfileData, liked: Boolean): ProfileData {
    val old = before.playlists.associateBy { it.id }
    val likes = before.likes.toSet()
    return d.copy(
        playlists = d.playlists.mapNotNull { p -> old[p.id]?.let { o -> if (o.online != null) o else p } },
        likes = if (liked) d.likes.filter { it in likes } else d.likes,
    )
}

// ---------- finding the songs on YouTube ----------

/** What a found song (or nothing) makes of the one that was looked for. */
fun settle(s: OnlineSong, hit: ExternalHit?): OnlineSong {
    if (hit == null) return s.copy(url = "none:${videoId(s.url) ?: nameOf(s.title, s.artist)}")
    return s.copy(url = hit.url, title = s.title?.ifEmpty { null } ?: hit.title, artist = s.artist ?: hit.artist, ms = s.ms ?: hit.duration_ms)
}

// ---------- the ones that weren't found ----------

enum class MissingSort(val label: String) { Playlist("Playlist order"), Title("A to Z"), Artist("Artist") }

/** The songs that weren't found with these words in their name or artist, sorted. */
fun missingSongs(songs: List<OnlineSong>, words: String = "", sort: MissingSort = MissingSort.Playlist): List<OnlineSong> {
    val want = wordsOf(words)
    val out = songs.filter { s -> s.missing && (want.isEmpty() || foldText("${s.title.orEmpty()} ${s.artist.orEmpty()}").let { hay -> want.all { it in hay } }) }
    return when (sort) {
        MissingSort.Playlist -> out
        MissingSort.Title -> out.sortedBy { foldText(it.title.orEmpty()) }
        // Songs without an artist go last.
        MissingSort.Artist -> out.sortedWith(compareBy({ it.artist.isNullOrEmpty() }, { foldText(it.artist.orEmpty()) }, { foldText(it.title.orEmpty()) }))
    }
}

/** Makes one that wasn't found be looked for again. */
fun lookAgain(s: OnlineSong): OnlineSong = when {
    !s.missing -> s
    s.title.isNullOrEmpty() -> s.copy(url = "https://www.youtube.com/watch?v=${s.url.removePrefix("none:")}")
    else -> s.copy(url = "find:${nameOf(s.title, s.artist)}")
}

/** Takes one song out of a playlist, and returns what puts it back in its place. */
fun AppState.dropSong(id: String, song: OnlineSong): () -> Unit {
    fun edit(f: (List<OnlineSong>) -> List<OnlineSong>) = update { d ->
        d.copy(playlists = d.playlists.map { p -> if (p.id == id && p.online != null) p.copy(online = p.online.copy(songs = f(p.online.songs))) else p })
    }
    var at = -1
    edit { l ->
        at = l.indexOf(song)
        if (at < 0) l else l.filterIndexed { i, _ -> i != at }
    }
    return { if (at >= 0) edit { l -> l.take(at) + song + l.drop(at) } }
}

/** Takes songs out of a playlist, and returns what puts them back in their places. */
fun AppState.dropSongs(id: String, songs: List<OnlineSong>): () -> Unit {
    val gone = songs.toSet()
    val old = viewData.playlists.firstOrNull { it.id == id }?.online?.songs.orEmpty()
    changeSongs(id) { s -> s.takeIf { it !in gone } }
    return {
        update { d ->
            d.copy(playlists = d.playlists.map { p -> if (p.id == id && p.online != null) p.copy(online = p.online.copy(songs = putBack(old, gone, p.online.songs))) else p })
        }
    }
}

/** [gone] back where they were in [old], among the songs there are [now]; those may have changed meanwhile. */
fun putBack(old: List<OnlineSong>, gone: Set<OnlineSong>, now: List<OnlineSong>): List<OnlineSong> {
    val rest = ArrayDeque(now)
    return old.mapNotNull { if (it in gone) it else rest.removeFirstOrNull() } + rest
}

/** Stops finding a playlist's songs for now, or goes on where it stopped. */
fun AppState.pauseFinding(id: String, paused: Boolean) = update { d ->
    d.copy(playlists = d.playlists.map { p -> if (p.id == id && p.online != null) p.copy(online = p.online.copy(paused = paused)) else p })
}

/** Its songs that play from YouTube, to save in your library. */
fun toSave(p: Playlist): List<SongToGet> = p.online?.songs.orEmpty().filter { it.key == null && !it.title.isNullOrEmpty() && videoId(it.url) != null }
    .map { SongToGet(it.title.orEmpty(), it.artist, it.ms, it.url) }

/** Changes songs of a playlist, wherever they are in it by now. Null takes one out. */
fun AppState.changeSongs(id: String, f: (OnlineSong) -> OnlineSong?) = update { d ->
    d.copy(playlists = d.playlists.map { p -> if (p.id == id && p.online != null) p.copy(online = p.online.copy(songs = p.online.songs.mapNotNull(f))) else p })
}

/** Finds a playlist's songs on YouTube while it's open. */
object Finder {
    /** The playlist it stopped on, because YouTube or the server didn't answer. */
    var stopped by mutableStateOf<String?>(null)
        private set

    /** Songs asked for at once. */
    private const val BATCH = 6

    /** The first songs first, until they're all found or it's cancelled. */
    suspend fun run(app: AppState, id: String) {
        stopped = null
        try {
            while (true) {
                val api = app.api ?: return
                if (!app.settings.usable(ServiceIds.YOUTUBE)) return
                val todo = app.viewData.playlists.firstOrNull { it.id == id }?.online?.takeIf { !it.paused }?.songs?.filter { it.waiting }?.distinctBy { it.url }?.take(BATCH).orEmpty()
                if (todo.isEmpty()) return
                val r = api.findSongs(todo.map { s -> WantedSong(s.title ?: "", s.artist, s.ms, s.url.takeIf { videoId(it) != null }) })
                org.fluidmusic.android.playback.Playback.discovery?.log(r.lookups)
                if (app.api !== api) return
                val got = todo.mapIndexed { i, s -> s.url to r.songs.getOrNull(i) }.toMap()
                app.changeSongs(id) { s -> if (s.waiting && s.url in got) settle(s, got[s.url]) else s }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            stopped = id
        }
    }
}

// ---------- the rows of a playlist ----------

/** One song to show: yours ([at] is its place in the playlist), or one that plays from YouTube ([song]). */
data class Row(val t: Track, val at: Int? = null, val song: OnlineSong? = null)

/** Your songs and the ones from YouTube, in the online playlist's order. */
fun rowsOf(p: Playlist, find: (String) -> Track?, asTrack: (OnlineSong, String) -> Track): List<Row> {
    val after = LinkedHashMap<String, MutableList<Row>>()
    var last = ""
    val mine = p.tracks.toSet()
    for (s in p.online?.songs.orEmpty()) {
        if (s.key != null) {
            if (s.key in mine && find(s.key) != null) last = s.key
            continue
        }
        val id = (if (s.title.isNullOrEmpty()) null else videoId(s.url)) ?: continue
        after.getOrPut(last) { mutableListOf() } += Row(asTrack(s, id), song = s)
    }
    return buildList {
        addAll(after[""].orEmpty())
        p.tracks.forEachIndexed { at, k ->
            find(k)?.let { add(Row(it, at)) }
            // A song that's in it twice brings what follows it once.
            after.remove(k)?.let(::addAll)
        }
    }
}
