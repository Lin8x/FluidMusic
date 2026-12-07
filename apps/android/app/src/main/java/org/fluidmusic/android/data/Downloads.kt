package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.security.MessageDigest

/**
 * Offline downloads: songs you choose are kept whole in the app's private
 * storage, one folder per server, and play from there with or without a
 * connection. File names hold no token or personal data.
 */
class Downloads(private val root: File) {
    /** Keys (`server|trackId`) of the songs on this device. */
    var keys by mutableStateOf(scan())
        private set

    /** Progress of the download running now (done, total), if any. */
    var progress by mutableStateOf<Pair<Int, Int>?>(null)
        private set

    private fun scan(): Set<String> = root.listFiles()?.flatMap { dir ->
        val url = File(dir, "server").takeIf { it.exists() }?.readText() ?: return@flatMap emptyList()
        dir.listFiles()?.mapNotNull { f -> f.name.removeSuffix(".audio").toLongOrNull()?.takeIf { f.name.endsWith(".audio") }?.let { "$url|$it" } } ?: emptyList()
    }?.toSet() ?: emptySet()

    private fun dirFor(server: String): File {
        val h = MessageDigest.getInstance("SHA-256").digest(server.encodeToByteArray()).take(8).joinToString("") { "%02x".format(it) }
        return File(root, h)
    }

    private fun fileFor(server: String, id: Long) = File(dirFor(server), "$id.audio")

    fun has(server: String?, t: Track) = server != null && t.isLibrary && "$server|${t.id}" in keys

    /** The downloaded copy of a song, if there is one. */
    fun file(server: String?, t: Track): File? = if (has(server, t)) fileFor(server!!, t.id).takeIf { it.exists() } else null

    /** Keeps these songs on this device at original quality. Returns how many failed. */
    suspend fun download(api: Api, server: String, list: List<Track>): Int = withContext(Dispatchers.IO) {
        if (progress != null) return@withContext 0
        val todo = list.filter { it.isLibrary && !has(server, it) }
        if (todo.isEmpty()) return@withContext 0
        val dir = dirFor(server).apply { mkdirs() }
        File(dir, "server").writeText(server)
        var failed = 0
        progress = 0 to todo.size
        todo.forEachIndexed { i, t ->
            val ok = runCatching {
                val req = Request.Builder().url(api.streamUrl(t.id, "Original", false)).build()
                Api.defaultClient.newCall(req).execute().use { r ->
                    if (r.code != 200) error("HTTP ${r.code}")
                    val part = File(dir, "${t.id}.part")
                    part.outputStream().use { out -> (r.body ?: error("empty")).byteStream().copyTo(out) }
                    check(part.renameTo(fileFor(server, t.id)))
                }
            }.isSuccess
            if (ok) keys = keys + "$server|${t.id}" else failed++
            progress = (i + 1) to todo.size
        }
        progress = null
        failed
    }

    /** Removes these songs from this device (they stay on the server). */
    fun remove(server: String, list: List<Track>) {
        list.forEach { fileFor(server, it.id).delete() }
        keys = keys - list.map { "$server|${it.id}" }.toSet()
    }

    fun removeAll() {
        root.deleteRecursively()
        keys = emptySet()
    }
}

/** The library list as last seen, so the app opens offline when songs are downloaded. */
@kotlinx.serialization.Serializable
data class LibrarySnapshot(val server: String, val albums: List<Album>, val artists: List<Artist>, val tracks: List<Track>)
