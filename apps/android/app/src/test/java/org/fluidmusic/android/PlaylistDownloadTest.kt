package org.fluidmusic.android

import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.ListProgress
import org.fluidmusic.android.data.OnlineList
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.PhoneJob
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.fillPlaylist
import org.fluidmusic.android.data.listKey
import org.fluidmusic.android.data.listProgress
import org.fluidmusic.android.data.moreSongs
import org.fluidmusic.android.data.songsToGet
import org.fluidmusic.android.data.startedLine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same expectations as the desktop's playlistDownload.test.ts. */
class PlaylistDownloadTest {
    private fun page(id: String) = "https://www.youtube.com/watch?v=" + id.padEnd(11, '0')
    private fun list(tracks: List<String>, songs: List<OnlineSong>) =
        Playlist("p", "Road trip", tracks, OnlineList("https://www.youtube.com/playlist?list=PLabc", "s", songs))

    @Test
    fun knowsAPlaylistByItsId() {
        assertEquals(listKey("https://www.youtube.com/playlist?list=PLabc"), listKey("https://music.youtube.com/playlist?list=PLabc&si=x"))
        assertNotEquals(listKey("https://www.youtube.com/playlist?list=PLabc"), listKey("https://www.youtube.com/playlist?list=PLxyz"))
        assertEquals("soundcloud.com/someone/sets/road-trip", listKey("https://soundcloud.com/someone/sets/road-trip?x=1"))
        assertNull(listKey("nope"))
    }

    @Test
    fun keepsThePlaylistOrder() {
        fun here(vararg ids: String): (OnlineSong) -> String? = { s -> ids.firstOrNull { page(it) == s.url }?.let { "s|$it" } }
        val one = fillPlaylist(list(emptyList(), listOf("a", "b", "c").map { OnlineSong(page(it)) }), here("b"))
        assertEquals(listOf("s|b"), one.tracks)
        val two = fillPlaylist(one, here("b", "c"))
        assertEquals(listOf("s|b", "s|c"), two.tracks)
        val all = fillPlaylist(two, here("a", "b", "c"))
        assertEquals(listOf("s|a", "s|b", "s|c"), all.tracks)
        assertTrue(all.online!!.songs.all { it.key != null })
        assertSame(all, fillPlaylist(all, here("a", "b", "c")))
    }

    @Test
    fun leavesOutASongYouTookOut() {
        val p = list(listOf("s|mine", "s|b"), listOf(OnlineSong(page("a"), key = "s|a"), OnlineSong(page("b"), key = "s|b"), OnlineSong(page("c"))))
        assertEquals(listOf("s|mine", "s|b", "s|c"), fillPlaylist(p) { "s|c" }.tracks)
    }

    @Test
    fun looksForNamesAndAddsOnlyNewSongs() {
        val hit = ExternalHit("youtube", "a0000000000", "New Song", "Someone", 1000, url = page("a"))
        assertEquals(listOf(OnlineSong(page("a"), "New Song", "Someone", 1000), OnlineSong(page("b"))), songsToGet(listOf(page("a"), page("b")), listOf(hit)))
        val old = listOf(OnlineSong(page("a"), key = "s|a"))
        assertEquals(old + OnlineSong(page("b")), moreSongs(old, listOf(OnlineSong(page("a")), OnlineSong(page("b")))))
    }

    @Test
    fun saysHowItIsGoing() {
        val p = list(listOf("s|a"), listOf(OnlineSong(page("a"), key = "s|a"), OnlineSong(page("b"))))
        assertEquals(ListProgress(1, 2, true), listProgress(p, "s", listOf(PhoneJob("1", page("b"), false))))
        assertEquals(ListProgress(1, 2, false), listProgress(p, "s", listOf(PhoneJob("1", page("b"), false, state = "failed"))))
        assertNull(listProgress(p, "other", emptyList()))
        assertEquals("Downloading 14 songs from “Road trip”…", startedLine("Road trip", 14, 0, null))
        assertEquals("Downloading 1 song from “Road trip” (13 you already have are skipped)…", startedLine("Road trip", 14, 13, 14))
        assertEquals("Downloading 500 songs from “Road trip”, from its first 500…", startedLine("Road trip", 500, 0, 812))
        assertEquals("You already have every song in “Road trip”", startedLine("Road trip", 14, 14, null))
    }
}
