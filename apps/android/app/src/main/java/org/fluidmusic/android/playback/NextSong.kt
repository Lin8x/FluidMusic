package org.fluidmusic.android.playback

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Discovery
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.Net
import org.fluidmusic.android.data.OwnedIndex
import org.fluidmusic.android.data.PhoneDownloader
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.SimilarRequest
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.firstNewSong
import org.fluidmusic.android.data.sourceKey
import org.fluidmusic.android.ui.Downloads
import org.fluidmusic.android.ui.ServerDownloads

/**
 * Downloads a song you don't have, by the same or a similar artist, to play
 * when the queue runs out (Settings › Playback). The same rules as the desktop
 * app's nextUp.ts: only artist names leave, through your server, and every
 * lookup is in the Privacy log.
 */
class NextSong(private val app: AppState, private val discovery: Discovery, phone: PhoneDownloader) {
    private val downloads = Downloads(app, phone)
    private val phoneJobs = phone
    private var busy = false

    private val may: Boolean get() = app.settings.nextDownload && !app.inDecoy && app.api != null && Net.internet && downloads.admin

    /**
     * Starts looking. [ready] gets the song once it's in your library, or null
     * when it didn't work. One at a time: returns false, without calling
     * [ready], when one is on its way or downloads aren't possible.
     */
    fun download(t: Track, starting: (String) -> Unit, ready: (Track?) -> Unit): Boolean {
        if (busy || !may) return false
        // Known to be off: nothing to wait for.
        if ((downloads.local || ServerDownloads.tool != null) && !downloads.ready) return false
        busy = true
        app.scope.launch {
            val song = try {
                fetch(t, starting)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            } finally {
                busy = false
            }
            ready(song)
        }
        return true
    }

    private suspend fun fetch(t: Track, starting: (String) -> Unit): Track? {
        if (!downloads.local && ServerDownloads.tool == null) ServerDownloads.load(app)
        if (!downloads.ready) return null
        val conn = app.conn
        val hit = find(t) ?: return null
        if (!may || app.conn != conn) return null
        val id = if (downloads.local) {
            phoneJobs.start(hit.url, false).id
        } else {
            val j = app.api!!.startSiteDownload(hit.url, false)
            if (j.duplicate) return null
            ServerDownloads.jobs.add(0, j)
            j.id
        }
        starting(hit.title)
        return arrival(id, hit.url)
    }

    /** A song you don't have by the artist, or else by one that sounds like them. */
    private suspend fun find(t: Track): ExternalHit? {
        val api = app.api ?: return null
        val artist = t.artistNames.firstOrNull() ?: return null
        val mine = OwnedIndex(app.visibleTracks)
        val tried = downloads.jobs.map { sourceKey(it.url) }.toSet()
        suspend fun look(name: String): ExternalHit? {
            val req = app.settings.externalRequest(name, 20, setOf(ServiceIds.YOUTUBE)) ?: return null
            val r = quietly { api.externalSearch(req) } ?: return null
            discovery.log(r.lookups)
            return firstNewSong(name, r.results) { sourceKey(it.url) in tried || mine.copyOf(it) != null }
        }
        look(artist)?.let { return it }
        if (app.settings.externalRequest(artist, 1, setOf(ServiceIds.YOUTUBE)) == null) return null
        val similar = quietly { api.externalSimilar(SimilarRequest(listOf(artist), listOf(artist))) } ?: return null
        discovery.log(similar.lookups)
        for (x in similar.artists.take(3)) look(x.name)?.let { return it }
        return null
    }

    private suspend fun <T> quietly(f: suspend () -> T): T? = try {
        f()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Waits for the download to be a song in the library: null if it fails, is stopped or takes too long. */
    private suspend fun arrival(id: String, url: String): Track? {
        val key = sourceKey(url)
        var done = 0
        repeat(450) {
            delay(2000)
            if (!downloads.local) ServerDownloads.load(app)
            app.visibleTracks.firstOrNull { it.source != null && sourceKey(it.source) == key }?.let { return it }
            // The server didn't answer this time: ask again.
            if (!downloads.local && ServerDownloads.tool == null) return@repeat
            val job = downloads.jobs.firstOrNull { it.id == id } ?: return null
            if (job.state == "failed" || job.duplicate) return null
            // Done, but the library hasn't listed it yet: give it a moment.
            if (job.state == "done") {
                if (done == 3) app.refreshLibrary()
                if (++done > 30) return null
            }
        }
        return null
    }
}
