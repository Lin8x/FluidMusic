package org.fluidmusic.android

import org.fluidmusic.android.data.PhoneJob
import org.fluidmusic.android.data.SaveIs
import org.fluidmusic.android.data.SaveState
import org.fluidmusic.android.data.SaveWay
import org.fluidmusic.android.data.Suggestion
import org.fluidmusic.android.data.freeSaveState
import org.fluidmusic.android.data.saveWay
import org.fluidmusic.android.data.siteSaveState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Same expectations as the desktop app's SaveSong tests. */
class SaveSongTest {
    private val url = "https://www.youtube.com/watch?v=abcdefghijk"
    private fun song(id: String, page: String?) =
        Suggestion(id = id, title = "Low Tide", artist = "Harbor Lights", source = "X", license = "", duration_ms = 1000, page = page).toTrack()
    private fun job(state: String, video: Boolean = false, progress: Float = 0f, duplicate: Boolean = false) =
        PhoneJob(id = "a", url = "https://youtu.be/abcdefghijk", video = video, state = state, progress = progress, duplicate = duplicate)
    private fun site(vararg jobs: PhoneJob, have: Boolean = false, ready: Boolean = true, supported: Boolean = true) =
        siteSaveState(url, jobs.toList(), have, ready, supported)

    @Test
    fun knowsHowEachKindIsSaved() {
        assertEquals(SaveWay.Site("youtube", url), saveWay(song("yt-abcdefghijk", url)))
        assertEquals(SaveWay.Site("soundcloud", "https://soundcloud.com/a/b"), saveWay(song("info-soundcloud-1", "https://soundcloud.com/a/b")))
        assertEquals(SaveWay.Free("f1"), saveWay(song("f1", null)))
        assertNull(saveWay(song("info-spotify-1", "https://open.spotify.com/track/1")))
        assertNull(saveWay(song("f1", null).copy(external = null)))
    }

    @Test
    fun followsTheDownloadAndLeavesTheVideoOutOfIt() {
        assertEquals(SaveState(SaveIs.New), site())
        assertEquals(SaveState(SaveIs.New), site(job("done", video = true)))
        assertEquals("Saving 41%", site(job("running", progress = 41.6f))?.label)
        assertEquals(SaveState(SaveIs.Failed), site(job("failed")))
        assertEquals(SaveState(SaveIs.Saved), site(job("done")))
        assertEquals(SaveState(SaveIs.Have), site(job("done", duplicate = true)))
        assertEquals(SaveState(SaveIs.Have), site(have = true))
    }

    @Test
    fun pointsToSettingsWhileTheDownloaderIsOff() {
        assertEquals(SaveState(SaveIs.Off), site(ready = false))
        assertNull(site(ready = false, supported = false))
    }

    @Test
    fun freeSongsSaveStraightAway() {
        assertEquals(SaveIs.New, freeSaveState("f1", emptySet(), emptySet(), false).at)
        assertEquals(SaveIs.Saving, freeSaveState("f1", setOf("f1"), emptySet(), false).at)
        assertEquals(SaveIs.Saved, freeSaveState("f1", emptySet(), setOf("f1"), false).at)
        assertEquals(SaveIs.Have, freeSaveState("f1", emptySet(), emptySet(), true).at)
    }
}
