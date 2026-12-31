package org.fluidmusic.android

import java.time.LocalDate
import org.fluidmusic.android.data.Choice
import org.fluidmusic.android.data.ImportItem
import org.fluidmusic.android.data.ImportOrder
import org.fluidmusic.android.data.ImportPlaylist
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.MissingSort
import org.fluidmusic.android.data.OnlineList
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.PhoneJob
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.SongToGet
import org.fluidmusic.android.data.againJobs
import org.fluidmusic.android.data.keptJobs
import org.fluidmusic.android.data.putBack
import org.fluidmusic.android.data.sizeLine
import org.fluidmusic.android.data.sizeOf
import org.fluidmusic.android.data.toSave
import org.fluidmusic.android.data.trimJobs
import org.fluidmusic.android.data.Period
import org.fluidmusic.android.data.choose
import org.fluidmusic.android.data.countOf
import org.fluidmusic.android.data.daysOf
import org.fluidmusic.android.data.everything
import org.fluidmusic.android.data.lookAgain
import org.fluidmusic.android.data.missingSongs
import org.fluidmusic.android.data.searchItems
import org.fluidmusic.android.data.yearsOf
import org.junit.Assert.assertEquals
import org.junit.Test

/** Same expectations as the desktop's choose.test.ts and bring.test.ts. */
class ChooseMusicTest {
    private fun song(title: String, added: String? = null) = ImportItem(title, "Mira", added = added)
    private val r = ImportResult(
        "CSV",
        listOf(
            ImportPlaylist("Road", listOf(song("Glass", "2019-05-01"), song("Tide", "2024-06-01"), song("Neon"), song("Café", "2022-01-01"))),
            ImportPlaylist("Rain", listOf(song("Fog", "2024-12-01"))),
        ),
        listOf(song("Heart", "2020-02-02")),
    )
    private val all = everything(r)
    private val today = LocalDate.of(2025, 1, 1)
    private fun road(c: Choice) = choose(r, c, today).playlists.first { it.name == "Road" }.items.map { it.title }

    @Test
    fun bringsEverythingWhenNothingIsTouched() {
        assertEquals(r, choose(r, all))
        assertEquals(6, countOf(r))
        assertEquals(2019..2024, yearsOf(r))
    }

    @Test
    fun sortsByWhenSongsWereAddedThenKeepsTheFirst() {
        assertEquals(listOf("Tide", "Café", "Glass", "Neon"), road(all.copy(order = ImportOrder.Newest)))
        assertEquals(listOf("Glass", "Café", "Tide", "Neon"), road(all.copy(order = ImportOrder.Oldest)))
        assertEquals(listOf("Tide", "Café"), road(all.copy(order = ImportOrder.Newest, most = 2)))
    }

    @Test
    fun keepsAPeriod() {
        assertEquals("2024-01-01", daysOf(all.copy(period = Period.Year), today)!!.first)
        assertEquals(listOf("Tide"), road(all.copy(period = Period.Year)))
        // Years the wrong way round still work.
        val c = all.copy(period = Period.Between, from = 2022, to = 2019)
        assertEquals(listOf("Glass", "Café"), road(c))
        assertEquals(listOf("Road"), choose(r, c).playlists.map { it.name })
    }

    @Test
    fun stopsAtTheSizeLimit() {
        // About 3.4 MB a song when its length isn't known.
        val c = choose(r, all.copy(size = 12))
        assertEquals(1, c.likes.size)
        assertEquals(listOf(listOf("Glass", "Tide")), c.playlists.map { p -> p.items.map { it.title } })
        assertEquals(960_000L, sizeOf(listOf(song("A").copy(ms = 60_000), song("B").copy(track_id = 1))))
        assertEquals(listOf("250 MB", "1 GB", "3.4 GB"), listOf(250_000_000L, 1_000_000_000L, 3_400_000_000L).map(::sizeLine))
    }

    @Test
    fun putsRemovedSongsBackInTheirPlaces() {
        val (a, b, c, d) = listOf("a", "b", "c", "d").map { OnlineSong("none:$it", title = it) }
        val found = b.copy(url = "https://www.youtube.com/watch?v=abc_DEF-123")
        assertEquals(listOf(a, found, c, d), putBack(listOf(a, b, c, d), setOf(a, c), listOf(found, d)))
        assertEquals(
            listOf(SongToGet("b", null, null, found.url)),
            toSave(Playlist("1", "P", online = OnlineList("import:1", "s", listOf(a, found, OnlineSong(found.url), found.copy(key = "k"))))),
        )
    }

    @Test
    fun keepsAndRetriesDownloads() {
        val jobs = listOf("queued", "running", "failed", "done").map { PhoneJob(it, "u", false, state = it, progress = 40f, error = "no") }
        assertEquals(listOf("queued", "queued", "failed"), keptJobs(jobs).map { it.state })
        assertEquals(listOf("queued", "running", "queued", "done"), againJobs(jobs).map { it.state })
        assertEquals(30, trimJobs(List(40) { jobs[3] }).size)
        assertEquals(40, trimJobs(List(40) { jobs[2] }).size)
    }

    @Test
    fun leavesOutListsAndSongs() {
        val c = choose(r, all.copy(off = setOf("likes", "1", "0:1")))
        assertEquals(emptyList<ImportItem>(), c.likes)
        assertEquals(listOf(listOf("Glass", "Neon", "Café")), c.playlists.map { p -> p.items.map { it.title } })
        assertEquals(listOf(3), searchItems(r.playlists[0].items, "cafe mira"))
    }

    @Test
    fun searchesAndSortsWhatWasntFound() {
        val songs = listOf(
            OnlineSong("none:x", title = "Tide", artist = "Mira"),
            OnlineSong("https://www.youtube.com/watch?v=abc_DEF-123", title = "Glass", artist = "Mira"),
            OnlineSong("none:y", title = "Café", artist = "Okon"),
            OnlineSong("none:abc_DEF-123"),
        )
        assertEquals(listOf("Tide", "Café", null), missingSongs(songs).map { it.title })
        assertEquals(listOf("Café"), missingSongs(songs, "cafe ok").map { it.title })
        assertEquals(listOf(null, "Café", "Tide"), missingSongs(songs, sort = MissingSort.Title).map { it.title })
        assertEquals(listOf("Tide", "Café", null), missingSongs(songs, sort = MissingSort.Artist).map { it.title })
        assertEquals(listOf("find:Mira%20-%20Tide", songs[1].url, "find:Okon%20-%20Caf%C3%A9", "https://www.youtube.com/watch?v=abc_DEF-123"), songs.map { lookAgain(it).url })
    }
}
