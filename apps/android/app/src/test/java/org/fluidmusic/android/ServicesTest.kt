package org.fluidmusic.android

import org.fluidmusic.android.data.Blocked
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.OnlineAbout
import org.fluidmusic.android.data.hasAbout
import org.fluidmusic.android.data.infoTrack
import org.fluidmusic.android.data.ExternalKey
import org.fluidmusic.android.data.ExternalRequest
import org.fluidmusic.android.data.copyQuery
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.NetState
import org.fluidmusic.android.data.RadioRef
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.addedServices
import org.fluidmusic.android.data.blockedReason
import org.fluidmusic.android.data.inSearch
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.onHome
import org.fluidmusic.android.data.prefs
import org.fluidmusic.android.data.servicesToAdd
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.data.withService
import org.fluidmusic.android.ui.SongInfoRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServicesTest {
    @Test
    fun everyServiceIsOnByDefault() {
        val s = Settings()
        for (id in listOf(ServiceIds.FREE, ServiceIds.RADIO, ServiceIds.PODCASTS, ServiceIds.LYRICS, ServiceIds.DETAILS, ServiceIds.YOUTUBE)) {
            assertTrue(id, s.usable(id))
            assertTrue(id, s.inSearch(id))
            assertTrue(id, s.onHome(id))
        }
        // YouTube is on too; Spotify and SoundCloud (which need keys) wait until you add them.
        assertEquals(listOf(ServiceIds.SPOTIFY, ServiceIds.SOUNDCLOUD), s.servicesToAdd().map { it.id })
        assertEquals(true, s.externalRequest("harbor lights")?.youtube)
    }

    @Test
    fun youtubeSpotifyAndSoundcloud() {
        val yt = Settings().withService(ServiceIds.YOUTUBE) { it.copy(added = true, on = true) }
        assertEquals(ExternalRequest("harbor lights", youtube = true, limit = 30), yt.externalRequest(" harbor lights "))
        assertNull(yt.externalRequest("harbor", 12, setOf("spotify")))
        assertNull(yt.externalRequest("h"))
        // Spotify needs its client ID and secret before it's used.
        val sp = yt.withService(ServiceIds.SPOTIFY) { it.copy(added = true, on = true) }
        assertFalse(sp.usable(ServiceIds.SPOTIFY))
        assertNull(sp.externalRequest("harbor")!!.spotify)
        val keyed = sp.withService(ServiceIds.SPOTIFY) { it.copy(clientId = "id", clientSecret = "secret") }
        assertEquals(ExternalKey("id", "secret"), keyed.externalRequest("harbor")!!.spotify)
        assertNull(keyed.withService(ServiceIds.SPOTIFY) { it.copy(search = false) }.externalRequest("harbor")!!.spotify)
        val hit = ExternalHit("spotify", "abc", "Low Tide (Live) [2024]", "Harbor Lights, Mira Okafor", url = "https://open.spotify.com/track/abc")
        assertEquals("Harbor Lights Low Tide", hit.copyQuery())
    }

    @Test
    fun freeMusicAndLyricsKeepTheirOlderSwitches() {
        // Another device that only knows "discover" and "lyricsOnline" still agrees.
        val off = Settings().withService(ServiceIds.FREE) { it.copy(on = false) }.withService(ServiceIds.LYRICS) { it.copy(on = false) }
        assertFalse(off.discover)
        assertFalse(off.lyricsOnline)
        assertFalse(off.usable(ServiceIds.FREE))
        assertFalse(Settings(discover = false).usable(ServiceIds.FREE))
        assertTrue(Settings(discover = false).withService(ServiceIds.FREE) { it.copy(on = true) }.discover)
    }

    @Test
    fun searchAndHomeSwitchesAreSeparate() {
        val s = Settings().withService(ServiceIds.RADIO) { it.copy(search = false) }
        assertTrue(s.usable(ServiceIds.RADIO))
        assertFalse(s.inSearch(ServiceIds.RADIO))
        assertTrue(s.onHome(ServiceIds.RADIO))
        val off = s.withService(ServiceIds.RADIO) { it.copy(on = false) }
        assertFalse(off.onHome(ServiceIds.RADIO))
    }

    @Test
    fun removingAndAddingBack() {
        val s = Settings().withService(ServiceIds.PODCASTS) { it.copy(added = false, on = false) }
        assertFalse(s.usable(ServiceIds.PODCASTS))
        assertEquals(
            listOf(ServiceIds.PODCASTS, ServiceIds.SPOTIFY, ServiceIds.SOUNDCLOUD).sorted(),
            s.servicesToAdd().map { it.id }.sorted(),
        )
        assertFalse(s.addedServices().any { it.id == ServiceIds.PODCASTS })
        val back = s.withService(ServiceIds.PODCASTS) { it.copy(added = true, on = true) }
        assertTrue(back.usable(ServiceIds.PODCASTS))
    }

    @Test
    fun choicesSurviveSync() {
        val s = Settings().withService(ServiceIds.RADIO) { it.copy(home = false) }
        val again = json.decodeFromString(Settings.serializer(), json.encodeToString(Settings.serializer(), s))
        assertFalse(again.onHome(ServiceIds.RADIO))
        // Settings saved before Services existed still read.
        assertTrue(json.decodeFromString(Settings.serializer(), "{\"theme\":\"fluid\"}").usable(ServiceIds.RADIO))
    }

    @Test
    fun saysWhyAServiceCantAnswer() {
        assertEquals(Blocked.Decoy, blockedReason(true, true, true, false, NetState.Ok))
        assertEquals(Blocked.Off, blockedReason(false, false, true, false, NetState.Ok))
        assertEquals(Blocked.NoServer, blockedReason(false, true, false, false, NetState.Ok))
        assertEquals(Blocked.Offline, blockedReason(false, true, true, false, NetState.NoConnection))
        // The library on this phone needs this phone's internet; a server on the Wi-Fi may have its own.
        assertEquals(Blocked.Offline, blockedReason(false, true, true, true, NetState.NoInternetServer))
        assertNull(blockedReason(false, true, true, false, NetState.NoInternetServer))
        assertEquals(Blocked.ServerDown, blockedReason(false, true, true, false, NetState.ServerDown))
        assertNull(blockedReason(false, true, true, true, NetState.Ok))
    }

    @Test
    fun songInfoRows() {
        val song = Track(
            id = 3, title = "Low Tide", artist = "Harbor Lights", album = "Salt", year = 2024, track_no = 1,
            codec = "FLAC", sample_rate = 44100, bit_depth = 16, duration_ms = 215_000, gain_track = -732,
        )
        val d = SongInfoRows.details(song).toMap()
        assertEquals("Low Tide", d["Title"])
        assertEquals("Salt", d["Album"])
        assertEquals("2024", d["Year"])
        assertFalse("Genre" in d)
        val f = SongInfoRows.file(song).toMap()
        assertEquals("FLAC 16/44", f["Format"])
        assertEquals("3:35", f["Length"])
        assertEquals("-7.32 dB", f["Volume (song)"])
        val station = Track(id = -5, title = "Harbor FM", codec = "MP3", bitrate = 128, radio = RadioRef("r1", "u1", country = "Norway", tags = listOf("jazz")))
        assertEquals("Norway", SongInfoRows.details(station).toMap()["Country"])
        assertEquals("Live stream", SongInfoRows.file(station).toMap()["Format"])
        assertFalse("Length" in SongInfoRows.file(station).toMap())
    }

    @Test
    fun songInfoForASongOnline() {
        val long = "Harbor Lights - Low Tide (Live at the Pier, Extended Midnight Version) [Official Video]"
        val t = ExternalHit("youtube", "abc", long, "Harbor Lights", 213_000, url = "https://www.youtube.com/watch?v=abc").infoTrack()
        // What the search found shows right away, with the whole title.
        assertEquals(listOf("Title" to long, "Artist" to "Harbor Lights", "Length" to "3:33", "Found on" to "YouTube"), SongInfoRows.details(t))
        val d = SongInfoRows.online(t, OnlineAbout(title = long, track = "Low Tide", channel = "Pier Sessions", album = "Salt", uploaded = "2024-03-02")).toMap()
        assertEquals("Low Tide", d["Song"])
        assertEquals("Pier Sessions", d["Uploaded by"])
        assertEquals("Salt", d["Album"])
        assertFalse("Uploaded by" in SongInfoRows.online(t, OnlineAbout(channel = "Harbor Lights")).toMap())
        assertTrue(hasAbout("https://soundcloud.com/a/b"))
        assertFalse(hasAbout("https://open.spotify.com/track/x"))
        assertFalse(hasAbout(null))
    }
}
