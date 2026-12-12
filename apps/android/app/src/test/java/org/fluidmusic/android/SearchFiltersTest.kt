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
}
