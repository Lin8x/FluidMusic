package org.fluidmusic.android

import org.fluidmusic.android.data.CLOSE_MATCH
import org.fluidmusic.android.data.matchScore
import org.fluidmusic.android.data.matchWords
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
