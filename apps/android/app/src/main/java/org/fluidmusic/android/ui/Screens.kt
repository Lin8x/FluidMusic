package org.fluidmusic.android.ui

import androidx.compose.ui.draw.clip
import org.fluidmusic.android.data.missing
import org.fluidmusic.android.data.missingSongs
import org.fluidmusic.android.data.playerOf
import org.fluidmusic.android.data.changeSongs
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.Vocals
import org.fluidmusic.android.data.isInstrumental
import org.fluidmusic.android.data.pickVocals
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import org.fluidmusic.android.data.ArtistTarget
import org.fluidmusic.android.data.NamePart
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.ExternalPlaylist
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.inSearch
import org.fluidmusic.android.data.nameMatches
import org.fluidmusic.android.data.artistKey
import org.fluidmusic.android.data.isBy
import org.fluidmusic.android.data.ExternalResult
import org.fluidmusic.android.data.ExternalSource
import org.fluidmusic.android.data.copyQuery
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.CLOSE_MATCH
import org.fluidmusic.android.data.matchScore
import org.fluidmusic.android.data.SEARCH_SETTLE_MS
import org.fluidmusic.android.data.rememberSearch
import androidx.compose.material.icons.outlined.Info
import org.fluidmusic.android.data.Filters
import org.fluidmusic.android.data.Facet
import org.fluidmusic.android.data.Hit
import org.fluidmusic.android.data.Kind
import org.fluidmusic.android.data.LENGTHS
import org.fluidmusic.android.data.active
import org.fluidmusic.android.data.filtered
import org.fluidmusic.android.data.kindCounts
import org.fluidmusic.android.data.options
import org.fluidmusic.android.data.qualityOf
import org.fluidmusic.android.data.toggle
import org.fluidmusic.android.data.Within
import org.fluidmusic.android.data.formatOf
import org.fluidmusic.android.data.isName
import org.fluidmusic.android.data.matchesWithin
import org.fluidmusic.android.data.withinCounts
import org.fluidmusic.android.data.Station
import org.fluidmusic.android.data.Album
import org.fluidmusic.android.data.Artist
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.OpenInFull
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.RepeatOne
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import org.fluidmusic.android.R
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.Player
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import org.fluidmusic.android.data.AlbumDetail
import org.fluidmusic.android.data.ArtistDetail
import org.fluidmusic.android.data.SearchResults
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.CoverLook
import org.fluidmusic.android.data.inCover
import org.fluidmusic.android.data.resolveVisual
import org.fluidmusic.android.data.SongVisuals
import org.fluidmusic.android.data.Track
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.formatFormat
import org.fluidmusic.android.data.LyricsState
import org.fluidmusic.android.data.activeLine
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.nextSpeed
import org.fluidmusic.android.data.speedLabel
import org.fluidmusic.android.data.greeting
import org.fluidmusic.android.playback.Playback
import java.util.Calendar

@Composable
fun Page(state: androidx.compose.foundation.lazy.LazyListState = androidx.compose.foundation.lazy.rememberLazyListState(), bar: (@Composable () -> Unit)? = null, top: (@Composable () -> Unit)? = null, content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) {
    val tv = LocalTv.current
    // [top] and [bar] stay above and under the list, whatever part of it is on screen.
    if (bar != null || top != null) return Column(Modifier.fillMaxSize()) {
        if (top != null) Box(Modifier.fillMaxWidth().padding(start = if (tv) 48.dp else 16.dp, end = if (tv) 48.dp else 16.dp, top = if (tv) 24.dp else 8.dp)) { top() }
        Box(Modifier.weight(1f)) { Page(state, content = content) }
        bar?.invoke()
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        state,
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

/** Shown under a page's title while there is no library to show yet. The rest of the app stays usable. */
@Composable
fun Status() {
    val app = LocalApp.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 64.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        when (app.status) {
            ServerStatus.Checking -> Muted("Loading your library…")
            ServerStatus.Denied -> {
                T("Sign in to your server again", 20.sp, FontWeight.Bold)
                Muted(DENIED_TEXT)
                Spacer(Modifier.height(12.dp))
                Btn("Server settings", primary = true) { Nav.go(Route.Settings("Server")) }
            }
            else -> {
                val noNet = !org.fluidmusic.android.data.Net.internet
                T(if (noNet) "No internet connection" else "Can't reach your server", 20.sp, FontWeight.Bold)
                Muted(if (noNet) "Songs downloaded to this phone still play. Your library comes back on its own when you reconnect." else "Check that the server is running and that this device is on the same network or VPN.")
                Spacer(Modifier.height(12.dp))
                Btn("Try again", primary = true) { app.refreshLibrary() }
            }
        }
    }
}

const val DENIED_TEXT = "The server no longer accepts this device's token. It may have been revoked."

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
    val tv = LocalTv.current
    Page {
        item { T("Albums", 28.sp, FontWeight.ExtraBold) }
        // Phones have no rail: Liked songs, artists, songs and playlists are here.
        if (!tv) item {
            Spacer(Modifier.height(10.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(stringResource(R.string.lib_liked)) { Nav.go(Route.Liked) }
                Btn(stringResource(R.string.lib_artists)) { Nav.go(Route.Artists) }
                Btn(stringResource(R.string.lib_songs)) { Nav.go(Route.Songs) }
                app.viewData.playlists.forEach { p -> Btn(p.name) { Nav.go(Route.Playlist(p.id)) } }
            }
        }
        item { Spacer(Modifier.height(12.dp)); Seg(listOf("Recently added", "Title", "Artist", "Year"), sort) { sort = it } }
        item { Spacer(Modifier.height(12.dp)); AlbumGrid(list) }
    }
}

@Composable
fun Hero(
    eyebrow: String,
    title: String,
    sub: String?,
    meta: String,
    cover: @Composable () -> Unit,
    onPlay: () -> Unit = {},
    onShuffle: () -> Unit = {},
    buttons: (@Composable () -> Unit)? = null,
    /** Who it's by, each name opening the artist's page. */
    by: List<NamePart> = emptyList(),
    extra: @Composable () -> Unit = {},
) {
    BoxWithConstraints {
        val wide = maxWidth >= org.fluidmusic.android.ui.adaptive.Breakpoints.Medium
        val body = @Composable {
            Column {
                Muted(eyebrow.uppercase(), 11.sp)
                T(title, 30.sp, FontWeight.ExtraBold)
                if (sub != null) T(sub, 17.sp, FontWeight.Bold, P.pal.accentInk.color())
                if (by.isNotEmpty()) ArtistLine(by, size = 17.sp, weight = FontWeight.Bold, color = P.pal.accentInk.color(), maxLines = 2)
                Muted(meta)
                Spacer(Modifier.height(12.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (buttons != null) buttons() else {
                        Btn("Play", primary = true, onClick = onPlay)
                        Btn("Shuffle", onClick = onShuffle)
                    }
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
    // What's already here shows at once, and stays when the server can't be reached.
    val here = remember(id, app.visibleAlbums, app.allVisibleTracks) { app.albumHere(id) }
    LaunchedEffect(id, app.inDecoy, app.api, app.synced) {
        d = null
        err = !app.albumVisible(id)
        if (!err) d = runCatching { app.api!!.album(id) }.onFailure { err = true }.getOrNull()
    }
    val a = (d ?: here)?.takeIf { app.albumVisible(id) }
    if (a == null && err) return Muted("Album not found", 18.sp, Modifier.padding(32.dp))
    if (a == null) return Muted("Loading…", modifier = Modifier.padding(32.dp))
    val find = rememberFind(id, a.tracks)
    Page {
        item {
            Hero(
                "Album", a.album.title, null,
                listOfNotNull(a.album.year?.toString(), a.tracks.firstOrNull { it.genre != null }?.genre, "${a.tracks.size} songs").joinToString(" · "),
                { Cover(a.album.cover_track_id, a.album.title, radius = 10.dp) },
                { Playback.playTracks(a.tracks) }, { Playback.shufflePlay(a.tracks) },
                extra = { DownloadButton(a.tracks) },
                by = a.album.nameParts(app.knownArtists),
            )
            Spacer(Modifier.height(20.dp))
        }
        findSongs(find)
        items(find.shown) { i -> TrackRow(a.tracks, i, numbered = true, covers = a.album.song_covers) }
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
                    ?: app.visibleTracks.firstOrNull { it.isByArtist(a.id) }?.id
                ArtistCover(cover, a.name, 52.dp)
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
    var allSongs by remember(id) { mutableStateOf(false) }
    var merging by remember(id) { mutableStateOf(false) }
    // What's already here shows at once, and stays when the server can't be reached.
    val here = remember(id, app.artists, app.visibleAlbums, app.allVisibleTracks) { app.artistHere(id) }
    // Again when the library changes (songs credited or saved from Add songs).
    LaunchedEffect(id, app.inDecoy, app.tracks.size, app.visibleTracks, app.api) {
        d = runCatching { app.api!!.artist(id) }.getOrNull()?.let { r ->
            r.copy(tracks = r.tracks.filter { app.albumVisible(it.album_id) }, albums = r.albums.filter { app.albumVisible(it.id) })
        }
    }
    val a = d ?: here ?: return Muted("Loading…", modifier = Modifier.padding(32.dp))
    if (a.tracks.isEmpty() && a.albums.isEmpty()) return Muted("Artist not found", 18.sp, Modifier.padding(32.dp))
    val songs = rememberArtistSongs(a.artist.name, a.tracks)
    val downloads = rememberDownloads()
    Page(bar = songs.pickBar(downloads)) {
        item {
            Hero(
                "Artist", a.artist.name, null, "${a.albums.size} albums · ${a.tracks.size} songs",
                { ArtistCover(a.albums.firstOrNull()?.cover_track_id ?: a.tracks.firstOrNull()?.id, a.artist.name) },
                { Playback.playTracks(a.tracks) }, { Playback.shufflePlay(a.tracks) },
                extra = {
                    DownloadButton(a.tracks)
                    Btn("Add songs") { Nav.go(Route.ArtistAdd(id)) }
                    FollowButton(a.artist.name)
                    // The same artist under another name, or on another platform.
                    if (canManage(app)) Btn("Merge artists") { merging = true }
                    if (canManage(app) && a.tracks.isNotEmpty()) Btn("Delete artist…", danger = true) { DeleteAsk.artist(app, id) }
                },
            )
            if (merging) MergeArtistsDialog(a.artist.name, id) { merging = false }
        }
        if (a.tracks.isNotEmpty()) item { Section("In your library") {} }
        itemsIndexed(if (allSongs) a.tracks else a.tracks.take(10)) { i, _ -> TrackRow(a.tracks, i) }
        if (a.tracks.size > 10) item {
            Box(Modifier.tappable { allSongs = !allSongs }.padding(10.dp)) {
                T(if (allSongs) "Show fewer" else "Show all ${a.tracks.size}", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
            }
        }
        // Everything they released, to play or save.
        if (!app.inDecoy) allSongs(a.artist.name, songs, downloads)
        if (a.albums.isNotEmpty()) item { Section("Albums") { AlbumGrid(a.albums) } }
    }
}

@Composable
fun Songs() {
    val app = LocalApp.current
    val all = app.visibleTracks
    var vocals by rememberSaveable { mutableStateOf<Vocals?>(null) }
    val any = remember(all) { all.any { it.isInstrumental } }
    // Play and Shuffle play what's shown.
    val list = remember(all, vocals) { all.pickVocals(vocals) }
    Page {
        item {
            T("All songs", 28.sp, FontWeight.ExtraBold)
            Muted(if (vocals == null) "${list.size} songs" else "${list.size} of ${all.size} songs")
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Play", primary = true) { Playback.playTracks(list) }
                Btn("Shuffle") { Playback.shufflePlay(list) }
            }
            if (any || vocals != null) Spacer(Modifier.height(12.dp))
            VocalsChips(any, vocals) { vocals = it }
            LibDownloads()
            Spacer(Modifier.height(12.dp))
        }
        itemsIndexed(list) { i, _ -> TrackRow(list, i) }
    }
}

@Composable
fun Search(page: SearchPage) {
    val app = LocalApp.current
    val disc = Playback.discovery
    val q = page.q
    var res by page::res
    var found by page::found
    var finding by page::finding
    var findError by page::findError
    LaunchedEffect(q, app.inDecoy) {
        if (q.isBlank()) {
            res = null
            return@LaunchedEffect
        }
        delay(200)
        res = runCatching { app.filter(app.api!!.search(q.trim())) }.getOrDefault(SearchResults())
    }
    LaunchedEffect(q, app.inDecoy, disc?.searchAllowed) {
        val key = listOf(q, app.inDecoy, disc?.searchAllowed, app.api?.conn?.url)
        if (page.foundFor == key) return@LaunchedEffect
        page.foundFor = null
        found = null
        findError = null
        if (q.trim().length < 2 || disc == null || !disc.searchAllowed) return@LaunchedEffect
        delay(700)
        finding = true
        try {
            found = disc.searchFree(q)?.map { it.toTrack() }
            page.foundFor = key
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            findError = if (e is org.fluidmusic.android.data.ApiException && e.status == 501) "Searching free music sites is turned off on your server."
            else "Couldn't reach the free music sites. Check your connection and try again."
        } finally {
            finding = false
        }
    }
    // Keep it in your recent searches once you stop typing, or leave.
    LaunchedEffect(q) {
        delay(SEARCH_SETTLE_MS)
        app.rememberSearch(q)
    }
    DisposableEffect(Unit) { onDispose { app.rememberSearch(q) } }
    // Live radio too, when the server offers it.
    val radio = radio()
    var stations by page::stations
    LaunchedEffect(q, radio.searchAllowed) {
        val key = listOf(q, radio.searchAllowed, app.api?.conn?.url)
        if (page.stationsFor == key) return@LaunchedEffect
        page.stationsFor = null
        stations = emptyList()
        if (q.trim().length < 2 || !radio.searchAllowed) return@LaunchedEffect
        delay(500)
        stations = runCatching { radio.search(q.trim(), null).take(12) }.getOrDefault(emptyList())
        kotlinx.coroutines.currentCoroutineContext().ensureActive()
        page.stationsFor = key
    }
    // Free music sources from Settings › Sources (an older server has none).
    var plug by page::plug
    LaunchedEffect(q, app.inDecoy) {
        val key = listOf(q, app.inDecoy, app.api?.conn?.url)
        if (page.plugFor == key) return@LaunchedEffect
        page.plugFor = null
        plug = emptyList()
        if (q.trim().length < 2 || app.inDecoy || app.api == null) return@LaunchedEffect
        delay(800)
        plug = runCatching { app.api!!.pluginSearch(q.trim()).also { disc?.log(it.lookups) }.suggestions.map { it.toTrack() } }.getOrDefault(emptyList())
        kotlinx.coroutines.currentCoroutineContext().ensureActive()
        page.plugFor = key
    }
    val plugSet = plug.toSet()
    // YouTube, Spotify and SoundCloud, when they're on in Settings › Sources.
    var ext by page::ext
    var extBusy by page::extBusy
    val extReq = app.settings.externalRequest(q).takeIf { !app.inDecoy && app.api != null }
    LaunchedEffect(extReq) {
        val key = listOf(extReq, app.api?.conn?.url)
        if (page.extFor == key) return@LaunchedEffect
        page.extFor = null
        ext = null
        val req = extReq ?: return@LaunchedEffect
        delay(700)
        extBusy = true
        try {
            ext = app.api!!.externalSearch(app.searchTaste.with(req).copy(playlists = true)).also { disc?.log(it.lookups) }
            page.extFor = key
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            ext = ExternalResult(sources = listOf(ExternalSource("all", 0, if (e is org.fluidmusic.android.data.ApiException && (e.status == 403 || e.status == 404)) "your server doesn't offer this search yet" else "couldn't be reached")))
        } finally {
            extBusy = false
        }
        app.searchTaste.refresh { disc?.log(it) }
    }
    // "Search in" stays as you set it while you type; the other filters start over.
    var within by page::within
    var f0 by page::filters
    val f = f0.copy(within = within, q = q.trim())
    fun setF(n: Filters) {
        within = n.within
        f0 = n
    }
    var allSongs by page::allSongs
    var panel by remember { mutableStateOf(false) }
    val r = res
    // Searching in one part (artists, say) looks through your whole library,
    // not only the first results the server sends.
    val libTracks = r?.tracks.orEmpty().let { first ->
        if (r == null || within == Within.Everything) first
        else first + app.visibleTracks.filter { t -> first.none { it.id == t.id } && matchesWithin(t.title, t.artist ?: t.album_artist, t.album, within, q.trim(), typos = false) }
    }
    val hits = buildList<Hit<Any>> {
        libTracks.forEach { add(Hit(it, Kind.Song, "Your library", "In your library", qualityOf(it.codec), it.duration_ms / 1000, it.year, it.genre, title = it.title, artist = it.artist ?: it.album_artist, album = it.album, format = formatOf(it.codec), instrumental = it.isInstrumental)) }
        r?.albums?.forEach { add(Hit(it, Kind.Album, "Your library", "In your library", year = it.year, title = it.title, artist = it.album_artist, album = it.title)) }
        r?.artists?.forEach { add(Hit(it, Kind.Artist, "Your library", title = it.name, artist = it.name)) }
        stations.forEach { add(Hit(it, Kind.Station, "Radio", "Stream only", genre = it.tags.firstOrNull(), title = it.name)) }
        found.orEmpty().forEach { add(Hit(it, Kind.Song, it.external?.source ?: "Free music", "Free download", "Standard", it.duration_ms / 1000, genre = it.genre, license = it.external?.license, title = it.title, artist = it.artist, album = it.album, instrumental = it.isInstrumental)) }
        plug.forEach { add(Hit(it, Kind.Song, it.external?.source ?: "Plugins", "Free download", "Standard", it.duration_ms / 1000, genre = it.genre, license = it.external?.license, title = it.title, artist = it.artist, album = it.album, instrumental = it.isInstrumental)) }
        if (q.isNotBlank()) app.viewData.playlists.filter { nameMatches(it.name, q) }.forEach { add(Hit(it, Kind.Playlist, "Your library", "In your library")) }
        ext?.playlists.orEmpty().forEach { add(Hit(it, Kind.Playlist, EXTERNAL_NAMES[it.service] ?: it.service, "Stream only", artist = it.owner)) }
        ext?.results.orEmpty().forEach { add(Hit(it, Kind.Song, EXTERNAL_NAMES[it.service] ?: it.service, "Stream only", dur = it.duration_ms?.div(1000), title = it.title, artist = it.artist, instrumental = it.isInstrumental)) }
    }
    val shown = hits.filtered(f)
    val albums = shown.filter { it.kind == Kind.Album }.map { it.ref as Album }
    val artists = shown.filter { it.kind == Kind.Artist }.map { it.ref as Artist }
    val myLists = shown.mapNotNull { it.ref as? Playlist }
    val extLists = shown.mapNotNull { it.ref as? ExternalPlaylist }
    val sts = shown.filter { it.kind == Kind.Station }.map { it.ref as Station }
    // Best first, across every source; loose matches fold away (see MatchScore.kt).
    var loose by page::loose
    val meant = ext?.corrected
    fun fits(title: String?, artist: String?) = maxOf(matchScore(q, title, artist), if (meant == null) 0.0 else matchScore(meant, title, artist))
    val score = { t: Track -> fits(t.title, t.artist) }
    // Your server also weighs plays, songs over other videos, and your taste.
    val extScore = { h: ExternalHit -> h.score?.let { it / 100.0 } ?: fits(h.title, h.artist) }
    val songs = shown.filter { it.kind == Kind.Song && it.src == "Your library" }.map { it.ref as Track }.sortedByDescending(score)
    val freeAll = shown.filter { it.kind == Kind.Song && it.src != "Your library" && it.ref is Track && it.ref !in plugSet }.map { it.ref as Track }.sortedByDescending(score)
    val plugAll = shown.filter { it.ref in plugSet }.map { it.ref as Track }.sortedByDescending(score)
    val extAll = shown.mapNotNull { it.ref as? ExternalHit }.sortedByDescending(extScore)
    val freeShown = if (loose) freeAll else freeAll.filter { score(it) >= CLOSE_MATCH }
    val plugShown = if (loose) plugAll else plugAll.filter { score(it) >= CLOSE_MATCH }
    val extShownAll = if (loose) extAll else extAll.filter { extScore(it) >= CLOSE_MATCH }
    // Searching for an artist: the one in your library with that name, or the one most results online are by
    // (a typo in the name is fine).
    // Their songs you don't have show first.
    val qk = artistKey(q)
    val libArtist = app.visibleArtists.firstOrNull { artistKey(it.name) == qk }
    fun named(n: String?) = isName(q, n) || (meant != null && isName(meant, n))
    val typedArtist = extAll.firstOrNull { artistKey(it.artist) == qk }?.artist
        ?: app.visibleArtists.firstOrNull { a -> named(a.name) && extAll.any { isBy(a.name, it.artist) } }?.name
        ?: extAll.firstOrNull { named(it.artist) }?.artist
        ?: q.trim()
    val byQuery = extAll.count { isBy(typedArtist, it.artist, it.title) }
    val artistName = libArtist?.name ?: if (qk.isNotEmpty() && byQuery >= 3 && byQuery >= extAll.size * 0.4) typedArtist else null
    val owned = app.owned
    val artistNew = if (artistName == null) emptyList() else extAll.filter { isBy(artistName, it.artist, it.title) && owned.copyOf(it) == null }
    val artistNewSet = artistNew.toSet()
    val extShown = extShownAll.filter { it !in artistNewSet }
    // Songs yt-dlp can save (YouTube, SoundCloud) show first, as songs; the rest (Spotify) under On other services.
    val extSongs = extShown.filter { it.service in DOWNLOADABLE }
    val extOther = extShown.filter { it.service !in DOWNLOADABLE }
    var openArtist by page::openArtist
    var openSongs by page::openSongs
    var openOther by page::openOther
    var openFree by page::openFree
    var openLists by page::openLists
    val looseCount = (freeAll.size + plugAll.size + extAll.size) - listOf(freeAll, plugAll).sumOf { l -> l.count { score(it) >= CLOSE_MATCH } } -
        extAll.count { extScore(it) >= CLOSE_MATCH }
    // Your own copy comes before the ones online when it fits what you typed at least as well.
    val songTop = songs.firstOrNull()?.let(score) ?: 0.0
    val libFirst = songTop >= CLOSE_MATCH && songTop >= (extAll.firstOrNull { it.service in DOWNLOADABLE }?.let { fits(it.title, it.artist) } ?: 0.0)
    fun LazyListScope.librarySongs() {
        if (songs.isNotEmpty()) {
            item { Section(if (extSongs.isNotEmpty()) "In your library" else "Songs", "Your library") {} }
            itemsIndexed(if (allSongs) songs else songs.take(10)) { i, _ -> TrackRow(songs, i) }
            if (songs.size > 10) item {
                Box(Modifier.tappable { allSongs = !allSongs }.padding(10.dp)) {
                    T(if (allSongs) "Show fewer" else "Show all ${songs.size}", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
                }
            }
        }
    }
    val scope = rememberCoroutineScope()
    val downloads = rememberDownloads()
    val pick = page.pick
    // Everything that can be picked to download.
    val pickable = if (pick.on) (artistNew + extSongs).filter { it.service in DOWNLOADABLE && owned.copyOf(it) == null }.map { it.pickKey() to it.toGet() } else emptyList()
    val canPick = canDownload(downloads) && !pick.on
    val select = {
        if (downloaderOn(downloads)) {
            // Every song that can be picked is there to see.
            openArtist = true
            openSongs = true
            pick.start()
        }
    }
    @Composable
    fun Online(h: ExternalHit) {
        if (pick.on && h.service in DOWNLOADABLE && owned.copyOf(h) == null) PickRow(pick, h.pickKey(), h.toGet(), h.image, listOfNotNull(h.artist, EXTERNAL_NAMES[h.service]).joinToString(" · "))
        else ExtRow(h)
    }
    Page(page.list, if (pick.on) ({ PickBar(pick, downloads, pickable) }) else null) {
        item {
            T("Search", 28.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(12.dp))
            val done = { app.rememberSearch(q) }
            val hint = "Songs, artists, albums, playlists"
            if (LocalTv.current) TvTextField(q, page::type, hint, onDone = done) else Field(q, page::type, hint, onDone = done, clear = "Clear search")
            RecentSearches(q) { page.type(it) }
        }
        if (q.isNotBlank() && (hits.isNotEmpty() || within != Within.Everything)) item {
            Spacer(Modifier.height(10.dp))
            val act = f.active()
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                Muted("Search in", 13.sp)
                hits.withinCounts(f).forEach { (w, n) -> FilterChipB("${w.label} $n", within == w) { within = w } }
            }
            Spacer(Modifier.height(8.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChipB(if (act.isEmpty()) "Filters" else "Filters · ${act.size}", act.isNotEmpty()) { panel = !panel }
                val kinds = hits.kindCounts(f)
                if (kinds.size > 1) {
                    FilterChipB("All", f.kind == null) { setF(f.copy(kind = null)) }
                    kinds.forEach { (k, n) -> FilterChipB("${k.plural} $n", f.kind == k) { setF(f.copy(kind = k)) } }
                }
                act.forEach { (label, clear) -> FilterChipB("$label  ×", true) { setF(clear(f)) } }
                if (act.isNotEmpty()) Box(Modifier.tappable { setF(Filters(kind = f.kind, within = within)) }.padding(8.dp)) { Muted("Clear all", 13.sp) }
            }
            if (panel) FilterPanel(hits, f, { setF(it) }) { panel = false }
        }
        if (q.isNotBlank() && r != null && shown.isEmpty()) {
            item {
                Spacer(Modifier.height(16.dp))
                Muted(
                    when {
                        within != Within.Playlists -> "Nothing matches. Check the spelling, try fewer words, or clear a filter."
                        extReq != null && (extBusy || ext == null) -> "Searching for playlists…"
                        else -> "No playlists match. Try fewer words."
                    },
                )
            }
        }
        if (q.isNotBlank() && within == Within.Playlists && !app.inDecoy && !app.settings.inSearch(ServiceIds.YOUTUBE)) item {
            Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Muted("Playlists on YouTube aren't searched, because YouTube is off.")
                Btn("Open Sources") { Nav.go(Route.Settings("Services")) }
            }
        }
        if (artistName != null && artistNew.isNotEmpty()) {
            item {
                Section("More by $artistName", "Songs you don't have yet") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        FollowButton(artistName)
                        Btn("Artist page") { openArtist(app, ArtistTarget(artistName, libArtist?.id)) }
                        DownloadArtistButton(artistName, downloads) {
                            val mine = remember(libArtist?.id, app.visibleTracks) { libArtist?.let { a -> app.artistHere(a.id)?.tracks }.orEmpty() }
                            rememberArtistSongs(artistName, mine)
                        }
                        if (canPick) Btn("Select songs", onClick = select)
                    }
                }
            }
            val list = if (openArtist) artistNew else artistNew.take(10)
            items(list.size) { i -> Online(list[i]) }
            if (artistNew.size > 10) item { SeeMore(openArtist, artistNew.size - 10) { openArtist = !openArtist } }
        }
        if (libFirst) librarySongs()
        if (extSongs.isNotEmpty()) {
            item { Section("Songs", "From ${extSongs.map { EXTERNAL_NAMES[it.service] ?: it.service }.distinct().joinToString(" and ")}. Save one to keep it in your library") { if (canPick && artistNew.isEmpty()) Btn("Select songs", onClick = select) } }
            val list = if (openSongs) extSongs else extSongs.take(8)
            items(list.size) { i -> Online(list[i]) }
            if (extSongs.size > 8) item { SeeMore(openSongs, extSongs.size - 8) { openSongs = !openSongs } }
        }
        if (looseCount > 0 && q.trim().length >= 2) item {
            Row(Modifier.fillMaxWidth().padding(top = 14.dp).border(1.dp, P.pal.line.color(), RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Muted(
                    (if (freeShown.isEmpty() && plugShown.isEmpty() && extShown.isEmpty() && !loose) "No close match on other services or free music. " else "") +
                        (if (loose) "Showing $looseCount loose ${if (looseCount == 1) "match" else "matches"} too." else "$looseCount loose ${if (looseCount == 1) "match" else "matches"} hidden."),
                    13.sp, Modifier.weight(1f),
                )
                Box(Modifier.tappable { loose = !loose }.padding(8.dp)) { T(if (loose) "Hide" else "Show", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color()) }
            }
        }
        if (!libFirst) librarySongs()
        if (myLists.isNotEmpty() || extLists.isNotEmpty()) {
            item {
                val from = extLists.map { EXTERNAL_NAMES[it.service] ?: it.service }.distinct().joinToString(" and ")
                Section("Playlists", if (extLists.isEmpty()) "Yours" else if (myLists.isEmpty()) "From $from" else "Yours, and from $from") {}
            }
            items(myLists.size) { i -> MyPlaylistRow(myLists[i]) }
            // Searching in playlists shows them all.
            val list = if (openLists || within == Within.Playlists) extLists else extLists.take(4)
            items(list.size) { i -> ExtPlaylistRow(list[i], downloads) }
            if (extLists.size > 4 && within != Within.Playlists) item { SeeMore(openLists, extLists.size - 4) { openLists = !openLists } }
        }
        if (albums.isNotEmpty()) item { Section("Albums") { AlbumGrid(albums) } }
        if (artists.isNotEmpty()) item {
            Section("Artists") {
                Column { artists.forEach { a -> Box(Modifier.fillMaxWidth().tappable { Nav.go(Route.Artist(a.id)) }.padding(10.dp)) { T(a.name, 16.sp) } } }
            }
        }
        if (sts.isNotEmpty()) item {
            Section("Radio", "Live stations from Radio Browser") {
                Column {
                    sts.forEach { st ->
                        Row(Modifier.fillMaxWidth().tappable { scope.launch { radio.play(st.uuid, st.name) } }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                T(st.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                                Muted("Station · ${st.tags.take(2).joinToString(", ").ifEmpty { st.country ?: "Live" }}", 12.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
        if (q.trim().length >= 2 && disc != null && !app.inDecoy) {
            item {
                Section("Free to download", "Jamendo, ccMixter, Internet Archive") {
                    when {
                        !disc.searchAllowed -> Column {
                            Muted("Turn on Free music in Settings › Sources to search free music sites too. Only the words you type are sent.")
                            Spacer(Modifier.height(8.dp))
                            Btn("Open Sources") { Nav.go(Route.Settings("Services")) }
                        }
                        finding -> Muted("Searching free music sites…")
                        findError != null -> Muted(findError!!)
                        found?.isEmpty() == true -> Muted("No free songs match. Try the artist's name or fewer words.")
                        found != null && freeShown.isEmpty() -> Muted("None of the free songs match your filters.")
                        found != null -> Muted(
                            if (disc.canSave) "Free and Creative Commons songs. Play one first, or download it straight into your music folder with its title and artist filled in."
                            else "Free and Creative Commons songs you can play. Only whoever manages this library can download them into it.",
                        )
                    }
                }
            }
            val freeList = if (openFree) freeShown else freeShown.take(10)
            itemsIndexed(freeList) { i, _ -> FoundRow(freeList, i) }
            if (freeShown.size > 10) item { SeeMore(openFree, freeShown.size - 10) { openFree = !openFree } }
        }
        if (plugShown.isNotEmpty()) {
            item {
                Section("From your plugins", plugShown.mapNotNull { it.external?.source }.distinct().joinToString(", ")) {
                    Muted("Free songs your plugins found. Play one first, or download it into your music folder.")
                }
            }
            itemsIndexed(plugShown) { i, _ -> FoundRow(plugShown, i) }
        }
        val extNames = ext?.sources.orEmpty().filter { it.service != "all" }.map { EXTERNAL_NAMES[it.service] ?: it.service }
        if (q.trim().length >= 2 && extReq != null) {
            item {
                Section("On other services", extNames.joinToString(", ").ifEmpty { null }) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (extBusy) Muted("Searching…")
                        ext?.sources.orEmpty().filter { it.error != null }.forEach { s ->
                            Muted("${EXTERNAL_NAMES[s.service] ?: "This search"} ${s.error}.", 13.sp)
                        }
                        if (ext != null && !extBusy && ext!!.results.isNotEmpty() && extShown.isEmpty() && artistNew.isEmpty()) Muted("None of these match your filters.")
                        if (ext != null && !extBusy && ext!!.results.isNotEmpty()) Muted("They play in each service's own player. Find a copy looks for the same song in your library and free music.", 12.sp)
                    }
                }
            }
            val list = if (openOther) extOther else extOther.take(8)
            items(list.size) { i -> ExtRow(list[i]) }
            if (extOther.size > 8) item { SeeMore(openOther, extOther.size - 8) { openOther = !openOther } }
        }
    }
}

@Composable
internal fun FilterChipB(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.tappable(RoundedCornerShape(16.dp)) { onClick() }
            .background(if (on) P.pal.accent.color() else P.pal.ctl.color(), RoundedCornerShape(16.dp))
            .padding(horizontal = 12.dp, vertical = 7.dp),
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) Color.White else P.pal.ink.color()) }
}

/** Every filter the results allow; long lists show a few with Show all. */
@Composable
private fun FilterPanel(hits: List<Hit<Any>>, f: Filters, set: (Filters) -> Unit, done: () -> Unit) {
    var all by remember { mutableStateOf(setOf<Facet>()) }
    Column(Modifier.fillMaxWidth().padding(top = 10.dp).background(P.pal.card.color(), RoundedCornerShape(14.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Facet.entries.forEach { k ->
            val opts = hits.options(f, k)
            if (opts.isEmpty()) return@forEach
            Column {
                T(k.title, 13.sp, FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    (if (k in all) opts else opts.take(6)).forEach { o -> FilterChipB("${o.value} ${o.count}", o.on) { set(f.toggle(k, o.value)) } }
                }
                if (opts.size > 6) Box(Modifier.tappable { all = if (k in all) all - k else all + k }.padding(vertical = 6.dp)) { Muted(if (k in all) "Show fewer" else "Show all ${opts.size}", 12.sp) }
            }
        }
        Column {
            T("Length", 13.sp, FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LENGTHS.forEach { l -> FilterChipB(l, f.length == l) { set(f.copy(length = l)) } }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Muted("${hits.filtered(f).size} results", 13.sp, Modifier.weight(1f))
            Btn("Done") { done() }
        }
    }
}

/**
 * A song on YouTube, Spotify or SoundCloud: tap to play it in the service's
 * player. [detail] goes before the service's name; with [start] it plays right
 * away, once, and says so with [started].
 */
@Composable
internal fun ExtRow(h: ExternalHit, detail: String? = null, start: Boolean = false, started: () -> Unit = {}, play: (() -> Unit)? = null) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val name = EXTERNAL_NAMES[h.service] ?: h.service
    val open = {
        if (play != null) play()
        else if (h.embed != null) Embed.play(h)
        else runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(h.url))) }
        Unit
    }
    androidx.compose.runtime.LaunchedEffect(start) {
        if (start) {
            started()
            open()
        }
    }
    val from = listOfNotNull(detail, name).joinToString(" · ")
    Row(Modifier.fillMaxWidth().tappable { open() }.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(h.image, h.title, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(h.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            SongLine(h.isInstrumental) { ArtistLine(nameParts(h.artist, LocalApp.current.knownArtists), if (h.artist == null) from else " · $from") }
        }
        h.duration_ms?.let { Muted(formatTime(it / 1000)) }
        val mine = LocalApp.current.owned.copyOf(h)
        if (mine != null) {
            // Already yours: play your copy instead of downloading it again.
            IconButton(onClick = { Playback.playTracks(listOf(mine), 0) }) { Icon(Icons.Filled.CheckCircle, "In your library: play your copy of ${h.title}", tint = P.pal.accentInk.color()) }
        } else {
            if (h.service !in DOWNLOADABLE) IconButton(onClick = { Nav.go(Route.Search(h.copyQuery())) }) { Icon(Icons.Filled.Search, "Find a copy of ${h.title}", tint = P.pal.ink2.color()) }
            SaveMenuButton(h.service, h.url, h.title)
        }
        ExtDots(h, open)
    }
}

/** One of your playlists in the results. */
@Composable
private fun MyPlaylistRow(p: Playlist) {
    Row(Modifier.fillMaxWidth().tappable { Nav.go(Route.Playlist(p.id)) }.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(null, p.name, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(p.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted("Your playlist", 12.sp, maxLines = 1)
        }
    }
}

/** A playlist found online: tap to see its songs, or download every one. */
@Composable
private fun ExtPlaylistRow(p: ExternalPlaylist, d: Downloads) {
    val name = EXTERNAL_NAMES[p.service] ?: p.service
    Row(Modifier.fillMaxWidth().tappable { Nav.go(Route.OnlinePlaylist(p)) }.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(p.image, p.title, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(p.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted(listOfNotNull("Playlist", p.owner, name, p.count?.let(::songCount)).joinToString(" · "), 12.sp, maxLines = 1)
        }
        DownloadPlaylistButton(p, d, "Download")
    }
}

/** The three dots on a song found online. */
@Composable
private fun ExtDots(h: ExternalHit, play: () -> Unit) {
    val app = LocalApp.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var menu by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${h.title}", tint = P.pal.muted.color()) }
        androidx.compose.material3.DropdownMenu(menu, { menu = false }) {
            @Composable
            fun line(text: String, act: () -> Unit) =
                androidx.compose.material3.DropdownMenuItem({ androidx.compose.material3.Text(text) }, { menu = false; act() })
            line("Play", play)
            line("Song info") { openHitInfo(h) }
            val by = nameParts(h.artist, app.knownArtists).mapNotNull { it.to }
            by.forEach { a -> line(if (by.size > 1) "Go to ${a.name}" else "Go to artist") { openArtist(app, a) } }
            line("Find a copy") { Nav.go(Route.Search(h.copyQuery())) }
            line("Open on ${EXTERNAL_NAMES[h.service] ?: h.service}") {
                runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(h.url))) }
            }
        }
    }
}

/** See more, or Show fewer. */
@Composable
internal fun SeeMore(open: Boolean, more: Int, flip: () -> Unit) {
    Box(Modifier.tappable { flip() }.padding(10.dp)) {
        T(if (open) "Show fewer" else "See $more more", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
    }
}

/** A song from a free music site: tap to play, download it into your music folder. */
@Composable
internal fun FoundRow(list: List<Track>, i: Int) {
    val t = list[i]
    val e = t.external ?: return
    val d = Playback.discovery
    val cur = Playback.current?.id == t.id
    Row(
        Modifier.fillMaxWidth().tappable { Playback.playTracks(list, i) }.padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TrackCover(t, 44.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(t.displayTitle, 15.sp, FontWeight.SemiBold, if (cur) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
            SongLine(t.isInstrumental) { ArtistLine(t.nameParts(LocalApp.current.knownArtists), " · ${e.source} · ${e.license}") }
        }
        if (t.duration_ms > 0) Muted(formatTime(t.duration_ms / 1000))
        if (d != null && d.canSave) {
            val busy = e.id in d.saving
            val done = e.id in d.saved
            IconButton(onClick = { d.save(t) }, enabled = !busy && !done) {
                when {
                    busy -> androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = P.pal.accentInk.color())
                    done -> Icon(Icons.Filled.CheckCircle, "Saved to your library", tint = P.pal.accentInk.color())
                    else -> Icon(Icons.Filled.Download, "Download ${t.displayTitle}", tint = P.pal.ink.color())
                }
            }
        }
        var menu by remember { mutableStateOf(false) }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${t.displayTitle}", tint = P.pal.muted.color()) }
            SongMenu(menu, t, { menu = false })
        }
    }
}

@Composable
fun Liked() {
    val app = LocalApp.current
    val list = app.resolve(app.viewData.likes)
    val find = rememberFind("liked", list)
    Page {
        item {
            Hero("Playlist", "Liked songs", null, "${list.size} songs", {
                Box(Modifier.fillMaxSize().background(P.pal.accent.color(), RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Favorite, null, tint = Color.White, modifier = Modifier.size(72.dp))
                }
            }, { Playback.playTracks(list) }, { Playback.shufflePlay(list) }, extra = { DownloadButton(list) })
            Spacer(Modifier.height(16.dp))
            if (list.isEmpty()) Muted("Songs you like show up here. Press the heart next to any song.")
        }
        findSongs(find)
        items(find.shown) { i -> TrackRow(list, i) }
    }
}

@Composable
fun PlaylistScreen(id: String) {
    val app = LocalApp.current
    val p = app.viewData.playlists.firstOrNull { it.id == id } ?: return Muted("Playlist not found", 18.sp, Modifier.padding(32.dp))
    val library = app.visibleTracks
    val mine = remember(p.tracks, library) { app.resolve(p.tracks) }
    val rows = remember(p, mine) { playlistRows(app, p, mine) }
    val list = remember(rows) { rows.map { it.t } }
    val find = rememberFind(id, list)
    val player = remember(p.online) { playerOf(p) }
    val readOnly = app.active?.preview == true
    var picking by remember(id) { mutableStateOf<OnlineSong?>(null) }
    picking?.let { PickSong(id, it) { picking = null } }
    var onMissing by remember(id) { mutableStateOf(false) }
    val miss = remember(id) { MissingState() }
    val songs = p.online?.songs.orEmpty()
    val total = remember(songs, readOnly, app.inDecoy) { if (readOnly || app.inDecoy) 0 else songs.count { it.missing } }
    val shown = remember(songs, miss.words, miss.sort) { missingSongs(songs, miss.words, miss.sort) }
    // With nothing found, what wasn't is all there is to show.
    val showMissing = total > 0 && (onMissing || list.isEmpty())
    Page {
        item {
            val meta = player?.let { "From ${EXTERNAL_NAMES[it.service]}" } ?: "${list.size} songs"
            Hero("Playlist", p.name, null, meta, { Cover(mine.firstOrNull()?.id, p.name, radius = 10.dp) }, buttons = {
                if (player == null) {
                    Btn("Play", primary = true) { Embed.playList(list, 0) }
                    Btn("Shuffle") { Embed.playList(list, null) }
                }
            }) {
                if (mine.isNotEmpty() || player == null) DownloadButton(mine)
                if (!readOnly && canManage(app) && mine.isNotEmpty()) Btn("Convert to album") { PlaylistToAlbumAsk.open = p }
                if (!readOnly) Btn("Delete…", danger = true) { DeletePlaylistAsk.open = p }
            }
            Spacer(Modifier.height(16.dp))
            StillComing(p)
            if (!readOnly && !app.inDecoy) ImportedSongs(p)
            if (total > 0) Row(Modifier.padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (list.isNotEmpty()) FilterChipB("${stringResource(R.string.bring_found)} ${list.size}", !showMissing) { onMissing = false }
                FilterChipB("${stringResource(R.string.bring_missing)} $total", showMissing) { onMissing = true }
            }
            if (player != null) ServicePlayer(player.src, Modifier.fillMaxWidth().height(460.dp).clip(RoundedCornerShape(12.dp)))
            else if (list.isEmpty() && p.online == null) Muted("Add songs from any list with the ⋮ button.")
        }
        if (!showMissing) findSongs(find)
        if (showMissing) missingSongs(id, miss, total, shown) { picking = it }
        else items(find.shown) { i ->
            val r = rows[i]
            TrackRow(
                list, i, play = { Embed.playList(list, i) },
                onFix = if (readOnly || r.song == null) null else ({ picking = r.song }),
                onRemove = if (readOnly) null else ({ if (r.at != null) app.removeFromPlaylist(id, r.at) else app.changeSongs(id) { s -> s.takeIf { it != r.song } } }),
            )
        }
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
                    ArtistLine(t.nameParts(LocalApp.current.knownArtists))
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
private fun SkipButton(label: String, desc: String, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).semantics { contentDescription = desc }.tappable(androidx.compose.foundation.shape.CircleShape, onClick),
        contentAlignment = Alignment.Center,
    ) { T(label, 15.sp, FontWeight.Bold, P.pal.ink2.color()) }
}

@Composable
fun Controls(big: Boolean) {
    val r = remote()
    val isPlaying = if (r.target != null) r.targetState?.playing == true else Playback.playing
    val s = if (big) 34.dp else 26.dp
    // Live radio has no next or previous; podcasts swap shuffle and repeat for −15 / +30.
    val live = r.target == null && Playback.isLive
    val podcast = r.target == null && Playback.isPodcast
    val dim = if (live) .35f else 1f
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (big) 18.dp else 4.dp)) {
        if (big && podcast) SkipButton("−15", stringResource(R.string.skip_back)) { Playback.skipBy(-15) }
        else if (big) IconButton(onClick = Playback::toggleShuffle, enabled = !live) {
            Icon(Icons.Filled.Shuffle, "Shuffle", tint = (if (Playback.shuffle) P.pal.accentInk.color() else P.pal.ink2.color()).copy(alpha = dim))
        }
        IconButton(onClick = { Playback.previous() }, enabled = !live) { Icon(Icons.Filled.SkipPrevious, "Previous", tint = P.pal.ink.color().copy(alpha = dim), modifier = Modifier.size(s)) }
        Box(
            Modifier.size(if (big) 68.dp else 44.dp).tappable(androidx.compose.foundation.shape.CircleShape) { Playback.toggle() }
                .background(P.pal.ink.color(), androidx.compose.foundation.shape.CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (isPlaying) "Pause" else "Play", tint = P.pal.bg.color(), modifier = Modifier.size(s))
        }
        IconButton(onClick = { Playback.next() }, enabled = !live) { Icon(Icons.Filled.SkipNext, "Next", tint = P.pal.ink.color().copy(alpha = dim), modifier = Modifier.size(s)) }
        if (big && podcast) SkipButton("+30", stringResource(R.string.skip_forward)) { Playback.skipBy(30) }
        else if (big) IconButton(onClick = Playback::cycleRepeat, enabled = !live) {
            Icon(
                if (Playback.repeat == Player.REPEAT_MODE_ONE) Icons.Filled.RepeatOne else Icons.Filled.Repeat, "Repeat",
                tint = (if (Playback.repeat != Player.REPEAT_MODE_OFF) P.pal.accentInk.color() else P.pal.ink2.color()).copy(alpha = dim),
            )
        }
    }
}

/** A small round-cornered toggle chip under the controls (Lyrics, Visual, speed). */
@Composable
private fun NpChip(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.tappable(RoundedCornerShape(16.dp), onClick).background(if (on) P.pal.ink.color() else P.pal.ctl.color())
            .padding(horizontal = 14.dp, vertical = 7.dp),
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) P.pal.bg.color() else P.pal.ink2.color()) }
}

/** Find lyrics, and write or edit them where this device may change the library. */
@Composable
private fun LyricsActions(t: Track, has: Boolean) {
    val app = LocalApp.current
    Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        NpChip(stringResource(R.string.lyrics_find), false) { Nav.go(Route.Lyrics(t.id)) }
        if (has && canManage(app)) NpChip(stringResource(R.string.lyrics_edit), false) { Nav.go(Route.Lyrics(t.id, edit = true)) }
    }
}

@Composable
fun LyricsPanel(t: Track, modifier: Modifier = Modifier) {
    val store = lyricsStore()
    val app = LocalApp.current
    LaunchedEffect(t.id, store.online, app.api) { store.load(t) }
    val st = store.state(t)
    val pal = P.pal
    var pos by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(t.id) {
        while (true) {
            pos = Playback.player.currentPosition / 1000f
            delay(200)
        }
    }
    Column(modifier) {
        when (st) {
            null, LyricsState.Loading -> Muted(stringResource(R.string.lyrics_loading), 15.sp)
            LyricsState.Error -> {
                Muted(stringResource(R.string.lyrics_error), 15.sp)
                LyricsActions(t, has = false)
            }
            is LyricsState.None -> {
                Muted(stringResource(if (st.online) R.string.lyrics_none else R.string.lyrics_none_offline), 15.sp)
                LyricsActions(t, has = false)
            }
            is LyricsState.Ok -> {
                val synced = st.synced
                val listState = rememberLazyListState()
                val active = if (synced != null) activeLine(synced, pos.toDouble()) else -1
                LaunchedEffect(active) { if (active >= 0) listState.animateScrollToItem(maxOf(0, active - 2)) }
                LazyColumn(Modifier.weight(1f, fill = false), state = listState) {
                    if (synced != null) {
                        itemsIndexed(synced) { i, l ->
                            val alpha = when {
                                i == active -> 1f
                                i < active -> .35f
                                else -> .55f
                            }
                            val desc = stringResource(R.string.lyrics_seek_to, l.text)
                            Box(
                                Modifier.fillMaxWidth().semantics { contentDescription = desc }
                                    .tappable(RoundedCornerShape(8.dp)) { Playback.seek((l.t * 1000).toLong()) }.padding(vertical = 6.dp, horizontal = 4.dp),
                            ) {
                                T(l.text.ifEmpty { "♪" }, 20.sp, if (i == active) FontWeight.ExtraBold else FontWeight.Bold, pal.ink.color().copy(alpha = alpha))
                            }
                        }
                    } else {
                        itemsIndexed(st.plain ?: emptyList()) { _, l -> T(l.ifEmpty { " " }, 18.sp, FontWeight.SemiBold, modifier = Modifier.padding(vertical = 3.dp)) }
                    }
                }
                Muted(
                    when (st.lyrics.source) {
                        "file" -> stringResource(R.string.lyrics_from_file)
                        "LRCLIB" -> stringResource(if (synced != null) R.string.lyrics_synced_lrclib else R.string.lyrics_plain_lrclib)
                        else -> stringResource(R.string.lyrics_from_plugin, st.lyrics.source)
                    },
                    12.sp, Modifier.padding(top = 8.dp),
                )
                LyricsActions(t, has = true)
            }
        }
    }
}

/**
 * The lyrics card under the cover on Now playing: a few lines that follow the
 * song. Tap it, or its button, for the full lyrics. It doesn't scroll by hand,
 * so scrolling the page never gets stuck in it.
 */
@Composable
fun LyricsCard(st: LyricsState.Ok, positionMs: Float, modifier: Modifier = Modifier, color: Color = P.pal.accent.color(), onExpand: () -> Unit) {
    val synced = st.synced
    val listState = rememberLazyListState()
    val active = if (synced != null) activeLine(synced, positionMs / 1000.0) else -1
    val motion = motionAllowed()
    LaunchedEffect(active, synced) {
        val to = maxOf(0, active - 1)
        if (motion) listState.animateScrollToItem(to) else listState.scrollToItem(to)
    }
    val expand = stringResource(R.string.lyrics_expand)
    Column(
        modifier.fillMaxWidth().height(340.dp).tappable(RoundedCornerShape(16.dp), onExpand)
            .background(lerp(color, Color.Black, .5f), RoundedCornerShape(16.dp)).padding(start = 20.dp, end = 14.dp, top = 12.dp, bottom = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            T(stringResource(R.string.lyrics_title), 16.sp, FontWeight.Bold, Color.White, modifier = Modifier.weight(1f))
            Box(
                Modifier.size(40.dp).tappable(CircleShape, onExpand).background(Color.Black.copy(alpha = .3f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.OpenInFull, expand, tint = Color.White, modifier = Modifier.size(16.dp)) }
        }
        Spacer(Modifier.height(8.dp))
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState, userScrollEnabled = false) {
            if (synced != null) itemsIndexed(synced) { i, l ->
                val alpha = if (i == active) 1f else if (i < active) .75f else .55f
                T(l.text.ifEmpty { "♪" }, 22.sp, FontWeight.Bold, Color.White.copy(alpha = alpha), modifier = Modifier.padding(vertical = 6.dp))
            } else itemsIndexed(st.plain ?: emptyList()) { _, l ->
                T(l.ifEmpty { " " }, 18.sp, FontWeight.SemiBold, Color.White.copy(alpha = .92f), modifier = Modifier.padding(vertical = 3.dp))
            }
        }
    }
}

/** Now playing, washed in the colours of the song's cover. */
@Composable
fun NowPlaying() {
    val t: Track = Playback.current ?: return Muted("Nothing is playing.", 18.sp, Modifier.padding(32.dp))
    val look = rememberCoverLook(t)
    val pal = P.pal
    val wash by animateColorAsState((look?.wash ?: pal.bg).color(), tween(800), label = "wash")
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(wash, pal.bg.color())))) {
        ProvidePalette(look?.let { pal.inCover(it) } ?: pal) { NowPlayingPage(t, look) }
    }
}

@Composable
private fun NowPlayingPage(t: Track, look: CoverLook?) {
    val app = LocalApp.current
    var playOn by remember { mutableStateOf(false) }
    if (playOn) PlayOnDialog { playOn = false }
    val store = lyricsStore()
    // Lyrics load with Now playing, for the card under the cover.
    LaunchedEffect(t.id, store.online, app.api) { store.load(t) }
    var showVisual by rememberSaveable { mutableStateOf(false) }
    var pickVisual by remember { mutableStateOf(false) }
    val api = app.api
    LaunchedEffect(api) { api?.let { SongVisuals.load(it) } }
    val songChoice = SongVisuals.of(t)
    val style = resolveVisual(songChoice, app.settings.visualSetting)
    val colors = visualColors(look)
    val motion = motionAllowed()
    val visualOn = style != "Off" && motion
    if (pickVisual) VisualPicker(t, songChoice) { pickVisual = false }
    val live = Playback.isLive
    val (pos, dur) = rememberPosition()
    Box(Modifier.fillMaxSize()) {
        // The visual moves softly behind Now playing.
        if (visualOn && !showVisual) Visualiser(style, t, Playback.playing, colors, Modifier.fillMaxSize().alpha(if (style == "Auto") .6f else .35f))
        BoxWithConstraints(Modifier.fillMaxSize().navigationBarsPadding().padding(24.dp)) {
            val wide = maxWidth > maxHeight
            val artSize = if (wide) minOf(maxHeight * .8f, 420.dp) else minOf(maxWidth, 380.dp)
            val art = @Composable {
                Box(Modifier.size(artSize)) {
                    when {
                        store.open && t.isLibrary -> LyricsPanel(t, Modifier.fillMaxSize())
                        showVisual && visualOn -> Visualiser(style, t, Playback.playing, colors, Modifier.fillMaxSize())
                        else -> TrackCover(t, radius = 14.dp)
                    }
                }
            }
            val info = @Composable {
                Column(Modifier.widthIn(max = 480.dp)) {
                    T(t.displayTitle, 26.sp, FontWeight.ExtraBold, maxLines = 2)
                    ArtistLine(t.nameParts(app.knownArtists), t.album?.let { " · $it" } ?: "", size = 16.sp, color = P.pal.ink2.color(), maxLines = 2)
                    Spacer(Modifier.height(16.dp))
                    if (live) {
                        // Live radio: no seeking; a full red bar and LIVE instead of the time.
                        Box(Modifier.fillMaxWidth().padding(vertical = 18.dp).height(4.dp).background(Color(0xFFFF6961), RoundedCornerShape(2.dp)))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            LiveBadge()
                            Spacer(Modifier.width(8.dp))
                            Muted(listOfNotNull(t.radio?.country, t.radio?.bitrate?.let { stringResource(R.string.radio_kbps, it) }).joinToString(" · "), 12.sp)
                        }
                    } else {
                        Slider(
                            value = pos.coerceIn(0f, maxOf(dur, 1f)), onValueChange = { Playback.seek(it.toLong()) }, valueRange = 0f..maxOf(dur, 1f),
                            colors = SliderDefaults.colors(thumbColor = P.pal.ink.color(), activeTrackColor = P.pal.ink.color(), inactiveTrackColor = P.pal.line2.color()),
                        )
                        Row {
                            Muted(formatTime((pos / 1000).toLong()), 12.sp, Modifier.weight(1f))
                            Muted(formatTime((dur / 1000).toLong()), 12.sp)
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) { Controls(big = true) }
                    Spacer(Modifier.height(12.dp))
                    val saving = rememberSaving(t)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        saving?.let { s -> NpChip(s.state.label, s.state.done, s.save.takeIf { !s.state.busyOrDone } ?: {}) }
                        OutputChip { playOn = true }
                        if (t.isLibrary) NpChip(stringResource(R.string.lyrics_title), store.open) {
                            store.open = !store.open
                            if (store.open) showVisual = false
                        }
                        if (visualOn) NpChip(stringResource(R.string.visual_chip, visualName(style)), showVisual) {
                            showVisual = !showVisual
                            if (showVisual) store.open = false
                        }
                        if (motion) NpChip(stringResource(R.string.visual_change), false) { pickVisual = true }
                        if (Playback.isPodcast) NpChip(speedLabel(app.settings.podcastSpeed), false) {
                            app.updateSettings { it.copy(podcastSpeed = nextSpeed(it.podcastSpeed)) }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Muted(
                            when {
                                t.radio != null -> stringResource(R.string.radio_live_radio)
                                t.podcast != null -> stringResource(R.string.podcasts_podcast) + " · " + speedLabel(app.settings.podcastSpeed)
                                // "Not saved" goes once it is.
                                t.external?.id?.startsWith("yt-") == true && saving?.state?.done == true -> t.external.source
                                t.external != null -> "${t.external.source} · ${t.external.license}"
                                else -> formatFormat(t) + (t.sample_rate?.let { " · ${it / 1000.0} kHz" } ?: "")
                            },
                            13.sp, Modifier.weight(1f),
                        )
                        LikeButton(t)
                        IconButton(onClick = { openSongInfo(t) }) { Icon(Icons.Outlined.Info, "Song info", tint = P.pal.ink2.color()) }
                        IconButton(onClick = { Nav.go(Route.Queue) }) { Icon(Icons.AutoMirrored.Filled.QueueMusic, "Queue", tint = P.pal.ink2.color()) }
                    }
                }
            }
            val fullLyrics = store.open && t.isLibrary
            // Lyrics sit under the cover: scroll down for them, or open them in full.
            val card = if (fullLyrics) null else store.state(t) as? LyricsState.Ok
            // The cover and controls fill the screen, with the top of the card showing below them.
            val mainHeight = if (card != null) maxHeight - 40.dp else maxHeight
            if (fullLyrics && !wide && maxHeight > 560.dp) Column(
                // Full lyrics take the cover's place and all the room above the controls.
                Modifier.fillMaxSize().padding(top = 28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                LyricsPanel(t, Modifier.weight(1f).widthIn(max = 480.dp).fillMaxWidth())
                info()
            }
            else Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (wide) Row(
                    Modifier.fillMaxWidth().heightIn(min = mainHeight),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(48.dp, Alignment.CenterHorizontally),
                ) { art(); info() }
                else Column(
                    Modifier.fillMaxWidth().heightIn(min = mainHeight),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically),
                ) { art(); info() }
                if (card != null) {
                    Spacer(Modifier.height(16.dp))
                    key(t.id) {
                        LyricsCard(card, pos, Modifier.widthIn(max = 720.dp), color = (look?.card ?: P.pal.accent).color()) {
                            store.open = true
                            showVisual = false
                        }
                    }
                }
            }
        }
        // Now playing covers the whole screen on phones, so it has its own way
        // back. It comes last so it sits on top: under the scrolling page, the
        // page took most taps meant for it.
        if (!LocalTv.current) Box(
            Modifier.align(Alignment.TopStart).padding(8.dp).size(44.dp)
                .tappable(androidx.compose.foundation.shape.CircleShape) { if (!Nav.back()) Nav.tab(Route.Home) },
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.KeyboardArrowDown, "Close Now playing", tint = P.pal.ink.color(), modifier = Modifier.size(30.dp)) }
    }
}

/** Keeps these songs on this device for listening offline, or removes them. */
@Composable
fun DownloadButton(list: List<Track>) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val server = app.downloadServer ?: return
    val api = app.api ?: return
    val d = app.downloads
    val songs = list.filter { it.isLibrary }
    if (songs.isEmpty()) return
    val prog = d.progress
    when {
        prog != null -> Btn("${prog.first}/${prog.second}") {}
        songs.all { d.has(server, it) } -> Btn("Downloaded ✓") { d.remove(server, songs) }
        else -> Btn("Download") {
            scope.launch {
                val failed = d.download(api, server, songs)
                app.showToast(if (failed > 0) "Couldn't download $failed of ${songs.size} songs" else "Downloaded for listening offline")
            }
        }
    }
}
