package org.fluidmusic.android.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.ArtistTarget
import org.fluidmusic.android.data.NamePart
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.FOLLOW_EVERY
import org.fluidmusic.android.data.FOLLOW_SOURCES
import org.fluidmusic.android.data.FollowItem
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.artistKey
import org.fluidmusic.android.data.checkedLine
import org.fluidmusic.android.data.inSearch
import org.fluidmusic.android.data.pictureIds
import org.fluidmusic.android.data.releasedLine
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.playback.Playback

/** Follow an artist, or stop following them. */
@Composable
fun FollowButton(name: String) {
    val app = LocalApp.current
    if (app.inDecoy) return
    val on = app.following.isFollowing(name)
    Btn(if (on) "✓ Following" else "+ Follow") {
        app.following.toggle(name)
        app.showToast(if (on) "Hidden: new songs by $name no longer show up on Home" else "Following $name. New songs show up on Home")
    }
}

/** Home: what artists you like released lately and you don't have yet. */
@Composable
fun NewFromFollowed() {
    val app = LocalApp.current
    val f = app.following
    val scope = rememberCoroutineScope()
    val artists = f.prefs.artists
    // Also when an artist is added, and once the library is there to tell who you like.
    LaunchedEffect(artists.size, app.visibleTracks.size, f.canLook, app.synced) { f.check() }
    if (app.inDecoy || artists.isEmpty()) return
    val items = f.items(app.owned)
    val free = items.mapNotNull { it.free?.toTrack() }
    CardShelf(
        "New from artists you like",
        "${if (f.checking) "Looking…" else checkedLine(System.currentTimeMillis(), f.feed.checked)} · ${artists.size} artist${if (artists.size == 1) "" else "s"}",
        null,
        items,
        acts = {
            Box(Modifier.tappable { if (!f.checking) scope.launch { f.check(force = true) } }.padding(horizontal = 8.dp, vertical = 6.dp)) { Muted("Refresh", 13.sp) }
        },
    ) { x -> NewCard(x) { Playback.playTracks(free, items.filter { it.free != null }.indexOf(x)) } }
}

/** One new song: tap to play it, and three dots that can save it or hide its artist from the list. */
@Composable
private fun NewCard(x: FollowItem, playFree: () -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val d = rememberDownloads()
    val h = x.ext
    val title = x.song?.title ?: h?.title ?: x.free?.title ?: return
    fun openPage(url: String?) {
        if (url != null) runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }
    fun play() = when {
        h?.embed != null -> Embed.play(h)
        x.free != null -> playFree()
        else -> openPage(h?.url ?: x.song?.url)
    }
    fun save(url: String, video: Boolean) {
        app.scope.launch {
            try {
                d.start(url, video)
            } catch (e: Exception) {
                app.showToast(e.message ?: "That download didn't start")
            }
        }
    }
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().tappable { play() }.padding(6.dp)) {
        Box {
            MediaArt(x.pictureIds(), title)
            x.song?.let { Chip(releasedLine(it.date), Modifier.align(Alignment.TopStart)) }
            Chip(if (h != null) EXTERNAL_NAMES[h.service] ?: h.service else if (x.free != null) "Free" else "On Deezer", Modifier.align(Alignment.BottomStart))
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(title, 14.sp, FontWeight.SemiBold, maxLines = 1)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    app.following.photo(x.artist)?.let {
                        MediaArt(it, x.artist, 18.dp, 9.dp)
                        Spacer(Modifier.width(6.dp))
                    }
                    ArtistLine(listOf(NamePart(x.artist, ArtistTarget(x.artist))), size = 12.sp)
                }
            }
            Box {
                Box(Modifier.size(32.dp).tappable(CircleShape) { menu = true }, contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.MoreVert, "More for $title", tint = P.pal.muted.color(), modifier = Modifier.size(20.dp))
                }
                DropdownMenu(menu, { menu = false }) {
                    if (h != null || x.free != null) DropdownMenuItem({ Text("Play") }, { menu = false; play() })
                    if (h != null) DropdownMenuItem({ Text("Song info") }, { menu = false; openHitInfo(h) })
                    else if (x.free != null) DropdownMenuItem({ Text("Song info") }, { menu = false; openSongInfo(x.free.toTrack()) })
                    if (h != null && d.ready && d.admin && h.service in DOWNLOADABLE) {
                        DropdownMenuItem({ Text("Save song") }, { menu = false; save(h.url, false) })
                        if (h.service == "youtube") DropdownMenuItem({ Text("Save video") }, { menu = false; save(h.url, true) })
                    }
                    DropdownMenuItem({ Text("Go to ${x.artist}") }, { menu = false; openArtist(app, ArtistTarget(x.artist)) })
                    if (x.song != null) DropdownMenuItem({ Text("Open on Deezer") }, { menu = false; openPage(x.song.url) })
                    HorizontalDivider()
                    DropdownMenuItem({ Text("Hide ${x.artist} from this list") }, {
                        menu = false
                        app.following.hide(x.artist)
                        app.showToast("${x.artist} is hidden from this list. Bring them back in Settings › Following")
                    })
                    DropdownMenuItem({ Text("Choose artists") }, { menu = false; Nav.go(Route.Settings("Following")) })
                }
            }
        }
    }
}

/** A small label on a card's cover. */
@Composable
private fun Chip(text: String, modifier: Modifier) {
    Box(modifier.padding(6.dp).background(Color.Black.copy(alpha = .62f), RoundedCornerShape(10.dp)).padding(horizontal = 7.dp, vertical = 2.dp)) {
        T(text, 11.sp, FontWeight.Bold, Color.White, maxLines = 1)
    }
}

/** An artist on the list: their photo, the cover of a song of theirs you have, or else of a new one. */
@Composable
private fun ArtistArt(name: String) {
    val app = LocalApp.current
    val key = artistKey(name)
    val mine = remember(key, app.visibleTracks) { app.visibleTracks.firstOrNull { t -> t.allArtists.any { artistKey(it.name) == key } } }
    if (mine != null) {
        ArtistCover(mine.id, name, 36.dp)
    } else {
        val items = app.following.feed.items
        val images = remember(key, items) { items.firstOrNull { artistKey(it.artist) == key && it.pictureIds().isNotEmpty() }?.pictureIds() ?: emptyList() }
        MediaArt(listOfNotNull(app.following.photo(name)) + images, name, 36.dp, 18.dp)
    }
    Spacer(Modifier.width(12.dp))
}

/** Settings › Following: whose new songs Home shows, whether artists you like are added on their own, how often to look, and where. */
@Composable
fun FollowingSettings() {
    val app = LocalApp.current
    val f = app.following
    val p = f.prefs
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        T("New from artists you like", 16.sp, FontWeight.Bold)
        Muted("Artist names go to Deezer to see what's new, and artist names and song titles to the services below to find each song, all through your server. Songs you already have are left out. Home shows what's found. ${checkedLine(System.currentTimeMillis(), f.feed.checked)}.", 13.sp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T("Add artists I like on their own", 14.sp, FontWeight.SemiBold)
                Muted("Artists whose songs you like, play or have a few of. Turn it off to choose every artist yourself; the ones already here stay.", 13.sp)
            }
            Spacer(Modifier.width(12.dp))
            Switch(p.auto, { on -> f.setPrefs { it.copy(auto = on) } })
        }
        T("Look for new songs", 14.sp, FontWeight.SemiBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FOLLOW_EVERY.forEach { e -> FilterChipB(e, p.every == e) { f.setPrefs { it.copy(every = e) } } }
        }
        T("Where to look", 14.sp, FontWeight.SemiBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FOLLOW_SOURCES.forEach { (id, label) ->
                val ok = if (id == "free") app.settings.usable(ServiceIds.FREE) else app.settings.inSearch(id)
                val on = id in p.sources
                FilterChipB(if (ok) label else "$label (off in Sources)", on && ok) {
                    if (ok) f.setPrefs { it.copy(sources = if (on) it.sources - id else it.sources + id) }
                }
            }
        }
        Btn(if (f.checking) "Looking…" else "Refresh now", enabled = !f.checking && p.artists.isNotEmpty()) { scope.launch { f.check(force = true) } }
        T("Artists on the list (${p.artists.size})", 14.sp, FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Field(name, { name = it }, "Add an artist by name") }
            Spacer(Modifier.padding(4.dp))
            Btn("Follow", enabled = name.isNotBlank()) {
                if (!f.isFollowing(name)) f.follow(name)
                name = ""
            }
        }
        p.artists.forEach { a ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                ArtistArt(a)
                ArtistLine(listOf(NamePart(a, ArtistTarget(a))), size = 15.sp, color = P.pal.ink.color(), modifier = Modifier.weight(1f))
                Btn("Hide") { f.hide(a) }
            }
        }
        if (p.hidden.isNotEmpty()) {
            T("Hidden artists (${p.hidden.size})", 14.sp, FontWeight.SemiBold)
            Muted("Never added on their own.", 13.sp)
            p.hidden.forEach { a ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    ArtistArt(a)
                    ArtistLine(listOf(NamePart(a, ArtistTarget(a))), size = 15.sp, color = P.pal.ink.color(), modifier = Modifier.weight(1f))
                    Btn("Show again") { f.follow(a) }
                }
            }
        }
    }
}
