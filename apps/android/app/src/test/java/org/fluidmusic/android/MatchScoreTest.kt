package org.fluidmusic.android

import org.fluidmusic.android.data.CLOSE_MATCH
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.hasWords
import org.fluidmusic.android.data.isName
import org.fluidmusic.android.data.matchScore
import org.fluidmusic.android.data.matchWords
import org.fluidmusic.android.data.tasteArtists
import org.fluidmusic.android.ui.addedSummary
import org.fluidmusic.android.ui.isSongName
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MatchScoreTest {
    @Test
    fun normalisesWords() {
        assertEquals(listOf("beyonce", "halo", "live"), matchWords("Beyoncé — Halo (Live!)"))
        assertEquals(listOf("simon", "and", "garfunkel"), matchWords("Simon & Garfunkel"))
    }

    @Test
    fun exactTitleAndArtistIsAClose() {
        assertTrue(matchScore("midnight city m83", "Midnight City", "M83") > 0.95)
        assertTrue(matchScore("Midnight City", "Midnight City (Official Video)", "M83VEVO") >= CLOSE_MATCH)
    }

    @Test
    fun oneSharedWordIsLoose() {
        assertTrue(matchScore("midnight city m83", "Midnight Rain", "Made-Up Band") < CLOSE_MATCH)
        assertEquals(0.0, matchScore("midnight city m83", "Sunrise", "Nobody"), 0.0)
    }

    @Test
    fun coversYouDidNotAskForSink() {
        val plain = matchScore("harbor lights mira vale", "Harbor Lights", "Mira Vale")
        val cover = matchScore("harbor lights mira vale", "Harbor Lights (Mira Vale cover)", "Someone")
        assertTrue(plain > cover)
        assertTrue(matchScore("harbor lights remix", "Harbor Lights (Remix)", "Mira Vale") >= CLOSE_MATCH)
    }

    @Test
    fun typosAndHalfTypedWordsAreClose() {
        for (q in listOf("harbr lights", "habror ligths", "harbor lig", "harborlights", "harbor lights mira vael", "mira vale harbor", "harbour lights")) {
            assertTrue(q, matchScore(q, "Harbor Lights", "Mira Vale") >= CLOSE_MATCH)
        }
        assertTrue(matchScore("dont look down", "Don't Look Down", "Okon") > 0.95)
        assertTrue(matchScore("mid night train", "Midnight Train", "Okon") > 0.9)
        assertEquals(0.0, matchScore("1999", "1989", "Okon"), 0.0)
        assertEquals(0.0, matchScore("sun", "Son", "Okon"), 0.0)
        assertTrue(matchScore("mira vale", "Harbor Lights", "Mira Vale") > matchScore("mira vale", "Songs like Mira Vale and more", "Someone"))
    }

    @Test
    fun knowsAWholeNameDespiteATypo() {
        assertTrue(isName("mira vael", "Mira Vale"))
        assertTrue(isName("miravale", "Mira Vale"))
        assertFalse(isName("mira", "Mira Vale"))
        assertFalse(isName("mira vale harbor", "Mira Vale"))
        assertTrue(hasWords("harbr", "Harbor Lights"))
        assertFalse(hasWords("sunrise", "Harbor Lights"))
    }

    @Test
    fun tasteIsTheArtistsYouPlayAndFollow() {
        fun t(id: Long, artist: String) = Track(id = id, title = "Song $id", artist = artist)
        val tracks = listOf(t(1, "Okon"), t(2, "Mira Vale"), t(3, "Kite"), t(4, "Kite"))
        assertEquals(listOf("Mira Vale", "Velvet Comet", "Kite", "Okon"), tasteArtists(tracks, { if (it.id == 2L) 15 else 0 }, listOf("Velvet Comet")))
        assertEquals(listOf("Mira Vale"), tasteArtists(tracks, { if (it.id == 2L) 15 else 0 }, emptyList(), 1))
    }

    @Test
    fun emptySearchScoresNothing() {
        assertEquals(0.0, matchScore("", "Anything", "Anyone"), 0.0)
        assertEquals(0.0, matchScore("the", "The", null), 0.0)
    }

    @Test
    fun songFilesAndSummary() {
        assertTrue(isSongName("Harbor Lights.FLAC"))
        assertFalse(isSongName("notes.pdf"))
        assertEquals("Added 2 songs. 1 was already there.", addedSummary(2, 1, emptyList()))
        assertEquals("Couldn't add a.pdf.", addedSummary(0, 0, listOf("a.pdf")))
        assertEquals("Nothing was added.", addedSummary(0, 0, emptyList()))
    }
}
