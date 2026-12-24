package org.fluidmusic.android

import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.FollowFeed
import org.fluidmusic.android.data.FollowItem
import org.fluidmusic.android.data.FollowPrefs
import org.fluidmusic.android.data.MAX_AUTO
import org.fluidmusic.android.data.NewSong
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.checkedLine
import org.fluidmusic.android.data.followDue
import org.fluidmusic.android.data.justAdded
import org.fluidmusic.android.data.likedArtists
import org.fluidmusic.android.data.matchHit
import org.fluidmusic.android.data.mergeFeed
import org.fluidmusic.android.data.pictureIds
import org.fluidmusic.android.data.releasedLine
import org.fluidmusic.android.data.withArtist
import org.fluidmusic.android.data.withLiked
import org.fluidmusic.android.data.withoutArtist
import org.fluidmusic.android.ui.looksLikePlaylist
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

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
    fun addsArtistsYouLike() {
        fun song(artist: String) = Track(id = 0, artist = artist)
        val list = listOf("Okon", "Harbor Lights", "Mira Okafor", "Mira Okafor", "Mira Okafor", "Once Only").map(::song)
        val got = likedArtists(list, { if (it.artist == "Harbor Lights") 9 else 0 }, { it.artist == "Okon" })
        assertEquals(listOf("Harbor Lights", "Okon", "Mira Okafor"), got)
    }

    @Test
    fun neverBringsBackOneYouHid() {
        val p = FollowPrefs(artists = listOf("Okon", "Harbor Lights")).withoutArtist("okon")
        assertEquals(listOf("Harbor Lights"), p.artists)
        assertEquals(listOf("Harbor Lights", "Mira Okafor"), p.withLiked(listOf("Okon", "Mira Okafor")).artists)
        assertEquals(listOf("Harbor Lights"), p.copy(auto = false).withLiked(listOf("Mira Okafor")).artists)
        val back = p.withArtist("Okon")
        assertEquals(listOf("Harbor Lights", "Okon"), back.artists)
        assertTrue(back.hidden.isEmpty())
        assertEquals(MAX_AUTO, FollowPrefs().withLiked(List(80) { "Artist $it" }).artists.size)
    }

    @Test
    fun asksRightAwayAboutAnArtistJustAdded() {
        val p = FollowPrefs(artists = listOf("Okon", "Harbor Lights"))
        val f = FollowFeed(checked = 1, asked = listOf("okon"))
        assertEquals(listOf("Harbor Lights"), justAdded(p, f))
        assertTrue(justAdded(p.copy(every = "Only when I refresh"), f).isEmpty())
    }

    private fun rel(title: String, date: String) = NewSong("Harbor Lights", title, title, "single", date, 200_000, "deezer-1", "https://www.deezer.com/album/$title")

    private fun hit(title: String, artist: String, ms: Long = 200_000) = ExternalHit("youtube", title, title, artist, ms, url = "https://www.youtube.com/watch?v=$title")

    @Test
    fun picksTheSongItself() {
        val song = rel("Low Tide (feat. Okon)", "2026-12-18")
        val right = hit("Harbor Lights - Low Tide (Official Video)", "HarborLightsVEVO", 215_000)
        val wrong = listOf(hit("Low Tide", "Some Cover Band"), hit("Breakwater", "Harbor Lights"), hit("Low Tide (Remix)", "Harbor Lights"), hit("Low Tide", "Harbor Lights", 3_600_000))
        assertEquals(right, matchHit(song, wrong + right))
        assertEquals(null, matchHit(song, wrong))
    }

    @Test
    fun newestReleaseFirstEachOnce() {
        val today = LocalDate.of(2026, 12, 23)
        val ext = hit("Low Tide", "Harbor Lights")
        fun item(s: NewSong, key: String = s.title) = FollowItem(key, s.artist, 100, song = s)
        val old = listOf(item(rel("Low Tide", "2026-12-01")).copy(found = 5, ext = ext), item(rel("Long Gone", "2026-01-01")))
        val fresh = listOf(item(rel("Low Tide", "2026-12-01")), item(rel("Breakwater", "2026-12-18")), item(rel("Breakwater", "2026-12-18"), "twin"), FollowItem("n", "Tiny Act", 100, ext = ext))
        val got = mergeFeed(old, fresh, 100, today)
        assertEquals(listOf("Breakwater", "Low Tide", "n"), got.map { it.key })
        assertEquals(ext, got[1].ext)
        assertEquals(5L, got[1].found)
    }

    @Test
    fun saysWhenItCameOut() {
        val today = LocalDate.of(2026, 12, 23)
        assertEquals("Today", releasedLine("2026-12-24", today))
        assertEquals("Yesterday", releasedLine("2026-12-22", today))
        assertEquals("5 days ago", releasedLine("2026-12-18", today))
        assertEquals("1 week ago", releasedLine("2026-12-12", today))
        assertEquals("3 weeks ago", releasedLine("2026-12-02", today))
    }

    @Test
    fun triesEveryPictureASongHas() {
        val ext = hit("abc", "Harbor Lights").copy(image = "forgotten")
        val x = FollowItem("k", "Harbor Lights", 0, ext, song = rel("Low Tide", "2026-12-18"))
        assertEquals(listOf("deezer-1", "forgotten", "yt-abc"), x.pictureIds())
        assertEquals(listOf("yt-abc"), x.copy(song = null, ext = ext.copy(image = "yt-abc")).pictureIds())
        assertEquals(emptyList<String>(), x.copy(song = null, ext = ext.copy(service = "spotify", image = null)).pictureIds())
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
