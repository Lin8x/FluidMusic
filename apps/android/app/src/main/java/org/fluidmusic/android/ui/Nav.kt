package org.fluidmusic.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

sealed interface Route {
    data object Home : Route
    data object Library : Route
    /** Each search keeps its own [page], so going back to it finds it as it was left. */
    class Search(q: String = "", within: org.fluidmusic.android.data.Within = org.fluidmusic.android.data.Within.Everything) : Route {
        val page = SearchPage(q, within)
    }
    data object Albums : Route
    data class Album(val id: Long) : Route
    data object Artists : Route
    data class Artist(val id: Long) : Route
    /** An artist by name: one you have no songs by. */
    data class ArtistNamed(val name: String) : Route
    data class ArtistAdd(val id: Long) : Route
    data object Songs : Route
    data object Hidden : Route
    data class EditSong(val id: Long) : Route
    /** [found] is a song that isn't in your library, with its picture's id in [image] when it isn't the song's own. */
    data class SongInfo(val id: Long, val found: org.fluidmusic.android.data.Track? = null, val image: String? = null) : Route
    /** Finding, writing and timing a song's lyrics. */
    data class Lyrics(val id: Long, val edit: Boolean = false) : Route
    data object Liked : Route
    data class Playlist(val id: String) : Route
    /** A playlist found online: its songs. */
    data class OnlinePlaylist(val list: org.fluidmusic.android.data.ExternalPlaylist) : Route
    data object Queue : Route
    /** Songs on their way into the library, and the ones that didn't download. */
    data object Downloads : Route
    data object Radio : Route
    data object Podcasts : Route
    data class Podcast(val feed: String) : Route
    data object NowPlaying : Route
    data object AddMusic : Route
    /** Bringing music over from other apps; [from] is the app it's in now. */
    data class Bring(val from: String? = null) : Route
    data class Settings(val section: String? = null) : Route
}

/** A simple back stack; the system Back button pops it. */
object Nav {
    var stack by mutableStateOf(listOf<Route>(Route.Home))
        private set
    val current get() = stack.last()

    /** The last search open: the Search tab returns to it. */
    private var search = Route.Search()

    fun go(r: Route) {
        if (current != r) stack = (stack + r).takeLast(50)
        if (r is Route.Search) search = r
    }

    /** Switches tabs: replaces the stack. Search comes back as you left it. */
    fun tab(r: Route) {
        stack = listOf(if (r is Route.Search) search else r)
    }

    /** Another profile: forgets the searches and the pages visited. */
    fun forget() {
        search = Route.Search()
        val r = current
        stack = listOf(if (r is Route.Search || r is Route.OnlinePlaylist) Route.Home else r)
    }

    fun back(): Boolean {
        if (stack.size <= 1) return false
        stack = stack.dropLast(1)
        (current as? Route.Search)?.let { search = it }
        return true
    }
}
