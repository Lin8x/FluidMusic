package org.fluidmusic.android.ui

// "All songs" on an artist's page: everything they released, newest first,
// with the songs you have marked. Find words in it, sort it, and play or save
// any song. One you don't have is looked up on your services when you tap it.
// The same as the desktop app's ArtistSongs.tsx.

import org.fluidmusic.android.data.isInstrumental
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ArtistSong
import org.fluidmusic.android.data.CatalogueSong
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.SongFilter
import org.fluidmusic.android.data.SongShow
import org.fluidmusic.android.data.SongSort
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.artistSongs
import org.fluidmusic.android.data.asNew
import org.fluidmusic.android.data.cameOut
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.matchHit
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.pick
import org.fluidmusic.android.data.plainTitle
import org.fluidmusic.android.data.toGet
import org.fluidmusic.android.playback.Playback

/** What's been read of an artist's catalogue; [next] is where to go on, null when that's all. */
private data class Catalogue(val songs: List<CatalogueSong> = emptyList(), val next: Int? = 0, val failed: Boolean = false)

/** Read since the app started, so going back to an artist doesn't ask again. */
private val catalogues = mutableStateMapOf<String, Catalogue>()

/** Where songs from a catalogue turned out to play, by their page there. */
private val places = mutableStateMapOf<String, ExternalHit>()

/** Rows shown at first, and added with each Show more. */
private const val ROWS = 50

/** Everything the "All songs" part of a page shows. */
class ArtistSongsState {
    internal var filter by mutableStateOf(SongFilter())
    internal var rows by mutableStateOf(ROWS)
    internal var list by mutableStateOf<List<ArtistSong>>(emptyList())
    internal var shown by mutableStateOf<List<ArtistSong>>(emptyList())
    /** Whether there are instrumentals to filter. */
    internal var anyInstrumental by mutableStateOf(false)
    internal var notes by mutableStateOf<List<String>>(emptyList())
    internal var loading by mutableStateOf(true)
    internal var failed by mutableStateOf(false)
    /** No service is on, so there's nowhere to look. */
    internal var off by mutableStateOf(false)
    internal var again by mutableStateOf(0)
    internal val pick = Picker()
    /** Every song on show that can be picked to download. */
    internal val pickable get() = shown.mapNotNull { x -> x.toGet()?.let { x.key to it } }

    internal fun change(f: SongFilter) {
        filter = f
        rows = ROWS
    }
}

@Composable
fun rememberArtistSongs(name: String, owned: List<Track>): ArtistSongsState {
    val app = LocalApp.current
    val s = remember(name) { ArtistSongsState() }
    var found by remember(name) { mutableStateOf<FoundOnline?>(null) }
    val disc = Playback.discovery
    // The same switches as looking for their songs: the services in Settings › Sources.
    val req = app.settings.externalRequest(name).takeIf { !app.inDecoy && app.api != null }
    val freeOn = disc != null && disc.searchAllowed
    s.off = req == null && !freeOn
    LaunchedEffect(name, freeOn, req) {
        found = null
        found = findSongsOnline(app, name, owned, freeOn, req)
    }
    LaunchedEffect(name, req != null, s.again) {
        val api = app.api
        if (req == null || api == null) return@LaunchedEffect
        try {
            while (true) {
                val c = catalogues[name] ?: Catalogue()
                val from = c.next ?: break
                val r = api.externalArtistSongs(name, from)
                disc?.log(r.lookups)
                catalogues[name] = Catalogue(c.songs + r.songs, r.next)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val c = catalogues[name] ?: Catalogue()
            // An older server doesn't know the question: the page does with what the services find.
            val old = e is ApiException && (e.status == 404 || e.status == 405)
            catalogues[name] = if (old) c.copy(next = null) else c.copy(failed = true)
        }
    }
    val cat = if (req == null) Catalogue(next = null) else catalogues[name] ?: Catalogue()
    s.failed = cat.failed
    s.loading = found == null || (cat.next != null && !cat.failed)
    s.notes = found?.notes.orEmpty()
    val index = app.owned
    LaunchedEffect(cat.songs, owned, found, index) {
        s.list = withContext(Dispatchers.Default) { artistSongs(cat.songs, owned, found?.ext.orEmpty(), found?.free.orEmpty(), index) }
    }
    LaunchedEffect(s.list, s.filter) {
        val (list, f) = s.list to s.filter
        s.anyInstrumental = withContext(Dispatchers.Default) { list.any { it.isInstrumental } }
        s.shown = withContext(Dispatchers.Default) { list.pick(f) }
    }
    return s
}

/** The heading, the filters and the songs, as rows of the page. */
internal fun LazyListScope.allSongs(name: String, s: ArtistSongsState, d: Downloads) {
    item(key = "all-songs-head") {
        val f = s.filter
        val total = s.list.size
        val filtered = f.words.isNotBlank() || f.show != SongShow.All || f.originals || f.vocals != null
        val count = when {
            total == 0 -> ""
            filtered -> "${s.shown.size} of $total songs"
            else -> "$total ${if (total == 1) "song" else "songs"}"
        }
        val sub = when {
            s.off -> null
            s.loading -> if (total == 0) "Looking for songs by $name…" else "$count so far. Looking for more…"
            total == 0 -> "No songs by $name turned up."
            else -> count
        }
        Section("All songs", sub) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (s.off) {
                    Muted("Turn on Free music, YouTube or SoundCloud in Settings › Sources to look for $name's songs online. Only the artist's name is sent.")
                    Btn("Open Sources") { Nav.go(Route.Settings("Services")) }
                }
                if (canDownload(d) && s.list.any { it.toGet() != null }) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    DownloadArtistButton(name, d) { s }
                    if (!s.pick.on) Btn("Select songs") { if (downloaderOn(d)) s.pick.start() }
                }
                if (total > 0) {
                    Field(f.words, { s.change(f.copy(words = it)) }, "Find a song, album or year")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SongSort.entries.forEach { x -> FilterChipB(x.label, f.sort == x) { s.change(f.copy(sort = x)) } }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SongShow.entries.forEach { x -> FilterChipB(x.label, f.show == x) { s.change(f.copy(show = x)) } }
                        FilterChipB("Hide remixes and live", f.originals) { s.change(f.copy(originals = !f.originals)) }
                    }
                    VocalsChips(s.anyInstrumental, f.vocals) { s.change(f.copy(vocals = it)) }
                }
                s.notes.forEach { Muted(it, 13.sp) }
                if (s.failed) {
                    Muted("Some of $name's songs couldn't be loaded.")
                    Btn("Try again") {
                        catalogues[name]?.let { catalogues[name] = it.copy(failed = false) }
                        s.again++
                    }
                }
                if (total > 0 && s.shown.isEmpty() && !s.loading) {
                    Muted("No songs match.")
                    Btn("Clear filters") { s.change(SongFilter(sort = f.sort)) }
                }
            }
        }
    }
    items(s.shown.take(s.rows), key = { "song-${it.key}" }) { x ->
        val get = if (s.pick.on) x.toGet() else null
        if (get == null) SongOf(x) else PickRow(s.pick, x.key, get, x.image, listOfNotNull(x.artist, cameOut(x.date).ifEmpty { null }).joinToString(" · "))
    }
    if (s.shown.size > s.rows) item(key = "all-songs-more") {
        Box(Modifier.tappable { s.rows += 2 * ROWS }.padding(10.dp)) {
            T("Show more (${s.shown.size - s.rows} left)", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
        }
    }
}

@Composable
private fun SongOf(x: ArtistSong) {
    val date = cameOut(x.date).ifEmpty { null }
    val hit = x.hit ?: x.song?.let { places[it.url] }
    // Tapped while it wasn't found yet: the row it turns into starts playing.
    var start by remember(x.key) { mutableStateOf(false) }
    val mine = x.mine
    val free = x.free
    when {
        mine != null -> TrackRow(listOf(mine), 0, detail = listOfNotNull(date, "In your library").joinToString(" · "))
        free != null -> FoundRow(listOf(free), 0)
        hit != null -> ExtRow(hit, detail = date, start = start, started = { start = false })
        else -> CatalogueRow(x, date) { start = true }
    }
}

/** Finds a song from the catalogue on your services, or says it isn't there. */
private suspend fun findSong(app: AppState, x: CatalogueSong): ExternalHit? {
    val api = app.api ?: return null
    val req = app.settings.externalRequest("${x.artist} ${plainTitle(x.title)}", 12) ?: return null
    return try {
        val r = api.externalSearch(req)
        Playback.discovery?.log(r.lookups)
        matchHit(x.asNew(), r.results).also { if (it == null) app.showToast("Couldn't find “${x.title}” on your services") }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        app.showToast("Couldn't look for “${x.title}”. Check your connection and try again.")
        null
    }
}

/** A song that hasn't been looked up on your services yet. */
@Composable
private fun CatalogueRow(x: ArtistSong, date: String?, play: () -> Unit) {
    val app = LocalApp.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val d = rememberDownloads()
    var busy by remember(x.key) { mutableStateOf(false) }
    var menu by remember(x.key) { mutableStateOf(false) }
    val song = x.song ?: return
    fun find(then: suspend (ExternalHit) -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                findSong(app, song)?.let {
                    then(it)
                    // Last: this row goes away once the song has a place.
                    places[song.url] = it
                }
            } finally {
                busy = false
            }
        }
    }
    Row(Modifier.fillMaxWidth().tappable { find { play() } }.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(x.image, x.title, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(x.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            if (busy) Muted("Finding it…") else SongLine(x.isInstrumental) { ArtistLine(nameParts(x.artist, app.knownArtists), date?.let { " · $it" } ?: "") }
        }
        x.duration_ms?.let { Muted(formatTime(it / 1000)) }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${x.title}", tint = P.pal.muted.color()) }
            DropdownMenu(menu, { menu = false }) {
                @Composable
                fun line(text: String, act: () -> Unit) = DropdownMenuItem({ Text(text) }, { menu = false; act() })
                line("Play") { find { play() } }
                if (d.admin && d.ready) line("Download song") {
                    find { h ->
                        if (h.service !in DOWNLOADABLE) app.showToast("Songs from there can't be downloaded")
                        else try {
                            d.start(h.url, false)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            app.showToast(e.message ?: "That download didn't start")
                        }
                    }
                }
                line("Song info") { find { openHitInfo(it) } }
                nameParts(x.artist, app.knownArtists).mapNotNull { it.to }.forEach { a -> line("Go to ${a.name}") { openArtist(app, a) } }
                line("Open on Deezer") {
                    runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(song.url))) }
                }
            }
        }
    }
}
