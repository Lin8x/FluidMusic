package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.DownloadTool
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.PhoneDownloader
import org.fluidmusic.android.data.SONGS_MAX
import org.fluidmusic.android.data.SongToGet
import org.fluidmusic.android.data.foldText
import org.fluidmusic.android.data.newSongs
import org.fluidmusic.android.data.songsLine
import org.fluidmusic.android.data.songsToGet
import org.fluidmusic.android.data.startedLine
import org.fluidmusic.android.data.PhoneJob
import org.fluidmusic.android.data.YtDlp
import org.fluidmusic.android.data.pendingJobs
import org.fluidmusic.android.data.wordsOf
import org.fluidmusic.android.playback.Playback

// Downloads from YouTube, SoundCloud and other sites, the same on every
// screen: run by your server when it can (it runs yt-dlp itself), or on this
// phone when your library is on this phone (data/Downloader.kt).

/** Services whose results can be downloaded (Spotify is DRM-protected). */
val DOWNLOADABLE = setOf("youtube", "soundcloud")

/** What you agree to before downloads turn on. */
const val DOWNLOAD_NOTE =
    "Only download what you have the right to keep: your own uploads, free and Creative Commons music, or songs the artist lets you download. " +
        "Downloading from YouTube, SoundCloud and other sites can be against their terms, and in some countries against copyright law, and you are responsible for what you download. " +
        "Protected (DRM) music, such as Spotify's, can't be downloaded."

/** yt-dlp on your server, and its downloads. */
object ServerDownloads {
    var tool by mutableStateOf<DownloadTool?>(null)
    val jobs = mutableStateListOf<PhoneJob>()
    /** They're stopped for now. Null on a server that can't do that. */
    var paused by mutableStateOf<Boolean?>(null)

    suspend fun load(app: AppState) {
        val api = app.api ?: return
        val r = runCatching { api.siteDownloads() }.getOrNull()
        tool = r?.tool
        paused = r?.paused
        val before = jobs.filter { it.state == "running" || it.state == "queued" }.map { it.id }.toSet()
        jobs.clear()
        if (r != null) jobs.addAll(r.jobs)
        // Each song shows up as it finishes, not once the whole playlist has.
        if (jobs.any { it.state == "done" && it.id in before }) app.refreshLibrary()
    }
}

/** Where downloads run for the library that's open, as one view. */
class Downloads(val app: AppState, val phone: PhoneDownloader) {
    val local get() = app.conn?.local == true
    val admin get() = local || app.me?.role == "admin"
    val supported get() = local || ServerDownloads.tool?.supported == true
    val on get() = if (local) phone.on else ServerDownloads.tool?.on == true
    val ready get() = if (local) phone.ready else ServerDownloads.tool?.ready == true
    val busy get() = if (local) phone.busy else ServerDownloads.tool?.installing == true
    val version get() = if (local) phone.version else ServerDownloads.tool?.version
    val checked get() = if (local) phone.checked else ServerDownloads.tool?.checked ?: 0
    val error get() = if (local) phone.error else ServerDownloads.tool?.error
    /** Videos above 360p (the phone joins picture and sound itself). */
    val hd get() = local || ServerDownloads.tool?.ffmpeg == true
    val jobs: List<PhoneJob> get() = if (local) phone.jobs else ServerDownloads.jobs

    val paused: Boolean? get() = if (local) phone.paused else ServerDownloads.paused

    /** Stops the downloads for now, or goes on with them. */
    suspend fun pause(on: Boolean) {
        if (local) return phone.pause(on)
        app.api!!.pauseSiteDownloads(on)
        ServerDownloads.paused = on
    }

    /** Asking for a download means go: the stopped ones go on too. */
    private suspend fun unpause() {
        if (paused == true) runCatching { pause(false) }
    }

    /** Starts every failed download again. */
    suspend fun retryAll() {
        if (local) return phone.retryAll()
        app.api!!.retrySiteDownloads()
        unpause()
        ServerDownloads.load(app)
    }

    suspend fun setOn(want: Boolean) {
        if (local) phone.setOn(want) else ServerDownloads.tool = app.api!!.setDownloadTool(on = want)
    }

    suspend fun update() {
        if (local) phone.install() else ServerDownloads.tool = app.api!!.setDownloadTool(update = true)
    }

    suspend fun start(url: String, video: Boolean) {
        if (local) {
            phone.start(url, video)
            unpause()
        } else {
            val j = app.api!!.startSiteDownload(url.trim(), video)
            ServerDownloads.jobs.add(0, j)
            unpause()
            if (j.duplicate) return app.showToast("You already have “${j.title ?: "this song"}”, so it wasn't downloaded again")
        }
        app.showToast(if (video) "Downloading the video…" else "Downloading the song…")
    }

    /** Stops a download that hasn't finished, or takes a failed one off the list. */
    suspend fun remove(j: PhoneJob) {
        if (local) {
            phone.remove(j)
        } else {
            app.api!!.removeSiteDownload(j.id)
            ServerDownloads.jobs.removeAll { it.id == j.id }
        }
        if (j.state != "failed") app.showToast("“${j.name}” won't be downloaded")
    }

    /** Stops every download still to come, or clears the failed ones. */
    suspend fun removeAll(failed: Boolean) {
        val gone = jobs.filter { if (failed) it.state == "failed" else it.state == "queued" || it.state == "running" }
        if (local) {
            phone.removeAll(gone)
        } else {
            app.api!!.removeSiteDownloads(failed)
            val ids = gone.map { it.id }.toSet()
            ServerDownloads.jobs.removeAll { it.id in ids }
        }
        if (!failed) app.showToast("Took them off the list")
    }

    /** Starts a failed download again, in place of the failed one. */
    suspend fun retry(j: PhoneJob) {
        val w = j.wanted
        if (w != null && j.url.isEmpty()) startSongs(listOf(w)) else start(j.url, j.video)
        remove(j)
    }

    /** Downloads several songs, one after the other. The ones without a page are found by name when their turn comes. */
    suspend fun startSongs(songs: List<SongToGet>) {
        if (local) {
            val new = songs.filter { app.owned.copyOf(it.url, it.title, it.artist, it.ms) == null }
            val go = newSongs(new, phone.jobs)
            phone.startSongs(go)
            unpause()
            return app.showToast(songsLine(go.size, songs.size - new.size))
        }
        var count = 0
        var already = 0
        try {
            for (some in songs.chunked(SONGS_MAX)) {
                val r = app.api!!.startSongsDownload(some)
                Playback.discovery?.log(r.lookups)
                // The newest first, as the server lists them.
                ServerDownloads.jobs.addAll(0, r.jobs.asReversed())
                count += r.count
                already += r.already
            }
        } catch (e: ApiException) {
            if (e.status == 404 || e.status == 405) throw IllegalStateException("Your server needs an update before it can download several songs at once.")
            throw e
        }
        unpause()
        app.showToast(songsLine(count, already))
    }

    /**
     * Every song of a playlist, each its own download; songs you have are
     * skipped. The songs become a playlist of yours, or join the album you made of it. [hits] are its songs,
     * when they're known; a library on this phone needs them.
     */
    suspend fun startPlaylist(url: String, video: Boolean, title: String? = null, hits: List<ExternalHit> = emptyList(), total: Int? = null) {
        if (local) {
            if (hits.isEmpty()) return app.showToast("To download a playlist on this phone, find it in Search and press Download playlist there.")
            val new = hits.distinctBy { it.url }.filter { app.owned.copyOf(it) == null }
            val busy = phone.jobs.filter { it.state == "queued" || it.state == "running" }.map { it.url }.toSet()
            // One you turned into an album gets its new songs there. Known before the first one arrives.
            val all = hits.distinctBy { it.url }
            val album = try {
                app.api?.addToPlaylistAlbum(url, all.map { it.url })
            } catch (e: ApiException) {
                null
            }
            phone.startSongs(new.filter { it.url !in busy }.map { SongToGet(it.title, it.artist, it.duration_ms, it.url) })
            unpause()
            if (album == null) app.keepOnlineList(url, title ?: "", songsToGet(all.map { it.url }, hits)) else app.refreshLibrary(quiet = true)
            return app.showToast(startedLine(title, all.size, all.size - new.size, total))
        }
        val r = app.api!!.startPlaylistDownload(url.trim(), video)
        val ids = r.jobs.map { it.id }.toSet()
        ServerDownloads.jobs.removeAll { it.id in ids }
        ServerDownloads.jobs.addAll(0, r.jobs)
        unpause()
        // One you turned into an album gets its new songs there.
        if (r.album != null) app.refreshLibrary(quiet = true)
        else if (!video) app.keepOnlineList(url, title ?: r.title ?: "", songsToGet(r.jobs.map { it.url }, hits))
        app.showToast(startedLine(r.title ?: title, r.count, r.already, r.total))
    }
}

@Composable
fun rememberDownloads(): Downloads {
    val app = LocalApp.current
    val phone = (LocalContext.current.applicationContext as FluidApp).phoneDownloads
    val d = remember(app, phone) { Downloads(app, phone) }
    // Keep the server's list fresh while something is downloading there.
    LaunchedEffect(app.api, d.local) {
        if (d.local || app.inDecoy) return@LaunchedEffect
        ServerDownloads.load(app)
        while (true) {
            delay(1500)
            if (ServerDownloads.paused != true && ServerDownloads.jobs.any { it.state == "running" || it.state == "queued" }) ServerDownloads.load(app)
        }
    }
    return d
}

private fun jobLine(j: PhoneJob, stopped: Boolean): String = when (j.state) {
    "queued" -> if (stopped) "Stopped" else "Waiting…"
    "running" -> if (stopped) "Stopped" else if (j.url.isEmpty()) "Finding it…" else if (j.progress > 0) "${j.progress.toInt()}%" else "Starting…"
    "done" -> if (j.duplicate) "Already in your library" else "Saved to ${j.path ?: "your music"}"
    else -> j.error ?: "Didn't work"
}

@Composable
fun DownloadList(d: Downloads) {
    Column(Modifier.fillMaxWidth().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        d.jobs.take(5).forEach { j ->
            Column(Modifier.fillMaxWidth().background(P.pal.ctl.color(), RoundedCornerShape(10.dp)).padding(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (j.video) Icons.Filled.Movie else Icons.Filled.Download, null, Modifier.size(18.dp), tint = P.pal.ink2.color())
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        T(j.name, 14.sp, FontWeight.SemiBold, maxLines = 1)
                        val c = when (j.state) {
                            "done" -> Color(0xFF30D158)
                            "failed" -> Color(0xFFFF6961)
                            else -> P.pal.muted.color()
                        }
                        T(jobLine(j, d.paused == true), 12.sp, color = c, maxLines = 2)
                    }
                }
                if (j.state == "running") {
                    LinearProgressIndicator(
                        progress = { (j.progress / 100f).coerceIn(0.02f, 1f) },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp).height(3.dp),
                        color = P.pal.accent.color(),
                        trackColor = P.pal.line.color(),
                    )
                }
            }
        }
    }
}

/** How many show in Your Library: a long playlist shouldn't push your songs away. */
private const val FIRST_JOBS = 4

/** What's on its way, or nothing for who can't see it. Decoy mode never shows what's really being downloaded. */
private fun jobsFor(d: Downloads): List<PhoneJob> = if (d.app.inDecoy || !d.admin) emptyList() else pendingJobs(d.jobs)

/** Songs on their way into the library, above the songs in Your Library: a bar and a menu for each. */
@Composable
fun LibDownloads() {
    val d = rememberDownloads()
    val jobs = jobsFor(d)
    if (jobs.isEmpty()) return
    val live = jobs.count { it.state != "failed" }
    Column(Modifier.fillMaxWidth().padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(if (live == 0) "Didn't download" else if (d.paused == true) "Stopped" else "Downloading", 20.sp, FontWeight.Bold)
                if (live > 0) Muted("$live ${if (live == 1) "song" else "songs"} to go", 12.sp)
            }
            QuietLink(if (jobs.size > FIRST_JOBS) "See all ${jobs.size}" else "See all") { Nav.go(Route.Downloads) }
        }
        DownloadActions(d, live, jobs.size - live)
        jobs.take(FIRST_JOBS).forEach { j -> key(j.id) { LibJob(d, j) } }
    }
}

/** Runs [f], and says so when it doesn't work. */
@Composable
private fun acting(d: Downloads): (suspend () -> Unit) -> Unit {
    val scope = rememberCoroutineScope()
    return { f ->
        scope.launch {
            try {
                f()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                d.app.showToast(e.message ?: "That didn't work")
            }
        }
    }
}

/** Stop or Continue, Try again and Remove all. */
@Composable
private fun DownloadActions(d: Downloads, live: Int, failed: Int) {
    val act = acting(d)
    val stopped = d.paused
    FlowRow(Modifier.padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (live > 0 && stopped != null) Btn(if (stopped) "Continue" else "Stop", primary = stopped) { act { d.pause(!stopped) } }
        if (failed > 0 && stopped != null) Btn(if (failed == 1) "Try the failed one again" else "Try the $failed failed ones again") { act { d.retryAll() } }
        // An older server can only take them off the list.
        Btn(if (live == 0) "Remove all" else if (stopped == null) "Stop all" else stringResource(R.string.bring_cancelRest), danger = true) { act { d.removeAll(failed = live == 0) } }
    }
}

/** Every download still to come, in order, and the ones that didn't work. Any of them can be taken out. */
@Composable
fun DownloadsScreen() {
    val d = rememberDownloads()
    val all = jobsFor(d)
    var words by remember { mutableStateOf("") }
    val want = wordsOf(words)
    val jobs = if (want.isEmpty()) all else all.filter { j -> foldText("${j.name} ${j.wanted?.artist.orEmpty()}").let { hay -> want.all { it in hay } } }
    val (failed, live) = jobs.partition { it.state == "failed" }
    val count = all.count { it.state != "failed" }
    Page {
        item(key = "top") {
            Column(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                T("Downloads", 28.sp, FontWeight.ExtraBold)
                if (all.isEmpty()) {
                    Muted("Nothing is downloading. Songs you download wait here, and end up in Your Library.")
                    return@Column
                }
                Muted(if (count == 0) "Nothing is downloading." else "${if (d.paused == true) "Stopped" else "Downloading"}: ${songCount(count)} to go.")
                DownloadActions(d, count, all.size - count)
                val hint = stringResource(R.string.bring_missingFind)
                if (LocalTv.current) TvTextField(words, { words = it }, hint) else Field(words, { words = it }, hint)
                if (jobs.isEmpty()) Muted("No songs match.")
            }
        }
        listOf("Up next" to live, "Didn't download" to failed).forEach { (title, some) ->
            if (some.isEmpty()) return@forEach
            item(key = title) { T(title, 20.sp, FontWeight.Bold, modifier = Modifier.padding(top = 8.dp, bottom = 8.dp)) }
            items(some, key = { it.id }) { j -> Box(Modifier.padding(bottom = 6.dp)) { LibJob(d, j, out = true) } }
        }
    }
}

/** One download. [out] shows its buttons instead of a menu. */
@Composable
private fun LibJob(d: Downloads, j: PhoneJob, out: Boolean = false) {
    val run = acting(d)
    var menu by remember { mutableStateOf(false) }
    val live = j.state != "failed"
    fun act(f: suspend () -> Unit) {
        menu = false
        run(f)
    }
    Row(
        Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(12.dp)).padding(start = 12.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (j.video) Icons.Filled.Movie else Icons.Filled.Download, null, Modifier.size(20.dp), tint = P.pal.ink2.color())
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(j.name, 14.sp, FontWeight.SemiBold, maxLines = 1)
            T(jobLine(j, d.paused == true), 12.sp, color = if (live) P.pal.muted.color() else Color(0xFFFF6961), maxLines = 2)
            if (live) ProgressLine(if (j.state == "running") j.progress / 100f else 0f, Modifier.padding(top = 6.dp))
        }
        if (out) {
            Spacer(Modifier.width(8.dp))
            if (!live) Btn("Try again") { act { d.retry(j) } }
            IconButton(onClick = { act { d.remove(j) } }) { Icon(Icons.Filled.Close, if (live) "Don't download ${j.name}" else "Remove ${j.name}", tint = P.pal.muted.color()) }
        } else Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${j.name}", tint = P.pal.muted.color()) }
            DropdownMenu(menu, { menu = false }) {
                if (!live) DropdownMenuItem({ Text("Try again") }, { act { d.retry(j) } })
                DropdownMenuItem({ Text(if (live) "Stop and remove" else "Remove", color = Color(0xFFFF6961)) }, { act { d.remove(j) } })
            }
        }
    }
}

/** A thin bar, [part] (0 to 1) full. */
@Composable
fun ProgressLine(part: Float, modifier: Modifier = Modifier) {
    LinearProgressIndicator(
        progress = { part.coerceIn(0f, 1f) },
        modifier = modifier.fillMaxWidth().height(4.dp),
        color = P.pal.accent.color(),
        trackColor = P.pal.line.color(),
    )
}

/** Add music › From a link. */
@Composable
fun PasteLink() {
    val app = LocalApp.current
    val d = rememberDownloads()
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var video by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var whole by remember { mutableStateOf(true) }
    if (!d.supported || !d.admin) return
    if (!d.ready) {
        Column(Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(14.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Link, null, Modifier.size(20.dp), tint = P.pal.ink2.color())
                Spacer(Modifier.width(10.dp))
                Muted("Download songs and videos from YouTube, SoundCloud and about 1,800 other sites by pasting a link. " + if (d.on) "yt-dlp isn't ready yet." else "It's off.", 13.sp)
            }
            Btn("Set it up") { Nav.go(Route.Settings("Services")) }
        }
        return
    }
    Column(Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(14.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Field(url, { url = it.take(2000) }, "Paste a link from YouTube, SoundCloud, Bandcamp…")
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.background(P.pal.ctl.color(), RoundedCornerShape(9.dp)).padding(3.dp)) {
                listOf(false to "Song", true to "Video").forEach { (v, label) ->
                    val sel = video == v
                    T(
                        label, 13.sp, FontWeight.SemiBold, if (sel) Color.White else P.pal.ink2.color(),
                        modifier = Modifier.background(if (sel) P.pal.accent.color() else Color.Transparent, RoundedCornerShape(7.dp))
                            .tappable(RoundedCornerShape(7.dp)) { video = v }.padding(horizontal = 14.dp, vertical = 6.dp),
                    )
                }
            }
            Spacer(Modifier.weight(1f))
            val list = YtDlp.isLink(url) && looksLikePlaylist(url)
            Btn(if (list && whole) "Download playlist" else "Download", primary = true, enabled = YtDlp.isLink(url) && !busy) {
                busy = true
                scope.launch {
                    try {
                        if (list && whole) d.startPlaylist(url, video) else d.start(url, video)
                        url = ""
                    } catch (e: Exception) {
                        app.showToast(e.message ?: "That download didn't start")
                    } finally {
                        busy = false
                    }
                }
            }
        }
        if (YtDlp.isLink(url) && looksLikePlaylist(url)) Row(verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.material3.Checkbox(whole, { whole = it })
            Muted("This is a playlist: download every song in it (songs you already have are skipped)", 13.sp)
        }
        Muted("Only download what you have the right to keep." + if (video && !d.hd) " Videos save at up to 360p, because your server has no ffmpeg." else "", 12.sp)
        if (d.jobs.isNotEmpty()) DownloadList(d)
    }
}

/** A download button on a YouTube or SoundCloud search result: Save song, or Save video. */
@Composable
fun SaveMenuButton(service: String, url: String, title: String) {
    val app = LocalApp.current
    val d = rememberDownloads()
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    if (!d.admin || service !in DOWNLOADABLE) return
    // Downloads off: show the choices turned off, with the way to turn them on.
    val off = !d.ready
    fun go(video: Boolean) {
        open = false
        scope.launch {
            try {
                d.start(url, video)
            } catch (e: Exception) {
                app.showToast(e.message ?: "That download didn't start")
            }
        }
    }
    Box {
        IconButton(onClick = { open = true }) { Icon(Icons.Filled.Download, "Download $title", tint = P.pal.ink2.color()) }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem(text = { T("Download song", 14.sp) }, onClick = { go(false) }, enabled = !off)
            if (service == "youtube") DropdownMenuItem(text = { T("Download video", 14.sp) }, onClick = { go(true) }, enabled = !off)
            if (off) DropdownMenuItem(
                text = { T("Turn on the YouTube downloader in Settings › Sources", 13.sp, color = P.pal.accentInk.color()) },
                onClick = { open = false; Nav.go(Route.Settings("Services")) },
            )
        }
    }
}

/** Settings › Sources › Download tools. */
@Composable
fun DownloadTools() {
    val app = LocalApp.current
    val d = rememberDownloads()
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    if (!d.local && ServerDownloads.tool == null) return
    fun act(done: String, f: suspend () -> Unit) {
        working = true
        scope.launch {
            try {
                f()
                app.showToast(done)
            } catch (e: Exception) {
                app.showToast(e.message ?: "That didn't work")
                if (!d.local) ServerDownloads.load(app)
            } finally {
                working = false
                asking = false
            }
        }
    }
    T("Download tools", 17.sp, FontWeight.ExtraBold, modifier = Modifier.padding(top = 20.dp, bottom = 2.dp))
    Muted("Save songs and videos from YouTube, SoundCloud, Bandcamp and about 1,800 other sites, from Search or by pasting a link in Add music.", 13.sp, Modifier.padding(bottom = 4.dp))
    val status = when {
        !d.supported -> "yt-dlp doesn't run on your server's computer"
        working || d.busy -> "Getting yt-dlp…"
        d.on && d.error != null -> d.error!!
        d.ready -> "Ready · yt-dlp ${d.version ?: ""}"
        else -> "Off"
    }
    val color = when {
        d.on && d.error != null -> Color(0xFFFFB340)
        d.ready -> Color(0xFF30D158)
        else -> P.pal.muted.color()
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(36.dp).background(Color(0xFFFF0033), RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
            T("y", 16.sp, FontWeight.ExtraBold, Color.White)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            T("Downloads with yt-dlp", 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted("Free, open-source downloader · Songs as M4A, videos up to " + if (d.hd) "1080p" else "360p (no ffmpeg)", 12.sp, maxLines = 2)
            T(status, 12.sp, FontWeight.SemiBold, color, maxLines = 3)
        }
        when {
            d.supported && d.admin -> Toggle(d.on, "Use yt-dlp downloads") {
                if (working) return@Toggle
                if (d.on) act("Downloads off, yt-dlp removed") { d.setOn(false) } else asking = true
            }
            d.supported -> Muted("Ask an admin", 12.sp)
        }
    }
    HorizontalDivider(color = P.pal.line.color())
    if (asking) {
        val warn = Color(0xFFFFB340)
        Column(
            Modifier.fillMaxWidth().padding(vertical = 10.dp).background(warn.copy(alpha = .14f), RoundedCornerShape(10.dp))
                .border(1.dp, warn.copy(alpha = .4f), RoundedCornerShape(10.dp)).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            T("Before you turn on downloads", 14.sp, FontWeight.Bold)
            T(DOWNLOAD_NOTE, 13.sp, color = P.pal.ink2.color())
            T(
                (if (d.local) "FluidMusic fetches yt-dlp from its GitHub releases, checks it against the published checksum, and keeps it in the app's files. " +
                    "It runs in Python that comes with the app. "
                else "Your server fetches yt-dlp from its GitHub releases, checks it against the published checksum, and keeps it with its data. ") +
                    "While this is on, a newer yt-dlp is looked for every day. Turning it off deletes it.",
                13.sp, color = P.pal.ink2.color(),
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(if (working) "Getting yt-dlp…" else "I understand, turn it on", primary = true, enabled = !working) { act("Downloads are on") { d.setOn(true) } }
                Btn("Cancel") { asking = false }
            }
        }
    }
    if (d.on && d.admin) {
        FlowRow(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Btn("Check for a newer yt-dlp", enabled = !working) { act("yt-dlp is up to date") { d.update() } }
            if (d.checked > 0) Muted("Last checked " + java.text.DateFormat.getDateTimeInstance().format(java.util.Date(d.checked * 1000)), 12.sp)
        }
    }
    if (d.jobs.isNotEmpty()) DownloadList(d)
}

/** Whether a link is a playlist (a YouTube playlist, a SoundCloud set, a Bandcamp album…). */
fun looksLikePlaylist(s: String): Boolean {
    val u = runCatching { java.net.URI(s.trim()) }.getOrNull() ?: return false
    val host = u.host?.lowercase() ?: return false
    val path = u.path ?: ""
    return when {
        host.contains("youtube.com") || host == "youtu.be" -> (u.rawQuery ?: "").split('&').any { it.startsWith("list=") && it.length > 5 } || path.startsWith("/playlist")
        host.contains("soundcloud.com") -> path.contains("/sets/")
        host.endsWith("bandcamp.com") -> path.startsWith("/album/")
        else -> false
    }
}
