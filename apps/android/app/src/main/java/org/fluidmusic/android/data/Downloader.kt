package org.fluidmusic.android.data

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaMuxer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.playback.Playback
import java.io.File
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import java.util.function.DoubleConsumer

// Downloads from YouTube, SoundCloud and other sites with yt-dlp.
//
// Connected to a server that runs yt-dlp itself, the phone just asks it
// (Api.siteDownloads). When the library is on this phone, yt-dlp runs here,
// in the Python that comes with the app (Chaquopy). yt-dlp itself isn't part
// of the app: turning downloads on fetches its release file from GitHub,
// checks it against the release's SHA2-256SUMS, and keeps it in the app's
// files. While it's on, a daily check fetches a newer one. Turning it off
// deletes it. Same rules as the server (server/src/downloader.rs).

object YtDlp {
    const val RELEASES = "https://github.com/yt-dlp/yt-dlp/releases"
    /** The zipimport release file: pure Python, runs on any phone. */
    const val ASSET = "yt-dlp"

    /** The SHA-256 of `name` in a GNU-style sums file. */
    fun sumFor(sums: String, name: String): String? = sums.lineSequence().firstNotNullOfOrNull { l ->
        val parts = l.trim().split(Regex("\\s+"))
        if (parts.size < 2) return@firstNotNullOfOrNull null
        val hash = parts[0]
        val file = parts[1].removePrefix("*")
        if (file == name && hash.length == 64 && hash.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) hash.lowercase() else null
    }

    /** The tag in a release page address, like `.../releases/tag/2026.10.21`. */
    fun tagOf(url: String): String? {
        val tag = url.trimEnd('/').substringAfterLast("/tag/", "")
        return tag.takeIf { it.isNotEmpty() && it.length < 40 && it.all { c -> c.isLetterOrDigit() || c == '.' } }
    }

    /** True when release tag `a` is newer than `b`. */
    fun newer(a: String, b: String): Boolean {
        val x = a.split('.').map { it.toLongOrNull() ?: 0 }
        val y = b.split('.').map { it.toLongOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = (x.getOrElse(i) { 0 }).compareTo(y.getOrElse(i) { 0 })
            if (d != 0) return d > 0
        }
        return false
    }

    fun isVideoId(s: String): Boolean = s.length == 11 && s.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '-' || it == '_' }

    fun isLink(s: String): Boolean = runCatching {
        val u = java.net.URI(s.trim())
        (u.scheme == "https" || u.scheme == "http") && !u.host.isNullOrEmpty()
    }.getOrDefault(false)

    /**
     * Song title and artist from what yt-dlp found: the site's music details
     * when it has them, otherwise whoever put it up (the YouTube channel), as
     * the server does (server/src/source.rs). A title that starts with that
     * name ("Name - Song") loses it.
     */
    fun titleArtist(d: Found): Pair<String, String> {
        val artist = (d.artist ?: d.creator ?: d.uploader?.trim()?.removeSuffix(" - Topic"))?.trim().orEmpty()
        if (d.track != null) return d.track to artist
        val title = d.title?.trim().orEmpty()
        if (artist.isNotEmpty() && title.startsWith("$artist - ", ignoreCase = true) && title.length > artist.length + 3) {
            return title.substring(artist.length + 3).trim() to artist
        }
        return title to artist
    }

    /** A safe file name, like the server's. */
    fun safeName(s: String, fallback: String): String {
        val t = s.map { if (it in "/\\:*?\"<>|" || it.isISOControl()) '_' else it }.joinToString("").trim().trim('.').trim()
        return t.take(120).ifEmpty { fallback }
    }
}

@Serializable
data class Found(
    val title: String? = null,
    val track: String? = null,
    val artist: String? = null,
    val creator: String? = null,
    val uploader: String? = null,
    val album: String? = null,
    val genre: String? = null,
    val webpage_url: String? = null,
    val extractor_key: String? = null,
    val file: String? = null,
    val audio: String? = null,
    /** The song's details for the library (server/src/source.rs, SourceInfo). */
    val info: kotlinx.serialization.json.JsonObject? = null,
)

/** A playlist download started on your server: each song is its own download. */
@Serializable
data class PlaylistStart(
    val title: String? = null,
    val count: Int = 0,
    val already: Int = 0,
    /** How many songs the playlist has, when that's known (servers from 0.34). */
    val total: Int? = null,
    val jobs: List<PhoneJob> = emptyList(),
    /** The album its songs go on, when you turned this playlist into one. */
    val album: PlaylistAlbum? = null,
)

/** One download, on this phone or on your server (same shape). */
@Serializable
data class PhoneJob(
    val id: String,
    val url: String,
    val video: Boolean,
    val state: String = "queued",
    val progress: Float = 0f,
    val title: String? = null,
    val error: String? = null,
    val path: String? = null,
    val duplicate: Boolean = false,
    /** The song asked for by name; [url] is empty until it's found. */
    val wanted: SongToGet? = null,
) {
    val name: String get() = title ?: url
}

/** A song to download with others: from its page, or found by its name. */
@Serializable
data class SongToGet(
    val title: String,
    val artist: String? = null,
    val ms: Long? = null,
    /** Its page on YouTube or SoundCloud, when that's known. */
    val url: String? = null,
    /** Its page in an artist's catalogue. */
    val page: String? = null,
)

@Serializable
data class SongsRequest(val songs: List<SongToGet>)

/** Several downloads started on your server. */
@Serializable
data class SongsStart(val count: Int = 0, val already: Int = 0, val jobs: List<PhoneJob> = emptyList(), val lookups: List<Lookup> = emptyList())

/** The most songs one press downloads (server downloader.rs, SONGS_MAX). */
const val SONGS_MAX = 1000

/** What the message says when several songs start downloading. */
fun songsLine(count: Int, already: Int): String = when {
    count == 0 && already == 0 -> "Those songs are already downloading"
    count == 0 -> "You already have those songs"
    else -> "Downloading $count ${if (count == 1) "song" else "songs"}" +
        (if (already > 0) " ($already you already have ${if (already == 1) "is" else "are"} skipped)" else "") + "…"
}

/** The songs of [list] to start: each once, without the ones that are on their way in [jobs]. */
fun newSongs(list: List<SongToGet>, jobs: List<PhoneJob>): List<SongToGet> {
    fun key(url: String?, s: SongToGet?) = sourceKey(url?.ifBlank { null }) ?: s?.let { "${artistKey(it.artist)}:${songKey(it.title)}:${(it.ms ?: 0) / 5000}" }
    val coming = jobs.filter { !it.video && (it.state == "queued" || it.state == "running") }
        .flatMap { listOfNotNull(key(it.url, it.wanted), it.wanted?.let { w -> key(null, w) }) }.toMutableSet()
    return list.filter { s -> key(s.url, s)?.let(coming::add) ?: false }
}

/**
 * What Your Library shows above your songs: the download running now, the
 * ones waiting in the order they'll run, then the ones that didn't work.
 * Finished ones are songs in the list by then. Lists come newest first.
 */
fun pendingJobs(jobs: List<PhoneJob>): List<PhoneJob> =
    listOf("running", "queued", "failed").flatMap { s -> jobs.filter { it.state == s }.asReversed() }

/** What's kept of the downloads while the app is closed. */
@Serializable
data class KeptJobs(val paused: Boolean = false, val jobs: List<PhoneJob> = emptyList())

/** The ones worth keeping: still to come, starting over, and the ones that didn't work. */
fun keptJobs(jobs: List<PhoneJob>): List<PhoneJob> =
    jobs.filter { it.state != "done" }.map { if (it.state == "running") it.copy(state = "queued", progress = 0f) else it }

/** The list without the oldest finished and failed ones past what's worth showing. */
fun trimJobs(jobs: List<PhoneJob>): List<PhoneJob> {
    var done = 30
    var failed = SONGS_MAX
    return jobs.filter {
        when (it.state) {
            "done" -> done-- > 0
            "failed" -> failed-- > 0
            else -> true
        }
    }
}

/** The songs of [jobs] that failed, back in line. */
fun againJobs(jobs: List<PhoneJob>): List<PhoneJob> =
    jobs.map { if (it.state == "failed") it.copy(state = "queued", progress = 0f, error = null) else it }

class PhoneDownloader(private val ctx: Context, private val state: AppState) {
    private val dir = File(ctx.filesDir, "tools")
    private val tool = File(dir, "yt-dlp.zip")
    private val prefs = ctx.getSharedPreferences("ytdlp", Context.MODE_PRIVATE)
    private val installing = Mutex()
    private val keeping = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true }

    var on by mutableStateOf(prefs.getBoolean("on", false))
        private set
    var version by mutableStateOf(prefs.getString("version", null))
        private set
    var checked by mutableStateOf(prefs.getLong("checked", 0L))
        private set
    var error by mutableStateOf(prefs.getString("error", null))
        private set
    var busy by mutableStateOf(false)
        private set
    val jobs = mutableStateListOf<PhoneJob>()
    /** Downloads you stopped that haven't noticed yet. */
    private val stopping = ConcurrentHashMap.newKeySet<String>()
    /** Downloads that were cut short because everything was stopped: they start over later. */
    private val held = ConcurrentHashMap.newKeySet<String>()
    /** The downloads that aren't finished, so closing the app doesn't lose them. */
    private val list = File(dir, "downloads.json")
    private val latest = AtomicReference("")
    /** Whether one is running. Only used on the main thread. */
    private var working = false

    /** You stopped the downloads for now. */
    var paused by mutableStateOf(false)
        private set

    val ready: Boolean get() = on && tool.exists()

    init {
        val old = runCatching { json.decodeFromString(KeptJobs.serializer(), list.readText()) }.getOrNull()
        if (old != null) {
            paused = old.paused
            jobs.addAll(old.jobs)
        }
        if (on) schedule(ctx, true)
    }

    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(5, TimeUnit.MINUTES).build()
    private val noRedirect = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    private fun save() {
        prefs.edit().putBoolean("on", on).putString("version", version).putLong("checked", checked).putString("error", error).apply()
    }

    /** Fetches the newest yt-dlp if it's missing or older, checking its sum. */
    suspend fun install(): String = installing.withLock {
        withContext(Dispatchers.IO) {
            busy = true
            try {
                val tag = noRedirect.newCall(Request.Builder().url("${YtDlp.RELEASES}/latest").build()).execute().use { r ->
                    r.header("Location")?.takeIf { r.isRedirect }?.let(YtDlp::tagOf)
                } ?: throw IllegalStateException("GitHub didn't say which yt-dlp is newest")
                checked = System.currentTimeMillis() / 1000
                save()
                val have = version
                if (tool.exists() && have != null && !YtDlp.newer(tag, have)) return@withContext tag
                val sums = fetch("${YtDlp.RELEASES}/download/$tag/SHA2-256SUMS", 1L shl 20).decodeToString()
                val want = YtDlp.sumFor(sums, YtDlp.ASSET) ?: throw IllegalStateException("The yt-dlp release has no checksum")
                val bytes = fetch("${YtDlp.RELEASES}/download/$tag/${YtDlp.ASSET}", 64L shl 20)
                val got = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
                if (got != want) throw IllegalStateException("The yt-dlp download didn't match its published checksum, so it wasn't used")
                dir.mkdirs()
                val tmp = File(dir, "yt-dlp.download")
                tmp.writeBytes(bytes)
                if (!tmp.renameTo(tool)) throw IllegalStateException("Couldn't save yt-dlp")
                version = tag
                error = null
                save()
                tag
            } finally {
                busy = false
            }
        }
    }

    private fun fetch(url: String, max: Long): ByteArray =
        http.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (!r.isSuccessful) throw IllegalStateException("Couldn't download yt-dlp (${r.code})")
            val body = r.body ?: throw IllegalStateException("Couldn't download yt-dlp")
            if (body.contentLength() > max) throw IllegalStateException("The yt-dlp download is too big")
            val b = body.bytes()
            if (b.size > max) throw IllegalStateException("The yt-dlp download is too big")
            b
        }

    /** Turns downloads on (fetching yt-dlp) or off (deleting it). */
    suspend fun setOn(want: Boolean) {
        if (!want) {
            on = false
            version = null
            error = null
            save()
            tool.delete()
            File(dir, "yt-dlp-cache").deleteRecursively()
            schedule(ctx, false)
            return
        }
        on = true
        save()
        schedule(ctx, true)
        try {
            install()
        } catch (e: Exception) {
            error = e.message ?: "Couldn't get yt-dlp"
            save()
            throw e
        }
    }

    /** Looks for a newer yt-dlp when it's on and a day has passed. */
    suspend fun checkDaily() {
        if (!on || System.currentTimeMillis() / 1000 - checked < 24 * 60 * 60) return
        try {
            install()
        } catch (e: Exception) {
            error = e.message
            save()
        }
    }

    private fun update(id: String, f: (PhoneJob) -> PhoneJob) {
        scope.launch(Dispatchers.Main) {
            val i = jobs.indexOfFirst { it.id == id }
            if (i >= 0) jobs[i] = f(jobs[i])
        }
    }

    /** Remembers the downloads that aren't finished. */
    private fun keep() {
        latest.set(json.encodeToString(KeptJobs.serializer(), KeptJobs(paused, keptJobs(jobs))))
        scope.launch {
            keeping.withLock {
                runCatching {
                    dir.mkdirs()
                    val tmp = File(dir, "downloads.tmp")
                    tmp.writeText(latest.get())
                    tmp.renameTo(list)
                }
            }
        }
    }

    /** Downloads `url` here, then adds it to the library on this phone. */
    fun start(url: String, video: Boolean, title: String? = null, wanted: SongToGet? = null): PhoneJob {
        val job = PhoneJob(id = newId(), url = url.trim(), video = video, title = title, wanted = wanted)
        add(listOf(job))
        return job
    }

    /** Downloads songs, one after the other. */
    fun startSongs(songs: List<SongToGet>) =
        add(songs.map { s -> PhoneJob(id = newId(), url = s.url.orEmpty().trim(), video = false, title = s.title.ifEmpty { null }, wanted = s.takeIf { it.url == null }) })

    private fun newId() = java.util.UUID.randomUUID().toString().take(12)

    private fun add(new: List<PhoneJob>) {
        if (new.isEmpty()) return
        jobs.addAll(0, new.asReversed())
        val some = trimJobs(jobs)
        if (some.size < jobs.size) replaceAll(some)
        keep()
        next()
    }

    private fun replaceAll(l: List<PhoneJob>) {
        jobs.clear()
        jobs.addAll(l)
    }

    /** Stops the downloads for now, or goes on with them. They stay on the list, also when the app closes. */
    fun pause(on: Boolean) {
        paused = on
        keep()
        next()
    }

    /** Starts every failed download again. */
    fun retryAll() {
        replaceAll(againJobs(jobs))
        paused = false
        keep()
        next()
    }

    /** Runs the one that waited longest, unless one is running or they're stopped. */
    fun next() {
        scope.launch(Dispatchers.Main) {
            // They belong to the library on this phone.
            if (working || paused || state.conn?.local != true) return@launch
            val at = jobs.indexOfLast { it.state == "queued" }
            if (at < 0) return@launch
            val job = jobs[at]
            jobs[at] = job.copy(state = "running")
            working = true
            val r = withContext(Dispatchers.IO) {
                runCatching { run(if (job.url.isEmpty() && job.wanted != null) job.copy(url = locate(job.id, job.wanted)) else job) }
            }
            stopping.remove(job.id)
            val again = held.remove(job.id) && r.isFailure
            update(job.id) { j ->
                if (again) j.copy(state = "queued", progress = 0f)
                else r.fold(
                    { (path, dup) -> j.copy(state = "done", progress = 100f, path = path, duplicate = dup) },
                    { e -> j.copy(state = "failed", error = friendly(e.message ?: "yt-dlp couldn't download that")) },
                )
            }
            // After what was still on its way to the list.
            launch {
                working = false
                keep()
                next()
            }
            if (r.isSuccess) runCatching { state.refreshLibrary() }
        }
    }

    /** Stops a download that hasn't finished, or takes a finished one off the list. */
    fun remove(job: PhoneJob) = removeAll(listOf(job))

    fun removeAll(gone: List<PhoneJob>) {
        val ids = gone.map { it.id }.toSet()
        stopping.addAll(jobs.filter { it.id in ids && it.state == "running" }.map { it.id })
        jobs.removeAll { it.id in ids }
        keep()
    }

    /** Finds the page of a song asked for by name. YouTube being busy is waited out for a bit. */
    private suspend fun locate(id: String, w: SongToGet): String {
        val api = state.api ?: throw IllegalStateException("Open your library first")
        val req = ExternalRequest("${w.artist.orEmpty()} ${plainTitle(w.title)}".trim(), youtube = true)
        for (wait in listOf(5_000L, 30_000L, null)) {
            if (id in stopping) throw IllegalStateException("stopped")
            if (paused) {
                held.add(id)
                throw IllegalStateException("stopped")
            }
            val r = runCatching { api.externalSearch(req) }.getOrNull()
            if (r != null) withContext(Dispatchers.Main) { Playback.discovery?.log(r.lookups) }
            if (r != null && (r.results.isNotEmpty() || r.sources.none { it.error != null })) {
                val hit = matchHit(NewSong(artist = w.artist.orEmpty(), title = w.title, date = "", duration_ms = w.ms, url = ""), r.results)
                    ?: throw IllegalStateException("Couldn't find it on YouTube")
                update(id) { it.copy(url = hit.url) }
                return hit.url
            }
            if (wait != null) delay(wait)
        }
        throw IllegalStateException("YouTube didn't answer; try again in a while")
    }

    private suspend fun run(job: PhoneJob): Pair<String, Boolean> {
        val api = state.api ?: throw IllegalStateException("Open your library first")
        if (!tool.exists()) throw IllegalStateException("Turn on downloads in Settings › Sources first")
        val work = File(ctx.cacheDir, "dl-${job.id}").apply { mkdirs() }
        try {
            val out = python().callAttr(
                "run",
                tool.absolutePath,
                job.url,
                work.absolutePath,
                job.video,
                File(dir, "yt-dlp-cache").absolutePath,
                DoubleConsumer { p ->
                    // yt-dlp has no stop button: failing its progress report ends it.
                    if (job.id in stopping) throw IllegalStateException("stopped")
                    if (paused) {
                        held.add(job.id)
                        throw IllegalStateException("stopped")
                    }
                    update(job.id) { it.copy(progress = p.toFloat().coerceIn(0f, 99f)) }
                },
            ).toString()
            if (job.id in stopping) throw IllegalStateException("stopped")
            val found = json.decodeFromString(Found.serializer(), out)
            val (title, artist) = YtDlp.titleArtist(found)
            update(job.id) { it.copy(title = title) }
            var file = found.file?.let(::File)?.takeIf { it.exists() && it.canonicalPath.startsWith(work.canonicalPath) }
                ?: throw IllegalStateException("yt-dlp didn't say where it saved the file")
            val audio = found.audio?.let(::File)?.takeIf { it.exists() && it.canonicalPath.startsWith(work.canonicalPath) }
            if (job.video && audio != null) {
                val joined = File(work, "joined.mp4")
                mux(file, audio, joined)
                file = joined
            }
            val ext = file.extension.lowercase()
            val okExt = if (job.video) ext in setOf("mp4", "m4v", "webm", "mkv", "mov") else ext in setOf("m4a", "mp3", "ogg", "opus", "flac", "wav")
            if (!okExt) throw IllegalStateException("That site only offered a format FluidMusic can't keep without ffmpeg")
            // Named "Artist - Title": a file with no tags is read by its name.
            val name = YtDlp.safeName(if (artist.isEmpty()) title else "$artist - $title", if (job.video) "Video" else "Song") + ".$ext"
            // The page and what the site said about it: the library tags the
            // song from them (cover included) and keeps the page as its source.
            val from = found.webpage_url?.takeIf { YtDlp.isLink(it) } ?: job.url
            val dup = api.addSong(file.asRequestBody("application/octet-stream".toMediaType()), name, from, found.info?.toString())
            return (if (job.video) "Music videos/$name" else name) to dup
        } finally {
            work.deleteRecursively()
        }
    }

    // ---------- listening without saving ----------

    private val listening = mutableMapOf<String, Deferred<File>>()

    /**
     * The sound of a YouTube video as a temporary file, to play without
     * saving it: what the server does in listen.rs, for a library on this
     * phone. Asked twice at once, it's fetched once.
     */
    suspend fun listen(video: String): File {
        require(YtDlp.isVideoId(video)) { "that isn't a YouTube video" }
        if (!ready) throw IllegalStateException("turn on the YouTube downloader in Settings › Sources to listen here")
        val job = synchronized(listening) {
            listening.getOrPut(video) {
                scope.async {
                    try {
                        fetchSound(video)
                    } finally {
                        synchronized(listening) { listening.remove(video) }
                    }
                }
            }
        }
        return job.await()
    }

    private suspend fun fetchSound(video: String): File {
        val kept = File(ctx.cacheDir, "listen").apply { mkdirs() }
        tidyListen(kept)
        kept.listFiles()?.find { it.nameWithoutExtension == video }?.let { return it }
        val work = File(ctx.cacheDir, "listen-$video").apply { mkdirs() }
        try {
            var tries = 0
            while (true) {
                tries++
                try {
                    val out = python().callAttr(
                        "run", tool.absolutePath, "https://www.youtube.com/watch?v=$video", work.absolutePath, false,
                        File(dir, "yt-dlp-cache").absolutePath, DoubleConsumer { },
                    ).toString()
                    val got = json.decodeFromString(Found.serializer(), out).file?.let(::File)
                        ?.takeIf { it.exists() && it.canonicalPath.startsWith(work.canonicalPath) }
                        ?: throw IllegalStateException("yt-dlp didn't say where it saved the sound")
                    val file = File(kept, "$video.${got.extension}")
                    if (!got.renameTo(file)) throw IllegalStateException("couldn't keep the sound on this phone")
                    return file
                } catch (e: Exception) {
                    val why = e.message ?: "yt-dlp couldn't get that video"
                    // YouTube's bot check comes and goes: a second try often gets through.
                    if (tries > 1 || !isBotCheck(why)) throw IllegalStateException(friendly(why))
                    delay(3000)
                }
            }
        } finally {
            work.deleteRecursively()
        }
    }

    @Synchronized
    private fun python(): PyObject {
        if (!Python.isStarted()) Python.start(AndroidPlatform(ctx))
        return Python.getInstance().getModule("fm_download")
    }

    companion object {
        /** Removes temporary sounds older than 6 hours, and the oldest past [max] (same as the server). */
        fun tidyListen(dir: File, now: Long = System.currentTimeMillis(), max: Int = 40) {
            dir.listFiles().orEmpty().sortedByDescending { it.lastModified() }.forEachIndexed { i, f ->
                if (i >= max || now - f.lastModified() > 6 * 3600_000L) f.delete()
            }
        }

        /** YouTube asking to sign in to prove this isn't a bot. */
        fun isBotCheck(e: String): Boolean = e.lowercase().let { "not a bot" in it || "confirm you" in it }

        private const val WORK = "ytdlp-update"

        /** The daily check for a newer yt-dlp, while downloads are on. */
        fun schedule(ctx: Context, on: Boolean) {
            val wm = WorkManager.getInstance(ctx)
            if (!on) {
                wm.cancelUniqueWork(WORK)
                return
            }
            val req = PeriodicWorkRequestBuilder<YtDlpWorker>(1, TimeUnit.DAYS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req)
        }

        /** yt-dlp's error, said plainly where it's a common one. */
        fun friendly(e: String): String {
            val l = e.lowercase()
            return when {
                isBotCheck(e) -> "YouTube wants to check that you aren't a bot. Try again in a few minutes, or open it on YouTube"
                "unsupported url" in l -> "yt-dlp doesn't know that site"
                "sign in" in l || "login" in l || "private" in l -> "That needs an account, so it can't be downloaded"
                "drm" in l -> "That's protected (DRM), so it can't be downloaded"
                "not available in your country" in l || "geo" in l -> "That isn't available where you are"
                "requested format is not available" in l -> "That site didn't offer a format FluidMusic can save"
                else -> e.removePrefix("ERROR:").trim().lineSequence().firstOrNull()?.take(300) ?: e
            }
        }

        /** Joins a picture-only MP4 and a sound-only M4A into one MP4. */
        fun mux(video: File, audio: File, out: File) {
            val muxer = MediaMuxer(out.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val sources = listOf(video, audio).map { f ->
                MediaExtractor().apply { setDataSource(f.absolutePath) }
            }
            try {
                val tracks = sources.map { ex ->
                    val i = (0 until ex.trackCount).firstOrNull { t ->
                        val mime = ex.getTrackFormat(t).getString(android.media.MediaFormat.KEY_MIME) ?: ""
                        mime.startsWith("video/") || mime.startsWith("audio/")
                    } ?: throw IllegalStateException("Couldn't read the downloaded video")
                    ex.selectTrack(i)
                    muxer.addTrack(ex.getTrackFormat(i))
                }
                muxer.start()
                val buf = ByteBuffer.allocate(4 shl 20)
                val info = MediaCodec.BufferInfo()
                sources.forEachIndexed { n, ex ->
                    while (true) {
                        val size = ex.readSampleData(buf, 0)
                        if (size < 0) break
                        info.set(0, size, ex.sampleTime, if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                        muxer.writeSampleData(tracks[n], buf, info)
                        ex.advance()
                    }
                }
                muxer.stop()
            } finally {
                sources.forEach { it.release() }
                runCatching { muxer.release() }
            }
        }
    }
}

class YtDlpWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? FluidApp ?: return Result.failure()
        app.phoneDownloads.checkDaily()
        return Result.success()
    }
}
