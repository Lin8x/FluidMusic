package org.fluidmusic.android

import org.fluidmusic.android.data.Album
import org.fluidmusic.android.data.Artist
import org.fluidmusic.android.data.Health
import org.fluidmusic.android.data.KeptLibrary
import org.fluidmusic.android.data.KeptLibraryFile
import org.fluidmusic.android.data.Me
import org.fluidmusic.android.data.ServerConn
import org.fluidmusic.android.data.THIS_DEVICE
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.albumIn
import org.fluidmusic.android.data.artistIn
import org.fluidmusic.android.data.keptKey
import org.fluidmusic.android.data.retryWait
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class KeptLibraryTest {
    private val root = Files.createTempDirectory("kept").toFile()
    private val file = File(root, "library-list")
    private fun flip(b: ByteArray) = ByteArray(b.size) { (b[it].toInt() xor 0x5a).toByte() }
    private var seals = 0
    private fun store() = KeptLibraryFile(file, { seals++; flip(it) }, ::flip)

    private val albums = listOf(Album(1, "Low Tide", album_artist_id = 7), Album(2, "Empty"))
    private val artists = listOf(Artist(7, "Harbor Lights"), Artist(8, "Nobody"))
    private val tracks = listOf(
        Track(12, album_id = 1, artist_id = 7, title = "Second", artist = "Harbor Lights", track_no = 2),
        Track(11, album_id = 1, artist_id = 7, title = "First", artist = "Harbor Lights", track_no = 1),
        Track(13, title = "Loose"),
    )
    private val lib = KeptLibrary("https://music.example", Health(true, "srv"), Me(1, "sam", "admin"), albums, artists, tracks)

    @After
    fun tidy() {
        root.deleteRecursively()
    }

    @Test
    fun opensAsItWasLastSeen() {
        store().write(lib)
        assertEquals(lib, store().read("https://music.example"))
        // The names of your songs aren't readable in the file.
        assertFalse(String(file.readBytes(), Charsets.ISO_8859_1).contains("Harbor"))
    }

    @Test
    fun onlyForTheServerItCameFrom() {
        store().write(lib)
        assertNull(store().read("https://other.example"))
    }

    @Test
    fun nothingWhenMissingDamagedOrCleared() {
        assertNull(store().read(lib.server))
        file.writeBytes(byteArrayOf(9, 1, 2))
        assertNull(store().read(lib.server))
        store().write(lib)
        file.writeBytes(file.readBytes().also { it[it.size - 1] = (it.last() + 1).toByte() })
        assertNull(store().read(lib.server))
        store().apply { write(lib); clear() }
        assertNull(store().read(lib.server))
    }

    @Test
    fun writesOnlyWhatChanged() {
        val s = store()
        s.write(lib)
        s.write(lib.copy())
        assertEquals(1, seals)
        s.write(lib.copy(tracks = tracks.drop(1)))
        assertEquals(2, seals)
    }

    @Test
    fun thisDevicesLibraryKeepsItsPlaceWhenItsAddressChanges() {
        assertEquals(THIS_DEVICE, keptKey(ServerConn("http://127.0.0.1:4001", "a", local = true)))
        assertEquals(keptKey(ServerConn("http://127.0.0.1:4001", "a", local = true)), keptKey(ServerConn("http://127.0.0.1:5002", "b", local = true)))
        assertEquals("https://music.example", keptKey(ServerConn("https://music.example", "a")))
    }

    @Test
    fun albumAndArtistPagesFromTheLibraryHere() {
        assertEquals(listOf(11L, 12L), albumIn(1, albums, tracks)?.tracks?.map { it.id })
        assertNull(albumIn(2, albums, tracks))
        assertNull(albumIn(3, albums, tracks))
        val a = artistIn(7, artists, albums, tracks)
        assertEquals(2, a?.tracks?.size)
        assertEquals(listOf("Low Tide"), a?.albums?.map { it.title })
        assertNull(artistIn(8, artists, albums, tracks))
    }

    @Test
    fun triesTheServerAgainLessOften() {
        assertEquals(3_000L, retryWait(0))
        assertTrue(retryWait(1) > retryWait(0))
        assertEquals(60_000L, retryWait(9))
    }
}
