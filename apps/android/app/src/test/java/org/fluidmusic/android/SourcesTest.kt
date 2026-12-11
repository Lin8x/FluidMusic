package org.fluidmusic.android

import org.fluidmusic.android.data.FolderState
import org.fluidmusic.android.data.LibraryFolder
import org.fluidmusic.android.data.folderName
import org.fluidmusic.android.data.folderState
import org.fluidmusic.android.data.friendlyPath
import org.fluidmusic.android.data.sourcesSummary
import org.junit.Assert.assertEquals
import org.junit.Test

class SourcesTest {
    private fun f(path: String, songs: Int = 0, exists: Boolean = true, readable: Boolean = true) =
        LibraryFolder(path, songs = songs, exists = exists, readable = readable)

    @Test
    fun states() {
        assertEquals(FolderState.Missing, folderState(f("/x", exists = false), false))
        assertEquals(FolderState.Blocked, folderState(f("/x", readable = false), true))
        assertEquals(FolderState.Scanning, folderState(f("/x"), true))
        assertEquals(FolderState.Empty, folderState(f("/x"), false))
        assertEquals(FolderState.Songs, folderState(f("/x", songs = 2), true))
    }

    @Test
    fun names() {
        assertEquals("Music", folderName("/storage/emulated/0/Music/"))
        assertEquals("Internal storage › Music", friendlyPath("/storage/emulated/0/Music"))
        assertEquals("Internal storage", friendlyPath("/storage/emulated/0"))
        assertEquals("SD card › Albums › Jazz", friendlyPath("/storage/1A2B-3C4D/Albums/Jazz"))
        assertEquals("/music", friendlyPath("/music"))
    }

    @Test
    fun summary() {
        assertEquals("No music found in this folder yet.", sourcesSummary(listOf(f("/m")), false))
        assertEquals("Reading 2 folders…", sourcesSummary(listOf(f("/m"), f("/n")), true))
        assertEquals("3 songs from 2 folders", sourcesSummary(listOf(f("/m", songs = 3), f("/n")), false))
    }
}
