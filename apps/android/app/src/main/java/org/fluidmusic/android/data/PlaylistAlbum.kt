package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Turning a playlist into an album. The library writes the album into the
// songs' own tags, so it's an album everywhere, and remembers the online
// playlist it came from: songs you save from that playlist later join the same
// album. The same rules as the desktop app's playlistAlbum.ts.

/** An album made from a playlist. */
@Serializable
data class PlaylistAlbum(
    /** What undoes it. */
    val id: String,
    /** Null while none of its songs are here. */
    val album_id: Long? = null,
    val title: String,
    val artist: String = "",
)

/** The answer to a question about an album made from a playlist; [count] is how many songs were put on it. */
@Serializable
data class PlaylistAlbumAnswer(val album: PlaylistAlbum? = null, val count: Int = 0)

/** What the server needs to make the album. */
@Serializable
data class PlaylistToAlbum(
    val title: String,
    val artist: String,
    /** The songs, in order. */
    val tracks: List<Long>,
    /** The online playlist it was downloaded from, and its songs. */
    val url: String? = null,
    val pages: List<AlbumPage> = emptyList(),
)

@Serializable
data class AlbumPage(val url: String, val track: Long? = null)

/** Who the album is by: the artist every song has, or "Various Artists". */
fun albumArtist(list: List<Track>): String =
    list.firstOrNull()?.artistNames?.firstOrNull { n -> list.all { n in it.artistNames } } ?: "Various Artists"

/** [list] holds the playlist's songs in the library, and [server] is AppState.serverKey. */
fun albumRequest(p: Playlist, list: List<Track>, title: String, artist: String, server: String): PlaylistToAlbum {
    val body = PlaylistToAlbum(title.trim(), artist.trim(), list.map { it.id })
    val online = p.online?.takeIf { it.server == server } ?: return body
    return body.copy(url = online.url, pages = online.songs.map { AlbumPage(it.url, it.key?.substringAfterLast('|')?.toLongOrNull()) })
}
