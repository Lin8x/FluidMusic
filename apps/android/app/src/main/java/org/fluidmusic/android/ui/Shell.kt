package org.fluidmusic.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.Album
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LibraryMusic
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Speaker
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.playback.Playback

private data class Tab(val label: String, val icon: ImageVector, val route: Route)

private val TABS = listOf(
    Tab("Home", Icons.Filled.Home, Route.Home),
    Tab("Search", Icons.Filled.Search, Route.Search()),
    Tab("Albums", Icons.Filled.Album, Route.Albums),
    Tab("Artists", Icons.Filled.Person, Route.Artists),
    Tab("Songs", Icons.Filled.MusicNote, Route.Songs),
    Tab("Settings", Icons.Filled.Settings, Route.Settings()),
)

private fun isTab(r: Route, t: Tab) = when (t.route) {
    Route.Albums -> r == Route.Albums || r is Route.Album
    Route.Artists -> r == Route.Artists || r is Route.Artist
    is Route.Search -> r is Route.Search
    is Route.Settings -> r is Route.Settings
    else -> r == t.route
}

@Composable
private fun Body(sync: Sync, backups: Backups) {
    when (val r = Nav.current) {
        Route.Home -> Home()
        is Route.Search -> Search(r.q)
        Route.Albums -> Albums()
        is Route.Album -> AlbumScreen(r.id)
        Route.Artists -> Artists()
        is Route.Artist -> ArtistScreen(r.id)
        Route.Songs -> Songs()
        Route.Liked -> Liked()
        is Route.Playlist -> PlaylistScreen(r.id)
        Route.Queue -> QueueScreen()
        Route.NowPlaying -> NowPlaying()
        is Route.Settings -> SettingsScreen(r.section, sync, backups)
    }
}

@Composable
fun MiniPlayer(compact: Boolean = false) {
    val r = remote()
    var playOn by remember { mutableStateOf(false) }
    if (playOn) PlayOnDialog { playOn = false }
    PlayingOnBar { playOn = true }
    val app = LocalApp.current
    // While another device plays, show what it's playing.
    val t = r.target?.let { r.targetState?.track_id?.let { id -> app.tracks.firstOrNull { it.id == id } } } ?: Playback.current ?: return
    val (pos, dur) = rememberPosition()
    Column(Modifier.fillMaxWidth().background(P.pal.bar.color())) {
        LinearProgressIndicator(
            progress = { if (dur > 0) (pos / dur).coerceIn(0f, 1f) else 0f },
            modifier = Modifier.fillMaxWidth().height(2.dp), color = P.pal.ink.color(), trackColor = P.pal.line2.color(),
        )
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).tappable { Nav.go(Route.NowPlaying) }, verticalAlignment = Alignment.CenterVertically) {
                TrackCover(t, 44.dp, 6.dp)
                Spacer(Modifier.width(10.dp))
                Column {
                    T(t.displayTitle, 14.sp, FontWeight.Bold, maxLines = 1)
                    Muted(t.displayArtist, maxLines = 1)
                }
            }
            LikeButton(t)
            // On phones these live in Now playing, leaving room for the title.
            if (!compact) {
                IconButton(onClick = { playOn = true }) { Icon(Icons.Filled.Speaker, "Play on", tint = if (r.target != null) P.pal.accentInk.color() else P.pal.ink2.color()) }
                IconButton(onClick = { Nav.go(Route.Queue) }) { Icon(Icons.AutoMirrored.Filled.QueueMusic, "Queue", tint = P.pal.ink2.color()) }
            }
            Controls(big = false)
        }
    }
}

@Composable
private fun Rail(tv: Boolean) {
    val app = LocalApp.current
    Column(
        Modifier.fillMaxHeight().width(if (tv) 240.dp else 210.dp).background(P.pal.side.color()).verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(28.dp).height(28.dp).background(P.pal.accent.color(), RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.MusicNote, null, tint = Color.White, modifier = Modifier.width(16.dp))
            }
            Spacer(Modifier.width(10.dp))
            T("FluidMusic", 16.sp, FontWeight.Bold)
        }
        TABS.forEach { t ->
            val on = isTab(Nav.current, t)
            Row(
                Modifier.fillMaxWidth().tappable(RoundedCornerShape(8.dp)) { Nav.tab(t.route) }
                    .background(if (on) P.pal.ctl.color() else Color.Transparent).padding(horizontal = 10.dp, vertical = if (tv) 12.dp else 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(t.icon, null, tint = if (on) P.pal.ink.color() else P.pal.ink2.color())
                Spacer(Modifier.width(12.dp))
                T(t.label, 15.sp, FontWeight.Medium, if (on) P.pal.ink.color() else P.pal.ink2.color())
            }
        }
        Muted("PLAYLISTS", 11.sp, Modifier.padding(start = 10.dp, top = 16.dp, bottom = 4.dp))
        Row(Modifier.fillMaxWidth().tappable(RoundedCornerShape(8.dp)) { Nav.tab(Route.Liked) }.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Favorite, null, tint = P.pal.accentInk.color())
            Spacer(Modifier.width(12.dp))
            T("Liked songs", 14.sp)
        }
        app.viewData.playlists.forEach { p ->
            Row(Modifier.fillMaxWidth().tappable(RoundedCornerShape(8.dp)) { Nav.tab(Route.Playlist(p.id)) }.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.LibraryMusic, null, tint = P.pal.ink2.color())
                Spacer(Modifier.width(12.dp))
                T(p.name, 14.sp, maxLines = 1)
            }
        }
        Spacer(Modifier.height(16.dp))
        ProfileButtons()
    }
}

@Composable
private fun ProfileButtons() {
    val app = LocalApp.current
    val p = app.activeProfile
    Row(Modifier.fillMaxWidth().tappable { app.switchProfile() }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(p, 30.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            T(p?.name ?: "", 14.sp, FontWeight.SemiBold, maxLines = 1)
            Muted("Switch profile", 12.sp)
        }
    }
    if (p?.lock != null) Row(Modifier.fillMaxWidth().tappable { app.lockNow() }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Lock, null, tint = P.pal.ink2.color())
        Spacer(Modifier.width(10.dp))
        T("Lock FluidMusic", 14.sp)
    }
}

@Composable
fun Shell(sync: Sync, backups: Backups) {
    val app = LocalApp.current
    val tv = LocalTv.current
    BackHandler(enabled = Nav.stack.size > 1) { Nav.back() }
    Column(Modifier.fillMaxSize().background(P.pal.bg.color())) {
        if (app.active?.preview == true) {
            Row(
                Modifier.fillMaxWidth().background(P.pal.accent.color()).statusBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                T("Previewing decoy mode. This is what someone sees with your decoy PIN.", 13.sp, color = Color.White, modifier = Modifier.weight(1f))
                Btn("Exit preview") { app.exitPreview() }
            }
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            val wide = tv || maxWidth >= 600.dp
            if (wide) {
                Row(Modifier.fillMaxSize().then(if (tv) Modifier else Modifier.safeDrawingPadding())) {
                    Rail(tv)
                    Column(Modifier.weight(1f)) {
                        Box(Modifier.weight(1f)) { Body(sync, backups) }
                        MiniPlayer()
                    }
                }
            } else {
                Column(Modifier.fillMaxSize().statusBarsPadding()) {
                    Box(Modifier.weight(1f)) { Body(sync, backups) }
                    MiniPlayer(compact = true)
                    BottomBar()
                }
            }
        }
    }
}

@Composable
private fun BottomBar() {
    val app = LocalApp.current
    Row(
        Modifier.fillMaxWidth().background(P.pal.side.color()).navigationBarsPadding().padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceAround,
    ) {
        (TABS.take(3) + Tab("Liked", Icons.Filled.Favorite, Route.Liked) + TABS.last()).forEach { t ->
            val on = isTab(Nav.current, t)
            Column(Modifier.tappable { Nav.tab(t.route) }.padding(horizontal = 10.dp, vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(t.icon, t.label, tint = if (on) P.pal.ink.color() else P.pal.muted.color())
                T(t.label, 11.sp, color = if (on) P.pal.ink.color() else P.pal.muted.color())
            }
        }
    }
    @Suppress("UNUSED_EXPRESSION") app
}
