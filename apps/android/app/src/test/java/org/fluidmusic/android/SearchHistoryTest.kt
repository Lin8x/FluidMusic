package org.fluidmusic.android

import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.SEARCHES_MAX
import org.fluidmusic.android.data.SearchEntry
import org.fluidmusic.android.data.addSearch
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.recentFor
import org.junit.Assert.assertEquals
import org.junit.Test

/** Same expectations as searchHistory.test.ts on desktop. */
class SearchHistoryTest {
    private val min = 60_000L

    @Test
    fun newestFirstAndTheSameWordsOnce() {
        var l = addSearch(emptyList(), "Harbor Lights", 0)
        l = addSearch(l, "mira vale", 5 * min)
        l = addSearch(l, "  harbor   lights ", 10 * min)
        assertEquals(listOf(SearchEntry("harbor lights", 10 * min), SearchEntry("mira vale", 5 * min)), l)
    }

    @Test
    fun aHalfTypedSearchIsReplacedButNotAnOldOne() {
        assertEquals(listOf("harbor lights"), addSearch(addSearch(emptyList(), "harb", 0), "harbor lights", 5_000).map { it.q })
        assertEquals(listOf("harbor lights", "harbor"), addSearch(addSearch(emptyList(), "harbor", 0), "harbor lights", 5 * min).map { it.q })
    }

    @Test
    fun blanksAreSkippedAndTheListIsLimited() {
        assertEquals(emptyList<SearchEntry>(), addSearch(emptyList(), " ", 0))
        assertEquals(emptyList<SearchEntry>(), addSearch(emptyList(), "a", 0))
        val l = (0 until SEARCHES_MAX + 5).fold(emptyList<SearchEntry>()) { l, i -> addSearch(l, "song $i", i * 2 * min) }
        assertEquals(SEARCHES_MAX, l.size)
    }

    @Test
    fun showsTheLastFiveOrThoseThatFit() {
        val l = listOf("tidal", "mira vale", "harbor lights", "low tide", "glass", "ember").mapIndexed { i, q -> SearchEntry(q, 100L - i) }
        assertEquals(listOf("tidal", "mira vale", "harbor lights", "low tide", "glass"), recentFor(l, "").map { it.q })
        assertEquals(listOf("tidal", "low tide"), recentFor(l, "Tid").map { it.q })
        assertEquals(emptyList<String>(), recentFor(l, "tidal").map { it.q })
    }

    @Test
    fun savedWithTheProfile() {
        val d = ProfileData(searches = listOf(SearchEntry("glass", 5)))
        assertEquals(d, json.decodeFromString(ProfileData.serializer(), json.encodeToString(ProfileData.serializer(), d)))
    }
}
