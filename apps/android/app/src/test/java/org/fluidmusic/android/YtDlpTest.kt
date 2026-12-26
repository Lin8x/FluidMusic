package org.fluidmusic.android

import org.fluidmusic.android.data.Found
import org.fluidmusic.android.data.PhoneDownloader
import org.fluidmusic.android.data.YtDlp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class YtDlpTest {
    @Test
    fun findsTheSum() {
        val good = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        val sums = "aaaa  yt-dlp_linux\n$good  yt-dlp\nfedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210 *yt-dlp.exe\n"
        assertEquals(good, YtDlp.sumFor(sums, "yt-dlp"))
        assertTrue(YtDlp.sumFor(sums, "yt-dlp.exe") != null)
        assertNull(YtDlp.sumFor(sums, "yt-dlp_linux"))
        assertNull(YtDlp.sumFor(sums, "yt-dlp_macos"))
    }

    @Test
    fun readsTheTagAndOrder() {
        assertEquals("2026.10.21", YtDlp.tagOf("https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.21"))
        assertNull(YtDlp.tagOf("https://github.com/yt-dlp/yt-dlp/releases"))
        assertNull(YtDlp.tagOf("https://x/tag/../../evil"))
        assertTrue(YtDlp.newer("2026.10.21.1", "2026.10.21"))
        assertTrue(YtDlp.newer("2026.10.21", "2026.9.30"))
        assertFalse(YtDlp.newer("2026.10.21", "2026.10.21"))
    }

    @Test
    fun onlyWebLinks() {
        assertTrue(YtDlp.isLink(" https://www.youtube.com/watch?v=abc "))
        assertFalse(YtDlp.isLink("file:///etc/passwd"))
        assertFalse(YtDlp.isLink("daft punk"))
    }

    @Test
    fun songTitleAndArtist() {
        assertEquals("One More Time" to "Daft Punk", YtDlp.titleArtist(Found(title = "Daft Punk - One More Time", uploader = "Daft Punk - Topic")))
        assertEquals("Song" to "Band", YtDlp.titleArtist(Found(title = "Song (Official Video)", track = "Song", artist = "Band")))
        // The channel is the artist; someone else's name in the title stays.
        assertEquals("Daft Punk - Around the World" to "Some Uploader", YtDlp.titleArtist(Found(title = "Daft Punk - Around the World", uploader = "Some Uploader")))
        assertEquals("AC_DC_ Live_", YtDlp.safeName("AC/DC: Live?", "x"))
        assertEquals("Song", YtDlp.safeName("  ..  ", "Song"))
    }

    @Test
    fun plainErrors() {
        assertEquals("yt-dlp doesn't know that site", PhoneDownloader.friendly("ERROR: Unsupported URL: https://x"))
        assertEquals("That's protected (DRM), so it can't be downloaded", PhoneDownloader.friendly("ERROR: This video is DRM protected"))
    }

    @Test
    fun explainsTheBotCheck() {
        val e = "ERROR: [youtube] abc: Sign in to confirm you're not a bot."
        assertTrue(PhoneDownloader.isBotCheck(e))
        assertTrue(PhoneDownloader.friendly(e).startsWith("YouTube wants to check"))
        assertFalse(PhoneDownloader.isBotCheck("ERROR: Private video. Sign in if you've been granted access"))
    }

    @Test
    fun onlyVideoIds() {
        assertTrue(YtDlp.isVideoId("abc_DEF-123"))
        assertFalse(YtDlp.isVideoId("../../etc/x"))
        assertFalse(YtDlp.isVideoId("abc"))
    }

    @Test
    fun tidiesTemporarySounds() {
        val dir = java.nio.file.Files.createTempDirectory("listen").toFile()
        val now = System.currentTimeMillis()
        listOf("old" to 7 * 3600_000L, "a" to 3000L, "b" to 2000L, "c" to 1000L).forEach { (n, age) ->
            java.io.File(dir, "$n.m4a").apply { writeText("x") }.setLastModified(now - age)
        }
        PhoneDownloader.tidyListen(dir, now, max = 2)
        assertEquals(setOf("b.m4a", "c.m4a"), dir.list()!!.toSet())
        dir.deleteRecursively()
    }
}
