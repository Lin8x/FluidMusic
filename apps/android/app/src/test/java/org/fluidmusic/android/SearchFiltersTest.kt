package org.fluidmusic.android

import org.fluidmusic.android.data.Facet
import org.fluidmusic.android.data.Filters
import org.fluidmusic.android.data.Hit
import org.fluidmusic.android.data.Kind
import org.fluidmusic.android.data.active
import org.fluidmusic.android.data.filtered
import org.fluidmusic.android.data.kindCounts
import org.fluidmusic.android.data.options
import org.fluidmusic.android.data.toggle
import org.fluidmusic.android.data.Within
import org.fluidmusic.android.data.formatOf
import org.fluidmusic.android.data.matchesWithin
import org.fluidmusic.android.data.withinCounts
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchFiltersTest {
    private val hits = listOf(
        Hit("a", Kind.Song, "Your library", "In your library", "Lossless", 200, 2021, "Folk"),
        Hit("b", Kind.Song, "Jamendo", "Free download", "Standard", 120, 2014, "Jazz", "CC BY"),
        Hit("c", Kind.Album, "Your library", "In your library", year = 2021, genre = "Folk"),
        Hit("d", Kind.Station, "Radio", "Stream only", genre = "Jazz"),
    )

    @Test
    fun offersOnlyWhatIsThereWithCounts() {
        assertEquals(listOf(Kind.Song to 2, Kind.Album to 1, Kind.Station to 1), hits.kindCounts(Filters()))
        assertEquals(listOf("Your library 2", "Radio 1", "Jamendo 1"), hits.options(Filters(), Facet.Src).map { "${it.value} ${it.count}" })
    }

    @Test
    fun combinesFiltersAndClearsThem() {
        val f = Filters().toggle(Facet.Genre, "Jazz").copy(length = "Under 3 min")
        assertEquals(listOf("b"), hits.filtered(f).map { it.ref })
        assertEquals(listOf("Jazz", "Under 3 min"), f.active().map { it.first })
        assertEquals(listOf("b", "d"), hits.filtered(f.active()[1].second(f)).map { it.ref })
    }
}

class NetStateTest {
    @Test
    fun tellsNoInternetApartFromServerDown() {
        assertEquals(org.fluidmusic.android.data.NetState.Ok, org.fluidmusic.android.data.netStateOf(true, false))
        assertEquals(org.fluidmusic.android.data.NetState.NoInternetServer, org.fluidmusic.android.data.netStateOf(false, false))
        assertEquals(org.fluidmusic.android.data.NetState.NoConnection, org.fluidmusic.android.data.netStateOf(false, true))
        assertEquals(org.fluidmusic.android.data.NetState.ServerDown, org.fluidmusic.android.data.netStateOf(true, true))
    }

    @Test
    fun searchesInSongNamesArtistsOrAlbums() {
        val list = listOf(
            Hit("by", Kind.Song, "Your library", title = "Rain", artist = "Björk", album = "Post"),
            Hit("named", Kind.Song, "Your library", title = "Bjork Forever", artist = "Someone", album = "Odes"),
            Hit("artist", Kind.Artist, "Your library", title = "Björk", artist = "Björk"),
            Hit("album", Kind.Album, "Your library", title = "Bjork Live", artist = "Various", album = "Bjork Live"),
        )
        val f = Filters(q = "bjork")
        assertEquals(listOf("by", "named", "artist", "album"), list.filtered(f).map { it.ref })
        assertEquals(listOf("by", "artist"), list.filtered(f.copy(within = Within.Artists)).map { it.ref })
        assertEquals(listOf("named", "artist", "album"), list.filtered(f.copy(within = Within.Titles)).map { it.ref })
        assertEquals(listOf("album"), list.filtered(f.copy(within = Within.Albums)).map { it.ref })
        assertEquals(listOf(Within.Everything to 4, Within.Titles to 3, Within.Artists to 2, Within.Albums to 1, Within.Playlists to 0), list.withinCounts(f))
        assertTrue(matchesWithin(null, "Daft Punk", null, Within.Artists, "punk daft"))
    }

    @Test
    fun searchesInPlaylists() {
        val list = listOf(
            Hit("song", Kind.Song, "Your library", title = "Night"),
            Hit("mine", Kind.Playlist, "Your library"),
            Hit("yt", Kind.Playlist, "YouTube", artist = "Harbor Lights"),
        )
        // Keeps what the service found, whatever its name.
        assertEquals(listOf("mine", "yt"), list.filtered(Filters(q = "night", within = Within.Playlists)).map { it.ref })
        assertEquals(listOf(Kind.Song to 1, Kind.Playlist to 2), list.kindCounts(Filters()))
        assertTrue(org.fluidmusic.android.data.nameMatches("Café Jazz", "cafe"))
        assertTrue(!org.fluidmusic.android.data.nameMatches("Gym", "  "))
    }

    @Test
    fun filtersByArtistAlbumAndFileType() {
        val list = listOf(
            Hit("a", Kind.Song, "Your library", artist = "Nina", album = "Blue", format = formatOf("FLAC")),
            Hit("b", Kind.Song, "Your library", artist = "Nina", album = "Red", format = formatOf("MP3")),
            Hit("c", Kind.Song, "Your library", artist = "Otis", album = "Blue", format = formatOf("PCM")),
            Hit("d", Kind.Album, "Your library", artist = "Otis", album = "Blue"),
        )
        assertEquals(listOf("Nina 2", "Otis 2"), list.options(Filters(), Facet.Artist).map { "${it.value} ${it.count}" })
        assertEquals(listOf("Blue 2", "Red 1"), list.options(Filters(), Facet.Album).map { "${it.value} ${it.count}" })
        assertEquals(listOf("FLAC", "MP3", "WAV"), list.options(Filters(), Facet.Format).map { it.value })
        val f = Filters().toggle(Facet.Artist, "Nina").toggle(Facet.Format, "MP3")
        assertEquals(listOf("b"), list.filtered(f).map { it.ref })
        assertEquals(listOf("Nina", "MP3"), f.active().map { it.first })
    }
}
