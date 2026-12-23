package org.fluidmusic.android

import org.fluidmusic.android.data.HistoryEntry
import org.fluidmusic.android.data.ListenTracker
import org.fluidmusic.android.data.ListeningStyle
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.SyncedData
import org.fluidmusic.android.data.SyncedProfile
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.addEntry
import org.fluidmusic.android.data.buildRewind
import org.fluidmusic.android.data.countsAsPlay
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.merge
import org.fluidmusic.android.data.mergeHistory
import org.fluidmusic.android.data.rewindYears
import org.fluidmusic.android.data.setPlayed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneOffset

class HistoryTest {
    private val utc = ZoneOffset.UTC
    private fun at(y: Int, mo: Int, d: Int, h: Int) = LocalDateTime.of(y, mo, d, h, 0).toInstant(utc).toEpochMilli()
    private fun e(id: String, at: Long, ms: Long = 180_000, track: Long? = 1, title: String = "Harbor Lights", artist: String = "Mira Vale", album: String? = "Tidal") =
        HistoryEntry(id, track, title, artist, album, at, ms)

    @Test
    fun aPlayCountsAfterThirtySecondsOrHalfTheSong() {
        assertTrue(countsAsPlay(30.0, 300.0))
        assertTrue(countsAsPlay(20.0, 40.0))
        assertTrue(!countsAsPlay(29.0, 300.0))
    }

    @Test
    fun mergeKeepsTheLongerPlayAndHonoursDeletes() {
        val a = listOf(e("a", 1000, 40_000), e("b", 2000))
        val b = listOf(e("a", 1000, 90_000), e("c", 3000))
        val (m, cleared) = mergeHistory(a, b, 0, 1500)
        assertEquals(1500L, cleared)
        assertEquals(listOf("c", "b"), m.map { it.id })
        val (all, _) = mergeHistory(a, b, 0, 0)
        assertEquals(90_000L, all.first { it.id == "a" }.ms_played)
        assertEquals(listOf("c", "b", "a"), all.map { it.id })
    }

    @Test
    fun syncCarriesHistoryBothWays() {
        val p = SyncedProfile("Sam", "#5E5CE6", null, 0.0)
        val phone = SyncedData(profile = p, history = listOf(e("p", 5000)))
        val desk = SyncedData(profile = p, history = listOf(e("d", 6000)), history_cleared_at = 10)
        val m = merge(phone, desk)
        assertEquals(listOf("d", "p"), m.history!!.map { it.id })
        assertEquals(10L, m.history_cleared_at)
        // The desktop app's JSON reads straight in.
        val fromDesk = """{"v":1,"settings":{},"likes":[],"playlists":[],"history":[{"id":"x","track_id":null,"title":"Ep","artist":null,"album":null,"at":7,"ms_played":31000}],"history_cleared_at":0}"""
        val d = json.decodeFromString(ProfileData.serializer(), fromDesk)
        assertEquals(31_000L, d.history!!.single().ms_played)
        assertNull(d.history!!.single().track_id)
    }

    @Test
    fun addAndGrow() {
        val l = addEntry(null, e("a", 10, 30_000))
        assertNull(addEntry(l, e("old", 5), clearedAt = 6).find { it.id == "old" })
        assertEquals(60_000L, setPlayed(l, "a", 60_000)!!.single().ms_played)
        assertNull(setPlayed(l, "a", 10_000))
    }

    @Test
    fun trackerCountsOnlyTimeListened() {
        var counted = 0
        var saved = 0L
        val t = ListenTracker(now = { 1L }, counted = { _, _, _ -> counted++; "id" }, played = { _, ms -> saved = ms })
        t.start(Track(id = 1, duration_ms = 200_000))
        var pos = 0.0
        t.progress(pos, 200.0)
        repeat(100) { pos += .25; t.progress(pos, 200.0) } // 25 s
        t.progress(150.0, 200.0) // a seek ahead doesn't count
        assertEquals(0, counted)
        pos = 150.0
        repeat(19) { pos += .25; t.progress(pos, 200.0) } // 29.75 s
        assertEquals(0, counted)
        pos += .25
        t.progress(pos, 200.0)
        assertEquals(1, counted)
        t.end()
        assertEquals(30_000L, saved)
    }

    @Test
    fun rewindAddsUpTheYear() {
        val h = listOf(
            e("1", at(2026, 3, 2, 23), 120_000),
            e("2", at(2026, 3, 3, 22), 120_000),
            e("3", at(2026, 7, 1, 9), 60_000, track = 2, title = "Paper Moons", artist = "Juniper", album = null),
            e("4", at(2025, 12, 31, 12), 60_000),
        )
        assertEquals(listOf(2026, 2025), rewindYears(h, utc))
        val r = buildRewind(h, 2026, { if (it == 1L) "Dream Pop, Indie" else null }, zone = utc)
        assertEquals(3, r.plays)
        assertEquals(5, r.minutes)
        assertEquals(2, r.songs)
        assertEquals("Harbor Lights", r.topSongs.first().title)
        assertEquals("Mira Vale", r.topArtists.first().name)
        assertEquals("Tidal", r.topAlbums.single().name)
        assertEquals("Dream Pop", r.topGenres.single().name)
        assertEquals(2, r.peakMonth)
        assertEquals(ListeningStyle.Night, r.style)
        assertEquals(4, r.months[2])
    }

    @Test
    fun rewindCountsAPlayForEveryArtist() {
        val h = listOf(e("1", at(2026, 3, 2, 23), 120_000), e("2", at(2026, 3, 3, 22), 120_000, track = 2))
        val r = buildRewind(h, 2026, zone = utc, artistsOf = { if (it == 1L) listOf("Jamie Paige", "Tobuscus") else listOf("Jamie Paige") })
        assertEquals(listOf("Jamie Paige" to 2, "Tobuscus" to 1), r.topArtists.map { it.name to it.plays })
        assertEquals("Jamie Paige", r.topAlbums.single().artist)
    }
}
