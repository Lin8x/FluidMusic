package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import java.io.File
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The library as it was last seen, so the app opens with your music at once
 * and refreshes it when the server answers. [server] is the address it came
 * from, or [THIS_DEVICE] (its own library has a new address each run).
 */
@Serializable
data class KeptLibrary(
    val server: String,
    val health: Health,
    val me: Me,
    val albums: List<Album>,
    val artists: List<Artist>,
    val tracks: List<Track>,
)

const val THIS_DEVICE = "this-device"

/** What a server's kept library is filed under. */
fun keptKey(c: ServerConn): String = if (c.local) THIS_DEVICE else c.filed

/**
 * Keeps a [KeptLibrary] in one encrypted file. The Keystore is slow with
 * megabytes, so it only seals a fresh key ([seal], [open]); the list itself is
 * encrypted with that key. Reads and writes block: call them off the main thread.
 */
class KeptLibraryFile(private val file: File, private val seal: (ByteArray) -> ByteArray, private val open: (ByteArray) -> ByteArray) {
    private var last: KeptLibrary? = null

    /** The library kept for [server], or null when there is none or it can't be read. */
    @Synchronized
    fun read(server: String): KeptLibrary? = runCatching {
        if (!file.exists()) return null
        val all = file.readBytes()
        val n = all[0].toInt() and 0xff
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(open(all.copyOfRange(1, 1 + n)), "AES"), GCMParameterSpec(128, all, 1 + n, IV))
        val text = c.doFinal(all, 1 + n + IV, all.size - 1 - n - IV).decodeToString()
        json.decodeFromString(KeptLibrary.serializer(), text).takeIf { it.server == server }?.also { last = it }
    }.getOrNull()

    /** Keeps [lib] in place of the last one. Does nothing when it's the same. */
    @Synchronized
    fun write(lib: KeptLibrary) {
        if (lib == last && file.exists()) return
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val sealed = seal(key)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
        val body = c.doFinal(json.encodeToString(KeptLibrary.serializer(), lib).encodeToByteArray())
        val tmp = File(file.path + ".tmp")
        tmp.outputStream().use {
            it.write(sealed.size)
            it.write(sealed)
            it.write(c.iv)
            it.write(body)
        }
        if (tmp.renameTo(file)) last = lib
    }

    @Synchronized
    fun clear() {
        last = null
        file.delete()
    }

    private companion object {
        const val IV = 12
    }
}

/** An album's page from the library already here, or null when it isn't in it. */
fun albumIn(id: Long, albums: List<Album>, tracks: List<Track>): AlbumDetail? {
    val a = albums.firstOrNull { it.id == id } ?: return null
    val songs = tracks.filter { it.album_id == id }.sortedWith(compareBy({ it.disc_no ?: 1 }, { it.track_no ?: 0 }, { it.id }))
    return if (songs.isEmpty()) null else AlbumDetail(a, songs)
}

/** An artist's page from the library already here, or null when they aren't in it. */
fun artistIn(id: Long, artists: List<Artist>, albums: List<Album>, tracks: List<Track>): ArtistDetail? {
    val a = artists.firstOrNull { it.id == id } ?: return null
    val songs = tracks.filter { it.isByArtist(id) }
    val theirs = albums.filter { it.album_artist_id == id }.sortedBy { it.year ?: 0 }
    return if (songs.isEmpty() && theirs.isEmpty()) null else ArtistDetail(a, theirs, songs)
}

/** How long to wait before trying the server again on its own: 3 seconds, then longer, up to a minute. */
fun retryWait(tries: Int): Long = minOf(60_000L, 3_000L shl tries.coerceIn(0, 5))
