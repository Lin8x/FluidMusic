package org.fluidmusic.android

import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.firstNewSong
import org.fluidmusic.android.data.goOnWith
import org.fluidmusic.android.data.orderWith
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same cases as the desktop app's nextUp.test.ts and queue.test.ts. */
class NextUpTest {
    private fun song(id: Long, artist: String = "Harbor Lights", genre: String = "Indie") =
        Track(id = id, title = "Song $id", artist = artist, genre = genre, duration_ms = 200_000)

    private fun hit(id: String, title: String, artist: String = "Harbor Lights", ms: Long = 200_000) =
        ExternalHit(service = "youtube", id = id, title = title, artist = artist, duration_ms = ms, url = "https://www.youtube.com/watch?v=$id")

    @Test
    fun startsWithSimilarSongsFromItsPlaylists() {
        val list = listOf(song(1), song(2, "Someone", "Jazz"), song(3, "Someone", "Jazz"), song(4), song(5), song(6, "Other", "indie, rock"))
        assertEquals(listOf(5L, 4L, 6L, 3L, 2L), goOnWith(list[0], list, { it.id in setOf(1L, 3L, 5L) }, { it }).map { it.id })
    }

    @Test
    fun picksANewSongByTheArtist() {
        val hits = listOf(hit("a", "Full Album", ms = 3_600_000), hit("b", "Their Song", "Nobody"), hit("c", "Had It"), hit("d", "Brand New"))
        assertEquals("d", firstNewSong("Harbor Lights", hits) { it.id == "c" }?.id)
        assertNull(firstNewSong("Someone Else", hits) { false })
    }

    @Test
    fun putsASongInThePlayOrder() {
        // Shuffled 2, 0, 1 with 0 playing: a song put in the list at 1 plays after it.
        assertEquals(listOf(3, 0, 1, 2), orderWith(listOf(2, 0, 1), at = 1, pos = 2))
        // Before the one playing (Back): put at 0, plays just ahead of it.
        assertEquals(listOf(3, 0, 1, 2), orderWith(listOf(2, 0, 1), at = 0, pos = 1))
    }
}
