package org.fluidmusic.android

import org.fluidmusic.android.data.playProblem
import org.fluidmusic.android.playback.CantPlay
import org.fluidmusic.android.playback.OnlineSongs
import org.fluidmusic.android.playback.onlineId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OnlineSongsTest {
    @Test
    fun knowsOnlineSongsByTheirAddress() {
        assertEquals("yt-abc_DEF-123", onlineId("/api/discover/stream/yt-abc_DEF-123"))
        assertEquals("yt-abc_DEF-123", onlineId("/music/api/discover/stream/yt-abc_DEF-123"))
        assertNull(onlineId("/api/tracks/4/stream"))
        assertNull(onlineId(null))
    }

    /** Same words as the desktop and iPhone apps. */
    @Test
    fun saysWhyInTheServersWords() {
        assertEquals("YouTube took too long", playProblem("yt-abc_DEF-123", 502, """{"error":"YouTube took too long"}"""))
        assertEquals("your server answered 502", playProblem("yt-abc_DEF-123", 502, "<html>"))
        assertEquals("your server needs an update to play YouTube songs", playProblem("yt-abc_DEF-123", 404, """{"error":"song not found"}"""))
        assertEquals("your server no longer has its link. Search for it again", playProblem("4f2a", 404, ""))
    }

    @Test
    fun findsTheReasonInsideThePlayersError() {
        assertEquals("no luck", OnlineSongs.why(RuntimeException(java.io.IOException(CantPlay("no luck"))), "yt-abc_DEF-123"))
        assertNull(OnlineSongs.why(RuntimeException("x"), "yt-abc_DEF-123"))
    }
}
