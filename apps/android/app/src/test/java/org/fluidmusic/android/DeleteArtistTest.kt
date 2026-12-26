package org.fluidmusic.android

import org.fluidmusic.android.data.Album
import org.fluidmusic.android.data.Artist
import org.fluidmusic.android.data.ArtistDetail
import org.fluidmusic.android.data.ArtistRef
import org.fluidmusic.android.data.NotDeleted
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.ui.PartlyDeleted
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the "Delete artist" dialog says goes and stays. The same cases as the desktop app's DeleteSong.test.tsx. */
class DeleteArtistTest {
    private val harbor = ArtistRef(1, "Harbor Lights")
    private val low = Track(id = 7, album_id = 1, artist_id = 1, title = "Low Tide", artist = "Harbor Lights", artists = listOf(harbor))
    private val both = Track(id = 8, album_id = 1, artist_id = 1, title = "Both", artist = "Harbor Lights, Mira Vale", artists = listOf(harbor, ArtistRef(2, "Mira Vale")))

    private fun detail(onAlbum: Int) =
        ArtistDetail(Artist(1, "Harbor Lights"), listOf(Album(1, "Salt", track_count = onAlbum)), listOf(low, both))

    @Test
    fun namesTheSongsWithOtherArtists() = assertEquals(listOf(both), detail(2).shared)

    @Test
    fun countsSongsByOthersThatStay() {
        assertEquals(0, detail(2).songsByOthers)
        assertEquals(3, detail(5).songsByOthers)
    }

    @Test
    fun saysHowFarItGot() = assertEquals(
        "Deleted 1 of 2 songs. The rest couldn't be deleted: no space",
        PartlyDeleted(listOf(NotDeleted(8, 409, "no space")), 2).message,
    )
}
