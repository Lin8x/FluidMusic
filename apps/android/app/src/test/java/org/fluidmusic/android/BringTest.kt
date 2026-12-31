package org.fluidmusic.android

import kotlinx.serialization.json.Json
import org.fluidmusic.android.data.Clock
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.FoundSongs
import org.fluidmusic.android.data.ImportItem
import org.fluidmusic.android.data.ImportPlaylist
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.OnlineList
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.OwnPlayer
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.RISKS_VERSION
import org.fluidmusic.android.data.RisksAccepted
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.Suggestion
import org.fluidmusic.android.data.addImport
import org.fluidmusic.android.data.encodePart
import org.fluidmusic.android.data.missing
import org.fluidmusic.android.data.onlineSong
import org.fluidmusic.android.data.pageOf
import org.fluidmusic.android.data.playerOf
import org.fluidmusic.android.data.risksAccepted
import org.fluidmusic.android.data.rowsOf
import org.fluidmusic.android.data.settle
import org.fluidmusic.android.data.stamp
import org.fluidmusic.android.data.undoImport
import org.fluidmusic.android.data.waiting
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same expectations as the desktop's bring.test.ts. */
class BringTest {
    private val json = Json { ignoreUnknownKeys = true }
    private fun yt(id: String) = "https://www.youtube.com/watch?v=$id"
    private fun item(title: String, id: Long? = null, url: String? = null) = ImportItem(title, "Mira", url = url, track_id = id)
    private fun hit(id: String) = ExternalHit("youtube", id, "Found", "Them", 1000, url = yt(id))
    private var n = 0
    private fun add(d: ProfileData, r: ImportResult, from: String? = null) = addImport(d, r, "s", from, "Liked") { "id${n++}" }

    private val road = ImportResult("CSV", listOf(ImportPlaylist("Road", listOf(item("Glass", 7), item("Tide"), item("Neon", url = yt("abc_DEF-123"))))))

    @Test
    fun keepsEverySong() {
        val got = add(ProfileData(), road)
        val p = got.data.playlists.single()
        assertEquals(1, got.playlists)
        assertEquals(3, got.songs)
        assertEquals(p.id, got.open)
        assertEquals(listOf("s|7"), p.tracks)
        assertEquals(listOf(false, true, false), p.online!!.songs.map { it.waiting })
        // It goes through stamping like any change, so it syncs.
        assertEquals(50.0, stamp(Clock(), ProfileData(), got.data, 50.0).playlists[p.id]!!, 0.0)
    }

    @Test
    fun addsOnlyWhatsNewTheSecondTime() {
        val once = add(ProfileData(), road).data
        val p = once.playlists[0]
        // Its songs were found meanwhile.
        val found = once.copy(playlists = listOf(p.copy(online = p.online!!.copy(songs = p.online!!.songs.map { if (it.waiting) settle(it, hit("tide_-tide1")) else it }))))
        val more = ImportResult("CSV", listOf(ImportPlaylist("Road", road.playlists[0].items + item("Extra"))))
        val twice = add(found, more).data.playlists.single()
        assertEquals(listOf(null, "Tide", "Neon", "Extra"), twice.online!!.songs.map { it.title })
        assertEquals(listOf("s|7"), twice.tracks)
        assertEquals(found, undoImport(add(found, more).data, found, false))
    }

    @Test
    fun keepsTwoSongsWithoutAPageApart() {
        val p = add(ProfileData(), ImportResult("CSV", listOf(ImportPlaylist("A", listOf(item("One"))), ImportPlaylist("B", listOf(item("Two")))))).data.playlists
        assertEquals(listOf("A", "B"), p.map { it.name })
    }

    @Test
    fun likesTheSongsYouHave() {
        val r = ImportResult("Spotify", likes = listOf(item("Glass", 7), item("Tide")))
        val before = ProfileData(likes = listOf("s|1"))
        val d = add(before, r).data
        assertEquals(listOf("s|7", "s|1"), d.likes)
        assertEquals("Liked", d.playlists.single().name)
        assertEquals(2, d.playlists.single().online!!.songs.size)
        assertEquals(before, undoImport(d, before, true))
    }

    @Test
    fun playsAServicesPlaylistInItsOwnPlayer() {
        val sc = "https://w.soundcloud.com/player/?url=" + encodePart("https://soundcloud.com/a/sets/b")
        assertEquals("https://soundcloud.com/a/sets/b", pageOf(sc))
        val r = ImportResult("Spotify", listOf(ImportPlaylist("Mix", player = "https://open.spotify.com/embed/playlist/37i9")))
        val p = add(ProfileData(), r, "https://open.spotify.com/playlist/37i9?si=x").data.playlists.single()
        assertEquals(OwnPlayer("spotify", "https://open.spotify.com/embed/playlist/37i9"), playerOf(p))
        assertNull(playerOf(Playlist("x", "x", online = OnlineList("https://evil.example/playlist/1", "s"))))
        assertNull(playerOf(Playlist("x", "x", online = OnlineList("import:x", "s"))))
    }

    @Test
    fun songsAreWaitingThenFoundOrMissing() {
        val s = onlineSong(item("Tide"), "s")
        assertEquals(OnlineSong(yt("abc_DEF-123"), "Tide", "Mira", 1000), settle(s, hit("abc_DEF-123")))
        val none = settle(s, null)
        assertTrue(none.missing && !none.waiting)
        // Google Takeout knows only the video.
        val bare = onlineSong(ImportItem("", url = yt("abc_DEF-123")), "s")
        assertTrue(bare.waiting)
        assertEquals("Found", settle(bare, hit("abc_DEF-123")).title)
    }

    @Test
    fun songsFromYoutubeStandInThePlaylistsOrder() {
        val songs = listOf(OnlineSong(yt("aaaaaaaaaaa"), "A"), OnlineSong("x:1", key = "s|1"), OnlineSong(yt("bbbbbbbbbbb"), "B"), OnlineSong("find:C", "C"), OnlineSong("x:2", key = "s|2"))
        val p = Playlist("p", "Road", listOf("s|1", "s|2", "s|mine"), OnlineList("import:road", "s", songs))
        fun track(t: String) = Suggestion(id = t, title = t, artist = "", source = "", license = "").toTrack()
        val rows = rowsOf(p, mapOf("s|1" to track("T1"), "s|2" to track("T2"))::get) { s, _ -> track(s.title!!) }
        assertEquals(listOf("A", "T1", "B", "T2"), rows.map { it.t.title })
        assertEquals(listOf(null, 0, null, 1), rows.map { it.at })
    }

    @Test
    fun writesNamesLikeTheOtherApps() {
        // What encodeURIComponent makes of it.
        assertEquals("don't%20(stop)!%20~*%2F%C3%A9%2B", encodePart("don't (stop)! ~*/é+"))
    }

    @Test
    fun theRisksAreAcceptedOnce() {
        assertFalse(Settings().risksAccepted)
        assertTrue(Settings(importAccepted = RisksAccepted(RISKS_VERSION, 1)).risksAccepted)
        // As the desktop app writes it.
        assertTrue(json.decodeFromString(Settings.serializer(), """{"importAccepted":{"v":1,"at":1767139200000}}""").risksAccepted)
    }

    @Test
    fun readsTheServersAnswers() {
        val r = json.decodeFromString(ImportResult.serializer(), """{"format":"csv","playlists":[{"name":"Road","items":[{"title":"Glass","artist":"Mira","album":null,"url":null,"ms":1000,"track_id":4,"how":"exact"}],"player":null}],"likes":[]}""")
        assertEquals(4L, r.playlists[0].items[0].track_id)
        val f = json.decodeFromString(FoundSongs.serializer(), """{"songs":[null,{"service":"youtube","id":"x","title":"T","artist":null,"duration_ms":null,"image":null,"url":"u","embed":null}],"lookups":[]}""")
        assertNull(f.songs[0])
        assertEquals("T", f.songs[1]!!.title)
    }
}
