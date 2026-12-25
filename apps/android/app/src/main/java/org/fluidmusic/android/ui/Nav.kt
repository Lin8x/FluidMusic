package org.fluidmusic.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

sealed interface Route {
    data object Home : Route
    data object Library : Route
    data class Search(val q: String = "", val within: org.fluidmusic.android.data.Within = org.fluidmusic.android.data.Within.Everything) : Route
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
    data object Queue : Route
    data object Radio : Route
    data object Podcasts : Route
    data class Podcast(val feed: String) : Route
    data object NowPlaying : Route
    data object AddMusic : Route
    data class Settings(val section: String? = null) : Route
}

/** A simple back stack; the system Back button pops it. */
object Nav {
    var stack by mutableStateOf(listOf<Route>(Route.Home))
        private set
    val current get() = stack.last()

    fun go(r: Route) {
        if (current != r) stack = (stack + r).takeLast(50)
    }

    /** Switches tabs: replaces the stack. */
    fun tab(r: Route) {
        stack = listOf(r)
    }

    fun back(): Boolean {
        if (stack.size <= 1) return false
        stack = stack.dropLast(1)
        return true
    }
}
