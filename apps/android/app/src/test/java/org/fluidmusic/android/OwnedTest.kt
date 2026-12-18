package org.fluidmusic.android

import org.fluidmusic.android.data.OwnedIndex
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.artistKey
import org.fluidmusic.android.data.sameArtist
import org.fluidmusic.android.data.songKey
import org.fluidmusic.android.data.sourceKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the desktop app's owned.test.ts. */
class OwnedTest {
    private val lib = listOf(
        Track(1, title = "Midnight Bloom", artist = "Paper Lanterns", duration_ms = 200_000),
        Track(2, title = "Other", artist = "Someone", duration_ms = 100_000, source = "https://www.youtube.com/watch?v=abcdefghijk"),
        Track(3, title = "Jóga", artist = "Björk", duration_ms = 300_000),
    )

    @Test
    fun readsNamesWithoutTheNoise() {
        assertEquals("midnight bloom", songKey("Midnight Bloom (Official Video)"))
        assertEquals("midnight bloom", songKey("Midnight Bloom [HD] - 2011 Remaster"))
        assertEquals("midnight bloom live", songKey("Midnight Bloom (Live)"))
        assertEquals("paper lanterns", artistKey("Paper Lanterns - Topic"))
        assertTrue(sameArtist("Björk", "Bjork & Thom Yorke"))
        assertFalse(sameArtist("Air", "Airbag"))
    }

    @Test
    fun knowsAPageHoweverItIsWritten() {
        assertEquals("youtube:abcdefghijk", sourceKey("https://youtu.be/abcdefghijk"))
        assertEquals("youtube:abcdefghijk", sourceKey("https://music.youtube.com/watch?v=abcdefghijk&list=x"))
        assertEquals(sourceKey("https://soundcloud.com/a/b?in=x"), sourceKey("https://m.soundcloud.com/a/b/"))
    }

    @Test
    fun findsYourCopy() {
        val idx = OwnedIndex(lib)
        assertEquals(2L, idx.copyOf("https://youtu.be/abcdefghijk", "whatever", null)?.id)
        assertEquals(1L, idx.copyOf(null, "Paper Lanterns - Midnight Bloom (Official Video)", "Some Channel", 215_000)?.id)
        assertEquals(3L, idx.copyOf(null, "Joga", "Bjork - Topic")?.id)
        assertNull(idx.copyOf(null, "Midnight Bloom (Live)", "Paper Lanterns"))
        assertNull(idx.copyOf(null, "Midnight Bloom", "Another Band"))
        assertNull(idx.copyOf(null, "Midnight Bloom", "Paper Lanterns", 600_000))
    }
}
