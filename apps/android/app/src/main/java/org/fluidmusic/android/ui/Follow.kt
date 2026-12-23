package org.fluidmusic.android.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.FOLLOW_EVERY
import org.fluidmusic.android.data.FOLLOW_SOURCES
import org.fluidmusic.android.data.FollowItem
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.artistKey
import org.fluidmusic.android.data.checkedLine
import org.fluidmusic.android.data.inSearch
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
    LaunchedEffect(artists.size, app.visibleTracks.size, f.canLook) { f.check() }
    if (app.inDecoy || artists.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    val items = f.items(app.owned)
    val online = items.filter { it.free == null }
    val free = items.mapNotNull { it.free?.toTrack() }
    Section(
        "New from artists you like",
        "${if (f.checking) "Looking…" else checkedLine(System.currentTimeMillis(), f.feed.checked)} · ${artists.size} artist${if (artists.size == 1) "" else "s"}",
    ) {
        Column {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(if (f.checking) "Looking…" else "Refresh", enabled = !f.checking) { scope.launch { f.check(force = true) } }
                Btn("Manage") { Nav.go(Route.Settings("Following")) }
            }
            Spacer(Modifier.height(8.dp))
            if (items.isEmpty()) Muted(
                when {
                    f.checking -> "Looking for new songs…"
                    f.canLook -> "Nothing new that you don't already have."
                    else -> "Turn on YouTube, SoundCloud or Spotify in Settings › Sources to see new songs here."
                },
            )
            (if (open) online else online.take(6)).forEach { NewRow(it) }
            if (online.size > 6) SeeMore(open, online.size - 6) { open = !open }
            if (free.isNotEmpty()) {
                free.take(if (open) 30 else 4).indices.forEach { i -> FoundRow(free, i) }
                Box(Modifier.tappable { Playback.playTracks(free, 0) }.padding(10.dp)) { T("Play all ${free.size} free songs", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color()) }
            }
        }
    }
}

/** One new song: tap to play it, and three dots that can hide its artist from the list. */
@Composable
private fun NewRow(x: FollowItem) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val h = x.ext
    val title = x.song?.title ?: h?.title ?: return
    val page = x.song?.url ?: h?.url
    fun openPage(url: String?) {
        if (url != null) runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }
    fun play() {
        if (h?.embed != null) Embed.play(h) else openPage(h?.url ?: page)
    }
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().tappable { play() }.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        MediaArt(x.song?.image ?: h?.image, title, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            val where = if (h != null) EXTERNAL_NAMES[h.service] ?: h.service else "Not out on your services yet"
            Muted(listOfNotNull(x.artist, x.song?.let { releasedLine(it.date) }, where).joinToString(" · "), maxLines = 1)
        }
        if (h != null) SaveMenuButton(h.service, h.url, title)
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for $title", tint = P.pal.muted.color()) }
            DropdownMenu(menu, { menu = false }) {
                if (h != null) DropdownMenuItem({ Text("Play") }, { menu = false; play() })
                app.visibleTracks.firstNotNullOfOrNull { t -> t.allArtists.firstOrNull { artistKey(it.name) == artistKey(x.artist) } }?.let { a ->
                    DropdownMenuItem({ Text("Go to ${x.artist}") }, { menu = false; Nav.go(Route.Artist(a.id)) })
                }
                if (x.song != null) DropdownMenuItem({ Text("Open on Deezer") }, { menu = false; openPage(x.song.url) })
                HorizontalDivider()
                DropdownMenuItem({ Text("Hide ${x.artist} from this list") }, {
                    menu = false
                    app.following.hide(x.artist)
                    app.showToast("${x.artist} is hidden from this list. Bring them back with Manage")
                })
                DropdownMenuItem({ Text("Choose artists") }, { menu = false; Nav.go(Route.Settings("Following")) })
            }
        }
    }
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
                T(a, 15.sp, modifier = Modifier.weight(1f))
                Btn("Hide") { f.hide(a) }
            }
        }
        if (p.hidden.isNotEmpty()) {
            T("Hidden artists (${p.hidden.size})", 14.sp, FontWeight.SemiBold)
            Muted("Never added on their own.", 13.sp)
            p.hidden.forEach { a ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    T(a, 15.sp, modifier = Modifier.weight(1f))
                    Btn("Show again") { f.follow(a) }
                }
            }
        }
    }
}
