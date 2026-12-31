package org.fluidmusic.android.ui

import org.fluidmusic.android.data.missing
import org.fluidmusic.android.data.waiting
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.ui.res.stringResource
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.ExternalPlaylist
import org.fluidmusic.android.data.OnlinePlaylist
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.PlaylistAlbum
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.SongToGet
import org.fluidmusic.android.data.listProgress
import org.fluidmusic.android.data.playlistRequest
import org.fluidmusic.android.data.toSave
import org.fluidmusic.android.playback.Playback

// A playlist found online (YouTube, Spotify, SoundCloud), opened to see its
// songs. YouTube's play one after the other in FluidMusic's own player, with
// your own copy of the songs you already have.

fun songCount(n: Int) = "$n ${if (n == 1) "song" else "songs"}"

/** Why a playlist's songs didn't come, in words. */
fun whyNoSongs(e: Exception): String =
    if (e is ApiException && (e.status == 404 || e.status == 405)) "Your server needs an update before it can show the songs in a playlist."
    else e.message ?: "The songs didn't load."

/** Playlists read since the app opened, by library and playlist, so coming back to one doesn't ask again. */
private val opened = mutableStateMapOf<String, OnlinePlaylist>()

private fun openedKey(app: AppState, p: ExternalPlaylist) = "${app.api?.conn?.url}|${p.service}:${p.id}"

private suspend fun readList(app: AppState, p: ExternalPlaylist): OnlinePlaylist {
    val key = openedKey(app, p)
    return opened[key] ?: app.api!!.externalPlaylist(app.settings.playlistRequest(p)).also {
        Playback.discovery?.log(it.lookups)
        opened[key] = it
    }
}

/**
 * Downloads every song and makes it a playlist of yours, then says how it's
 * going. With the downloader off, it opens where to turn it on. On the
 * playlist's own [page], the album you made from it is there too.
 */
@Composable
internal fun DownloadPlaylistButton(p: ExternalPlaylist, d: Downloads, label: String, page: Boolean = false) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var busy by remember(p.url) { mutableStateOf(false) }
    if (!d.supported || !d.admin || app.inDecoy || p.service !in DOWNLOADABLE) return
    val mine = app.downloadedList(p.url)
    val at = mine?.let { listProgress(it, app.serverKey, d.jobs) }
    if (at != null && (at.live || at.have == at.total)) {
        Btn(if (at.live) "${at.have} of ${at.total}…" else "In your library") { Nav.go(Route.Playlist(mine.id)) }
        return
    }
    val album by produceState<PlaylistAlbum?>(null, app.api, p.url, page) {
        // An older server has none.
        value = if (page) runCatching { app.api?.playlistAlbum(p.url) }.getOrNull() else null
    }
    val albumId = album?.album_id
    if (albumId != null) Btn("Open your album") { Nav.go(Route.Album(albumId)) }
    Btn(if (busy) "Reading…" else if (albumId != null) "Add new songs" else label, enabled = !busy) {
        if (!d.ready) {
            app.showToast("Turn on the YouTube downloader here first, then press Download again.")
            Nav.go(Route.Settings("Services"))
            return@Btn
        }
        busy = true
        scope.launch {
            try {
                // The songs' names find the ones you already have from somewhere else.
                val got = try {
                    readList(app, p)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Your server can still read the playlist itself; this phone can't.
                    if (d.local) throw e else null
                }
                d.startPlaylist(p.url, false, p.title, got?.songs.orEmpty(), got?.let { if (it.more == true) it.count ?: (it.songs.size + 1) else null })
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.showToast(e.message ?: "That playlist didn't start")
            } finally {
                busy = false
            }
        }
    }
}

/** On a playlist downloaded from online, the songs that aren't here yet. */
@Composable
internal fun StillComing(p: Playlist) {
    val app = LocalApp.current
    val online = p.online ?: return
    if (app.active?.preview == true || app.inDecoy) return
    val d = rememberDownloads()
    val scope = rememberCoroutineScope()
    var busy by remember(p.id) { mutableStateOf(false) }
    // One brought over from another app: its songs play from YouTube, and can be saved once they're found.
    val brought = online.url.startsWith("import:") || online.songs.any { it.waiting || it.missing }
    val songs = if (brought) toSave(p) else emptyList()
    if (brought && songs.isEmpty()) return
    val at = listProgress(p, app.serverKey, d.jobs) ?: return
    val left = at.total - at.have
    if (left == 0) return
    val may = d.ready && d.admin
    val stopped = d.paused
    if (at.live) {
        Muted("${if (stopped == true) "Downloads are stopped" else "Downloading"}: ${at.have} of ${if (brought) at.have + songs.size else at.total} songs are here.")
        Spacer(Modifier.height(8.dp))
        if (d.admin && stopped != null) {
            fun act(f: suspend () -> Unit) {
                scope.launch {
                    try {
                        f()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        app.showToast(e.message ?: "That didn't work")
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(stringResource(if (stopped) R.string.bring_continue else R.string.bring_stop), primary = stopped) { act { d.pause(!stopped) } }
                if (stopped) Btn(stringResource(R.string.bring_cancelRest), danger = true) { act { d.removeAll(failed = false) } }
            }
            Spacer(Modifier.height(12.dp))
        }
        return
    }
    if (brought && !may) return
    if (!brought) Muted(if (at.have > 0) "${songCount(left)} didn't download." else "These songs play from YouTube.")
    Spacer(Modifier.height(8.dp))
    if (may) Btn(if (brought) stringResource(R.string.bring_save, songCount(songs.size)) else if (busy) "Reading…" else if (at.have > 0) "Try again" else "Download them", enabled = !busy) {
        busy = true
        scope.launch {
            try {
                val rest = online.songs.filter { it.key == null }
                if (brought) d.startSongs(songs)
                // A library on this phone downloads the songs one by one.
                else if (d.local) {
                    d.phone.startSongs(rest.map { SongToGet(it.title.orEmpty(), it.artist, it.ms, it.url) })
                    d.phone.pause(false)
                }
                else d.startPlaylist(online.url, false)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.showToast(e.message ?: "That playlist didn't start")
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun OnlinePlaylistScreen(p: ExternalPlaylist) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val downloads = rememberDownloads()
    val name = EXTERNAL_NAMES[p.service] ?: p.service
    val key = openedKey(app, p)
    val got = opened[key]
    var error by remember(key) { mutableStateOf<String?>(null) }
    var tries by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(key, tries) {
        if (opened[key] != null) return@LaunchedEffect
        error = null
        try {
            readList(app, p)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = whyNoSongs(e)
        }
    }
    val songs = got?.songs.orEmpty()
    val youtube = p.service == ServiceIds.YOUTUBE
    fun queue() = songs.map { app.owned.copyOf(it) ?: youtubeTrack(it) }
    fun play(at: Int) {
        if (Embed.playsOnYoutube(queue(), at)) return
        Playback.playTracks(queue(), at)
        if (app.owned.copyOf(songs[at]) == null) app.showToast("Getting it from YouTube. This takes a few seconds.")
    }
    Page {
        item {
            Hero(
                "Playlist on $name", got?.title ?: p.title, null,
                listOfNotNull(got?.owner ?: p.owner, (got?.count ?: p.count ?: got?.songs?.size)?.let(::songCount)).joinToString(" · "),
                { MediaArt(p.image, p.title, radius = 10.dp) },
                buttons = {
                    if (youtube) {
                        Btn("Play", primary = true, enabled = songs.isNotEmpty()) { play(0) }
                        Btn("Shuffle", enabled = songs.isNotEmpty()) { Embed.playList(queue(), null) }
                    } else if (p.embed != null) {
                        // Spotify and SoundCloud only play in their own player.
                        Btn("Play in $name's player", primary = true) {
                            Embed.play(ExternalHit(p.service, p.id, p.title, p.owner, image = p.image, url = p.url, embed = p.embed))
                        }
                    }
                    DownloadPlaylistButton(p, downloads, "Download playlist", page = true)
                    Btn("Open on $name") {
                        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(p.url))) }
                            .onFailure { app.showToast("No app here can open $name") }
                    }
                },
            )
            Spacer(Modifier.height(16.dp))
            when {
                error != null -> {
                    Muted(error!!)
                    Spacer(Modifier.height(8.dp))
                    Btn("Try again") { tries++ }
                }
                got == null -> Muted("Getting the songs…")
                songs.isEmpty() -> Muted("There are no songs in this playlist that can be played.")
            }
        }
        items(songs.size) { i -> ExtRow(songs[i], play = if (youtube) ({ play(i) }) else null) }
        if (got?.more == true) item { Muted("These are the first ${songs.size} songs. The rest are on $name.") }
    }
}
