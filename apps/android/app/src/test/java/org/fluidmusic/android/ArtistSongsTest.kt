package org.fluidmusic.android

import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.alreadyHave
import org.fluidmusic.android.data.bareTitle
import org.fluidmusic.android.data.creditable
import org.fluidmusic.android.data.isBy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the desktop app's artistSongs.test.ts. */
class ArtistSongsTest {
    @Test
    fun readsSongNamesWithoutVersionsAndAccents() {
        assertEquals("joga", bareTitle("Jóga (Live at Royal Opera)"))
        assertEquals("here comes the sun", bareTitle("Here Comes the Sun - 2019 Remaster"))
    }

    @Test
    fun keepsOnlyResultsByTheArtist() {
        assertTrue(isBy("Björk", "Bjork", "Army of Me"))
        assertTrue(isBy("Björk", "Björk & Thom Yorke", "I've Seen It All"))
        assertTrue(isBy("Björk", "Some Channel", "Björk - Hyperballad (Official Video)"))
        assertFalse(isBy("Björk", "Covers Inc", "Hyperballad (Björk cover)"))
        assertFalse(isBy("Air", "Airbag", "Song"))
    }

    @Test
    fun leavesOutSongsYouAlreadyHave() {
        val owned = listOf("Army of Me", "Jóga")
        assertTrue(alreadyHave(owned, "Army of Me (Remastered)"))
        assertTrue(alreadyHave(owned, "Joga"))
        assertFalse(alreadyHave(owned, "Hyperballad"))
    }

    @Test
    fun offersYourSongsNotByTheArtistYet() {
        val all = listOf(
            Track(1, title = "Rain", artist = "Björk", album = "Post"),
            Track(2, title = "Rain", artist = null, album = "Demos"),
            Track(3, title = "Sun", artist = "bjork"),
            Track(4, title = "Wind", artist = "Other", album = "Demos"),
        )
        assertEquals(listOf(2L, 3L, 4L), creditable(all, "Björk", "").map { it.id })
        assertEquals(listOf(2L), creditable(all, "Björk", "demos rain").map { it.id })
    }
}
