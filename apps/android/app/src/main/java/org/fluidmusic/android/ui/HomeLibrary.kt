package org.fluidmusic.android.ui

// Home and Your Library, laid out like the web app's: tiles to get back to
// what you play, sideways shelves of cards, and a library list with filter
// chips and a sort. Home grows with the library (none, one, a few, many songs).

import org.fluidmusic.android.data.Vocals
import org.fluidmusic.android.data.isInstrumental
import org.fluidmusic.android.data.pickVocals
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.netText
import org.fluidmusic.android.data.netStateOf
import org.fluidmusic.android.data.NetState
import org.fluidmusic.android.data.Net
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
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.VisibilityOff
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
    ItemKind.Artist -> app.visibleTracks.filter { it.isByArtist(x.id.toLong()) }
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
        ItemKind.Artist -> t.isByArtist(x.id.toLong())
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
        // The same tile size however many there are: one song is one small tile, like in a big library.
        val cols = if (maxWidth > 900.dp) 4 else 2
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

/** The line under an item's title. A song's or album's artists open their pages. */
@Composable
private fun SubLine(x: LibItem, size: androidx.compose.ui.unit.TextUnit, sub: String = x.sub) {
    if (x.by.isEmpty() || sub != x.sub) Muted(sub, size, maxLines = 1)
    else ArtistLine(x.by, before = if (x.kind == ItemKind.Song) "Song · " else "Album · ", size = size)
}

/** A card on a shelf: big cover, title, one line under it. */
@Composable
private fun ItemCard(app: AppState, x: LibItem, width: Dp, sub: String = x.sub) {
    Column((if (width == Dp.Unspecified) Modifier.fillMaxWidth() else Modifier.width(width)).tappable { openItem(app, x) }.padding(6.dp)) {
        Box(contentAlignment = Alignment.BottomEnd) {
            ItemCover(x, radius = 8.dp)
            if (playingFrom(x)) Box(Modifier.padding(8.dp)) { PlayDot(app, x) }
        }
        Spacer(Modifier.height(8.dp))
        val song = if (x.kind == ItemKind.Song) itemTracks(app, x).firstOrNull() else null
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(x.title, 14.sp, FontWeight.SemiBold, if (playingFrom(x)) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
                SubLine(x, 12.sp, sub)
            }
            if (song != null) SongDots(song)
        }
    }
}

/** The three dots on a song's card, and the menu they open. */
@Composable
private fun SongDots(t: Track) {
    var menu by remember { mutableStateOf(false) }
    Box {
        Box(Modifier.size(32.dp).tappable(CircleShape) { menu = true }, contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.MoreVert, "More for ${t.displayTitle}", tint = P.pal.muted.color(), modifier = Modifier.size(20.dp))
        }
        SongMenu(menu, t, { menu = false })
    }
}

/**
 * A titled shelf of cards, never a sideways scroll: phones show two rows of
 * three, wider screens one full row. The rest wait behind Show all, which opens
 * the full list or, without one, expands the shelf in place.
 */
@Composable
private fun Shelf(title: String, sub: String? = null, onAll: (() -> Unit)? = null, cards: List<LibItem>, app: AppState, subFor: (LibItem) -> String = { it.sub }) =
    CardShelf(title, sub, onAll, cards) { ItemCard(app, it, Dp.Unspecified, subFor(it)) }

/** A shelf of any cards. [acts] are extra header buttons, before Show all. */
@Composable
internal fun <C> CardShelf(title: String, sub: String?, onAll: (() -> Unit)?, cards: List<C>, acts: @Composable () -> Unit = {}, card: @Composable (C) -> Unit) {
    if (cards.isEmpty()) return
    var open by remember(title) { mutableStateOf(false) }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        val cols = if (maxWidth < 600.dp) 3 else maxOf(3, (maxWidth / 170.dp).toInt())
        val rows = if (maxWidth < 600.dp) 2 else 1
        val shown = if (open) cards else cards.take(cols * rows)
        val more = cards.size > cols * rows
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    T(title, 20.sp, FontWeight.Bold)
                    if (sub != null) Muted(sub, 12.sp)
                }
                acts()
                if (onAll != null || more) Box(Modifier.tappable { if (onAll != null) onAll() else open = !open }.padding(horizontal = 8.dp, vertical = 6.dp)) {
                    Muted(if (onAll == null && open) "Show fewer" else "Show all", 13.sp)
                }
            }
            Spacer(Modifier.height(6.dp))
            shown.chunked(cols).forEach { row ->
                Row(Modifier.fillMaxWidth()) {
                    row.forEach { Box(Modifier.weight(1f)) { card(it) } }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun Hello(app: AppState) {
    val name = app.activeProfile?.name?.let { ", $it" } ?: ""
    // Greeting, then Add music, then (in the phone layout) your profile picture.
    val phone = org.fluidmusic.android.ui.adaptive.LocalWindowShape.current.compact && !LocalTv.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        T(greeting(Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) + name, 28.sp, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
        if (!app.inDecoy) Box(
            Modifier.size(36.dp).background(P.pal.ctl.color(), androidx.compose.foundation.shape.CircleShape)
                .tappable(androidx.compose.foundation.shape.CircleShape) { Nav.go(Route.AddMusic) }
                .semantics { contentDescription = "Add music" },
            contentAlignment = Alignment.Center,
        ) { T("+", 22.sp, FontWeight.SemiBold) }
        // Phones open Settings from your profile picture, here on Home only (as in the mockup); it scrolls with the page.
        if (phone) {
            Spacer(Modifier.width(10.dp))
            Box(
                Modifier.tappable(androidx.compose.foundation.shape.CircleShape) { Nav.tab(Route.Settings()) }
                    .semantics { contentDescription = "Settings and profile" },
            ) { Avatar(app.activeProfile, 36.dp) }
        }
    }
}

@Composable
fun Home() {
    val app = LocalApp.current
    val songs = app.visibleTracks
    val size = libSize(songs.size)
    val items = rememberItems(app)
    val glow = Brush.verticalGradient(listOf(P.pal.accent.color().copy(alpha = .22f), Color.Transparent))
    Box(Modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth().height(260.dp).background(glow))
        Page {
            item {
                Hello(app)
                // Without a library the message below says it.
                if (!app.libraryLoaded) return@item Status()
                if (app.status == ServerStatus.Denied) Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp).background(Color(0x33FF9F0A), RoundedCornerShape(14.dp)).padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Muted("Sign in to your server again. $DENIED_TEXT", 13.sp, Modifier.weight(1f))
                    Box(Modifier.tappable { Nav.go(Route.Settings("Server")) }.padding(8.dp)) { T("Settings", 13.sp, FontWeight.SemiBold) }
                }
                val st = netStateOf(Net.internet, app.status == ServerStatus.Offline)
                if (st != NetState.Ok) Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp).background(Color(0x33FF9F0A), RoundedCornerShape(14.dp)).padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Muted(netText(st), 13.sp, Modifier.weight(1f))
                    Box(Modifier.tappable { app.refreshLibrary() }.padding(8.dp)) { T("Try again", 13.sp, FontWeight.SemiBold) }
                }
            }
            if (!app.libraryLoaded) return@Page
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
                // One song or thousands: the same tiles and shelves; each shelf shows up once it has a card.
                LibSize.One, LibSize.Few, LibSize.Many -> {
                    item {
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Muted("${songs.size} ${if (songs.size == 1) "song" else "songs"}", 13.sp, Modifier.weight(1f))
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
                    item { RewindCard() }
                    if (!app.inDecoy) item { NewFromFollowed() }
                    val played = sortItems(items.filter { it.played > 0 && it.kind != ItemKind.Artist && it.kind != ItemKind.Liked }, LibSort.Played).take(14)
                    if (played.isNotEmpty()) item { Shelf("On repeat", "What you play the most", cards = played, app = app) }
                    item { DiscoverySections() }
                    if (!app.inDecoy) item { RadioShelf() }
                    val added = sortItems(items.filter { it.kind == ItemKind.Album || it.kind == ItemKind.Song }, LibSort.Added).take(14)
                    item { Shelf("Recently added", onAll = { Nav.go(Route.Library) }, cards = added, app = app) }
                    val artists = topArtists(items, 14)
                    val lists = items.filter { it.kind == ItemKind.Playlist || (it.kind == ItemKind.Liked && it.count > 0) }
                    if (lists.isNotEmpty()) item { Shelf("Your playlists", onAll = { Nav.go(Route.Library) }, cards = lists, app = app) }
                    // Music from your top artists: needs some listening and more than one artist.
                    val topNames = artists.filter { it.played > 0 }.take(3).map { it.title }
                    if (topNames.size >= 2) {
                        val fromTop = items.filter { (it.kind == ItemKind.Album || it.kind == ItemKind.Song) && it.creator in topNames }.sortedByDescending { it.played }.take(12)
                        if (fromTop.isNotEmpty()) item { Shelf("Music from your top artists", topNames.joinToString(", "), cards = fromTop, app = app) }
                    }
                    if (artists.isNotEmpty()) item {
                        Shelf("Your artists", onAll = { Nav.go(Route.Artists) }, cards = artists, app = app, subFor = { "Artist · ${it.count} ${if (it.count == 1) "song" else "songs"}" })
                    }
                    // Decoy mode shows only its chosen albums, so it never lists the real folders.
                    if (!app.inDecoy) item {
                        if (size == LibSize.Many) MusicFootnote()
                        else Section("Add more music", "Home fills up with more shelves as your library grows") {
                            Column {
                                MusicSources("compact")
                                Spacer(Modifier.height(10.dp))
                                Btn("+ More ways to add music") { Nav.go(Route.AddMusic) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Chip(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.height(32.dp).tappable(RoundedCornerShape(16.dp)) { onClick() }.background(if (on) P.pal.ink.color() else P.pal.ctl.color()).padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) P.pal.bg.color() else P.pal.ink.color()) }
}

/** Playlists, albums and artists shown before "Show all", so the songs are never far down. */
private const val FIRST_ITEMS = 6

/** Your Library: what's downloading, your playlists, albums and artists, then every song, with filter chips and a sort. */
@Composable
fun Library() {
    val app = LocalApp.current
    if (!app.libraryLoaded) return Page { item { T("Your Library", 28.sp, FontWeight.ExtraBold); Status() } }
    var filter by rememberSaveable { mutableStateOf(LibFilter.All) }
    var sort by rememberSaveable { mutableStateOf(LibSort.Played) }
    var grid by rememberSaveable { mutableStateOf(false) }
    var sortOpen by remember { mutableStateOf(false) }
    var allItems by rememberSaveable { mutableStateOf(false) }
    var vocals by rememberSaveable { mutableStateOf<Vocals?>(null) }
    val items = rememberItems(app)
    val songs = app.visibleTracks
    val anyInstrumental = remember(songs) { songs.any { it.isInstrumental } }
    val chips = availableFilters(items, songs.size)
    val f = if (filter != LibFilter.All && filter !in chips) LibFilter.All else filter
    // Liked songs, All songs and Hidden sit in their own row while nothing is filtered.
    val pinRow = f == LibFilter.All
    val withSongs = f == LibFilter.All || f == LibFilter.Songs
    // Songs have their own list below, so they aren't in this one too.
    val lists = if (f == LibFilter.Songs) emptyList() else sortItems(filterItems(items, f), sort).filter { it.kind != ItemKind.Song && !(pinRow && it.kind == ItemKind.Liked) }
    val shown = if (f == LibFilter.All && !allItems) lists.take(FIRST_ITEMS) else lists
    val shownSongs = remember(songs, sort, withSongs, vocals, app.viewData) { if (withSongs) sortSongs(songs.pickVocals(vocals), sort, { plays(app, it) }) else emptyList() }
    val hiddenFiles = rememberHiddenFiles(app, RestoreAsk.changes)
    val hidden = notSongs(app).size + (hiddenFiles?.size ?: 0) + rememberBlockedSongs(app, RestoreAsk.changes).size + rememberDeletedSongs(app).size
    Page {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T("Your Library", 28.sp, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                if (app.active?.preview != true) Btn("New playlist") { Nav.go(Route.Playlist(app.createPlaylist("New playlist"))) }
            }
            if (chips.size > 1) {
                Spacer(Modifier.height(12.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (f != LibFilter.All) {
                        Box(Modifier.size(32.dp).tappable(CircleShape) { filter = LibFilter.All }.background(P.pal.ctl.color()), contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.Close, "Show everything", tint = P.pal.ink.color(), modifier = Modifier.size(16.dp))
                        }
                    }
                    chips.filter { f == LibFilter.All || it == f }.forEach { c -> Chip(c.label, f == c) { filter = if (f == c) LibFilter.All else c } }
                }
            }
            if (pinRow && (songs.isNotEmpty() || hidden > 0)) {
                Spacer(Modifier.height(14.dp))
                Pinned(items.firstOrNull { it.kind == ItemKind.Liked }?.count, songs.size, hidden)
            }
            if (withSongs) LibDownloads()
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
            f == LibFilter.Songs -> {}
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
        if (f == LibFilter.All && lists.size > FIRST_ITEMS) item {
            Box(Modifier.tappable { allItems = !allItems }.padding(8.dp)) {
                Muted(if (allItems) "Show fewer" else "Show all ${lists.size} playlists, albums and artists", 13.sp)
            }
        }
        if (f == LibFilter.All && (shownSongs.isNotEmpty() || vocals != null)) item {
            Column(Modifier.padding(top = 20.dp, bottom = 8.dp)) {
                T("Songs", 20.sp, FontWeight.Bold)
                Muted("${shownSongs.size} ${if (shownSongs.size == 1) "song" else "songs"}", 12.sp)
            }
        }
        if (withSongs && (anyInstrumental || vocals != null)) item {
            Box(Modifier.padding(bottom = 8.dp)) { VocalsChips(anyInstrumental, vocals) { vocals = it } }
        }
        if (withSongs && vocals != null && shownSongs.isEmpty()) item { Muted("No songs match.") }
        itemsIndexed(shownSongs, key = { _, t -> "track:${t.id}" }) { i, _ -> TrackRow(shownSongs, i) }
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
            SubLine(x, 13.sp)
        }
        if (here) PlayDot(app, x, 32.dp)
    }
}

/** Liked songs, All songs and (when anything is hidden) Hidden: two to a row. */
@Composable
private fun Pinned(liked: Int?, songs: Int, hidden: Int) {
    data class Pin(val title: String, val sub: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val color: Long, val go: () -> Unit)
    val pins = listOfNotNull(
        liked?.let { Pin("Liked songs", if (it == 1) "1 song" else "$it songs", Icons.Filled.Favorite, 0xFF7A5CFF) { Nav.go(Route.Liked) } },
        Pin("All songs", if (songs == 1) "1 song" else "$songs songs", Icons.Filled.MusicNote, 0xFF2F6A7A) { Nav.go(Route.Songs) },
        if (hidden > 0) Pin("Hidden", if (hidden == 1) "1 file" else "$hidden files", Icons.Filled.VisibilityOff, 0xFF4A4A52) { Nav.go(Route.Hidden) } else null,
    )
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        pins.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { p ->
                    Row(
                        Modifier.weight(1f).height(60.dp).tappable(RoundedCornerShape(12.dp)) { p.go() }
                            .background(P.pal.card.color(), RoundedCornerShape(12.dp)).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(36.dp).background(androidx.compose.ui.graphics.Color(p.color), RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                            Icon(p.icon, null, tint = androidx.compose.ui.graphics.Color.White, modifier = Modifier.size(18.dp))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column {
                            T(p.title, 14.sp, FontWeight.Bold, maxLines = 1)
                            Muted(p.sub, 12.sp, maxLines = 1)
                        }
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}
