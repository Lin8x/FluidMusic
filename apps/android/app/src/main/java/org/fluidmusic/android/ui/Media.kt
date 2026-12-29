package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.R
import org.fluidmusic.android.data.Blocked
import org.fluidmusic.android.data.Episode
import org.fluidmusic.android.data.Net
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.blockedReason
import org.fluidmusic.android.data.blockedText
import org.fluidmusic.android.data.netStateOf
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.data.Feed
import org.fluidmusic.android.data.FeedState
import org.fluidmusic.android.data.GENRES
import org.fluidmusic.android.data.LyricsStore
import org.fluidmusic.android.data.PODCAST_GENRES
import org.fluidmusic.android.data.PodcastHit
import org.fluidmusic.android.data.Podcasts
import org.fluidmusic.android.data.Radio
import org.fluidmusic.android.data.SavedStation
import org.fluidmusic.android.data.Station
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.looksLikeUrl
import org.fluidmusic.android.data.publishedMs
import org.fluidmusic.android.data.toSaved
import org.fluidmusic.android.playback.Playback
import java.text.DateFormat
import java.util.Date

@Composable
fun radio(): Radio = (LocalContext.current.applicationContext as FluidApp).radio

@Composable
fun podcasts(): Podcasts = (LocalContext.current.applicationContext as FluidApp).podcasts

@Composable
fun lyricsStore(): LyricsStore = (LocalContext.current.applicationContext as FluidApp).lyrics

/** Station and show artwork through your server, over a coloured initial. */
@Composable
fun MediaArt(image: String?, seed: String, size: Dp? = null, radius: Dp = 8.dp) = MediaArt(listOfNotNull(image), seed, size, radius)

/** The first of these pictures that loads. */
@Composable
fun MediaArt(images: List<String>, seed: String, size: Dp? = null, radius: Dp = 8.dp) {
    val app = LocalApp.current
    val h = (seed.hashCode() and 0x7fffffff) % 360
    val grad = Brush.linearGradient(listOf(Color.hsl(h.toFloat(), .45f, .42f), Color.hsl(((h + 40) % 360).toFloat(), .5f, .22f)))
    val mod = (if (size != null) Modifier.size(size) else Modifier.fillMaxWidth().aspectRatio(1f)).clip(RoundedCornerShape(radius)).background(grad)
    Box(mod, contentAlignment = Alignment.Center) {
        T(seed.trim().take(1).uppercase(), 22.sp, FontWeight.ExtraBold, Color.White.copy(alpha = .85f))
        val api = app.api
        var at by remember(images) { mutableIntStateOf(0) }
        val image = images.getOrNull(at)
        if (api != null && image != null) {
            AsyncImage(model = api.mediaImageUrl(image), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize(), onError = { at++ })
        }
    }
}

@Composable
private fun Chip(label: String, on: Boolean, onClick: () -> Unit) {
    val pal = P.pal
    Box(
        Modifier.tappable(RoundedCornerShape(17.dp), onClick).background(if (on) pal.ink.color() else pal.ctl.color())
            .padding(horizontal = 14.dp, vertical = 8.dp),
    ) { T(label, 14.sp, FontWeight.SemiBold, if (on) pal.bg.color() else pal.ink2.color()) }
}

@Composable
private fun Unavailable(title: String, text: String) = Page {
    item {
        T(title, 28.sp, FontWeight.ExtraBold)
        Spacer(Modifier.height(12.dp))
        Muted(text, 15.sp)
    }
}

/** Why [service] can't be used right now, or null when it can. */
@Composable
fun serviceBlocked(service: String): Blocked? {
    val app = LocalApp.current
    val net = netStateOf(Net.internet, app.status == ServerStatus.Offline)
    return blockedReason(app.inDecoy, app.settings.usable(service), app.api != null, app.conn?.local == true, net)
}

/** A page that says why [name] can't be used, with the button that fixes it. */
@Composable
private fun BlockedPage(title: String, name: String, b: Blocked) = Page {
    item {
        val app = LocalApp.current
        T(title, 28.sp, FontWeight.ExtraBold)
        Spacer(Modifier.height(12.dp))
        Muted(blockedText(b, name), 15.sp)
        Spacer(Modifier.height(14.dp))
        when (b) {
            Blocked.Off -> Btn("Open Sources", primary = true) { Nav.go(Route.Settings("Services")) }
            Blocked.NoServer -> Btn("Open Server settings", primary = true) { Nav.go(Route.Settings("Server")) }
            Blocked.Offline, Blocked.ServerDown -> Btn("Try again", primary = true) { app.refreshLibrary() }
            Blocked.Decoy -> {}
        }
    }
}

@Composable
private fun CardGrid(count: Int, card: @Composable (Int, Dp) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val min = if (LocalTv.current) 190.dp else 150.dp
        val cols = maxOf(2, (maxWidth / min).toInt())
        val w = maxWidth / cols
        FlowRow(Modifier.fillMaxWidth()) { repeat(count) { card(it, w) } }
    }
}

// ---------- radio ----------

@Composable
private fun StationCard(s: SavedStation, image: String?, width: Dp, onPlay: () -> Unit) {
    val r = radio()
    val cur = Playback.current?.radio?.uuid == s.uuid
    val live = cur && Playback.playing
    val fav = r.isFavourite(s.uuid)
    val sub = listOfNotNull(s.country, s.bitrate?.let { stringResource(R.string.radio_kbps, it) } ?: s.codec).joinToString(" · ")
        .ifEmpty { s.tags.take(2).joinToString(", ") }
    Column(Modifier.width(width).padding(6.dp)) {
        Box(Modifier.fillMaxWidth().tappable(RoundedCornerShape(10.dp)) { if (cur) Playback.toggle() else onPlay() }) {
            MediaArt(image, s.name, radius = 10.dp)
            Box(
                Modifier.padding(8.dp).background(if (live) P.pal.accent.color() else Color(0xFFD70015), RoundedCornerShape(6.dp))
                    .padding(horizontal = 7.dp, vertical = 2.dp),
            ) { T(stringResource(if (live) R.string.live_playing else R.string.live_badge), 11.sp, FontWeight.Bold, Color.White) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(top = 6.dp)) {
                T(s.name, 14.sp, FontWeight.SemiBold, if (cur) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
                Muted(sub, 12.sp, maxLines = 1)
            }
            IconButton(onClick = { r.toggleFavourite(s) }) {
                Icon(
                    if (fav) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                    stringResource(if (fav) R.string.radio_unfav else R.string.radio_fav),
                    tint = if (fav) Color(0xFFFF4D6D) else P.pal.muted.color(),
                )
            }
        }
    }
}

/** Stations on Home: your favourites first, then popular ones. Follows Settings › Sources. */
@Composable
fun RadioShelf() {
    val r = radio()
    val scope = rememberCoroutineScope()
    if (!r.homeAllowed) return
    var popular by remember { mutableStateOf<List<Station>>(emptyList()) }
    LaunchedEffect(r.homeAllowed, LocalApp.current.synced) { popular = runCatching { r.search(null, null).take(12) }.getOrDefault(emptyList()) }
    val favs = r.favourites
    LaunchedEffect(favs.size, LocalApp.current.synced) { r.loadImages(favs.take(16)) }
    val favSet = favs.map { it.uuid }.toSet()
    val cards = favs.map { it to r.images[it.uuid] } + popular.filter { it.uuid !in favSet }.map { toSaved(it, 0) to it.image }
    if (cards.isEmpty()) return
    Section(if (favs.isNotEmpty()) "Your stations" else "Popular radio", "Live from Radio Browser") {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
            cards.take(16).forEach { (s, img) -> StationCard(s, img, if (LocalTv.current) 190.dp else 150.dp) { scope.launch { r.play(s.uuid, s.name) } } }
        }
    }
}

@Composable
fun RadioScreen() {
    val r = radio()
    val scope = rememberCoroutineScope()
    serviceBlocked(ServiceIds.RADIO)?.let { return BlockedPage(stringResource(R.string.radio_title), "Radio", it) }
    if (!r.allowed) return Unavailable(stringResource(R.string.radio_title), stringResource(R.string.radio_decoy))
    var q by remember { mutableStateOf("") }
    var retry by remember { mutableIntStateOf(0) }
    // null: popular; "fav": favourites only; else a Radio Browser tag.
    var genre by remember { mutableStateOf<String?>(null) }
    var list by remember { mutableStateOf<List<Station>?>(null) }
    var failed by remember { mutableStateOf(false) }
    val searching = q.isNotBlank()
    val favOnly = genre == "fav" && !searching
    LaunchedEffect(q, genre, r.allowed, retry, LocalApp.current.synced) {
        if (favOnly) return@LaunchedEffect
        failed = false
        if (searching) delay(400)
        list = try {
            if (searching) r.search(q, null) else r.search(null, genre)
        } catch (e: Exception) {
            failed = true
            emptyList()
        }
    }
    val favs = r.favourites
    val favSet = favs.map { it.uuid }.toSet()
    val results = (list ?: emptyList()).sortedByDescending { it.uuid in favSet }
    val genreName = GENRES.firstOrNull { it.second == genre }?.first
    val play = { s: SavedStation -> scope.launch { r.play(s.uuid, s.name) }; Unit }
    Page {
        item {
            T(stringResource(R.string.radio_title), 28.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(12.dp))
            val hint = stringResource(R.string.radio_search)
            if (LocalTv.current) TvTextField(q, { q = it }, hint) else Field(q, { q = it }, hint)
            if (!searching) {
                Spacer(Modifier.height(12.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Chip(stringResource(R.string.radio_genre_all), genre == null) { genre = null }
                    Chip(stringResource(R.string.radio_genre_favourites), genre == "fav") { genre = "fav" }
                    GENRES.forEach { (label, tag) -> Chip(label, genre == tag) { genre = tag } }
                }
            }
        }
        if (favOnly || (!searching && genre == null)) item {
            Section(stringResource(R.string.radio_favourites)) {
                if (favs.isEmpty()) Muted(stringResource(R.string.radio_no_favourites))
                else CardGrid(favs.size) { i, w -> StationCard(favs[i], r.images[favs[i].uuid], w) { play(favs[i]) } }
            }
        }
        if (!favOnly) item {
            Section(if (searching) stringResource(R.string.radio_results) else genreName ?: stringResource(R.string.radio_popular)) {
                when {
                    list == null -> Muted(stringResource(R.string.radio_loading))
                    failed -> Column {
                        Muted(stringResource(R.string.radio_offline))
                        Spacer(Modifier.height(10.dp))
                        Btn("Try again") { list = null; retry++ }
                    }
                    results.isEmpty() -> Muted(stringResource(R.string.radio_none))
                    else -> CardGrid(results.size) { i, w ->
                        val st = results[i]
                        StationCard(toSaved(st, 0), st.image, w) { scope.launch { r.play(st.uuid, st.name) } }
                    }
                }
            }
        }
        item {
            Spacer(Modifier.height(20.dp))
            Muted(stringResource(R.string.radio_footnote), 12.sp)
        }
    }
}

// ---------- podcasts ----------

/** Feed descriptions are often HTML: show them as plain text. */
fun plainText(html: String?): String {
    if (html.isNullOrBlank()) return ""
    return runCatching { android.text.Html.fromHtml(html, android.text.Html.FROM_HTML_MODE_COMPACT).toString() }.getOrDefault(html)
        .replace(Regex("\\s+"), " ").trim()
}

private fun dateOf(e: Episode): String = publishedMs(e.published)?.let { DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(it)) } ?: ""

@Composable
private fun EpisodeRow(feedUrl: String, feed: Feed, ep: Episode, showName: Boolean) {
    val pc = podcasts()
    val p = pc.progressOf(feedUrl, ep.guid)
    val np = Playback.current?.podcast
    val on = np != null && np.feed == feedUrl && np.guid == ep.guid
    val len = ep.duration_s ?: 0L
    val pos = if (p != null && !p.done) p.pos_s else 0.0
    val state = when {
        p?.done == true -> stringResource(R.string.podcasts_played)
        pos > 0 && len > 0 -> stringResource(R.string.podcasts_left, formatTime((len - pos).toLong()))
        else -> ""
    }
    val meta = listOfNotNull(
        if (showName) feed.title else null, dateOf(ep).ifEmpty { null },
        if (len > 0) stringResource(R.string.podcasts_min, maxOf(1L, Math.round(len / 60.0))) else null,
    ).joinToString(" · ")
    val play = { if (on) Playback.toggle() else pc.play(feedUrl, feed, ep) }
    Row(Modifier.fillMaxWidth().tappable { play() }.padding(horizontal = 6.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (showName) {
            MediaArt(feed.image, feed.title, 48.dp, 6.dp)
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            T(ep.title, 15.sp, FontWeight.SemiBold, if (on) P.pal.accentInk.color() else if (p?.done == true) P.pal.muted.color() else P.pal.ink.color(), maxLines = 2)
            Row {
                Muted(meta, 12.sp, maxLines = 1)
                if (state.isNotEmpty()) T("  $state", 12.sp, FontWeight.SemiBold, if (p?.done == true) P.pal.muted.color() else P.pal.accentInk.color())
            }
            if (!showName && !ep.description.isNullOrBlank()) Muted(plainText(ep.description), 12.sp, maxLines = 2)
            if (pos > 0 && len > 0) {
                Box(Modifier.padding(top = 6.dp).fillMaxWidth(.6f).height(3.dp).clip(RoundedCornerShape(2.dp)).background(P.pal.line2.color())) {
                    Box(Modifier.fillMaxWidth((pos / len).toFloat().coerceIn(0f, 1f)).height(3.dp).background(P.pal.accent.color()))
                }
            }
        }
        IconButton(onClick = { pc.mark(feedUrl, ep.guid, p?.done != true) }) {
            Icon(
                Icons.Filled.Check, stringResource(if (p?.done == true) R.string.podcasts_mark_unplayed else R.string.podcasts_mark_played),
                tint = if (p?.done == true) P.pal.accentInk.color() else P.pal.muted.color(),
            )
        }
        IconButton(onClick = { play() }) {
            Icon(if (on && Playback.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, stringResource(R.string.podcasts_play, ep.title), tint = P.pal.ink.color())
        }
    }
}

@Composable
fun PodcastsScreen() {
    val pc = podcasts()
    val scope = rememberCoroutineScope()
    serviceBlocked(ServiceIds.PODCASTS)?.let { return BlockedPage(stringResource(R.string.podcasts_title), "Podcasts", it) }
    if (!pc.allowed) return Unavailable(stringResource(R.string.podcasts_title), stringResource(R.string.podcasts_decoy))
    var q by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<PodcastHit>?>(null) }
    var busy by remember { mutableStateOf(false) }
    val subs = pc.subscriptions
    var tab by remember { mutableStateOf(if (subs.isEmpty()) "browse" else "following") }
    var genre by remember { mutableStateOf<Int?>(null) }
    var top by remember { mutableStateOf<List<PodcastHit>?>(null) }
    var topErr by remember { mutableStateOf("") }
    LaunchedEffect(tab, genre) {
        if (tab != "browse") return@LaunchedEffect
        top = null
        topErr = ""
        try {
            top = pc.top(genre)
        } catch (e: Exception) {
            topErr = e.message ?: "The podcast directory didn't answer."
        }
    }
    // Fetch the feeds of the shows you follow, for New episodes and artwork.
    LaunchedEffect(subs.size) { for (s in subs.take(12)) pc.loadFeed(s.feed) }
    val url = looksLikeUrl(q)
    val submit = {
        val v = q.trim()
        if (v.isNotEmpty() && !busy) {
            busy = true
            scope.launch {
                try {
                    if (looksLikeUrl(v)) {
                        if (pc.follow(v)) {
                            q = ""
                            Nav.go(Route.Podcast(v))
                        }
                    } else hits = pc.search(v)
                } catch (e: Exception) {
                    hits = emptyList()
                } finally {
                    busy = false
                }
            }
        }
    }
    val latest = pc.latest()
    Page {
        item {
            T(stringResource(R.string.podcasts_title), 28.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(12.dp))
            val hint = stringResource(R.string.podcasts_search)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) {
                    if (LocalTv.current) TvTextField(q, { q = it }, hint, onDone = { submit() }) else Field(q, { q = it }, hint, onDone = { submit() })
                }
                Btn(stringResource(if (url) R.string.podcasts_follow else R.string.podcasts_search_btn), primary = true, enabled = q.isNotBlank() && !busy) { submit() }
            }
            if (busy) Muted(stringResource(R.string.podcasts_searching), modifier = Modifier.padding(top = 10.dp))
        }
        val h = hits
        if (h != null && !busy) {
            item {
                Row(Modifier.padding(top = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    T(stringResource(R.string.podcasts_results), 20.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
                    Btn(stringResource(R.string.btn_clear)) { hits = null }
                }
                if (h.isEmpty()) Muted(stringResource(R.string.podcasts_no_results))
            }
            items(h) { hit -> ShowRow(hit) }
        }
        if (h == null) item {
            Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PodTab(if (subs.isEmpty()) "Following" else "Following ${subs.size}", tab == "following") { tab = "following" }
                PodTab("Browse", tab == "browse") { tab = "browse" }
            }
        }
        if (h == null && tab == "browse") {
            item {
                Row(Modifier.padding(top = 14.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PodTab("Top shows", genre == null) { genre = null }
                    PODCAST_GENRES.forEach { (g, name) -> PodTab(name, genre == g) { genre = g } }
                }
                val name = PODCAST_GENRES.firstOrNull { it.first == genre }?.second
                Section(if (name != null) "Top in $name" else "Top shows", "Free · from Apple's public directory") {
                    when {
                        topErr.isNotEmpty() -> Muted(topErr)
                        top == null -> Muted(stringResource(R.string.podcasts_loading))
                        top.isNullOrEmpty() -> Muted(stringResource(R.string.podcasts_no_results))
                    }
                }
            }
            items(top.orEmpty()) { hit -> ShowRow(hit) }
        }
        if (h == null && tab == "following" && latest.isNotEmpty()) {
            item { Section(stringResource(R.string.podcasts_new_episodes)) {} }
            items(latest) { x -> EpisodeRow(x.feedUrl, x.feed, x.ep, showName = true) }
        }
        if (h == null && tab == "following") item {
            Section(stringResource(R.string.podcasts_shows)) {
                if (subs.isEmpty()) {
                    Muted(stringResource(R.string.podcasts_no_shows))
                    Spacer(Modifier.height(10.dp))
                    Btn("Browse top shows") { tab = "browse" }
                }
                else CardGrid(subs.size) { i, w ->
                    val s = subs[i]
                    val f = pc.feedOf(s.feed)
                    Column(Modifier.width(w).tappable { Nav.go(Route.Podcast(s.feed)) }.padding(6.dp)) {
                        MediaArt(f?.image, s.title, radius = 8.dp)
                        Spacer(Modifier.height(6.dp))
                        T(s.title, 14.sp, FontWeight.SemiBold, maxLines = 1)
                        Muted(listOfNotNull(s.author, f?.let { pluralStringResource(R.plurals.podcasts_episode_count, it.episodes.size, it.episodes.size) }).joinToString(" · "), 12.sp, maxLines = 1)
                    }
                }
            }
        }
        item {
            Spacer(Modifier.height(20.dp))
            Muted(stringResource(R.string.podcasts_footnote), 12.sp)
        }
    }
}

/** A show from search or Browse, with Follow. */
@Composable
private fun ShowRow(hit: PodcastHit) {
    val pc = podcasts()
    val scope = rememberCoroutineScope()
    val f = pc.isFollowing(hit.feed)
    Row(Modifier.fillMaxWidth().tappable { Nav.go(Route.Podcast(hit.feed)) }.padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(hit.image, hit.title, 56.dp, 8.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(hit.title, 15.sp, FontWeight.SemiBold, maxLines = 2)
            hit.author?.let { Muted(it, 12.sp, maxLines = 1) }
        }
        Btn(stringResource(if (f) R.string.podcasts_following else R.string.podcasts_follow), primary = !f) {
            if (f) pc.unfollow(hit.feed) else scope.launch { pc.follow(hit.feed, hit.title, hit.author) }
        }
    }
}

@Composable
private fun PodTab(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.height(34.dp).tappable(androidx.compose.foundation.shape.RoundedCornerShape(17.dp)) { onClick() }
            .background(if (on) P.pal.ink.color() else P.pal.ctl.color(), androidx.compose.foundation.shape.RoundedCornerShape(17.dp)).padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) P.pal.bg.color() else P.pal.ink.color()) }
}

@Composable
fun PodcastScreen(url: String) {
    val pc = podcasts()
    val scope = rememberCoroutineScope()
    if (!pc.allowed) return Unavailable(stringResource(R.string.podcasts_title), stringResource(R.string.podcasts_decoy))
    LaunchedEffect(url) { pc.loadFeed(url) }
    val st = pc.feeds[url]
    val f = pc.feedOf(url)
    val following = pc.isFollowing(url)
    if (f == null) {
        return Page {
            item {
                T(pc.subscriptions.firstOrNull { it.feed == url }?.title ?: stringResource(R.string.podcasts_podcast), 28.sp, FontWeight.ExtraBold)
                Spacer(Modifier.height(12.dp))
                Muted(if (st == null || st == FeedState.Loading) stringResource(R.string.podcasts_loading) else stringResource(R.string.podcasts_feed_error, (st as? FeedState.Failed)?.error ?: ""))
                if (st is FeedState.Failed) {
                    Spacer(Modifier.height(12.dp))
                    Btn(stringResource(R.string.podcasts_refresh)) { scope.launch { pc.loadFeed(url, true) } }
                }
            }
        }
    }
    val inProgress = f.episodes.firstOrNull { e -> pc.progressOf(url, e.guid)?.let { !it.done && it.pos_s > 0 } == true }
    val first = inProgress ?: f.episodes.firstOrNull()
    Page {
        item {
            Hero(
                stringResource(R.string.podcasts_podcast), f.title, f.author, pluralStringResource(R.plurals.podcasts_episode_count, f.episodes.size, f.episodes.size),
                { MediaArt(f.image, f.title, radius = 12.dp) },
                buttons = {
                    if (first != null) Btn(stringResource(if (inProgress != null) R.string.podcasts_continue else R.string.podcasts_play_latest), primary = true) { pc.play(url, f, first) }
                    Btn(stringResource(if (following) R.string.podcasts_unfollow else R.string.podcasts_follow)) {
                        if (following) pc.unfollow(url) else scope.launch { pc.follow(url, f.title, f.author) }
                    }
                    Btn(stringResource(R.string.podcasts_refresh)) { scope.launch { pc.loadFeed(url, true) } }
                },
            )
            val d = plainText(f.description)
            if (d.isNotEmpty()) Muted(d, 13.sp, Modifier.padding(top = 12.dp), maxLines = 4)
            Section(stringResource(R.string.podcasts_episodes), pluralStringResource(R.plurals.podcasts_episode_count, f.episodes.size, f.episodes.size)) {}
        }
        items(f.episodes) { ep -> EpisodeRow(url, f, ep, showName = false) }
    }
}

/** The LIVE pill used on Now playing and the mini player. */
@Composable
fun LiveBadge() {
    Box(Modifier.background(Color(0xFFD70015), RoundedCornerShape(6.dp)).padding(horizontal = 7.dp, vertical = 2.dp)) {
        T(stringResource(R.string.live_badge), 11.sp, FontWeight.Bold, Color.White)
    }
}
