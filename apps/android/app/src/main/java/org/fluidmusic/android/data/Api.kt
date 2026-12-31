package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/** What to say when the server can't play a song found online; [body] is its answer (same words on desktop and iPhone). */
fun playProblem(id: String, status: Int, body: String): String {
    if (status == 404) {
        return if (id.startsWith("yt-")) "your server needs an update to play YouTube songs" else "your server no longer has its link. Search for it again"
    }
    val said = runCatching { json.parseToJsonElement(body).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
    return said?.ifEmpty { null } ?: "your server answered $status"
}

class ApiException(val status: Int, message: String) : Exception(message)

/**
 * Songs whose cover changed while the app was open. A cover's address
 * never changes otherwise, so without this the old picture stays on
 * screen from the image cache.
 */
object CoverVersions {
    private val versions = androidx.compose.runtime.mutableStateMapOf<Long, Long>()

    fun of(trackId: Long): Long? = versions[trackId]

    /** Goes up with every change, for effects that follow covers. */
    var changes by androidx.compose.runtime.mutableLongStateOf(0L)
        private set

    /** Call after a song's cover was changed: every cover of it loads again. */
    fun bump(trackId: Long) {
        versions[trackId] = System.currentTimeMillis()
        changes++
    }
}

/** yt-dlp on your server (Settings › Sources › Download tools). */
@Serializable
data class DownloadTool(
    val supported: Boolean = false,
    val on: Boolean = false,
    val ready: Boolean = false,
    val installing: Boolean = false,
    val version: String? = null,
    val checked: Long = 0,
    val error: String? = null,
    val ffmpeg: Boolean = false,
)

@Serializable
data class SiteDownloads(
    val tool: DownloadTool,
    val jobs: List<PhoneJob> = emptyList(),
    /** They're stopped for now. Null on a server that can't do that. */
    val paused: Boolean? = null,
)

@Serializable
data class LibraryFolder(val path: String, val from_config: Boolean = false, val songs: Int = 0, val exists: Boolean = true, val writable: Boolean = false, val readable: Boolean = true)

@Serializable
data class LibrariesInfo(val libraries: List<LibraryFolder> = emptyList(), val watching: Boolean = false, val scanning: Boolean = false)

@Serializable
data class FolderEntry(val path: String, val name: String, val songs: Int = 0)

@Serializable
data class FolderList(val path: String, val parent: String? = null, val folders: List<FolderEntry> = emptyList())

/** What saving a song's details did: "file" (written into the song) or "library" (kept by FluidMusic). */
@Serializable
data class TagSaved(val track: Track? = null, val saved_in: String = "file")

/** One possible set of details for a song, from one music service. */
@Serializable
data class FoundSong(
    val source: String,
    val title: String,
    val artist: String? = null,
    val album: String? = null,
    val album_artist: String? = null,
    val year: Int? = null,
    val track_no: Int? = null,
    val disc_no: Int? = null,
    val genre: String? = null,
    val duration_ms: Long? = null,
    val cover: String? = null,
    val link: String? = null,
    val score: Int = 0,
    /** From the song's own source (the page it was downloaded from). */
    val from_source: Boolean = false,
)

/** What "Refresh from source" saved. */
@Serializable
data class Refreshed(val track: Track? = null, val from: String = "", val cover: Boolean = false)

@Serializable
data class LookupSource(val source: String, val found: Int = 0, val error: String? = null)

@Serializable
data class SongLookup(val query: String = "", val results: List<FoundSong> = emptyList(), val sources: List<LookupSource> = emptyList())

/** A file kept out of the library. */
@Serializable
data class HiddenFile(
    val path: String,
    val name: String = "",
    val folder: String? = null,
    val title: String? = null,
    val artist: String? = null,
    val hidden_at: Long = 0,
    val exists: Boolean = true,
)

/** A deleted song kept from coming back. [name] is the deleted file's name. */
@Serializable
data class BlockedSong(val id: Long, val name: String = "", val title: String? = null, val artist: String? = null)

@Serializable
data class BlockedList(val blocked: List<BlockedSong> = emptyList())

/** Songs deleted together, such as everything by an artist. */
@Serializable
data class DeletedBatch(val id: String, val name: String = "")

/** A deleted song that can still be put back. [name] is the deleted file's name, and the times are Unix seconds. */
@Serializable
data class DeletedSong(
    val id: String,
    val name: String = "",
    val title: String? = null,
    val artist: String? = null,
    val deleted_at: Long = 0,
    val expires_at: Long = 0,
    val batch: DeletedBatch? = null,
    /** Set when Android keeps the file in its own bin: where it was, and will be again. */
    val system_path: String? = null,
) {
    fun daysLeft(now: Long = System.currentTimeMillis() / 1000): Int = ((expires_at - now + 86_399) / 86_400).toInt().coerceAtLeast(1)
}

@Serializable
data class DeletedList(val deleted: List<DeletedSong> = emptyList())

/** A deleted song that couldn't be put back or removed, and why. */
@Serializable
data class NotRestored(val id: String, val error: String = "")

@Serializable
data class Restored(val restored: List<String> = emptyList(), val failed: List<NotRestored> = emptyList())

@Serializable
private data class Undo(val undo: List<String> = emptyList())

@Serializable
private data class Hid(val hidden: HiddenFile)

@Serializable
data class SongFile(val path: String)

@Serializable
data class HiddenList(val hidden: List<HiddenFile> = emptyList())

@Serializable
data class Retention(val last: Int = 3, val daily: Int = 7, val weekly: Int = 4, val monthly: Int = 6)

@Serializable
data class TargetRun(val at: Long, val ok: Boolean, val note: String = "", val size: Long = 0)

/** A backup destination on the server. Secrets in `dest` always come back blank. */
@Serializable
data class TargetInfo(
    val id: String,
    val name: String,
    val dest: JsonObject,
    val kind: String = "",
    val schedule: String = "daily",
    val retention: Retention = Retention(),
    val encrypted: Boolean = true,
    val history: List<TargetRun> = emptyList(),
    val last_ok: Long? = null,
    val next: Long? = null,
    val failing: Boolean = false,
)

@Serializable
data class TargetList(val targets: List<TargetInfo> = emptyList())

/** Normalises a typed server address: adds http:// and strips trailing slashes. */
fun normaliseUrl(input: String): String {
    var u = input.trim()
    if (u.isEmpty()) return ""
    if (!u.startsWith("http://", true) && !u.startsWith("https://", true)) u = "http://$u"
    val parsed = u.toHttpUrlOrNull() ?: return ""
    val path = parsed.encodedPath.trimEnd('/')
    val port = if (parsed.port == okhttp3.HttpUrl.defaultPort(parsed.scheme)) "" else ":${parsed.port}"
    return "${parsed.scheme}://${parsed.host}$port$path"
}

fun validToken(t: String) = Regex("^fm_[0-9a-f]{64}$").matches(t.trim())

/** Client for the fluidmusic-server HTTP API. */
@Serializable
data class VisualsResult(val visuals: Map<Long, String> = emptyMap())

class Api(val conn: ServerConn, private val http: OkHttpClient = defaultClient) {
    companion object {
        val defaultClient: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        /** For answers that come only once the server has fetched a whole song. */
        private val patient: OkHttpClient = defaultClient.newBuilder().readTimeout(5, TimeUnit.MINUTES).build()
        private val waiting: OkHttpClient = defaultClient.newBuilder().readTimeout(12, TimeUnit.MINUTES).build()
        internal val JSON = "application/json".toMediaType()
        private val OCTET = "application/octet-stream".toMediaType()
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    internal suspend fun call(
        method: String,
        path: String,
        body: RequestBody? = null,
        headers: Map<String, String> = emptyMap(),
    ): Pair<Int, ByteArray> = try {
        once(method, path, body, headers)
    } catch (e: ApiException) {
        // A risky call on a linked server: ask the person, then send it again.
        if (e.status != 428 || !conn.linked || !ConfirmYou.ask()) throw e
        once(method, path, body, headers + ("X-Confirmed" to "1"))
    }

    private suspend fun once(
        method: String,
        path: String,
        body: RequestBody?,
        headers: Map<String, String>,
    ): Pair<Int, ByteArray> = withContext(Dispatchers.IO) {
        val b = Request.Builder().url(conn.url + path).header("Authorization", "Bearer ${conn.token}")
        headers.forEach { (k, v) -> b.header(k, v) }
        b.method(method, body ?: if (method in setOf("POST", "PUT")) ByteArray(0).toRequestBody() else null)
        try {
            http.newCall(b.build()).execute().use { r ->
                val bytes = r.body?.bytes() ?: ByteArray(0)
                if (!r.isSuccessful) {
                    val msg = runCatching {
                        json.parseToJsonElement(bytes.decodeToString()).jsonObject["error"]?.jsonPrimitive?.content
                    }.getOrNull() ?: r.message.ifEmpty { "Request failed" }
                    throw ApiException(r.code, msg)
                }
                r.code to bytes
            }
        } catch (e: IOException) {
            throw ApiException(0, "Can't reach the server")
        }
    }

    internal suspend inline fun <reified T> get(path: String): T =
        json.decodeFromString(call("GET", path).second.decodeToString())

    suspend fun health(): Health = get("/api/health")
    suspend fun me(): Me = get("/api/me")
    suspend fun albums(): List<Album> = get("/api/albums")
    suspend fun album(id: Long): AlbumDetail = get("/api/albums/$id")
    suspend fun artists(): List<Artist> = get("/api/artists")
    suspend fun artist(id: Long): ArtistDetail = get("/api/artists/$id")
    suspend fun tracks(): List<Track> = get("/api/tracks?limit=5000")

    /** Merges artist [id] into [into]: the same artist under another name (admins). */
    suspend fun mergeArtist(id: Long, into: Long) {
        call("POST", "/api/artists/$id/merge", buildJsonObject { put("into", into) }.toString().toRequestBody(JSON))
    }

    /** Songs under [name] count as artist [id] from now on; an artist called [name] is merged in (admins). */
    suspend fun addArtistAlias(id: Long, name: String) {
        call("POST", "/api/artists/$id/aliases", buildJsonObject { put("name", name) }.toString().toRequestBody(JSON))
    }
    suspend fun search(q: String): SearchResults = get("/api/search?q=${enc(q)}&limit=30")

    // ---------- discovery and remote playback ----------

    suspend fun discover(genres: List<String>, artists: List<String>, limit: Int = 12): DiscoveryResult =
        get("/api/discover?genres=${enc(genres.joinToString(","))}&artists=${enc(artists.joinToString(","))}&limit=$limit")

    /** Songs you can download for free (Jamendo, ccMixter, Wikimedia Commons, Internet Archive). */
    suspend fun searchFree(q: String, limit: Int = 24): DiscoveryResult =
        get("/api/discover/search?q=${enc(q)}&limit=$limit")

    /** The songs of a playlist found online (404 or 405 from an older server). */
    suspend fun externalPlaylist(req: PlaylistRequest): OnlinePlaylist =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/playlist", json.encodeToString(PlaylistRequest.serializer(), req).toRequestBody(JSON)).second.decodeToString())

    /** Searches YouTube, Spotify and SoundCloud through your library (see ExternalSearch.kt). */
    suspend fun externalSearch(req: ExternalRequest): ExternalResult =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/search", json.encodeToString(ExternalRequest.serializer(), req).toRequestBody(JSON)).second.decodeToString())

    /** Songs these artists (at most 10) released in the last [days] days, from Deezer through your server. */
    suspend fun externalReleases(artists: List<String>, days: Int): NewSongs =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/releases", json.encodeToString(NewSongsRequest.serializer(), NewSongsRequest(artists, days)).toRequestBody(JSON)).second.decodeToString())

    /** An artist's photo and releases (Deezer, through your server), for the page of one you have no songs by. */
    suspend fun externalArtist(name: String): ArtistProfile =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/artist", json.encodeToString(ArtistRequest.serializer(), ArtistRequest(name)).toRequestBody(JSON)).second.decodeToString())

    /** Every song by an artist (Deezer, through your server), a part at a time: go on from [ArtistSongsPart.next]. */
    suspend fun externalArtistSongs(name: String, from: Int): ArtistSongsPart =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/artist/songs", json.encodeToString(ArtistSongsRequest.serializer(), ArtistSongsRequest(name, from)).toRequestBody(JSON)).second.decodeToString())

    /** What YouTube or SoundCloud says about a song's page, without downloading it. yt-dlp can take a while. */
    suspend fun externalAbout(url: String): AboutResult =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/about", json.encodeToString(AboutRequest.serializer(), AboutRequest(url)).toRequestBody(JSON)).second.decodeToString())

    /** Artists that sound like yours (Deezer, through your server), leaving out [SimilarRequest.skip]. */
    suspend fun externalSimilar(req: SimilarRequest): SimilarResult =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/similar", json.encodeToString(SimilarRequest.serializer(), req).toRequestBody(JSON)).second.decodeToString())

    /** Finds a YouTube video's stream on your server, without saving anything (newer servers, downloads on). */
    suspend fun watchYoutube(videoId: String): WatchStream = Api(conn, slow).get("/api/watch/youtube/${enc(videoId)}")
    fun watchStreamUrl(id: String) = "${conn.url}/api/watch/stream/${enc(id)}?token=${enc(conn.token)}"

    // ---------- downloads with yt-dlp on your server (see Downloader.kt) ----------

    suspend fun siteDownloads(): SiteDownloads = get("/api/downloads")

    /** Turns downloads on or off, or looks for a newer yt-dlp now. */
    suspend fun setDownloadTool(on: Boolean? = null, update: Boolean = false): DownloadTool {
        val body = buildJsonObject {
            if (on != null) put("on", on)
            if (update) put("update", true)
        }
        return json.decodeFromString(Api(conn, slow).call("POST", "/api/downloads/tool", body.toString().toRequestBody(JSON)).second.decodeToString())
    }

    suspend fun startSiteDownload(url: String, video: Boolean): PhoneJob {
        val body = buildJsonObject {
            put("url", url)
            put("video", video)
        }
        return json.decodeFromString(call("POST", "/api/downloads", body.toString().toRequestBody(JSON)).second.decodeToString())
    }

    /** Stops a download, or takes a finished or failed one off the list. */
    suspend fun removeSiteDownload(id: String) { call("DELETE", "/api/downloads/${enc(id)}") }

    /** Stops every download still to come, or takes the failed ones off the list. */
    suspend fun removeSiteDownloads(failed: Boolean) { call("DELETE", "/api/downloads?failed=$failed") }

    /** Stops the downloads for now, or goes on with them. The server remembers it, and the songs still to come. */
    suspend fun pauseSiteDownloads(paused: Boolean) {
        call("POST", "/api/downloads/pause", buildJsonObject { put("paused", paused) }.toString().toRequestBody(JSON))
    }

    /** Starts every failed download again. */
    suspend fun retrySiteDownloads() { call("POST", "/api/downloads/retry", "{}".toRequestBody(JSON)) }

    /** Several songs at once (up to [SONGS_MAX]); ones you have, or that are on their way, are skipped. */
    suspend fun startSongsDownload(songs: List<SongToGet>): SongsStart {
        val body = json.encodeToString(SongsRequest.serializer(), SongsRequest(songs)).toRequestBody(JSON)
        return json.decodeFromString(Api(conn, slow).call("POST", "/api/downloads/songs", body).second.decodeToString())
    }

    /** Every song of a playlist, each its own download; songs you have are skipped. */
    suspend fun startPlaylistDownload(url: String, video: Boolean): PlaylistStart {
        val body = buildJsonObject {
            put("url", url)
            put("video", video)
        }
        return json.decodeFromString(Api(conn, slow).call("POST", "/api/downloads/playlist", body.toString().toRequestBody(JSON)).second.decodeToString())
    }

    // ---------- playlists turned into albums (see PlaylistAlbum.kt) ----------

    suspend fun playlistToAlbum(body: PlaylistToAlbum): PlaylistAlbumAnswer = json.decodeFromString(
        Api(conn, slow).call("POST", "/api/playlist-albums", json.encodeToString(PlaylistToAlbum.serializer(), body).toRequestBody(JSON)).second.decodeToString(),
    )

    suspend fun undoPlaylistAlbum(id: String) { Api(conn, slow).call("POST", "/api/playlist-albums/${enc(id)}/undo") }

    /** The album made from this online playlist, if there is one. */
    suspend fun playlistAlbum(url: String): PlaylistAlbum? = get<PlaylistAlbumAnswer>("/api/playlist-albums?url=${enc(url)}").album

    /** Tells the library which songs the online playlist has now, so they join the album made from it. Null when there's none. */
    suspend fun addToPlaylistAlbum(url: String, pages: List<String>): PlaylistAlbum? {
        val body = buildJsonObject {
            put("url", url)
            put("pages", JsonArray(pages.map { JsonPrimitive(it) }))
        }
        val r = Api(conn, slow).call("POST", "/api/playlist-albums/add", body.toString().toRequestBody(JSON)).second.decodeToString()
        return json.decodeFromString<PlaylistAlbumAnswer>(r).album
    }

    // ---------- plugins (see Plugins.kt) ----------

    suspend fun plugins(): PluginList = get("/api/plugins")
    suspend fun installPlugin(id: String) { call("POST", "/api/plugins/${enc(id)}") }
    suspend fun setPlugin(id: String, on: Boolean? = null, settings: Map<String, String>? = null) {
        val body = buildJsonObject {
            if (on != null) put("on", on)
            if (settings != null) put("settings", buildJsonObject { settings.forEach { (k, v) -> put(k, v) } })
        }
        call("PUT", "/api/plugins/${enc(id)}", body.toString().toRequestBody(JSON))
    }
    suspend fun removePlugin(id: String) { call("DELETE", "/api/plugins/${enc(id)}") }

    /** Without `confirm` the server only reads the file, so you can see what it asks for. */
    suspend fun pluginFile(bytes: ByteArray, confirm: Boolean): PluginFileResult =
        json.decodeFromString(
            Api(conn, slow).call("POST", "/api/plugins/file" + if (confirm) "?confirm=1" else "", bytes.toRequestBody("application/wasm".toMediaType())).second.decodeToString(),
        )

    suspend fun pluginSearch(q: String): PluginSongs =
        json.decodeFromString(Api(conn, slow).call("GET", "/api/plugins/search?q=${enc(q)}").second.decodeToString())

    suspend fun pluginImport(req: PluginImportRequest): ImportResult =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/plugins/import", json.encodeToString(PluginImportRequest.serializer(), req).toRequestBody(JSON)).second.decodeToString())

    suspend fun pluginLyrics(title: String, artist: String): PluginLyrics =
        get("/api/plugins/lyrics?title=${enc(title)}&artist=${enc(artist)}")

    /** Downloads a found song into your music folder; returns the library song. */
    suspend fun saveFound(id: String): SavedSong =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/discover/save/${enc(id)}").second.decodeToString())

    fun externalStreamUrl(e: ExternalSong) = "${conn.url}/api/discover/stream/${e.id}?token=${enc(conn.token)}"

    /**
     * Waits until the server has the song found online ready to play. Returns
     * null then, or why it can't play it, in the server's words. Blocks, for
     * the player's loading thread (see playback/OnlineSongs.kt).
     */
    fun whyNotPlaying(id: String): String? {
        val req = Request.Builder().url("${conn.url}/api/discover/stream/${enc(id)}")
            .header("Authorization", "Bearer ${conn.token}").header("Range", "bytes=0-1").build()
        return try {
            patient.newCall(req).execute().use { r ->
                if (r.isSuccessful) null else playProblem(id, r.code, r.body?.bytes()?.decodeToString().orEmpty())
            }
        } catch (e: SocketTimeoutException) {
            "your server took too long to get it"
        } catch (e: InterruptedIOException) {
            throw e // The song was skipped.
        } catch (e: IOException) {
            "can't reach your server"
        }
    }

    fun externalCoverUrl(e: ExternalSong) = if (e.has_cover) "${conn.url}/api/discover/cover/${e.id}?token=${enc(conn.token)}" else null

    suspend fun players(): List<RemotePlayer> = get("/api/players")
    suspend fun player(id: String): RemotePlayer = get("/api/players/$id")

    /** Waits up to `wait` seconds for the player to report something newer than `after` (Instant Play on). */
    suspend fun playerAfter(id: String, after: Long, wait: Int = 25): RemotePlayer = get("/api/players/$id?after=$after&wait=$wait")

    suspend fun registerPlayer(id: String, name: String, kind: String) {
        val body = buildJsonObject { put("id", id); put("name", name); put("kind", kind) }
        call("POST", "/api/players", body.toString().toRequestBody(JSON))
    }

    suspend fun reportPlayer(id: String, state: PlayerState) {
        call("PUT", "/api/players/$id/state", json.encodeToString(PlayerState.serializer(), state).toRequestBody(JSON))
    }

    suspend fun sendCommand(id: String, command: JsonObject) {
        call("POST", "/api/players/$id/commands", command.toString().toRequestBody(JSON))
    }

    suspend fun takeCommands(id: String, after: Long, wait: Int = 25): List<JsonObject> {
        val text = call("GET", "/api/players/$id/commands?after=$after&wait=$wait").second.decodeToString()
        return json.parseToJsonElement(text).let { e -> (e as kotlinx.serialization.json.JsonArray).map { it.jsonObject } }
    }

    fun streamUrl(id: Long, quality: String, canTranscode: Boolean): String {
        val kbps = when (quality) { "High" -> 256; "Normal" -> 160; "Data saver" -> 96; else -> null }
        val q = StringBuilder("token=${enc(conn.token)}")
        if (kbps != null && canTranscode) q.append("&format=opus&bitrate=$kbps")
        return "${conn.url}/api/tracks/$id/stream?$q"
    }

    fun coverUrl(trackId: Long) = "${conn.url}/api/tracks/$trackId/cover?token=${enc(conn.token)}" +
        (CoverVersions.of(trackId)?.let { "&v=$it" } ?: "")

    // ---------- lyrics, radio and podcasts (outside lookups through the server) ----------

    /** Lyrics from the file, or from LRCLIB through the server when `online`. */
    /** The background visual chosen for each song that has one (kept in the library file). */
    suspend fun visuals(): Map<Long, String> = get<VisualsResult>("/api/visuals").visuals

    /** Chooses a song's background visual; null goes back to the app's setting. */
    suspend fun setVisual(id: Long, visual: String?) {
        call("PUT", "/api/tracks/$id/visual", buildJsonObject { put("visual", visual) }.toString().toRequestBody(JSON))
    }

    suspend fun lyrics(id: Long, online: Boolean): LyricsResult = get("/api/tracks/$id/lyrics?online=${if (online) 1 else 0}")

    /** Lyrics to choose from: LRCLIB, lyrics plugins and the song's page (YouTube description and captions). */
    suspend fun findLyrics(id: Long, title: String? = null, artist: String? = null): FindLyricsResult {
        val q = listOfNotNull(
            title?.takeIf { it.isNotBlank() }?.let { "title=${enc(it.trim())}" },
            artist?.takeIf { it.isNotBlank() }?.let { "artist=${enc(it.trim())}" },
        ).joinToString("&")
        val path = "/api/tracks/$id/lyrics/find" + if (q.isEmpty()) "" else "?$q"
        return json.decodeFromString(Api(conn, slow).call("GET", path).second.decodeToString())
    }

    /** Saves lyrics (plain or LRC) into the song's file; empty text removes them. */
    suspend fun saveLyrics(id: Long, text: String): LyricsSaved = json.decodeFromString(
        call("PUT", "/api/tracks/$id/lyrics", buildJsonObject { put("text", text) }.toString().toRequestBody(JSON)).second.decodeToString(),
    )

    /** Starts listening to the song for its lyrics (Whisper on the library's computer). */
    suspend fun transcribe(id: Long): TranscribeJob =
        json.decodeFromString(call("POST", "/api/tracks/$id/lyrics/transcribe").second.decodeToString())

    suspend fun transcribeStatus(id: Long): TranscribeJob = get("/api/tracks/$id/lyrics/transcribe")

    /** Starts timing lyrics to the song (YouTube's captions or Whisper); [save] saves them when done. Progress: [transcribeStatus]. */
    suspend fun timeLyrics(id: Long, text: String, save: Boolean, online: Boolean): TranscribeJob = json.decodeFromString(
        call(
            "POST", "/api/tracks/$id/lyrics/align",
            buildJsonObject {
                put("text", text)
                put("save", save)
                put("online", online)
            }.toString().toRequestBody(JSON),
        ).second.decodeToString(),
    )

    suspend fun radioSearch(q: String? = null, tag: String? = null, limit: Int = 48): StationList {
        val p = StringBuilder()
        if (!q.isNullOrBlank()) p.append("q=${enc(q)}&")
        if (!tag.isNullOrBlank()) p.append("tag=${enc(tag)}&")
        p.append("limit=$limit")
        return get("/api/radio/search?$p")
    }

    suspend fun radioStation(uuid: String): StationOne = get("/api/radio/station/${enc(uuid)}")
    suspend fun podcastSearch(q: String): PodcastHits = get("/api/podcasts/search?q=${enc(q)}")
    /** Top shows, overall or in one genre (newer servers). */
    suspend fun podcastTop(genre: Int?): PodcastHits = get("/api/podcasts/top" + (genre?.let { "?genre=$it" } ?: ""))
    suspend fun podcastFeed(url: String): FeedResult = get("/api/podcasts/feed?url=${enc(url)}")

    fun radioStreamUrl(r: RadioRef) = "${conn.url}/api/radio/stream/${enc(r.id)}?token=${enc(conn.token)}"
    fun podcastStreamUrl(e: EpisodeRef) = "${conn.url}/api/podcasts/stream/${enc(e.id)}?token=${enc(conn.token)}"

    /** Station and podcast artwork, fetched by your server. */
    fun mediaImageUrl(id: String) = "${conn.url}/api/media/image/${enc(id)}?token=${enc(conn.token)}"

    /** Cover for any track: a song, a suggestion, a station or an episode (null if there's none). */
    fun coverFor(t: Track): String? {
        if (t.radio != null || t.podcast != null) return (t.radio?.image ?: t.podcast?.image)?.let(::mediaImageUrl)
        t.external?.let { return externalCoverUrl(it) }
        return coverUrl(t.id)
    }

    // ---------- library folders, scans, backup copies and imports (admin) ----------

    private val slow by lazy { http.newBuilder().readTimeout(15, TimeUnit.MINUTES).build() }

    suspend fun libraries(): LibrariesInfo = get("/api/libraries")

    suspend fun addLibrary(path: String) {
        call("POST", "/api/libraries", buildJsonObject { put("path", path) }.toString().toRequestBody(JSON))
    }

    suspend fun removeLibrary(path: String) {
        call("DELETE", "/api/libraries?path=${enc(path)}")
    }

    suspend fun browse(path: String?): FolderList = get("/api/fs" + (path?.let { "?path=${enc(it)}" } ?: ""))

    // ---------- song details, hidden files (admin) ----------

    /** Saves a song's details. [fields] holds only what changed; null removes a field. */
    suspend fun editTags(id: Long, fields: JsonObject): TagSaved =
        json.decodeFromString(call("PUT", "/api/tracks/$id/tags", fields.toString().toRequestBody(JSON)).second.decodeToString())

    /** Looks the song up on every music service the library can ask. Empty [q]: its own title and artist. */
    suspend fun lookupSong(id: Long, q: String?): SongLookup =
        Api(conn, slow).get("/api/tracks/$id/lookup" + (q?.takeIf { it.isNotBlank() }?.let { "?q=${enc(it)}" } ?: ""))

    /** Fetches the song's details from its source (the page it was downloaded from) again and saves them, cover included. */
    suspend fun refreshFromSource(id: Long): Refreshed =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/tracks/$id/refresh").second.decodeToString())

    /** Saves a picture from a lookup ([FoundSong.cover]) into the song's file as its cover. */
    suspend fun setPicture(id: Long, image: String): TagSaved =
        json.decodeFromString(call("PUT", "/api/tracks/$id/picture", buildJsonObject { put("image", image) }.toString().toRequestBody(JSON)).second.decodeToString())

    suspend fun hidden(): List<HiddenFile> = get<HiddenList>("/api/hidden").hidden

    /** Copies a song file into a music folder, filed as Artist/Album/01 Title. True when the same file was already there. */
    suspend fun addSong(body: RequestBody, name: String, from: String? = null, info: String? = null): Boolean {
        val src = (from?.let { "&from=${enc(it)}" } ?: "") + (info?.let { "&info=${enc(it)}" } ?: "")
        val bytes = call("POST", "/api/songs?name=${enc(name)}$src", body).second
        return runCatching { json.parseToJsonElement(bytes.decodeToString()).jsonObject["duplicate"]?.jsonPrimitive?.content == "true" }.getOrDefault(false)
    }

    /** Hides a song's file from the library, and returns where it is, for [unhide]. */
    suspend fun hide(trackId: Long): HiddenFile =
        json.decodeFromString<Hid>(call("POST", "/api/hidden", buildJsonObject { put("track_id", trackId) }.toString().toRequestBody(JSON)).second.decodeToString()).hidden

    suspend fun unhide(path: String) {
        call("DELETE", "/api/hidden?path=${enc(path)}")
    }

    /**
     * Deletes a song's file, and returns what puts it back (nothing on older servers). [block] keeps
     * the song from coming back. [trashed] says Android has the file in its bin already.
     */
    suspend fun deleteSong(id: Long, block: Boolean, trashed: Boolean = false): List<String> =
        json.decodeFromString<Undo>(call("DELETE", "/api/tracks/$id?block=$block&trashed=$trashed").second.decodeToString()).undo

    /** Deletes many songs' files, listed together as [name]. One that can't be deleted doesn't stop the others. */
    suspend fun deleteSongs(ids: List<Long>, block: Boolean, name: String, trashed: Boolean = false): DeletedSongs {
        val body = buildJsonObject {
            put("ids", JsonArray(ids.map { JsonPrimitive(it) }))
            put("block", block)
            put("name", name)
            put("trashed", trashed)
        }
        return json.decodeFromString(Api(conn, slow).call("POST", "/api/tracks/delete", body.toString().toRequestBody(JSON)).second.decodeToString())
    }

    /** Deletes a hidden file, like [deleteSong]. */
    suspend fun deleteHidden(path: String, block: Boolean, trashed: Boolean = false): List<String> =
        json.decodeFromString<Undo>(call("DELETE", "/api/hidden/file?path=${enc(path)}&block=$block&trashed=$trashed").second.decodeToString()).undo

    /** Deleted songs that can still be put back, newest first. */
    suspend fun deleted(): List<DeletedSong> = get<DeletedList>("/api/deleted").deleted

    suspend fun restoreDeleted(ids: List<String>): Restored = deletedSongs("restore", ids)

    /** Removes the files of deleted songs for good. */
    suspend fun removeDeleted(ids: List<String>): Restored = deletedSongs("remove", ids)

    private suspend fun deletedSongs(what: String, ids: List<String>): Restored {
        val body = buildJsonObject { put("ids", JsonArray(ids.map { JsonPrimitive(it) })) }
        return json.decodeFromString(Api(conn, slow).call("POST", "/api/deleted/$what", body.toString().toRequestBody(JSON)).second.decodeToString())
    }

    /** Where a song's file is. */
    suspend fun songFile(id: Long): String = get<SongFile>("/api/tracks/$id/file").path

    /** Deleted songs kept from coming back. */
    suspend fun blocked(): List<BlockedSong> = get<BlockedList>("/api/blocked").blocked

    suspend fun unblock(id: Long) { call("DELETE", "/api/blocked/$id") }

    /** Rescans every music folder; can take minutes on a big library. */
    suspend fun scan() {
        Api(conn, slow).call("POST", "/api/scan")
    }

    suspend fun targets(): List<TargetInfo> = get<TargetList>("/api/targets").targets

    suspend fun testTarget(dest: JsonObject) {
        Api(conn, slow).call("POST", "/api/targets/test", dest.toString().toRequestBody(JSON))
    }

    suspend fun saveTarget(id: String?, body: JsonObject) {
        val a = Api(conn, slow)
        if (id == null) a.call("POST", "/api/targets", body.toString().toRequestBody(JSON))
        else a.call("PUT", "/api/targets/${enc(id)}", body.toString().toRequestBody(JSON))
    }

    suspend fun deleteTarget(id: String) {
        call("DELETE", "/api/targets/${enc(id)}")
    }

    suspend fun runTarget(id: String) {
        Api(conn, slow).call("POST", "/api/targets/${enc(id)}/run")
    }

    /** Reads an export from another service (a file or a zip of them) and matches it to this library. Nothing is stored. */
    suspend fun importFile(name: String, bytes: ByteArray): ImportResult =
        json.decodeFromString(
            Api(conn, slow).call("POST", "/api/import/file?name=${enc(name)}", bytes.toRequestBody("application/octet-stream".toMediaType())).second.decodeToString(),
        )

    /** Finds each of these songs (at most 10) on YouTube. */
    suspend fun findSongs(songs: List<WantedSong>): FoundSongs =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/external/find", json.encodeToString(WantedSongs.serializer(), WantedSongs(songs)).toRequestBody(JSON)).second.decodeToString())

    // ---------- linked devices ----------

    suspend fun newLinkCode(): LinkCode = json.decodeFromString(call("POST", "/api/link/code").second.decodeToString())
    suspend fun linkRequests(): List<LinkRequest> = get("/api/link/requests")
    /** Returns the linked device's id. */
    suspend fun approveLink(id: String, permission: String): String {
        val r = call("POST", "/api/link/requests/${enc(id)}/approve", buildJsonObject { put("permission", permission) }.toString().toRequestBody(JSON))
        return text(r, "device")
    }
    suspend fun denyLink(id: String) {
        call("POST", "/api/link/requests/${enc(id)}/deny")
    }
    /** What other linked devices did away from home, told to this one once. */
    suspend fun linkNews(): List<LinkEvent> = json.decodeFromString(call("POST", "/api/link/news").second.decodeToString())
    suspend fun linkedDevices(): List<LinkedDevice> = get("/api/link/devices")
    suspend fun renameLinked(id: String, name: String) {
        call("PUT", "/api/link/devices/${enc(id)}", buildJsonObject { put("name", name) }.toString().toRequestBody(JSON))
    }
    suspend fun removeLinked(id: String) {
        call("DELETE", "/api/link/devices/${enc(id)}")
    }
    /** Takes back a removal from the last 7 days. */
    suspend fun restoreLinked(id: String) {
        call("POST", "/api/link/devices/${enc(id)}/restore")
    }

    // ---------- away from home ----------

    private fun sent(o: JsonObject) = o.toString().toRequestBody(JSON)
    suspend fun away(): AwayState = get("/api/away")
    suspend fun awayGuide(): AwayGuide = get("/api/away/guide")
    /** Opens the listener a tunnel or proxy needs. */
    suspend fun awayReady() {
        call("POST", "/api/away/ready")
    }
    suspend fun awayAdd(kind: String, url: String) {
        call("POST", "/api/away/ways", sent(buildJsonObject { put("kind", kind); put("url", url) }))
    }
    suspend fun awayOff(kind: String): AwayLeft? =
        json.decodeFromString<AwayOff>(call("DELETE", "/api/away/ways/${enc(kind)}").second.decodeToString()).left
    /** [patient] waits for a new address to spread, up to a few minutes. */
    suspend fun awayTest(kind: String, patient: Boolean): List<LinkTest> =
        json.decodeFromString(Api(conn, slow).call("POST", "/api/away/test", sent(buildJsonObject { put("kind", kind); put("patient", patient) })).second.decodeToString())
    suspend fun awayToken(token: String): AwayDomains =
        json.decodeFromString(call("POST", "/api/away/cloudflare/token", sent(buildJsonObject { put("token", token) })).second.decodeToString())
    suspend fun awayForget() {
        call("DELETE", "/api/away/cloudflare/token")
    }
    /** The address the apps will use on [domain]. */
    suspend fun awayDomain(domain: String): String =
        json.decodeFromString<AwayHost>(call("POST", "/api/away/cloudflare/domain", sent(buildJsonObject { put("domain", domain) })).second.decodeToString()).host
    /** True when the key can do more than it needs to. It's only kept then with [anyway]. */
    suspend fun awayKey(domain: String, token: String, anyway: Boolean): Boolean =
        json.decodeFromString<AwayMore>(call("POST", "/api/away/cloudflare/key", sent(buildJsonObject { put("domain", domain); put("token", token); put("anyway", anyway) })).second.decodeToString()).more
    suspend fun awayStart(domain: String, host: String, gate: Boolean) {
        call("POST", "/api/away/cloudflare/start", sent(buildJsonObject { put("domain", domain); put("host", host); put("gate", gate) }))
    }

    // About this device's own link (answered on this device).
    suspend fun connection(): LinkConnection = get("/gateway/state")
    suspend fun testConnection(): List<LinkTest> = get("/gateway/test")
    suspend fun setNeverPublic(on: Boolean) {
        call("PUT", "/gateway/never-public", buildJsonObject { put("on", on) }.toString().toRequestBody(JSON))
    }
    /** The network changed: look for the best way to the server again. */
    suspend fun recheckRoutes() {
        call("POST", "/gateway/recheck")
    }

    // ---------- sync ----------

    suspend fun syncCreate(id: String, data: ByteArray, device: JsonObject): Long {
        val body = buildJsonObject {
            put("id", id)
            put("data", java.util.Base64.getEncoder().encodeToString(data))
            put("device", device)
        }
        val r = call("POST", "/api/sync", body.toString().toRequestBody(JSON))
        return json.parseToJsonElement(r.second.decodeToString()).jsonObject["version"]!!.jsonPrimitive.content.toLong()
    }

    data class Blob(val data: ByteArray, val version: Long, val epoch: Int, val newKey: Boolean = false)

    suspend fun syncGet(id: String, device: String): Blob = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("${conn.url}/api/sync/$id")
            .header("Authorization", "Bearer ${conn.token}").header("X-Device", device).build()
        try {
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) throw ApiException(r.code, r.message)
                Blob(r.body!!.bytes(), r.header("x-version")!!.toLong(), r.header("x-epoch")!!.toInt(), r.header("x-new-key") != null)
            }
        } catch (e: IOException) {
            throw ApiException(0, "Can't reach the server")
        }
    }

    suspend fun syncPut(id: String, device: String, version: Long, epoch: Int, data: ByteArray): Long {
        val r = call(
            "PUT", "/api/sync/$id", data.toRequestBody(OCTET),
            mapOf("X-Device" to device, "X-Version" to version.toString(), "X-Epoch" to epoch.toString()),
        )
        return json.parseToJsonElement(r.second.decodeToString()).jsonObject["version"]!!.jsonPrimitive.content.toLong()
    }

    suspend fun syncDelete(id: String, device: String) {
        call("DELETE", "/api/sync/$id", headers = mapOf("X-Device" to device))
    }

    @Serializable
    data class DeviceInfo(val id: String, val name: String, val added_at: Long, val last_seen: Long? = null)

    @Serializable
    data class PublicKey(val id: String, val public_key: String)

    suspend fun syncDevices(id: String, device: String): List<DeviceInfo> = json.decodeFromString(
        ListSerializer(DeviceInfo.serializer()),
        call("GET", "/api/sync/$id/devices", headers = mapOf("X-Device" to device)).second.decodeToString(),
    )

    suspend fun syncPublicKeys(id: String, device: String): List<PublicKey> = json.decodeFromString(
        ListSerializer(PublicKey.serializer()),
        call("GET", "/api/sync/$id/public-keys", headers = mapOf("X-Device" to device)).second.decodeToString(),
    )

    suspend fun syncMyKey(id: String, device: String): Pair<String, Int> {
        val o = json.parseToJsonElement(
            call("GET", "/api/sync/$id/key", headers = mapOf("X-Device" to device)).second.decodeToString(),
        ).jsonObject
        return o["wrapped_key"]!!.jsonPrimitive.content to o["epoch"]!!.jsonPrimitive.content.toInt()
    }

    /** Finds the sync space for recovery words, by the id they give. */
    suspend fun syncRecover(id: String): String = text(call("GET", "/api/sync/recover", headers = mapOf("X-Device" to id)), "sync")

    suspend fun syncAddDevice(id: String, device: String, epoch: Int, newDevice: JsonObject) {
        val body = buildJsonObject {
            put("epoch", epoch)
            put("device", newDevice)
        }
        call("POST", "/api/sync/$id/devices", body.toString().toRequestBody(JSON), mapOf("X-Device" to device))
    }

    suspend fun syncRotate(id: String, device: String, body: JsonObject): Pair<Long, Int> {
        val o = json.parseToJsonElement(
            call("POST", "/api/sync/$id/rotate", body.toString().toRequestBody(JSON), mapOf("X-Device" to device))
                .second.decodeToString(),
        ).jsonObject
        return o["version"]!!.jsonPrimitive.content.toLong() to o["epoch"]!!.jsonPrimitive.content.toInt()
    }

    // ---------- devices on the same network (only the library inside the app answers these) ----------

    private fun text(r: Pair<Int, ByteArray>, field: String): String =
        json.parseToJsonElement(r.second.decodeToString()).jsonObject[field]?.jsonPrimitive?.content ?: ""

    /** Lets other devices find this one for a few seconds more; says who's asking. */
    suspend fun nearbyVisible(name: String): NearbyVisible =
        json.decodeFromString(call("POST", "/api/nearby/visible", buildJsonObject { put("name", name) }.toString().toRequestBody(JSON)).second.decodeToString())

    /** Asks the device at [address] to sync; returns the digits both screens show. */
    suspend fun nearbyLink(address: String, name: String, kind: String): String {
        val body = buildJsonObject { put("address", address); put("name", name); put("kind", kind) }
        return text(call("POST", "/api/nearby/link", body.toString().toRequestBody(JSON)), "digits")
    }

    /** Waits for the yes on the other device, as long as it takes; returns its name. */
    suspend fun nearbyFinish(): String = text(Api(conn, waiting).call("POST", "/api/nearby/finish"), "name")
    suspend fun nearbyOpen(): NearbyWay = json.decodeFromString(call("POST", "/api/nearby/open").second.decodeToString())
    suspend fun nearbyForget() {
        call("DELETE", "/api/nearby/link")
    }

    /** The sync key a newly linked [device] asks for, once it does. */
    suspend fun nearbyPair(device: String): NearbyPair? = get("/api/nearby/pairs?device=${enc(device)}")

    suspend fun pairStart(publicKey: String, name: String): String {
        val body = buildJsonObject { put("public_key", publicKey); put("name", name) }
        return json.parseToJsonElement(call("POST", "/api/pair", body.toString().toRequestBody(JSON)).second.decodeToString())
            .jsonObject["code"]!!.jsonPrimitive.content
    }

    suspend fun pairGet(code: String): Pair<String, String> {
        val o = json.parseToJsonElement(call("GET", "/api/pair/${enc(code)}").second.decodeToString()).jsonObject
        return o["public_key"]!!.jsonPrimitive.content to o["name"]!!.jsonPrimitive.content
    }

    suspend fun pairAnswer(code: String, answer: String) {
        val body = buildJsonObject { put("answer", answer) }
        call("POST", "/api/pair/${enc(code)}/answer", body.toString().toRequestBody(JSON))
    }

    suspend fun pairTake(code: String): String? {
        val (status, bytes) = call("GET", "/api/pair/${enc(code)}/answer")
        if (status == 204 || bytes.isEmpty()) return null
        return json.parseToJsonElement(bytes.decodeToString()).jsonObject["answer"]?.jsonPrimitive?.content
    }

    // ---------- backups ----------

    @Serializable
    data class BackupItem(val name: String, val size: Long, val created_at: Long)

    suspend fun backupList(ns: String): List<BackupItem> =
        json.decodeFromString(ListSerializer(BackupItem.serializer()), call("GET", "/api/backups/$ns").second.decodeToString())

    suspend fun backupPut(ns: String, name: String, data: ByteArray) {
        call("PUT", "/api/backups/$ns/${enc(name)}", data.toRequestBody(OCTET))
    }

    suspend fun backupGet(ns: String, name: String): ByteArray = call("GET", "/api/backups/$ns/${enc(name)}").second

    suspend fun backupDelete(ns: String, name: String) {
        call("DELETE", "/api/backups/$ns/${enc(name)}")
    }
}

