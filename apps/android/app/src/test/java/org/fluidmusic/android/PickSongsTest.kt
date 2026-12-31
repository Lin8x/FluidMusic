package org.fluidmusic.android

import org.fluidmusic.android.data.ArtistSong
import org.fluidmusic.android.data.CatalogueSong
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.PhoneJob
import org.fluidmusic.android.data.SongToGet
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.allToGet
import org.fluidmusic.android.data.newSongs
import org.fluidmusic.android.data.songsLine
import org.junit.Assert.assertEquals
import org.junit.Test

/** Downloading several songs, or everything by an artist. The same rules as the desktop app's. */
class PickSongsTest {
    private fun page(id: String) = "https://www.youtube.com/watch?v=" + id.padEnd(11, '0')
    private fun song(title: String, date: String, hit: ExternalHit? = null, mine: Track? = null, known: Boolean = true) = ArtistSong(
        title, title, "Harbor Lights", null, date, 200_000, mine = mine, hit = hit,
        song = if (known) CatalogueSong(title, "Harbor Lights", url = "https://www.deezer.com/track/$title") else null,
    )

    @Test
    fun takesEverythingByAnArtistYouDontHave() {
        val list = listOf(
            song("Low Tide", "2026-01-01", ExternalHit("youtube", "a", "Low Tide", "Harbor Lights", 200_000, url = page("a"))),
            song("Breakwater", "2026-01-02", ExternalHit("spotify", "b", "Breakwater", "Harbor Lights", 200_000, url = "https://open.spotify.com/track/b")),
            song("Undertow (Live)", "2026-01-03"),
            song("Mine", "2026-01-04", mine = Track(id = 1)),
            song("Free", "2026-01-05", known = false),
        )
        val all = list.allToGet(false)
        assertEquals(listOf("Undertow (Live)", "Breakwater", "Low Tide"), all.map { it.title })
        // Spotify's can't be saved, so that one is found by name.
        assertEquals(listOf(null, null, page("a")), all.map { it.url })
        assertEquals(listOf("Breakwater", "Low Tide"), list.allToGet(true).map { it.title })
    }

    @Test
    fun skipsWhatIsOnItsWay() {
        val byName = SongToGet("Breakwater", "Harbor Lights", 200_000)
        val jobs = listOf(PhoneJob("1", page("a"), false), PhoneJob("2", "", false, wanted = byName), PhoneJob("3", page("c"), false, "failed"))
        val a = SongToGet("Low Tide", "Harbor Lights", url = page("a"))
        val c = SongToGet("Undertow", "Harbor Lights", url = page("c"))
        assertEquals(listOf(c), newSongs(listOf(a, byName, c, c), jobs))
    }

    @Test
    fun saysWhatStarted() {
        assertEquals("Downloading 2 songs (1 you already have is skipped)…", songsLine(2, 1))
        assertEquals("You already have those songs", songsLine(0, 3))
        assertEquals("Those songs are already downloading", songsLine(0, 0))
    }
}
