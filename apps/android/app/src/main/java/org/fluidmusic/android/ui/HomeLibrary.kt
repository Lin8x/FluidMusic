package org.fluidmusic.android.ui

// Home and Your Library, laid out like the web app's: tiles to get back to
// what you play, sideways shelves of cards, and a library list with filter
// chips and a sort. Home grows with the library (none, one, a few, many songs).

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.automirrored.filled.ViewList
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ItemKind
import org.fluidmusic.android.data.LibFilter
import org.fluidmusic.android.data.LibItem
import org.fluidmusic.android.data.LibSize
import org.fluidmusic.android.data.LibSort
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.availableFilters
import org.fluidmusic.android.data.filterItems
import org.fluidmusic.android.data.greeting
import org.fluidmusic.android.data.homeTiles
import org.fluidmusic.android.data.libSize
import org.fluidmusic.android.data.libraryItems
import org.fluidmusic.android.data.sortItems
import org.fluidmusic.android.data.sortSongs
import org.fluidmusic.android.data.topArtists
import org.fluidmusic.android.playback.Playback
import java.util.Calendar

private fun plays(app: AppState, t: Track) = app.viewData.plays?.get(app.trackKey(t)) ?: 0

@Composable
private fun rememberItems(app: AppState): List<LibItem> =
    remember(app.visibleAlbums, app.visibleArtists, app.visibleTracks, app.viewData) {
        libraryItems(
            app.visibleAlbums, app.visibleArtists, app.visibleTracks, app.viewData.playlists, app.resolve(app.viewData.likes),
            resolve = { app.resolve(it) }, plays = { plays(app, it) },
        )
    }

private val byDisc = compareBy<Track>({ it.disc_no ?: 1 }, { it.track_no ?: 0 }, { it.id })

private fun itemTracks(app: AppState, x: LibItem): List<Track> = when (x.kind) {
    ItemKind.Liked -> app.resolve(app.viewData.likes)
    ItemKind.Playlist -> app.resolve(app.viewData.playlists.firstOrNull { it.id == x.id }?.tracks ?: emptyList())
    ItemKind.Album -> app.visibleTracks.filter { it.album_id?.toString() == x.id }.sortedWith(byDisc)
    ItemKind.Artist -> app.visibleTracks.filter { it.artist_id?.toString() == x.id }
    ItemKind.Song -> app.visibleTracks.filter { it.id.toString() == x.id }
}

private fun openItem(app: AppState, x: LibItem) = when (x.kind) {
    ItemKind.Liked -> Nav.go(Route.Liked)
    ItemKind.Playlist -> Nav.go(Route.Playlist(x.id))
    ItemKind.Album -> Nav.go(Route.Album(x.id.toLong()))
    ItemKind.Artist -> Nav.go(Route.Artist(x.id.toLong()))
    // A song without an album has no page of its own: play it.
    ItemKind.Song -> itemTracks(app, x).takeIf { it.isNotEmpty() }?.let { Playback.playTracks(it) } ?: Unit
}

private fun playingFrom(x: LibItem): Boolean {
    val t = Playback.current ?: return false
    if (!t.isLibrary) return false
    return when (x.kind) {
        ItemKind.Album -> t.album_id?.toString() == x.id
        ItemKind.Artist -> t.artist_id?.toString() == x.id
        ItemKind.Song -> t.id.toString() == x.id
        else -> false
    }
}

@Composable
private fun ItemCover(x: LibItem, size: Dp? = null, radius: Dp = 6.dp) {
    if (x.kind != ItemKind.Liked) return Cover(x.coverTrack, x.title, size, radius, round = x.kind == ItemKind.Artist)
    val accent = P.pal.accent.color()
    Box(
        (if (size != null) Modifier.size(size) else Modifier.fillMaxWidth().aspectRatio(1f)).clip(RoundedCornerShape(radius))
            .background(Brush.linearGradient(listOf(accent, accent.copy(alpha = .55f)))),
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Filled.Favorite, null, tint = Color.White, modifier = Modifier.size(if (size != null) size * 0.4f else 48.dp)) }
}

@Composable
private fun PlayDot(app: AppState, x: LibItem, size: Dp = 36.dp) {
    val here = playingFrom(x)
    val on = here && Playback.playing
    Box(
        Modifier.size(size).tappable(CircleShape) {
            if (here) Playback.toggle() else itemTracks(app, x).takeIf { it.isNotEmpty() }?.let { Playback.playTracks(it) }
        }.background(P.pal.accent.color()),
        contentAlignment = Alignment.Center,
    ) { Icon(if (on) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (on) "Pause ${x.title}" else "Play ${x.title}", tint = Color.White) }
}

/** A wide tile for the top of Home. */
@Composable
private fun Tile(app: AppState, x: LibItem, modifier: Modifier) {
    val here = playingFrom(x)
    Row(
        modifier.height(56.dp).tappable(RoundedCornerShape(6.dp)) { openItem(app, x) }.background(P.pal.ink.color().copy(alpha = .08f)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ItemCover(x, 56.dp, 0.dp)
        T(x.title, 13.sp, FontWeight.Bold, if (here) P.pal.accentInk.color() else P.pal.ink.color(), Modifier.padding(horizontal = 10.dp).weight(1f), maxLines = 2)
    }
}

@Composable
private fun Tiles(app: AppState, tiles: List<LibItem>) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val cols = when {
            tiles.size == 1 -> 1
            maxWidth > 900.dp && tiles.size > 4 -> 4
            maxWidth > 600.dp && tiles.size % 3 == 0 -> 3
            else -> 2
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tiles.chunked(cols).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { Tile(app, it, Modifier.weight(1f)) }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** A card on a shelf: big cover, title, one line under it. */
@Composable
private fun ItemCard(app: AppState, x: LibItem, width: Dp, sub: String = x.sub) {
    Column(Modifier.width(width).tappable { openItem(app, x) }.padding(6.dp)) {
        Box(contentAlignment = Alignment.BottomEnd) {
            ItemCover(x, radius = 8.dp)
            if (playingFrom(x)) Box(Modifier.padding(8.dp)) { PlayDot(app, x) }
        }
        Spacer(Modifier.height(8.dp))
        T(x.title, 14.sp, FontWeight.SemiBold, if (playingFrom(x)) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
        Muted(sub, 12.sp, maxLines = 1)
    }
}

/** A titled row of cards that scrolls sideways. */
@Composable
private fun Shelf(title: String, sub: String? = null, onAll: (() -> Unit)? = null, cards: List<LibItem>, app: AppState, subFor: (LibItem) -> String = { it.sub }) {
    val w = if (LocalTv.current) 190.dp else 150.dp
    Column(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(title, 20.sp, FontWeight.Bold)
                if (sub != null) Muted(sub, 12.sp)
            }
            if (onAll != null) Box(Modifier.tappable { onAll() }.padding(horizontal = 8.dp, vertical = 6.dp)) { Muted("Show all", 13.sp) }
        }
        Spacer(Modifier.height(6.dp))
        LazyRow(contentPadding = PaddingValues(end = 16.dp)) {
            items(cards, key = { it.key }) { ItemCard(app, it, w, subFor(it)) }
        }
    }
}

@Composable
private fun Hello(app: AppState) {
    val name = app.activeProfile?.name?.let { ", $it" } ?: ""
    T(greeting(Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) + name, 28.sp, FontWeight.ExtraBold)
}

@Composable
fun Home() {
    val app = LocalApp.current
    if (!app.libraryLoaded) return Status()
    val songs = app.visibleTracks
    val size = libSize(songs.size)
    val items = rememberItems(app)
    val glow = Brush.verticalGradient(listOf(P.pal.accent.color().copy(alpha = .34f), Color.Transparent))
    Box(Modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth().height(260.dp).background(glow))
        Page {
            item { Hello(app) }
            when (size) {
                LibSize.Empty -> item {
                    Spacer(Modifier.height(20.dp))
                    if (app.inDecoy) {
                        T("Nothing here yet", 20.sp, FontWeight.Bold)
                        Muted("Add some music to get started.")
                    } else {
                        Column(
                            Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(20.dp)).padding(20.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            T("Let's find your music", 22.sp, FontWeight.ExtraBold)
                            Muted("FluidMusic plays the songs in these folders. Add the folder you keep music in, or copy songs into one of them. New songs show up on their own.", 14.sp)
                        }
                        Spacer(Modifier.height(14.dp))
                        MusicSources("empty")
                    }
                }
                LibSize.One -> {
                    item { OneSong(songs.first()) }
                    val one = items.filter { it.kind == ItemKind.Album }
                    if (one.isNotEmpty()) item { Shelf(if (one.first().sub.startsWith("Single")) "Your single" else "Your album", onAll = { Nav.go(Route.Albums) }, cards = one, app = app) }
                    if (!app.inDecoy) item { Section("Add more music") { MusicSources("empty") } }
                }
                LibSize.Few, LibSize.Many -> {
                    item {
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Muted("${songs.size} songs", 13.sp, Modifier.weight(1f))
                            Row(
                                Modifier.tappable(RoundedCornerShape(16.dp)) { Playback.shufflePlay(songs) }.background(P.pal.ctl.color()).padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(Icons.Filled.Shuffle, null, tint = P.pal.ink.color(), modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                T("Shuffle all", 13.sp, FontWeight.SemiBold)
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                        val tiles = homeTiles(items, 8)
                        if (tiles.isNotEmpty()) Tiles(app, tiles)
                    }
                    if (size == LibSize.Few) {
                        item { Section("Your songs", "${songs.size} songs") {} }
                        val list = songs.sortedByDescending { it.id }
                        itemsIndexed(list) { i, _ -> TrackRow(list, i) }
                        val albums = sortItems(items.filter { it.kind == ItemKind.Album }, LibSort.Added)
                        val artists = items.filter { it.kind == ItemKind.Artist }
                        if (albums.isNotEmpty()) item { Shelf(if (albums.size > 1) "Your albums" else "Your album", onAll = { Nav.go(Route.Albums) }, cards = albums, app = app) }
                        if (artists.size > 1) item { Shelf("Your artists", onAll = { Nav.go(Route.Artists) }, cards = artists, app = app) }
                        if (!app.inDecoy) item {
                            Section("Add more music", "Home fills up as your library grows") { MusicSources("compact") }
                        }
                    } else {
                        val played = sortItems(items.filter { it.played > 0 && it.kind != ItemKind.Artist && it.kind != ItemKind.Liked }, LibSort.Played).take(14)
                        if (played.isNotEmpty()) item { Shelf("On repeat", "What you play the most", cards = played, app = app) }
                        item { DiscoverySections() }
                        val added = sortItems(items.filter { it.kind == ItemKind.Album || it.kind == ItemKind.Song }, LibSort.Added).take(14)
                        item { Shelf("Recently added", onAll = { Nav.go(Route.Library) }, cards = added, app = app) }
                        val artists = topArtists(items, 14)
                        if (artists.isNotEmpty()) item {
                            Shelf("Your artists", onAll = { Nav.go(Route.Artists) }, cards = artists, app = app, subFor = { "Artist · ${it.count} songs" })
                        }
                        // Decoy mode shows only its chosen albums, so it never lists the real folders.
                        if (!app.inDecoy) item { MusicFootnote() }
                    }
                }
            }
        }
    }
}

/** One song: show it big, with a way to add more. */
@Composable
private fun OneSong(t: Track) {
    val here = Playback.current?.id == t.id
    Spacer(Modifier.height(16.dp))
    Column(Modifier.fillMaxWidth().background(P.pal.ink.color().copy(alpha = .06f), RoundedCornerShape(18.dp)).padding(18.dp)) {
        Box(Modifier.width(220.dp)) { TrackCover(t, radius = 12.dp) }
        Spacer(Modifier.height(14.dp))
        Muted("YOUR FIRST SONG", 11.sp)
        T(t.displayTitle, 26.sp, FontWeight.ExtraBold, maxLines = 2)
        Muted(t.displayArtist + (t.album?.let { " · $it" } ?: ""), 14.sp)
        Spacer(Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn(if (here && Playback.playing) "Pause" else "Play", primary = true) { if (here) Playback.toggle() else Playback.playTracks(listOf(t)) }
            LikeButton(t)
        }
        Spacer(Modifier.height(10.dp))
        Muted("Home fills up as you add music: your albums, artists and mixes show up here on their own.", 13.sp)
    }
}

@Composable
private fun Chip(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.height(32.dp).tappable(RoundedCornerShape(16.dp)) { onClick() }.background(if (on) P.pal.ink.color() else P.pal.ctl.color()).padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) P.pal.bg.color() else P.pal.ink.color()) }
}

/** Your Library: playlists, albums, artists and loose songs in one list, with filter chips and a sort. */
@Composable
fun Library() {
    val app = LocalApp.current
    if (!app.libraryLoaded) return Status()
    var filter by rememberSaveable { mutableStateOf(LibFilter.All) }
    var sort by rememberSaveable { mutableStateOf(LibSort.Played) }
    var grid by rememberSaveable { mutableStateOf(false) }
    var sortOpen by remember { mutableStateOf(false) }
    val items = rememberItems(app)
    val songs = app.visibleTracks
    val chips = availableFilters(items, songs.size)
    val f = if (filter != LibFilter.All && filter !in chips) LibFilter.All else filter
    val shown = if (f == LibFilter.Songs) emptyList() else sortItems(filterItems(items, f), sort)
    val shownSongs = if (f == LibFilter.Songs) sortSongs(songs, sort, { plays(app, it) }) else emptyList()
    Page {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T("Your Library", 28.sp, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                if (app.active?.preview != true) Btn("New playlist") { Nav.go(Route.Playlist(app.createPlaylist("New playlist"))) }
            }
            if (chips.size > 1) {
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (f != LibFilter.All) {
                        Box(Modifier.size(32.dp).tappable(CircleShape) { filter = LibFilter.All }.background(P.pal.ctl.color()), contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.Close, "Show everything", tint = P.pal.ink.color(), modifier = Modifier.size(16.dp))
                        }
                    }
                    chips.filter { f == LibFilter.All || it == f }.forEach { c -> Chip(c.label, f == c) { filter = if (f == c) LibFilter.All else c } }
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) {
                    Row(Modifier.tappable { sortOpen = true }.padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Filled.Sort, null, tint = P.pal.ink2.color(), modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        T(sort.label, 13.sp, FontWeight.SemiBold, P.pal.ink2.color())
                    }
                    DropdownMenu(sortOpen, { sortOpen = false }) {
                        LibSort.entries.forEach { s -> DropdownMenuItem({ Text(s.label + if (s == sort) "  ✓" else "") }, { sort = s; sortOpen = false }) }
                    }
                }
                if (f != LibFilter.Songs) IconButton(onClick = { grid = !grid }) {
                    Icon(if (grid) Icons.AutoMirrored.Filled.ViewList else Icons.Filled.GridView, if (grid) "Show as a list" else "Show as a grid", tint = P.pal.ink2.color())
                }
            }
        }
        when {
            songs.isEmpty() && items.none { it.kind == ItemKind.Playlist } -> item {
                Muted("No music yet. Add a folder and your albums, artists and playlists show up here.", 14.sp, Modifier.padding(vertical = 12.dp))
                if (!app.inDecoy) MusicSources("empty")
            }
            f == LibFilter.Songs -> itemsIndexed(shownSongs) { i, _ -> TrackRow(shownSongs, i) }
            grid -> item {
                BoxWithConstraints(Modifier.fillMaxWidth()) {
                    val min = if (LocalTv.current) 190.dp else 150.dp
                    val cols = maxOf(2, (maxWidth / min).toInt())
                    val w = maxWidth / cols
                    FlowRow(Modifier.fillMaxWidth()) { shown.forEach { ItemCard(app, it, w) } }
                }
            }
            else -> items(shown, key = { it.key }) { x -> LibRow(app, x) }
        }
        if (songs.isNotEmpty() && songs.size < 12 && !app.inDecoy) item { Section("Add more music") { MusicSources("compact") } }
    }
}

@Composable
private fun LibRow(app: AppState, x: LibItem) {
    val here = playingFrom(x)
    Row(Modifier.fillMaxWidth().tappable { openItem(app, x) }.padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        ItemCover(x, 56.dp, if (x.kind == ItemKind.Artist) 28.dp else 6.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(x.title, 15.sp, FontWeight.SemiBold, if (here) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
            Muted(x.sub, 13.sp, maxLines = 1)
        }
        if (here) PlayDot(app, x, 32.dp)
    }
}
