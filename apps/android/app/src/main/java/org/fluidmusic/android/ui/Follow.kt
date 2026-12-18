package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.FOLLOW_EVERY
import org.fluidmusic.android.data.FOLLOW_SOURCES
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.checkedLine
import org.fluidmusic.android.data.inSearch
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
        app.showToast(if (on) "Stopped following $name" else "Following $name. New songs show up on Home")
    }
}

/** Home: songs by artists you follow that you don't have yet. */
@Composable
fun NewFromFollowed() {
    val app = LocalApp.current
    val f = app.following
    val scope = rememberCoroutineScope()
    val artists = f.prefs.artists
    LaunchedEffect(artists.size) { f.check() }
    if (app.inDecoy || artists.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    val items = f.items(app.owned)
    val ext = items.mapNotNull { it.ext }
    val free = items.mapNotNull { it.free?.toTrack() }
    Section(
        "New from artists you follow",
        "${if (f.checking) "Looking…" else checkedLine(System.currentTimeMillis(), f.feed.checked)} · ${artists.size} artist${if (artists.size == 1) "" else "s"}",
    ) {
        Column {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(if (f.checking) "Looking…" else "Refresh", enabled = !f.checking) { scope.launch { f.check(force = true) } }
                Btn("Manage") { Nav.go(Route.Settings("Following")) }
            }
            Spacer(Modifier.height(8.dp))
            if (ext.isEmpty() && free.isEmpty()) Muted(if (f.checking) "Looking for new songs…" else "Nothing new that you don't already have. Refresh to look again.")
            (if (open) ext else ext.take(6)).forEach { ExtRow(it) }
            if (ext.size > 6) SeeMore(open, ext.size - 6) { open = !open }
            if (free.isNotEmpty()) {
                free.take(if (open) 30 else 4).indices.forEach { i -> FoundRow(free, i) }
                Box(Modifier.tappable { Playback.playTracks(free, 0) }.padding(10.dp)) { T("Play all ${free.size} free songs", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color()) }
            }
        }
    }
}

/** Settings › Following: who you follow, how often to look, and where. */
@Composable
fun FollowingSettings() {
    val app = LocalApp.current
    val f = app.following
    val p = f.prefs
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        T("New from artists you follow", 16.sp, FontWeight.Bold)
        Muted("Only the artists' names are sent, through your server. Songs you already have are left out. Home shows what's found. ${checkedLine(System.currentTimeMillis(), f.feed.checked)}.", 13.sp)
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
        T("Artists you follow (${p.artists.size})", 14.sp, FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Field(name, { name = it }, "Add an artist by name") }
            Spacer(Modifier.padding(4.dp))
            Btn("Follow", enabled = name.isNotBlank()) {
                if (!f.isFollowing(name)) f.toggle(name)
                name = ""
            }
        }
        p.artists.forEach { a ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                T(a, 15.sp, modifier = Modifier.weight(1f))
                Btn("Unfollow") { f.toggle(a) }
            }
        }
    }
}
