package org.fluidmusic.android

import org.fluidmusic.android.data.Downloads
import org.fluidmusic.android.data.Track
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class DownloadsTest {
    private val server = "https://music.example"

    /** Lays out files the way a finished download leaves them. */
    private fun seeded(root: File, vararg ids: Long): Downloads {
        assertTrue(Downloads(root).keys.isEmpty())
        // The folder name doesn't matter when reading: the "server" file says whose songs they are.
        val dir = File(root, "any").apply { mkdirs() }
        File(dir, "server").writeText(server)
        ids.forEach { File(dir, "$it.audio").writeText("audio") }
        File(dir, "9.part").writeText("half")
        return Downloads(root)
    }

    @Test
    fun findsFinishedDownloadsOnly() {
        val root = Files.createTempDirectory("dl").toFile()
        val d = seeded(root, 1, 2)
        assertEquals(setOf("$server|1", "$server|2"), d.keys)
        assertTrue(d.has(server, Track(1)))
        assertTrue(!d.has(server, Track(9)))
        assertTrue(!d.has(null, Track(1)))
        root.deleteRecursively()
    }

    @Test
    fun removesDownloads() {
        val root = Files.createTempDirectory("dl").toFile()
        val d = seeded(root, 1, 2)
        d.removeAll()
        assertTrue(d.keys.isEmpty())
        assertNull(d.file(server, Track(1)))
        root.deleteRecursively()
    }
}
