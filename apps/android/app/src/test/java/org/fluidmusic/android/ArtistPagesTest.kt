package org.fluidmusic.android

import org.fluidmusic.android.data.ArtistRef
import org.fluidmusic.android.data.NamePart
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.nameKey
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.plainName
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/** The same cases as the desktop app's artistPages.test.ts. */
class ArtistPagesTest {
    private fun names(parts: List<NamePart>) = parts.mapNotNull { it.to?.name }
    private fun text(parts: List<NamePart>) = parts.joinToString("") { it.text }

    @Test
    fun leavesOutWhatYouTubeAdds() {
        assertEquals("Tide Pool", plainName("Tide Pool - Topic"))
        assertEquals("Okon", plainName("OkonVEVO"))
        assertEquals("Vevo", plainName("Vevo"))
        assertEquals(nameKey("okon"), nameKey("Okon - Topic"))
        assertNotEquals(nameKey("!!!"), nameKey("???"))
    }

    @Test
    fun opensEachNameOnItsOwn() {
        val parts = nameParts("Tide Pool, Okon feat. Salt Flats")
        assertEquals(listOf("Tide Pool", "Okon", "Salt Flats"), names(parts))
        assertEquals("Tide Pool, Okon feat. Salt Flats", text(parts))
        assertEquals(listOf("Low Tide", "Okon"), names(nameParts("Low Tide (feat. Okon)")))
        // One artist with a comma in the name.
        assertEquals(listOf("Tyler, the Creator"), names(nameParts("Tyler, the Creator")))
        // "&" tells two artists apart only when you have one of them.
        assertEquals(listOf("Okon & Tide Pool"), names(nameParts("Okon & Tide Pool")))
        assertEquals(listOf("Okon", "Tide Pool"), names(nameParts("Okon & Tide Pool", setOf("okon"))))
        assertEquals(listOf("Mira Vale", "Okon", "Tide Pool"), names(nameParts("Mira Vale, Okon & Tide Pool")))
    }

    @Test
    fun aSongsArtistsOpenById() {
        val t = Track(
            id = 1, artist_id = 2, title = "Low Tide", artist = "Okon, Tide Pool", duration_ms = 1000, codec = "FLAC",
            artists = listOf(ArtistRef(2, "Okon"), ArtistRef(5, "Tide Pool")),
        )
        assertEquals(listOf(2L, 5L), t.nameParts().mapNotNull { it.to?.id })
        // Known by another name since a merge.
        assertEquals("Okon, Tide Pool", text(t.copy(artist = "Okn, Tide Pool").nameParts()))
    }

    @Test
    fun nobodyHasNoPage() {
        assertEquals(emptyList<String>(), names(nameParts("YouTube")))
        assertEquals(emptyList<String>(), names(nameParts("Unknown artist")))
        assertEquals(emptyList<NamePart>(), nameParts(null))
        assertEquals(emptyList<String>(), names(Track(id = 1, title = "Low Tide", duration_ms = 1000, codec = "FLAC").nameParts()))
    }
}
