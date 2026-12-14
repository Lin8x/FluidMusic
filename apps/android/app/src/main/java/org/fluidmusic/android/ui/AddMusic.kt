package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.data.Net
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.usable

private class Way(val name: String, val role: String, val color: Long, val btn: String, val why: String, val fix: Pair<String, () -> Unit>? = null, val go: () -> Unit)

/**
 * Add music: every way to add music on one screen. Search everything, this
 * phone's folders, and services; what can't work right now stays visible with
 * the reason and, where there is one, a button to fix it.
 */
@Composable
fun AddMusicScreen() {
    val app = LocalApp.current
    val disc = discovery()
    var q by remember { mutableStateOf("") }
    val net = when {
        app.status == ServerStatus.Offline -> "Can't reach your server right now"
        !Net.internet -> "No internet right now"
        else -> ""
    }
    val decoy = app.inDecoy
    val links = rememberDownloads()
    val ways = listOf(
        Way(
            "Free music", "Free and Creative Commons songs: Jamendo, ccMixter, Internet Archive", 0xFF34C759, "Search free music",
            if (decoy) "Not in this mode" else if (!app.settings.usable(ServiceIds.FREE)) "Free music is turned off in Sources" else if (!disc.searchAllowed) "Free music is left out of Search in Sources" else net,
            if (!decoy && !disc.searchAllowed) "Open Sources" to { Nav.go(Route.Settings("Services")) } else null,
        ) { Nav.go(Route.Search(q.ifBlank { "ambient" })) },
        Way(
            "Radio Browser", "Over 40,000 live radio stations", 0xFFFF9F0A, "Browse stations",
            if (decoy) "Not in this mode" else if (!app.settings.usable(ServiceIds.RADIO)) "Radio is turned off in Sources" else net,
            if (!decoy && !app.settings.usable(ServiceIds.RADIO)) "Open Sources" to { Nav.go(Route.Settings("Services")) } else null,
        ) { Nav.tab(Route.Radio) },
        Way(
            "Podcasts", "Follow shows by name or RSS link", 0xFFBF5AF2, "Find a show",
            if (decoy) "Not in this mode" else if (!app.settings.usable(ServiceIds.PODCASTS)) "Podcasts are turned off in Sources" else net,
            if (!decoy && !app.settings.usable(ServiceIds.PODCASTS)) "Open Sources" to { Nav.go(Route.Settings("Services")) } else null,
        ) { Nav.tab(Route.Podcasts) },
        Way("Playlists from other apps", "Spotify, YouTube, Apple Music and more: copies the song list and matches it to your music", 0xFF1DB954, "Import", if (decoy) "Not in this mode" else "") {
            Nav.go(Route.Settings("Import"))
        },
    )
    Page {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(40.dp).background(P.pal.ctl.color(), CircleShape).tappable(CircleShape) { if (!Nav.back()) Nav.tab(Route.Home) },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Filled.Close, "Close", tint = P.pal.ink.color()) }
                Spacer(Modifier.width(12.dp))
                T("Add music", 28.sp, FontWeight.ExtraBold)
            }
            Spacer(Modifier.height(14.dp))
            Field(q, { q = it }, "Search your library, radio and free music")
            if (q.isNotBlank()) Box(Modifier.padding(top = 8.dp)) { Btn("Search", primary = true) { Nav.go(Route.Search(q)) } }
        }
        if (!decoy) item { Section("From this phone", null) { MusicSources("compact") } }
        if (!decoy && links.supported && links.admin) item { Section("From a link", null) { PasteLink() } }
        item {
            Section("From services", "${ways.count { it.why.isEmpty() }} of ${ways.size} ready") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ways.forEach { w ->
                        Column(Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(14.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(36.dp).background(Color(w.color), RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) { T(w.name.take(1), 16.sp, FontWeight.ExtraBold, Color.White) }
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    T(w.name, 15.sp, FontWeight.Bold)
                                    Muted(w.role, 12.sp)
                                }
                            }
                            T(w.why.ifEmpty { "Ready" }, 12.sp, color = if (w.why.isEmpty()) Color(0xFF30D158) else Color(0xFFFFB340))
                            when {
                                w.why.isEmpty() -> Btn(w.btn, primary = true) { w.go() }
                                w.fix != null -> Btn(w.fix.first) { w.fix.second() }
                            }
                        }
                    }
                }
            }
        }
    }
}
