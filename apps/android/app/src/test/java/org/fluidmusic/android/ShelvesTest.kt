package org.fluidmusic.android

import org.fluidmusic.android.data.Album
import org.fluidmusic.android.data.Artist
import org.fluidmusic.android.data.ArtistRef
import org.fluidmusic.android.data.ItemKind
import org.fluidmusic.android.data.LibFilter
import org.fluidmusic.android.data.LibSize
import org.fluidmusic.android.data.LibSort
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.availableFilters
import org.fluidmusic.android.data.filterItems
import org.fluidmusic.android.data.homeTiles
import org.fluidmusic.android.data.libSize
import org.fluidmusic.android.data.libraryItems
import org.fluidmusic.android.data.sortItems
import org.fluidmusic.android.data.sortSongs
import org.fluidmusic.android.data.topArtists
import org.junit.Assert.assertEquals
import org.junit.Test

class ShelvesTest {
    private fun tr(id: Long, album: Long?, artist: Long, title: String, name: String) =
        Track(id = id, album_id = album, artist_id = artist, title = title, artist = name, album = album?.let { "Album $it" }, album_artist = name)

    private val tracks = listOf(
        tr(1, 10, 100, "Low Tide Letters", "Harbor Lights"),
        tr(2, 10, 100, "Static Bloom", "Harbor Lights"),
        tr(3, 11, 101, "Ember Road", "Juniper Vale"),
        tr(4, null, 102, "Voice memo", "Ola Brandt"),
    )
    private val albums = listOf(
        Album(10, "Salt & Static", "Harbor Lights", 100, 2026, 2, 0, 1),
        Album(11, "Quiet Hours", "Juniper Vale", 101, 2026, 1, 0, 3),
    )
    private val artists = listOf(Artist(100, "Harbor Lights", 1, 2), Artist(101, "Juniper Vale", 1, 1), Artist(102, "Ola Brandt", 0, 1))

    // Two songs of each album, so both count as albums (one song of an album is listed as a song).
    private val libTracks = tracks + tr(5, 11, 101, "Slow Water", "Juniper Vale")

    private fun items(plays: Map<Long, Int> = emptyMap(), liked: List<Track> = emptyList(), showLiked: Boolean = true, lib: List<Track> = libTracks) = libraryItems(
        albums, artists, lib, listOf(Playlist("p1", "Road trip", listOf("k|3"))), liked,
        resolve = { keys -> keys.mapNotNull { k -> tracks.firstOrNull { "k|${it.id}" == k } } },
        plays = { plays[it.id] ?: 0 }, showLiked = showLiked,
    )

    @Test
    fun picksALayoutForNoneOneAFewAndMany() {
        assertEquals(listOf(LibSize.Empty, LibSize.One, LibSize.Few, LibSize.Few, LibSize.Many), listOf(0, 1, 2, 11, 12).map(::libSize))
    }

    @Test
    fun listsEverythingAndOnlyTheChipsThereAre() {
        val all = items()
        assertEquals(listOf("liked", "playlist:p1", "album:10", "album:11", "artist:100", "artist:101", "artist:102", "song:4"), all.map { it.key })
        assertEquals(listOf(LibFilter.Playlists, LibFilter.Albums, LibFilter.Artists, LibFilter.Songs), availableFilters(all, 4))
        assertEquals(emptyList<LibFilter>(), availableFilters(emptyList(), 0))
        assertEquals(listOf("album:11", "artist:101"), filterItems(all, LibFilter.All, "JUNÍPER").map { it.key })
        assertEquals(listOf("liked", "playlist:p1"), filterItems(all, LibFilter.Playlists).map { it.key })
    }

    @Test
    fun listsOneSongOfAnAlbumAsThatSong() {
        assertEquals(listOf("liked", "playlist:p1", "album:10", "artist:100", "artist:101", "artist:102", "song:3", "song:4"), items(lib = tracks).map { it.key })
    }

    @Test
    fun sortsWithLikedSongsOnTop() {
        val all = items(plays = mapOf(1L to 5))
        assertEquals(listOf("liked", "album:10", "artist:100"), sortItems(all, LibSort.Played).take(3).map { it.key })
        assertEquals(
            listOf("Liked songs", "Harbor Lights", "Juniper Vale", "Ola Brandt", "Quiet Hours", "Road trip", "Salt & Static", "Voice memo"),
            sortItems(all, LibSort.Alpha).map { it.title },
        )
        assertEquals("playlist:p1", sortItems(all, LibSort.Creator).last().key)
        assertEquals(listOf(3L, 1L, 2L, 4L), sortSongs(tracks, LibSort.Alpha, { 0 }).map { it.id })
        assertEquals(listOf(1L, 2L), sortSongs(tracks, LibSort.Alpha, { 0 }, "album 10").map { it.id })
    }

    @Test
    fun fillsHomeTilesAndRanksArtists() {
        val all = items(plays = mapOf(3L to 4), liked = listOf(tracks[0]))
        assertEquals(listOf("album:11", "playlist:p1", "liked", "song:4", "album:10"), homeTiles(all).map { it.key })
        assertEquals(false, homeTiles(items()).any { it.key == "liked" })
        assertEquals(listOf("101", "100", "102"), topArtists(all).map { it.id })
    }

    @Test
    fun aSongIsUnderEveryArtist() {
        val both = tr(9, null, 100, "Together", "Harbor Lights, Ola Brandt").copy(artists = listOf(ArtistRef(100, "Harbor Lights"), ArtistRef(102, "Ola Brandt")))
        val list = items(plays = mapOf(9L to 3), lib = libTracks + both).filter { it.kind == ItemKind.Artist }
        assertEquals(mapOf("Harbor Lights" to 3, "Juniper Vale" to 0, "Ola Brandt" to 3), list.associate { it.title to it.played })
        assertEquals(listOf(100L), tracks[0].allArtists.map { it.id })
    }
}
