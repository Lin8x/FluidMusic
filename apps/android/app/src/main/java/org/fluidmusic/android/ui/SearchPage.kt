package org.fluidmusic.android.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.fluidmusic.android.data.ExternalResult
import org.fluidmusic.android.data.Filters
import org.fluidmusic.android.data.SearchResults
import org.fluidmusic.android.data.Station
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.Within

/**
 * One search: what was typed, what it found and how its page was left. It
 * belongs to its place in the history (Route.Search), so opening a song, a
 * playlist or another tab and coming back shows it again as it was. Only in
 * memory, and gone when the profile changes.
 */
class SearchPage(typed: String, within: Within) {
    var q by mutableStateOf(typed)
        private set

    /** "Search in" stays as you set it while you type; the other filters start over. */
    var within by mutableStateOf(within)
    var filters by mutableStateOf(Filters())

    var res by mutableStateOf<SearchResults?>(null)
    /** Songs found on free music sites: null until searched. */
    var found by mutableStateOf<List<Track>?>(null)
    var finding by mutableStateOf(false)
    var findError by mutableStateOf<String?>(null)
    var stations by mutableStateOf<List<Station>>(emptyList())
    var plug by mutableStateOf<List<Track>>(emptyList())
    var ext by mutableStateOf<ExternalResult?>(null)
    var extBusy by mutableStateOf(false)

    // What each online source last answered, so coming back doesn't ask again.
    var foundFor: Any? = null
    var stationsFor: Any? = null
    var plugFor: Any? = null
    var extFor: Any? = null

    // Parts opened with See more.
    var allSongs by mutableStateOf(false)
    var loose by mutableStateOf(false)
    var openArtist by mutableStateOf(false)
    var openSongs by mutableStateOf(false)
    var openOther by mutableStateOf(false)
    var openFree by mutableStateOf(false)
    var openLists by mutableStateOf(false)

    /** Songs picked to download together. */
    val pick = Picker()

    /** How far down the page is. */
    val list = LazyListState()

    fun type(v: String) {
        if (v == q) return
        q = v
        pick.stop()
        filters = Filters()
        allSongs = false
        loose = false
        openArtist = false
        openSongs = false
        openOther = false
        openFree = false
        openLists = false
    }
}
