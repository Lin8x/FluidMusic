package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.RepeatOne
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.Speaker
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.Player
import kotlinx.coroutines.delay
import org.fluidmusic.android.data.AlbumDetail
import org.fluidmusic.android.data.ArtistDetail
import org.fluidmusic.android.data.SearchResults
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatFormat
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.greeting
import org.fluidmusic.android.playback.Playback
import java.util.Calendar

@Composable
fun Page(content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) {
    val tv = LocalTv.current
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = if (tv) 48.dp else 16.dp, vertical = if (tv) 32.dp else 16.dp),
        content = content,
    )
}

@Composable
fun AlbumGrid(list: List<org.fluidmusic.android.data.Album>) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val min = if (LocalTv.current) 190.dp else 150.dp
        val cols = maxOf(2, (maxWidth / min).toInt())
        val w: Dp = maxWidth / cols
        FlowRow(Modifier.fillMaxWidth()) { list.forEach { AlbumCard(it, w) } }
    }
}

@Composable
fun Home() {
    val app = LocalApp.current
    if (!app.libraryLoaded) return Status()
    val recent = app.visibleAlbums.sortedByDescending { it.id }
    Page {
        item {
            val name = app.activeProfile?.name?.let { ", $it" } ?: ""
            T(greeting(Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) + name, 28.sp, FontWeight.ExtraBold)
        }
        if (recent.isEmpty()) item {
            Spacer(Modifier.height(24.dp))
            T(if (app.inDecoy) "Nothing here yet" else "Your library is empty", 20.sp, FontWeight.Bold)
            Muted(if (app.inDecoy) "Add some music to get started." else "Add music folders to the server and scan. Songs show up here as soon as the scan finishes.")
        }
        if (recent.isNotEmpty()) item {
            Spacer(Modifier.height(16.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                recent.take(6).forEach { a ->
                    Row(
                        Modifier.widthIn(min = 160.dp, max = 320.dp).tappable { Nav.go(Route.Album(a.id)) }.background(P.pal.card.color()),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Cover(a.cover_track_id, a.title, 56.dp, 0.dp)
                        T(a.title, 14.sp, FontWeight.Bold, maxLines = 1, modifier = Modifier.padding(horizontal = 12.dp))
                    }
                }
            }
        }
        if (recent.isNotEmpty()) item { DiscoverySections() }
        if (recent.isNotEmpty()) item { Section("Recently added") { AlbumGrid(recent.take(12)) } }
        if (app.visibleTracks.isNotEmpty()) item {
            Section("Jump back in", "${app.visibleTracks.size} songs") {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn("Shuffle everything", primary = true) { Playback.shufflePlay(app.visibleTracks) }
                    Btn("All songs") { Nav.go(Route.Songs) }
                }
            }
        }
    }
}

@Composable
fun Status() {
    val app = LocalApp.current
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        when (app.status) {
            ServerStatus.Checking -> Muted("Loading your library…")
            ServerStatus.Denied -> {
                T("Sign in to your server again", 20.sp, FontWeight.Bold)
                Muted("The server no longer accepts this device's token. It may have been revoked.")
            }
            else -> {
                T("Can't reach your server", 20.sp, FontWeight.Bold)
                Muted("Check that the server is running and that this device is on the same network or VPN.")
                Spacer(Modifier.height(12.dp))
                Btn("Try again", primary = true) { app.refreshLibrary() }
            }
        }
    }
}

@Composable
fun Albums() {
    val app = LocalApp.current
    var sort by remember { mutableStateOf("Recently added") }
    val list = when (sort) {
        "Title" -> app.visibleAlbums.sortedBy { it.title.lowercase() }
        "Artist" -> app.visibleAlbums.sortedBy { (it.album_artist ?: "").lowercase() }
        "Year" -> app.visibleAlbums.sortedByDescending { it.year ?: 0 }
        else -> app.visibleAlbums.sortedByDescending { it.id }
    }
    Page {
        item { T("Albums", 28.sp, FontWeight.ExtraBold) }
        item { Spacer(Modifier.height(12.dp)); Seg(listOf("Recently added", "Title", "Artist", "Year"), sort) { sort = it } }
        item { Spacer(Modifier.height(12.dp)); AlbumGrid(list) }
    }
}

@Composable
fun Hero(eyebrow: String, title: String, sub: String?, meta: String, cover: @Composable () -> Unit, onPlay: () -> Unit, onShuffle: () -> Unit, extra: @Composable () -> Unit = {}) {
    BoxWithConstraints {
        val wide = maxWidth > 600.dp
        val body = @Composable {
            Column {
                Muted(eyebrow.uppercase(), 11.sp)
                T(title, 30.sp, FontWeight.ExtraBold)
                if (sub != null) T(sub, 17.sp, FontWeight.Bold, P.pal.accentInk.color())
                Muted(meta)
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn("Play", primary = true, onClick = onPlay)
                    Btn("Shuffle", onClick = onShuffle)
                    extra()
                }
            }
        }
        if (wide) Row(verticalAlignment = Alignment.Bottom) {
            Box(Modifier.size(220.dp)) { cover() }
            Spacer(Modifier.width(24.dp))
            body()
        } else Column {
            Box(Modifier.size(200.dp)) { cover() }
            Spacer(Modifier.height(16.dp))
            body()
        }
    }
}

@Composable
fun AlbumScreen(id: Long) {
    val app = LocalApp.current
    var d by remember(id) { mutableStateOf<AlbumDetail?>(null) }
    var err by remember(id) { mutableStateOf(false) }
    LaunchedEffect(id, app.inDecoy) {
        err = !app.albumVisible(id)
        if (!err) d = runCatching { app.api!!.album(id) }.onFailure { err = true }.getOrNull()
    }
    if (err) return Muted("Album not found", 18.sp, Modifier.padding(32.dp))
    val a = d ?: return Muted("Loading…", modifier = Modifier.padding(32.dp))
    Page {
        item {
            Hero(
                "Album", a.album.title, a.album.album_artist,
                listOfNotNull(a.album.year?.toString(), a.tracks.firstOrNull { it.genre != null }?.genre, "${a.tracks.size} songs").joinToString(" · "),
                { Cover(a.album.cover_track_id, a.album.title, radius = 10.dp) },
                { Playback.playTracks(a.tracks) }, { Playback.shufflePlay(a.tracks) },
            )
            Spacer(Modifier.height(20.dp))
        }
        itemsIndexed(a.tracks) { i, _ -> TrackRow(a.tracks, i, numbered = true) }
    }
}

@Composable
fun Artists() {
    val app = LocalApp.current
    Page {
        item { T("Artists", 28.sp, FontWeight.ExtraBold); Spacer(Modifier.height(12.dp)) }
        itemsIndexed(app.visibleArtists) { _, a ->
            Row(Modifier.fillMaxWidth().tappable { Nav.go(Route.Artist(a.id)) }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val cover = app.visibleAlbums.firstOrNull { it.album_artist_id == a.id }?.cover_track_id
                    ?: app.visibleTracks.firstOrNull { it.artist_id == a.id }?.id
                Cover(cover, a.name, 52.dp, round = true)
                Spacer(Modifier.width(14.dp))
                Column {
                    T(a.name, 16.sp, FontWeight.SemiBold)
                    Muted("${a.album_count} albums · ${a.track_count} songs")
                }
            }
        }
    }
}

@Composable
fun ArtistScreen(id: Long) {
    val app = LocalApp.current
    var d by remember(id) { mutableStateOf<ArtistDetail?>(null) }
    LaunchedEffect(id, app.inDecoy) {
        d = runCatching { app.api!!.artist(id) }.getOrNull()?.let { r ->
            r.copy(tracks = r.tracks.filter { app.albumVisible(it.album_id) }, albums = r.albums.filter { app.albumVisible(it.id) })
        }
    }
    val a = d ?: return Muted("Loading…", modifier = Modifier.padding(32.dp))
    if (a.tracks.isEmpty() && a.albums.isEmpty()) return Muted("Artist not found", 18.sp, Modifier.padding(32.dp))
    Page {
        item {
            Hero(
                "Artist", a.artist.name, null, "${a.albums.size} albums · ${a.tracks.size} songs",
                { Cover(a.albums.firstOrNull()?.cover_track_id ?: a.tracks.firstOrNull()?.id, a.artist.name, round = true) },
                { Playback.playTracks(a.tracks) }, { Playback.shufflePlay(a.tracks) },
            )
        }
        if (a.tracks.isNotEmpty()) item { Section("Songs") {} }
        itemsIndexed(a.tracks.take(10)) { i, _ -> TrackRow(a.tracks, i) }
        if (a.albums.isNotEmpty()) item { Section("Albums") { AlbumGrid(a.albums) } }
    }
}

@Composable
fun Songs() {
    val app = LocalApp.current
    val list = app.visibleTracks
    Page {
        item {
            T("Songs", 28.sp, FontWeight.ExtraBold)
            Muted("${list.size} songs")
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Play", primary = true) { Playback.playTracks(list) }
                Btn("Shuffle") { Playback.shufflePlay(list) }
            }
            Spacer(Modifier.height(12.dp))
        }
        itemsIndexed(list) { i, _ -> TrackRow(list, i) }
    }
}

@Composable
fun Search(initial: String) {
    val app = LocalApp.current
    var q by remember { mutableStateOf(initial) }
    var res by remember { mutableStateOf<SearchResults?>(null) }
    LaunchedEffect(q, app.inDecoy) {
        if (q.isBlank()) {
            res = null
            return@LaunchedEffect
        }
        delay(200)
        res = runCatching { app.filter(app.api!!.search(q.trim())) }.getOrDefault(SearchResults())
    }
    Page {
        item {
            T("Search", 28.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(12.dp))
            if (LocalTv.current) TvTextField(q, { q = it }, "Songs, artists, albums") else Field(q, { q = it }, "Songs, artists, albums")
        }
        val r = res
        if (q.isNotBlank() && r != null && r.tracks.isEmpty() && r.albums.isEmpty() && r.artists.isEmpty()) {
            item { Spacer(Modifier.height(16.dp)); Muted("No songs, albums or artists match. Check the spelling or try fewer words.") }
        }
        if (r != null && r.tracks.isNotEmpty()) {
            item { Section("Songs") {} }
            itemsIndexed(r.tracks.take(10)) { i, _ -> TrackRow(r.tracks, i) }
        }
        if (r != null && r.albums.isNotEmpty()) item { Section("Albums") { AlbumGrid(r.albums) } }
        if (r != null && r.artists.isNotEmpty()) item {
            Section("Artists") {
                Column { r.artists.forEach { a -> Box(Modifier.fillMaxWidth().tappable { Nav.go(Route.Artist(a.id)) }.padding(10.dp)) { T(a.name, 16.sp) } } }
            }
        }
    }
}

@Composable
fun Liked() {
    val app = LocalApp.current
    val list = app.resolve(app.viewData.likes)
    Page {
        item {
            Hero("Playlist", "Liked songs", null, "${list.size} songs", {
                Box(Modifier.fillMaxSize().background(P.pal.accent.color(), RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Favorite, null, tint = Color.White, modifier = Modifier.size(72.dp))
                }
            }, { Playback.playTracks(list) }, { Playback.shufflePlay(list) })
            Spacer(Modifier.height(16.dp))
            if (list.isEmpty()) Muted("Songs you like show up here. Press the heart next to any song.")
        }
        itemsIndexed(list) { i, _ -> TrackRow(list, i) }
    }
}

@Composable
fun PlaylistScreen(id: String) {
    val app = LocalApp.current
    val p = app.viewData.playlists.firstOrNull { it.id == id } ?: return Muted("Playlist not found", 18.sp, Modifier.padding(32.dp))
    val list = app.resolve(p.tracks)
    Page {
        item {
            Hero("Playlist", p.name, null, "${list.size} songs", { Cover(list.firstOrNull()?.id, p.name, radius = 10.dp) },
                { Playback.playTracks(list) }, { Playback.shufflePlay(list) }) {
                if (app.active?.preview != true) Btn("Delete", danger = true) { app.deletePlaylist(id); Nav.back() }
            }
            Spacer(Modifier.height(16.dp))
            if (list.isEmpty()) Muted("Add songs from any list with the ⋮ button.")
        }
        itemsIndexed(list) { i, _ -> TrackRow(list, i, onRemove = if (app.active?.preview == true) null else ({ app.removeFromPlaylist(id, i) })) }
    }
}

@Composable
fun QueueScreen() {
    val q = Playback.queue
    Page {
        item { T("Queue", 28.sp, FontWeight.ExtraBold); Spacer(Modifier.height(12.dp)) }
        if (q.isEmpty()) item { Muted("Nothing is playing. Play an album or a song and it shows up here.") }
        itemsIndexed(q) { i, t ->
            Row(Modifier.fillMaxWidth().tappable { Playback.jumpTo(i) }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Cover(t.id, t.album ?: t.displayTitle, 40.dp, 4.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    T(t.displayTitle, 15.sp, FontWeight.SemiBold, if (i == Playback.index) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
                    Muted(t.displayArtist, maxLines = 1)
                }
                if (i == Playback.index) Muted("Now playing", 12.sp)
            }
        }
    }
}

/** Current position, polled while visible. */
@Composable
fun rememberPosition(): Pair<Float, Float> {
    val r = remote()
    var pos by remember { mutableFloatStateOf(0f) }
    var dur by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) {
        while (true) {
            val st = r.targetState
            if (r.target != null && st != null) {
                // Another device is playing: show its place in the song.
                pos = st.position_ms.toFloat()
                dur = st.duration_ms.toFloat()
            } else {
                pos = Playback.player.currentPosition.toFloat()
                val d = Playback.player.duration
                dur = if (d > 0) d.toFloat() else ((Playback.current?.duration_ms ?: 0L).toFloat())
            }
            delay(500)
        }
    }
    return pos to dur
}

@Composable
fun Controls(big: Boolean) {
    val r = remote()
    val isPlaying = if (r.target != null) r.targetState?.playing == true else Playback.playing
    val s = if (big) 34.dp else 26.dp
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (big) 18.dp else 4.dp)) {
        if (big) IconButton(onClick = Playback::toggleShuffle) {
            Icon(Icons.Filled.Shuffle, "Shuffle", tint = if (Playback.shuffle) P.pal.accentInk.color() else P.pal.ink2.color())
        }
        IconButton(onClick = Playback::previous) { Icon(Icons.Filled.SkipPrevious, "Previous", tint = P.pal.ink.color(), modifier = Modifier.size(s)) }
        Box(
            Modifier.size(if (big) 68.dp else 44.dp).tappable(androidx.compose.foundation.shape.CircleShape) { Playback.toggle() }
                .background(P.pal.ink.color(), androidx.compose.foundation.shape.CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (isPlaying) "Pause" else "Play", tint = P.pal.bg.color(), modifier = Modifier.size(s))
        }
        IconButton(onClick = Playback::next) { Icon(Icons.Filled.SkipNext, "Next", tint = P.pal.ink.color(), modifier = Modifier.size(s)) }
        if (big) IconButton(onClick = Playback::cycleRepeat) {
            Icon(
                if (Playback.repeat == Player.REPEAT_MODE_ONE) Icons.Filled.RepeatOne else Icons.Filled.Repeat, "Repeat",
                tint = if (Playback.repeat != Player.REPEAT_MODE_OFF) P.pal.accentInk.color() else P.pal.ink2.color(),
            )
        }
    }
}

@Composable
fun NowPlaying() {
    val t: Track = Playback.current ?: return Muted("Nothing is playing.", 18.sp, Modifier.padding(32.dp))
    var playOn by remember { mutableStateOf(false) }
    if (playOn) PlayOnDialog { playOn = false }
    val (pos, dur) = rememberPosition()
    BoxWithConstraints(Modifier.fillMaxSize().padding(24.dp)) {
        val wide = maxWidth > maxHeight
        val art = @Composable { Box(Modifier.size(if (wide) minOf(maxHeight * .8f, 420.dp) else minOf(maxWidth, 380.dp))) { TrackCover(t, radius = 14.dp) } }
        val info = @Composable {
            Column(Modifier.widthIn(max = 480.dp)) {
                T(t.displayTitle, 26.sp, FontWeight.ExtraBold, maxLines = 2)
                T(t.displayArtist + (t.album?.let { " · $it" } ?: ""), 16.sp, color = P.pal.ink2.color(), maxLines = 2)
                Spacer(Modifier.height(16.dp))
                Slider(
                    value = pos.coerceIn(0f, maxOf(dur, 1f)), onValueChange = { Playback.seek(it.toLong()) }, valueRange = 0f..maxOf(dur, 1f),
                    colors = SliderDefaults.colors(thumbColor = P.pal.ink.color(), activeTrackColor = P.pal.ink.color(), inactiveTrackColor = P.pal.line2.color()),
                )
                Row {
                    Muted(formatTime((pos / 1000).toLong()), 12.sp, Modifier.weight(1f))
                    Muted(formatTime((dur / 1000).toLong()), 12.sp)
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) { Controls(big = true) }
                Spacer(Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Muted(t.external?.let { "${it.source} · ${it.license}" } ?: (formatFormat(t) + (t.sample_rate?.let { " · ${it / 1000.0} kHz" } ?: "")), 13.sp, Modifier.weight(1f))
                    LikeButton(t)
                    IconButton(onClick = { Nav.go(Route.Queue) }) { Icon(Icons.AutoMirrored.Filled.QueueMusic, "Queue", tint = P.pal.ink2.color()) }
                    IconButton(onClick = { playOn = true }) { Icon(Icons.Filled.Speaker, "Play on", tint = P.pal.ink2.color()) }
                }
            }
        }
        if (wide) Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(48.dp, Alignment.CenterHorizontally)) { art(); info() }
        else Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically)) { art(); info() }
    }
}
