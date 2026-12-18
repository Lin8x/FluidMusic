package org.fluidmusic.android

import org.fluidmusic.android.data.FollowPrefs
import org.fluidmusic.android.data.checkedLine
import org.fluidmusic.android.data.followDue
import org.fluidmusic.android.ui.looksLikePlaylist
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the desktop app's following.test.ts and siteDownloads.test.ts. */
class FollowingTest {
    @Test
    fun looksNowAndThenNeverOnEveryOpen() {
        val p = FollowPrefs(artists = listOf("Paper Lanterns"))
        val now = 10 * 86_400_000L
        assertTrue(followDue(now, 0, p))
        assertFalse(followDue(now, now - 3_600_000L, p))
        assertTrue(followDue(now, now - 25 * 3_600_000L, p))
        assertFalse(followDue(now, 0, p.copy(every = "Only when I refresh")))
        assertFalse(followDue(now, 0, p.copy(artists = emptyList())))
    }

    @Test
    fun saysWhenItLastLooked() {
        assertEquals("Not checked yet", checkedLine(1000, 0))
        assertEquals("Checked 3 hours ago", checkedLine(3 * 3_600_000L, 1))
    }

    @Test
    fun knowsAPlaylistFromASong() {
        assertTrue(looksLikePlaylist("https://www.youtube.com/playlist?list=PLabc"))
        assertTrue(looksLikePlaylist("https://www.youtube.com/watch?v=abcdefghijk&list=PLabc"))
        assertFalse(looksLikePlaylist("https://www.youtube.com/watch?v=abcdefghijk"))
        assertTrue(looksLikePlaylist("https://soundcloud.com/someone/sets/road-trip"))
        assertTrue(looksLikePlaylist("https://someone.bandcamp.com/album/first"))
        assertFalse(looksLikePlaylist("not a link"))
    }
}
