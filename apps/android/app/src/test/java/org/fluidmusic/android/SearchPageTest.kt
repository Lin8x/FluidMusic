package org.fluidmusic.android

import kotlinx.serialization.json.Json
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.ExternalPlaylist
import org.fluidmusic.android.data.Filters
import org.fluidmusic.android.data.Kind
import org.fluidmusic.android.data.OnlinePlaylist
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.ServicePrefs
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.Within
import org.fluidmusic.android.data.playlistRequest
import org.fluidmusic.android.ui.Nav
import org.fluidmusic.android.ui.Route
import org.fluidmusic.android.ui.whyNoSongs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Going back to a search finds it as it was left, and playlists found online open to their songs. */
class SearchPageTest {
    private val list = ExternalPlaylist("youtube", "PL1", "Harbor mix", url = "https://www.youtube.com/playlist?list=PL1")
    private fun open() = (Nav.current as Route.Search).page

    @Before
    fun start() {
        Nav.tab(Route.Home)
        Nav.forget()
    }

    @Test
    fun aSearchComesBackAsItWas() {
        Nav.tab(Route.Search())
        val page = open()
        page.type("harbor lights")
        page.within = Within.Playlists
        page.openLists = true
        Nav.go(Route.OnlinePlaylist(list))
        assertTrue(Nav.back())
        assertSame(page, open())
        assertEquals("harbor lights", open().q)
        // From another tab too, and pressing the tab again doesn't erase it.
        Nav.tab(Route.Home)
        Nav.tab(Route.Search())
        Nav.tab(Route.Search())
        assertSame(page, open())
        assertEquals(Within.Playlists, open().within)
        assertTrue(open().openLists)
    }

    @Test
    fun twoSearchesAreApart() {
        Nav.go(Route.Search("harbor lights"))
        Nav.go(Route.Search("okon", Within.Artists))
        assertEquals("okon", open().q)
        Nav.back()
        assertEquals("harbor lights", open().q)
        Nav.tab(Route.Search())
        assertEquals("harbor lights", open().q)
    }

    @Test
    fun typingStartsTheFiltersOver() {
        Nav.go(Route.Search("harbor", Within.Playlists))
        open().filters = Filters(kind = Kind.Album)
        open().type("harbor")
        assertEquals(Kind.Album, open().filters.kind)
        open().type("harbor l")
        assertNull(open().filters.kind)
        assertEquals(Within.Playlists, open().within)
    }

    @Test
    fun anotherProfileSeesNothing() {
        Nav.go(Route.Search("harbor lights"))
        Nav.go(Route.OnlinePlaylist(list))
        Nav.forget()
        assertEquals(listOf<Route>(Route.Home), Nav.stack)
        Nav.tab(Route.Search())
        assertEquals("", open().q)
    }

    @Test
    fun asksForAPlaylistsSongs() {
        assertNull(Settings().playlistRequest(list).key)
        val s = Settings(services = mapOf(ServiceIds.SPOTIFY to ServicePrefs(clientId = " a ", clientSecret = "b")))
        assertEquals("a", s.playlistRequest(list.copy(service = "spotify")).key?.client_id)
        val got = Json { ignoreUnknownKeys = true }.decodeFromString<OnlinePlaylist>(
            """{"title":null,"count":2,"more":true,"new":1,"songs":[{"service":"youtube","id":"a","title":"Low Tide","url":"u","score":0}]}""",
        )
        assertEquals("Low Tide", got.songs.single().title)
        assertTrue(got.more)
        assertTrue(whyNoSongs(ApiException(404, "x")).contains("needs an update"))
        assertEquals("YouTube didn't answer", whyNoSongs(ApiException(502, "YouTube didn't answer")))
    }
}
