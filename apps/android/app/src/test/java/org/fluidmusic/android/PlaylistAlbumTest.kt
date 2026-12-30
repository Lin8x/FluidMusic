package org.fluidmusic.android

import org.fluidmusic.android.data.AlbumPage
import org.fluidmusic.android.data.ArtistRef
import org.fluidmusic.android.data.OnlineList
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.PlaylistToAlbum
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.albumArtist
import org.fluidmusic.android.data.albumRequest
import org.junit.Assert.assertEquals
import org.junit.Test

/** Same expectations as the desktop's playlistAlbum.test.ts. */
class PlaylistAlbumTest {
    private fun song(id: Long, vararg names: String) =
        Track(id, title = "Song $id", artist = names.joinToString(" & ").ifEmpty { null }, artists = names.mapIndexed { i, n -> ArtistRef(i + 1L, n) })

    @Test
    fun isByTheArtistOnEverySongOrVarious() {
        assertEquals("Mira Vale", albumArtist(listOf(song(1, "Mira Vale"), song(2, "Low Tide", "Mira Vale"))))
        assertEquals("Various Artists", albumArtist(listOf(song(1, "Mira Vale"), song(2, "Low Tide"))))
        assertEquals("Various Artists", albumArtist(listOf(song(1))))
        assertEquals("Various Artists", albumArtist(emptyList()))
    }

    @Test
    fun saysWhichOnlinePlaylistItCameFrom() {
        val url = "https://www.youtube.com/playlist?list=PLabc"
        val p = Playlist("p", "Road trip", listOf("s|2", "s|1"), OnlineList(url, "s", listOf(OnlineSong("a", key = "s|1"), OnlineSong("b"))))
        val list = listOf(song(2, "x"), song(1, "x"))
        assertEquals(
            PlaylistToAlbum("Road trip", "x", listOf(2, 1), url, listOf(AlbumPage("a", 1), AlbumPage("b"))),
            albumRequest(p, list, " Road trip ", "x", "s"),
        )
        // Downloaded on another server: only the songs.
        assertEquals(PlaylistToAlbum("Road trip", "x", listOf(2, 1)), albumRequest(p, list, "Road trip", "x", "other"))
    }
}
